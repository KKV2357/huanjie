/**
 * 先天八司到派生值的换算表。
 *
 * 三层口径：
 *   1. 天赋基数：先天八司 1-20，10 为凡人标准，20 顶格，只决定起点；
 *   2. 境界成长链：小境界加增量、大境界乘倍率，对所有人一样，天赋只作为基数被乘上去；
 *   3. 额外加成：后天八司、装备、天赋、功法，直接加在最终刻度上，不参与乘算。
 *
 *   气血 10 到渡劫后期是 10000，血量 100000；气血 8 是 9580，血量 95800；练气初期是 20，血量 200。
 *
 * 精神另有年龄线：精神 = 成长链值 + floor(年龄 ÷ 5)，**只对修士**，不封顶。
 * 年龄那条不参与乘算，也不改变进阶基准：6 岁入道与 20 岁入道，40 岁时都是 +8。
 * 凡人精神只取天赋值，长到八十岁也不涨（天生 10 恒为 10，天生 13 恒为 13）。
 *
 * 换算：
 *   血量 = 气血×10｜防御值 = 体魄×2｜法力 = 灵性×10（凡人 0）｜神识 = 精神×10（凡人也有）
 *   减伤% = 100×7×体魄÷(7×体魄+3000)｜移速 = 身法×2｜实际速度 = 移速÷4
 *   10 身法 = 20 移速 = 5 m/s（凡人持续全速奔跑），1000 身法 = 500 m/s（渡劫御空）
 *   三条恢复 = 上限 × 5% × 境界恢复倍率
 *   寿命见 constants/lifespan：理论上限凡人 150、渡劫 12900，个人的底子另算。
 *
 * 神识是「精力」，也是「第二条命」，凡人也有一百点上下：劳作苦读、外放探查、维持法术、
 * 熬夜赶路都扣它，靠休息睡觉与打坐回：休息一小时回「5% + (精神−10)×0.1%」的神识总量，
 * 精神 10 睡满 8 小时回 40%。跌破 60% 疲惫、50% 困倦、40% 站着都能睡着、30% 倒头就睡、
 * 10% 强制关机（大脑断电保护，意志再强也挡不住）；**归零即死，凡人与修士一视同仁**（见 constants/spiritSense）。
 * 凡人唯一没有的是法力。
 */

import {
   FATE_WU_WEI, fateDisplayInt, normalizeFateAttributes,
  type FateAttribute, type FateAttributes,
} from '@/shared/constants/fateAttributes';
import {
  CHARM_MAX, DAMAGE_REDUCTION_K, MORTAL_BASELINE, MOVE_POINT_PER_MPS, RECOVERY_BASE_RATIO, TIER_KEYS,
  charmAtRealm, charmMultiplierOf, charmProgressionText, damageReductionOf, finalTierOf, moveSpeedMpsOf,
  isCultivatorRealm, realmMetaOf, spiritAgeBonus,
  type TierKey,
} from '@/shared/constants/realmProgression';
import { spiritRangeOf } from '@/shared/constants/spiritSense';

export {
  MORTAL_BASELINE, MOVE_POINT_PER_MPS, RECOVERY_BASE_RATIO, spiritAgeBonus, moveSpeedMpsOf,
  charmAtRealm, charmMultiplierOf, charmProgressionText, CHARM_MAX,
};

/** 精神年龄线的年限常量（每满 5 年 +1，只对修士），供界面与提示词引用 */
export { SPIRIT_YEARS_PER_POINT } from '@/shared/constants/realmProgression';

/**
 * 每 1 点最终刻度折算多少派生值。
 * 血量 / 法力 / 神识用 ×10，防御与移速用 ×2。
 * 三条恢复不再看八司，由「上限 × 5% × 境界恢复倍率」给。
 */
export const FATE_DERIVED_COEFFICIENTS = {
  血量: 10,
  防御: 2,
  移速: 2,
  法力: 10,
  神识: 10,
} as const;

/* 减伤硬性上限（公式本身渐近 100%，此处再设一道保险，防止 AI 将体魄数值写得过于悬殊） */
export const MAX_DAMAGE_REDUCTION = 90;

/** 减伤公式常数，供提示词引用：减伤% = 100×7×体魄÷(7×体魄+3000) */
export const DAMAGE_REDUCTION_FORMULA_K = DAMAGE_REDUCTION_K;

/** 八司各自影响的派生项（口径唯一来源，界面与提示词都读它） */
export const FATE_EFFECTS: Record<FateAttribute, string[]> = {
  气血: ['血量'],
  体魄: ['防御'],
  灵性: ['法力'],
  精神: ['神识', '事件判定'],
  身法: ['移速'],
  悟性: ['修炼速度'],
  气运: ['事件判定'],
  魅力: ['事件判定'],
};

/**
 * 引气入体（凡人 → 炼气初期）的规则，用户给定：
 * 五维一律翻倍（气血、体魄、灵性、精神、身法各乘 2），不是加固定点。
 * 甲 10 点 → 20 点；乙 8 点 → 16 点。天赋差距在这里第一次被拉开。
 */
export const QI_ENTRY_MULTIPLIER = 2;

/** 天赋 10 的人引气入体后的最终刻度（凡人 10 × 2 = 20；练气初期无小境界增量） */
export const QI_ENTRY_BASELINE: FateAttributes = (() => {
  const base = normalizeFateAttributes(null, MORTAL_BASELINE);
  const tier = finalTierOf(base, '练气', '初期');
  for (const key of TIER_KEYS) base[key] = tier[key];
  return base;
})();

export interface FateDerived {
  /** 血量上限 */
  血量: number;
  /** 防御值（体魄 × 2） */
  防御值: number;
  /** 防御：百分比减伤，0-90 */
  防御: number;
  /** 移速点（身法 × 2） */
  移速: number;
  /** 实际速度（m/s），移速 ÷ 4 —— 全速奔跑/飞行，凡人 20 点 = 5 m/s，渡劫后期 2000 点 = 500 m/s */
  实际速度: number;
  /** 点/日 */
  血量恢复: number;
  法力: number;
  /** 点/日 */
  法力恢复: number;
  神识: number;
  /** 点/日 */
  神识恢复: number;
  /** 境界恢复倍率，100 = 常规 */
  恢复倍率: number;
  /** 本境界的最终八司刻度（已含天赋基数与倍率），供界面展示 */
  刻度: Record<TierKey, number>;
}

export interface DeriveOptions {
  /** 是否已引气入体。false（凡人）时法力与法力恢复为 0；神识不受此限 */
  已入道?: boolean;
  /** 境界（对象或名字）。决定境界增量、寿命与恢复倍率，缺省按凡人 */
  境界?: unknown;
  /** 阶段（境界对象里没带时单独传） */
  阶段?: string;
  /**
   * 天赋基数（先天八司）。
   * 不传时把第一个参数 fate 当基数用（兼容「直接传一组刻度」的老调用）。
   */
  基础?: Partial<Record<FateAttribute, number>> | null;
  /** 年龄：精神的年龄增量按 floor(年龄 ÷ 5) 加，只对修士（额外值，不参与倍率） */
  年龄?: number;
  /**
   * 角色实际的各项上限（含功法加成）。传了就直接用它当上限，
   * 否则按「成长链走出来的刻度 × 系数」推算。
   */
  上限?: { 血量?: number; 法力?: number; 神识?: number };
  /** 覆盖境界表的恢复倍率（100 = 常规），不传就按境界查 */
  恢复倍率?: number;
  /**
   * 已经算好的**最终魅力**（= 天赋走大境界乘算链 + 后天 + 服饰）。
   * 魅力不参与任何派生换算，这个参数只影响档位判定与文案；
   * 不传就退回用「基础」里的天赋魅力（凡人视角）。
   */
  魅力最终?: number;
  /** 服饰类魅力摘要（「外套 +0.5」「内衣 +5%」），只进文案 */
  魅力服装?: string;
}

/**
 * 八司 → 派生值。
 *
 * `fate` 是**额外加成**（后天八司 + 装备 + 天赋 + 功法）；天赋基数走 options.基础。
 * 只传 fate 不传 基础 时，fate 就当作基数（老调用方式）。
 * 一定要传 境界，否则会按凡人算，渡劫角色会被算成凡人血量。
 */
export function deriveFate(
  fate: Partial<Record<FateAttribute, number>> | null | undefined,
  options: DeriveOptions = {},
): FateDerived {
  const raw = normalizeFateAttributes(fate, 0);
  const hasBase = !!options.基础 && typeof options.基础 === 'object';
  const base = hasBase ? normalizeFateAttributes(options.基础, 0) : raw;
  const extra = hasBase ? raw : normalizeFateAttributes(null, 0);
  const 已入道 = options.已入道 !== false;
  const meta = realmMetaOf(options.境界, options.阶段);
  const c = FATE_DERIVED_COEFFICIENTS;

  // 先把天赋起点按「×2 起手 + 小境界增量 + 大境界乘量」走完，再加后天/装备的扁平加成
  const walked = finalTierOf(base, options.境界, options.阶段);
  const 刻度 = {} as Record<TierKey, number>;
  for (const key of TIER_KEYS) 刻度[key] = Math.max(0, walked[key] + extra[key]);
  // 精神的年龄线：所有乘算做完之后才加，不参与任何倍率。
  // 只对修士有效（每满 5 岁 +1，不封顶）；凡人精神天生固定 10 点，不给这条线。
  if (已入道 && isCultivatorRealm(options.境界)) {
    刻度.精神 = Math.max(0, 刻度.精神 + spiritAgeBonus(options.年龄));
  }

  const 绝对 = (key: TierKey, k: keyof typeof c) => Math.round(刻度[key] * c[k]);

  const pick = (cap: unknown, fallback: number) => {
    const n = Number(cap);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
  };

  const 血量 = Math.max(0, pick(options.上限?.血量, 绝对('气血', '血量')));
  const 法力 = 已入道 ? Math.max(0, pick(options.上限?.法力, 绝对('灵性', '法力'))) : 0;
  // 神识上限 = 精神 × 10，这是硬口径（凡人也一样，只是不能外放）。
  // AI 写 NPC 时经常把它拍成个位数（实测某 NPC 精神 3 却写了神识上限 1），
  // 那种值和「精神×10」差着一个量级，采用它会让面板显示 0/1 这种荒谬数字。
  // 取证：低于刻度 20%（差一个量级）的存量值一律按刻度推；
  // 上限方向放宽到 3 倍，给功法 / 丹药 / 神魂淬炼这类加成留位置；
  // 中间区间（神魂受损导致上限偏低、或小幅加成）一律保留玩家/NPC 自己的数。
  const 神识刻度 = 绝对('精神', '神识');
  const 存神识 = Number(options.上限?.神识);
  const 神识可用存量 =
    Number.isFinite(存神识) && 存神识 > 0 && 存神识 >= 神识刻度 * 0.2 && 存神识 <= 神识刻度 * 3;
  const 神识 = Math.max(0, 神识可用存量 ? Math.round(存神识) : 神识刻度);
  const 防御值 = 绝对('体魄', '防御');

  const ratio = Number.isFinite(Number(options.恢复倍率)) && Number(options.恢复倍率) > 0
    ? Number(options.恢复倍率)
    : meta.恢复;
  // 恢复 = 上限 × 5% × 恢复倍率，最多一天回满
  const recover = (cap: number) =>
    Math.min(cap, Math.max(0, Math.round(cap * RECOVERY_BASE_RATIO * ratio / 100)));

  const 移速 = 绝对('身法', '移速');

  return {
    血量,
    防御值,
    防御: Math.min(MAX_DAMAGE_REDUCTION, damageReductionOf(刻度.体魄)),
    移速,
    实际速度: moveSpeedMpsOf(移速),
    血量恢复: recover(血量),
    法力,
    法力恢复: 法力 > 0 ? recover(法力) : 0,
    神识,
    神识恢复: 神识 > 0 ? recover(神识) : 0,
    恢复倍率: ratio,
    刻度,
  };
}

// ─── 档位文案 ─────────────────────────────────────────────

/** 只能用档位描述的四项（数值本身没有直观意义） */
export type FateTierKey = '悟性' | '气运' | '魅力' | '精神';

/** 档位上界：≤4 / 5-7 / 8-12 / 13-16 / 17-20 / ≥21 */
export const FATE_TIER_UPPER_BOUNDS = [4, 7, 12, 16, 20] as const;

/**
 * 六档文案。索引 2（8-12 点）就是凡人基准档 ——
 * 悟性=资质一般、气运=气运平平、魅力=大众脸、精神=神思平稳。
 */
export const FATE_TIER_LABELS: Record<FateTierKey, readonly string[]> = {
  悟性: ['愚钝不堪', '资质驽下', '资质一般', '资质尚佳', '天资聪颖', '天纵奇才'],
  气运: ['厄运缠身', '时运不济', '气运平平', '小有福缘', '福星高照', '天命所归'],
  魅力: ['面目可憎', '其貌不扬', '大众脸', '眉目清秀', '倾国倾城', '天人之姿'],
  精神: ['神思混沌', '精神涣散', '神思平稳', '神识清明', '神魂凝练', '神魂圆满'],
};

/** 数值 → 档位下标（0-5） */
export function fateTierIndex(value: number): number {
  const v = Number(value) || 0;
  for (let i = 0; i < FATE_TIER_UPPER_BOUNDS.length; i += 1) {
    if (v <= FATE_TIER_UPPER_BOUNDS[i]) return i;
  }
  return FATE_TIER_LABELS.悟性.length - 1;
}

/** 取某一项八司的档位文案；非四项档位属性返回空串 */
export function fateTierLabel(attr: FateAttribute | string, value: number): string {
  const labels = FATE_TIER_LABELS[attr as FateTierKey];
  if (!labels) return '';
  return labels[fateTierIndex(value)] || '';
}

// ─── 每项八司的一行「作用」摘要（角色页 / 判定块共用） ─────────

/**
 * `value` 是**天赋基数**（先天），`options.额外` 是后天/装备那部分扁平加成。
 * 例（练气初期，天赋 10，引气入体 ×2）：
 * - 气血 → 「血量 200」
 * - 体魄 → 「防御 40（减伤 4.5%）」
 * - 身法 → 「移速 40（10 m/s）」
 * - 精神 → 「神思平稳 · 神识 260」（含 30 岁 → +6 年龄增量，仅修士）
 */
export function fateEffectSummary(
  attr: FateAttribute | string,
  value: number,
  options: DeriveOptions & { 额外?: number } = {},
): string {
  const v = Number(value) || 0;
  const { 额外, ...rest } = options;
  const d = deriveFate({ [attr]: Number(额外) || 0 } as Partial<Record<FateAttribute, number>>, {
    ...rest,
    基础: { [attr]: v } as Partial<Record<FateAttribute, number>>,
  });
  const lowFate = options.已入道 === false;

  switch (attr) {
    case '气血':
      return `血量 ${d.血量}`;
    case '体魄':
      return `防御 ${d.防御值}（减伤 ${d.防御}%）`;
    case '身法':
      return `移速 ${d.移速}（${d.实际速度} m/s）`;
    case '灵性':
      return lowFate ? `灵性 ${v}（法力 0，凡人不可施法）` : `法力 ${d.法力}`;
    case '悟性':
      return `${fateTierLabel('悟性', v)} · 修炼速度`;
    case '气运':
      return `${fateTierLabel('气运', v)} · 事件判定`;
    case '魅力': {
      // 魅力走的是「大境界乘算 + 服饰」那条独立链，最终值由调用方算好传进来；
      // 没传就按天赋值（凡人视角）判档。显示一律截断取整（12.749 → 12）。
      const final = Number.isFinite(Number(options.魅力最终)) ? Number(options.魅力最终) : v;
      const cloth = options.魅力服装 ? `（${options.魅力服装}）` : '';
      return `${fateTierLabel('魅力', final)} · 事件判定｜${fateDisplayInt(final)} 点${cloth}`;
    }
    case '精神': {
      // 神识是精神派生的精力值；修士还能把它外放成「探头的视距」，**上限** = 精神（米）。
      // 上限不是固定值——实际可以收到 3 米、5 米，消耗按盯住的距离算，所以这里标「上限」。
      // 凡人不能外放，这里要写清楚，否则玩家会以为凡人也有一圈视野。
      const range = spiritRangeOf(d.刻度.精神, options.已入道 !== false);
      const reach = range > 0 ? ` · 外放上限 ${range} m` : ' · 凡人不外放';
      return `${fateTierLabel('精神', v)} · 神识 ${d.神识}${reach}`;
    }
    default:
      return '';
  }
}

// ─── 成长规则（进阶加什么、什么天定不可增） ───────────────────

export interface FateGrowthRule {
  /** 每次进阶是否随之增长 */
  进阶增长: boolean;
  /** 除进阶外，还有哪些合法增长途径 */
  其他途径: string[];
  /** 一句话口径，提示词与校验报错共用 */
  说明: string;
}

/**
 * 用户给定：
 * - 每次进阶会增长 气血、体魄、灵性、精神、身法（体现在境界增量表里）
 * - 悟性天定，非逆天宝材不可增加
 * - 气运天定，可受道具加成
 * - 魅力**只在大境界跃升时**按 8%→1% 递减的比例微涨（小境界不涨），另有服饰类道具或特殊功法
 * - 精神另有年龄线（每满 5 岁 +1，只对修士、不封顶），入道与进阶按境界增量另算
 */
export const FATE_GROWTH_RULES: Record<FateAttribute, FateGrowthRule> = {
  气血: { 进阶增长: true, 其他途径: ['装备', '天赋', '丹药', '机缘'], 说明: '按境界成长链增长（小境界 +增量，大境界 ×乘量）' },
  体魄: { 进阶增长: true, 其他途径: ['装备', '天赋', '丹药', '机缘'], 说明: '按境界成长链增长（小境界 +增量，大境界 ×乘量）' },
  身法: { 进阶增长: true, 其他途径: ['装备', '天赋', '丹药', '机缘'], 说明: '按境界成长链增长（小境界 +增量，大境界 ×乘量）' },
  灵性: { 进阶增长: true, 其他途径: ['装备', '天赋', '丹药', '机缘'], 说明: '按境界成长链增长（小境界 +增量，大境界 ×乘量）' },
  悟性: { 进阶增长: false, 其他途径: ['逆天宝材'], 说明: '天定，非逆天宝材不可增加，进阶不增长' },
  气运: { 进阶增长: false, 其他途径: ['道具'], 说明: '天定，可受道具加成，进阶不增长' },
  魅力: {
    进阶增长: true,
    其他途径: ['服饰类道具', '特殊功法'],
    说明: '只在跨大境界时按 8%/7%/6%/5%/4%/3%/2%/1% 逐境递减乘算（凡人10→练气10.8→筑基11.556…），小境界不涨；另可受服饰类道具（外套加算/内衣乘算，互斥）或特殊功法增加',
  },
  精神: {
    进阶增长: true,
    其他途径: ['年龄', '引气入体'],
    说明: '年龄：修士每满 5 岁 +1（额外值，不参与倍率，不改变进阶基准，不封顶）；凡人不涨，精神恒为天赋值；入道与进阶按境界增量提升',
  },
};

/**
 * 走「小境界 +增量、大境界 ×乘量」那条境界链的属性（**只有五维**）。
 * 魅力虽然也随境界涨，但走的是 CHARM_REALM_GAINS 那条「大境界乘算、小境界不涨」的独立链，
 * 混进来会被 finalTierOf 当成五维一路加增量，所以单独排除。
 */
export const REALM_GROWTH_ATTRIBUTES: FateAttribute[] = [...FATE_WU_WEI];

// ─── 是否已入道 ───────────────────────────────────────────

const MORTAL_PATTERN = /凡人|世俗|平民|未入道|未曾修行|毫无修为/;

/**
 * 判断是否已引气入体（能否使用法术、有没有法力槽）。
 * 入参可以是「境界对象（含名称）」「境界名字符串」或整个 attributes。
 */
export function isCultivator(realm: unknown): boolean {
  if (realm === null || realm === undefined) return false;
  let name = '';
  if (typeof realm === 'string') {
    name = realm.trim();
  } else if (typeof realm === 'object') {
    const obj = realm as Record<string, any>;
    name = String(obj.名称 ?? obj.境界?.名称 ?? '');
  }
  if (!name) return false;
  return !MORTAL_PATTERN.test(name);
}

/** 从角色存档/属性里取「最终八司」并算派生值，界面常用入口 */
export function deriveFateFromSave(
  attributes: unknown,
  fate: Partial<Record<FateAttribute, number>> | null | undefined,
): FateDerived {
  const attrs = (attributes || {}) as Record<string, any>;
  return deriveFate(fate, {
    已入道: isCultivator(attrs.境界),
    境界: attrs.境界,
  });
}

/**
 * 给 AI 状态速览用的一整行八司摘要。
 *
 * 报的是「最终刻度」（天赋走完整条成长链，再乘系数），
 * 后面跟着折出来的血量/防御/减伤/移速/法力/神识与三条恢复。
 * 不报出来，AI 就会凭感觉瞎写数值。
 *
 * 例：`练气初期 气血20 体魄20 身法20 灵性20 精神22 悟性10 气运10 魅力10 → 血量200 法力200 神识220 防御40(减伤4.5%) …`
 */
export function formatFatePromptLine(
  finalFate: Partial<Record<FateAttribute, number>> | null | undefined,
  options: DeriveOptions = {},
): string {
  const v = normalizeFateAttributes(options.基础 ?? finalFate, 0);
  const d = deriveFate(finalFate, options);
  const meta = realmMetaOf(options.境界, options.阶段);
  // 魅力有自己的一条链（大境界乘算 + 服饰），调用方算好就优先用
  const 魅力 = Number.isFinite(Number(options.魅力最终)) ? Number(options.魅力最终) : v.魅力;
  // 报「最终刻度」而不是天赋：绝对量级直接给 AI，免得它自己乘。全部截断取整展示。
  const fateLine = TIER_KEYS.map(k => `${k}${fateDisplayInt(d.刻度[k])}`)
    .concat([
      `悟性${fateDisplayInt(v.悟性)}`,
      `气运${fateDisplayInt(v.气运)}`,
      `魅力${fateDisplayInt(魅力)}`,
    ])
    .join(' ');
  const tierLine = ([['悟性', v.悟性], ['气运', v.气运], ['魅力', 魅力], ['精神', v.精神]] as const)
    .map(([k, val]) => `${k}=${fateTierLabel(k, val)}`)
    .join(' ');
  const 法力段 = d.法力 > 0 ? `法力${fateDisplayInt(d.法力)}` : '法力0(不可施法)';
  const derivedLine = [
    `血量${fateDisplayInt(d.血量)}`,
    法力段,
    `神识${fateDisplayInt(d.神识)}`,
    `防御${fateDisplayInt(d.防御值)}(减伤${d.防御}%)`,
    `移速${fateDisplayInt(d.移速)}(${d.实际速度}m/s)`,
    `恢复${d.恢复倍率}%(血量${fateDisplayInt(d.血量恢复)}/日 法力${fateDisplayInt(d.法力恢复)}/日 神识${fateDisplayInt(d.神识恢复)}/日)`,
  ].join(' ');
  const charmBits: string[] = [`天赋${fateDisplayInt(v.魅力)}`];
  const charmMult = charmMultiplierOf(options.境界);
  if (charmMult !== 1) charmBits.push(`大境界×${Math.round(charmMult * 10000) / 10000}`);
  if (options.魅力服装) charmBits.push(options.魅力服装);
  const charmNote = charmBits.length > 1
    ? `｜魅力${fateDisplayInt(魅力)}(${charmBits.join('｜')})`
    : '';
  const realmLabel = meta.境界 === '凡人' ? '凡人' : `${meta.境界}${meta.阶段}`;
  return `${realmLabel} ${fateLine} → ${derivedLine}｜${tierLine}${charmNote}`;
}
