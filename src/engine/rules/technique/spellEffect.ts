/**
 * 法术效果的口径与显示。
 *
 * 玩家定的规则：法术写成能核对的一句 ——
 * 「消耗 3 点法力，以木行生机缠缚对手 2 秒，造成 18 点伤害。」
 *
 * 三件事：
 *   1. 招式只说「动作 + 对象」，逗号后面那半句多是「贵在无声」这类评价，不进界面；
 *   2. 伤害、持续、治疗、距离一律是点数与秒数，不许写「威力惊人」；
 *   3. 模型漏写数值时按消耗与强度档就地估一个，保证界面上永远读得到数。
 *
 * 消耗分两个数：
 *   · 原价（登记在技能里的消耗）—— 用来算伤害，练到哪一档都不变；
 *   · 实付（原价 × 等级折扣）—— 界面上显示的就是这个，初识全额、化境七成。
 * 持续消耗「法力10点/秒」同样按等级折，喷一次火省下的法力一样按比例。
 *
 * 伤害口径：每点原价消耗换多少伤害看法术的强度档（熟练度要求）—— 入门 6、化境档 14。
 * 例：原价 3 点法力、熟练度要求 0 的缠藤 → 3 × 6 = 18 点伤害，化境仍打 18 点。
 * 治疗按原价消耗 × 4；控制类持续 1~3 秒，看强度档。
 */
import { concreteCostText, type CostVitals } from '@/engine/rules/technique/spellCost';
import { gradeCostFactor, spellGradeOf } from '@/engine/rules/technique/spellGrade';
import { isSpellRank, RANK_DAMAGE_FACTOR, rankOf } from '@/engine/rules/technique/spellRank';

export type SpellKind = '伤害' | '控制' | '治疗' | '增益' | '遁走';

export interface SpellEffect {
  /** 伤害 / 控制 / 治疗 / 增益 / 遁走 */
  类型: SpellKind;
  /** 招式短语：动作 + 对象，不带评价 */
  招式: string;
  /** 单次伤害点数 */
  伤害: number;
  /** 持续秒数，0 表示瞬发 */
  持续: number;
  /** 治疗点数 */
  治疗: number;
  /** 遁走距离（丈） */
  距离: number;
}

const KINDS: SpellKind[] = ['伤害', '控制', '治疗', '增益', '遁走'];

const int = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
};

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** 「法力3点+神识2点」里所有点数之和；百分比写法按调用方给的上限折算 */
export function costPointsOf(raw: unknown, vitals?: CostVitals): number {
  const text = concreteCostText(raw, vitals);
  if (!text) return 0;
  let sum = 0;
  for (const seg of text.split('+')) {
    const hit = /(\d+(?:\.\d+)?)\s*(?:点|年)/.exec(seg);
    if (hit) sum += Number(hit[1]);
  }
  return Math.round(sum);
}

/** 消耗文案：「法力3点+神识2点」→「3 点法力、2 点神识」 */
export function costPhraseOf(raw: unknown, vitals?: CostVitals): string {
  const text = concreteCostText(raw, vitals);
  if (!text) return '';
  return text
    .split('+')
    .map((seg) => {
      const hit = /^(法力|血量|神识)(\d+(?:\.\d+)?)点(?:\/([^\s/]+))?$/.exec(seg.trim());
      if (!hit) return seg.trim();
      return `${hit[2]} 点${hit[1]}${hit[3] ? `/${hit[3]}` : ''}`;
    })
    .join('、');
}

/** 一段消耗：资源名、数值、单位、是否按秒 */
interface CostSegment {
  名: string;
  点: number;
  /** 点 / 年（寿元按年） */
  单位: '点' | '年';
  /** 写成「/秒」「/回合」时带上，持续消耗类 */
  每?: string;
}

const COST_SEG_RE = /^(法力|血量|神识|寿元)(\d+(?:\.\d+)?)(点|年)(?:\/([^\s/]+))?$/;

/** 把「法力3点+神识2点」拆成结构化几段，认不出的段丢掉 */
function costSegmentsOf(raw: unknown, vitals?: CostVitals): CostSegment[] {
  const text = concreteCostText(raw, vitals);
  if (!text) return [];
  const out: CostSegment[] = [];
  for (const seg of text.split('+')) {
    const hit = COST_SEG_RE.exec(seg.trim());
    if (!hit) continue;
    const 点 = Number(hit[2]);
    if (!Number.isFinite(点) || 点 <= 0) continue;
    out.push({ 名: hit[1], 点, 单位: hit[3] as '点' | '年', 每: hit[4] });
  }
  return out;
}

/** 折后数值：小数四舍五入，最少 1；寿元是禁术代价，不随熟练打折 */
const discountedPoint = (点: number, factor: number, name: string): number => {
  const f = name === '寿元' ? 1 : factor;
  return Math.max(1, Math.round(点 * f));
};

/** 一段消耗写成「27 点法力」「寿元10 年」 */
const segmentText = (名: string, 值: number, 单位: string, 每?: string): string =>
  (单位 === '年' ? `${名}${值} 年` : `${值} 点${名}`) + (每 ? `/${每}` : '');

/** 一条消耗里是否按秒计（持续消耗类） */
export function isSustainedCost(raw: unknown, vitals?: CostVitals): boolean {
  return costSegmentsOf(raw, vitals).some((s) => s.每 === '秒');
}

/** 消耗可能平铺在技能上，也可能收在 `效果` 里 */
const costRawOf = (s: Record<string, any>): unknown =>
  s.消耗 ?? (s.效果 && typeof s.效果 === 'object' ? s.效果.消耗 : undefined);

/**
 * 实付消耗点数：原价按掌握等级打折。
 * 用于判断「这点法力够不够施一次」，与显示同源。
 */
export function effectiveCostPoints(skill: unknown, vitals?: CostVitals): number {
  const s = (skill && typeof skill === 'object' ? skill : {}) as Record<string, any>;
  const factor = gradeCostFactor(spellGradeOf(s));
  const segs = costSegmentsOf(costRawOf(s), vitals);
  if (!segs.length) return costPointsOf(costRawOf(s), vitals);
  return segs.reduce((sum, seg) => sum + discountedPoint(seg.点, factor, seg.名), 0);
}

/**
 * 实付消耗文案：「法力30点」在精通 →「24 点法力」。
 * 认不出写法的老数据原样给，不硬折。
 */
export function effectiveCostPhrase(skill: unknown, vitals?: CostVitals): string {
  const s = (skill && typeof skill === 'object' ? skill : {}) as Record<string, any>;
  const factor = gradeCostFactor(spellGradeOf(s));
  const segs = costSegmentsOf(costRawOf(s), vitals);
  if (!segs.length) return costPhraseOf(costRawOf(s), vitals);
  return segs
    .map((seg) => segmentText(seg.名, discountedPoint(seg.点, factor, seg.名), seg.单位, seg.每))
    .join('、');
}

/**
 * 每点原价消耗换多少伤害。
 *
 * 按法术的阶：低阶 6、中阶 9、高阶 13、上阶 18。
 * 传数字时按旧口径（熟练度要求）兜底，只为让老数据还能估个数，新法术一律走阶。
 */
export function damagePerPoint(rankOrReq: number | string): number {
  if (isSpellRank(rankOrReq)) return RANK_DAMAGE_FACTOR[rankOrReq];
  const r = clamp(Number(rankOrReq) || 0, 0, 100);
  if (r <= 20) return 6;
  if (r <= 40) return 8;
  if (r <= 60) return 10;
  if (r <= 80) return 12;
  return 14;
}

/** 伤害点数按**原价**消耗算：等级只省法力，不改威力，至少 1 点 */
export function estimateDamage(costPoints: number, rankOrReq: number | string): number {
  return Math.max(1, Math.round(Math.max(0, costPoints) * damagePerPoint(rankOrReq)));
}

/** 治疗同样按原价消耗算 */
export function estimateHeal(costPoints: number): number {
  return Math.max(1, Math.round(Math.max(0, costPoints) * 4));
}

/** 控制类能定住几秒：入门 1 秒、熟练 2 秒、高阶 3 秒 */
export function estimateDuration(req: number): number {
  const r = clamp(Number(req) || 0, 0, 100);
  if (r <= 20) return 1;
  if (r <= 50) return 2;
  return 3;
}

/** 招式只留第一句：逗号之后多半是「贵在无声」这类评价，不进界面 */
export function moveTextOf(raw: string, fallback = '施法'): string {
  const text = String(raw ?? '').trim();
  if (!text) return fallback;
  const head = text.split(/[，,；;。]/)[0].trim();
  return head || fallback;
}

/** 招式里有这些字，才当它是打人的；护体、调息这类不硬塞伤害 */
const ATTACK_HINT = /斩|击|刺|劈|轰|爆|焚|灼|冻|缠|缚|攻|射|噬|拳|掌|爪|杀|剑|刃|箭|雷|火|毒|伤/;

const kindOf = (
  raw: string,
  damage: number,
  heal: number,
  range: number,
  duration: number,
  move: string,
  cost: number,
): SpellKind => {
  if (KINDS.includes(raw as SpellKind)) return raw as SpellKind;
  if (heal > 0) return '治疗';
  if (range > 0) return '遁走';
  if (damage > 0) return '伤害';
  if (duration > 0) return '控制';
  if (cost > 0 && ATTACK_HINT.test(move)) return '伤害';
  return '增益';
};

/** 落库用的字段名与存档一致，展开即可 */
export interface ExplicitSpellFields {
  招式?: string;
  效果类型?: SpellKind;
  伤害?: number;
  持续?: number;
  治疗?: number;
  距离?: number;
}

/**
 * 把源技能里**显式写了**的数值挑出来，用于落库。
 * 估算值不落库：老存档里没写伤害的，界面上现算一个就行，不必往存档里塞假数。
 */
export function explicitSpellEffect(skill: unknown): ExplicitSpellFields {
  const s = (skill && typeof skill === 'object' ? skill : {}) as Record<string, any>;
  const box = (s.效果 && typeof s.效果 === 'object' ? s.效果 : {}) as Record<string, any>;
  const out: ExplicitSpellFields = {};

  const 招式 = moveTextOf(s.招式 ?? box.招式 ?? s.技能描述 ?? '', '');
  if (招式) out.招式 = 招式;

  const 类型 = String(box.类型 ?? s.效果类型 ?? '').trim();
  if (KINDS.includes(类型 as SpellKind)) out.效果类型 = 类型 as SpellKind;

  const 伤害 = int(box.伤害 ?? s.伤害);
  if (伤害 > 0) out.伤害 = 伤害;
  const 持续 = int(box.持续 ?? s.持续);
  if (持续 > 0) out.持续 = 持续;
  const 治疗 = int(box.治疗 ?? s.治疗);
  if (治疗 > 0) out.治疗 = 治疗;
  const 距离 = int(box.距离 ?? s.距离);
  if (距离 > 0) out.距离 = 距离;

  return out;
}

/**
 * 读一条法术的效果。
 * 结构化字段优先（`效果:{类型,招式,伤害,持续}` 或平铺的 `伤害/持续/治疗/距离`），
 * 缺什么按原价消耗与强度档估什么 —— 老存档没写数值也能显示成可核对的句子。
 */
export function readSpellEffect(skill: unknown, vitals?: CostVitals): SpellEffect {
  const s = (skill && typeof skill === 'object' ? skill : {}) as Record<string, any>;
  const box = (s.效果 && typeof s.效果 === 'object' ? s.效果 : {}) as Record<string, any>;
  const req = Number(s.熟练度要求 ?? box.熟练度要求 ?? 0) || 0;
  const cost = costPointsOf(s.消耗 ?? box.消耗, vitals);

  const damageRaw = int(box.伤害 ?? s.伤害);
  const healRaw = int(box.治疗 ?? s.治疗);
  const rangeRaw = int(box.距离 ?? s.距离);
  const durationRaw = int(box.持续 ?? s.持续);
  const 招式 = moveTextOf(s.招式 ?? box.招式 ?? s.技能描述 ?? '');
  const 类型 = kindOf(String(box.类型 ?? s.效果类型 ?? '').trim(), damageRaw, healRaw, rangeRaw, durationRaw, 招式, cost);

  // 显式给了就用，没给按类型估：伤害类默认瞬发、控制类才带秒数
  const 伤害 = damageRaw > 0 ? damageRaw : 类型 === '伤害' ? estimateDamage(cost, rankOf(s)) : 0;
  const 治疗 = healRaw > 0 ? healRaw : 类型 === '治疗' ? estimateHeal(cost) : 0;
  const 距离 = rangeRaw > 0 ? rangeRaw : 类型 === '遁走' ? Math.max(3, Math.round(cost / 2)) : 0;
  // 只有控制类才自动补秒数：增益写成「护体 1 秒」反而像胡编
  const 持续 = durationRaw > 0 ? durationRaw : 类型 === '控制' ? estimateDuration(req) : 0;

  return { 类型, 招式, 伤害, 持续, 治疗, 距离 };
}

/**
 * 一句话讲清一门法术：
 * 「消耗 3 点法力，以木行生机缠缚对手 2 秒，造成 18 点伤害。」
 * 消耗用实付（已按等级打折），伤害用原价算出来的登记值。
 */
export function spellSentence(skill: unknown, vitals?: CostVitals): string {
  const s = (skill && typeof skill === 'object' ? skill : {}) as Record<string, any>;
  const e = readSpellEffect(skill, vitals);
  const cost = effectiveCostPhrase(skill, vitals);
  const head = cost ? `消耗 ${cost}，` : '不耗法力，';
  // 持续消耗类（法力10点/秒）打出来的是每秒伤害，句子要跟着改
  const perSecond = isSustainedCost(costRawOf(s), vitals);

  let line = e.招式;
  if (e.持续 > 0) line += ` ${e.持续} 秒`;
  if (e.伤害 > 0) line += `，${perSecond ? '每秒' : ''}造成 ${e.伤害} 点伤害`;
  if (e.治疗 > 0) line += `，恢复 ${e.治疗} 点血量`;
  if (e.距离 > 0) line += `，退出 ${e.距离} 丈`;

  return `${head}${line}。`;
}
