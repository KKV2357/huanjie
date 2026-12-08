/**
 * 幻界 (HuanJie) - 游戏状态管理
 * @author 千夜 | GitHub: qianye60 | Bilibili: 477576651
 * @license CC BY-NC-SA 4.0 - 商业使用需授权
 */
import { defineStore } from 'pinia';
import { set, get, cloneDeep } from 'lodash';
import type {
  CharacterBaseInfo,
  PlayerAttributes,
  PlayerLocation,
  Inventory,
  NpcProfile,
  WorldInfo,
  WorldFaction,
  Memory,
  GameTime,
  SaveData,
  Equipment,
  GameMessage,
  EventSystem,
  SectMemberInfo,
  SectSystemV2,
  StatusEffect,
} from '@/schema/game';
import { migrateEightSiFields } from '@/engine/rules/character/eightSiMigration';

import { isTavernEnv } from '@/engine/ai/tavern';
import { normalizeEquipmentSlots } from '@/shared/constants/equipmentSlots';
import { ensureSystemConfigHasNsfw } from '@/engine/prompt/nsfw';
import { isSaveDataV3, migrateSaveDataToLatest } from '@/platform/storage/saveMigration';
import { normalizeInventoryCurrencies } from '@/engine/rules/item/currencySystem';
import { normalizeVitalFields, normalizeNpcVitalFields, normalizeFateAndSpirit } from '@/engine/settle/vitalFields';
import { cloneMessageCheap } from '@/shared/utils/messageClone';
import * as worldRuntime from '@/engine/memory/runtime';
import { detectPlayerSectLeadership } from '@/engine/rules/sect/sectLeadershipUtils';
import { adoptSnapshotScope } from '@/platform/storage/gameDatabase';
import { demoteGeographicFactions } from '@/engine/rules/sect/factionIdentity';
import { hydrateRegionBounds } from '@/engine/rules/world/regionBoundsRepair';
import { spiritRootToPoints, clampPoints, practiceElements, spiritRootGrade } from '@/shared/data/spiritRoots';
import { limitMemoryEntry } from '@/engine/parse/chineseText';
import { readConsolidationPlan, readMemorySettings, SHORT_TERM_MAX_CHARS } from '@/engine/memory/memorySettings';

function buildTechniqueProgress(inventory: Inventory | null) {
  const progress: Record<string, { 熟练度: number; 已解锁技能: string[] }> = {};
  const items = inventory?.物品 || {};

  Object.values(items).forEach((item: any) => {
    if (item?.类型 !== '功法') return;
    const itemId = item.物品ID;
    if (!itemId) return;
    progress[itemId] = {
      熟练度: Number(item.修炼进度 ?? item.熟练度 ?? 0),
      已解锁技能: Array.isArray(item.已解锁技能) ? item.已解锁技能 : []
    };
  });

  return progress;
}

function normalizeRelationshipMatrixV3(raw: unknown, npcNames: string[]): any | null {
  const names = (Array.isArray(npcNames) ? npcNames : [])
    .map((n) => (typeof n === 'string' ? n.trim() : ''))
    .filter(Boolean);

  const ensureBase = (): any => ({
    version: 1,
    nodes: Array.from(new Set(names)).slice(0, 300),
    edges: [],
  });

  if (raw == null) {
    // 没有任何 NPC 时不强制生成该字段（保持可选）
    return names.length > 0 ? ensureBase() : null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return ensureBase();

  const matrix: any = raw as any;

  const nodes = Array.isArray(matrix.nodes)
    ? matrix.nodes
        .map((n: any) => (typeof n === 'string' ? n.trim() : ''))
        .filter(Boolean)
    : [];
  const mergedNodes = Array.from(new Set([...nodes, ...names])).slice(0, 300);

  const edgesRaw = Array.isArray(matrix.edges) ? matrix.edges : [];
  const seen = new Set<string>();
  const edges: any[] = [];
  for (const e of edgesRaw) {
    if (!e || typeof e !== 'object') continue;
    const from = typeof (e as any).from === 'string' ? (e as any).from.trim() : '';
    const to = typeof (e as any).to === 'string' ? (e as any).to.trim() : '';
    if (!from || !to || from === to) continue;

    // 以无向边去重（UI 也是按无向合并）
    const a = from < to ? from : to;
    const b = from < to ? to : from;
    const key = `${a}::${b}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const relation = typeof (e as any).relation === 'string' ? (e as any).relation : undefined;
    const score = typeof (e as any).score === 'number' && Number.isFinite((e as any).score) ? (e as any).score : undefined;
    const tags = Array.isArray((e as any).tags)
      ? (e as any).tags.filter((t: any) => typeof t === 'string' && t.trim()).slice(0, 12)
      : undefined;
    const updatedAt = typeof (e as any).updatedAt === 'string' ? (e as any).updatedAt : undefined;

    edges.push({ from, to, relation, score, tags, updatedAt });
    if (edges.length >= 2000) break;
  }

  return {
    version: typeof matrix.version === 'number' && Number.isFinite(matrix.version) ? matrix.version : 1,
    nodes: mergedNodes.length ? mergedNodes : Array.from(new Set(names)).slice(0, 300),
    edges,
  };
}

/**
 * 存档里的一条叙事消息：正文字符串共享引用，其余可变字段逐个深拷贝。
 *
 * 实现搬到 `utils/messageClone.ts`（回合快照也要用同一份），这里保留薄包装以免调用点改动。
 */
function cloneMessageForSave(msg: GameMessage): GameMessage {
  return cloneMessageCheap(msg as unknown as Record<string, unknown>) as unknown as GameMessage;
}

// 定义各个模块的接口
interface GameState {
// --- V3 元数据/系统字段（随存档保存）---
  saveMeta: any | null;
  onlineState: any | null;
  userSettings: any | null;

  character: CharacterBaseInfo | null;
  attributes: PlayerAttributes | null;
  location: PlayerLocation | null;
  inventory: Inventory | null;
  equipment: Equipment | null;
  relationships: Record<string, NpcProfile> | null;
  /**
   * NPC-NPC 关系网（可选）。
   * 之前该字段未落入 store，会导致 AI 写入的 `社交.关系矩阵` 在 UI/保存时丢失。
   */
  relationshipMatrix: any | null;
  worldInfo: WorldInfo | null;
  /**
   * 世界.状态。之前未落入 store，变量页和 AI 改完，下次保存会被写成 {}。
   */
  worldState: Record<string, unknown> | null;
  /** 【境界地图集】开关开启时使用， key 为境界名称，如 "练气期" */
  realmMapCollection: Record<string, WorldInfo> | null;
  sectSystem: SectSystemV2 | null;
  sectMemberInfo: SectMemberInfo | null;
  memory: Memory | null;
  gameTime: GameTime | null;
  narrativeHistory: GameMessage[] | null;
  isGameLoaded: boolean;

  /** 旧存档中的三千大道数据：仅保留读取兼容，系统已从游戏中移除 */
  thousandDao: any | null;
  // 事件系统
  eventSystem: EventSystem;
  // 修炼功法
  cultivationTechnique: any | null;
  // 修炼模块（完整结构）
  cultivation: any | null;
  // 功法模块（进度/套装）
  techniqueSystem: any | null;
  // 技能模块（掌握技能/冷却）
  skillState: any | null;
  // 效果（buff/debuff数组）
  effects: StatusEffect[] | null;
  // 掌握技能
  masteredSkills: any[] | null;
  // 系统配置
  systemConfig: any | null;
  /** 系统.缓存里除「掌握技能」以外的字段，例如临时统计 */
  systemCache: Record<string, unknown> | null;
  /** 系统.行动队列。未落入 store 时，修改无法写回存档 */
  actionQueue: Record<string, unknown> | null;
  /** 系统.扩展。未落入 store 时，修改会被写成 {} */
  systemExtension: Record<string, unknown> | null;
  // 角色.身体（完整对象，包含酒馆端扩展字段）
  body: Record<string, any> | null;
  // 身体部位开发
  bodyPartDevelopment: Record<string, any> | null;
  /**
   * 角色.判定结果。程序核过的判定（幸运点/状态修正/上一回合的记录）。
   * 未落入 store 时，本回合核完的判定下次保存就被丢掉 ——
   * 下一回合的提示词于是读不到「上回合已经这么判了」，模型会重掷。
   */
  judgementStamp: Record<string, any> | null;
  /**
   * 角色.当前环节。平时/战斗/潜行/赶路/入定/炼制/研习/交谈/疗伤/交易。
   * 由模型在场景真的转换时改写，顶栏据此显示当前状态，判定块据此取舍类型。
   */
  scenePhase: string;

  // 时间点存档配置
  timeBasedSaveEnabled: boolean; // 是否启用时间点存档
  timeBasedSaveInterval: number; // 时间点存档间隔（分钟）
  lastTimeBasedSave: number | null; // 上次时间点存档的时间戳
  lastTimeBasedSaveScope: string | null; // 上次计时所属的存档作用域（存档ID），用于识别「真换档」

  // 对话后自动存档配置
  conversationAutoSaveEnabled: boolean; // 是否启用对话后自动存档
}

export const useGameStateStore = defineStore('gameState', {
  state: (): GameState => ({
    saveMeta: null,
    onlineState: null,
    userSettings: null,

    character: null,
    attributes: null,
    location: null,
    inventory: null,
    equipment: null,
    relationships: null,
    relationshipMatrix: null,
    worldInfo: null,
    worldState: null,
    realmMapCollection: null,
    sectSystem: null,
    sectMemberInfo: null,
    memory: null,
    gameTime: null,
    narrativeHistory: [],
    isGameLoaded: false,

    // 其他游戏系统
    thousandDao: null,
    eventSystem: {
      配置: {
        启用随机事件: true,
        最小间隔年: 1,
        最大间隔年: 10,
        事件提示词: '',
      },
      下次事件时间: null,
      事件记录: [],
    },
    cultivationTechnique: null,
    cultivation: null,
    techniqueSystem: null,
    skillState: null,
    effects: [],
    masteredSkills: null,
    systemConfig: null,
    systemCache: null,
    actionQueue: null,
    systemExtension: null,
    body: null,
    bodyPartDevelopment: null,
    judgementStamp: null,
    scenePhase: '',

    // 时间点存档配置（默认关闭，用户可在设置中开启）
    timeBasedSaveEnabled: false,
    timeBasedSaveInterval: 10, // 默认10分钟
    lastTimeBasedSave: null,
    lastTimeBasedSaveScope: null,

    // 对话后自动存档配置（默认开启）
    conversationAutoSaveEnabled: true,
  }),

  actions: {
    /**
     * 从 IndexedDB 加载游戏存档到 Pinia Store
     * @param characterId 角色ID
     * @param saveSlot 存档槽位名称
     */
    async loadGame(characterId: string, saveSlot: string) {
      console.log(`[GameState] Loading game for character ${characterId}, slot ${saveSlot}`);

      // 从 characterStore 获取存档数据
      const { useCharacterStore } = await import('@/app/stores/characterStore');
      const characterStore = useCharacterStore();

      const profile = characterStore.rootState.角色列表[characterId];
      if (!profile) {
        console.error(`[GameState] Character ${characterId} not found`);
        return;
      }

      // 新架构：从 characterStore 加载存档数据，它会处理从 IndexedDB 读取的逻辑
      const saveData = await characterStore.loadSaveData(characterId, saveSlot);

      if (saveData) {
        this.loadFromSaveData(saveData);
        console.log('[GameState] Game loaded successfully');
      } else {
        console.error(`[GameState] No save data found for character ${characterId}, slot ${saveSlot}`);
      }
    },

    /**
     * 将当前 Pinia Store 中的游戏状态保存到 IndexedDB
     * @returns 是否真的写成功。调用方据此决定要不要回滚内存改动 / 提示用户。
     */
    async saveGame(): Promise<boolean> {
      if (!this.isGameLoaded) {
        console.warn('[GameState] Game not loaded, skipping save.');
        return false;
      }

      console.log('[GameState] Saving game state...');

      // 通过 characterStore 的 saveCurrentGame 来保存
      const { useCharacterStore } = await import('@/app/stores/characterStore');
      const characterStore = useCharacterStore();

      const ok = await characterStore.saveCurrentGame();
      if (ok) {
        console.log('[GameState] Game saved successfully');
      } else {
        console.warn('[GameState] Game save failed');
      }
      return ok;
    },

    /**
     * 从 SaveData 对象加载状态
     * @param saveData 完整的存档数据
     */
    loadFromSaveData(saveData: SaveData) {
      const v3 = (isSaveDataV3(saveData) ? saveData : migrateSaveDataToLatest(saveData).migrated) as any;
      // 旧字段名 先天六司/后天六司 → 先天八司/后天八司（老存档、测试注入、AI 回写都可能带旧名）
      migrateEightSiFields(v3);

      // [剧情数据库] 快照按「存档ID」认领归属：真换档才丢弃旧快照。
      // 不能在这里无条件 clear —— loadFromSaveData 同时是各处「改完状态回写」的落地口
      // （变量补丁、门派内容、初始化、回滚），每回合都会走一次，无条件清就只剩最后一份快照。
      const snapshotScope = String(v3?.元数据?.存档ID ?? '');
      if (snapshotScope) adoptSnapshotScope(snapshotScope);

      const deepCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

      // V3 保存的元数据/联机/设置也读入到 store（用于后续保存回写）
      this.saveMeta = v3?.元数据 ? deepCopy(v3.元数据) : null;
      this.onlineState = v3?.系统?.联机 ? deepCopy(v3.系统.联机) : null;
      this.userSettings = v3?.系统?.设置 ? deepCopy(v3.系统.设置) : null;

      // 自动存档的三个开关以前只存在 store 内存里（toSaveData 优先读 userSettings，
      // 而不还原这三项），结果就是：界面打开开关 → 重进游戏又变回关闭，
      // 时间点存档永远走不到 checkAndCreateTimeBasedSave 的正文。
      // 这里从 系统.设置 还原；只有存档里明确写了才覆盖，老存档保持默认值。
      const autoSaveSettings = this.userSettings as Record<string, unknown> | null;
      if (typeof autoSaveSettings?.timeBasedSaveEnabled === 'boolean') {
        this.timeBasedSaveEnabled = autoSaveSettings.timeBasedSaveEnabled;
      }
      if (typeof autoSaveSettings?.timeBasedSaveInterval === 'number' && autoSaveSettings.timeBasedSaveInterval >= 1) {
        this.timeBasedSaveInterval = autoSaveSettings.timeBasedSaveInterval;
      }
      if (typeof autoSaveSettings?.conversationAutoSaveEnabled === 'boolean') {
        this.conversationAutoSaveEnabled = autoSaveSettings.conversationAutoSaveEnabled;
      }
      // 只有「真的换了一个存档」才该重置计时。
      // loadFromSaveData 不只是读档入口：变量补丁、门派内容、初始化、回滚都会走它，
      // 每回合至少跑一次。以前无条件置 null，间隔判断恒不成立，等于每回合都覆盖一次时间点存档。
      if (snapshotScope !== this.lastTimeBasedSaveScope) {
        this.lastTimeBasedSave = null;
        this.lastTimeBasedSaveScope = snapshotScope;
      }
      const normalizeQualitySuffix = (obj: any, field: string) => {
        if (!obj || typeof obj !== 'object') return;

        const raw = obj[field];
        if (raw == null) return;

        if (typeof raw === 'string') {
          if (raw && !raw.endsWith('品')) obj[field] = `${raw}品`;
          return;
        }

        if (typeof raw === 'object') {
          const qualityName = String((raw as any).quality ?? (raw as any).品质 ?? (raw as any).品阶 ?? '');
          if (!qualityName) return;
          obj[field] = qualityName.endsWith('品') ? qualityName : `${qualityName}品`;
        }
      };

      const character: CharacterBaseInfo | null = v3?.角色?.身份 ? deepCopy(v3.角色.身份) : null;
      // 老存档的 气血/灵气 在这里换成 血量/法力（NPC 属性同理，见 normalizeNpcVitalFields）
      const attributes: PlayerAttributes | null = v3?.角色?.属性
        ? (normalizeVitalFields(deepCopy(v3.角色.属性)) as PlayerAttributes)
        : null;
      // 第 41d 轮：心性 → 精神就地改名；凡人神识不再为 0（旧档 0 值按 精神×10 补）
      // 神识上限含精神的年龄线，年龄必须按「生辰 + 游戏时间」现算，不能读创角时的 寿命.当前
      normalizeFateAndSpirit(character as any, attributes as any, { 时间: v3?.元数据?.时间 });
      const location: PlayerLocation | null = v3?.角色?.位置 ? deepCopy(v3.角色.位置) : null;
      if (location && (this.onlineState as any)?.模式 === '联机') {
        delete (location as any).x;
        delete (location as any).y;
      }
      const inventory: Inventory | null = v3?.角色?.背包 ? deepCopy(v3.角色.背包) : null;
      // 装备栏统一成 17 个具名槽：旧档的 装备1-6、AI 乱写的槽名都在这里迁成具名槽，
      // 界面与结算只认具名槽，读的时候不管来源。
      const equipment: Equipment | null = v3?.角色?.装备
        ? (normalizeEquipmentSlots(deepCopy(v3.角色.装备), v3?.角色?.背包).slots as unknown as Equipment)
        : null;
      const relationships: Record<string, NpcProfile> | null = v3?.社交?.关系 ? deepCopy(v3.社交.关系) : null;
      normalizeNpcVitalFields(relationships as any, v3?.元数据?.时间);
      const relationshipMatrix = normalizeRelationshipMatrixV3(v3?.社交?.关系矩阵, Object.keys(relationships || {}));
      const worldInfo: WorldInfo | null = v3?.世界?.信息 ? deepCopy(v3.世界.信息) : null;
      const worldStateRaw = v3?.世界?.状态;
      const worldState =
        worldStateRaw && typeof worldStateRaw === 'object' && !Array.isArray(worldStateRaw)
          ? deepCopy(worldStateRaw)
          : {};
      const realmMapCollection: Record<string, WorldInfo> | null =
        v3?.世界?.地图集 && typeof v3.世界.地图集 === 'object' && !Array.isArray(v3.世界.地图集)
          ? deepCopy(v3.世界.地图集)
          : null;
      const sectSystem: SectSystemV2 | null = v3?.社交?.宗门 ? deepCopy(v3.社交.宗门) : null;
      let sectMemberInfo: SectMemberInfo | null = (v3?.社交?.宗门 as any)?.成员信息 ? deepCopy((v3.社交.宗门 as any).成员信息) : null;

      // 兜底：若玩家在“宗门档案领导层”中被识别为高层，但存档缺失 成员信息，则在 store 中补齐一份（仅用于 UI/保存时回写）
      try {
        if (!sectMemberInfo) {
          const playerNameForDetect = String((character as any)?.名字 || '').trim();
          const factions = (worldInfo?.势力信息 || []) as WorldFaction[];
          const leader = detectPlayerSectLeadership(playerNameForDetect, factions, null);

          const sectNameCandidate = String((sectSystem as any)?.当前宗门 || leader.sectName || '').trim();
          if (sectNameCandidate) {
            const sectProfile = factions.find((s) => String((s as any)?.名称 || '').trim() === sectNameCandidate) ?? null;
            sectMemberInfo = {
              宗门名称: sectNameCandidate,
              宗门类型: ((sectProfile as any)?.类型 as any) || '修仙宗门',
              职位: leader.position || '外门弟子',
              贡献: 0,
              关系: '友好',
              声望: 0,
              加入日期: new Date().toISOString(),
              描述: ((sectProfile as any)?.描述 as any) || '',
            } as any;
          }
        }
      } catch (e) {
        console.warn('[gameStateStore.loadFromSaveData] 自动补齐 sectMemberInfo 失败（非致命）:', e);
      }
      const coerceMemoryArray = (value: unknown): string[] => {
        if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
        if (typeof value === 'string' && value.trim().length > 0) return [value.trim()];
        return [];
      };
      const memoryCandidate: any = v3?.社交?.记忆 ? deepCopy(v3.社交.记忆) : {};
      // [记忆迁移 v3] 旧存档的「待总结短期」是短期窗口溢出后的原文缓冲，
      // 它比当前短期列表里的任何一条都更早发生 → 顺序拼到最前面。
      // 不再保留这个字段：现在的短期列表自己就是滚动画廊（满 12 吃 10），
      // 中间再垫一层缓冲只会让玩家看到的「短期」永远是那几条原文。
      const legacyPending = coerceMemoryArray(memoryCandidate?.待总结短期);
      const memory: Memory = {
        短期记忆: [...legacyPending, ...coerceMemoryArray(memoryCandidate?.短期记忆)],
        中期记忆: coerceMemoryArray(memoryCandidate?.中期记忆),
        长期记忆: coerceMemoryArray(memoryCandidate?.长期记忆),
        隐式中期记忆: coerceMemoryArray(memoryCandidate?.隐式中期记忆),
      };
      const gameTime: GameTime | null = v3?.元数据?.时间 ? deepCopy(v3.元数据.时间) : null;

      const narrativeHistory: GameMessage[] = Array.isArray(v3?.系统?.历史?.叙事) ? deepCopy(v3.系统.历史.叙事) : [];

      const daoSystem = v3?.角色?.大道 ? deepCopy(v3.角色.大道) : null;
      const eventSystem: EventSystem | null = v3?.社交?.事件 ? deepCopy(v3.社交.事件) : null;
      const cultivation = v3?.角色?.修炼 ? deepCopy(v3.角色.修炼) : null;
      const techniqueSystem = v3?.角色?.功法 ? deepCopy(v3.角色.功法) : null;
      const skillState = v3?.角色?.技能 ? deepCopy(v3.角色.技能) : null;

      const effects: StatusEffect[] = Array.isArray(v3?.角色?.效果) ? deepCopy(v3.角色.效果) : [];

      const systemConfig = v3?.系统?.配置 ? deepCopy(v3.系统.配置) : null;
      const cacheRaw = v3?.系统?.缓存;
      const systemCache =
        cacheRaw && typeof cacheRaw === 'object' && !Array.isArray(cacheRaw) ? deepCopy(cacheRaw) : {};
      const actionQueueRaw = v3?.系统?.行动队列;
      const actionQueue =
        actionQueueRaw && typeof actionQueueRaw === 'object' && !Array.isArray(actionQueueRaw)
          ? deepCopy(actionQueueRaw)
          : null;
      const extensionRaw = v3?.系统?.扩展;
      const systemExtension =
        extensionRaw && typeof extensionRaw === 'object' && !Array.isArray(extensionRaw)
          ? deepCopy(extensionRaw)
          : {};

      const body = v3?.角色?.身体 ? deepCopy(v3.角色.身体) : null;
      // 判定结果 / 当前环节：这两项由程序与模型在回合里写，必须原样落进 store，
      // 否则下一次保存就被 v3 白名单裁掉，下回合提示词读不到「上回合已判」。
      const judgementStamp =
        v3?.角色?.判定结果 && typeof v3.角色.判定结果 === 'object' ? deepCopy(v3.角色.判定结果) : null;
      const scenePhaseRaw = v3?.角色?.当前环节;
      const scenePhase = typeof scenePhaseRaw === 'string'
        ? scenePhaseRaw.trim()
        : scenePhaseRaw && typeof scenePhaseRaw === 'object'
          ? String((scenePhaseRaw as Record<string, any>).名称 ?? '').trim()
          : '';
      let bodyPartDevelopment =
        body && typeof body === 'object' && (body as any).部位开发 ? deepCopy((body as any).部位开发) : null;

      // 基础模块
      // 老存档修复：旧版地图导入把「国家/省/州」写成了势力，这里把地名搬回 区域信息。
      // 只搬不删 —— 势力页/AI 提示词从此读不到「某某省」，地图仍按区域边界画得出来。
      try {
        if (demoteGeographicFactions(worldInfo)) {
          console.warn('[存档迁移] 已把势力信息里的国家/地名搬到区域信息');
        }
        // 搬过来的条目只有名字没有顶点（旧导入丢的），按名字从地图库补回来，
        // 否则区域层在图上是一条也画不出来的
        const filled = hydrateRegionBounds(worldInfo);
        if (filled > 0) {
          console.warn(`[存档迁移] 已按地图库补齐 ${filled} 条区域边界`);
        }
        if (realmMapCollection && typeof realmMapCollection === 'object') {
          for (const wi of Object.values(realmMapCollection as Record<string, any>)) {
            demoteGeographicFactions(wi);
            hydrateRegionBounds(wi);
          }
        }
      } catch (e) {
        console.warn('[存档迁移] 势力/区域拆分失败（非致命）:', e);
      }

      this.character = character;
      this.attributes = attributes;
      this.location = location;
      this.judgementStamp = judgementStamp;
      this.scenePhase = scenePhase;

      // 灵根容错：新模型以「五行点数」为权威；旧档只有 属性/评级 时按下表合成点数（主属性按评级给值）。
      // 属性 = 单项 ≥10 的可修元素；tier = 修仙界评级（废/伪/中/地/天灵根，皆不足十为无灵根）。
      if (this.character?.灵根 && typeof this.character.灵根 === 'object') {
        const root = this.character.灵根 as any;
        if (!root.五行点数) root.五行点数 = spiritRootToPoints(root);
        const pts = clampPoints(root.五行点数);
        root.五行点数 = pts;
        root.属性 = practiceElements(pts);
        root.tier = spiritRootGrade(pts);
      }
      if (this.attributes?.境界 && typeof this.attributes.境界 === 'object') {
        normalizeQualitySuffix(this.attributes.境界 as any, '品质');
        normalizeQualitySuffix(this.attributes.境界 as any, '品阶');
      }

      this.inventory = inventory;
      // 兼容旧存档/旧字段：确保货币系统已迁移（避免打开背包卡死/显示异常）
      normalizeInventoryCurrencies(this.inventory);
      this.equipment = equipment;
      this.relationships = relationships;
      this.relationshipMatrix = relationshipMatrix;
      this.worldInfo = worldInfo;
      this.worldState = worldState;
      this.realmMapCollection = realmMapCollection;
      this.sectSystem = sectSystem;
      this.sectMemberInfo = sectMemberInfo;
      this.memory = memory;
      this.gameTime = gameTime;
      this.narrativeHistory = narrativeHistory;

      // 系统模块
      this.thousandDao = daoSystem ? deepCopy(daoSystem) : null;
      this.eventSystem = eventSystem
        ? deepCopy(eventSystem)
        : {
            配置: {
              启用随机事件: true,
              最小间隔年: 1,
              最大间隔年: 10,
              事件提示词: '',
            },
            下次事件时间: null,
            事件记录: [],
          };

      this.cultivation = cultivation ? deepCopy(cultivation) : null;
      this.cultivationTechnique = (this.cultivation as any)?.修炼功法 ?? null;

      this.techniqueSystem = techniqueSystem ? deepCopy(techniqueSystem) : null;
      this.skillState = skillState ? deepCopy(skillState) : null;
      this.masteredSkills = (this.skillState as any)?.掌握技能
        ? deepCopy((this.skillState as any).掌握技能)
        : deepCopy((v3?.系统?.缓存?.掌握技能 ?? []) as any);

      this.effects = Array.isArray(effects) ? deepCopy(effects) : [];
      this.systemConfig = systemConfig ? deepCopy(systemConfig) : null;
      this.systemCache = systemCache;
      this.actionQueue = actionQueue;
      this.systemExtension = systemExtension;

      // [世界运行时] 存档载入即挂账本：老存档在这里补一次「已迁移」标记，
      // 来自更新版本的存档则进入只读恢复（不写账本，避免把未来结构改坏）。
      try {
        const { ensureRuntime, migrationStatusLabel } = worldRuntime;
        const { readOnly } = ensureRuntime(saveData as any);
        const label = migrationStatusLabel(saveData as any);
        if (readOnly) {
          console.warn(`[世界运行时] ${label}：本存档不会写入事实账本`);
        } else if ((saveData as any)?.系统?.扩展?.运行时?.migration?.status === 'migrated') {
          console.log(`[世界运行时] ${label}`);
        }
      } catch (error) {
        console.warn('[世界运行时] 挂载失败（不影响载入）:', error);
      }

      if (isTavernEnv() && this.systemConfig) {
        this.systemConfig = ensureSystemConfigHasNsfw(this.systemConfig) as any;
      }

      // Tavern 兜底：即使存档没带“角色.身体”，也保证 UI/变量面板有可写路径
      if (isTavernEnv()) {
        const bodyObj: Record<string, any> =
          body && typeof body === 'object' ? deepCopy(body) : {};
        if (bodyObj.部位 === undefined) bodyObj.部位 = {};
        if (bodyObj.部位开发 === undefined) bodyObj.部位开发 = bodyPartDevelopment ?? {};
        bodyPartDevelopment = bodyObj.部位开发 ?? bodyPartDevelopment;
        this.body = bodyObj;
      } else {
        this.body = body && typeof body === 'object' ? deepCopy(body) : null;
      }

      this.bodyPartDevelopment = bodyPartDevelopment ? deepCopy(bodyPartDevelopment) : null;

      // 兜底：旧存档可能没有模块对象
      if (!this.skillState) {
        this.skillState = {
          掌握技能: this.masteredSkills ?? [],
          装备栏: [],
          冷却: {},
        } as any;
      }

      if (!this.cultivation) {
        this.cultivation = { 修炼功法: this.cultivationTechnique ?? null } as any;
      }

      this.isGameLoaded = true;
    },

    /**
     * 将当前 state 转换为 SaveData 对象
     * @returns 完整的存档数据
     */
    toSaveData(options?: { omitNarrative?: boolean }): SaveData | null {
      // 详细的数据检查和日志输出，帮助诊断联机模式下的问题
      const missingFields: string[] = [];
      if (!this.character) missingFields.push('character');
      if (!this.attributes) missingFields.push('attributes');
      if (!this.location) missingFields.push('location');
      if (!this.inventory) missingFields.push('inventory');
      if (!this.relationships) missingFields.push('relationships');
      if (!this.memory) missingFields.push('memory');
      if (!this.gameTime) missingFields.push('gameTime');
      if (!this.equipment) missingFields.push('equipment');

      if (missingFields.length > 0) {
        console.error('[gameStateStore.toSaveData] 存档数据不完整，缺少以下字段:', missingFields.join(', '));
        console.error('[gameStateStore.toSaveData] 联机状态:', this.onlineState);
        console.error('[gameStateStore.toSaveData] 游戏是否已加载:', this.isGameLoaded);
        return null;
      }

      const deepCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

      const techniqueProgress = buildTechniqueProgress(this.inventory);
      const currentTechniqueId = (this.cultivationTechnique as any)?.物品ID ?? null;

      const techniqueSystem = {
        ...(this.techniqueSystem || {}),
        当前功法ID: (this.techniqueSystem as any)?.当前功法ID ?? currentTechniqueId,
        功法进度: (this.techniqueSystem as any)?.功法进度 ?? techniqueProgress,
        功法套装: (this.techniqueSystem as any)?.功法套装 ?? { 主修: null, 辅修: [] },
      } as any;

      const skillState = {
        ...(this.skillState || {}),
        掌握技能: (this.skillState as any)?.掌握技能 ?? this.masteredSkills ?? [],
        装备栏: (this.skillState as any)?.装备栏 ?? [],
        冷却: (this.skillState as any)?.冷却 ?? {},
      } as any;

      const cultivation = {
        ...(this.cultivation || {}),
        修炼功法: (this.cultivation as any)?.修炼功法 ?? this.cultivationTechnique ?? null,
      } as any;

      const nowIso = new Date().toISOString();
      const meta = {
        ...(this.saveMeta || {}),
        版本号: 3,
        存档ID: (this.saveMeta as any)?.存档ID ?? `save_${Date.now()}`,
        存档名: (this.saveMeta as any)?.存档名 ?? '自动存档',
        游戏版本: (this.saveMeta as any)?.游戏版本,
        创建时间: (this.saveMeta as any)?.创建时间 ?? nowIso,
        更新时间: nowIso,
        游戏时长秒: Number((this.saveMeta as any)?.游戏时长秒 ?? 0),
        时间: this.gameTime,
      };

      const sectNormalized =
        this.sectSystem || this.sectMemberInfo
          ? { ...(this.sectSystem || {}), ...(this.sectMemberInfo ? { 成员信息: this.sectMemberInfo } : {}) }
          : null;

      const settings =
        this.userSettings ?? {
          timeBasedSaveEnabled: this.timeBasedSaveEnabled,
          timeBasedSaveInterval: this.timeBasedSaveInterval,
          conversationAutoSaveEnabled: this.conversationAutoSaveEnabled,
        };

      const online =
        this.onlineState ?? { 模式: '单机', 房间ID: null, 玩家ID: null, 只读路径: ['世界'], 世界曝光: false, 冲突策略: '服务器' };

      const location = deepCopy(this.location);
      if (location && (online as any)?.模式 === '联机') {
        delete (location as any).x;
        delete (location as any).y;
      }

      const body = (() => {
        const baseBody: Record<string, any> =
          this.body && typeof this.body === 'object' ? deepCopy(this.body) : {};

        if (this.bodyPartDevelopment && typeof this.bodyPartDevelopment === 'object') {
          baseBody.部位开发 = deepCopy(this.bodyPartDevelopment);
        }

        if (isTavernEnv()) {
          if (baseBody.部位 === undefined) baseBody.部位 = {};
          if (baseBody.部位开发 === undefined) baseBody.部位开发 = {};
        }

        return Object.keys(baseBody).length > 0 ? baseBody : undefined;
      })();

      const v3: any = {
        元数据: meta,
        角色: {
          身份: this.character,
          属性: this.attributes,
          位置: location,
          效果: this.effects ?? [],
          身体: body,
          背包: this.inventory,
          装备: this.equipment,
          功法: techniqueSystem,
          修炼: cultivation,
          技能: skillState,
          ...(this.judgementStamp ? { 判定结果: this.judgementStamp } : {}),
          ...(this.scenePhase ? { 当前环节: this.scenePhase } : {}),
        },
        社交: {
          关系: this.relationships ?? {},
          关系矩阵: this.relationshipMatrix ?? undefined,
          宗门: sectNormalized,
          事件: this.eventSystem,
          记忆: this.memory,
        },
        世界: {
          信息: this.worldInfo ?? {},
          ...(this.realmMapCollection ? { 地图集: this.realmMapCollection } : {}),
          状态:
            this.worldState && typeof this.worldState === 'object' && !Array.isArray(this.worldState)
              ? this.worldState
              : {},
        },
        系统: {
          配置: this.systemConfig ?? {},
          设置: settings,
          缓存: {
            ...(this.systemCache && typeof this.systemCache === 'object' && !Array.isArray(this.systemCache)
              ? this.systemCache
              : {}),
            掌握技能: this.masteredSkills ?? (skillState as any)?.掌握技能 ?? [],
          },
          ...(this.actionQueue && typeof this.actionQueue === 'object' && !Array.isArray(this.actionQueue)
            ? { 行动队列: this.actionQueue }
            : {}),
          历史: { 叙事: this.narrativeHistory || [] },
          扩展:
            this.systemExtension && typeof this.systemExtension === 'object' && !Array.isArray(this.systemExtension)
              ? this.systemExtension
              : {},
          联机: online,
        },
      };

      // 动态计算后天八司（装备/天赋加成）
      // 注意：这里不能将计算后的"后天八司"（总值）保存回 character.后天八司（基值），
      // 否则会导致下次加载时重复叠加天赋/装备加成（基值被污染为总值，再算一遍加成）。
      // character.后天八司 应该只存储永久性的消耗品加成。
      // 天赋/装备加成应在运行时动态计算，不落盘到该字段。

      // 变量页只展示结构。叙事历史通常是存档里最大的一块，整份再序列化一次会在手机上把页面撑白。
      if (options?.omitNarrative && v3.系统) {
        const count = Array.isArray(this.narrativeHistory) ? this.narrativeHistory.length : 0;
        v3.系统 = {
          ...v3.系统,
          历史: {
            ...(v3.系统.历史 || {}),
            叙事: { 条数: count, 说明: '叙事历史受保护，不在此展开' },
          },
        };
      }

      // 叙事历史是存档里唯一会随时间线性膨胀的部分（玩到几百回合就是几十万字），
      // 而 content 是 string、本来就不可变 —— 把它一起 JSON 序列化再解析回来纯属浪费。
      // 这个函数有 30 处调用、每回合跑 5~10 次，所以这里从「整包深拷贝」改成
      // 「正文共享引用 + 非正文字段逐个深拷贝」：既避免快照与实时状态互相污染，又不再
      // 反复复制大字符串。加新消息字段时不需要改这里（除 content 外的对象字段自动复制）。
      const narrativeRaw: GameMessage[] = Array.isArray((v3 as any)?.系统?.历史?.叙事)
        ? ((v3 as any).系统.历史.叙事 as GameMessage[])
        : [];
      if (narrativeRaw.length) {
        // 先摘出去，让 deepCopy 只处理其余部分
        (v3 as any).系统.历史.叙事 = [];
      }
      const copy: any = deepCopy(v3 as any);
      if (narrativeRaw.length) {
        copy.系统.历史.叙事 = narrativeRaw.map(cloneMessageForSave);
      }
      return copy as SaveData;
    },

    /**
     * 更新玩家属性（动态数值）
     * @param updates 部分属性对象
     */
    updatePlayerStatus(updates: Partial<PlayerAttributes>) {
      if (this.attributes) {
        this.attributes = { ...this.attributes, ...(updates as any) };
      }
    },

    updateLocation(updates: Partial<PlayerLocation>) {
      if (this.location) {
        this.location = { ...this.location, ...(updates as any) };
      }
    },

    /**
     * 更新背包
     * @param updates 部分 Inventory 对象
     */
    updateInventory(updates: Partial<Inventory>) {
      if (this.inventory) {
        this.inventory = { ...this.inventory, ...updates };
      }
    },

    /**
     * 更新特定NPC的人物关系
     * @param npcName NPC名字
     * @param updates 部分 NpcProfile 对象
     */
    updateRelationship(npcName: string, updates: Partial<NpcProfile>) {
      if (this.relationships && this.relationships[npcName]) {
        this.relationships[npcName] = { ...this.relationships[npcName], ...updates };
      }
    },

    /**
     * 推进游戏时间
     * @param minutes 要推进的分钟数
     */
    advanceGameTime(minutes: number) {
      if (this.gameTime) {
        // 实现时间推进逻辑，处理进位
        this.gameTime.分钟 += minutes;

        // 处理小时进位
        if (this.gameTime.分钟 >= 60) {
          const hours = Math.floor(this.gameTime.分钟 / 60);
          this.gameTime.分钟 = this.gameTime.分钟 % 60;
          this.gameTime.小时 += hours;
        }

        // 处理天进位（注意：GameTime 使用"日"而非"天"）
        if (this.gameTime.小时 >= 24) {
          const days = Math.floor(this.gameTime.小时 / 24);
          this.gameTime.小时 = this.gameTime.小时 % 24;
          this.gameTime.日 += days;
        }

        // 处理月进位（假设每月30天）
        if (this.gameTime.日 > 30) {
          const months = Math.floor((this.gameTime.日 - 1) / 30);
          this.gameTime.日 = ((this.gameTime.日 - 1) % 30) + 1;
          this.gameTime.月 += months;
        }

        // 处理年进位
        if (this.gameTime.月 > 12) {
          const years = Math.floor((this.gameTime.月 - 1) / 12);
          this.gameTime.月 = ((this.gameTime.月 - 1) % 12) + 1;
          this.gameTime.年 += years;
        }
      }
    },

    /**
     * 重置游戏状态
     */
    resetState() {
      this.saveMeta = null;
      this.onlineState = null;
      this.userSettings = null;
      this.character = null;
      this.attributes = null;
      this.location = null;
      this.inventory = null;
      this.equipment = null;
      this.relationships = null;
      this.worldInfo = null;
      this.worldState = null;
      this.realmMapCollection = null;
      this.sectSystem = null;
      this.sectMemberInfo = null;
      this.memory = null;
      this.gameTime = null;
      this.narrativeHistory = [];
      this.isGameLoaded = false;

      // 重置其他系统数据
      this.thousandDao = null;
      this.eventSystem = {
        配置: {
          启用随机事件: true,
          最小间隔年: 1,
          最大间隔年: 10,
          事件提示词: '',
        },
        下次事件时间: null,
        事件记录: [],
      };
      this.cultivationTechnique = null;
      this.cultivation = null;
      this.techniqueSystem = null;
      this.skillState = null;
      this.effects = [];
      this.masteredSkills = null;
      this.systemConfig = null;
      this.systemCache = null;
      this.actionQueue = null;
      this.systemExtension = null;
      this.body = null;
      this.bodyPartDevelopment = null;

      console.log('[GameState] State has been reset');
    },

    /**
     * 在对话后保存（保存到当前激活存档 + "上次对话"存档）
     *
     * 注意：每回合的实际落盘走的是 `AIBidirectionalSystem` 结算后的 `saveCurrentGame()`，
     * 时间点存档也挂在那里。这个方法保留作为「手动补存一次」的入口，目前没有调用点，
     * 不要在它里面新增只有每回合才该跑的副作用。
     */
    async saveAfterConversation() {
      if (!this.isGameLoaded) {
        console.warn('[GameState] Game not loaded, skipping save');
        return;
      }

      console.log('[GameState] Saving after conversation...');

      const { useCharacterStore } = await import('@/app/stores/characterStore');
      const characterStore = useCharacterStore();

      // 新架构：委托给 characterStore 处理保存逻辑
      // 1. 保存到当前激活的存档
      await characterStore.saveCurrentGame();

      // 2. 注意："上次对话"备份已移至 MainGamePanel.sendMessage() 的开始处（发送消息前）
      // 这样回滚时才能恢复到对话前的状态

      // 3. 检查是否需要创建时间点存档
      await this.checkAndCreateTimeBasedSave();
    },

    /**
     * 检查并覆盖时间点存档（固定存档槽位，按间隔覆盖）
     */
    async checkAndCreateTimeBasedSave() {
      if (!this.timeBasedSaveEnabled) {
        return;
      }

      const now = Date.now();
      const intervalMs = this.timeBasedSaveInterval * 60 * 1000;

      // 如果距离上次时间点存档还没到间隔，跳过
      if (this.lastTimeBasedSave && (now - this.lastTimeBasedSave < intervalMs)) {
        return;
      }

      console.log('[GameState] Updating time-based save slot...');

      const { useCharacterStore } = await import('@/app/stores/characterStore');
      const characterStore = useCharacterStore();

      // 新架构：委托给 characterStore 处理
      await characterStore.saveToSlot('时间点存档');
      this.lastTimeBasedSave = now;
      console.log('[GameState] Time-based save slot updated: 时间点存档');
    },

    /**
     * 在返回道途前保存
     */
    async saveBeforeExit() {
      if (!this.isGameLoaded) {
        return;
      }

      console.log('[GameState] Saving before exit...');
      await this.saveGame();
    },

    /**
     * 设置时间点存档间隔
     * @param minutes 间隔分钟数
     */
    setTimeBasedSaveInterval(minutes: number) {
      if (minutes < 1) {
        console.warn('[GameState] Invalid interval, must be at least 1 minute');
        return;
      }
      this.timeBasedSaveInterval = minutes;
      // 必须同时写进 userSettings：toSaveData() 优先拿 userSettings 当「系统.设置」，
      // 只改 store 字段的话，这次修改不会被保存，重进游戏就丢了。
      this.userSettings = { ...(this.userSettings || {}), timeBasedSaveInterval: minutes };
      console.log(`[GameState] Time-based save interval set to ${minutes} minutes`);
    },

    /**
     * 启用/禁用时间点存档
     * @param enabled 是否启用
     */
    setTimeBasedSaveEnabled(enabled: boolean) {
      this.timeBasedSaveEnabled = enabled;
      this.userSettings = { ...(this.userSettings || {}), timeBasedSaveEnabled: enabled };
      console.log(`[GameState] Time-based save ${enabled ? 'enabled' : 'disabled'}`);
    },

    /**
     * 启用/禁用对话后自动存档
     * @param enabled 是否启用
     */
    setConversationAutoSaveEnabled(enabled: boolean) {
      this.conversationAutoSaveEnabled = enabled;
      this.userSettings = { ...(this.userSettings || {}), conversationAutoSaveEnabled: enabled };
      console.log(`[GameState] Conversation auto save ${enabled ? 'enabled' : 'disabled'}`);
    },

    /**
     * 获取当前存档数据
     * @returns 当前的 SaveData 或 null
     */
    getCurrentSaveData(): SaveData | null {
      return this.toSaveData();
    },

    /**
     * 通用状态更新方法
     * @param path 状态路径
     * @param value 要设置的值
     */
    updateState(path: string, value: any) {
      console.log(`[诊断-updateState] 开始更新路径: ${path}`)
      console.log(`[诊断-updateState] 要设置的值:`, value)

      // 核心修复：使用Vue 3的响应式更新方式
      const parts = path.split('.');
      const rootKey = parts[0];

      console.log(`[诊断-updateState] rootKey:`, rootKey)
      console.log(`[诊断-updateState] 路径部分:`, parts)

      // 对于顶层属性，直接设置(这会触发响应式)
      if (parts.length === 1) {
        (this as any)[rootKey] = value;
        console.log(`[诊断-updateState] 顶层属性直接设置完成`)
        return;
      }

      // 关键修复：对于嵌套属性，使用Pinia的$patch方法
      // 这确保了Vue 3能够正确追踪响应式变化
      const currentRoot = (this as any)[rootKey];
      console.log(`[诊断-updateState] 当前rootKey的值:`, currentRoot)

      if (currentRoot && typeof currentRoot === 'object') {
        // 使用cloneDeep创建深拷贝，保持对象结构
        const clonedRoot = cloneDeep(currentRoot);
        console.log(`[诊断-updateState] 深拷贝后的clonedRoot:`, clonedRoot)

        // 使用 lodash set 修改副本
        const nestedPath = parts.slice(1).join('.');
        console.log(`[诊断-updateState] 嵌套路径:`, nestedPath);
        console.log(`[诊断-updateState] set前的value类型:`, typeof value, 'value:', value);
        set(clonedRoot, nestedPath, value);
        console.log(`[诊断-updateState] lodash set后的clonedRoot:`, clonedRoot);
        console.log(`[诊断-updateState] set后检查实际值:`, get(clonedRoot, nestedPath));

        // 关键：使用$patch替换整个对象，确保响应式追踪
        this.$patch({
          [rootKey]: clonedRoot
        });
        console.log(`[诊断-updateState] 已通过$patch更新root对象`)
        console.log(`[gameStateStore] 已更新 ${path} = ${JSON.stringify(value).substring(0, 100)}`);
      } else {
        console.log(`[诊断-updateState] currentRoot不是对象，直接设置`)
        // 对于非对象类型，直接使用set
        set(this, path, value);
      }
    },

    /**
     * 添加内容到短期记忆。
     *
     * 短期记忆的定位是「每回合正文的略缩」，单条 ≤100 中文字（不含标点）——
     * 这里只负责写与截断，不负责归并；满 12 条才由 `memoryConsolidator` 压中期。
     */
    addToShortTermMemory(content: string) {
      if (!this.memory) {
        this.memory = { 短期记忆: [], 中期记忆: [], 长期记忆: [], 隐式中期记忆: [] };
      }
      if (!Array.isArray(this.memory.短期记忆)) {
        this.memory.短期记忆 = [];
      }
      if (!Array.isArray(this.memory.中期记忆)) {
        this.memory.中期记忆 = [];
      }

      // 添加时间前缀（纪年不带前缀，与顶栏、正文、记忆三处同口径）
      const gameTime = this.gameTime;
      const minutes = gameTime?.分钟 ?? 0;
      const timePrefix = gameTime
        ? `【${gameTime.年}年${gameTime.月}月${gameTime.日}日 ${String(gameTime.小时).padStart(2, '0')}:${String(minutes).padStart(2, '0')}】`
        : '【未知时间】';

      // 旧档的记忆前缀是「【仙道X年…】」，仍然认，免得同一条记忆被套两层前缀
      const hasTimePrefix =
        /^【(?:(?:仙道|仙历)\s*)?\d{1,6}年/.test(content) || content.startsWith('【未知时间】');
      // 前缀不计入 100 字配额（limitMemoryEntry 会先剔除前缀再统计正文）
      const finalContent = limitMemoryEntry(hasTimePrefix ? content : `${timePrefix}${content}`, SHORT_TERM_MAX_CHARS);

      // 与 AIBidirectionalSystem / 主面板显示保持一致：使用 push，最新的在末尾
      this.memory.短期记忆.push(finalContent);

      // 安全阀：正常情况下满 12 条就被归并吃掉 10 条，压根到不了这里。
      // 只有 AI 连续失败（总结一直返回空）时列表才会继续长，此时丢掉最旧的，
      // 免得一个坏掉的模型把存档撑成几十万字。
      const { shortTrigger, shortBatch } = readConsolidationPlan();
      const ceiling = shortTrigger + shortBatch;
      while (this.memory.短期记忆.length > ceiling) {
        this.memory.短期记忆.shift();
      }

      // 满 12 条就排一次归并（不阻塞主流程，失败也不影响本回合）
      try {
        if (this.memory.短期记忆.length >= shortTrigger && readMemorySettings().autoSummaryEnabled !== false) {
          import('@/engine/memory/memoryConsolidator')
            .then(({ scheduleMemoryConsolidation }) => scheduleMemoryConsolidation())
            .catch(() => { /* 静默：归并是后台优化，失败不能打断游戏 */ });
        }
      } catch { /* localStorage 坏了也不能打断游戏 */ }

      console.log('[gameStateStore] 已添加到短期记忆', finalContent.substring(0, 50) + '...');
    },

    /**
     * 按值移除若干条短期记忆（记忆归并用）。
     *
     * 为什么不用 `splice(0, 10)`：AI 总结要跑好几秒，这期间玩家可能已经推进了
     * 下一回合、往列表尾部写了新条目。按下标删会误伤新条目，按值删才准。
     */
    removeShortTermEntries(entries: string[]) {
      if (!this.memory || !Array.isArray(this.memory.短期记忆) || !entries.length) return;
      const pending = [...entries];
      this.memory.短期记忆 = this.memory.短期记忆.filter((item) => {
        const i = pending.indexOf(item);
        if (i < 0) return true;
        pending.splice(i, 1);
        return false;
      });
    },

    /**
     * 将新地点添加到世界地图（未收录地点手动添加）
     */
    addWorldLocation(location: {
      名称: string;
      类型: string;
      描述: string;
      坐标: { x: number; y: number };
      所属大陆?: string;
    }) {
      if (!this.worldInfo) return;
      const worldInfo = this.worldInfo as any;
      if (!Array.isArray(worldInfo.地点信息)) {
        worldInfo.地点信息 = [];
      }
      // 避免重复添加同名地点
      const exists = (worldInfo.地点信息 as any[]).some(
        (loc: any) => loc.名称 === location.名称 || loc.name === location.名称
      );
      if (exists) {
        console.warn(`[gameStateStore] 地点 "${location.名称}" 已存在，跳过添加`);
        return;
      }
      worldInfo.地点信息.push(location);
      console.log(`[gameStateStore] 已添加新地点: ${location.名称} (${location.坐标.x}, ${location.坐标.y})`);
    },

    /**
     * 将新地点添加到境界地图集中指定境界的地图（境界分层地图模式专用）
     */
    addWorldLocationToRealm(
      realmKey: string,
      location: {
        名称: string;
        类型: string;
        描述: string;
        坐标: { x: number; y: number };
        所属大陆?: string;
      }
    ) {
      const col = this.realmMapCollection;
      if (!col || !col[realmKey]) {
        console.warn(`[gameStateStore] 境界 "${realmKey}" 不存在于地图集，回退到 addWorldLocation`);
        this.addWorldLocation(location);
        return;
      }
      const realmWorldInfo = col[realmKey] as any;
      if (!Array.isArray(realmWorldInfo.地点信息)) {
        realmWorldInfo.地点信息 = [];
      }
      const exists = (realmWorldInfo.地点信息 as any[]).some(
        (loc: any) => loc.名称 === location.名称 || loc.name === location.名称
      );
      if (exists) {
        console.warn(`[gameStateStore] 境界地图 "${realmKey}" 中地点 "${location.名称}" 已存在，跳过`);
        return;
      }
      realmWorldInfo.地点信息.push(location);
      // 触发 Vue 响应式更新（Pinia 自动处理，但显式赋值更可靠）
      this.realmMapCollection = { ...col, [realmKey]: realmWorldInfo };
      console.log(`[gameStateStore] 境界 "${realmKey}" 已添加地点: ${location.名称}`);
    },
  },
});
