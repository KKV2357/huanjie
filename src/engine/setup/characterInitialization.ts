/**
 * @fileoverview 角色初始化服务
 * 负责角色创建生成和完整初始化流程，包括AI动态生成。
 */

import { createStreamRelay } from '@/engine/ai/tavernStreamRelay';
import { applyHehuanSectEasterEgg } from '@/engine/setup/hehuanEasterEgg';
import { useUIStore } from '@/app/stores/uiStore';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { toast } from '@/shared/utils/toast';
import type { CharacterBaseInfo, SaveData, PlayerStatus, WorldInfo, Continent } from '@/schema/game';
import type { World, Origin, SpiritRoot } from '@/schema';
import type { GM_Response, TavernCommand } from '@/schema/AIGameMaster';
import { AIBidirectionalSystem } from '@/engine/ai/AIBidirectionalSystem';
import { aiService } from '@/engine/ai/aiService';
import { isAdultContentAllowed } from '@/engine/ai/tavern';
import { emptyEquipmentSlots } from '@/shared/constants/equipmentSlots';
import { getNsfwSettingsFromStorage, ensureSystemConfigHasNsfw } from '@/engine/prompt/nsfw';
import { buildCharacterInitializationPrompt, buildCharacterSelectionsSummary } from '@/engine/prompt/assembly/tasks/characterInitializationPrompts';
import { resolveWorldGenre } from '@/shared/data/worldGenres';
import { validateGameData } from '@/engine/settle/dataValidation';
import { repairSaveData } from '@/engine/settle/dataRepair';
import { migrateEightSiFields } from '@/engine/rules/character/eightSiMigration';
import { migrateSaveDataToLatest } from '@/platform/storage/saveMigration';
// 开局不再 AI 建图：世界由创角导入的地图 / 世界书直接铺设
// 导入本地数据库用于随机生成
import { LOCAL_ORIGINS } from '@/shared/data/creationData';
import { pointsToSpiritRoot, ELEMENT_ORDER, type ElementPoints } from '@/shared/data/spiritRoots';
import { findRealmOption } from '@/shared/data/realmOptions';
import { finalTierOf, MORTAL_BASELINE, spiritAgeBonusOf } from '@/shared/constants/realmProgression';
import { canSenseQiAt, MIN_QI_SENSE_AGE, requiredProgressFor } from '@/shared/constants/cultivationRequirement';
import { MORTAL_LIFESPAN, MORTAL_LIFESPAN_MAX, lifespanBonusOf } from '@/shared/constants/lifespan';
import {
  birthdateFromAgeWithBirthday, hasRealBirthday, randomBirthday, resolveBirthday,
} from '@/engine/rules/character/lifespanCalculator';
import { applyCreationExtrasToSave } from '@/engine/setup/creationExtrasApplier';
import { validateOpeningResponse } from '@/engine/setup/openingValidator';
import { planIdentitySect, applyIdentitySectToSave } from '@/engine/rules/sect/identitySectResolver';

/**
 * 判断是否为随机灵根（辅助函数）
 */
function isRandomSpiritRoot(spiritRoot: string | object): boolean {
  if (typeof spiritRoot === 'string') {
    return spiritRoot === '随机灵根' || spiritRoot.includes('随机');
  }
  return false;
}

/**
 * 询问用户是否继续重试的辅助函数
 * @param taskName 任务名称
 * @param errorMessage 错误信息
 * @returns 用户是否选择重试
 */
// #region 取消开局生成
/** App.vue 靠这句话识别「用户主动取消」，不要改动文案 */
export const CREATION_CANCELLED_MESSAGE = '用户选择终止角色创建';
let creationCancelled = false;

/**
 * 用户在加载遮罩上点了取消：打断当前请求，并让后续重试全部停下。
 *
 * [主动取消] 这里原来是动态 import 后再 cancelAllRequests()：
 * `import()` 是异步的，等它 resolve 时请求可能已经又跑出去一轮，
 * 「点了取消没停」有一部分就出在这里。改成静态导入后同步调用。
 */
export function requestCreationCancel(): void {
  creationCancelled = true;
  aiService.cancelAllRequests();
}

/** 每次开始（或整体重试）创建前调用 */
export function resetCreationCancel(): void {
  creationCancelled = false;
  // [主动取消] 解除 aiService 的粘滞取消。
  // 不解除的话：玩家先在游戏里按过「停止」，再来创建一个新角色，
  // 开局生成的第一个请求会被源头闸直接拦掉 —— 表现就是「创建卡住不动」。
  aiService.beginNewRound();
}

export const isCreationCancelled = (): boolean => creationCancelled;

function throwIfCreationCancelled(): void {
  if (creationCancelled) throw new Error(CREATION_CANCELLED_MESSAGE);
}
// #endregion

async function askUserForRetry(taskName: string, errorMessage: string): Promise<boolean> {
  return new Promise((resolve) => {
    const uiStore = useUIStore();
    uiStore.showRetryDialog({
      title: `${taskName}失败`,
      message: `${taskName}经过多次尝试后仍然失败。\n\n错误信息：${errorMessage}\n\n是否继续重试？\n选择"取消"将终止角色创建流程。`,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false)
    });
  });
}

/**
 * 创建一个健壮的、可重试的AI调用包装器，集成了自动重试和用户确认功能
 * @param aiFunction 要调用的AI生成函数
 * @param validator 验证AI响应是否有效的函数
 * @param maxRetries 最大自动重试次数
 * @param progressMessage 进行时显示的toast消息
 * @returns AI调用的返回结果
 */
async function robustAICall<T>(
  aiFunction: () => Promise<T>,
  validator: (response: T) => boolean,
  maxRetries: number,
  progressMessage: string
): Promise<T> {
  const uiStore = useUIStore();
  let lastError: Error | null = null;
  let attempt = 0;

  while (true) {
    attempt++;
    throwIfCreationCancelled();
    try {
      if (attempt > 1) {
        uiStore.resetLoadingStream();
        uiStore.setLoadingStageDetail(`响应未通过校验，第 ${attempt - 1} 次重试`);
      }
      console.log(`[robustAICall] 正在尝试: ${progressMessage}, 第 ${attempt} 次`);
      const response = await aiFunction();
      console.log(`[robustAICall] 收到响应 for ${progressMessage}:`, response);

      if (validator(response)) {
        console.log(`[robustAICall] 响应验证成功 for ${progressMessage}`);
        return response;
      }
      throw new Error(`AI响应格式无效或未通过验证`);

    } catch (error) {
      throwIfCreationCancelled();
      lastError = error instanceof Error ? error : new Error(String(error));
      console.warn(`[AI调用重试] 第 ${attempt} 次尝试失败:`, lastError.message);

      if (attempt > maxRetries) {
        const userWantsToRetry = await askUserForRetry(progressMessage, lastError.message);
        if (userWantsToRetry) {
          attempt = 0; // 重置计数器，开始新一轮的用户确认重试
          continue;
        } else {
          throw new Error(`${progressMessage}失败，用户选择不继续重试: ${lastError.message}`);
        }
      }
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt)); // 递增延迟
    }
  }
}

/**
 * 各境界的基准属性（按「后期×1.0」取 [境界属性标准] 区间中位值）
 * 索引即境界层级：0 凡人、1 练气 …… 8 渡劫
 */
// 血量 / 法力 / 神识 / 寿命不再有第二张基准表：全部由 constants/realmProgression 的
// 境界刻度表乘固定倍数得出（凡人 10 → 渡劫后期 10000，血量 = 气血 × 10）。

// 突破到下一阶段所需的修为进度：统一走 constants/cultivationRequirement 的需求表
// （旧的那张按「境界层级」给的单值表已删除 —— 它不区分初/中/后，与修炼时间锚点对不上）

const STAGE_ORDER = ['初期', '中期', '后期', '圆满', '极境'];

/**
 * 计算角色的初始属性值
 *
 * 玩家在创角时可选开局修为，因此气血/灵气/神识/寿命上限要按所选境界给，
 * 否则「渡劫期」开局却只有凡人 100 点气血，后续战斗与寿元全会失准。
 * 未指定修为时按凡人处理，与原逻辑完全一致。
 */
export function calculateInitialAttributes(baseInfo: CharacterBaseInfo, age: number): PlayerStatus {
  // AI 有时仍按旧名「先天六司」输出，先就地改名，免得属性被当成缺失、全按 0 算
  migrateEightSiFields(baseInfo as unknown as Record<string, unknown>);
  const { 先天八司 } = baseInfo;

  // 先天八司（五维在前）：气血主血量，体魄主防御，灵性主法力，精神主神识，身法主移速。
  // 旧存档只有「根骨」时，三项均继承其数值，避免老角色血量骤降。
  // 使用 ?? 而不是 ||，因为 || 会将 0 视为 falsy 值
  const rawInnate = (先天八司 ?? {}) as unknown as Record<string, unknown>;
  const readFate = (key: string): number => {
    const n = Number(rawInnate[key]);
    return Number.isFinite(n) ? n : 0;
  };
  const legacyRoot = Number(rawInnate.根骨);
  const legacyRootValid = Number.isFinite(legacyRoot) ? legacyRoot : 0;
  const readPhysical = (key: string): number =>
    rawInnate[key] === undefined ? legacyRootValid : readFate(key);
  const 气血 = readPhysical('气血');
  const 体魄 = readPhysical('体魄');
  const 身法 = readPhysical('身法');
  const 灵性 = readFate('灵性');
  const 悟性 = readFate('悟性');
  // 精神（第 8 项，旧档键名「心性」）：新键 → 旧键 → 标准 10 点。
  // 年龄不决定精神基准，另挂一条额外线：修士每满 5 岁 +1（凡人恒为天赋值）。
  const 精神 = readFate('精神') || readFate('心性') || MORTAL_BASELINE;

  // [R55] 六岁前不能引气入体：境界先按年龄夹一道，再往下算属性。
  // 不夹的话，创角填「5 岁 + 金丹」会直接生成一个 5 岁金丹，后面寿元与属性全都跟着错。
  const 请求境界 = findRealmOption(baseInfo.境界);
  const 年龄够入道 = canSenseQiAt(age);
  const realmOption = 年龄够入道 ? 请求境界 : findRealmOption('凡人');
  if (!年龄够入道 && 请求境界.level > 0) {
    console.warn(
      `[角色初始化] ${age} 岁不足以引气入体（最小 ${MIN_QI_SENSE_AGE} 岁），境界由「${请求境界.label}」回退为凡人`,
    );
  }
  const isMortal = realmOption.level === 0;
  // 天赋缺失（老档 / 分配没走完）按标准 10 兜底，否则会算出 0 血 0 神识
  const talentOr = (v: number) => (v > 0 ? v : MORTAL_BASELINE);

  // 最终刻度 = 天赋起点走完整条成长链（小境界 +增量、大境界 ×乘量，表见 constants/realmProgression）
  //   凡人：链路一步没走，刻度就是天赋本身 → 10 点气血 = 100 血、10 点精神 = 100 神识
  //   练气初期：×2 → 20 → 血 200 / 法 200 / 神识 200（另加年龄线）
  //   渡劫后期：×2 +2 +2 … → 10000 → 血 100000（天赋 8 的人是 9580 → 95800）
  const tier = finalTierOf(
    {
      气血: talentOr(气血),
      体魄: talentOr(体魄),
      身法: talentOr(身法),
      灵性: talentOr(灵性),
      精神: talentOr(精神),
    },
    realmOption.name,
    realmOption.stage,
  );
  // 精神的年龄线：修士每满 5 岁 +1（凡人恒为天赋值，不加），额外加在最终刻度上（不参与倍率放大）
  tier.精神 += spiritAgeBonusOf(age, realmOption.name);

  const 初始血量 = Math.round(tier.气血 * 10);
  const 初始法力 = isMortal ? 0 : Math.round(tier.灵性 * 10);
  const 初始神识 = Math.round(tier.精神 * 10);

  // -- 寿元 --
  // [R57] 上限 = **本人凡人寿元** + 该境界累计加成：
  //   凡人基准每人开局在 80~150 之间随机给（一经确定终身不变），
  //   境界在此基础上加（练气 +50、筑基 +150、金丹 +350 … 渡劫 +12750）。
  // 因此「筑基开局」并非直接给 300，而是「此人底子 + 150」。
  //
  // [R61] 主角改为**固定拉满**：创角不再摇 80~150，一律按 MORTAL_LIFESPAN_MAX(150) 给。
  //   于是「上限 = 该境界的理论上限」，与界面显示的寿元数字、与 REALM_LIFESPAN 表
  //   （凡人150/练气200/筑基300…）完全一致，玩家看到多少就是多少。
  //   NPC 仍走 80~150 随机（npcLifespanCapOf），不受影响。
  const 凡人基准 = MORTAL_LIFESPAN_MAX;
  const 最大寿命 = 凡人基准 + lifespanBonusOf(realmOption.name);
  // 死亡判定是 `年龄 >= 上限`（MainGamePanel），所以年龄最多只能到「上限 − 1」，
  // 否则建出来就是一个开局即寿元耗尽的角色。
  const 年龄上限 = Math.max(0, 最大寿命 - 1);
  const 当前年龄 = Math.min(Math.max(0, Math.round(age)), 年龄上限);
  if (当前年龄 !== age) {
    console.warn(`[角色初始化] 年龄 ${age} 岁超出「${realmOption.label}」寿元上限 ${最大寿命} 岁，已夹为 ${当前年龄} 岁`);
  }

  // 突破描述：凡人是引气入体，已入道者描述本境界内的下一阶段
  const nextStage = STAGE_ORDER[STAGE_ORDER.indexOf(realmOption.stage) + 1];
  const 突破描述 = isMortal
    ? '引气入体，感悟天地灵气，踏上修仙第一步'
    : `稳固${realmOption.label}修为，冲击${realmOption.name}${nextStage || '更高境界'}`;

  console.log(`[角色初始化] 属性计算: 境界=${realmOption.label} 血量=${初始血量}, 法力=${初始法力}, 神识=${初始神识}, 年龄=${age}/${最大寿命}`);
  console.log(`[角色初始化] 先天八司: 气血=${气血}, 体魄=${体魄}, 灵性=${灵性}, 精神=${精神}, 身法=${身法}, 悟性=${悟性}（体魄→防御/生命回复，灵性→法力，精神→神识，身法→移速，见 utils/fateDerived.ts）`);

  return {
    境界: {
      名称: realmOption.name,
      阶段: realmOption.stage,
      当前进度: 0,
      下一级所需: requiredProgressFor(realmOption.name, realmOption.stage),
      突破描述
    },
    声望: 0, // 声望应该是数字类型
    位置: {
      描述: "位置生成失败" // 标记为错误状态而不是默认值
    },
    血量: { 当前: 初始血量, 上限: 初始血量 },
    法力: { 当前: 初始法力, 上限: 初始法力 },
    神识: { 当前: 初始神识, 上限: 初始神识 },
    寿命: { 当前: 当前年龄, 上限: 最大寿命, 凡人基准 }
  };
}

// =================================================================
// #region 角色初始化 - 辅助函数
// =================================================================

/**
 * 玩家指定的开局时间（仙道历）。
 *
 * 没指定就沿用旧口径：年 = 年龄、月日 = 正月初一，出生年正好是 0。
 * 指定了就把年月日夹进合法区间：最早 1 年 1 月 1 日。出生年由「开局年 − 年龄」
 * 反推，可以是 0 或负数（玩家想从「元年」开局、角色已修行数十载时就会这样）。
 * 小时 / 分钟仍随机，不打扰玩家。
 */
function resolveOpeningTime(
  source: unknown,
  age: number,
): { 年: number; 月: number; 日: number; 小时: number; 分钟: number } {
  const raw = ((source as any)?.开局时间 ?? null) as
    | { 年?: number; 月?: number; 日?: number; 小时?: number; 分钟?: number }
    | null;
  const pickHour = Number(raw?.小时);
  const pickMinute = Number(raw?.分钟);
  const 小时 = Number.isFinite(pickHour) ? Math.min(23, Math.max(0, Math.round(pickHour))) : Math.floor(Math.random() * 12) + 6;
  const 分钟 = Number.isFinite(pickMinute) ? Math.min(59, Math.max(0, Math.round(pickMinute))) : Math.floor(Math.random() * 60);

  const year = Number(raw?.年);
  if (!Number.isFinite(year) || year <= 0) {
    // 旧口径：年 = 年龄，出生年 = 0
    return { 年: Math.max(0, Math.round(age)), 月: 1, 日: 1, 小时, 分钟 };
  }
  const 月 = Number(raw?.月);
  const 日 = Number(raw?.日);
  return {
    年: Math.min(99999, Math.max(1, Math.round(year))),
    月: Number.isFinite(月) ? Math.min(12, Math.max(1, Math.round(月))) : 1,
    日: Number.isFinite(日) ? Math.min(30, Math.max(1, Math.round(日))) : 1,
    小时,
    分钟,
  };
}

/**
 * 准备初始存档数据结构
 * @param baseInfo - 角色
 * @param age - 角色年龄
 * @returns 初始化后的存档数据和经过处理的baseInfo
 */
function prepareInitialData(baseInfo: CharacterBaseInfo, age: number): { saveData: SaveData; processedBaseInfo: CharacterBaseInfo } {
  console.log('[初始化流程] 1. 准备初始存档数据');
  console.log('[初始化流程] prepareInitialData 接收到的 baseInfo.先天八司:', baseInfo.先天八司);

  // 深度克隆以移除响应式代理
  // 直接使用 JSON 方式，因为 baseInfo 可能包含 Vue 响应式对象
  let processedBaseInfo: CharacterBaseInfo;
  try {
    // 使用 JSON 序列化来移除响应式代理和不可序列化的属性
    processedBaseInfo = JSON.parse(JSON.stringify(baseInfo));
    console.log('[初始化流程] JSON 序列化后的 processedBaseInfo.先天八司:', processedBaseInfo.先天八司);
  } catch (jsonError) {
    console.error('[角色初始化] JSON 序列化失败，使用原始对象', jsonError);
    processedBaseInfo = baseInfo;
  }


  // 修复：时间使用age作为初始年份，确保出生日期为0年
  // AI会在初始化响应中通过tavern_commands设置正确的时间（如果需要）
  const 临时时间 = resolveOpeningTime(processedBaseInfo, age);

  // 生日：每人一个，随机摇（不再人人「正月初一」生）。
  // 年份在 finalizeAndSyncData 里会按「真实的开局时间 - 年龄」重算，月日一直用这一份，
  // 所以这里先摇好放进去，后面只认月日。
  //
  // 注意判的是 hasRealBirthday 而不是 `!出生日期`：创角那边传进来的
  // `{ 年: 0, 月: 1, 日: 1 }` 是占位值，truthy 但不含生辰，用 `!` 判会永远走不进这里。
  if (!hasRealBirthday(processedBaseInfo.出生日期)) {
    const 生日 = randomBirthday();
    processedBaseInfo.出生日期 = {
      ...birthdateFromAgeWithBirthday(age, 临时时间, 生日),
    };
    console.log(`[角色初始化] 生成生辰: ${生日.月}月${生日.日}日（${age} 岁，出生年待开局时间确定后重算）`);
  }

  // 注意：不再在此处理随机灵根和随机出生，完全交给 AI 处理
  // AI 会根据提示词中的引导，创造性地生成独特的灵根和出生
  // 这样可以避免固定的套路，每次初始化都会有不同的结果

  // 确保后天八司存在，开局默认全为0
  if (!processedBaseInfo.后天八司) {
    processedBaseInfo.后天八司 = {
      气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0
    };
    console.log('[角色初始化] 初始化后天八司为全0');
  }

  if (isRandomSpiritRoot(processedBaseInfo.灵根)) {
    console.log('[灵根生成] 检测到随机灵根，将由 AI 创造性生成');
    // 保留"随机灵根"字符串，让 AI 处理
  } else {
    console.log('[灵根生成] 检测到玩家已选择特定灵根，将直接使用该灵根，不进行随机化处理。');
  }

  if (typeof processedBaseInfo.出生 === 'string' &&
      (processedBaseInfo.出生 === '随机出生' || processedBaseInfo.出生.includes('随机'))) {
    console.log('[出生生成] 检测到随机出生，将由 AI 创造性生成');
    // 保留"随机出生"字符串，让 AI 处理
  }

  // 计算初始属性
  const playerStatus = calculateInitialAttributes(processedBaseInfo, age);
  const attributes = {
    境界: playerStatus.境界,
    声望: playerStatus.声望,
    血量: playerStatus.血量,
    法力: playerStatus.法力,
    神识: playerStatus.神识,
    寿命: playerStatus.寿命,
  };
  const location = playerStatus.位置;

  // 创建基础存档结构
  const tavernEnv = isAdultContentAllowed();
  const legacySaveData: SaveData = {
    角色: processedBaseInfo,
    属性: attributes as any,
    位置: location as any,
    效果: [],
    // 时间：玩家若在创角最后一步指定了开局年月日，就用那一份；否则沿用旧口径（年 = 年龄）。
    // AI 仍可通过 tavern_commands 改小时/分钟，但年月日以玩家设定为准（见 finalize 的守时逻辑）。
    时间: resolveOpeningTime(processedBaseInfo, age),
    背包: { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} },
    装备: emptyEquipmentSlots() as any,
    功法: {
      当前功法ID: null,
      功法进度: {},
      功法套装: { 主修: null, 辅修: [] },
    },
    修炼: {
      修炼功法: null,
    },
    技能: { 掌握技能: [], 装备栏: [], 冷却: {} },
    宗门: undefined,
    事件: {
      配置: {
        启用随机事件: true,
        最小间隔年: 1,
        最大间隔年: 10,
        事件提示词: '',
      },
      下次事件时间: null,
      事件记录: [],
    },
    记忆: { 短期记忆: [], 中期记忆: [], 长期记忆: [], 隐式中期记忆: [] },
    关系: {},
    历史: { 叙事: [] },
    系统: {
      规则: {
        属性上限: { 先天八司: { 每项上限: 20 } },
        // 装备系统
        装备系统: '角色.装备 有17个具名槽（头部/面部/耳环/颈部/上身外/上身内/外套/左手/右手/左指/右指/下身外/下身内/足部 + 法宝1~3），槽里只存物品ID，完整数据在背包.物品中',
        品质控制: '严格遵守境界对应品质范围（常见/普通/精良/优秀/稀世/史诗/传说/神话）：「传说」世上极少，「神话」不存在于凡俗'
      },
      提示: [
        '先创建后修改：修改数据前必须确保数据已存在',
        '装备字段：17个具名槽，按物品的 装备部位 落位；旧档的 装备1-6 由系统迁到具名槽'
      ],
      ...(tavernEnv ? {
        // NSFW设置：从localStorage读取用户设置
        ...getNsfwSettingsFromStorage()
      } : {})
    }
  };

  // 初始化玩家身体详细数据（酒馆模式）
  // 酒馆端：无论 NSFW 开关，都初始化身体骨架（用于法身面板展示基础体格）
  // AI 会根据提示词在初始化时填充基础体格数据（身高/体重/三围等）
  // 敏感字段（胸部描述/私处描述等）仅在 nsfwMode=true 时由 AI 生成
  if (tavernEnv) {
    console.log('[角色初始化] 酒馆端检测：初始化角色.身体骨架（等待AI生成法身数据）');
    legacySaveData.身体 = { 部位开发: {}, 部位: {} } as any;
  }

  // 开局阶段统一返回 V3 五域结构，保证后续提示词/指令使用短路径生效
  const { migrated } = migrateSaveDataToLatest(legacySaveData as any);
  return { saveData: migrated as any, processedBaseInfo };
}

/**
 * 铺设世界数据
 *
 * 开局不再调用 AI 建图（世界生成功能已移除）：直接用创角第 2 步「勘定山河」里
 * 选定 / 导入的世界地图（世界书）铺成 世界.信息。
 * 万一没图（旧存档 / 预设异常）才退回只留一个落脚点的占位世界。
 *
 * @param _baseInfo - 角色（此处不再参与建图，保留签名以兼容调用方）
 * @param world - 基础世界
 * @returns 世界信息
 */
async function generateWorld(_baseInfo: CharacterBaseInfo, world: World): Promise<WorldInfo> {
  console.log('[初始化流程] 2. 铺设世界数据');
  const uiStore = useUIStore();
  uiStore.enterLoadingStage('world', '准备世界数据');

  const characterCreationStore = useCharacterCreationStore();
  const selectedWorld = characterCreationStore.selectedWorld;
  const pickedMap = characterCreationStore.selectedWorldMap;
  const pickedInfo = (pickedMap?.info ?? null) as WorldInfo | null;
  const pickedTotal =
    (pickedInfo?.大陆信息?.length || 0) +
    (pickedInfo?.势力信息?.length || 0) +
    (pickedInfo?.地点信息?.length || 0);

  if (pickedInfo && pickedTotal > 0) {
    const finalName =
      pickedInfo.世界名称 || pickedMap?.name || selectedWorld?.name || world.name || '无名天地';
    console.log('[世界铺设] 使用创角选定的世界地图:', finalName);
    uiStore.setLoadingStageDetail(`已铺开世界地图《${finalName}》`);
    return {
      ...pickedInfo,
      世界名称: finalName,
      // 地图自带的世界背景优先；没写就沿用所选世界（出身）的描述
      世界背景: pickedInfo.世界背景 || ((selectedWorld?.description ?? world.description) ?? ''),
      世界纪元: pickedInfo.世界纪元 || ((selectedWorld?.era ?? world.era) ?? ''),
      生成时间: pickedInfo.生成时间 || new Date().toISOString(),
      版本: pickedInfo.版本 || '1.0',
    } as WorldInfo;
  }

  console.warn('[世界铺设] 未拿到开局世界地图，退回占位世界（正常流程不应出现，创角第 2 步已强制选图）');
  uiStore.setLoadingStageDetail('未选择世界地图，已退回占位世界');
  return {
    世界名称: selectedWorld?.name || world.name || '无名天地',
    大陆信息: [],
    势力信息: [],
    地点信息: [
      {
        名称: '起始之地',
        类型: '城池',
        位置: '天地之间',
        描述: '你初入此界落脚之处。周边山河尚未勘定，一切有待探索。',
        特色: '未知',
        安全等级: '较安全',
        开放状态: '开放',
      } as any,
    ],
    世界背景: (selectedWorld?.description ?? world.description) ?? '',
    世界纪元: (selectedWorld?.era ?? world.era) ?? '',
    特殊设定: [],
    生成时间: new Date().toISOString(),
    版本: '1.0',
  } as WorldInfo;
}

/**
 * 生成开场剧情和初始状态
 * @param saveData - 当前存档数据
 * @param baseInfo - 角色
 * @param world - 世界
 * @param age - 开局年龄
 * @param useStreaming - 是否使用流式传输（默认true）
 * @param generateMode - 生成模式：generate（标准）或 generateRaw（纯净）
 * @param splitResponseGeneration - 是否使用分步生成（默认false，一次性生成）
 * @returns 包含开场剧情和AI指令的响应
 */
async function generateOpeningScene(saveData: SaveData, baseInfo: CharacterBaseInfo, world: World, age: number, useStreaming: boolean = true, generateMode: 'generate' | 'generateRaw' = 'generate', splitResponseGeneration: boolean = false) {
  console.log('[初始化流程] 3. 生成开场剧情');
  const uiStore = useUIStore();
  const tavernEnv = isAdultContentAllowed();
  const nsfwEnabled = tavernEnv && Boolean((saveData as any).系统?.配置?.nsfwMode);
  uiStore.enterLoadingStage('story', nsfwEnabled ? '整理设定（含法身数据）' : '整理角色设定');
  uiStore.setLoadingStreamKind('story'); // 清掉上一步（世界）的预览

  // 现在baseInfo中的字段已经是完整对象了
  const characterCreationStore = useCharacterCreationStore();
  const userSelections = {
    name: baseInfo.名字,
    gender: baseInfo.性别,
    race: baseInfo.种族 ?? '人族', // 使用 ?? 而不是 ||，避免空字符串被当作 falsy
    age: age,
    realm: baseInfo.境界 ?? '凡人',
    appearance: baseInfo.外貌 ?? '',
    personality: baseInfo.性格 ?? '',
    openingScene: baseInfo.开局场景 ?? '',
    openingBackground: baseInfo.开局背景 ?? '',
    // 开局出生点：玩家在世界地图上选的大陆 / 势力 / 具体地点，首幕必须从此地落点
    birthPlace: baseInfo.出生地 ?? null,
    // 开局时间：玩家在最后一步自定的仙道历年月日，AI 落库时必须照抄
    openingTime: (saveData as any).元数据?.时间 ?? (saveData as any).时间 ?? null,
    // 关键修复：传递完整的世界对象而不仅仅是名称
    world: baseInfo.世界 || world, // 优先使用 baseInfo 中的完整对象
    worldGenre: resolveWorldGenre(baseInfo.世界 || world),
    talentTier: baseInfo.天资, // 现在是完整对象
    origin: baseInfo.出生,     // 现在是完整对象或"随机出身"
    spiritRoot: baseInfo.灵根, // 现在是完整对象或"随机灵根"
    talents: baseInfo.天赋 || [], // 现在是完整对象数组
    attributes: (baseInfo.先天八司 || {}) as unknown as Record<string, number>,
    // 创角扩展：身份 / 特质词条 / 伙伴，供开局摘要写入提示词
    identity: baseInfo.开局身份,
    traits: baseInfo.特质,
    companion: baseInfo.开局伙伴,
    difficultyPrompt: characterCreationStore.currentDifficultyPrompt // 添加难度提示词
  };

  console.log('[初始化] 用户选择数据检查:');
  console.log('  - 种族:', baseInfo.种族, '->', userSelections.race);
  console.log('  - 天资:', userSelections.talentTier);
  console.log('  - 出身:', userSelections.origin);
  console.log('  - 灵根:', userSelections.spiritRoot);
  console.log('  - 天赋数量:', userSelections.talents?.length);
  console.log('  - 修为:', userSelections.realm);
  console.log('  - 外貌:', userSelections.appearance ? '已填写' : '留空');
  console.log('  - 性格:', userSelections.personality ? '已填写' : '留空');
  console.log('  - 开局场景:', userSelections.openingScene || '未指定');
  console.log('  - 开局背景:', userSelections.openingBackground ? '已填写' : '未填写');
  console.log('  - 出生点:', userSelections.birthPlace ? `${userSelections.birthPlace.kind}:${userSelections.birthPlace.name}` : '未选');
  console.log('  - 难度:', characterCreationStore.gameDifficulty);

  // 准备世界上下文信息
  const worldContext = {
    worldInfo: (saveData as any).世界?.信息,
    availableContinents: (saveData as any).世界?.信息?.大陆信息?.map((continent: Continent) => ({
      名称: continent.名称,
      描述: continent.描述,
      大洲边界: continent.大洲边界
    })) || [],
    availableLocations: (saveData as any).世界?.信息?.地点信息?.map((location: { name?: string; 名称?: string; type?: string; 类型?: string; description?: string; 描述?: string; faction?: string; 所属势力?: string; coordinates?: unknown }) => ({
      名称: location.name || location.名称,
      类型: location.type || location.类型,
      描述: location.description || location.描述,
      所属势力: location.faction || location.所属势力,
      coordinates: location.coordinates
    })) || [],
    mapConfig: (saveData as any).世界?.信息?.地图配置,
    systemSettings: {
      ...(tavernEnv
        ? (ensureSystemConfigHasNsfw((saveData as any).系统?.配置 ?? {}) as any)
        : ((saveData as any).系统?.配置 || {})),
      // 明确标识当前是否为酒馆环境，用于提示词判断是否需要生成法身数据
      isTavernEnv: tavernEnv
    }
  };

  console.log('[初始化] 世界检查:');
  console.log('  - 世界描述:', (saveData as any).世界?.信息?.世界背景 || '未找到');
  console.log('  - 大陆数量:', worldContext.availableContinents.length);
  console.log('  - 地点数量:', worldContext.availableLocations.length);

  const systemPrompt = await buildCharacterInitializationPrompt();
  const selectionsSummary = buildCharacterSelectionsSummary(userSelections, worldContext);

  const userPrompt = `我创建了角色"${baseInfo.名字}"，请根据我的选择生成开局故事和初始数据。

${selectionsSummary}

**重要提示**：
- 严格按照我的角色设定来生成内容
- 我选定的修为、出身、灵根、外貌、性格和开局场景，你要如实展现，不得改动或另起一套
- 开局身份、命格词条、携带物品与同行伙伴同样是既定设定：正文要照它们写，不得另造一套，也不要用指令重复创建或覆盖系统已写入的物品与 NPC
- 不要强加任何预设的剧情方向或生活方式
- 这只是一个开始，我的人生我做主`;

  console.log(`[初始化] 准备生成开场剧情，角色: ${baseInfo.名字}`);
  console.log(`[初始化] 可用大陆列表:`, worldContext.availableContinents.map((c: any) => c.名称));
  console.log(`[初始化] 可用地点数量:`, worldContext.availableLocations?.length || 0);

  // 分步生成：第 1 步正文归「书写开篇」，第 2 步指令归独立的「推演指令」步骤（App.vue 仅在分步时加入该步骤）
  let streamPhase: 'story' | 'commands' = 'story';
  let storyChars = 0;
  let oneShotCommandsStarted = false;
  const activeStageKey = () => uiStore.loadingStages.find((stage) => stage.status === 'active')?.key;

  // AI 进度文案 → 遮罩上的步骤细节
  const describeProgress = (status: string): string => {
    if (status.includes('第1步')) return '撰写开局正文';
    if (status.includes('第2步') && status.includes('重试')) return '上次输出无效，重新生成';
    if (status.includes('思维链')) return '梳理剧情并生成指令';
    if (status.includes('第2步')) return '生成状态、物品、位置等指令';
    if (status.includes('优化') || status.includes('润色')) return '润色正文';
    if (status.includes('请求AI')) return '请求 AI 撰写开局';
    return status.replace(/[….]+$/, '');
  };

  const handleOpeningChunk = (chunk: string) => {
    if (streamPhase === 'story') storyChars += chunk.length;
    uiStore.appendLoadingStream(chunk, streamPhase);
    // 新一轮流式（如整体重试后）从头开始
    if (uiStore.loadingStream.length <= chunk.length) oneShotCommandsStarted = false;
    // 一次性生成：JSON 写到指令部分时更新步骤说明（遮罩预览会同时切到指令列表）
    if (!splitResponseGeneration && !oneShotCommandsStarted && uiStore.loadingStream.includes('"tavern_commands"')) {
      oneShotCommandsStarted = true;
      uiStore.setLoadingStageDetail('正文已写完，正在生成指令');
    }
  };

  const initialMessageResponse = await robustAICall(
async () => {
  console.log('[初始化] ===== 开始生成开场剧情 =====');
  const startTime = Date.now();
  // 独立 API 走 onStreamChunk、酒馆默认 API 走流式事件：两路都接，锁定先到的一路
  const openingRelay = createStreamRelay(handleOpeningChunk);
  try {
    // [新架构] 使用 AIBidirectionalSystem 生成初始消息
    const aiSystem = AIBidirectionalSystem;
    const response = await aiSystem.generateInitialMessage(systemPrompt, userPrompt, {
      useStreaming,
      generateMode,
      splitResponseGeneration,
      isCancelled: isCreationCancelled,
      onStreamChunk: openingRelay.direct,
      // 正文写完先停住等玩家点头：不满意就只重写正文，指令那一步还没开始，不会白烧。
      // 开关在创角第七页「开局设定」里，默认开。
      onReviewOpening: useCharacterCreationStore().reviewOpeningText
        ? async (text: string, round: number) => {
            const verdict = await uiStore.requestOpeningReview(text, round);
            throwIfCreationCancelled();
            return verdict;
          }
        : undefined,
      onProgressUpdate: (status: string) => {
        // 每个进度节点都是一次新请求的开始，重新判定流式来源
        openingRelay.resetSource();
        if (status.includes('第2步')) {
          // 进入第 2 步（或其重试）：切到「推演指令」步骤，预览换成指令视图
          if (streamPhase !== 'commands') {
            if (storyChars > 0) uiStore.setLoadingStageDetail(`正文约 ${storyChars.toLocaleString()} 字`, 'story');
            uiStore.enterLoadingStage('commands');
          }
          streamPhase = 'commands';
          uiStore.setLoadingStreamKind('commands');
        } else if (status.includes('第1步')) {
          // 首次进入或整体重试：回到「书写开篇」
          streamPhase = 'story';
          storyChars = 0;
          oneShotCommandsStarted = false;
          if (activeStageKey() !== 'story') uiStore.enterLoadingStage('story');
        }
        uiStore.setLoadingStageDetail(describeProgress(status));
      }
    });

    const elapsed = Date.now() - startTime;
    console.log(`[初始化] AI生成完成,耗时: ${elapsed}ms, 流式模式: ${useStreaming}, 生成模式: ${generateMode}, 分步生成: ${splitResponseGeneration}`);

    // generateInitialMessage 内部已经解析，这里直接返回
    return response;
  } catch (error) {
    console.error(`[初始化] AI生成失败:`, error);
    throw error;
  } finally {
    openingRelay.dispose();
  }
},
    (response: GM_Response) => {
      // 分级校验：只有「正文不可用」才值得整篇重来；指令缺失、位置字段异常只记一笔，
      // 交给 pickFallbackLocation / repairSaveData 兜底 —— 以前这两类问题会触发重生成，
      // 玩家看到的就是同一段正文被写了一次又一次。详见 openingValidator.ts。
      return validateOpeningResponse(response).ok;
    },
    3,
    '天道正在书写命运之章'
  );

  // =================================================================
  // 步骤 3.4: 处理AI响应
  // =================================================================


  throwIfCreationCancelled();
  const openingCommands = (initialMessageResponse as GM_Response).tavern_commands ?? [];
  const openingTextLength = (initialMessageResponse as GM_Response).text?.length ?? 0;
  if (uiStore.loadingStages.some((stage) => stage.key === 'commands')) {
    uiStore.setLoadingStageDetail(`正文 ${openingTextLength.toLocaleString()} 字`, 'story');
    uiStore.setLoadingStageDetail(`${openingCommands.length} 条指令`, 'commands');
  } else {
    uiStore.setLoadingStageDetail(`正文 ${openingTextLength.toLocaleString()} 字 · 指令 ${openingCommands.length} 条`, 'story');
  }
  uiStore.enterLoadingStage('apply', `执行 ${openingCommands.length} 条剧情指令`);
  // 遮罩预览：列出本次开局要执行的全部指令（替换掉流式时的半截内容），一直保留到进入游戏
  uiStore.setLoadingStreamKind('commands');
  uiStore.appendLoadingStream(JSON.stringify({ tavern_commands: openingCommands }), 'commands');
  const aiSystem = AIBidirectionalSystem;
  const { saveData: saveDataAfterCommands, stateChanges } = await aiSystem.processGmResponse(initialMessageResponse as GM_Response, saveData, true);

  // [关键修复] 用AI生成的具体内容替换"随机"选项
  const creationStore = useCharacterCreationStore();

  // 如果用户选择了随机灵根，用AI生成的具体灵根替换
  if (creationStore.selectedSpiritRoot?.name === '随机灵根' && (saveDataAfterCommands as any).角色?.身份?.灵根) {
    const aiSpiritRoot = (saveDataAfterCommands as any).角色.身份.灵根;
    if (typeof aiSpiritRoot === 'object') {
      creationStore.setAIGeneratedSpiritRoot(aiSpiritRoot as SpiritRoot);
    }
  }

  // 如果用户选择了随机出生，用AI生成的具体出生替换
  if (creationStore.selectedOrigin?.name === '随机出身' && (saveDataAfterCommands as any).角色?.身份?.出生) {
    const aiOrigin = (saveDataAfterCommands as any).角色.身份.出生;
    if (typeof aiOrigin === 'object') {
      creationStore.setAIGeneratedOrigin(aiOrigin as Origin);
    }
  }

  // 应用到Pinia Store
  const gameStateStore = useGameStateStore();
  gameStateStore.loadFromSaveData(saveDataAfterCommands);

  if (nsfwEnabled) {
    const hasBodyCommands = Array.isArray((initialMessageResponse as any).tavern_commands)
      ? ((initialMessageResponse as any).tavern_commands as TavernCommand[]).some((cmd) => {
          if (!cmd || cmd.action !== 'set') return false;
          const key = (cmd as any).key;
          return typeof key === 'string' && (key.startsWith('角色.身体') || key.startsWith('身体.'));
        })
      : false;
    if (hasBodyCommands) toast.success('已生成法身数据（酒馆）');
  }

  const openingStory = String(initialMessageResponse.text || '');
  if (!openingStory.trim()) {
    throw new Error('AI生成的开场剧情为空');
  }


  // 将 stateChanges 添加到最后一条叙事记录中
  if ((saveDataAfterCommands as any).系统?.历史?.叙事 && (saveDataAfterCommands as any).系统.历史.叙事.length > 0) {
    (saveDataAfterCommands as any).系统.历史.叙事[(saveDataAfterCommands as any).系统.历史.叙事.length - 1].stateChanges =
      stateChanges;
  }




  return { finalSaveData: saveDataAfterCommands, aiResponse: initialMessageResponse };
}

/**
 * 从详情对象派生基础字段，确保数据一致性
 * @param baseInfo - 包含详情对象的基础信息
 * @param worldName - 世界名称
 * @returns 派生了基础字段的基础信息
 */
function deriveBaseFieldsFromDetails(baseInfo: CharacterBaseInfo): CharacterBaseInfo {
  const derivedInfo = { ...baseInfo };
  const creationStore = useCharacterCreationStore();

  console.log('[数据校准] 开始从创角仓库同步所有权威数据...');
  console.log('[数据校准] 【重要】所有用户手动选择的数据都将被保护，不被AI或代码修改');

  // 1. 世界 - 已经由 baseInfo 传入，这里不再覆盖
  // derivedInfo.世界 = worldName; // worldName is just a string, baseInfo.世界 is a World object

  // 2. 天资 (Talent Tier) - 用户必选
  const authoritativeTalentTier = creationStore.selectedTalentTier;
  if (authoritativeTalentTier) {
    console.log(`[数据校准] 同步用户选择的天资: ${authoritativeTalentTier.name}`);
    derivedInfo.天资 = authoritativeTalentTier;
  } else {
    console.warn('[数据校准] 警告: 无法找到权威的天资数据。');
  }

  // 3. 出身 (Origin) - 如果AI已生成具体出身，则保留AI生成的
  const authoritativeOrigin = creationStore.selectedOrigin;
  const hasAIGeneratedOrigin = derivedInfo.出生 && typeof derivedInfo.出生 === 'object' && (derivedInfo.出生 as any).名称 !== '随机出身';

  if (authoritativeOrigin && !hasAIGeneratedOrigin) {
    console.log(`[数据校准] 同步用户选择的出身: ${authoritativeOrigin.name}`);
    derivedInfo.出生 = authoritativeOrigin;
  } else if (hasAIGeneratedOrigin) {
    // 如果用户选择随机，并且一个具体的对象已经存在（由AI或后备逻辑生成），则直接信任和保留它。
    console.log('[数据校准] 保留已生成的具体出身:', (derivedInfo.出生 as Origin).name);
  } else if (creationStore.characterPayload.origin_id === null) {
    // 仅当没有生成任何具体出身时，才可能需要标记回随机（作为最后的保险措施）
    console.log('[数据校准] 用户选择随机出身，但无有效生成值，标记为随机');
    derivedInfo.出生 = '随机出身';
  } else {
    console.warn('[数据校准] 警告: 无法找到权威的出身数据。');
  }

  // 4. 灵根 (Spirit Root) - 如果AI已生成具体灵根，则保留AI生成的
  const authoritativeSpiritRoot = creationStore.selectedSpiritRoot;
  const hasAIGeneratedSpiritRoot = derivedInfo.灵根 && typeof derivedInfo.灵根 === 'object' && (derivedInfo.灵根 as any).名称 !== '随机灵根';

  if (authoritativeSpiritRoot && !hasAIGeneratedSpiritRoot) {
    console.log(`[数据校准] 同步用户选择的灵根: ${authoritativeSpiritRoot.name} (${authoritativeSpiritRoot.tier})`);
    derivedInfo.灵根 = authoritativeSpiritRoot;
  } else if (hasAIGeneratedSpiritRoot) {
    // 如果用户选择随机，并且一个具体的对象已经存在（由AI或后备逻辑生成），则直接信任和保留它。
    console.log('[数据校准] 保留已生成的具体灵根:', (derivedInfo.灵根 as SpiritRoot).name);
  } else if (creationStore.characterPayload.spirit_root_id === null) {
    // 仅当没有生成任何具体灵根时，才可能需要标记回随机（作为最后的保险措施）
    console.log('[数据校准] 用户选择随机灵根，但无有效生成值，标记为随机');
    derivedInfo.灵根 = '随机灵根';
  } else {
    console.warn('[数据校准] 警告: 无法找到权威的灵根数据。');
  }

  // 5. 天赋 (Talents) - 用户选择的天赋 + 特质词条，强制使用不允许修改
  const authoritativeTalents = [
    ...creationStore.selectedTalents,
    ...creationStore.selectedTraitTalents,
  ];
  if (authoritativeTalents && authoritativeTalents.length > 0) {
    console.log(`[数据校准] 同步用户选择的天赋，共 ${authoritativeTalents.length} 个`);
    derivedInfo.天赋 = authoritativeTalents;
  } else {
    console.log('[数据校准] 用户未选择任何天赋，天赋字段设置为空数组。');
    derivedInfo.天赋 = [];
  }

  // 6. 先天八司 (Attributes) - 用户分配的属性 + 出身修正，强制使用不允许修改
  // 注意：必须用 innateAttributes 而不是 attributes。后者只是玩家在滑条上分配的值，
  // 出身自带的 attribute_modifiers（如「将门之后」精神+2 体魄+1）尚未叠加进去，
  // 用 attributes 覆盖会把玩家付过费的出身加成直接抹掉。
  const authoritativeAttributes = creationStore.innateAttributes;
  if (authoritativeAttributes) {
    console.log('[数据校准] 同步先天八司（分配+出身修正）:', authoritativeAttributes);
    derivedInfo.先天八司 = {
      气血: authoritativeAttributes.vitality, 体魄: authoritativeAttributes.physique, 灵性: authoritativeAttributes.spirituality, 精神: authoritativeAttributes.temperament, 身法: authoritativeAttributes.agility, 悟性: authoritativeAttributes.comprehension, 气运: authoritativeAttributes.fortune, 魅力: authoritativeAttributes.charm,
    };
  }

  console.log('[数据校准] 权威数据同步完成。');
  return derivedInfo;
}


/**
 * 血量 / 法力 / 神识的合并：**上限只认本机公式，AI 只决定当前值**。
 *
 * 这三个数的上限是「五维刻度 × 10」，而刻度已经按境界走完整条成长链
 * （凡人 10 → 练气初期 ×2 → 中期 +2 …，见 constants/realmProgression 与 calculateInitialAttributes），
 * 是一份算得出来的确定值。以前的写法是 `aiModifiedAttributes.血量 ?? 本地`，
 * 只要 AI 顺手写了一个数字就整块盖掉公式值：属性页上五维显示 24（=11×2+2），
 * 血量上限却是 220（=11×20）—— 同一张表两套口径，玩家一眼就看出来不对。
 *
 * AI 仍然有权决定「当前值」（开局就带伤、法力耗空都是合理开局），
 * 但压不过上限；漏写时退回本地值，不会把角色写成 0 血。
 */
function mergeDerivedCap(fromAi: any, local: any): { 当前: number; 上限: number } {
  const capNum = Number(local?.上限);
  const 上限 = Number.isFinite(capNum) && capNum > 0 ? Math.round(capNum) : 0;

  const localCur = Number(local?.当前);
  const fallbackCur = Number.isFinite(localCur) ? localCur : 上限;

  // AI 可能给对象 {当前, 上限}，也可能直接给一个数（那一律当「当前」理解，上限仍以公式为准）
  const aiCurRaw = fromAi && typeof fromAi === 'object' ? Number((fromAi as any).当前) : Number(fromAi);
  const rawCur = Number.isFinite(aiCurRaw) ? aiCurRaw : fallbackCur;

  // 上限为 0 时（凡人的法力）当前也必须是 0，不能让 AI 塞一个数进来
  return { 当前: Math.max(0, Math.min(Math.round(rawCur), 上限)), 上限 };
}

/**
 * 开局回写时的寿元合并：底子用本地的，上限认 AI 的但不能超天花板。
 *
 * 寿元上限是「凡人基准（主角固定 150，NPC 才随机 80~150）+ 境界累计加成」。
 * 直接整块取 AI 的值会丢掉基准，之后突破无从在本人底子上加，也拦不住「金丹 3000 年」。
 * 所以基准只取本地，上限夹到 150 + 累计加成。
 * 本地没有基准时也按满值 150 补，别让 AI 那一次回写又把主角拉回随机底子。
 */
function mergeInitialLifespan(local: any, fromAi: any, realm: unknown): { 当前: number; 上限: number; 凡人基准: number } {
  const rawBase = Number(local?.凡人基准);
  const 凡人基准 = Number.isFinite(rawBase) && rawBase > 0 ? Math.round(rawBase) : MORTAL_LIFESPAN_MAX;
  const bonus = lifespanBonusOf(realm);
  const ceiling = MORTAL_LIFESPAN + bonus;
  const natural = 凡人基准 + bonus;

  const aiCap = Number(fromAi?.上限);
  const localCap = Number(local?.上限);
  const rawCap = aiCap > 0 ? aiCap : localCap > 0 ? localCap : natural;
  const 上限 = Math.max(1, Math.min(Math.round(rawCap), ceiling));

  const aiCur = Number(fromAi?.当前);
  const localCur = Number(local?.当前);
  const rawCur = aiCur > 0 ? aiCur : Number.isFinite(localCur) ? localCur : 18;
  return { 当前: Math.max(0, Math.min(Math.round(rawCur), 上限)), 上限, 凡人基准 };
}

/**
 * 合并、验证并同步最终数据
 * @param saveData - 经过AI处理的存档
 * @param baseInfo - 原始角色
 * @param world - 原始世界
 * @param age - 原始年龄
 * @returns 最终完成的存档数据
 */
async function finalizeAndSyncData(saveData: SaveData, baseInfo: CharacterBaseInfo, world: World, age: number): Promise<SaveData> {
  console.log('[初始化流程] 4. 合并、验证并同步最终数据');
  const uiStore = useUIStore();
  uiStore.enterLoadingStage('save', '合并数据并校验存档');

  // 1. 合并AI生成的数据和用户选择的原始数据，并保护核心字段
  const mergedBaseInfo: CharacterBaseInfo = {
    ...((saveData as any).角色?.身份 ?? {}), // AI可能添加了新字段
    ...baseInfo,              // 用户的原始选择（包含*详情）优先级更高
    // 强制保护核心不可变字段
    名字: baseInfo.名字,
    性别: baseInfo.性别,
    种族: baseInfo.种族,
    先天八司: baseInfo.先天八司,
    天赋: baseInfo.天赋, // 强制使用玩家选择的完整天赋列表
  };


  // 灵根权威覆盖
  const userChoseRandomSpiritRoot = (typeof baseInfo.灵根 === 'object' && (baseInfo.灵根 as SpiritRoot)?.name?.includes('随机')) ||
                                (typeof baseInfo.灵根 === 'string' && baseInfo.灵根.includes('随机'));

  if (userChoseRandomSpiritRoot) {
    console.log('[数据最终化] 用户选择随机灵根，使用AI生成的数据');
    const aiGeneratedSpiritRoot = (saveData as any).角色?.身份?.灵根;
    mergedBaseInfo.灵根 = aiGeneratedSpiritRoot || '随机灵根'; // Fallback to string

    // 验证AI是否正确替换了随机灵根
    if (typeof mergedBaseInfo.灵根 === 'string' && mergedBaseInfo.灵根.includes('随机')) {
      console.warn('[数据最终化] 警告：AI未能正确替换随机灵根，使用本地生成随机五行点数');

      // 后备逻辑：按天资生成随机五行点数（新模型）
      const 天资 = baseInfo.天资;
      let total: number;
      // 五行合计上限 100，天资只决定「接近上限多少」，不再突破上限
      switch (天资?.name) {
        case '妖孽': total = 95 + Math.floor(Math.random() * 6); break;  // 95-100
        case '天骄': total = 80 + Math.floor(Math.random() * 16); break; // 80-95
        case '俊杰': total = 60 + Math.floor(Math.random() * 21); break; // 60-80
        case '废柴': total = 10 + Math.floor(Math.random() * 21); break; // 10-30
        default: total = 30 + Math.floor(Math.random() * 31); break;     // 30-60 凡人
      }
      const bins = [0, 0, 0, 0, 0];
      // 主元素须 ≥10 才算踏上仙路：总点数 <10 者给「无灵根」（凡人），否则主元素取 10~min(100,total)
      const main = total < 10 ? total : 10 + Math.floor(Math.random() * Math.max(1, Math.min(100, total) - 9));
      bins[Math.floor(Math.random() * 5)] = main;
      let rem = total - main;
      let guard = 0;
      while (rem > 0 && guard++ < 2000) {
        const j = Math.floor(Math.random() * 5);
        if (bins[j] < 100) { bins[j]++; rem--; }
      }
      const 随机点数 = {} as ElementPoints;
      ELEMENT_ORDER.forEach((e, i) => (随机点数[e] = bins[i]));
      const 随机灵根 = pointsToSpiritRoot(随机点数, { id: -1 }); // 内部会按 100 点总额度夹取
      mergedBaseInfo.灵根 = 随机灵根;
      console.log(`[数据最终化] 已从本地生成随机灵根: ${随机灵根.name} (五行点数 ${JSON.stringify(随机点数)})`);
    }
  } else {
    console.log(`[数据最终化] 用户选择特定灵根，强制使用用户选择: ${(baseInfo.灵根 as SpiritRoot)?.name}`);
    mergedBaseInfo.灵根 = baseInfo.灵根;
  }

  // 出生权威覆盖
  const userChoseRandomOrigin = (typeof baseInfo.出生 === 'object' && (baseInfo.出生 as Origin)?.name?.includes('随机')) ||
                              (typeof baseInfo.出生 === 'string' && baseInfo.出生.includes('随机'));

  if (userChoseRandomOrigin) {
    console.log('[数据最终化] 用户选择随机出身，使用AI生成的数据');
    const aiGeneratedOrigin = (saveData as any).角色?.身份?.出生;
    mergedBaseInfo.出生 = aiGeneratedOrigin || '随机出身'; // Fallback to string

    // 验证AI是否正确替换了随机出身
    if (typeof mergedBaseInfo.出生 === 'string' && mergedBaseInfo.出生.includes('随机')) {
      console.warn('[数据最终化] 警告：AI未能正确替换随机出身，使用本地数据库生成');

      // 后备逻辑：使用本地数据库随机生成
      // 从本地数据库中随机选择一个出身
      const 随机出身 = LOCAL_ORIGINS[Math.floor(Math.random() * LOCAL_ORIGINS.length)];
      mergedBaseInfo.出生 = 随机出身;
      console.log(`[数据最终化] 已从本地数据库生成随机出身: ${随机出身.name}`);
    }
  } else {
    console.log(`[数据最终化] 用户选择特定出身，强制使用用户选择: ${(baseInfo.出生 as Origin)?.name}`);
    mergedBaseInfo.出生 = baseInfo.出生;
  }

  // 2. 从详情对象派生基础字段，确保数据一致性
  const finalBaseInfo = deriveBaseFieldsFromDetails(mergedBaseInfo);
  if (!(saveData as any).角色) (saveData as any).角色 = {};
  (saveData as any).角色.身份 = finalBaseInfo;

  // 3. 核心状态权威性校准
  // AI返回的数据可能会覆盖或损坏预先计算好的核心状态。
  // 此处，我们基于原始的角色选择（baseInfo）重新计算整个玩家状态，
  // 以确保其权威性和完整性，然后只保留AI对剧情至关重要的"位置"信息。
  console.log('[数据最终化] 重新计算并校准核心玩家状态...');
  const authoritativeStatus = calculateInitialAttributes(baseInfo, age);
  const aiModifiedAttributes = (saveData as any).角色?.属性 ?? (saveData as any).属性 ?? {};
  // V3格式：位置在 角色.位置 下
  const aiLocationCandidate = (saveData as any).角色?.位置 ?? (saveData as any).位置;

  // 关键修复：合并状态，而不是完全覆盖。
  // 以权威计算值为基础，然后应用AI的所有修改（包括境界、位置、属性上限等）。
  // 境界字段特殊处理：优先使用AI设置的境界，只在缺失字段时才用初始值补充
  const mergedRealm = aiModifiedAttributes.境界 && typeof aiModifiedAttributes.境界 === 'object'
    ? {
        名称: aiModifiedAttributes.境界.名称 || authoritativeStatus.境界.名称,
        阶段: aiModifiedAttributes.境界.阶段 !== undefined ? aiModifiedAttributes.境界.阶段 : authoritativeStatus.境界.阶段,
        当前进度: aiModifiedAttributes.境界.当前进度 !== undefined ? aiModifiedAttributes.境界.当前进度 : authoritativeStatus.境界.当前进度,
        下一级所需: aiModifiedAttributes.境界.下一级所需 !== undefined ? aiModifiedAttributes.境界.下一级所需 : authoritativeStatus.境界.下一级所需,
        突破描述: aiModifiedAttributes.境界.突破描述 || authoritativeStatus.境界.突破描述
      }
    : authoritativeStatus.境界;

  // 新架构：不再写入 saveData.状态，改为短路径拆分：属性 + 位置
  (saveData as any).属性 = {
    境界: mergedRealm,
    声望: typeof aiModifiedAttributes.声望 === 'number' ? aiModifiedAttributes.声望 : authoritativeStatus.声望,
    // 三道上限一律以本机公式为准（气血×10 / 灵性×10 / 精神×10，已按境界走完成长链）。
    // 以前 `aiModifiedAttributes.血量 ?? 本地` 会让 AI 随手写的数字盖掉公式值：
    // 属性页上五维是 24（=11×2+2），血量上限却是 220（=11×20）—— 两张表自相矛盾。
    // AI 仍然可以决定「当前值」（比如开局就带伤），但压不过上限。
    血量: mergeDerivedCap(aiModifiedAttributes.血量, authoritativeStatus.血量),
    法力: mergeDerivedCap(aiModifiedAttributes.法力, authoritativeStatus.法力),
    神识: mergeDerivedCap(aiModifiedAttributes.神识, authoritativeStatus.神识),
    // 寿元单独合并：AI 只决定报到多少，基准和天花板留在本机
    寿命: mergeInitialLifespan(authoritativeStatus.寿命, aiModifiedAttributes.寿命, mergedRealm),
  };

  console.log('[数据最终化] 境界合并结果:', mergedRealm);

  const aiLocation = aiLocationCandidate; // 从V3路径 角色.位置 提取

  const isValidLocation = (loc: any): loc is { 描述: string; x?: number; y?: number } => {
    if (!loc || typeof loc !== 'object') return false;
    if (typeof loc.描述 !== 'string' || !loc.描述.trim()) return false;
    if (loc.描述.includes('位置生成失败')) return false;
    return true;
  };

  const ensureDotSeparatedDescription = (desc: string): string => {
    if (desc.includes('·')) return desc;
    const continents = (saveData as any).世界?.信息?.大陆信息;
    const firstContinentName =
      (Array.isArray(continents) && continents[0] && (continents[0].名称 || continents[0].name)) || '朝天大陆';
    return `${firstContinentName}·${desc}`;
  };

  const pickFallbackLocation = (): { 描述: string; x: number; y: number } => {
    const locList = (saveData as any).世界?.信息?.地点信息;
    if (Array.isArray(locList) && locList.length > 0) {
      const picked = locList[Math.floor(Math.random() * locList.length)];
      const rawName = picked?.名称 || picked?.name || picked?.描述 || picked?.description;
      const desc = ensureDotSeparatedDescription(String(rawName || '无名之地'));

      const coords = picked?.coordinates;
      const xCandidate =
        (coords && typeof coords === 'object' && (coords.x ?? coords.lng ?? coords.lon ?? coords.longitude)) ?? undefined;
      const yCandidate =
        (coords && typeof coords === 'object' && (coords.y ?? coords.lat ?? coords.latitude)) ?? undefined;

      const x = typeof xCandidate === 'number' && Number.isFinite(xCandidate) ? xCandidate : Math.floor(Math.random() * 10001);
      const y = typeof yCandidate === 'number' && Number.isFinite(yCandidate) ? yCandidate : Math.floor(Math.random() * 10001);
      return { 描述: desc, x, y };
    }

    return { 描述: '朝天大陆·无名之地', x: 5000, y: 5000 };
  };

  // 位置信息优先使用 AI 生成；若缺失/无效则兜底一个可用位置（避免创角直接失败）
  if (!(saveData as any).角色) (saveData as any).角色 = {};
  if (isValidLocation(aiLocation)) {
    const desc = ensureDotSeparatedDescription(aiLocation.描述);
    const x = typeof aiLocation.x === 'number' && Number.isFinite(aiLocation.x) ? aiLocation.x : Math.floor(Math.random() * 10001);
    const y = typeof aiLocation.y === 'number' && Number.isFinite(aiLocation.y) ? aiLocation.y : Math.floor(Math.random() * 10001);
    (saveData as any).角色.位置 = { ...(aiLocation as any), 描述: desc, x, y };
    console.log(`[数据最终化] 已保留/修复AI生成的位置信息: "${desc}" (${x}, ${y})`);
  } else {
    console.warn('[数据最终化] AI未提供有效位置信息，将使用兜底位置继续创角');
    console.error('[数据最终化-诊断] aiLocation:', aiLocation);
    const fallback = pickFallbackLocation();
    (saveData as any).角色.位置 = fallback as any;
    console.log(`[数据最终化] 已使用兜底位置信息: "${fallback.描述}" (${fallback.x}, ${fallback.y})`);
  }
  console.log('[数据最终化] 核心玩家状态校准完成。');

  // 兼容清理：不允许旧字段遗留
  delete (saveData as any).状态;

  // 重新计算出生日期（基于AI生成的时间），但**保留生辰的月日**。
  //
  // 年龄是创角时定的权威值（神识与精神的年龄线都按它算过），所以年份必须由
  // 「开局时间 - 年龄」反推；月日若照抄开局时间，就会人人都在正月初一过生日，
  // 玩家看到的「生辰」也就没有意义了。生日还没到的年份要再退一年，
  // 否则读出来的实岁会凭空大一岁（见 birthdateFromAgeWithBirthday）。
  const gameTime = (saveData as any).元数据?.时间 ?? saveData.时间;

  // 玩家在创角最后一步指定的开局年月日说了算：AI 常会自己编一个年份，
  // 不拨回来的话玩家填的日期等于白填，出生年也会跟着错。小时 / 分钟仍认 AI 的。
  if (gameTime && (baseInfo as any)?.开局时间) {
    const 玩家开局 = resolveOpeningTime(baseInfo, age);
    if (gameTime.年 !== 玩家开局.年 || gameTime.月 !== 玩家开局.月 || gameTime.日 !== 玩家开局.日) {
      console.log(
        `[数据最终化] 开局时间按玩家设定校正: ${gameTime.年}年${gameTime.月}月${gameTime.日}日 → ${玩家开局.年}年${玩家开局.月}月${玩家开局.日}日`,
      );
      gameTime.年 = 玩家开局.年;
      gameTime.月 = 玩家开局.月;
      gameTime.日 = 玩家开局.日;
    }
  }

  if (gameTime) {
    // 生辰优先级：AI/存档里已定的 → 本流程摇好的（在平铺的 角色.出生日期 上）→ 创角占位值；
    // 三者都不是真生辰就现场摇一个。
    // 不能写成 `?? baseInfo.出生日期`：那份是初始化时的 { 年: 0, 月: 1, 日: 1 } 占位值，
    // 照抄它等于把「人人正月初一」原样写回存档。
    const 生日 = resolveBirthday([
      (saveData as any).角色?.身份?.出生日期,
      (saveData as any).角色?.出生日期,
      (baseInfo as any).出生日期,
    ]);
    const 正确的出生日期 = birthdateFromAgeWithBirthday(age, gameTime, 生日);
    if (!(saveData as any).角色) (saveData as any).角色 = {};
    (saveData as any).角色.身份 = (saveData as any).角色.身份 || {};
    (saveData as any).角色.身份.出生日期 = 正确的出生日期;
    console.log(`[数据最终化] 生辰: ${生日.月}月${生日.日}日，出生 ${正确的出生日期.年} 年（时间${gameTime.年}年 - ${age}岁）`);

    // 验证所有NPC的出生日期是否合理（调试日志）
    // V3格式：关系在 社交.关系 下
    const relationships = (saveData as any).社交?.关系 ?? saveData.关系;
    if (relationships && Object.keys(relationships).length > 0) {
      console.log('[数据最终化] 验证NPC出生日期:');
      Object.entries(relationships).forEach(([npcName, npcData]) => {
        const npc = npcData as { 出生日期?: { 年: number }; 年龄?: number };
        if (npc.出生日期 && npc.年龄) {
          const 计算年龄 = gameTime.年 - npc.出生日期.年;
          console.log(`  - ${npcName}: 出生${npc.出生日期.年}年, 声称年龄${npc.年龄}岁, 实际年龄${计算年龄}岁 ${计算年龄 === npc.年龄 ? '' : '不匹配'}`);
        }
      });
    }
  }

  // 3. 最终位置信息确认日志
  // 位置已经在验证器中严格检查，这里只是最后确认
  // V3格式：位置在 角色.位置 下
  const finalLocation = (saveData as any).角色?.位置?.描述;
  console.log(`[数据校准] 位置信息最终确认: "${finalLocation}"`);

  // 双重保险：如果位置格式仍然有问题（理论上不会发生）
  if (!finalLocation || !finalLocation.includes('·')) {
    console.warn('[数据校准] 位置格式异常，将使用兜底位置继续创角（避免失败）');
    console.warn('[数据校准-诊断] saveData.角色.位置:', (saveData as any).角色?.位置);
    const fallback = pickFallbackLocation();
    (saveData as any).角色 = (saveData as any).角色 || {};
    (saveData as any).角色.位置 = fallback as any;
    console.log(`[数据校准] 已修复为兜底位置: "${fallback.描述}" (${fallback.x}, ${fallback.y})`);
  }

  // 4. 迁移到 V3 并最终数据校验（落盘只允许 V3）
  const { migrated, report } = migrateSaveDataToLatest(saveData);
  if (report.legacyKeysFound.length > 0) {
    console.log('[数据最终化] 迁移报告 legacyKeysFound:', report.legacyKeysFound);
  }

  // 兜底修复：AI/迁移可能遗漏字段，使用统一修复器补齐结构，避免创角因缺字段失败
  const repairedMigrated = repairSaveData(migrated as any) as any;
  // 确保核心身份字段与用户选择一致（repairSaveData 只在输入整体不可用时才回退到最小模板）
  repairedMigrated.角色 = repairedMigrated.角色 || {};
  repairedMigrated.角色.身份 = repairedMigrated.角色.身份 || {};
  if (baseInfo?.名字) repairedMigrated.角色.身份.名字 = baseInfo.名字;
  if (baseInfo?.性别) repairedMigrated.角色.身份.性别 = baseInfo.性别;
  if (baseInfo?.种族) repairedMigrated.角色.身份.种族 = baseInfo.种族;

  const finalValidation = validateGameData(repairedMigrated as any, { 角色: baseInfo, 模式: '单机' }, 'creation');
  if (!finalValidation.isValid) {
    console.warn(`[数据最终化] 角色数据最终验证未完全通过，将继续并依赖运行期修复兜底: ${finalValidation.errors.join(', ')}`);
  }

  // 5. 数据一致性强力校验：根除“幽灵功法”
  // 检查是否存在一个“正在修炼”的功法引用，但背包里却没有对应的实体物品。
  // 这种情况通常是AI指令错误导致的，必须在此处修正。
  const cultivating = repairedMigrated?.角色?.修炼?.修炼功法;
  const items = (repairedMigrated?.角色?.背包?.物品 ?? {}) as Record<string, any>;
  if (cultivating?.物品ID && typeof cultivating.名称 === 'string') {
    const corresponding = items[cultivating.物品ID];
    const ok =
      corresponding &&
      corresponding.类型 === '功法' &&
      (corresponding.名称 === cultivating.名称 || corresponding.名称) &&
      (corresponding.修炼中 === true || corresponding.已装备 === true);

    if (!ok) {
      console.warn(`[数据校准] 检测到无效的“幽灵功法”：角色.修炼.修炼功法 非空，但角色.背包.物品中无对应实体。正在清除无效修炼状态...`);
      if (repairedMigrated.角色?.修炼) repairedMigrated.角色.修炼.修炼功法 = null;
    } else {
      console.log(`[数据校准] 功法一致性校验通过: "${cultivating.名称}"`);
    }
  }

  // 6. 创角扩展：把开局伙伴写入关系网络（开局物品已移除，家底由 AI 按出身给出）
  //    放在最终校验与修复之后，保证不会被 AI 指令或数据修复覆盖。
  try {
    applyCreationExtrasToSave(repairedMigrated, baseInfo);
  } catch (extrasError) {
    // 扩展内容是附加项，写入失败不应阻断开局
    console.warn('[创角扩展] 写入开局伙伴失败，已跳过:', extrasError);
  }

  // 7. [新架构] 跳过酒馆同步
  // 新架构不再使用酒馆变量存储游戏状态
  // 数据已经在 Pinia Store 中，会自动保存到 IndexedDB
  console.log('[初始化流程] 角色创建完成（新架构跳过酒馆同步）');
  uiStore.setLoadingStageDetail('存档校验通过');

  console.log('[初始化流程] finalizeAndSyncData即将返回 V3 saveData');
  return repairedMigrated as any;
}

// #endregion

/**
 * 完整的角色初始化流程 (AI驱动) - 重构版
 */
export async function initializeCharacter(
  charId: string,
  baseInfo: CharacterBaseInfo,
  world: World,
  age: number,
  useStreaming: boolean = true,
  generateMode: 'generate' | 'generateRaw' = 'generate',
  splitResponseGeneration: boolean = false
): Promise<SaveData> {
  console.log('[初始化流程] ===== initializeCharacter 入口 =====');
  console.log('[初始化流程] 分步生成模式:', splitResponseGeneration);

  // 兼容：创角 store 中的种族字段未同步到 baseInfo 时补上
  const creationStore = useCharacterCreationStore();
  if (!baseInfo.种族 && creationStore.characterPayload.race) {
    console.log(`[初始化流程] 补丁：从 store 同步种族信息: ${creationStore.characterPayload.race}`);
    (baseInfo as any).种族 = creationStore.characterPayload.race;
  }

  console.log('[初始化流程] 接收到的 baseInfo.先天八司:', baseInfo.先天八司);
  try {
    throwIfCreationCancelled();
    // 步骤 1: 准备初始数据
    const { saveData: initialSaveData, processedBaseInfo } = prepareInitialData(baseInfo, age);

    // 步骤 2: 生成世界
    const worldInfo = await generateWorld(processedBaseInfo, world);
    if (!(initialSaveData as any).世界) (initialSaveData as any).世界 = { 信息: {}, 状态: {} };
    (initialSaveData as any).世界.信息 = worldInfo;

    // 合欢宗补齐「圣女」职位（只补字段，不预置人物；人物由 AI 登场时生成），见 hehuanEasterEgg.ts
    applyHehuanSectEasterEgg(worldInfo);

    // 步骤 2.2: 宗门弟子身份 → 落库到 社交.宗门
    // 以前身份只写 角色.身份.开局身份，势力页只读 社交.宗门，导致开局是弟子却看不到势力栏。
    // 宗门名优先用玩家在开局信息里填的；没填就从世界已有势力随机挑，再没有就按世界观派生一个。
    try {
      const identity = (processedBaseInfo as any)?.开局身份 || null;
      const plan = planIdentitySect(
        identity,
        worldInfo,
        resolveWorldGenre((processedBaseInfo as any)?.世界 || world),
        `${String((processedBaseInfo as any)?.名字 || '')}|${String(identity?.名称 || '')}`,
      );
      if (plan.shouldJoin) {
        const applied = applyIdentitySectToSave(initialSaveData, plan, new Date().toISOString());
        console.log(
          `[开局宗门] ${applied ? '已落库' : '跳过（已有宗门）'}：${plan.sectName}（${plan.position}）` +
          ` 来源=${plan.source}${plan.newFaction ? '，已登记进世界势力' : ''}`,
        );
      }
    } catch (err) {
      console.warn('[开局宗门] 身份转宗门失败（不影响开局）：', err);
    }

    // 步骤 2.5: [新架构] 跳过世界保存到酒馆
    // 世界已经在 saveData 中，AI会在prompt中接收到完整状态
    console.log('[初始化流程] 2.5 世界已包含在saveData中（新架构跳过酒馆同步）');
    console.log('[初始化流程] 世界包含', worldInfo.大陆信息?.length || 0, '个大陆');
    console.log('[初始化流程] 大陆列表:', worldInfo.大陆信息?.map((c: Continent) => c.名称 || c.name).join('、'));

    // 步骤 3: 生成开场剧情 (已包含独立的地点生成步骤)
    console.log('[初始化流程] 准备调用generateOpeningScene...');
    console.log('[初始化流程] 使用流式模式:', useStreaming);
    console.log('[初始化流程] 使用生成模式:', generateMode);
    console.log('[初始化流程] 使用分步生成:', splitResponseGeneration);
    const { finalSaveData } = await generateOpeningScene(initialSaveData, processedBaseInfo, world, age, useStreaming, generateMode, splitResponseGeneration);
    console.log('[初始化流程] generateOpeningScene已返回');

    // 步骤 3.5: 核心属性校准
    // AI在生成开场时可能会意外覆盖或删除我们预先计算好的核心属性。
    // 此处强制将我们计算的初始值重新应用到最终存档数据中，以确保数据一致性。
    // 这会保留AI对"位置"等字段的修改，同时保护"血量"、"寿命"等核心数据。
    console.log('[初始化流程] 核心属性校准：合并AI修改与初始属性...');
    const authoritativeStatus = calculateInitialAttributes(baseInfo, age);
    const aiModifiedStatus = finalSaveData.状态 || {};

    // 合并状态：以权威计算值为基础，然后应用AI的所有修改。
    // 这会保留AI对"境界"、"位置"等剧情相关字段的修改，
    // 同时确保"血量"、"寿命"等核心计算字段有一个有效的初始值。
    // 境界字段特殊处理：优先使用AI设置的境界，只在缺失字段时才用初始值补充
    const mergedRealmStep3 = aiModifiedStatus.境界 && typeof aiModifiedStatus.境界 === 'object'
      ? {
          名称: aiModifiedStatus.境界.名称 || authoritativeStatus.境界.名称,
          阶段: aiModifiedStatus.境界.阶段 !== undefined ? aiModifiedStatus.境界.阶段 : authoritativeStatus.境界.阶段,
          当前进度: aiModifiedStatus.境界.当前进度 !== undefined ? aiModifiedStatus.境界.当前进度 : authoritativeStatus.境界.当前进度,
          下一级所需: aiModifiedStatus.境界.下一级所需 !== undefined ? aiModifiedStatus.境界.下一级所需 : authoritativeStatus.境界.下一级所需,
          突破描述: aiModifiedStatus.境界.突破描述 || authoritativeStatus.境界.突破描述
        }
      : authoritativeStatus.境界;

    finalSaveData.状态 = {
      ...authoritativeStatus,
      ...aiModifiedStatus,
      境界: mergedRealmStep3, // 强制使用合并后的完整境界对象（优先AI的值）
    };
    console.log('[初始化流程] 核心属性校准完成，境界:', mergedRealmStep3);

    // 步骤 4: 最终化并同步数据（此后开始写入，不再响应取消）
    throwIfCreationCancelled();
    console.log('[初始化流程] 准备最终化并同步数据...');
    const completedSaveData = await finalizeAndSyncData(finalSaveData, baseInfo, world, age);
    console.log('[初始化流程] 最终化完成');

    // 步骤 4.5: 宗门兜底复查 —— AI 生成的开场指令若把 社交.宗门 清掉，这里补回来。
    // applyIdentitySectToSave 内部对「已有宗门」是 no-op，所以已有归属时不会重复写。
    try {
      const identity = (baseInfo as any)?.开局身份 || (processedBaseInfo as any)?.开局身份 || null;
      const plan = planIdentitySect(
        identity,
        (completedSaveData as any)?.世界?.信息 || worldInfo,
        resolveWorldGenre((completedSaveData as any)?.世界 || (baseInfo as any)?.世界 || world),
        `${String((completedSaveData as any)?.角色?.名字 || baseInfo?.名字 || '')}|${String(identity?.名称 || '')}`,
      );
      if (plan.shouldJoin) {
        const applied = applyIdentitySectToSave(completedSaveData, plan, new Date().toISOString());
        if (applied) console.log(`[开局宗门] 最终化后补回：${plan.sectName}（${plan.position}）`);
      }
    } catch (err) {
      console.warn('[开局宗门] 最终化复查失败（不影响开局）：', err);
    }

    console.log('[初始化流程] 角色创建成功！准备返回completedSaveData');
    console.log('[初始化流程] completedSaveData类型:', typeof completedSaveData);
    console.log('[初始化流程] completedSaveData有效:', !!completedSaveData);
    return completedSaveData;

  } catch (error) {
    console.error('[初始化流程] 角色初始化失败：', error);
    console.error('[初始化流程] 错误堆栈:', error instanceof Error ? error.stack : 'N/A');
    // 错误由上层统一处理
    throw error;
  } finally {
    console.log('[初始化流程] initializeCharacter函数执行完毕');
  }
}

/**
 * 为现有角色创建新存档槽位
 */
export async function createNewSaveSlot(
  charId: string,
  slotName: string,
  baseInfo: CharacterBaseInfo,
  world: World,
  age: number,
  useStreaming: boolean = true
): Promise<SaveData> {
  // 调用初始化流程
  const saveData = await initializeCharacter(charId, baseInfo, world, age, useStreaming);

  // 添加一些新存档槽位特定的逻辑
  toast.success(`新存档《${slotName}》已创建`);

  return saveData;
}
