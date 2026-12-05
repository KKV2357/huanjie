/**
 * NPC 灵根「未知 → 坍缩」：全项目唯一数据源。
 *
 * 用户 2026-11-20 定稿：
 *   1. **未探明**的 NPC，灵根一律显示「未知」，处于混沌态 —— 不是「无灵根」，是「还不知道」。
 *   2. 只有玩家在对话里给出**明确指令**，混沌态才坍缩成具体点数。
 *   3. 两种坍缩：
 *      · 「她是个没灵根的凡人」→ 五项都极低（每项 1~3，合计 ≤10），任一项到 10 就是废灵根，不再是凡人。
 *      · 「她有火属性地灵根」→ 火取地灵根基准 80；其余四系把剩下的 20 点均分（各 5），
 *        任何一项都不得超过主属性，五项合计 ≤100。
 *
 * 为什么不把基准值写在提示词里让 AI 自己算：
 *   模型算算术不可靠（会把「地灵根」写成 72 又写成 95，或者五行加起来 130）。
 *   这里给出确定值，提示词只负责「什么时候触发坍缩」，数值一律由本模块产出与校正。
 *
 * 档位区间（与 data/spiritRoots 的评级表严格对齐，不得越档）：
 *   天灵根 [90,100] 取 95｜地灵根 [70,89] 取 80｜中灵根 [50,69] 取 60
 *   伪灵根 [30,49] 取 40｜废灵根 [10,29] 取 25
 */

import {
  ELEMENT_ORDER,
  MAX_ELEMENT_POINTS,
  MAX_ROOT_TOTAL_POINTS,
  clampPoints,
  clampPointsToBudget,
  practiceElements,
  spiritRootGrade,
  sumElementPoints,
  zeroPoints,
  type ElementKey,
  type ElementPoints,
  type SpiritRootGrade,
} from '@/shared/data/spiritRoots';

/** 可用于坍缩的档位（无灵根走 collapseMortalRoot，不在此表） */
export type CollapsibleGrade = Exclude<SpiritRootGrade, '无灵根'>;

/**
 * 各档位的主属性基准值。
 * 取区间中部偏上，且严格落在本档内（地灵根 80 既 >70 又 <90），
 * 这样「火属性地灵根」不会被算成天灵根，也不会跌回中灵根。
 */
export const GRADE_MAIN_POINTS: Record<CollapsibleGrade, number> = {
  天灵根: 95,
  地灵根: 80,
  中灵根: 60,
  伪灵根: 40,
  废灵根: 25,
};

/** 各档位允许的主属性区间（含 lo、不含 hi），用于校正模型乱写的值 */
export const GRADE_MAIN_RANGE: Record<CollapsibleGrade, [number, number]> = {
  天灵根: [90, 101],
  地灵根: [70, 90],
  中灵根: [50, 70],
  伪灵根: [30, 50],
  废灵根: [10, 30],
};

/**
 * 凡人的单项上限：**0~9 点**。
 * 10 点是硬线 —— 一到 10 就是「废灵根」（能引气入体了），不再是凡人，
 * 所以凡人的任一项都必须落在 0~9 这个区间里。0 也是合法值（某人某系完全没有）。
 */
const MORTAL_POINT_CAP = 9;
/** 偏科那一项给到区间上沿；其余各系稀薄到只有 1 点，看得出有、但修不动 */
const MORTAL_OTHER_POINTS = 1;

export interface CollapseOptions {
  /** 主属性；不传 = 凡人无灵根 */
  element?: ElementKey | null;
  /** 档位；不传时按有主属性默认「地灵根」（最常见的口述档位） */
  grade?: CollapsibleGrade | null;
}

/** 档位名归一：容忍「火属性地灵根」「地灵根·火」「天灵根」这类写法 */
export function parseGrade(input: unknown): CollapsibleGrade | '无灵根' | null {
  const s = String(input ?? '').trim();
  if (!s) return null;
  if (/无灵根|凡人|没有灵根|无资质/.test(s)) return '无灵根';
  if (/天灵根|天品/.test(s)) return '天灵根';
  if (/地灵根|地品/.test(s)) return '地灵根';
  if (/中灵根|中品/.test(s)) return '中灵根';
  if (/伪灵根|伪品/.test(s)) return '伪灵根';
  if (/废灵根|废品/.test(s)) return '废灵根';
  return null;
}

/** 属性名归一：容忍「火属性」「火系」「火灵根」 */
export function parseElement(input: unknown): ElementKey | null {
  const s = String(input ?? '').trim();
  if (!s) return null;
  for (const e of ELEMENT_ORDER) {
    if (s.includes(e)) return e;
  }
  return null;
}

/** 凡人：五项各 0~9 点（偏科那项取到 9，其余各 1），任一项都 <10，稳定判「无灵根」 */
export function collapseMortalRoot(preferred?: ElementKey | null): ElementPoints {
  const p = zeroPoints();
  for (const e of ELEMENT_ORDER) p[e] = MORTAL_OTHER_POINTS;
  if (preferred && ELEMENT_ORDER.includes(preferred)) p[preferred] = MORTAL_POINT_CAP;
  return p;
}

/**
 * 其他四系的单系上限。
 *
 * 用户 2026-11-20 举例定标：「火51 木14 土1 金4 水11」这种分布是合适的 ——
 * 四系都有值、都是小额，没有哪一项吃到主属性的量级；
 * 而「火51 木49」不行，那是木独吞、其余三系归零。
 *
 * 所以给其他四系封顶 12 点：既不出现 0（旁人也看得出还有别的属性），
 * 也不会让某一项追平主属性。合计通常用不满 100 —— 用户明确说过不必凑满。
 */
const OTHERS_POINTS_CAP = 12;

/** 某档位下，除主属性外每一系分到多少点（各系相同，保证「都有值」且不独大） */
export function othersPointsOf(grade: CollapsibleGrade): number {
  const main = GRADE_MAIN_POINTS[grade];
  const rest = Math.max(0, MAX_ROOT_TOTAL_POINTS - main);
  return Math.max(1, Math.min(OTHERS_POINTS_CAP, Math.floor(rest / (ELEMENT_ORDER.length - 1))));
}

/**
 * 指定属性 + 档位 → 具体点数。
 *
 * 主属性取该档基准值；其余四系各取一个小额（见 othersPointsOf），**不为了凑满 100 而加码**。
 * 于是各档合计分别是：天 99｜地 100｜中 100｜伪 88｜废 73 —— 不满就是不满，符合「剩余额度只是上限」。
 */
export function collapseElementRoot(element: ElementKey, grade: CollapsibleGrade): ElementPoints {
  const each = othersPointsOf(grade);
  const p = zeroPoints();
  p[element] = GRADE_MAIN_POINTS[grade];
  for (const e of ELEMENT_ORDER) {
    if (e !== element) p[e] = each;
  }
  return p;
}

/** 统一入口：有 element 就按档位坍缩，否则当凡人 */
export function collapseSpiritRoot(options: CollapseOptions = {}): ElementPoints {
  const el = options.element && ELEMENT_ORDER.includes(options.element) ? options.element : null;
  if (!el) return collapseMortalRoot(options.element ?? null);
  const grade = (options.grade as CollapsibleGrade) || '地灵根';
  return collapseElementRoot(el, grade);
}

/**
 * 校正模型给的灵根点数。
 *
 * 模型常见错误：主属性写 72（差一点到地灵根）、其他四项加起来 130、
 * 某一项比主属性还高。这里逐条按规则收回来，收的方向**优先削非主属性**，
 * 免得把主属性削低导致整档掉级。
 */
export function normalizeCollapsedRoot(
  input: Partial<Record<ElementKey, number>> | null | undefined,
  options: CollapseOptions = {}
): ElementPoints {
  const p = clampPoints(input);
  const el = options.element && ELEMENT_ORDER.includes(options.element) ? options.element : null;
  if (!el) {
    // 凡人：任何一项到 10 点就不叫凡人了，逐项压回 0~9
    for (const e of ELEMENT_ORDER) p[e] = Math.min(MORTAL_POINT_CAP, Math.max(0, p[e]));
    return p;
  }

  const grade = (options.grade as CollapsibleGrade) || '地灵根';
  const [lo, hi] = GRADE_MAIN_RANGE[grade];
  p[el] = Math.min(hi - 1, Math.max(lo, p[el]));

  // 其他灵根不得超过主属性
  for (const e of ELEMENT_ORDER) {
    if (e !== el) p[e] = Math.min(p[e], p[el]);
  }
  return trimToBudgetKeepingMain(p, el);
}

/**
 * 削到 100 点以内，但先从非主属性下手，且**按比例缩**而不是逐个削光。
 * 逐个削会让「金木水土各 30」变成「只剩土 30」，看着像单灵根；
 * 按比例缩能保住「其余四系大致平均分配」的形态。
 */
function trimToBudgetKeepingMain(p: ElementPoints, main: ElementKey): ElementPoints {
  const over = sumElementPoints(p) - MAX_ROOT_TOTAL_POINTS;
  if (over <= 0) return p;
  const others = ELEMENT_ORDER.filter((e) => e !== main);
  const otherSum = others.reduce((s, e) => s + p[e], 0);
  const budget = Math.max(0, MAX_ROOT_TOTAL_POINTS - p[main]);
  if (otherSum > budget && otherSum > 0) {
    const scale = budget / otherSum;
    for (const e of others) p[e] = Math.floor(p[e] * scale);
    return p;
  }
  // 其他项本来就装得下，说明是主属性自己太大：直接削主属性
  p[main] = Math.max(0, Math.min(MAX_ELEMENT_POINTS, p[main] - over));
  return p;
}

/** 是不是「未知」态：空值、空对象、全零、只有占位名 */
export function isUnknownRoot(raw: unknown): boolean {  if (raw == null) return true;
  if (typeof raw === 'string') {
    const s = raw.trim();
    return !s || s === '未知' || s === '未知灵根' || s === 'null' || s === 'undefined';
  }
  if (typeof raw !== 'object') return true;
  const o = raw as Record<string, unknown>;
  const pts = o.五行点数;
  if (pts && typeof pts === 'object') {
    const total = ELEMENT_ORDER.reduce((s, e) => {
      const v = Number((pts as Record<string, unknown>)[e]);
      return s + (Number.isFinite(v) && v > 0 ? v : 0);
    }, 0);
    if (total > 0) return false;
  }
  const name = String(o.名称 ?? o.评级 ?? '').trim();
  // 明确写了「无灵根」是已探明的结论（凡人），不是未知；只有占位名才算未知
  return !name || name === '未知' || name === '未知灵根';
}

/**
 * 校正 NPC 的整条灵根档案（名称 + 五行点数 + 属性 + 评级）。
 *
 * 用在两个地方：NPC 根对象整体落库前、以及 `...灵根` 子字段被单独 set 时。
 * 只做「按已写明的名称/评级收拢」，不替模型决定该是什么灵根——
 * 决定权在提示词的坍缩规则（玩家说了才算）。
 */
export function normalizeNpcSpiritRoot(raw: unknown): unknown {
  if (isUnknownRoot(raw)) return raw;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const o = raw as Record<string, unknown>;
  const ptsRaw = o.五行点数;
  if (!ptsRaw || typeof ptsRaw !== 'object') return raw;

  const element = parseElement(o.名称) ?? parseElement(o.评级);
  const grade = parseGrade(o.评级) ?? parseGrade(o.名称);
  const rawPts = ptsRaw as Partial<Record<ElementKey, number>>;

  let fixed: ElementPoints;
  if (grade === '无灵根') {
    fixed = normalizeCollapsedRoot(rawPts, {});
  } else if (element && grade) {
    fixed = normalizeCollapsedRoot(rawPts, { element, grade });
  } else {
    // 没写明档位：只把总额收进 100 点以内，不替它定档
    fixed = clampPointsToBudget(clampPoints(rawPts));
  }

  return {
    ...o,
    五行点数: fixed,
    属性: practiceElements(fixed) as unknown,
    // 评级与点数必须一致，否则界面会出现「天灵根·火，火 12 点」这种自相矛盾
    评级: spiritRootGrade(fixed) as unknown,
  };
}

/** 提示词里要列的档位顺序（从高到低） */
const COLLAPSIBLE_GRADES: CollapsibleGrade[] = ['天灵根', '地灵根', '中灵根', '伪灵根', '废灵根'];

// 下面三串是提示词的「表格」，都从常量算出来，改基准值不用回来改文案
const GRADE_RANGE_TEXT = COLLAPSIBLE_GRADES.map(
  (g) => `${g} ${GRADE_MAIN_RANGE[g][0]}~${GRADE_MAIN_RANGE[g][1] - 1}`
).join('｜');
const GRADE_BASE_TEXT = COLLAPSIBLE_GRADES.map((g) => `${g} ${GRADE_MAIN_POINTS[g]}`).join('｜');
const GRADE_OTHERS_TEXT = COLLAPSIBLE_GRADES.map((g) => `${g} ${othersPointsOf(g)}`).join('｜');
const MID_BASE = GRADE_MAIN_POINTS['中灵根'];
const MID_OTHERS = othersPointsOf('中灵根');
const FAKE_BASE = GRADE_MAIN_POINTS['伪灵根'];
const FAKE_OTHERS = othersPointsOf('伪灵根');

/**
 * 给提示词用的规则串。数值随常量变，改基准值不需要再回来改提示词。
 * 只讲「什么时候坍缩、坍缩成什么」，边界与总量由系统校正，模型不必自己算上限。
 */
export const SPIRIT_ROOT_COLLAPSE_RULE_TEXT = `[NPC灵根坍缩]
**没探明的 NPC，不要写 灵根 字段**（留空或 null）。留空 = 界面显示「未知」，这是混沌态，不是"无灵根"——不要把不知道写成没有。
只有玩家在对话里**明确说出**，才把它坍缩成具体点数，按两种走：
· 凡人：「她没灵根」「凡人体质」→ 五项都在 0~${MORTAL_POINT_CAP} 点之间，任一项都不要到 10 点（到 10 就成废灵根了，不再是凡人）；偏科那项给到 ${MORTAL_POINT_CAP}，其余各 ${MORTAL_OTHER_POINTS}。
· 指定属性 + 档位：「火属性中灵根」→ 主属性落在该档区间内，其余四系各给一点小额：
  主属性区间：${GRADE_RANGE_TEXT}
  系统基准值（不指定具体点数时用它）：${GRADE_BASE_TEXT}
  其余四系各：${GRADE_OTHERS_TEXT}
  例：「火·中灵根」→ 火 ${MID_BASE}、其余各 ${MID_OTHERS}（合 ${MID_BASE + MID_OTHERS * 4}）；
      说「火 ${GRADE_MAIN_RANGE['中灵根'][0] + 1} 点」也算中灵根（${GRADE_MAIN_RANGE['中灵根'][0]}~${GRADE_MAIN_RANGE['中灵根'][1] - 1} 都行），不必正好是基准值
  例：「火·伪灵根」→ 火 ${FAKE_BASE}、其余各 ${FAKE_OTHERS}（合 ${FAKE_BASE + FAKE_OTHERS * 4}）—— **不必用满 ${MAX_ROOT_TOTAL_POINTS} 点**
分配口径：其余四系**尽量都不为 0**（火51 木14 土1 金4 水11 这样就合适），但**不能有哪一项独吞**（火51 木49、其余三项归零不行）；任何一项都不得超过主属性；五项合计不得超过 ${MAX_ROOT_TOTAL_POINTS} 点。
坍缩之后就是定论：不要再反复改，除非正文里明确出现「废去灵根」「灵根受损」这类事件。`;
