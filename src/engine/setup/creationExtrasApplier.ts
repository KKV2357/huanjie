// =======================================================================
//  把创角阶段选中的「开局伙伴」写入最终存档
//  - 伙伴写入 社交.关系（尽量补齐 NpcProfile 常用字段，避免界面读空崩溃）
//  - 身份 / 特质是静态设定，已保存在 角色.身份 中，此处只做兜底补齐
//
//  注：开局携带物品（行囊）已从创角流程移除，本模块不再写 角色.背包。
//  开局家底（灵石、物品、功法）统一由 AI 在角色初始化时按出身与修为给出。
// =======================================================================
import type { CharacterBaseInfo } from '@/schema/game';
import { stableBirthdayOf } from '@/engine/rules/character/lifespanCalculator';

type AnyRecord = Record<string, any>;

const REALM_NAMES = ['练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '渡劫'];
const REALM_STAGES = ['初期', '中期', '后期', '圆满', '极境'];

/**
 * 创角伙伴只分「凡人 / 修仙者」两类，没有细分境界。写入 NPC 档案时需要落地为一个
 * 机械可用的境界：凡人 → 凡人；修仙者 → 一个起步修士境界（练气后期）；
 * 自定义伙伴若为具体境界文字（如「筑基初期」）则按文字解析。
 */
const CULTIVATOR_DEFAULT_REALM = '练气后期';

function parseRealm(raw: string | undefined): { 名称: string; 阶段: string; 当前进度: number; 下一级所需: number; 突破描述: string } {
  const text = (raw ?? '').trim();
  if (text === '修仙者') return parseRealm(CULTIVATOR_DEFAULT_REALM);
  if (text === '' || text === '凡人') {
    return { 名称: '凡人', 阶段: '初期', 当前进度: 0, 下一级所需: 100, 突破描述: '' };
  }
  const 名称 = REALM_NAMES.find(r => text.includes(r)) ?? '练气';
  const 阶段 = REALM_STAGES.find(s => text.includes(s)) ?? '初期';
  return { 名称, 阶段, 当前进度: 0, 下一级所需: 100, 突破描述: '' };
}

function buildNpcProfile(
  companion: NonNullable<CharacterBaseInfo['开局伙伴']>,
  gameYear: number,
): AnyRecord {
  const birthYear = Number.isFinite(gameYear) && gameYear > 0 ? gameYear - 20 : 980;
  const 种族 = companion.种族?.trim() || '人族';
  const 背景 = companion.背景?.trim() || '';
  // 生辰按姓名稳定摇：写成 1 月 1 日的话，和主角、其他 NPC 一样全落在正月初一，
  // 「生辰」这个设定就没意义了；按姓名摇保证同一个人每次读档都是同一天（见 stableBirthdayOf）。
  const 生辰 = stableBirthdayOf(companion.名称 ?? '');
  return {
    名字: companion.名称,
    性别: companion.性别?.trim() || '其他',
    出生日期: { 年: birthYear, 月: 生辰.月, 日: 生辰.日 },
    种族,
    出生: companion.身份?.trim() || '来历不明的同行者',
    外貌描述: '（由开局剧情补全）',
    性格特征: [],
    境界: parseRealm(companion.修为),
    灵根: '未知',
    天赋: [],
    先天八司: { 气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5},
    属性: {
      血量: { 当前: 100, 上限: 100 },
      法力: { 当前: 100, 上限: 100 },
      神识: { 当前: 100, 上限: 100 },
      寿元上限: 120,
    },
    与玩家关系: '同伴',
    好感度: typeof companion.好感度 === 'number' ? companion.好感度 : 50,
    当前位置: { 描述: '与玩家同行' },
    势力归属: '',
    人格底线: [],
    记忆: 背景 ? [背景] : [],
    当前外貌状态: '',
    当前内心想法: '',
    背包: { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} },
    实时关注: true,
    在场状态: '在场',
    // 供 AI 与界面读取的创角设定
    创角伙伴: {
      是否自定义: companion.是否自定义 ?? false,
      点数: companion.点数 ?? 0,
      背景: 背景,
    },
  };
}

/**
 * 将创角扩展选择写入 V3 存档。会就地修改 saveData。
 * @param saveData 已完成迁移与修复的 V3 存档
 * @param baseInfo 创角时构造的权威角色信息
 */
export function applyCreationExtrasToSave(saveData: any, baseInfo: CharacterBaseInfo): void {
  if (!saveData || typeof saveData !== 'object') return;
  const root = saveData as AnyRecord;
  root.角色 = root.角色 && typeof root.角色 === 'object' ? root.角色 : {};
  root.社交 = root.社交 && typeof root.社交 === 'object' ? root.社交 : {};

  // 1. 身份字段兜底（正常流程已由 mergedBaseInfo 写入）
  root.角色.身份 = root.角色.身份 && typeof root.角色.身份 === 'object' ? root.角色.身份 : {};
  const identity = root.角色.身份 as AnyRecord;
  if (baseInfo.开局身份 && !identity.开局身份) identity.开局身份 = baseInfo.开局身份;
  if (Array.isArray(baseInfo.特质) && !identity.特质) identity.特质 = baseInfo.特质;
  if (baseInfo.开局伙伴 && !identity.开局伙伴) identity.开局伙伴 = baseInfo.开局伙伴;

  // 2. 开局伙伴 → 社交.关系
  const companion = identity.开局伙伴 as CharacterBaseInfo['开局伙伴'] | undefined;
  if (companion?.名称) {
    if (!root.社交.关系 || typeof root.社交.关系 !== 'object') root.社交.关系 = {};
    const 关系 = root.社交.关系 as AnyRecord;
    const name = String(companion.名称).trim();
    if (name && !关系[name]) {
      const gameYear = Number(root.元数据?.时间?.年 ?? 0);
      关系[name] = buildNpcProfile(companion, gameYear);
      console.log(`[创角扩展] 已写入开局伙伴：${name}`);
    }
  }
}
