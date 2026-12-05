/**
 * 修为获取（修炼速度）。
 *
 * 唯一公式：
 *   修为/日 = 1.0 × 悟性系数 × 灵根系数 × 功法系数 × 灵气系数 × 时辰系数 × 辅助系数 × 装备系数
 *
 * 七个因子：
 *   悟性 = 悟性 ÷ 10（10 得 1.0，20 得 2.0）
 *   灵根 = 所修功法的对应五行点数分档，10 点得 1.0，每多 10 点 +0.1，100 点 1.9；
 *          不足 10 点表示修不了这一系，通用功法取五系最高（见 data/spiritRoots.ts）
 *   功法 = 1 + 自带加成 + 层数加成，合计硬顶 20%。品级与速度无关，
 *          追求威力的书可以一点速度都不给，低级功法也可能专精晋升顶到 +20%
 *   灵气 = 灵气浓度 ÷ 30（30 得 1.0，60 得 2.0，10 得 0.33）
 *   时辰 = 每日修炼时辰 ÷ 6，封顶 6 时辰即 12 小时，满修得 1.0
 *   辅助 = 1 + 丹药（最多 20%）+ 灵石灵物（最多 10%），合计封顶 1.30
 *   装备 = 1 + 身上法宝/法器给的修炼速度，合计封顶 30%（constants/equipmentSlots.ts 的 EQUIP_SPEED_CAP）
 *          单列一个因子，不和「辅助」混，免得吃了丹药再穿件法宝就把 10% 那道口子顶穿
 *
 * 参照：悟性 20、单灵根 100、功法 1.2、灵气 30、6 时辰 = 4.56/日；
 * 悟性 10、灵根 90、无功法、灵气 30 = 1.80/日。每段所需修为见 cultivationRequirement。
 *
 * 提示词、AI 状态速览、角色页都读这里，别在别处再乘一遍灵气或时辰。
 */
import type { ElementPoints } from '@/shared/data/spiritRoots';
import { cultivationSpeedForTechnique, maxCultivationSpeed } from '@/shared/data/spiritRoots';
import { currentLayerOf, speedBonusAtLayer } from '@/engine/rules/technique/techniqueLayers';
import { QI_REFERENCE, qiFactorOf } from '@/shared/constants/spiritualQi';
import { requiredProgressFor } from '@/shared/constants/cultivationRequirement';
import { EQUIP_SPEED_CAP, equipmentAggregate } from '@/shared/constants/equipmentSlots';

// ============================================================================
// 常量
// ============================================================================

/** 基础修为获取（刻度锚点，不做任何加成） */
export const BASE_CULTIVATION_GAIN = 1.0;

/** 悟性基准：10 点 = 1.0 倍 */
export const COMPREHENSION_BASELINE = 10;

/** 每日修炼时辰上限：6 时辰 = 12 小时，就是这个世界的「满修」 */
export const DAILY_TIME_CAP = 6;

/** 丹药加成上限：顶级丹药 +20% */
export const PILL_BONUS_CAP = 0.2;

/** 灵石/灵物加成上限：+10% */
export const TREASURE_BONUS_CAP = 0.1;

/** 装备给的修炼速度上限：+30%（一圈法宝堆起来也就这个数） */
export const EQUIP_SPEED_BONUS_CAP = EQUIP_SPEED_CAP;

/**
 * 功法类的修炼速度增幅上限是 20%，且这 20% 已经包含层级累加。
 * 品级（常见…神话）只影响威力、法术数量、属性加成的档位，**不影响修炼速度** ——
 * 一本《引气诀》若专精晋升，可以顶满 +20%；一部神话剑典若全点在杀伐上，加成就是 0。
 */
export const TECHNIQUE_SPEED_BONUS_CAP = 0.2;

// ============================================================================
// 因子
// ============================================================================

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

// 3.045 这类数在二进制里会落成 3.044999…，先补 EPSILON 再取整，避免 3.045 → 3.04
const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** 悟性系数 = 悟性 ÷ 10 */
export function comprehensionFactor(comprehension: unknown): number {
  return round2(Math.max(0, num(comprehension)) / COMPREHENSION_BASELINE);
}

/**
 * 灵根系数。
 * @param points 五行点数（缺省/null 视为「未记录」→ 取 1.0，不要因缺数据把修炼直接归零）
 * @param techniqueTags 所修功法的属性标签；缺省或通用功法取五系最高
 */
export function spiritRootFactor(
  points: Partial<ElementPoints> | null | undefined,
  techniqueTags?: unknown,
): number {
  if (!points || typeof points !== 'object') return 1.0;
  const full = {
    金: num(points.金), 木: num(points.木), 水: num(points.水), 火: num(points.火), 土: num(points.土),
  } as ElementPoints;
  const tags = Array.isArray(techniqueTags) ? techniqueTags : techniqueTags ? [techniqueTags] : [];
  return tags.length ? cultivationSpeedForTechnique(full, tags) : maxCultivationSpeed(full);
}

/**
 * 功法系数 = 1 + min(20%, 功法自带加成 + 已修各层加成)。
 *
 * 品级不参与计算：常见功法也可能 +20%，神话功法也可能 +0%。
 * 两个入参都是「百分比」（写 20 就是 +20%），合计超过 20% 一律按 20% 算。
 *
 * @param techniqueBonusPercent 功法写在书上的自带加成（百分比，可省）
 * @param layerSpeedBonusPercent 已修各层「修炼速度加成」之和（百分比）
 */
export function techniqueFactor(
  techniqueBonusPercent: unknown = 0,
  layerSpeedBonusPercent: unknown = 0,
): number {
  const flat = Math.max(0, num(techniqueBonusPercent));
  const layer = Math.max(0, num(layerSpeedBonusPercent));
  const total = Math.min(TECHNIQUE_SPEED_BONUS_CAP * 100, flat + layer);
  return round2(1 + total / 100);
}

/** 灵气系数 = 浓度 ÷ 30（缺省按 30 处理，旧存档不会归零） */
export function qiFactor(density: unknown): number {
  return qiFactorOf(density);
}

/**
 * 时辰系数 = 每日时辰 ÷ 6，夹在 0-6 之间。
 * 不填按 6（满修）；填 3 就是「只修半天」，速度正好一半。
 */
export function timeFactor(hoursPerDay: unknown): number {
  const raw = Number(hoursPerDay);
  const h = Number.isFinite(raw) ? Math.min(DAILY_TIME_CAP, Math.max(0, raw)) : DAILY_TIME_CAP;
  return round2(h / DAILY_TIME_CAP);
}

/**
 * 辅助系数 = 1 + 丹药 + 道具。
 * 传进来的若是「百分比」（如 20），按 20% 处理；超过上限一律夹住。
 */
export function auxiliaryFactor(pillPercent: unknown = 0, treasurePercent: unknown = 0): number {
  const pill = Math.min(PILL_BONUS_CAP, Math.max(0, num(pillPercent)) / 100);
  const treasure = Math.min(TREASURE_BONUS_CAP, Math.max(0, num(treasurePercent)) / 100);
  return round2(1 + pill + treasure);
}

/**
 * 装备系数 = 1 + 装备修炼速度，封顶 +30%。
 * 传百分比（写 2 就是 +2%）；负值当 0，穿一身累赘不至于把人修废。
 */
export function equipmentFactor(speedPercent: unknown = 0): number {
  const pct = Math.min(EQUIP_SPEED_BONUS_CAP, Math.max(0, num(speedPercent))) / 100;
  return round2(1 + pct);
}

/** 辅助系数还原成人话：「丹药+20%｜灵石+10%」 */
export function auxiliaryText(pillPercent: unknown = 0, treasurePercent: unknown = 0): string {
  const pill = Math.min(PILL_BONUS_CAP * 100, Math.max(0, num(pillPercent)));
  const treasure = Math.min(TREASURE_BONUS_CAP * 100, Math.max(0, num(treasurePercent)));
  const parts: string[] = [];
  if (pill > 0) parts.push(`丹药+${round2(pill)}%`);
  if (treasure > 0) parts.push(`灵石+${round2(treasure)}%`);
  return parts.join('｜');
}

// ============================================================================
// 综合计算
// ============================================================================

export interface CultivationGainInput {
  /** 最终悟性（先天 + 后天） */
  悟性: number;
  /** 灵根五行点数 */
  灵根点数?: Partial<ElementPoints> | null;
  /** 所修功法的属性标签（通用功法留空） */
  功法属性?: unknown;
  /** 功法自带的修炼速度加成（百分比，与品级无关；可省） */
  功法加成?: number;
  /** 已修层累计的修炼速度加成（百分比，与功法加成合计封顶 20%） */
  功法层数加成?: number;
  /** 所在地灵气浓度（0-200），缺省 30 = 常蕴 */
  灵气浓度?: number;
  /** 每日修炼时辰（0-6），缺省 6 = 12 小时满修 */
  每日时辰?: number;
  /** 丹药加成（百分比 0-20），缺省 0 */
  丹药加成?: number;
  /** 灵石/灵物加成（百分比 0-10），缺省 0 */
  道具加成?: number;
  /** 装备（法宝、法器）给的修炼速度（百分比 0-30），缺省 0 */
  装备加成?: number;
}

export interface CultivationGainResult {
  /** 每天（每回合）获得的修为 */
  修为获取: number;
  悟性系数: number;
  灵根系数: number;
  功法系数: number;
  灵气系数: number;
  时辰系数: number;
  辅助系数: number;
  装备系数: number;
  /** 实际生效的灵气浓度（缺省回落 30） */
  灵气浓度: number;
  /** 实际生效的每日时辰（缺省回落 6） */
  每日时辰: number;
  /** 灵根系数为 0 时说明这一系修不了 */
  可否修炼: boolean;
  /** 一行算式，给界面与 AI 看 */
  明细: string;
}

export function calculateCultivationGain(input: CultivationGainInput): CultivationGainResult {
  const 悟性系数 = comprehensionFactor(input.悟性);
  const 灵根系数 = spiritRootFactor(input.灵根点数, input.功法属性);
  const 功法系数 = techniqueFactor(input.功法加成 ?? 0, input.功法层数加成 ?? 0);
  const 灵气系数 = qiFactor(input.灵气浓度);
  const 时辰系数 = timeFactor(input.每日时辰);
  const 辅助系数 = auxiliaryFactor(input.丹药加成 ?? 0, input.道具加成 ?? 0);
  const 装备系数 = equipmentFactor(input.装备加成 ?? 0);

  const gain = round2(
    BASE_CULTIVATION_GAIN * 悟性系数 * 灵根系数 * 功法系数 * 灵气系数 * 时辰系数 * 辅助系数 * 装备系数,
  );
  const 可否修炼 = 灵根系数 > 0;
  const qi = Number.isFinite(Number(input.灵气浓度)) ? Number(input.灵气浓度) : QI_REFERENCE;
  const hours = Number.isFinite(Number(input.每日时辰))
    ? Math.min(DAILY_TIME_CAP, Math.max(0, Number(input.每日时辰)))
    : DAILY_TIME_CAP;

  // 明细会进界面 tooltip 和 AI 提示词，统一到两位小数，不把浮点尾数带出去
  const f2 = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : '0.00');
  const detail = [
    `1.0 × 悟性${f2(悟性系数)} × 灵根${f2(灵根系数)} × 功法${f2(功法系数)}`,
    `灵气${f2(灵气系数)}（${f2(qi)} 点）`,
    `时辰${f2(时辰系数)}（${hours}/6）`,
  ];
  const aux = auxiliaryText(input.丹药加成 ?? 0, input.道具加成 ?? 0);
  if (aux) detail.push(`辅助${f2(辅助系数)}（${aux}）`);
  if (装备系数 !== 1) detail.push(`装备${f2(装备系数)}（+${f2((装备系数 - 1) * 100)}%）`);

  return {
    修为获取: 可否修炼 ? gain : 0,
    悟性系数,
    灵根系数,
    功法系数,
    灵气系数,
    时辰系数,
    辅助系数,
    装备系数,
    灵气浓度: qi,
    每日时辰: hours,
    可否修炼,
    明细: detail.join(' × '),
  };
}

/** 存档里 角色.修炼 的读取口径（AI 写、界面读，缺字段一律按「满修、无辅助」） */
export interface CultivationSetting {
  每日时辰: number;
  丹药加成: number;
  道具加成: number;
}

export function cultivationSettingOf(saveData: any): CultivationSetting {
  const raw = saveData?.角色?.修炼 ?? saveData?.修炼 ?? {};
  return {
    每日时辰: Number.isFinite(Number(raw.每日时辰))
      ? Math.min(DAILY_TIME_CAP, Math.max(0, Number(raw.每日时辰)))
      : DAILY_TIME_CAP,
    丹药加成: Number.isFinite(Number(raw.丹药加成)) ? Math.max(0, Number(raw.丹药加成)) : 0,
    道具加成: Number.isFinite(Number(raw.道具加成)) ? Math.max(0, Number(raw.道具加成)) : 0,
  };
}

/**
 * 从存档直接算。
 * @param comprehension 传入「最终悟性」（含装备/天赋/功法加成）时以它为准，
 *        不传则退回 先天 + 存档后天 的合计。
 * 功法取主修（无主修则取当前功法/第一本已装备的书）。
 * 灵气取 角色.位置.灵气浓度；修炼时辰与丹药/灵石加成取 角色.修炼。
 */
export function cultivationGainFromSave(
  saveData: any,
  comprehension?: number,
): CultivationGainResult {
  const character = saveData?.角色?.身份 ?? saveData?.角色 ?? {};
  const innate = character?.先天八司 ?? {};
  const acquired = character?.后天八司 ?? {};
  const 悟性 = Number.isFinite(Number(comprehension))
    ? Number(comprehension)
    : num(innate.悟性, COMPREHENSION_BASELINE) + num(acquired.悟性, 0);

  const root = character?.灵根 ?? {};
  const 灵根点数 = root?.五行点数 ?? root?.灵根点数 ?? null;

  const bag = (saveData?.角色?.背包?.物品 ?? {}) as Record<string, any>;
  const 功法State = saveData?.角色?.功法 ?? {};
  const mainId = 功法State?.功法套装?.主修 ?? 功法State?.当前功法ID ?? null;
  const book = (mainId ? bag[mainId] : null)
    ?? Object.values(bag).find((b: any) => b && b.类型 === '功法' && b.已装备 === true)
    ?? null;

  const realm = saveData?.角色?.属性?.境界 ?? saveData?.角色?.境界;
  const layer = book ? currentLayerOf(book, realm) : 0;
  const 功法层数加成 = book ? speedBonusAtLayer(book, layer) : 0;
  // 通用功法（《炼气诀》这类入门功法）不带属性标签，按五系最高算
  const isUniversal = book?.通用 === true;
  const 功法属性 = isUniversal ? undefined : (book?.属性标签 ?? undefined);

  const setting = cultivationSettingOf(saveData);
  const 灵气浓度 = saveData?.角色?.位置?.灵气浓度;
  const 装备加成 = equipmentAggregate(saveData?.角色?.装备, saveData?.角色?.背包).修炼速度;

  return calculateCultivationGain({
    悟性,
    灵根点数,
    功法属性,
    功法加成: book?.修炼速度加成 ?? book?.效果?.修炼速度加成,
    功法层数加成,
    灵气浓度,
    每日时辰: setting.每日时辰,
    丹药加成: setting.丹药加成,
    道具加成: setting.道具加成,
    装备加成,
  });
}

// ============================================================================
// 突破时间预估
// ============================================================================

/**
 * 按「还差多少修为 ÷ 每天获取」估剩余时间。只做展示，不参与任何数值结算。
 */
export function estimateBreakthroughTime(
  remainingProgress: number,
  gainPerDay: number,
): string {
  if (gainPerDay <= 0) return '无法修炼';
  if (remainingProgress <= 0) return '已可突破';

  const days = Math.ceil(remainingProgress / gainPerDay);
  if (days < 30) return `约${days}天`;
  const months = Math.round(days / 30);
  if (months < 12) return `约${months}月`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest === 0 ? `约${years}年` : `约${years}年${rest}月`;
}

/**
 * 某境某阶段「从零攒满」要多少天 / 多少年（按当前速度）。
 * 这是把 constants/cultivationRequirement 的需求表和本文件的公式接起来的地方。
 */
export function timeToBreakthrough(
  realm: unknown,
  stage: unknown,
  gainPerDay: number,
): { 需求: number; 天数: number; 年数: number; 文案: string } {
  const 需求 = requiredProgressFor(realm, stage);
  if (!(gainPerDay > 0)) return { 需求, 天数: Infinity, 年数: Infinity, 文案: '无法修炼' };
  const 天数 = Math.ceil(需求 / gainPerDay);
  return { 需求, 天数, 年数: Math.round((天数 / 365) * 10) / 10, 文案: estimateBreakthroughTime(需求, gainPerDay) };
}

/**
 * 校验一次进度增长是否离谱（防止 AI 一拍脑袋 +80）。
 * 上限 = 每天获取 × 经过天数 × 1.2（留 20% 浮动给顿悟、丹药等）
 */
export function validateCultivationProgress(
  gainPerDay: number,
  progressGain: number,
  elapsedDays: number,
): { valid: boolean; reason: string } {
  if (elapsedDays <= 0) return { valid: true, reason: '未经过时间，免校验' };
  const cap = Math.max(0, gainPerDay) * elapsedDays * 1.2;
  if (progressGain > cap + 0.05) {
    return {
      valid: false,
      reason: `进度增长过快：${progressGain} 超过上限 ${round2(cap)}（${round2(gainPerDay)}/天 × ${elapsedDays} 天 × 1.2）`,
    };
  }
  return { valid: true, reason: '进度合理' };
}
