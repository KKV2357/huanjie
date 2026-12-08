/**
 * 数据验证工具
 *
 * 功能:
 * - 验证存档数据结构完整性
 * - 修复NPC数据
 * - 清理无效数据
 *
 * 被以下文件引用:
 * - src/stores/characterStore.ts
 * - src/services/characterInitialization.ts
 */

import type { GameTime, NpcProfile, SaveData } from '@/schema/game';
import type { TavernHelper } from '@/schema';
import { validateSaveDataV3 } from '@/platform/storage/saveValidationV3';
import { normalizeBackpackCurrencies } from '@/engine/rules/item/currencySystem';
import { normalizeNpcSpiritRoot } from '@/shared/constants/spiritRootCollapse';
import { canonicalizeNpcTalents } from '@/shared/constants/talentDb';
import { materializeNpcEquipItems } from '@/engine/rules/item/npcEquipMaterialize';
import type { WorldGenre } from '@/shared/data/worldGenres';

export function deepCleanForClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * 验证并修复存档数据，确保数据结构完整
 * @param saveData - 存档数据
 * @returns 修复后的存档数据
 */
export function validateAndFixSaveData(saveData: SaveData): SaveData {
  // 简单的验证和修复逻辑
  if (!saveData) {
    console.warn('[数据验证] 存档数据为空');
    return saveData;
  }

  const anySave = saveData as any;
  if (!anySave.角色 || typeof anySave.角色 !== 'object') anySave.角色 = {};
  if (!anySave.角色.背包 || typeof anySave.角色.背包 !== 'object') {
    anySave.角色.背包 = {
      灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 },
      物品: {}
    };
  }

  if (!anySave.角色.背包.物品 || typeof anySave.角色.背包.物品 !== 'object') {
    anySave.角色.背包.物品 = {};
  }

  if (!anySave.角色.背包.灵石 || typeof anySave.角色.背包.灵石 !== 'object') {
    anySave.角色.背包.灵石 = { 下品: 0, 中品: 0, 上品: 0, 极品: 0 };
  }

  // 兼容旧存档 + 新货币系统兜底
  normalizeBackpackCurrencies(anySave.角色.背包);

  // 清理无效的物品数据
  if (anySave.角色?.背包?.物品) {
    const items = anySave.角色.背包.物品 as Record<string, any>;
    Object.keys(items).forEach(key => {
      const item = items[key];
      // 移除无效的物品（例如null、undefined或缺少必要字段）
      if (!item || typeof item !== 'object' || !item.名称) {
        delete items[key];
        console.warn(`[数据验证] 移除无效物品: ${key}`);
      }
    });
  }

  return saveData;
}

/**
 * 清理酒馆中的重复变量
 * @param _tavernHelper - 酒馆助手实例（保留参数以保持接口兼容性）
 */
export async function cleanTavernDuplicates(_tavernHelper: TavernHelper): Promise<void> {
  try {
    // 这个函数用于清理旧的重复变量
    // 在新的分片存储系统中，这个功能可能不再需要
    console.log('[数据验证] 酒馆重复变量清理（新系统中已优化）');
  } catch (error) {
    console.warn('[数据验证] 清理酒馆重复变量失败:', error);
  }
}

/**
 * 验证并可能修复一个NPC Profile对象，确保其符合核心数据结构。
 * @param npcData - 从AI或其他来源接收到的原始NPC数据。
 * @param gameTime - 当前游戏时间，用于兜底出生日期。
 * @param options.genre - 当前存档的世界观；AI 新造的天赋会记在这个分类下，
 *   决定它以后出现在哪些世界的创角列表里。缺省按「通用」。
 * @returns 一个元组，第一个元素是布尔值，表示是否有效；第二个元素是处理（可能被修复）后的NPC数据。
 */
export function validateAndRepairNpcProfile(
  npcData: unknown,
  gameTime?: GameTime,
  options: { genre?: WorldGenre } = {},
): [boolean, NpcProfile | null] {
  try {
    if (!npcData || typeof npcData !== 'object') {
      console.error('[NPC校验] 提供的输入不是一个有效的对象:', npcData);
      return [false, null];
    }

    const data = { ...npcData } as Partial<NpcProfile>;

    // 1. 核心验证：必须有名字，且为非空字符串
    if (typeof data.名字 !== 'string' || data.名字.trim().length === 0) {
      console.error('[NPC校验] 核心字段`名字`缺失或无效:', data);
      return [false, null];
    }

    const repairedNpc: Partial<NpcProfile> = { ...data };
    const fallbackYear = typeof gameTime?.年 === 'number' ? gameTime.年 : 1000;
    const fallbackMonth = typeof gameTime?.月 === 'number' ? gameTime.月 : 1;
    const fallbackDay = typeof gameTime?.日 === 'number' ? gameTime.日 : 1;

    // 2. 修复与默认值填充（防御性编程，确保不会因为任何字段导致崩溃）
    try {
      if (typeof repairedNpc.性别 !== 'string') repairedNpc.性别 = '其他';
    } catch {
      repairedNpc.性别 = '其他';
    }

    // 年龄已从出生日期自动计算,不需要验证
    try {
      if (typeof repairedNpc.与玩家关系 !== 'string') repairedNpc.与玩家关系 = '陌生人';
    } catch {
      repairedNpc.与玩家关系 = '陌生人';
    }

    try {
      if (typeof repairedNpc.好感度 !== 'number' || isNaN(repairedNpc.好感度)) repairedNpc.好感度 = 0;
    } catch {
      repairedNpc.好感度 = 0;
    }

    try {
      if (!Array.isArray(repairedNpc.记忆)) repairedNpc.记忆 = [];
    } catch {
      repairedNpc.记忆 = [];
    }

    // 人格底线是 string[] | string 双形态（老存档存的是「背叛信任、伤害亲友」这种单串）。
    // 以前只用 Array.isArray 判断，字符串一律被重置成 []，等于把老档的底线全抹掉。
    // 这里统一拆成条目数组：字符串按顿号/逗号/分号/换行切，其它非法形态才置空。
    try {
      const rawBottom = repairedNpc.人格底线 as unknown;
      const bottomSource = Array.isArray(rawBottom)
        ? rawBottom
        : typeof rawBottom === 'string'
          ? rawBottom.split(/[、,，;；\n]/)
          : [];
      repairedNpc.人格底线 = bottomSource
        .map((item) => String(item ?? '').trim())
        .filter(Boolean);
    } catch {
      repairedNpc.人格底线 = [];
    }

    // 天赋：过一遍天赋库。
    // 库里同名的，加成与描述一律以库为准（防止「天籁之声」这次魅力+3、下次魅力+1）；
    // 库里没有的，补全后收进库（id 前缀 trait_ai_），此后创角时所有角色都能选到。
    // 落盘不在这里做——本函数是纯计算，只把库写脏，由回合收尾统一存。
    try {
      if (!Array.isArray(repairedNpc.天赋)) {
        repairedNpc.天赋 = [];
      } else if (repairedNpc.天赋.length > 0) {
        const { list } = canonicalizeNpcTalents(repairedNpc.天赋, { genre: options.genre });
        repairedNpc.天赋 = list as unknown as typeof repairedNpc.天赋;
      }
    } catch {
      try { repairedNpc.天赋 = []; } catch { /* 结构异常时保持原样 */ }
    }

    try {
      if (!Array.isArray(repairedNpc.性格特征)) repairedNpc.性格特征 = [];
    } catch {
      repairedNpc.性格特征 = [];
    }

    try {
      if (!repairedNpc.出生日期 || typeof repairedNpc.出生日期 !== 'object') {
        const birthYear = Math.max(1, fallbackYear - 18);
        repairedNpc.出生日期 = { 年: birthYear, 月: fallbackMonth, 日: fallbackDay };
      } else {
        const birthDate = repairedNpc.出生日期 as { 年?: number; 月?: number; 日?: number };
        if (typeof birthDate.年 !== 'number' || !Number.isFinite(birthDate.年)) birthDate.年 = Math.max(1, fallbackYear - 18);
        if (typeof birthDate.月 !== 'number' || !Number.isFinite(birthDate.月)) birthDate.月 = fallbackMonth;
        if (typeof birthDate.日 !== 'number' || !Number.isFinite(birthDate.日)) birthDate.日 = fallbackDay;
        repairedNpc.出生日期 = birthDate as any;
      }
    } catch {
      repairedNpc.出生日期 = { 年: Math.max(1, fallbackYear - 18), 月: fallbackMonth, 日: fallbackDay };
    }

    try {
      if (!repairedNpc.出生) repairedNpc.出生 = '散修';
    } catch {
      repairedNpc.出生 = '散修';
    }

    try {
      if (typeof repairedNpc.外貌描述 !== 'string' || !repairedNpc.外貌描述.trim()) {
        repairedNpc.外貌描述 = '相貌普通，气质平和。';
      }
    } catch {
      repairedNpc.外貌描述 = '相貌普通，气质平和。';
    }

    // 灵根不补默认值。
    // 旧逻辑在这里补「五行杂灵根」，等于替玩家把灵根定死；而按 2026-11-20 的规则，
    // 没探明的 NPC 灵根是**混沌态**（界面显示「未知」），只有玩家明确说出才坍缩成点数
    // （见 constants/spiritRootCollapse）。所以这里保持原样，缺失就让它缺失。
    try {
      if (repairedNpc.灵根) {
        // 已探明的才校正：把与名称自相矛盾的点数收回规则内（主属性不到档、其它项反超、总额超 100）
        repairedNpc.灵根 = normalizeNpcSpiritRoot(repairedNpc.灵根) as typeof repairedNpc.灵根;
      }
    } catch {
      /* 灵根结构怪异时保持原样，不影响其它字段 */
    }

    try {
      if (!repairedNpc.先天八司 || typeof repairedNpc.先天八司 !== 'object') {
        repairedNpc.先天八司 = { 气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5};
      }
    } catch {
      repairedNpc.先天八司 = { 气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5};
    }

    // 3. 结构检查与修复 (境界) - 防御性处理
    try {
      if (typeof repairedNpc.境界 !== 'object' || repairedNpc.境界 === null) {
        repairedNpc.境界 = {
          名称: '凡人',
          阶段: '',
          当前进度: 0,
          下一级所需: 100,
          突破描述: '引气入体，感悟天地灵气，踏上修仙第一步'
        };
      } else {
        if (typeof repairedNpc.境界.名称 !== 'string') repairedNpc.境界.名称 = '凡人';
        if (typeof repairedNpc.境界.阶段 !== 'string') repairedNpc.境界.阶段 = '';
        if (typeof repairedNpc.境界.当前进度 !== 'number' || isNaN(repairedNpc.境界.当前进度)) repairedNpc.境界.当前进度 = 0;
        if (typeof repairedNpc.境界.下一级所需 !== 'number' || isNaN(repairedNpc.境界.下一级所需)) repairedNpc.境界.下一级所需 = 100;
        if (typeof repairedNpc.境界.突破描述 !== 'string') repairedNpc.境界.突破描述 = '引气入体，感悟天地灵气，踏上修仙第一步';
      }
    } catch (e) {
      console.warn('[NPC校验] 境界字段修复失败，使用默认值:', e);
      repairedNpc.境界 = {
        名称: '凡人',
        阶段: '',
        当前进度: 0,
        下一级所需: 100,
        突破描述: '引气入体，感悟天地灵气，踏上修仙第一步'
      };
    }

    try {
      if (!repairedNpc.属性 || typeof repairedNpc.属性 !== 'object') {
        repairedNpc.属性 = {
          血量: { 当前: 100, 上限: 100 },
          法力: { 当前: 50, 上限: 50 },
          神识: { 当前: 30, 上限: 30 },
          寿元上限: 100
        };
      } else {
        const attrs = repairedNpc.属性 as any;
        const legacyAttrs = attrs as unknown as Record<string, any>;
        if (legacyAttrs.血量 === undefined && legacyAttrs.气血 !== undefined) legacyAttrs.血量 = legacyAttrs.气血;
        if (legacyAttrs.法力 === undefined && legacyAttrs.灵气 !== undefined) legacyAttrs.法力 = legacyAttrs.灵气;
        delete legacyAttrs.气血;
        delete legacyAttrs.灵气;
        if (!attrs.血量 || typeof attrs.血量 !== 'object') attrs.血量 = { 当前: 100, 上限: 100 };
        if (!attrs.法力 || typeof attrs.法力 !== 'object') attrs.法力 = { 当前: 50, 上限: 50 };
        if (!attrs.神识 || typeof attrs.神识 !== 'object') attrs.神识 = { 当前: 30, 上限: 30 };
        if (typeof attrs.寿元上限 !== 'number' || !Number.isFinite(attrs.寿元上限)) attrs.寿元上限 = 100;
        repairedNpc.属性 = attrs;
      }
    } catch {
      repairedNpc.属性 = {
        血量: { 当前: 100, 上限: 100 },
        法力: { 当前: 50, 上限: 50 },
        神识: { 当前: 30, 上限: 30 },
        寿元上限: 100
      };
    }

    try {
      if (!repairedNpc.当前位置 || typeof repairedNpc.当前位置 !== 'object') {
        repairedNpc.当前位置 = { 描述: '朝天大陆·无名之地' };
      } else if (!(repairedNpc.当前位置 as any).描述) {
        (repairedNpc.当前位置 as any).描述 = '朝天大陆·无名之地';
      }
    } catch {
      repairedNpc.当前位置 = { 描述: '朝天大陆·无名之地' };
    }

    try {
      if (typeof repairedNpc.当前外貌状态 !== 'string' || !repairedNpc.当前外貌状态.trim()) {
        repairedNpc.当前外貌状态 = '神色平静';
      }
    } catch {
      repairedNpc.当前外貌状态 = '神色平静';
    }

    try {
      if (typeof repairedNpc.当前内心想法 !== 'string' || !repairedNpc.当前内心想法.trim()) {
        repairedNpc.当前内心想法 = '心思难测';
      }
    } catch {
      repairedNpc.当前内心想法 = '心思难测';
    }

    try {
      if (typeof repairedNpc.种族 !== 'string' || !repairedNpc.种族.trim()) repairedNpc.种族 = '人族';
    } catch {
      repairedNpc.种族 = '人族';
    }

    // 4. 结构检查与修复 (背包) - 防御性处理
    try {
      if (typeof repairedNpc.背包 !== 'object' || repairedNpc.背包 === null) {
        repairedNpc.背包 = { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} };
      } else {
        if (typeof repairedNpc.背包.灵石 !== 'object' || repairedNpc.背包.灵石 === null) {
          repairedNpc.背包.灵石 = { 下品: 0, 中品: 0, 上品: 0, 极品: 0 };
        }
        if (typeof repairedNpc.背包.物品 !== 'object' || repairedNpc.背包.物品 === null) {
          repairedNpc.背包.物品 = {};
        }
      }
    } catch (e) {
      console.warn('[NPC校验] 背包字段修复失败，使用默认值:', e);
      repairedNpc.背包 = { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} };
    }

    // 5. 确保实时关注是布尔值
    try {
      if (typeof repairedNpc.实时关注 !== 'boolean') {
        repairedNpc.实时关注 = false;
      }
    } catch {
      repairedNpc.实时关注 = false;
    }

    // 6. 装备槽里写的常常是「黑皮衣」这种名字而不是物品ID：
    //    按名字补成背包里的一件真物品，否则格架查不到、增幅也算不上。
    try {
      materializeNpcEquipItems(repairedNpc as unknown as Record<string, any>);
    } catch (e) {
      console.warn('[NPC校验] 装备槽落成物品失败，保持原样:', e);
    }

    return [true, repairedNpc as NpcProfile];
  } catch (error) {
    console.error('[NPC校验] 验证过程发生严重错误:', error);
    return [false, null];
  }
}

/**
 * 验证游戏数据的完整性和正确性
 * @param saveData - 存档数据
 * @param profile - 角色档案信息
 * @param context - 验证上下文（可选）
 * @returns 验证结果，包含 isValid 和 errors
 */
export function validateGameData(
  saveData: SaveData,
  profile?: any,
  context?: string
): { isValid: boolean; errors: string[] } {
  if (!saveData) return { isValid: false, errors: ['存档数据为空'] };

  const result = validateSaveDataV3(saveData);
  const errors: string[] = [...result.errors];

  if (profile?.角色) {
    const baseInfo = profile.角色;
    if (!baseInfo.名字 || typeof baseInfo.名字 !== 'string') errors.push('角色姓名无效');
    if (!baseInfo.性别) errors.push('角色性别缺失');
  }

  if (context === 'creation') {
    const loc = (saveData as any)?.角色?.位置;
    if (!loc || typeof loc !== 'object') errors.push('角色.位置 缺失');
    const realm = (saveData as any)?.角色?.属性?.境界;
    if (!realm || typeof realm !== 'object') errors.push('角色.属性.境界 缺失');
  }

  return { isValid: errors.length === 0, errors };
}
