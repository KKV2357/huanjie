/**
 * 灵气浓度，全项目唯一口径。
 *
 * 世界基准：修仙 30、古代 20、现代 10。
 * 聚落修正：城市 ×0.7，乡村 ×1.3，乡镇与荒野不增不减。
 * 聚灵阵最多再提 30%（外界 50 → 阵内 65）。
 * 灵脉、洞天福地、绝灵地直接给绝对浓度，覆盖世界基准。
 *
 * 30 点是「修为 1.0/天」的基准刻度，灵气系数 = 浓度 ÷ 30。
 * 所以 60 点是两倍速，10 点是三分之一速。这不是形容词刻度，直接乘在每日修为上。
 *
 * 城里的修士要出城修行：人气、烟火、阵法与灵脉抽吸把灵气稀释掉了。
 * 这是硬数值，城里长住的人寿元往往走不完金丹以后的路。
 *
 * 不依赖业务代码，utils / store / service / prompt 都从这里取规则。
 */

// ============================================================================
// 刻度
// ============================================================================

/**
 * 世界三分类。与 data/worldGenres 的 WorldGenre 同值，这里**故意不 import** ——
 * 那个模块会带进一串世界观数据，测试编译链（tsconfig.test-utils）不需要跟着变。
 */
export type QiWorldGenre = '现代' | '古代' | '修仙';

/** 灵气系数基准：30 点 = 1.0 倍（修仙世界常态） */
export const QI_REFERENCE = 30;

/** 三界的灵气基准浓度 */
export const QI_WORLD_BASE: Record<QiWorldGenre, number> = {
  修仙: 30,
  古代: 20,
  现代: 10,
};

/** 世界的白话名（提示词、界面用） */
export const QI_WORLD_LABEL: Record<QiWorldGenre, string> = {
  修仙: '修仙世界',
  古代: '古代世界',
  现代: '现代世界',
};

/** 聚落类型：城市 −30%、乡镇不增不减、乡村 +30% */
export type QiSettlement = '城市' | '乡镇' | '乡村';

export const QI_SETTLEMENT_FACTOR: Record<QiSettlement, number> = {
  城市: 0.7,
  乡镇: 1.0,
  乡村: 1.3,
};

/** 聚灵阵上限：比外界灵气浓度再提 30%（外界 50 → 阵内 65） */
export const QI_FORMATION_MAX_BONUS = 0.3;

/** 阵法品阶 → 加成（下品 10%、中品 20%、上品/极品 30%） */
export const QI_FORMATION_GRADE: Record<string, number> = {
  下品: 0.1,
  中品: 0.2,
  上品: 0.3,
  极品: 0.3,
};

// ============================================================================
// 特殊地形（另算：给绝对浓度，覆盖世界基准）
// ============================================================================

export interface QiTerrain {
  名称: string;
  浓度: number;
  说明: string;
}

/**
 * 地形浓度表。用法：**取用其中一行的绝对浓度**，不再叠世界基准；
 * 聚落修正与聚灵阵仍可叠（城中灵脉会被抽薄，山中灵脉才是完整的）。
 */
export const QI_TERRAIN_TABLE: QiTerrain[] = [
  { 名称: '绝灵死地', 浓度: 3, 说明: '灵气被抽干的荒漠古战场，法力回不上来，连储物袋都在渗漏' },
  { 名称: '凡俗尘世', 浓度: 10, 说明: '人间烟火压过灵气，只够温养经脉，养不出修士' },
  { 名称: '寻常乡野', 浓度: 20, 说明: '古代世界的常态：田畴阡陌，灵气薄而不绝' },
  { 名称: '寻常山野', 浓度: 30, 说明: '修仙世界的常态：灵机散在山川草木之间，够修、不够猛' },
  { 名称: '灵气稀薄之地', 浓度: 15, 说明: '灵脉断流处，打坐半日不如乡野一个时辰' },
  { 名称: '灵脉支流', 浓度: 45, 说明: '地脉分出的一缕，宗门多建于此，弟子修行的下限' },
  { 名称: '灵脉主脉', 浓度: 60, 说明: '地脉正身之上，大宗山门、洞府所在，两倍于常蕴' },
  { 名称: '洞天福地', 浓度: 90, 说明: '自成一方小天地的秘境，三倍常蕴，非大机缘不得入' },
  { 名称: '上古灵眼', 浓度: 110, 说明: '天地未分时留下的一眼灵泉，灵气近乎凝液' },
];

/** 按名字取地形浓度；找不到返回 null（调用方回落到世界基准） */
export function terrainDensityOf(name: unknown): number | null {
  const key = String(name ?? '').trim();
  if (!key) return null;
  const hit = QI_TERRAIN_TABLE.find((t) => t.名称 === key);
  return hit ? hit.浓度 : null;
}

/** 浓度 → 地形名（给界面与提示词找参照） */
export function terrainNameOf(density: number): string {
  let best = QI_TERRAIN_TABLE[0];
  let gap = Math.abs(density - best.浓度);
  for (const t of QI_TERRAIN_TABLE) {
    const d = Math.abs(density - t.浓度);
    if (d < gap) {
      gap = d;
      best = t;
    }
  }
  return best.名称;
}

// ============================================================================
// 浓度 → 档位（文案口径）
// ============================================================================

export interface QiTier {
  档: string;
  /** 闭区间下限 */
  起: number;
  /** 闭区间上限 */
  止: number;
  说明: string;
}

/**
 * 档位按「30 = 常蕴」重排（旧口径以 50 为中点，已作废）：
 * 现代城市 7 落在「枯竭」，灵脉主脉 60 落在「浓郁」。
 */
export const QI_TIERS: QiTier[] = [
  { 档: '枯竭', 起: 0, 止: 9, 说明: '几乎无灵，靠灵石硬撑' },
  { 档: '稀薄', 起: 10, 止: 19, 说明: '现代世界常态，杯水车薪' },
  { 档: '偏薄', 起: 20, 止: 29, 说明: '古代世界常态，修得慢' },
  { 档: '常蕴', 起: 30, 止: 44, 说明: '修仙世界常态，基准速度' },
  { 档: '充沛', 起: 45, 止: 59, 说明: '灵脉支流，宗门弟子待遇' },
  { 档: '浓郁', 起: 60, 止: 79, 说明: '灵脉主脉，长老洞府' },
  { 档: '极盛', 起: 80, 止: 200, 说明: '洞天福地、上古灵眼' },
];

export function qiTierOf(density: unknown): QiTier {
  const d = Math.max(0, Number(density) || 0);
  return QI_TIERS.find((t) => d >= t.起 && d <= t.止) ?? QI_TIERS[0];
}

// ============================================================================
// 灵气系数
// ============================================================================

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * 灵气系数 = 浓度 ÷ 30。
 * 缺省（undefined/null/非数）按 30 处理 —— 旧存档没有这个字段，不能因此把修炼归零。
 */
export function qiFactorOf(density: unknown): number {
  // null / '' / undefined 一律当「没记录」，回落 30；只有明确的数字 0 才是「绝灵」
  if (density === null || density === undefined || density === '') return 1;
  const n = Number(density);
  const d = Number.isFinite(n) ? Math.max(0, n) : QI_REFERENCE;
  return round2(d / QI_REFERENCE);
}

// ============================================================================
// 一次算清一个地点的浓度
// ============================================================================

export interface QiDensityInput {
  /** 世界类型，缺省按修仙 */
  世界?: QiWorldGenre;
  /** 聚落类型，缺省按乡镇（不增不减） */
  聚落?: QiSettlement | '';
  /** 特殊地形名（见 QI_TERRAIN_TABLE）；给了就用它的绝对浓度，忽略世界基准 */
  地形?: string;
  /** 聚灵阵加成（0-0.3），缺省 0；超过 0.3 一律按 0.3 算 */
  聚灵阵?: number;
  /** 直接指定外界浓度（AI 已经算好的情况），优先于世界/地形 */
  外界?: number;
}

export interface QiDensityResult {
  /** 最终浓度（已含聚落与阵法） */
  浓度: number;
  /** 外界浓度（未叠阵法） */
  外界: number;
  /** 灵气系数 = 浓度 ÷ 30 */
  系数: number;
  档: string;
  明细: string;
}

/* 将阵法加成限制在 0-30%，同时拦截「聚灵阵加 100%」这类写法 */
export function clampFormationBonus(bonus: unknown): number {
  const n = Number(bonus);
  if (!Number.isFinite(n)) return 0;
  return Math.min(QI_FORMATION_MAX_BONUS, Math.max(0, n));
}

/**
 * 地点灵气浓度：
 *   外界 = 地形浓度（有地形）｜否则世界基准
 *   浓度 = 外界 × 聚落系数 × (1 + 聚灵阵)
 * 结果取整到 1 点（浓度是「点数」，与八司同一套截断口径）。
 */
export function resolveQiDensity(input: QiDensityInput = {}): QiDensityResult {
  const world: QiWorldGenre = input.世界 ?? '修仙';
  const base = QI_WORLD_BASE[world] ?? QI_REFERENCE;
  const terrain = terrainDensityOf(input.地形);
  let outside = terrain ?? base;
  if (Number.isFinite(Number(input.外界))) outside = Math.max(0, Number(input.外界));

  const settlement = (input.聚落 ?? '') as QiSettlement | '';
  const settleFactor = settlement && QI_SETTLEMENT_FACTOR[settlement] ? QI_SETTLEMENT_FACTOR[settlement] : 1;
  const formation = clampFormationBonus(input.聚灵阵);

  const 浓度 = Math.round(outside * settleFactor * (1 + formation));
  const 外界 = Math.round(outside * settleFactor);

  const parts = [`${terrain != null ? `地形${input.地形}` : QI_WORLD_LABEL[world]} ${outside}`];
  if (settleFactor !== 1) parts.push(`聚落${settlement} ×${settleFactor}`);
  if (formation > 0) parts.push(`聚灵阵 +${Math.round(formation * 100)}%`);
  parts.push(`= ${浓度}`);

  return {
    浓度,
    外界,
    系数: qiFactorOf(浓度),
    档: qiTierOf(浓度).档,
    明细: parts.join(' → '),
  };
}

// ============================================================================
// 提示词用长文本
// ============================================================================

/** 一行算式口径，给 AI 与界面看 */
export function qiRuleText(): string {
  return [
    `灵气浓度：修仙世界 ${QI_WORLD_BASE.修仙}｜古代世界 ${QI_WORLD_BASE.古代}｜现代世界 ${QI_WORLD_BASE.现代}（基准 ${QI_REFERENCE} 点 = 灵气系数 1.0）`,
    `聚落：城市 ×${QI_SETTLEMENT_FACTOR.城市}（−30%）｜乡镇 ×1.0｜乡村 ×${QI_SETTLEMENT_FACTOR.乡村}（+30%）`,
    `聚灵阵：最多在外界浓度上再 +${Math.round(QI_FORMATION_MAX_BONUS * 100)}%（外界 50 → 阵内 65），下品 +10%｜中品 +20%｜上品/极品 +30%`,
    `特殊地形另算（取绝对浓度，不再叠世界基准）：${QI_TERRAIN_TABLE.map((t) => `${t.名称}=${t.浓度}`).join('｜')}`,
    `灵气系数 = 浓度 ÷ ${QI_REFERENCE}（30 → 1.0｜60 → 2.0｜10 → 0.33）`,
  ].join('\n');
}

/** 档位表文本 */
export function qiTierText(): string {
  return QI_TIERS.map((t) => `${t.档} ${t.起}-${t.止}（${t.说明}）`).join('｜');
}
