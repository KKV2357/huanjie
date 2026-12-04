/**
 * 功法层数与法术等级的口径。
 *
 * 功法是书，最多 10 层，每层给修炼速度、可能解锁法术。
 * **层级不设境界门槛**：筑基期拿着九层功法也能一路修到第九层、第十层——
 * 总层数只决定这本书「最多能修多深」（境界天花板），不再决定「你够不够格修这一层」。
 * 法术是书里的招，学会功法后进技能栏，掌握程度分四档：初识、掌握、精通、化境。
 *
 * 【进度节点】总层数本身就含最后一重「大成」：每段 100÷(总层数-1)，0<x<100 都停在第 1 层，
 * 修满 100% 才进第 2 层。所以常见功法是 2 层、普通 3 层、精良 4 层，上限 10 层。
 * 例：精良（4 层）0% / 33% / 67% / 100% 依次是第 1/2/3/4 层，第 4 层就是大成。
 * 加成也按这 N 份摊：第一层吃 30%，其余 N-1 份平分 70%（见 techniqueCurve）。
 *
 * 旧存档没有 总层数 / 层级 / 解锁层 时按 4 层（精良）兜底推导，不用迁移脚本。
 *
 * 不 import @/types/game：本模块只用结构类型描述真正要读的字段，
 * 这样不会被 store / service 链拖累，也能进冒烟测试的单文件编译。
 */
// 复合属性的「所需五行」由灵根体系定义，这里只借用，不重复维护第二张表
// 用相对路径而不是 @ 别名：本模块要进 .tmp-test 被 node 直接跑，别名在运行时解不开。
import { requiredRootsOf } from '../data/spiritRoots';
import { techniqueTierOfLayers } from '../data/techniqueTiers';
import { TECHNIQUE_ATTR_CAP_PCT } from './techniqueBonus';
import { cumulativeOfCurve, firstLayerHeavyCurve } from './techniqueCurve';
// 经验值口径（品级 → 参照境界 × 系数）。只读 constants 与 data，不会反过来 import 本模块。
import { bookProgressPct } from './techniqueExperience';
// 法术等级另有单独的小模块，这里转出去，调用方不必记得两处 import
import { nextGradeHint, spellGradeOf, SPELL_GRADES, type SpellGrade } from './spellGrade';

export { nextGradeHint, spellGradeOf, SPELL_GRADES };
export type { SpellGrade };

/** 需要读的功法字段 */
export interface TechniqueBookLike {
  总层数?: number;
  当前层?: number;
  /** 旧档的百分比进度（0-100）；新档以 经验值 为准 */
  修炼进度?: number;
  /** 累计经验值：修满 = techniqueExperience.totalExperienceOf(book) */
  经验值?: number;
  层级?: TechniqueLayer[];
  /** 五行属性标签：每个功法至少 1 个（通用功法除外） */
  属性标签?: string[];
}
/** 需要读的功法内法术字段 */
export interface TechniqueSkillLike {
  熟练度要求?: number;
  解锁需要熟练度?: number;
  解锁层?: number;
  /** 五行属性标签：法术与功法共用一套，必须落在功法的属性里 */
  属性标签?: string[];
}
/** 需要读的已掌握法术字段 */
export interface MasteredSkillLike {
  熟练度?: number;
  使用次数?: number;
}

/** 一层功法：第几层、给多少修炼速度、给哪些属性加成、解锁哪些法术 */
export interface TechniqueLayer {
  层: number;
  /**
   * 旧档残留的「境界门槛」。**已不生效**：层级不再卡境界，
   * 保留字段只为把老存档原样读进来，界面与判定都不再读它。
   */
  境界?: string;
  /** 修成此层后累计增加的修炼速度（百分比，按层累加） */
  修炼速度加成?: number;
  /** 该层给的 1~3 种属性加成（见 techniqueBonus）；解锁法术不占这里 */
  加成?: Array<{ 类型: string; 目标?: string; 数值: number; 单位?: '%' | '年' | '点' }>;
  /** 到达此层时解锁的法术名 */
  解锁技能?: string[];
  /** 一句话说明（可留空） */
  说明?: string;
  /** 修满时多出来的那一重「大成」层：数据里没有，由系统补 */
  大成?: boolean;
}

/**
 * 功法总层数上限。
 * 【第 65 轮】总层数**含修满才进的大成层**：0<x<100 算第 1 层，100% 进第 2 层，
 * 所以一本常见功法就是 2 层、普通的 3 层、精良的 4 层，一路到 10 层。
 */
export const MAX_TECHNIQUE_LAYERS = 10;
/** 总层数上限，与上面同值；保留旧名字给调用方用 */
export const MAX_LAYER_NODES = MAX_TECHNIQUE_LAYERS;
/** 旧档没有层数信息时按 4 层（精良）兜底：等于原来的「3 层书」 */
export const DEFAULT_TECHNIQUE_LAYERS = 4;
/**
 * 层里没写「修炼速度加成」时按 **0** 算（第 51 轮改，原为 1）。
 * 因为「追求大威力的功法可以一点速度都不给」是设定的一部分：
 * 缺省补 1% 会让这类功法凭空多出速度，反而逼着所有书都变成修炼向。
 * 想要加成的功法，必须在 层级[].修炼速度加成 里明写。
 */
export const DEFAULT_LAYER_SPEED_BONUS = 0;

/**
 * 【R52】总层数 → 这本书能陪玩家走到哪个大境界。
 *
 * 玩家口径：**「只有 4 层的功法，最多修炼到金丹期，之后想要继续修炼就要换一本
 * 更高层级的、属性相同的功法。」**
 *
 * 取法就一条线：**每多一层，多撑一个大境界**。注意层数含修满才进的大成层：
 *   2 层 → 练气｜3 层 → 筑基｜4 层 → 金丹｜5 层 → 元婴｜6 层 → 化神
 *   7 层 → 炼虚｜8 层 → 合体｜9 层 → 渡劫｜10 层 → 渡劫（同境更深的收束）
 *
 * 为什么 2 层只到练气：2 层的书写满也只走完练气这一境（0<x<100 第 1 层，100% 第 2 层）。
 * 为什么 9 层就到渡劫、10 层不再往上开新境：渡劫之后没有下一境，
 * 10 层给的是「同一境里还能再往深修」的余量，不是新境界。
 *
 * 【只作展示，不再挡路】层级里的境界门槛已删除（见 maxLayerByRealm），
 * 这张表现在只用来回答「这本书的天花板在哪一境」——功法页的品级说明、
 * 「该换书了」的提示文案读它，**不参与任何放行/拒绝判定**。
 */
export const REALM_CAP_BY_LAYERS: ReadonlyArray<{ 层数: number; 境界: string; 品级: string; 说明: string }> =
  Array.from({ length: 9 }, (_, i) => {
    const tier = techniqueTierOfLayers(i + 2);
    return { 层数: i + 2, 境界: tier.境界, 品级: tier.key, 说明: tier.描述 };
  });


const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

const clampLayerCount = (v: unknown): number => {
  // 总层数含大成层，最少 2 层（0<x<100 第1层，100% 第2层）
  const n = Math.floor(num(v, DEFAULT_TECHNIQUE_LAYERS));
  return Math.max(2, Math.min(MAX_TECHNIQUE_LAYERS, n));
};

/** 功法总层数（2~10，含大成层）：优先用显式字段，其次用层级数组长度 +1 */
export function totalLayersOf(book: TechniqueBookLike | null | undefined): number {
  if (!book) return DEFAULT_TECHNIQUE_LAYERS;
  const explicit = num((book as any).总层数, 0);
  if (explicit > 0) return clampLayerCount(explicit);
  const list = (book as any).层级;
  // 数据里只有 N 条层级，总层数是 N+1（多出来的是修满才进的大成）
  if (Array.isArray(list) && list.length) return clampLayerCount(list.length + 1);
  return DEFAULT_TECHNIQUE_LAYERS;
}

/** 数据层数 = 总层数 - 1：`层级[]` 里真实写了几条 */
export function dataLayersOf(book: TechniqueBookLike | null | undefined): number {
  return Math.max(1, totalLayersOf(book) - 1);
}

/**
 * 归一化层级表：返回 **总层数** 个节点（含最后一重「大成」）。
 *
 * 前 N-1 个节点对应数据里的 层级[]；第 N 个是「大成」，修满 100% 才进得去，
 * 数据里没有它，由这里补出来——这样进度、加成曲线、页面列表三处用的是同一份节点表。
 */
export function layersOf(book: TechniqueBookLike | null | undefined): TechniqueLayer[] {
  const total = totalLayersOf(book);
  const dataCount = Math.max(1, total - 1);
  const raw = Array.isArray((book as any)?.层级) ? ((book as any).层级 as TechniqueLayer[]) : [];
  const out: TechniqueLayer[] = [];
  for (let i = 1; i <= dataCount; i++) {
    const hit = raw.find((l) => num(l?.层, 0) === i) || raw[i - 1];
    out.push({
      层: i,
      境界: typeof hit?.境界 === 'string' && hit.境界.trim() ? hit.境界.trim() : undefined,
      修炼速度加成: num(hit?.修炼速度加成, DEFAULT_LAYER_SPEED_BONUS),
      // 每层加成原样透传（归一/兜底在 techniqueBonus 里做，这里只保证不会被层级重建丢掉）
      加成: Array.isArray(hit?.加成) ? hit.加成 : undefined,
      解锁技能: Array.isArray(hit?.解锁技能) ? hit.解锁技能.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()) : [],
      说明: typeof hit?.说明 === 'string' && hit.说明.trim() ? hit.说明.trim() : undefined,
    });
  }
  // 最后一重「大成」：数据里没有，速度与加成由曲线统一分配（见 speedCurveOf / bonusesAtLayer）
  out.push({
    层: total,
    修炼速度加成: 0,
    解锁技能: [],
    说明: '大成',
    大成: true,
  });
  return out;
}

/** 境界名归一：去掉「期/初期/中期/后期」等阶段后缀，只留大境界 */
export function majorRealmOf(realm: unknown): string {
  const raw = String(realm ?? '').trim();
  if (!raw) return '';
  const hit = /(练气|炼气|筑基|金丹|元婴|化神|炼虚|合体|大乘|渡劫|凡人)/.exec(raw);
  return hit ? hit[1].replace('炼气', '练气') : raw;
}

/** 大境界排序（数字越大越深）。层级已不卡境界，这里只给「谁比谁高」的比较用 */
const REALM_ORDER = ['凡人', '练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '大乘', '渡劫'];
export function realmRank(realm: unknown): number {
  const key = majorRealmOf(realm);
  const idx = REALM_ORDER.indexOf(key);
  return idx >= 0 ? idx : 0;
}

/**
 * 这本书最多能修到第几层。
 *
 * 【已删除境界锁】层级里的 `境界` 不再参与判定：筑基期拿一本十层功法，
 * 照样能一路修到第十层「大成」。能修多深只由 `总层数` 决定。
 *
 * 保留 realm 形参只是为了让几十个调用点不必改签名。
 */
export function maxLayerByRealm(book: TechniqueBookLike | null | undefined, realm?: unknown): number {
  void realm;
  return totalLayersOf(book);
}

/** 某个层数对应的最高大境界（2~10，超出范围夹到两端） */
export function realmCapOfLayers(totalLayers: unknown): string {
  const n = Math.max(2, Math.min(MAX_TECHNIQUE_LAYERS, Math.floor(num(totalLayers, DEFAULT_TECHNIQUE_LAYERS)) || 2));
  return REALM_CAP_BY_LAYERS[n - 2]?.境界 ?? '金丹';
}

/** 这本书的「境界天花板」：层数决定能修到哪，附带一句人话说明 */
export function bookRealmCapOf(book: TechniqueBookLike | null | undefined): {
  境界: string;
  层数: number;
  说明: string;
} {
  const 层数 = totalLayersOf(book);
  const row = REALM_CAP_BY_LAYERS[层数 - 2];
  return { 境界: row?.境界 ?? '金丹', 层数, 说明: row?.说明 ?? '' };
}

/**
 * 这本书是否已经「修满」：经验攒到 100%，进了第 N 层「大成」。
 *
 * 【口径变更】不再按境界判断。境界已经不再是功法的闸门，
 * 只有「这本书自己的经验攒满了」才算修到头 —— 元婴期拿着一本三层书，
 * 只要没练满就还能练，练满了才是真的无处可去。
 */
export function isBookExhausted(book: TechniqueBookLike | null | undefined, realm?: unknown): boolean {
  void realm;
  return bookProgressPct(book) >= 100;
}

/** 「该换书了」的提示文案；没修满返回空串 */
export function needNextBookHint(book: TechniqueBookLike | null | undefined, realm?: unknown): string {
  if (!isBookExhausted(book, realm)) return '';
  const cap = bookRealmCapOf(book);
  const name = String((book as any)?.名称 ?? '').trim();
  const head = name ? `《${name}》` : '此书';
  return `${head}共 ${cap.层数} 层，已修至大成（此书的顶点在${cap.境界}）；欲再进，须换一本更高层、属性相同的功法。`;
}

/**
 * 由完成度（0-100）推当前层。
 *
 * 每段 100÷(总层数-1)：0<x<100 都还在第 1 层，100% 才进第 2 层。
 *   常见 2 层：0%~100% 第 1 层｜100% 第 2 层
 *   精良 4 层：0% 第1层｜33% 第2层｜67% 第3层｜100% 第4层
 *   10 层：每 11.1% 一层，100% 进第 10 层
 */
export function layerFromProgress(book: TechniqueBookLike | null | undefined, progress: unknown): number {
  const total = totalLayersOf(book);
  const p = Math.max(0, Math.min(100, num(progress, 0)));
  if (p >= 100) return total;
  const segments = Math.max(1, total - 1);
  // 整数运算，避免 33.3/100*3 这类浮点在边界上少算一层
  return Math.max(1, Math.min(total - 1, Math.floor((p * segments) / 100) + 1));
}

/**
 * 当前层：显式 `当前层` 优先，否则由经验值推导（旧档没有经验值时按 修炼进度 折算）。
 *
 * 不再受境界夹取 —— 境界锁已删除。旧档把满层写成「数据层数」（那时还没有大成层），
 * 这里在进度已满时把它抬到大成层，免得老存档显示成「差一层」。
 */
export function currentLayerOf(book: TechniqueBookLike | null | undefined, realm?: unknown): number {
  void realm;
  const total = totalLayersOf(book);
  const explicit = num((book as any)?.当前层, 0);
  const pct = bookProgressPct(book);
  const derived = layerFromProgress(book, pct);
  if (explicit > 0) {
    if (pct >= 100) return Math.min(total, Math.max(explicit, derived));
    // 进度推出来的层比写的更高时以进度为准：AI 常在书里写死 `当前层: 1` 之后再不更新，
    // 只看显式值的话，经验一路涨、页面却永远停在第 1 层。
    return Math.max(1, Math.min(total, Math.max(explicit, derived)));
  }
  return derived;
}

/**
 * 【R56】这本书的「修炼速度」逐层曲线（第一层 30%、其余平分 70%）。
 *
 * 份数就是**总层数**（含修满才进的大成层），所以精良 4 层书是 4 份：30% / 23% / 23% / 24%。
 * 先算全书总量（并夹到单样 20% 额度），再摊到各层 —— 直接逐层累加原始值的话，
 * 一本 10 层各 +3% 的书页面上会显示 30%，而计算器只按 20% 算。
 */
function speedCurveOf(book: TechniqueBookLike | null | undefined): number[] {
  const layers = layersOf(book);
  if (!layers.length) return [];
  const raw = layers.reduce((sum, l) => sum + num(l.修炼速度加成, DEFAULT_LAYER_SPEED_BONUS), 0);
  const total = Math.min(TECHNIQUE_ATTR_CAP_PCT, Math.max(0, raw));
  return firstLayerHeavyCurve(total, layers.length);
}

/** 修到某层累计获得的修炼速度（百分比） */
export function speedBonusAtLayer(book: TechniqueBookLike | null | undefined, layer: number): number {
  return cumulativeOfCurve(speedCurveOf(book), layer);
}

/**
 * 【R56】第 layer 层**本层新增**的修炼速度（不是累计）。
 * 层级列表里要「加什么显示什么」：这一层给了多少就写多少，
 * 没给的层就什么都不写（不要写「本层不增修炼速度」这种废话）。
 */
export function speedGainAtLayer(book: TechniqueBookLike | null | undefined, layer: number): number {
  const curve = speedCurveOf(book);
  if (!curve.length) return 0;
  const idx = Math.max(1, Math.min(curve.length, Math.floor(num(layer, 1)) || 1)) - 1;
  return curve[idx] ?? 0;
}

/** 五行标签全集（顺序固定，用于稳定显示） */
export const FIVE_ELEMENTS = ['金', '木', '水', '火', '土'] as const;

/** [R53] 复合属性标签（风雷光血暗），排在五行之后 */
export const COMPOSITE_ELEMENTS_LIST = ['风', '雷', '光', '血', '暗'] as const;

/** 功法 / 法术可用的属性标签全集：五行 + 复合 */
export const TECHNIQUE_ELEMENTS = [...FIVE_ELEMENTS, ...COMPOSITE_ELEMENTS_LIST] as const;

/**
 * 归一属性标签。
 * 容忍模型写成「金属性」「金系」「金、火」「金/火」，统一收成 ['金'] / ['金','火']。
 * [R53] 复合属性（风/雷/光/血/暗）也算合法标签 —— 之前只认五行，复合标签会被整条丢掉，
 * 导致「风系功法」在页面与判定里都变成无属性。输出顺序固定：五行在前、复合在后。
 */
export function normalizeElementTags(tags: unknown): string[] {
  const list = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(/[,，、/／\s]+/)
      : [];
  const found = new Set<string>();
  for (const raw of list) {
    const s = String(raw ?? '');
    if (!s) continue;
    for (const k of TECHNIQUE_ELEMENTS) if (s.includes(k)) found.add(k);
  }
  return TECHNIQUE_ELEMENTS.filter((k) => found.has(k));
}

/** 功法的属性标签（通用功法返回空数组） */
export function techniqueElementsOf(book: TechniqueBookLike | null | undefined): string[] {
  return normalizeElementTags((book as any)?.属性标签 ?? (book as any)?.属性);
}

/**
 * 法术的属性标签，并强制与所属功法「适配」。
 *
 * 规则（玩家能直接看懂的版本）：法术至少有一个属性，且这个属性必须是功法已经有的；
 * 所以这里做两件事 —— 缺省时继承功法的第一个属性，越界（功法没有的属性）直接剔掉，
 * 剔完为空就退回功法的第一个属性。通用功法没有属性，法术可自便。
 */
export function skillElementsOf(
  book: TechniqueBookLike | null | undefined,
  skill: TechniqueSkillLike | null | undefined,
): string[] {
  const own = normalizeElementTags((skill as any)?.属性标签 ?? (skill as any)?.属性);
  const bookTags = techniqueElementsOf(book);
  if (!bookTags.length) return own;
  //[R53] 复合功法放宽一层：法术标签只要属于「功法所需五行」之一，即视为适配。
  // 例：《御风诀》标「风」（= 水+金），其法术标「水」或「金」都合法，不会被改写成「风」。
  const bookRoots = requiredRootsOf(bookTags).五行 as string[];
  const adapted = own.filter((e) => {
    if (bookTags.includes(e)) return true;
    const ownRoots = requiredRootsOf([e]).五行 as string[];
    return ownRoots.length > 0 && ownRoots.every((r) => bookRoots.includes(r));
  });
  return adapted.length ? adapted : bookTags.slice(0, 1);
}

/** 某个法术需要功法修到第几层才解锁（0 = 不限层，只受熟练度阈值约束） */
export function unlockLayerOf(skill: TechniqueSkillLike | null | undefined): number {
  const raw = num((skill as any)?.解锁层, 0);
  return raw > 0 ? Math.min(MAX_LAYER_NODES, Math.floor(raw)) : 0;
}

/**
 * 某法术是否已解锁：只看层数（解锁层缺省=1，也就是「学会即解锁」）。
 *
 * 【R66 口径变更】`熟练度要求` 不再参与解锁。
 * 玩家定的规矩是「功法附带的法术通常第一层就全部解锁」，而旧代码把 熟练度要求
 * （0-100 的功法进度）也当一道闸，等于让法术变相卡在书的中段，和这条规矩直接冲突。
 * 这个字段保留下来只作「强度档」：老存档没写 阶 时用它推阶、推耗法，不决定能不能用。
 */
export function isSkillUnlocked(
  book: TechniqueBookLike | null | undefined,
  skill: TechniqueSkillLike,
  realm?: unknown,
): boolean {
  const needLayer = unlockLayerOf(skill);
  if (needLayer > 0) {
    const layer = currentLayerOf(book, realm);
    if (layer < needLayer) return false;
  }
  return true;
}
