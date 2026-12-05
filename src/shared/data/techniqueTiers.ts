/**
 * 功法品级，全项目唯一权威定义。
 *
 * 品级直接沿用物品那套八级品质，不另造名字：
 *   常见｜普通｜精良｜优秀｜稀世｜史诗｜传说｜神话
 * 由**总层数**驱动，与八境对应：
 *   常见 2 层练气｜普通 3 层筑基｜精良 4 层金丹｜优秀 5 层元婴
 *   稀世 6 层化神｜史诗 7 层炼虚｜传说 8 层合体｜神话 9-10 层渡劫
 *
 * 【第 65 轮】总层数含「修满才进的大成层」：0<x<100 算第 1 层，100% 进第 2 层，
 * 所以一本常见功法就是 2 层（数据里只写 1 条层级）。层数上限 10。
 *
 * 沿用品质词是为了背包、装备、材料、功法共用一套词汇和配色，
 * 免得出现「品质写神话、品级写玄品」这种自相矛盾。品级是层数的读数，不另存字段，
 * 否则迟早出现「神话 · 3 层书」。层数对应的境界见 techniqueLayers.REALM_CAP_BY_LAYERS。
 *
 * 本文件零依赖，技术层与测试链可直接引用。
 */

/**
 * 与物品八级品质逐字相同。本文件零依赖，所以不 import QualityType，直接写字面量；
 * 两边必须一字不差，才能把 tier.key 直接赋给 QualityInfo.quality。
 */
export type TechniqueTierKey = '常见' | '普通' | '精良' | '优秀' | '稀世' | '史诗' | '传说' | '神话';

export interface TechniqueTierMeta {
  /** 品级名（= 物品品质名） */
  key: TechniqueTierKey;
  /** 序，1 = 最低 */
  序: number;
  /** 对应的修炼大境界 */
  境界: string;
  /** 该品级功法的层数（也是它的境界天花板来源） */
  层数: number;
  /** 能加几样属性（R52 的「槽位」） */
  槽位: number;
  /** 每层加成的建议区间 [下限, 上限]（百分比） */
  幅度: [number, number];
  /** 一句话描述，写进功法页与提示词 */
  描述: string;
}

/**
 * 八级品级表。**顺序即高低**，`层数` 与 `REALM_CAP_BY_LAYERS` 必须一致（9 与 10 层同属神话）。
 * 层数含大成层：常见 2 层 = 1 条层级 + 修满那一重。
 */
export const TECHNIQUE_TIERS: readonly TechniqueTierMeta[] = [
  { key: '常见', 序: 1, 境界: '练气', 层数: 2, 槽位: 1, 幅度: [0.5, 1.5], 描述: '引气入体的粗浅法门，只够踏进仙路。' },
  { key: '普通', 序: 2, 境界: '筑基', 层数: 3, 槽位: 1, 幅度: [1, 2.5], 描述: '乡野散修手抄的筑基之法。' },
  { key: '精良', 序: 3, 境界: '金丹', 层数: 4, 槽位: 2, 幅度: [2, 4], 描述: '宗门入门的正经功法，修到金丹即止。' },
  { key: '优秀', 序: 4, 境界: '元婴', 层数: 5, 槽位: 2, 幅度: [2.5, 5], 描述: '小门派内门真传，可望元婴。' },
  { key: '稀世', 序: 5, 境界: '化神', 层数: 6, 槽位: 2, 幅度: [3, 6], 描述: '一域镇派之功，足以化神。' },
  { key: '史诗', 序: 6, 境界: '炼虚', 层数: 7, 槽位: 2, 幅度: [3.5, 7], 描述: '大宗门嫡传，可炼虚合道。' },
  { key: '传说', 序: 7, 境界: '合体', 层数: 8, 槽位: 3, 幅度: [4, 7.5], 描述: '上古仙真所遗，直指合体。' },
  { key: '神话', 序: 8, 境界: '渡劫', 层数: 9, 槽位: 3, 幅度: [4, 8], 描述: '完整大道传承，渡劫境内仍可再进。' },
] as const;

/** 品级名 → 元数据 */
const TIER_BY_KEY = new Map<string, TechniqueTierMeta>(TECHNIQUE_TIERS.map((t) => [t.key, t]));

/**
 * 旧名 → 八级品质。用于读旧存档、旧提示词残留：
 *   · 旧五档：残缺 → 常见｜下品 → 普通｜中品 → 精良｜上品 → 优秀｜极品 → 神话
 *   · 曾短暂用过的八品名（凡品…道品）也一并认，免得那批数据落成「认不出」而回落兜底
 */
const TIER_ALIAS: Record<string, TechniqueTierKey> = {
  残缺: '常见',
  下品: '普通',
  中品: '精良',
  上品: '优秀',
  极品: '神话',
  凡品: '常见',
  黄品: '普通',
  玄品: '精良',
  地品: '优秀',
  天品: '稀世',
  圣品: '史诗',
  仙品: '传说',
  道品: '神话',
};

/** 按品级名（含旧名）取元数据；认不出返回 null */
export function techniqueTierByName(name: unknown): TechniqueTierMeta | null {
  const raw = String(name ?? '').trim().replace(/[·\s].*$/, '');
  if (!raw) return null;
  const hit = TIER_BY_KEY.get(raw) ?? TIER_BY_KEY.get(TIER_ALIAS[raw] ?? '');
  return hit ?? null;
}

/**
 * 由总层数取品级。**这是唯一的驱动**：2 层常见、4 层精良、9 层以上神话。
 * 总层数含大成层，合法区间 2~10（超出夹到两端）。
 */
export function techniqueTierOfLayers(layers: unknown): TechniqueTierMeta {
  const n = Math.floor(Number(layers));
  const safe = Number.isFinite(n) ? Math.max(2, Math.min(10, n)) : 4;
  // 9 与 10 层同属神话：2→0、3→1 … 9→7、10→7
  const idx = Math.min(TECHNIQUE_TIERS.length - 1, safe - 2);
  return TECHNIQUE_TIERS[idx];
}

/**
 * 由 0-10 的 grade 折算出所属品级（只给没有层数信息的旧存档用）。
 *
 * 为什么用 floor 而不是 round：
 *   11 个 grade 格要铺 8 个档，用 round 会让 grade 8/9 一起跳到传说，
 *   于是旧存档里「grade 8 的上品书」突然变成 3 槽、额度 60%，凭空变强。
 *   floor 让高档更靠上：grade 8 → 史诗（2 槽），与旧的「上品 2 槽」一致，
 *   grade 10 才是神话（3 槽）。
 *
 * grade → 品级：0~1 常见｜2 普通｜3~4 精良｜5 优秀｜6~7 稀世｜8 史诗｜9 传说｜10 神话
 */
export function techniqueTierOfGrade(grade: unknown): TechniqueTierMeta {
  const g = Number(grade);
  if (!Number.isFinite(g)) return TECHNIQUE_TIERS[2];
  const clamped = Math.max(0, Math.min(10, g));
  const idx = Math.min(TECHNIQUE_TIERS.length - 1, Math.floor((clamped / 10) * (TECHNIQUE_TIERS.length - 1)));
  return TECHNIQUE_TIERS[idx];
}

/**
 * 品级 → 代表 grade（0-10），供旧的世界功法库按 grade 匹配。
 *
 * 取的是**档位中点**而非档位下沿，这样 `techniqueTierOfGrade(gradeOfTier(t)) === t` 恒成立：
 *   常见 1｜普通 2｜精良 4｜优秀 5｜稀世 6｜史诗 8｜传说 9｜神话 10
 * 若用下沿（0/1/3/4/6/7/9/10），普通的 1 会被 floor 折回常见，反算就闭环不了。
 */
export function gradeOfTier(tier: TechniqueTierMeta): number {
  const mid = (tier.序 - 1 + 0.5) / (TECHNIQUE_TIERS.length - 1);
  return Math.max(0, Math.min(10, Math.round(mid * 10)));
}

/**
 * 品级的展示文案。
 *
 * 【第 57 轮改】只给品级名，不再带「· 可修至金丹」——
 * 境界天花板已经写进功法描述那句模板里（「可修炼至金丹期」），
 * 同一个信息在一屏里出现三次是噪音。层数仍决定天花板，只是换了展示位置。
 */
export function techniqueTierText(tier: TechniqueTierMeta): string {
  return tier.key;
}
