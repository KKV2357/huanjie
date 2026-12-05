/**
 * @fileoverview 八司系统管理模块
 *
 * 本模块管理先天与后天八司的约束，计算八司对各项属性的加成，并验证八司修改
 * 的合法性。
 *
 * 先天八司代表先天天资，范围 0 到 20，上限 20，10 为凡人标准，综合加成里占七成
 * 权重。后天八司代表后天增长，同样 0 到 20，占三成权重。先天一点约等于后天两点
 * 三的效果。
 *
 * 八项的分组与顺序以 constants/fateAttributes.ts 为唯一来源：五维是气血、体魄、
 * 灵性、精神、身法，随境界成长链增长；三命是悟性、气运、魅力，先天注定，小境界
 * 不涨，魅力只随大境界微涨。
 */

import { FATE_ATTRIBUTES, type FateAttribute } from '@/shared/constants/fateAttributes';

// ============================================================================
// 常量定义
// ============================================================================

/** 八司约束配置 - 内部扩展版本 */
export interface InternalEightSiConstraints {
  先天八司: {
    每项上限: number;
    总分上限: number;
    对加成权重: number;
  };
  后天八司: {
    每项上限: number;
    总分上限: number;
    单次增加上限: number;
    稀有机缘上限: number;
    对加成权重: number;
  };
}

/** 先天八司约束配置（8 项 × 20，合计 160；后天同尺度） */
export const EIGHT_SI_CONSTRAINTS: InternalEightSiConstraints = {
  先天八司: {
    每项上限: 20,
    总分上限: 160,
    对加成权重: 0.7,
  },
  后天八司: {
    每项上限: 20,
    总分上限: 160,
    单次增加上限: 3,
    稀有机缘上限: 5,
    对加成权重: 0.3,
  },
};

/** 先天八司属性名称（直接引用唯一顺序来源，避免两处顺序走偏） */
export const EIGHT_SI_ATTRIBUTES = FATE_ATTRIBUTES;
export type EightSiAttribute = FateAttribute;

/** 八司属性权重（合计 1.00，用于综合评分） */
export const EIGHT_SI_WEIGHTS: Record<EightSiAttribute, number> = {
  气血: 0.16, // 血量
  体魄: 0.16, // 防御、生命回复
  灵性: 0.18, // 法力、法力回复
  精神: 0.11, // 事件判定、神识、神识回复
  身法: 0.12, // 移速
  悟性: 0.15, // 修炼速度
  气运: 0.08, // 事件判定
  魅力: 0.04, // 事件判定
};

/**
 * 八司对各派生项的加成系数（百分比/点）
 *
 * 口径已按「一项只主一件事」重排：
 * 气血→血量｜体魄→防御+生命回复｜灵性→法力+法力回复｜精神→神识+神识回复｜身法→移速｜
 * 悟性→修炼速度｜气运/魅力/精神→事件判定（精神另管神识+神识回复）。
 * 数值换算的绝对值见 utils/fateDerived.ts，这里只给「占比/速率」类加成。
 */
export const EIGHT_SI_BONUS_COEFFICIENTS = {
  气血: {
    血量上限: 0.05,      // 每点气血增加5%血量上限
    寿命上限: 0.03,      // 每点气血增加3%寿命上限
  },
  体魄: {
    防御: 0.04,          // 每点体魄增加4%防御
    生命回复: 0.03,      // 每点体魄增加3%生命回复速度
  },
  身法: {
    移速: 0.04,      // 每点身法增加4%移速
  },
  灵性: {
    法力上限: 0.05,      // 每点灵性增加5%法力上限
    法力回复: 0.03,      // 每点灵性增加3%法力回复速度
  },
  悟性: {
    修炼速度: 0.05,      // 每点悟性增加5%修炼速度
  },
  精神: {
    事件判定: 0.02,      // 每点精神增加2%事件判定
    神识上限: 0.03,      // 每点精神增加3%神识上限
    神识回复: 0.02,      // 每点精神增加2%神识回复速度
  },
  气运: {
    事件判定: 0.02,      // 每点气运增加2%事件判定
  },
  魅力: {
    事件判定: 0.02,      // 每点魅力增加2%事件判定
  },
} as const;

/**
 * 八司的成长约束（用户口径）
 * - 五维（气血/体魄/灵性/精神/身法）每次进阶增长
 * - 三命（悟性/气运/魅力）天定：悟性非逆天宝材不可增，气运可受道具加成，魅力可受服饰类道具或特殊功法增加
 * - 精神另有年龄这条线（只对修士）：每满 5 岁 +1（额外值，不参与倍率，不封顶）
 */
export const FATE_GROWTH_LIMITS: Record<EightSiAttribute, {
  进阶增长: boolean;
  允许来源: string[];
  说明: string;
}> = {
  气血: { 进阶增长: true, 允许来源: ['境界突破', '装备增幅', '天赋效果', '服用丹药', '机缘奇遇'], 说明: '每次进阶增长' },
  体魄: { 进阶增长: true, 允许来源: ['境界突破', '装备增幅', '天赋效果', '服用丹药', '机缘奇遇'], 说明: '每次进阶增长' },
  灵性: { 进阶增长: true, 允许来源: ['境界突破', '装备增幅', '天赋效果', '服用丹药', '机缘奇遇'], 说明: '每次进阶增长' },
  精神: { 进阶增长: true, 允许来源: ['境界突破', '年龄', '机缘奇遇'], 说明: '年龄：修士每满 5 岁 +1（额外值，不参与倍率、不改变进阶基准，不封顶）；凡人不涨；引气入体与进阶按境界增量提升' },
  身法: { 进阶增长: true, 允许来源: ['境界突破', '装备增幅', '天赋效果', '服用丹药', '机缘奇遇'], 说明: '每次进阶增长' },
  悟性: { 进阶增长: false, 允许来源: ['逆天宝材'], 说明: '天定，非逆天宝材不可增加，进阶不增长' },
  气运: { 进阶增长: false, 允许来源: ['道具'], 说明: '天定，可受道具加成，进阶不增长' },
  魅力: { 进阶增长: true, 允许来源: ['服饰类道具', '特殊功法'], 说明: '只在跨大境界时按 8%→1% 递减乘算（小境界不涨），另可受服饰类道具（外套加算/内衣乘算，互斥）或特殊功法增减' },
};

/** 引气入体（凡人→炼气初期）：五维一律 ×2，不是加固定点 */
export const QI_ENTRY_MULTIPLIER = 2;

/** 后天八司获取方式 */
export const ACQUIRED_EIGHT_SI_SOURCES = {
  装备增幅: { 最大增加: 3, 描述: '穿戴特殊装备获得的临时/永久加成' },
  天赋效果: { 最大增加: 2, 描述: '特殊天赋带来的永久加成' },
  服用丹药: { 最大增加: 2, 描述: '服用洗髓丹等特殊丹药' },
  机缘奇遇: { 最大增加: 5, 描述: '极稀有机缘，如仙人传承、神物洗礼' },
  // 境界突破的增长已由境界成长链自动算出（不写进后天八司），这里只兜住 AI 单次误加的上限
  境界突破: { 最大增加: 5, 描述: '境界突破的增长由成长链自动结算；后天八司不再重复加，AI 单次最多 +5' },
  逆天宝材: { 最大增加: 3, 描述: '唯一能提升天定悟性的东西，极其罕见' },
  服饰类道具: { 最大增加: 3, 描述: '华服、佩饰等影响外在观感，可提升天定魅力' },
  特殊功法: { 最大增加: 3, 描述: '媚术、驻颜类功法，可缓慢提升天定魅力' },
  年龄: { 最大增加: 1, 描述: '精神随年岁增长（只对修士）：每满 5 岁 +1 点，直接加在最终刻度上（额外值，不参与倍率，不封顶）' },
  道具: { 最大增加: 3, 描述: '改运类道具可加成天定气运' },
} as const;

// ============================================================================
// 类型定义
// ============================================================================

/** 八司数据 */
export interface EightSiData {
  气血: number;
  体魄: number;
  身法: number;
  灵性: number;
  悟性: number;
  气运: number;
  魅力: number;
  精神: number;
}

/** 八司修改请求 */
export interface EightSiModifyRequest {
  属性: EightSiAttribute;
  增加值: number;
  来源: keyof typeof ACQUIRED_EIGHT_SI_SOURCES;
  描述?: string;
}

/** 八司修改验证结果 */
export interface EightSiModifyValidation {
  valid: boolean;
  reason: string;
  adjustedValue?: number;  // 如果需要调整，返回调整后的值
}

// ============================================================================
// 验证函数
// ============================================================================

/**
 * 验证先天八司数据是否合法
 */
export function validateInnateEightSi(eightSi: EightSiData): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const { 每项上限, 总分上限 } = EIGHT_SI_CONSTRAINTS.先天八司;

  let total = 0;
  for (const attr of EIGHT_SI_ATTRIBUTES) {
    const value = eightSi[attr];
    if (value < 0) {
      errors.push(`${attr}不能为负数`);
    }
    if (value > 每项上限) {
      errors.push(`${attr}超过上限${每项上限}，当前值${value}`);
    }
    total += value;
  }

  if (total > 总分上限) {
    errors.push(`先天八司总分${total}超过上限${总分上限}`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 验证后天八司数据是否合法
 */
export function validateAcquiredEightSi(eightSi: EightSiData): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const { 每项上限, 总分上限 } = EIGHT_SI_CONSTRAINTS.后天八司;

  let total = 0;
  for (const attr of EIGHT_SI_ATTRIBUTES) {
    const value = eightSi[attr];
    if (value < 0) {
      errors.push(`${attr}不能为负数`);
    }
    if (value > 每项上限) {
      errors.push(`${attr}超过上限${每项上限}，当前值${value}`);
    }
    total += value;
  }

  if (total > 总分上限) {
    errors.push(`后天八司总分${total}超过上限${总分上限}`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 验证后天八司修改请求是否合法
 */
export function validateEightSiModify(
  currentEightSi: EightSiData,
  request: EightSiModifyRequest
): EightSiModifyValidation {
  const { 属性, 增加值, 来源 } = request;
  const { 每项上限, 单次增加上限, 稀有机缘上限 } = EIGHT_SI_CONSTRAINTS.后天八司;

  // 检查来源是否有效
  const sourceConfig = ACQUIRED_EIGHT_SI_SOURCES[来源];
  if (!sourceConfig) {
    return { valid: false, reason: `无效的获取来源：${来源}` };
  }

  // 检查增加值是否为正
  if (增加值 <= 0) {
    return { valid: false, reason: '增加值必须为正数' };
  }

  // 检查成长约束：进阶只加五维（气血/体魄/灵性/精神/身法）；三命（悟性/气运/魅力）有天定的合法来源
  const growth = FATE_GROWTH_LIMITS[属性];
  if (growth && !growth.允许来源.includes(来源)) {
    return {
      valid: false,
      reason: `${属性}${growth.说明}（来源「${来源}」不合法，可用：${growth.允许来源.join('/')}）`,
    };
  }

  // 检查单次增加上限：突破类与稀有机缘同档（都是大节点，单次最多 +5）
  const maxIncrease = 来源 === '机缘奇遇' || 来源 === '境界突破' ? 稀有机缘上限 : 单次增加上限;
  if (增加值 > maxIncrease) {
    return {
      valid: false,
      reason: `${来源}单次最多增加${maxIncrease}点，请求增加${增加值}点`,
      adjustedValue: maxIncrease,
    };
  }

  // 检查来源限制
  if (增加值 > sourceConfig.最大增加) {
    return {
      valid: false,
      reason: `${来源}最多增加${sourceConfig.最大增加}点`,
      adjustedValue: sourceConfig.最大增加,
    };
  }

  // 检查是否超过属性上限
  const currentValue = currentEightSi[属性];
  const newValue = currentValue + 增加值;
  if (newValue > 每项上限) {
    const actualIncrease = 每项上限 - currentValue;
    if (actualIncrease <= 0) {
      return { valid: false, reason: `${属性}已达上限${每项上限}` };
    }
    return {
      valid: true,
      reason: `${属性}将达到上限，实际增加${actualIncrease}点`,
      adjustedValue: actualIncrease,
    };
  }

  return { valid: true, reason: '修改合法' };
}

// ============================================================================
// 加成计算函数
// ============================================================================

/**
 * 计算单项八司对特定属性的加成
 */
export function calculateSingleBonus(
  attribute: EightSiAttribute,
  innateValue: number,
  acquiredValue: number,
  bonusType: string
): number {
  const coefficients = EIGHT_SI_BONUS_COEFFICIENTS[attribute];
  const coefficient = (coefficients as Record<string, number>)[bonusType];

  if (coefficient === undefined) {
    return 0;
  }

  // 先天权重70%，后天权重30%
  const innateBonus = innateValue * coefficient * EIGHT_SI_CONSTRAINTS.先天八司.对加成权重;
  const acquiredBonus = acquiredValue * coefficient * EIGHT_SI_CONSTRAINTS.后天八司.对加成权重;

  return innateBonus + acquiredBonus;
}

/**
 * 八司加成结果 - 内部扩展版本
 * 第 42 轮起，三条恢复速度改由境界决定（上限 × 5% × 境界恢复倍率），
 *    不再随八司浮动，所以 生命回复加成 / 法力回复加成 / 神识回复加成 目前只算不用；
 *    保留字段是为了不动既有调用方与存档结构。
 */
export interface InternalEightSiBonus {
  血量上限加成: number;
  生命回复加成: number;
  寿命上限加成: number;
  防御加成: number;
  移速加成: number;
  法力上限加成: number;
  法力回复加成: number;
  修炼速度加成: number;
  事件判定加成: number;
  神识上限加成: number;
  神识回复加成: number;
}

/**
 * 计算综合八司加成。
 * 一项只主一件事：气血→血量｜体魄→防御+生命回复｜灵性→法力+法力回复｜精神→神识｜身法→移速｜
 * 灵性→法力+法力回复｜悟性→修炼速度｜气运/魅力/精神→事件判定（精神另管神识）。
 */
export function calculateEightSiBonus(
  innateEightSi: EightSiData,
  acquiredEightSi: EightSiData
): InternalEightSiBonus {
  const bonus: InternalEightSiBonus = {
    血量上限加成: 0, 生命回复加成: 0, 寿命上限加成: 0,
    防御加成: 0, 移速加成: 0,
    法力上限加成: 0, 法力回复加成: 0,
    修炼速度加成: 0, 事件判定加成: 0,
    神识上限加成: 0, 神识回复加成: 0,
  };
  const add = (attr: EightSiAttribute, bonusType: string, scale = 1) =>
    calculateSingleBonus(attr, innateEightSi[attr], acquiredEightSi[attr], bonusType) * scale;

  // 气血：血量上限、寿命
  bonus.血量上限加成 += add('气血', '血量上限');
  bonus.寿命上限加成 += add('气血', '寿命上限');

  // 体魄：防御、生命回复速度
  bonus.防御加成 += add('体魄', '防御');
  bonus.生命回复加成 += add('体魄', '生命回复');

  // 身法：移速
  bonus.移速加成 += add('身法', '移速');

  // 灵性：法力上限、法力回复速度
  bonus.法力上限加成 += add('灵性', '法力上限');
  bonus.法力回复加成 += add('灵性', '法力回复');

  // 悟性：修炼速度
  bonus.修炼速度加成 += add('悟性', '修炼速度');

  // 精神：事件判定、神识上限、神识回复速度
  bonus.事件判定加成 += add('精神', '事件判定');
  bonus.神识上限加成 += add('精神', '神识上限');
  bonus.神识回复加成 += add('精神', '神识回复');

  // 气运 / 魅力：事件判定
  bonus.事件判定加成 += add('气运', '事件判定');
  bonus.事件判定加成 += add('魅力', '事件判定');

  return bonus;
}

/**
 * 计算八司综合评分
 * 用于快速评估角色天资
 */
export function calculateEightSiScore(
  innateEightSi: EightSiData,
  acquiredEightSi: EightSiData
): { innateScore: number; acquiredScore: number; totalScore: number; grade: string } {
  let innateScore = 0;
  let acquiredScore = 0;

  for (const attr of EIGHT_SI_ATTRIBUTES) {
    const weight = EIGHT_SI_WEIGHTS[attr];
    innateScore += innateEightSi[attr] * weight;
    acquiredScore += acquiredEightSi[attr] * weight;
  }

  // 先天满分10，后天满分20，但后天权重只有30%
  // 综合评分 = 先天评分 * 0.7 + 后天评分 * 0.3 / 2（因为后天上限是先天的2倍）
  const totalScore = innateScore * 0.7 + (acquiredScore / 2) * 0.3;

  // 评级
  let grade: string;
  if (totalScore >= 9) {
    grade = '天纵奇才';
  } else if (totalScore >= 7) {
    grade = '资质上佳';
  } else if (totalScore >= 5) {
    grade = '中等之资';
  } else if (totalScore >= 3) {
    grade = '资质平庸';
  } else {
    grade = '资质愚钝';
  }

  return {
    innateScore: Math.round(innateScore * 100) / 100,
    acquiredScore: Math.round(acquiredScore * 100) / 100,
    totalScore: Math.round(totalScore * 100) / 100,
    grade,
  };
}

// ============================================================================
// 工具函数
// ============================================================================

/**
 * 创建空的八司数据
 */
export function createEmptyEightSi(): EightSiData {
  return {
    气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0,
  };
}

/**
 * 创建默认的先天八司（中等资质）
 */
export function createDefaultInnateEightSi(): EightSiData {
  return {
    气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5,
  };
}

/**
 * 随机生成先天八司
 * @param totalPoints 总点数（默认30，即平均每项5点）
 * @param variance 方差系数（0-1，越大越不均匀）
 */
export function generateRandomInnateEightSi(totalPoints: number = 40, variance: number = 0.5): EightSiData {
  const eightSi = createEmptyEightSi();
  const { 每项上限 } = EIGHT_SI_CONSTRAINTS.先天八司;

  // 先平均分配到 8 项
  const attrCount = EIGHT_SI_ATTRIBUTES.length;
  const baseValue = Math.floor(totalPoints / attrCount);
  let remaining = totalPoints - baseValue * attrCount;

  for (const attr of EIGHT_SI_ATTRIBUTES) {
    eightSi[attr] = baseValue;
  }

  // 根据方差随机调整
  const adjustments = Math.floor(totalPoints * variance);
  for (let i = 0; i < adjustments; i++) {
    // 随机选择两个属性，一个加一个减
    const attrs = [...EIGHT_SI_ATTRIBUTES];
    const fromIdx = Math.floor(Math.random() * attrs.length);
    const fromAttr = attrs[fromIdx];
    attrs.splice(fromIdx, 1);
    const toIdx = Math.floor(Math.random() * attrs.length);
    const toAttr = attrs[toIdx];

    if (eightSi[fromAttr] > 1 && eightSi[toAttr] < 每项上限) {
      eightSi[fromAttr]--;
      eightSi[toAttr]++;
    }
  }

  // 分配剩余点数
  while (remaining > 0) {
    const attr = EIGHT_SI_ATTRIBUTES[Math.floor(Math.random() * EIGHT_SI_ATTRIBUTES.length)];
    if (eightSi[attr] < 每项上限) {
      eightSi[attr]++;
      remaining--;
    }
  }

  return eightSi;
}

/**
 * 格式化八司数据为显示字符串
 */
export function formatEightSiDisplay(eightSi: EightSiData, type: '先天' | '后天'): string {
  const maxValue = type === '先天'
    ? EIGHT_SI_CONSTRAINTS.先天八司.每项上限
    : EIGHT_SI_CONSTRAINTS.后天八司.每项上限;

  return EIGHT_SI_ATTRIBUTES.map(attr => `${attr}:${eightSi[attr]}/${maxValue}`).join(' ');
}
