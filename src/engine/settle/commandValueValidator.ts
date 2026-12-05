/**
 * 指令值格式验证系统
 *
 * 功能：
 * - 验证指令value的数据格式是否符合游戏数据结构
 * - 检查必需字段是否存在
 * - 拒绝执行格式不完整的指令（不进行修复）
 */

import type { TavernCommand } from '@/schema/AIGameMaster';
import { repairItemCommand } from '@/engine/rules/item/itemCommands';

interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function coerceNumeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function coerceStringArray(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    return value
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    // 兼容：用中文/英文分隔符拼接
    return trimmed
      .split(/[、,，;；\n]/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return null;
}

/**
 * 验证指令值的格式（只验证，不修复）
 */
export function validateAndRepairCommandValue(command: TavernCommand): ValidationResult {
  const { action, key, value } = command;
  const errors: string[] = [];

  if (typeof key !== 'string' || !key) {
    return { valid: false, errors: ['指令缺少key字段'] };
  }
  if (typeof action !== 'string' || !action) {
    return { valid: false, errors: ['指令缺少action字段'] };
  }

  try {
    // 物品先就地补齐再校验：AI 写一件日常小东西常常只给「名称+数量」，
    // 严格六件套会把整条指令判死，正文里拿到的东西就不进背包了（2026-11-26）。
    const itemNotes = repairItemCommand(command);
    if (itemNotes.length) {
      console.log(`[物品指令] 已补齐字段：${itemNotes.join('、')}（${key}）`);
    }
    // 1. 玩家境界对象
    if (key === '角色.属性.境界' && action === 'set') {
      const result = validateRealmObject(value, '玩家');
      errors.push(...result.errors);
    }

    // 2. 玩家位置对象
    if (key === '角色.位置' && action === 'set') {
      const result = validateLocationObject(value);
      errors.push(...result.errors);
    }

    // 2.1 游戏时间对象（允许整体 set，用于时间跳跃/修复）
    if (key === '元数据.时间' && action === 'set') {
      const result = validateGameTimeObject(value);
      errors.push(...result.errors);
    }

    // 3. 状态效果对象（push操作）
    if (key === '角色.效果' && action === 'push') {
      const result = validateStatusEffectObject(value);
      errors.push(...result.errors);
    }

    // 4. 物品对象（push到背包）
    if (key === '角色.背包.物品' && action === 'push') {
      const result = validateItemObject(value);
      errors.push(...result.errors);
    }

    // 5. 物品对象（set操作）
    // 只验证完整物品对象，跳过设置物品子属性的操作（如 .描述、.使用效果、.数量、.修炼进度 等）
    if (key.startsWith('角色.背包.物品.') && action === 'set') {
      // 计算 key 中的点数量来判断是设置完整物品还是物品属性
      // 角色.背包.物品.item_xxx = 3个点 = 设置完整物品对象
      // 角色.背包.物品.item_xxx.描述 = 4个点 = 设置物品的子属性
      const dotCount = (key.match(/\./g) || []).length;
      if (dotCount === 3) {
        // 只有设置完整物品对象时才验证
        const result = validateItemObject(value);
        errors.push(...result.errors);
      }
      // dotCount >= 4 时是设置子属性，跳过验证
    }

    // 6. NPC对象（创建或更新）
    // 只在“创建/完整覆盖NPC对象”时验证完整性；更新现有NPC时不验证
    // 判断是否是创建新NPC：value包含多个核心字段（名字、性别、出生日期、外貌等）
    if (key.startsWith('社交.关系.') && (key.match(/\./g) || []).length === 2 && action === 'set') {
      const isLikelyFullNpcObject =
        value &&
        typeof value === 'object' &&
        (value as any).名字 &&
        (value as any).性别 &&
        (value as any).出生日期 &&
        ((value as any).外貌描述 || (value as any).性格特征 || (value as any).境界);

      // 如果看起来是完整NPC对象，则执行完整性验证
      if (isLikelyFullNpcObject) {
        const result = validateNPCObject(value);
        errors.push(...result.errors);
      }
      // 否则视为部分更新，跳过验证（避免误伤 set|社交.关系.NPC|{"好感度":...} 之类的指令）
    }

    // 7. NPC境界对象
    if (key.includes('社交.关系.') && key.endsWith('.境界') && action === 'set') {
      const result = validateRealmObject(value, 'NPC');
      errors.push(...result.errors);
    }

    return {
      valid: errors.length === 0,
      errors
    };
  } catch (error) {
    console.error('[指令值验证] 验证过程发生异常:', error);
    return {
      valid: false,
      errors: [`验证过程异常: ${error instanceof Error ? error.message : String(error)}`]
    };
  }
}

/**
 * 验证境界对象
 */
function validateRealmObject(value: any, _type: '玩家' | 'NPC'): ValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'object' || value === null) {
    errors.push('境界必须是对象类型');
    return { valid: false, errors };
  }

  // 玩家和NPC境界统一验证：必需名称和阶段，其他字段可选
  if (!value.名称) errors.push('境界缺少"名称"字段');
  if (!value.阶段) errors.push('境界缺少"阶段"字段');

  // 可选字段类型检查（如果提供了就检查类型）
  if (value.当前进度 !== undefined) {
    const numeric = coerceNumeric(value.当前进度);
    if (numeric === null) errors.push('境界"当前进度"字段类型错误，应为数字');
    else value.当前进度 = numeric;
  }
  if (value.下一级所需 !== undefined) {
    const numeric = coerceNumeric(value.下一级所需);
    if (numeric === null) errors.push('境界"下一级所需"字段类型错误，应为数字');
    else value.下一级所需 = numeric;
  }
  if (value.突破描述 !== undefined && typeof value.突破描述 !== 'string') {
    errors.push('境界"突破描述"字段类型错误，应为字符串');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 验证位置对象
 */
function validateLocationObject(value: any): ValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'object' || value === null) {
    errors.push('位置必须是对象类型');
    return { valid: false, errors };
  }

  if (!value.描述) errors.push('位置缺少"描述"字段');
  if (value.x !== undefined) {
    const numeric = coerceNumeric(value.x);
    if (numeric !== null) value.x = numeric;
    if (typeof value.x !== 'number') errors.push('位置.x类型错误，应为数字');
  }
  if (value.y !== undefined) {
    const numeric = coerceNumeric(value.y);
    if (numeric !== null) value.y = numeric;
    if (typeof value.y !== 'number') errors.push('位置.y类型错误，应为数字');
  }
  if (value.地图ID !== undefined && typeof value.地图ID !== 'string') errors.push('位置.地图ID类型错误，应为字符串');

  return { valid: errors.length === 0, errors };
}

/**
 * 验证游戏时间对象（允许整体 set）
 */
function validateGameTimeObject(value: any): ValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'object' || value === null) {
    errors.push('时间必须是对象类型');
    return { valid: false, errors };
  }

  const fields = ['年', '月', '日', '小时', '分钟'] as const;
  for (const f of fields) {
    if (value[f] === undefined) {
      errors.push(`时间缺少"${f}"字段`);
      continue;
    }
    const numeric = coerceNumeric(value[f]);
    if (numeric !== null) value[f] = numeric;
    if (typeof value[f] !== 'number') {
      errors.push(`时间.${f}类型错误，应为数字`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 验证状态效果对象
 */
function validateStatusEffectObject(value: any): ValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'object' || value === null) {
    errors.push('状态效果必须是对象类型');
    return { valid: false, errors };
  }

  if (!value.状态名称) errors.push('状态效果缺少"状态名称"字段');
  if (!value.类型 || !['buff', 'debuff'].includes(value.类型)) errors.push('状态效果缺少"类型"字段或值无效');
  if (value.状态描述 === undefined) errors.push('状态效果缺少"状态描述"字段');
  if (typeof value.持续时间分钟 !== 'number') errors.push('状态效果缺少"持续时间分钟"字段或类型错误');
  if (!value.生成时间 || typeof value.生成时间 !== 'object') errors.push('状态效果缺少"生成时间"对象字段');

  return { valid: errors.length === 0, errors };
}

/**
 * 验证物品对象
 */
function validateItemObject(value: any): ValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'object' || value === null) {
    errors.push('物品必须是对象类型');
    return { valid: false, errors };
  }

  // 必需字段
  if (!value.物品ID) errors.push('物品缺少"物品ID"字段');
  if (!value.名称) errors.push('物品缺少"名称"字段');
  if (!value.类型) errors.push('物品缺少"类型"字段');

  if (!value.品质) {
    errors.push('物品缺少"品质"字段');
  } else if (typeof value.品质 === 'object') {
    if (!value.品质.quality) errors.push('物品品质缺少"quality"字段');
    if (typeof value.品质.grade !== 'number') errors.push('物品品质缺少"grade"字段或类型错误');
  } else {
    errors.push('物品品质必须是对象类型');
  }

  if (typeof value.数量 !== 'number') errors.push('物品缺少"数量"字段或类型错误');
  if (value.描述 === undefined) errors.push('物品缺少"描述"字段');

  // 功法类型特殊处理
  if (value.类型 === '功法') {
    if (!Array.isArray(value.功法技能)) {
      errors.push('功法物品缺少"功法技能"数组');
    } else if (value.功法技能.length === 0) {
      errors.push('功法物品的"功法技能"数组不能为空，至少需要1个技能');
    } else {
      // 验证每个技能对象
      value.功法技能.forEach((skill: any, index: number) => {
        if (typeof skill !== 'object' || skill === null) {
          errors.push(`功法技能[${index}]不是对象类型`);
        } else {
          if (!skill.技能名称) errors.push(`功法技能[${index}]缺少"技能名称"字段`);
          if (skill.技能描述 === undefined) errors.push(`功法技能[${index}]缺少"技能描述"字段`);
          if (typeof skill.熟练度要求 !== 'number') errors.push(`功法技能[${index}]缺少"熟练度要求"字段或类型错误`);
        }
      });
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 验证NPC对象
 */
function validateNPCObject(value: any): ValidationResult {
  const errors: string[] = [];

  if (typeof value !== 'object' || value === null) {
    errors.push('NPC必须是对象类型');
    return { valid: false, errors };
  }

  // 必需字段
  if (!value.名字) errors.push('NPC缺少"名字"字段');
  if (!value.性别) errors.push('NPC缺少"性别"字段');
  if (!value.出生日期) errors.push('NPC缺少"出生日期"字段');

  if (!value.境界) {
    errors.push('NPC缺少"境界"字段');
  } else {
    const realmResult = validateRealmObject(value.境界, 'NPC');
    errors.push(...realmResult.errors);
  }

  if (!value.出生) errors.push('NPC缺少"出生"字段');
  if (value.性格特征 !== undefined) {
    const coerced = coerceStringArray(value.性格特征);
    if (coerced) value.性格特征 = coerced;
  }
  if (!value.性格特征) errors.push('NPC缺少"性格特征"字段');
  if (!value.外貌描述) errors.push('NPC缺少"外貌描述"字段');
  if (!value.与玩家关系) errors.push('NPC缺少"与玩家关系"字段');
  if (value.好感度 !== undefined) {
    const numeric = coerceNumeric(value.好感度);
    if (numeric !== null) value.好感度 = numeric;
  }
  if (typeof value.好感度 !== 'number') errors.push('NPC缺少"好感度"字段或类型错误');

  // 可选字段验证
  if (value.天赋 !== undefined && !Array.isArray(value.天赋)) {
    errors.push('NPC天赋必须是数组类型');
  }

  if (value.私密信息 && typeof value.私密信息 === 'object') {
    const privacy = value.私密信息 as any;
    const listFields = ['性癖好', '性伴侣名单', '特殊体质', '亲密偏好', '禁忌清单'];
    for (const field of listFields) {
      if (privacy[field] !== undefined) {
        const coerced = coerceStringArray(privacy[field]);
        if (coerced) privacy[field] = coerced;
      }
    }
    if (privacy.生育状态 !== undefined) {
      const fertility = privacy.生育状态;
      if (typeof fertility === 'string') {
        privacy.生育状态 = { 当前状态: fertility };
      } else if (typeof fertility !== 'object' || fertility === null) {
        errors.push('NPC私密信息.生育状态必须是对象或字符串');
      }
    }
    if (value.私密信息.身体部位 !== undefined) {
      const bp = value.私密信息.身体部位;
      const ok = Array.isArray(bp) || (bp && typeof bp === 'object');
      if (!ok) errors.push('NPC私密信息.身体部位必须是数组或对象类型');
    }
  }

  // 记忆字段容错：字符串 -> 数组
  if (value.记忆 !== undefined && !Array.isArray(value.记忆)) {
    const coerced = coerceStringArray(value.记忆);
    if (coerced) value.记忆 = coerced;
  }

  return { valid: errors.length === 0, errors };
}

/* ==================== 状态效果：模型格式漂移兜底 ==================== */

/** 「持续时间分钟」在弱模型输出里出现过的写法 */
const DURATION_ALIASES = [
  '持续时间分钟',
  '持续时间',
  '持续分钟',
  '持续时长',
  '持续期間',
  'duration',
  'durationMinutes',
  'duration_minutes',
] as const;

/**
 * 修一条 `push 角色.效果` 的 value，让它能通过 validateStatusEffectObject。
 *
 * 为什么需要（2026-11-25 实测 autoclawcn:zai_auto-fast，真实第 2 步提示词）：
 *   同一段正文，模型两次分别输出
 *     {"名称":"左臂狼爪抓伤","生成时间":"辰时三刻","持续时间":2880}
 *     {"名称":"轻伤","生成时间":"辰时三刻","持续分钟":480}
 *   字段名与类型都不符合存档结构，validateStatusEffectObject 直接判无效，
 *   整条指令进 rejectedCommands —— 玩家看到「明明受伤了，状态栏却是空的」。
 *   提示词已经写明标准字段，漏的是解析层没有兜住，所以在这里补。
 *
 * 只做无损映射，不编造语义：拿不到当前游戏时间就不填生成时间，
 * 让校验照常拒绝，而不是硬塞一个 0 年 1 月 1 日 0 点。
 */
export function repairStatusEffectCommand(
  command: TavernCommand,
  options?: { currentGameTime?: Record<string, unknown> | null },
): string[] {
  const notes: string[] = [];
  const action = (command as unknown as Record<string, unknown>)?.action;
  const key = (command as unknown as Record<string, unknown>)?.key;
  if (action !== 'push' || key !== '角色.效果') return notes;

  const raw = (command as unknown as Record<string, unknown>)?.value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return notes;
  const v = raw as Record<string, unknown>;

  // 1) 状态名称 ← 名称 / name / 状态
  if (typeof v.状态名称 !== 'string' || !v.状态名称.trim()) {
    const alias = [v.名称, v.name, v.状态].find((x) => typeof x === 'string' && x.trim());
    if (typeof alias === 'string') {
      v.状态名称 = alias.trim();
      notes.push('状态名称');
    }
  }

  // 2) 状态描述 ← 描述 / desc / description；都没有就用状态名（空描述会让状态栏显示一片空白）
  if (v.状态描述 === undefined) {
    const alias = [v.描述, v.desc, v.description].find((x) => typeof x === 'string');
    if (typeof alias === 'string') {
      v.状态描述 = alias;
      notes.push('状态描述');
    } else if (typeof v.状态名称 === 'string' && v.状态名称.trim()) {
      v.状态描述 = v.状态名称.trim();
      notes.push('状态描述←状态名称');
    }
  }

  // 3) 类型：中文说法或缺失时按名称/描述判 buff / debuff
  if (v.类型 !== 'buff' && v.类型 !== 'debuff') {
    const declared = String(v.类型 ?? v.type ?? '');
    const hay = `${String(v.状态名称 ?? '')} ${String(v.状态描述 ?? '')} ${declared}`;
    let type: 'buff' | 'debuff' | null = null;
    if (/buff|增益|正面|加持|护体|回复|祝福/i.test(hay)) type = 'buff';
    else if (/debuff|减益|负面|中毒|重伤|虚弱|受伤|伤|诅咒|流血|眩晕|麻痹|疲惫|煞气|中毒/i.test(hay)) type = 'debuff';
    // 名称有了、语义看不出来时按 debuff：状态效果绝大多数是负面
    else if (declared || v.状态名称) type = 'debuff';
    if (type) {
      v.类型 = type;
      notes.push(`类型=${type}`);
    }
  }

  // 4) 持续时间分钟：同义字段名 + 数字字符串
  const durKey = DURATION_ALIASES.find((k) => v[k] !== undefined);
  if (durKey) {
    const n = coerceNumeric(v[durKey]);
    if (n !== null) {
      if (v.持续时间分钟 !== n) {
        notes.push(`持续时间分钟=${n}${durKey === '持续时间分钟' ? '' : `（原字段 ${durKey}）`}`);
      }
      v.持续时间分钟 = n;
      if (durKey !== '持续时间分钟') delete v[durKey];
    }
  }

  // 5) 生成时间：非对象 → 当前游戏时间；是对象则补齐缺失分量
  const now = options?.currentGameTime;
  const numericNow = (k: string) => coerceNumeric((now as Record<string, unknown> | null | undefined)?.[k]);

  if (!v.生成时间 || typeof v.生成时间 !== 'object' || Array.isArray(v.生成时间)) {
    if (now && typeof now === 'object') {
      v.生成时间 = {
        年: numericNow('年') ?? 0,
        月: numericNow('月') ?? 1,
        日: numericNow('日') ?? 1,
        小时: numericNow('小时') ?? 0,
        分钟: numericNow('分钟') ?? 0,
      };
      notes.push('生成时间←当前游戏时间');
    }
  } else {
    const time = v.生成时间 as Record<string, unknown>;
    let patched = false;
    for (const k of ['年', '月', '日', '小时', '分钟']) {
      if (typeof time[k] !== 'number') {
        const n = coerceNumeric(time[k]) ?? numericNow(k) ?? (k === '月' || k === '日' ? 1 : 0);
        if (Number.isFinite(n)) {
          time[k] = n;
          patched = true;
        }
      }
    }
    if (patched) notes.push('生成时间分量');
  }

  return notes;
}
