/**
 * 功法经验值：一本书从 0 修到「大成」总共要多少点灵气。
 *
 * 口径（玩家定稿）：**修满的总经验 = 该品级对应境界整段修为 × 递减系数**，
 * 每高一档，系数少 10%：
 *
 *   常见 2 层 · 练气 → 0→练气后期圆满 × 100% = 7,470
 *   普通 3 层 · 筑基 → 0→筑基后期圆满 ×  90% = 14,985
 *   精良 4 层 · 金丹 → 0→金丹后期圆满 ×  80% = 66,600
 *   优秀 5 层 · 元婴 → 0→元婴后期圆满 ×  70% = 116,550
 *   稀世 6 层 · 化神 → 0→化神后期圆满 ×  60% = 199,800
 *   史诗 7 层 · 炼虚 → 0→炼虚后期圆满 ×  50% = 333,000
 *   传说 8 层 · 合体 → 0→合体后期圆满 ×  40% = 532,800
 *   神话 9-10 层 · 渡劫 → 0→渡劫后期圆满 × 30% = 799,200
 *
 * 为什么系数递减：功法品级越高，越省「单位境界的灵气」——但参照的境界整段本身
 * 是成倍膨胀的，所以**总经验仍然是单调递增**的（一本神话书依旧比常见书贵 107 倍）。
 *
 * 经验从哪来：运转这本书修炼时，境界涨多少修为，这本书就涨多少经验。
 * 因此「功法经验」与「境界修为」是同一份点数，双记而不同源，见
 * AIBidirectionalSystem 的 `_accrueTechniqueExperience`。
 *
 * 本模块只算数，不读存档结构，能进冒烟测试的单文件编译。
 */
import { totalProgressOfRealm } from '@/shared/constants/cultivationRequirement';
import { techniqueTierOfLayers, type TechniqueTierKey } from '@/shared/data/techniqueTiers';

/** 功法总层数上限（含大成层） */
const MAX_LAYERS = 10;
const DEFAULT_LAYERS = 4;

/** 需要读的字段：只描述本模块真正用到的，方便旧档对象直接喂进来 */
export interface TechniqueXpSource {
  总层数?: number;
  层级?: Array<{ 层?: number }>;
  /** 累计经验值（权威字段） */
  经验值?: number;
  /** 旧档的百分比进度，没有 经验值 时按它折算 */
  修炼进度?: number;
}

/** 一个品级的经验口径：参照哪一境、打几折 */
export interface TechniqueXpPlan {
  境界: string;
  系数: number;
}

/**
 * 品级 → 参照境界 + 系数。**顺序即高低**，与 techniqueTiers.TECHNIQUE_TIERS 一一对应。
 * 改这张表等于改全世界的功法修炼节奏，必须同时跑 test:compat 的 [R64] 段。
 */
export const TECHNIQUE_XP_PLAN: Record<TechniqueTierKey, TechniqueXpPlan> = {
  常见: { 境界: '练气', 系数: 1.0 },
  普通: { 境界: '筑基', 系数: 0.9 },
  精良: { 境界: '金丹', 系数: 0.8 },
  优秀: { 境界: '元婴', 系数: 0.7 },
  稀世: { 境界: '化神', 系数: 0.6 },
  史诗: { 境界: '炼虚', 系数: 0.5 },
  传说: { 境界: '合体', 系数: 0.4 },
  神话: { 境界: '渡劫', 系数: 0.3 },
};

const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/** 书的总层数（2~10，含大成层）：显式字段 → 层级数组长度 +1 → 4 层兜底 */
export function layerCountOfBook(book: TechniqueXpSource | null | undefined): number {
  if (!book) return DEFAULT_LAYERS;
  const explicit = num((book as any).总层数, 0);
  if (explicit > 0) return Math.max(2, Math.min(MAX_LAYERS, Math.floor(explicit)));
  const list = (book as any).层级;
  // 数据里只有 N-1 条层级，总层数比它多一（修满才进的大成）
  if (Array.isArray(list) && list.length) return Math.max(2, Math.min(MAX_LAYERS, list.length + 1));
  return DEFAULT_LAYERS;
}

/** 这本书属于哪个品级（层数的读数，不另存字段） */
export function tierKeyOfBook(book: TechniqueXpSource | null | undefined): TechniqueTierKey {
  return techniqueTierOfLayers(layerCountOfBook(book)).key;
}

/** 这本书的经验口径 */
export function xpPlanOfBook(book: TechniqueXpSource | null | undefined): TechniqueXpPlan {
  return TECHNIQUE_XP_PLAN[tierKeyOfBook(book)] ?? TECHNIQUE_XP_PLAN.精良;
}

/**
 * 修满这本书需要多少经验（= 多少点修为）。
 * 参照境界整段之和 × 系数，四舍五入到整数。
 */
export function totalExperienceOf(book: TechniqueXpSource | null | undefined): number {
  const plan = xpPlanOfBook(book);
  const base = totalProgressOfRealm(plan.境界);
  const total = Math.round(base * plan.系数);
  return total > 0 ? total : 1;
}

/**
 * 当前累计经验。
 *
 * 权威字段是 `经验值`；旧存档只有 0-100 的 `修炼进度`，按「百分比 × 总经验」折算，
 * 这样老档一进来就落在正确的层数与进度上，不需要迁移脚本先跑一遍。
 */
export function experienceOf(book: TechniqueXpSource | null | undefined): number {
  const total = totalExperienceOf(book);
  const explicit = num((book as any)?.经验值, -1);
  if (explicit >= 0) return Math.max(0, explicit);
  const pct = Math.max(0, Math.min(100, num((book as any)?.修炼进度, 0)));
  return Math.round((pct / 100) * total);
}

/** 经验 → 百分比（0-100，保留一位小数） */
export function progressPctOf(experience: unknown, total: unknown): number {
  const t = num(total, 0);
  if (!(t > 0)) return 0;
  const e = Math.max(0, num(experience, 0));
  return Math.round(Math.min(100, (e / t) * 100) * 10) / 10;
}

/** 这本书当前的完成度（0-100） */
export function bookProgressPct(book: TechniqueXpSource | null | undefined): number {
  return progressPctOf(experienceOf(book), totalExperienceOf(book));
}

/** 还差多少经验修满（已满返回 0） */
export function remainingExperienceOf(book: TechniqueXpSource | null | undefined): number {
  const total = totalExperienceOf(book);
  return Math.max(0, total - experienceOf(book));
}

/** 展示用：「2,340 / 7,470」（千分位，避免四位以上数字读不出来） */
export function experienceText(book: TechniqueXpSource | null | undefined): string {
  const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
  return `${fmt(experienceOf(book))} / ${fmt(totalExperienceOf(book))}`;
}
