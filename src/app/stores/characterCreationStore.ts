import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import type {
  CreationDataSource,
  World,
  TalentTier,
  Origin,
  SpiritRoot,
  Talent,
  DADCustomData,
  BirthPlaceSelection,
} from '@/schema';
import { aiService } from '@/engine/ai/aiService';
// Import the Tavern helper to interact with Tavern's variable system
import { getTavernHelper, getCurrentCharacterName } from '@/engine/ai/tavern';
import { DEFAULT_REALM_LABEL, findRealmOption } from '@/shared/data/realmOptions';
import { getMap } from '@/engine/rules/world/worldMapLibrary';
import { FATE_CN_TO_EN, FATE_MAX_PER_ITEM } from '@/shared/constants/fateAttributes';
import { TRAIT_COUNT_MAX } from '@/shared/constants/talentDb';
import {
  DEFAULT_WORLDS,
  LOCAL_TALENT_TIERS,
  LOCAL_ORIGINS,
  LOCAL_SPIRIT_ROOTS,
  LOCAL_TALENTS,
} from '@/shared/data/creationData';
import {
  pointsToSpiritRoot,
  clampPoints,
  clampPointsToBudget,
  practiceElements,
  
  
  type ElementPoints,
} from '@/shared/data/spiritRoots';
import {
  CUSTOM_COMPANION_ID,
  CUSTOM_COMPANION_COST,
  calcExtrasCost,
  createDefaultExtras,
  findTrait,
  findIdentity,
  isCustomCompanionValid,
  pruneExtrasForGenre,
  traitsForGenre,
  identitiesForGenre,
  registerCustomIdentity,
  restoreCustomIdentities,
  updateCustomIdentity,
  removeCustomIdentity,
  listCustomIdentities,
  type CreationExtras,
  type CustomCompanion,
  type CustomIdentityInput,
  type IdentityEntry,
  type TraitTierKey,
} from '@/shared/data/creationExtras';
import {
  resolveWorldGenre,
  isGenreCompatible,
  REMOVED_LOCAL_WORLD_NAMES,
} from '@/shared/data/worldGenres';
import {
  deleteOpeningSnapshot,
  loadOpeningSnapshots,
  saveOpeningSnapshot,
  type OpeningSnapshot,
  type OpeningSnapshotData,
  type SaveSnapshotResult,
} from '@/platform/storage/openingSnapshot';

// =======================================================================
//                           本地类型定义
// =======================================================================

export type AttributeKey = 'vitality' | 'physique' | 'spirituality' | 'temperament' | 'agility' | 'comprehension' | 'fortune' | 'charm';

/** 先天八司的固定顺序（五维在前、三命在后），供创角各处遍历使用 */
export const ATTRIBUTE_KEYS: AttributeKey[] = ['vitality', 'physique', 'spirituality', 'temperament', 'agility', 'comprehension', 'fortune', 'charm'];

export interface CharacterCreationPayload {
  character_name: string;
  gender: string;
  race: string;
  world_id: number | '';
  talent_tier_id: number | '';
  current_age: number;
  vitality: number;
  physique: number;
  agility: number;
  spirituality: number;
  comprehension: number;
  fortune: number;
  charm: number;
  temperament: number;
  origin_id: number | null;
  spirit_root_id: number | null;
  /** 五行点数：创角自由分配，五者之和 0~200；≥10 可修对应系 */
  五行点数?: ElementPoints | null;
  selected_talent_ids: number[];
  /** 开局修为境界，如「练气后期」「凡人」 */
  realm: string;
  /** 玩家自填外貌，开局由 AI 润色 */
  appearance: string;
  /** 玩家自填性格，开局由 AI 润色 */
  personality: string;
  /** 开局场景，AI 据此写首幕正文 */
  openingScene: string;
  /** 开局背景：主角详细世家背景，整理后写入角色档案（不强制写进首幕正文） */
  openingBackground: string;
  /** 开局时间（仙道历）：玩家自定年 / 月 / 日，出生年由此与年龄反推 */
  开局时间: { 年: number; 月: number; 日: number };
}

/** 创角资料源：local = 代码预设，custom = 玩家自建 / AI 生成并落盘 */
type DataSource = CreationDataSource;
type WorldWithSource = World & { source: DataSource };
type TalentTierWithSource = TalentTier & { source: DataSource };
type OriginWithSource = Origin & { source: DataSource };
type SpiritRootWithSource = SpiritRoot & { source: DataSource };
type TalentWithSource = Talent & { source: DataSource };

interface CharacterCreationDataWithSource {
  worlds: WorldWithSource[];
  talentTiers: TalentTierWithSource[];
  origins: OriginWithSource[];
  spiritRoots: SpiritRootWithSource[];
  talents: TalentWithSource[];
}

// 世界 → 开界之图 → 灵根/修为 → 出身 → 身份 → 特质词条 → 伙伴 → 先天八司 → 预览
// 先天八司在倒数第二步（第 8 步）：先看清身份/词条/伙伴的点数开销，最后再分配属性
// 第 2 步「勘定山河」是硬门槛：开局必须从地图库挑一张图，否则这个档没有山河底图
// 开局携带物品（行囊）已整条移除：开局家底由 AI 按出身与修为给出，不让玩家未出生先挑法宝与功法
const TOTAL_STEPS = 9;

// Type guard to validate the structure of DAD_creationData from Tavern
function isDADCustomData(data: unknown): data is DADCustomData {
  if (data === null || typeof data !== 'object') {
    return false;
  }
  const obj = data as Record<string, unknown>;
  return (
    Array.isArray(obj.worlds) &&
    Array.isArray(obj.talentTiers) &&
    Array.isArray(obj.origins) &&
    Array.isArray(obj.spiritRoots) &&
    Array.isArray(obj.talents)
  );
}


// =======================================================================
//                           Store 定义
// =======================================================================

export const useCharacterCreationStore = defineStore('characterCreation', () => {
  // --- STATE ---
  const isLoading = ref(false);
  const error = ref<string | null>(null);
  
  const creationData = ref<CharacterCreationDataWithSource>({
    worlds: [],
    talentTiers: [],
    origins: [],
    spiritRoots: [],
    talents: [],
  });

  const characterPayload = ref<CharacterCreationPayload>({
    gender: '男',
    character_name: '无名者',
    race: '人族',
    world_id: '',
    talent_tier_id: '',
    current_age: 16,
    vitality: 0,
    physique: 0,
    agility: 0,
    spirituality: 0,
    comprehension: 0,
    fortune: 0,
    charm: 0,
    temperament: 0,
    origin_id: null,
    spirit_root_id: null,
    五行点数: null,
    selected_talent_ids: [],
    realm: DEFAULT_REALM_LABEL,
    appearance: '',
    personality: '',
    openingScene: '',
    openingBackground: '',
    开局时间: { 年: 1000, 月: 1, 日: 1 },
  });
  /** 创角扩展选择：身份 / 特质词条 / 开局携带物品 / 开局伙伴 */
  const characterExtras = ref<CreationExtras>(createDefaultExtras());

  /**
   * 开局选定的世界地图（地图库 id）。
   * 只存 id 不存整份 info：地图库是 localStorage 里的独立数据，
   * 存档时再按 id 取出来写进 世界.信息，避免创角状态里背着几 MB 的坐标。
   */
  const selectedWorldMapId = ref('');
  const selectedWorldMap = computed(() => (selectedWorldMapId.value ? getMap(selectedWorldMapId.value) : null));

  /**
   * 开局选定的出生点（大陆 / 势力 / 具体地点）。
   * 只记轻量字段（名称 + 归属 + 坐标），开局正文提示词据此写首幕落点。
   */
  const selectedBirthPlace = ref<BirthPlaceSelection | null>(null);
  function setBirthPlace(place: BirthPlaceSelection | null) {
    selectedBirthPlace.value = place ? { ...place } : null;
  }

  /**
   * 玩家最后一次**亲手选定**的境界（形如「金丹后期」）。
   *
   * 为什么要单独存一份：灵根被调空、年龄填到 6 岁以下时，界面会硬性把境界压回凡人
   * （这两条是设定上的硬约束，不能带非法组合进游戏）。但压力解除后如果就此停在凡人，
   * 玩家「先选境界、再补灵根」的那次选择就被悄悄吞掉了 —— 开局直接变凡人。
   * 所以压力来源不在这里判断，这里只记住玩家的意愿，由界面在解锁时还原。
   */
  const lastRealmChoice = ref('');
  function rememberRealmChoice(label: string) {
    const text = String(label || '').trim();
    lastRealmChoice.value = text && text !== '凡人' ? text : '';
  }

  function selectWorldMap(id: string) {
    const next = id || '';
    // 换图等于换了山河底本，旧的出生点在这张图上不存在，必须清掉
    if (next !== selectedWorldMapId.value) selectedBirthPlace.value = null;
    selectedWorldMapId.value = next;
  }

  const currentStep = ref(1);
  const initialGameMessage = ref<string | null>(null);
  const useStreamingStart = ref(true); // 开局是否使用流式传输（默认启用）

  // ========== 角色创建流程状态管理 ==========
  // 用于跟踪创建流程的状态，确保按钮状态正确
  const isCreating = ref(false); // 是否正在创建角色
  type CreationPhase = 'idle' | 'preparing' | 'opening_scene' | 'finalizing' | 'completed' | 'failed';
  const creationPhase = ref<CreationPhase>('idle'); // 当前创建阶段
  const creationError = ref<string | null>(null); // 创建过程中的错误信息
  const generateMode = ref<'generate' | 'generateRaw'>('generate'); // 开局生成模式（默认使用 generate）
  const splitResponseGeneration = ref(false); // 第七步是否使用分步生成（默认一次性生成，与局内默认一致；模型常输出格式错误时可改为分步）

  /**
   * 开局正文写完先停下来给玩家看一眼。
   * 默认开启：正文是整局的地基，模型偶尔写成时间跳跃的摘要、或把定好的出身写歪，
   * 以前只能整篇重来（还未必是玩家想要的），现在可以「就这段继续」或「只重写这段」。
   * 关掉就回到旧行为：一次跑完。
   */
  const reviewOpeningText = ref(localStorage.getItem('dad_creation_reviewOpening') !== 'false');

  // 修仙难度配置
  type DifficultyLevel = '简单' | '普通' | '困难' | '噩梦';
  const gameDifficulty = ref<DifficultyLevel>('普通');

  // 难度提示词配置（切换式，非叠加）
  const difficultyPrompts: Record<DifficultyLevel, string> = {
    简单: `【难度模式：简单】
- 世界对主角较为友善，机缘频繁出现
- 敌人实力普遍较弱，战斗容易获胜
- 资源获取容易，修炼进度较快
- 突破瓶颈的难度降低
- NPC对主角态度友好，容易获得帮助
- 判定难度-3，幸运点+3`,
    普通: `【难度模式：普通】
- 世界遵循正常修仙规则，机缘与危险并存
- 敌人实力与主角相当，战斗需要策略
- 资源获取需要努力，修炼进度正常
- 突破瓶颈需要积累和机缘
- NPC态度中立，需要建立关系
- 判定难度正常，无额外修正`,
    困难: `【难度模式：困难】天道对主角格外严苛！
- 世界充满危险，机缘稀少且竞争激烈
- 敌人实力普遍较强，战斗需要谨慎
- 资源稀缺，修炼进度缓慢
- 突破瓶颈困难重重，需要特殊机缘
- NPC对主角态度冷淡，需要付出代价获得帮助
【困难模式惩罚】
- 所有判定难度+3
- 幸运点上限-3
- 大失败阈值扩大：<难度-9即为大失败
- 失败必有代价，不可轻描淡写
- 敌人境界普遍比主角高半级到一级`,
    噩梦: `【难度模式：噩梦】天道要看这只蝼蚁如何挣扎！
- 世界极度危险，处处是陷阱和敌人
- 敌人实力远超主角，战斗九死一生
- 资源极度稀缺，修炼举步维艰
- 突破瓶颈几乎不可能，需要逆天机缘
- NPC对主角充满敌意，信任难以建立
- 死亡风险极高，每一步都需谨慎
【噩梦模式惩罚】
- 所有判定难度+6
- 幸运点上限-6，下限-3
- 大失败阈值扩大：<难度-6即为大失败
- 大失败惩罚翻倍（重伤变濒死，损失翻倍）
- 失败也有严重代价
- 敌人境界普遍比主角高一到两级
- 开局自带负面状态：【天道试炼】（所有判定-2，持续整个游戏）
- 机缘出现概率减半，陷阱出现概率翻倍`
  };

  // 获取当前难度的提示词
  const currentDifficultyPrompt = computed(() => difficultyPrompts[gameDifficulty.value]);

  // 同步“开局流式/生成模式”与 AI 配置，并做本地持久化（网页版/酒馆版本都适用）
  try {
    const cfg = aiService.getConfig();
    useStreamingStart.value = cfg.streaming !== false;
    generateMode.value = (cfg.initMode === 'generateRaw' ? 'generateRaw' : 'generate');
  } catch {
    // ignore (e.g. storage unavailable)
  }

  try {
    const savedUseStreamingStart = localStorage.getItem('dad_creation_useStreamingStart');
    if (savedUseStreamingStart !== null) {
      useStreamingStart.value = savedUseStreamingStart !== 'false';
    }
    const savedGenerateMode = localStorage.getItem('dad_creation_generateMode');
    if (savedGenerateMode === 'generate' || savedGenerateMode === 'generateRaw') {
      generateMode.value = savedGenerateMode;
    }
  } catch {
    // ignore
  }

  // 工坊“开局配置”落地：允许从本地存储读取并覆盖默认开局参数（一次性应用，可在界面继续修改）
  const applyStartConfig = (cfg: unknown) => {
    if (!cfg || typeof cfg !== 'object') return;
    const anyCfg = cfg as any;

    const aiCfg = (anyCfg.ai && typeof anyCfg.ai === 'object') ? anyCfg.ai : anyCfg;
    const streaming = aiCfg.streaming ?? aiCfg.useStreamingStart;
    if (typeof streaming === 'boolean') useStreamingStart.value = streaming;
    const initMode = aiCfg.initMode ?? aiCfg.generateMode;
    if (initMode === 'generate' || initMode === 'generateRaw') generateMode.value = initMode;

    const clampInt = (value: unknown, min: number, max: number): number | null => {
      const n = Number(value);
      if (!Number.isFinite(n)) return null;
      const i = Math.floor(n);
      return Math.min(max, Math.max(min, i));
    };

    const charCfg = (anyCfg.character && typeof anyCfg.character === 'object') ? anyCfg.character : null;
    if (charCfg) {
      const next = { ...characterPayload.value };
      const name = typeof charCfg.character_name === 'string' ? charCfg.character_name.trim() : null;
      const gender = typeof charCfg.gender === 'string' ? charCfg.gender.trim() : null;
      const race = typeof charCfg.race === 'string' ? charCfg.race.trim() : null;
      const currentAge = clampInt(charCfg.current_age, 1, 3000);

      if (name) next.character_name = name;
      if (gender) next.gender = gender;
      if (race) next.race = race;
      if (currentAge !== null) next.current_age = currentAge;

      characterPayload.value = next;
    }
  };

  try {
    const rawStartConfig = localStorage.getItem('dad_start_config');
    if (rawStartConfig) {
      applyStartConfig(JSON.parse(rawStartConfig));
    }
  } catch {
    // ignore (invalid json / storage unavailable)
  }

  watch(useStreamingStart, (val) => {
    try {
      localStorage.setItem('dad_creation_useStreamingStart', String(val));
    } catch {
      // ignore
    }
  });

  watch(reviewOpeningText, (val) => {
    try {
      localStorage.setItem('dad_creation_reviewOpening', String(val));
    } catch {
      // ignore
    }
  });

  watch(generateMode, (val) => {
    try {
      localStorage.setItem('dad_creation_generateMode', val);
    } catch {
      // ignore
    }
  });

  // --- GETTERS ---
  const totalSteps = computed(() => TOTAL_STEPS);
  // 顺序 = 五维（气血/体魄/灵性/精神/身法）在前，三命（悟性/气运/魅力）在后
  const attributes = computed(() => ({
    vitality: characterPayload.value.vitality,
    physique: characterPayload.value.physique,
    spirituality: characterPayload.value.spirituality,
    temperament: characterPayload.value.temperament,
    agility: characterPayload.value.agility,
    comprehension: characterPayload.value.comprehension,
    fortune: characterPayload.value.fortune,
    charm: characterPayload.value.charm,
  }));
  const selectedWorld = computed(() => creationData.value.worlds.find(w => w.id === characterPayload.value.world_id) || null);

  /**
   * 出身自带的先天属性修正（creationData 里 attribute_modifiers，英文键）。
   * 之前这份数据只存在于数据表与自定义出身表单里，从未参与计算，等于白付天道点。
   */
  const originAttributeModifiers = computed<Record<AttributeKey, number>>(() => {
    const empty = Object.fromEntries(ATTRIBUTE_KEYS.map(k => [k, 0])) as Record<AttributeKey, number>;
    const origin = selectedOrigin.value as { attribute_modifiers?: Record<string, unknown> } | null;
    const raw = origin?.attribute_modifiers;
    if (!raw || typeof raw !== 'object') return empty;
    for (const [key, value] of Object.entries(raw)) {
      const typed = key as AttributeKey;
      if (typed in empty) {
        const n = Number(value);
        if (Number.isFinite(n)) empty[typed] += n;
      }
    }
    return empty;
  });

  /**
   * 命格词条自带的先天属性增减（bonuses 形如 "悟性+2" / "体魄-1"）。
   * 词条是按「八司属性净增减」计价的天道点，这里必须真正落到属性上；
   * 否则玩家付了点数，只换到一句写进天赋描述的文本，属性一点没动。
   */
  const traitAttributeModifiers = computed<Record<AttributeKey, number>>(() => {
    const out = Object.fromEntries(ATTRIBUTE_KEYS.map(k => [k, 0])) as Record<AttributeKey, number>;
    for (const id of characterExtras.value.trait_ids) {
      const trait = findTrait(id);
      if (!trait) continue;
      for (const label of trait.bonuses) {
        const match = String(label).match(/^(.+?)([+-]\d+)$/);
        if (!match) continue;
        const key = FATE_CN_TO_EN[match[1] as keyof typeof FATE_CN_TO_EN];
        if (!key) continue;
        out[key] += Number(match[2]);
      }
    }
    return out;
  });

  /**
   * 先天八司的最终值 = 玩家分配 + 出身修正 + 词条修正，逐项 clamp 到 0-FATE_MAX_PER_ITEM（20）。
   * 出身/词条给的加成也算在内，所以「分配 19 + 出身 +2」会停在 20，不会顶破上限。
   */
  const innateAttributes = computed<Record<AttributeKey, number>>(() => {
    const out = { ...attributes.value };
    for (const key of ATTRIBUTE_KEYS) {
      const raw = out[key]
        + (originAttributeModifiers.value[key] || 0)
        + (traitAttributeModifiers.value[key] || 0);
      out[key] = Math.min(FATE_MAX_PER_ITEM, Math.max(0, raw));
    }
    return out;
  });
  /**
   * 当前世界的世界观三分类。后续身份 / 特质 / 物品 / 伙伴都据此过滤。
   * 旧存档没有 genre 字段时按名称与描述推断，缺省回落到「修仙」。
   */
  const currentWorldGenre = computed(() => resolveWorldGenre(selectedWorld.value));
  const selectedTalentTier = computed(() => creationData.value.talentTiers.find(t => t.id === characterPayload.value.talent_tier_id) || null);
  const selectedOrigin = computed(() => creationData.value.origins.find(o => o.id === characterPayload.value.origin_id) || null);
  const selectedSpiritRoot = computed<SpiritRoot | null>(() => {
    // 新模型：玩家在 Step4 自由分配的五行点数才是唯一权威
    const pts = characterPayload.value.五行点数;
    if (pts && typeof pts === 'object') {
      return pointsToSpiritRoot(clampPoints(pts), { id: -1 });
    }
    // 兼容旧流程：仍可按 spirit_root_id 选取预设灵根
    return creationData.value.spiritRoots.find(s => s.id === characterPayload.value.spirit_root_id) || null;
  });
  const selectedTalents = computed(() => creationData.value.talents.filter(t => characterPayload.value.selected_talent_ids.includes(t.id)));

  // ---------------- 创角扩展：选择项与点数 ----------------
  /** 自建身份变动版本号：IDENTITY_LIBRARY 是普通数组，靠它触发界面重算 */
  const customIdentityVersion = ref(0);
  const availableIdentities = computed(() => {
    void customIdentityVersion.value;
    return identitiesForGenre(currentWorldGenre.value);
  });
  const customIdentityList = computed(() => {
    void customIdentityVersion.value;
    return listCustomIdentities();
  });

  /**
   * 开局方案抽屉（本机 localStorage）。存在 ref 里是为了让「保存/删除」立刻反映到
   * 第一页与最后一页的列表上——直接每次读 localStorage 的话，界面不会重渲染。
   */
  const openingSnapshots = ref<OpeningSnapshot[]>(loadOpeningSnapshots());
  function refreshOpeningSnapshots() {
    openingSnapshots.value = loadOpeningSnapshots();
  }

  const selectedIdentity = computed(() => findIdentity(characterExtras.value.identity_id) ?? null);
  const selectedExtraTraits = computed(() =>
    characterExtras.value.trait_ids
      .map(id => findTrait(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t)),
  );
  const isCustomCompanionSelected = computed(() => characterExtras.value.companion_id === CUSTOM_COMPANION_ID);
  const isCustomCompanionReady = computed(() =>
    isCustomCompanionSelected.value && isCustomCompanionValid(characterExtras.value.custom_companion),
  );

  /** 身份的天道点增减（正数=消耗，负数=返还） */
  const identityPointAdjustment = computed(() => selectedIdentity.value?.point_adjustment ?? 0);
  /** 特质 + 伙伴的总消耗 */
  const extrasCost = computed(() => calcExtrasCost(characterExtras.value));
  const traitCost = computed(() => selectedExtraTraits.value.reduce((sum, t) => sum + t.cost, 0));
  const companionCost = computed(() => (isCustomCompanionSelected.value ? CUSTOM_COMPANION_COST : 0));

  /**
   * 把特质词条映射成游戏内「天赋」结构，供存档、角色面板与开局提示词使用。
   * id 从 900001 起，避免与创世神殿/云端的数字 id 冲突。
   *
   * 注意：词条的属性增减已经由 traitAttributeModifiers 折进「先天八司」，
   * 这里的 effects 只是为了在天赋面板里显示数值，类型刻意写成「先天八司」而非
   * 「后天八司」——calculateTalentBonuses 只认后者，这样不会被重复计入后天。
   */
  const selectedTraitTalents = computed<Talent[]>(() => {
    const tierRarity: Record<TraitTierKey, number> = { 平庸: 1, 普通: 2, 稀有: 3, 史诗: 4, 传说: 5 };
    return selectedExtraTraits.value.map((t, index) => {
      const bonusText = t.bonuses.length > 0 ? `【${t.bonuses.join('、')}】` : '';
      const effectText = t.effect ? ` 效果：${t.effect}` : '';
      const effects = t.bonuses
        .map(label => {
          const match = label.match(/^(.+?)([+-]\d+)$/);
          return match ? { 类型: '先天八司', 目标: match[1], 数值: Number(match[2]) } : null;
        })
        .filter((e): e is { 类型: string; 目标: string; 数值: number } => e !== null);
      return {
        id: 900000 + index + 1,
        name: t.name,
        description: `${t.description}${bonusText}${effectText}`,
        talent_cost: t.cost,
        rarity: tierRarity[t.tier],
        effects,
      } as Talent;
    });
  });

  /** 天资等级已从创角流程移除，这里给下游一个稳定兜底（凡人） */
  const effectiveTalentTier = computed(() => {
    if (selectedTalentTier.value) return selectedTalentTier.value;
    const list = creationData.value.talentTiers;
    return list.find((t) => t.name === '凡人') || list[0] || null;
  });

  /** 已选修为境界（含点数消耗） */
  const selectedRealm = computed(() => findRealmOption(characterPayload.value.realm));
  const realmCost = computed(() => selectedRealm.value.cost);

  /** 创角总点数：200 点（五行各点 1:1 计入，不再有免费点数） */
  const TOTAL_TALENT_POINTS = 200;

  const remainingTalentPoints = computed(() => {
    let points = TOTAL_TALENT_POINTS;

    if (selectedOrigin.value) points -= selectedOrigin.value.talent_cost;
    if (selectedSpiritRoot.value) points -= selectedSpiritRoot.value.talent_cost;
    points -= realmCost.value;

    // 身份：正数消耗（权贵、强势职业），负数返还（贱籍、有弊端的处境）
    points -= identityPointAdjustment.value;
    // 特质词条 / 携带物品 / 伙伴
    points -= extrasCost.value;

    const allocatedAttributePoints = Object.values(attributes.value).reduce((sum, val) => sum + val, 0);
    points -= allocatedAttributePoints;

    return points;
  });

  const totalTalentCost = computed(() => Math.max(0, TOTAL_TALENT_POINTS - remainingTalentPoints.value));

  // --- ACTIONS ---

  async function persistCustomData() {
    const dataToSave: DADCustomData = {
      worlds: creationData.value.worlds.filter(item => item.source === 'custom'),
      talentTiers: creationData.value.talentTiers.filter(item => item.source === 'custom'),
      origins: creationData.value.origins.filter(item => item.source === 'custom'),
      spiritRoots: creationData.value.spiritRoots.filter(item => item.source === 'custom'),
      talents: creationData.value.talents.filter(item => item.source === 'custom'),
    };

    // 保存到 IndexedDB
    const { saveData } = await import('@/platform/storage/indexedDBManager');
    await saveData('customCreationData', dataToSave);
    console.log("【创世神殿】自定义创世数据已保存到数据库！");
  }

  async function createEmptyPayload(): Promise<CharacterCreationPayload> {
    // 尝试获取当前用户名字
    let character_name = '无名者'; // 默认值为无名者
    try {
      const userName = await getCurrentCharacterName();
      character_name = userName || '无名者';
    } catch (error) {
      console.warn('获取用户名字失败:', error);
      character_name = '无名者';
    }
    
    return {
      gender: '男',
      character_name: character_name,
      race: '人族',
      world_id: '',
      talent_tier_id: '',
      current_age: 16,
      vitality: 0,
      physique: 0,
      agility: 0,
      spirituality: 0,
      comprehension: 0,
      fortune: 0,
      charm: 0,
      temperament: 0,
      origin_id: null,
      spirit_root_id: null,
      五行点数: null,
      selected_talent_ids: [],
      realm: DEFAULT_REALM_LABEL,
      appearance: '',
      personality: '',
      openingScene: '',
      openingBackground: '',
      开局时间: { 年: 1000, 月: 1, 日: 1 },
    };
  }

  async function initializeStore() {
    isLoading.value = true;
    error.value = null;

    // 初始化时获取用户名字
    try {
      const userName = await getCurrentCharacterName();
      characterPayload.value.character_name = userName || '无名者';
      console.log("【创世神殿】已获取用户道号:", characterPayload.value.character_name);
    } catch (error) {
      console.warn('【创世神殿】获取用户道号失败，使用默认名', error);
      characterPayload.value.character_name = '无名者';
    }

    try {
      console.log("【创世神殿】初始化，加载本地预设与自建数据");

      // 加载本地预设数据（世界默认按 修仙 → 现代 → 武侠 的固定顺序展示）
      const localWorlds = DEFAULT_WORLDS.map(w => ({ ...w, source: 'local' as DataSource }));
      const localTalentTiers = LOCAL_TALENT_TIERS.map(t => ({ ...t, source: 'local' as DataSource }));
      const localOrigins = LOCAL_ORIGINS.map(o => ({ ...o, source: 'local' as DataSource }));
      const localSpiritRoots = LOCAL_SPIRIT_ROOTS.map(s => ({ ...s, source: 'local' as DataSource }));
      const localTalents = LOCAL_TALENTS.map(t => ({ ...t, source: 'local' as DataSource }));

      // 尝试加载自定义数据（从 IndexedDB）
      let savedData: DADCustomData = { worlds: [], talentTiers: [], origins: [], spiritRoots: [], talents: [] };
      try {
        const { loadFromIndexedDB } = await import('@/platform/storage/indexedDBManager');
        const potentialData = await loadFromIndexedDB('customCreationData');
        if (potentialData && isDADCustomData(potentialData)) {
          savedData = potentialData;
          console.log("【创世神殿】成功加载自定义数据:", {
            worlds: savedData.worlds.length,
            talentTiers: savedData.talentTiers.length,
            origins: savedData.origins.length,
            spiritRoots: savedData.spiritRoots.length,
            talents: savedData.talents.length
          });
        }
      } catch (error) {
        console.warn("【创世神殿】加载自定义数据失败，仅使用本地数据:", error);
      }

      const savedCustomWorlds = savedData.worlds.map(w => ({...w, source: 'custom' as DataSource}));
      const savedCustomTalentTiers = savedData.talentTiers.map(t => ({...t, source: 'custom' as DataSource}));
      const savedCustomOrigins = savedData.origins.map(o => ({...o, source: 'custom' as DataSource}));
      const savedCustomSpiritRoots = savedData.spiritRoots.map(s => ({...s, source: 'custom' as DataSource}));
      const savedCustomTalents = savedData.talents.map(t => ({...t, source: 'custom' as DataSource}));

      // 合并本地预设与自建数据（同 id 时自建数据覆盖预设，但内置默认世界不许被覆盖）
      const merge = <T extends { id: number }>(local: T[], custom: T[], protectLocal = false): T[] => {
        const map = new Map<number, T>();
        local.forEach(item => map.set(item.id, item));
        custom.forEach(item => {
          if (protectLocal && map.has(item.id)) return;
          map.set(item.id, item);
        });
        return Array.from(map.values());
      };

      creationData.value.worlds = merge(localWorlds, savedCustomWorlds, true);
      creationData.value.talentTiers = merge(localTalentTiers, savedCustomTalentTiers);
      creationData.value.origins = merge(localOrigins, savedCustomOrigins);
      creationData.value.spiritRoots = merge(localSpiritRoots, savedCustomSpiritRoots);
      creationData.value.talents = merge(localTalents, savedCustomTalents);
    } catch (e) {
      console.error("加载数据失败:", e);
      error.value = "加载数据失败";
      // 即使出错也使用正确的数据源标记
      creationData.value.worlds = DEFAULT_WORLDS.map(w => ({ ...w, source: 'local' as DataSource }));
      creationData.value.talentTiers = LOCAL_TALENT_TIERS.map(t => ({ ...t, source: 'local' as DataSource }));
      creationData.value.origins = LOCAL_ORIGINS.map(o => ({ ...o, source: 'local' as DataSource }));
      creationData.value.spiritRoots = LOCAL_SPIRIT_ROOTS.map(s => ({ ...s, source: 'local' as DataSource }));
      creationData.value.talents = LOCAL_TALENTS.map(t => ({ ...t, source: 'local' as DataSource }));
    } finally {
      // 旧存档里可能还残留被移除的诡异 / 魔法世界观；同时给所有世界补齐分类
      creationData.value.worlds = creationData.value.worlds
        .filter(w => !REMOVED_LOCAL_WORLD_NAMES.includes(w.name))
        .map(w => ({ ...w, genre: resolveWorldGenre(w) }));
      isLoading.value = false;
    }
  }

  function addWorld(world: World) {
    // 用户自建的数据统一标记为 'custom'，只有这类数据会被 persistCustomData 落盘
    const source = 'custom' as const;
    creationData.value.worlds.unshift({ ...world, source });
    persistCustomData();
  }
  function addTalentTier(tier: TalentTier) {
    // 用户自建的数据统一标记为 'custom'，只有这类数据会被 persistCustomData 落盘
    const source = 'custom' as const;
    creationData.value.talentTiers.unshift({ ...tier, source });
    persistCustomData();
  }
  function addOrigin(origin: Origin) {
    // 用户自建的数据统一标记为 'custom'，只有这类数据会被 persistCustomData 落盘
    const source = 'custom' as const;
    creationData.value.origins.unshift({ ...origin, source });
    persistCustomData();
  }
  function addSpiritRoot(root: SpiritRoot) {
    // 用户自建的数据统一标记为 'custom'，只有这类数据会被 persistCustomData 落盘
    const source = 'custom' as const;
    creationData.value.spiritRoots.unshift({ ...root, source });
    persistCustomData();
  }
  function addTalent(talent: Talent) {
    // 用户自建的数据统一标记为 'custom'，只有这类数据会被 persistCustomData 落盘
    const source = 'custom' as const;
    creationData.value.talents.unshift({ ...talent, source });
    persistCustomData();
  }

  function addGeneratedData(type: string, data: unknown) {
    switch (type) {
      case 'world': addWorld(data as World); break;
      case 'talent_tier': addTalentTier(data as TalentTier); break;
      case 'origin': addOrigin(data as Origin); break;
      case 'spirit_root': addSpiritRoot(data as SpiritRoot); break;
      case 'talent': addTalent(data as Talent); break;
      default: console.warn(`Unknown data type for addGeneratedData: ${type}`);
    }
  }
  
  // --- 新增：删除功能 ---
  type CreationDataType = 'worlds' | 'talentTiers' | 'origins' | 'spiritRoots' | 'talents';

  async function removeItem(type: CreationDataType, id: number) {
    const index = creationData.value[type].findIndex(item => item.id === id);
    if (index > -1) {
      const removedItem = creationData.value[type][index];
      creationData.value[type].splice(index, 1);
      console.log(`【创世神殿】已删除 ${type} 项目，ID: ${id}，来源: ${removedItem.source}`);
      
      // 立即持久化到酒馆全局变量
      await persistCustomData();
      
      // 删掉的是用户自建数据时，酒馆全局变量里那份副本也要同步重写
      if (removedItem.source === 'custom') {
        console.log(`【创世神殿】删除自建数据，同步酒馆全局变量`);
        try {
          const helper = getTavernHelper();
          if (helper) {
            // 方案1：先尝试完全重置 DAD_creationData
            console.log(`【创世神殿】方案1：完全重置 DAD_creationData`);
            
            // 构建当前内存中的所有自建数据（已删除目标项）
            const newData: DADCustomData = {
              worlds: creationData.value.worlds.filter(item => item.source === 'custom'),
              talentTiers: creationData.value.talentTiers.filter(item => item.source === 'custom'),
              origins: creationData.value.origins.filter(item => item.source === 'custom'),
              spiritRoots: creationData.value.spiritRoots.filter(item => item.source === 'custom'),
              talents: creationData.value.talents.filter(item => item.source === 'custom'),
            };
            
            console.log(`【创世神殿】准备保存的新数据:`, JSON.stringify(newData, null, 2));
            
            // 先删除旧的 DAD_creationData
            try {
              await helper.deleteVariable('DAD_creationData', { type: 'global' });
              console.log(`【创世神殿】已删除旧的 DAD_creationData`);
            } catch (e) {
              console.warn(`【创世神殿】删除旧变量失败（可能不存在）:`, e);
            }
            
            // 清理数据，移除不可序列化的值（修复酒馆助手3.6.11的structuredClone问题）
            const { deepCleanForClone } = await import('@/engine/settle/dataValidation');
            const cleanedNewData = deepCleanForClone({ 'DAD_creationData': newData });

            // 重新创建 DAD_creationData
            await helper.insertOrAssignVariables(cleanedNewData, { type: 'global' });
            
            console.log(`【创世神殿】已重新创建 DAD_creationData`);
            
            // 验证删除是否成功
            const verifyVars = await helper.getVariables({ type: 'global' });
            const verifyData = verifyVars['DAD_creationData'];
            console.log(`【创世神殿】验证：更新后的 DAD_creationData:`, JSON.stringify(verifyData, null, 2));
            
            if (verifyData && isDADCustomData(verifyData)) {
              const remainingItems = (verifyData[type] as any[]).filter((item: any) => item.id === id);
              if (remainingItems.length === 0) {
                console.log(`【创世神殿】验证成功：${type} 项目 ID: ${id} 已从酒馆全局变量中删除`);
              } else {
                console.error(`【创世神殿】验证失败：${type} 项目 ID: ${id} 仍在酒馆全局变量中`);
                console.error(`【创世神殿】剩余项目:`, remainingItems);
              }
            } else {
              console.error(`【创世神殿】验证失败：DAD_creationData 格式无效`);
            }
          } else {
            console.error(`【创世神殿】酒馆助手不可用`);
          }
        } catch (error) {
          console.error('【创世神殿】同步酒馆全局变量失败:', error);
        }
      }
    } else {
      console.warn(`【创世神殿】删除失败：未找到 ${type} 项目，ID: ${id}`);
    }
  }

  const removeWorld = async (id: number) => await removeItem('worlds', id);
  const removeTalentTier = async (id: number) => await removeItem('talentTiers', id);
  const removeOrigin = async (id: number) => await removeItem('origins', id);
  const removeSpiritRoot = async (id: number) => await removeItem('spiritRoots', id);
  const removeTalent = async (id: number) => await removeItem('talents', id);

  // --- 新增：编辑功能 ---
  function updateItem<T extends { id: number }>(type: CreationDataType, id: number, updatedData: Partial<T>) {
    const index = creationData.value[type].findIndex(item => item.id === id);
    if (index > -1) {
      // 保持原有数据源标记，只更新内容
      const currentItem = creationData.value[type][index];
      creationData.value[type][index] = { ...currentItem, ...updatedData };
      console.log(`【创世神殿】已更新 ${type} 项目，ID: ${id}`);
      persistCustomData();
      return true;
    }
    return false;
  }

  const updateWorld = (id: number, data: Partial<World>) => updateItem('worlds', id, data);
  const updateTalentTier = (id: number, data: Partial<TalentTier>) => updateItem('talentTiers', id, data);
  const updateOrigin = (id: number, data: Partial<Origin>) => updateItem('origins', id, data);
  const updateSpiritRoot = (id: number, data: Partial<SpiritRoot>) => updateItem('spiritRoots', id, data);
  const updateTalent = (id: number, data: Partial<Talent>) => updateItem('talents', id, data);

  // 获取单个项目数据（用于编辑时填充表单）
  const getItemById = <T extends { id: number }>(type: CreationDataType, id: number): T | null => {
    return creationData.value[type].find(item => item.id === id) as T || null;
  };
  
  /**
   * 选定世界后，把已经选好的扩展内容按新世界观重新筛一遍，
   * 避免「换了现代世界，词条/伙伴还是别的世界观」这类串味数据进入存档。
   */
  function selectWorld(worldId: number | '') {
    const worldChanged = characterPayload.value.world_id !== worldId;
    characterPayload.value.world_id = worldId;
    // 换了一个世界，上一张图就不再对应了，强制回「勘定山河」重选
    if (worldChanged) {
      selectedWorldMapId.value = '';
      selectedBirthPlace.value = null;
    }
    const nextWorld = creationData.value.worlds.find(w => w.id === worldId) || null;
    characterExtras.value = pruneExtrasForGenre(
      characterExtras.value,
      resolveWorldGenre(nextWorld),
    );
  }
  function selectTalentTier(tierId: number | '') {
    characterPayload.value.talent_tier_id = tierId;
    characterPayload.value.origin_id = null;
    characterPayload.value.spirit_root_id = null;
    characterPayload.value.selected_talent_ids = [];
    characterPayload.value.vitality = 0;
    characterPayload.value.physique = 0;
    characterPayload.value.agility = 0;
    characterPayload.value.spirituality = 0;
    characterPayload.value.comprehension = 0;
    characterPayload.value.fortune = 0;
    characterPayload.value.charm = 0;
    characterPayload.value.temperament = 0;
    // 重置不彻底会残留扣点：五行点数与境界一并回退
    characterPayload.value.五行点数 = null;
    characterPayload.value.realm = DEFAULT_REALM_LABEL;
    // 玩家是主动清空的，不再押着旧境界等还原
    lastRealmChoice.value = '';
  }
  function selectOrigin(originId: number | null) { characterPayload.value.origin_id = originId; }
  function selectSpiritRoot(rootId: number | null) { characterPayload.value.spirit_root_id = rootId; }
  /**
   * 收敛五行点数：单项 0~100，五项合计不超过 MAX_ROOT_TOTAL_POINTS（100）。
   * 超出时从点数最多的元素开始削减（UI 之外的调用方也可能写入超额点数，
   * 比如 AI 回填或老存档；削减优先保形态，谁高谁仍然是主元素）。
   */
  function clampElementPointsTotal(input: ElementPoints): ElementPoints {
    return clampPointsToBudget(clampPoints(input));
  }

  /**
   * 设置五行点数（创角自由分配）。传 null 表示不分配（无灵根）。
   * 凡人规则：没有任何一项 ≥10 点时固定为凡人，自动清退已选的高阶境界。
   */
  function setElementPoints(points: ElementPoints | null) {
    characterPayload.value.五行点数 = points ? clampElementPointsTotal(points) : null;
    // 新模型下不再依赖预设 id
    characterPayload.value.spirit_root_id = null;
    // 凡人规则：无一项满十 → 无法引气入体，境界强制回退凡人
    const pts = characterPayload.value.五行点数;
    if (!pts || practiceElements(pts).length === 0) {
      if (characterPayload.value.realm !== DEFAULT_REALM_LABEL) {
        // 先记下玩家原本选的境界，再压回凡人：加点过程中常有一瞬间五项全 <10，
        // 不记的话「先选境界、再补灵根」的选择会在这一步被悄悄吞掉，开局变凡人。
        rememberRealmChoice(characterPayload.value.realm);
        characterPayload.value.realm = DEFAULT_REALM_LABEL;
      }
    }
  }
  function toggleTalent(talentId: number) {
    const index = characterPayload.value.selected_talent_ids.indexOf(talentId);
    if (index > -1) characterPayload.value.selected_talent_ids.splice(index, 1);
    else characterPayload.value.selected_talent_ids.push(talentId);
  }
  function setAttribute(key: AttributeKey, value: number) { if (key in characterPayload.value) characterPayload.value[key] = value; }

  // ---------------- 创角扩展：选择动作 ----------------
  // 所有写入口都做世界观校验，旧预设 / 直接调用 store 也不会串味。
  const identityAllowed = (id: string | null) => {
    const entry = findIdentity(id);
    return Boolean(entry && isGenreCompatible(entry.genre, currentWorldGenre.value));
  };
  const traitAllowed = (id: string) => {
    const entry = findTrait(id);
    return Boolean(entry && isGenreCompatible(entry.genre, currentWorldGenre.value));
  };
  function selectIdentity(id: string | null) {
    characterExtras.value.identity_id = id && identityAllowed(id) ? id : null;
  }

  function toggleTrait(id: string) {
    if (!traitAllowed(id)) return;
    const list = characterExtras.value.trait_ids;
    const index = list.indexOf(id);
    if (index > -1) list.splice(index, 1);
    else if (list.length < TRAIT_COUNT_MAX) list.push(id);
    // 已满 3 条时不再加入：用户定每个角色 1~3 条特质，多的不给选
  }

  function setTraits(ids: string[]) {
    characterExtras.value.trait_ids = ids.filter(traitAllowed).slice(0, TRAIT_COUNT_MAX);
  }

  function clearTraits() {
    characterExtras.value.trait_ids = [];
  }

  /** 随机抽取词条：只从当前世界观可用的池子里挑，只挑点数买得起的，且不超过 3 条上限 */
  function drawRandomTraits(count: number): number {
    const remainingSlots = Math.max(0, TRAIT_COUNT_MAX - characterExtras.value.trait_ids.length);
    if (remainingSlots === 0) return 0;
    const wanted = Math.min(count, remainingSlots);
    const pool = traitsForGenre(currentWorldGenre.value).filter(
      t => !characterExtras.value.trait_ids.includes(t.id),
    );
    const picked: string[] = [];
    let budget = remainingTalentPoints.value;
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    for (const trait of shuffled) {
      if (picked.length >= wanted) break;
      if (trait.cost <= budget) {
        picked.push(trait.id);
        budget -= trait.cost;
      }
    }
    characterExtras.value.trait_ids.push(...picked);
    return picked.length;
  }

  /** 伙伴只剩两种选择：不带（null）与自定义（'custom'）；旧预设 id 一律按不带处理 */
  function selectCompanion(id: string | null) {
    characterExtras.value.companion_id = id === CUSTOM_COMPANION_ID ? CUSTOM_COMPANION_ID : null;
  }

  function updateCustomCompanion(patch: Partial<CustomCompanion>) {
    characterExtras.value.custom_companion = {
      ...characterExtras.value.custom_companion,
      ...patch,
    };
  }

  // ---------------- 创角扩展：自定义身份 ----------------
  /** 新建自定义身份并注册进身份库，返回可直接选中的条目 */
  function addCustomIdentity(data: CustomIdentityInput): IdentityEntry {
    const entry = registerCustomIdentity(data);
    characterExtras.value.custom_identities = listCustomIdentities().map(i => ({ ...i }));
    customIdentityVersion.value++;
    return entry;
  }

  function editCustomIdentity(id: string, patch: Partial<Omit<IdentityEntry, 'id'>>) {
    updateCustomIdentity(id, patch);
    characterExtras.value.custom_identities = listCustomIdentities().map(i => ({ ...i }));
    customIdentityVersion.value++;
  }

  function deleteCustomIdentity(id: string) {
    if (characterExtras.value.identity_id === id) characterExtras.value.identity_id = null;
    removeCustomIdentity(id);
    characterExtras.value.custom_identities = listCustomIdentities().map(i => ({ ...i }));
    customIdentityVersion.value++;
  }

  /** 载入预设时重建自建身份，保证 identity_id 可被 findIdentity 解析 */
  function loadCustomIdentities(entries: IdentityEntry[] | undefined) {
    restoreCustomIdentities(entries);
    characterExtras.value.custom_identities = listCustomIdentities().map(i => ({ ...i }));
    customIdentityVersion.value++;
  }

  function resetExtras() {
    characterExtras.value = {
      ...createDefaultExtras(),
      // 自建身份属于玩家资料，重置创角选择时予以保留
      custom_identities: listCustomIdentities().map(i => ({ ...i })),
    };
  }

  // ---------------- 开局方案：最后一页存、第一页取 ----------------
  /**
   * 把当前这一整套选择打包成「开局方案」存起来。
   *
   * 为什么连 worldMapId / 出生点 / 流式开关都要存：它们不在 characterPayload 里，
   * 少存一项，回填后就得重新选一遍图——而选图恰恰是最费事的步骤之一。
   */
  function captureOpeningSnapshot(): SaveSnapshotResult {
    const data: OpeningSnapshotData = {
      payload: JSON.parse(JSON.stringify(characterPayload.value)) as CharacterCreationPayload,
      extras: {
        identity_id: characterExtras.value.identity_id,
        sectName: characterExtras.value.sectName || '',
        trait_ids: [...characterExtras.value.trait_ids],
        companion_id: characterExtras.value.companion_id,
        custom_companion: { ...characterExtras.value.custom_companion },
        custom_identities: listCustomIdentities().map(i => ({ ...i })),
      },
      worldMapId: selectedWorldMapId.value,
      birthPlace: selectedBirthPlace.value ? { ...selectedBirthPlace.value } : null,
      useStreamingStart: useStreamingStart.value,
      splitResponseGeneration: splitResponseGeneration.value,
      reviewOpeningText: reviewOpeningText.value,
      names: {
        world: selectedWorld.value?.name ?? '',
        talentTier: effectiveTalentTier.value?.name ?? '',
        origin: selectedOrigin.value?.name ?? '',
        spiritRoot: selectedSpiritRoot.value?.name ?? '',
        talents: selectedTalents.value.map(t => t.name),
      },
    };

    const title = [
      characterPayload.value.character_name || '无名者',
      data.names.world || '未知世界',
      data.names.spiritRoot || '随机灵根',
    ].join(' · ');
    const subtitle = [
      selectedIdentity.value?.name ?? '未定身份',
      characterPayload.value.realm || DEFAULT_REALM_LABEL,
    ].join(' · ');

    const result = saveOpeningSnapshot({ data, title, subtitle });
    refreshOpeningSnapshots();
    return result;
  }

  /**
   * 回填一份方案。**不负责导航**——停在哪儿由调用方决定
   * （第一页取用时跳到预览页，让玩家看着「开局场景」那一栏再点开局）。
   *
   * 解析一律「先名字、后 id」：自建世界/灵根/身份重建后 id 会变，
   * 只按 id 找会出现「方案还在，世界认不出来」。
   */
  function applyOpeningSnapshot(snap: OpeningSnapshot): { ok: boolean; message?: string } {
    const d = snap?.data;
    if (!d || !d.payload) return { ok: false, message: '这份开局方案的数据不完整' };

    const worlds = creationData.value.worlds;
    const world = worlds.find(w => w.name === d.names?.world)
      ?? worlds.find(w => w.id === d.payload.world_id);
    if (!world) {
      return { ok: false, message: `方案里的世界「${d.names?.world || '未知'}」已经不在了` };
    }

    const tier = creationData.value.talentTiers.find(t => t.name === d.names?.talentTier)
      ?? creationData.value.talentTiers.find(t => t.id === d.payload.talent_tier_id);
    const origin = creationData.value.origins.find(o => o.name === d.names?.origin)
      ?? (d.payload.origin_id != null ? creationData.value.origins.find(o => o.id === d.payload.origin_id) : undefined);
    const root = creationData.value.spiritRoots.find(r => r.name === d.names?.spiritRoot)
      ?? (d.payload.spirit_root_id != null ? creationData.value.spiritRoots.find(r => r.id === d.payload.spirit_root_id) : undefined);

    const talentIds = (d.names?.talents ?? [])
      .map(name => creationData.value.talents.find(t => t.name === name)?.id)
      .filter((id): id is number => typeof id === 'number');

    // 一次性整体替换，避免逐字段赋值时中间的半截状态被界面读走
    characterPayload.value = {
      ...characterPayload.value,
      ...JSON.parse(JSON.stringify(d.payload)),
      world_id: world.id,
      talent_tier_id: tier ? tier.id : d.payload.talent_tier_id,
      origin_id: origin ? origin.id : null,
      spirit_root_id: root ? root.id : null,
      selected_talent_ids: talentIds,
    };
    // 方案里带着境界：同步记成「玩家意愿」，回退凡人后还能还原
    rememberRealmChoice(characterPayload.value.realm);

    // 自建身份要先重建，identity_id 才解析得出来
    loadCustomIdentities(d.extras?.custom_identities);
    characterExtras.value = {
      ...createDefaultExtras(),
      identity_id: d.extras?.identity_id ?? null,
      sectName: d.extras?.sectName || '',
      trait_ids: Array.isArray(d.extras?.trait_ids) ? [...d.extras.trait_ids] : [],
      companion_id: d.extras?.companion_id ?? null,
      custom_companion: { ...createDefaultExtras().custom_companion, ...(d.extras?.custom_companion ?? {}) },
      custom_identities: listCustomIdentities().map(i => ({ ...i })),
    };
    // 方案可能建立于另一类世界观（世界被改名/改分类），按当前世界剔除串味内容
    characterExtras.value = pruneExtrasForGenre(characterExtras.value, resolveWorldGenre(world));

    // 先换图再落出生点：换图会清空出生点
    selectWorldMap(d.worldMapId ?? '');
    setBirthPlace(d.birthPlace ?? null);
    if (typeof d.useStreamingStart === 'boolean') useStreamingStart.value = d.useStreamingStart;
    if (typeof d.splitResponseGeneration === 'boolean') splitResponseGeneration.value = d.splitResponseGeneration;
    // 老方案没有这个键：保持当前偏好（默认开），不要因为读了一份旧方案就把确认关掉
    if (typeof d.reviewOpeningText === 'boolean') reviewOpeningText.value = d.reviewOpeningText;

    // 词条可能因为世界观不匹配被剔掉，天道点要跟着重算（remainingTalentPoints 是 computed，自动）
    return { ok: true };
  }

  /** 删掉一条方案（第一页的小叉号） */
  function removeOpeningSnapshot(id: string) {
    openingSnapshots.value = deleteOpeningSnapshot(id);
  }

  function setAIGeneratedSpiritRoot(spiritRoot: SpiritRoot) {
    if (!spiritRoot || typeof spiritRoot !== 'object' || !spiritRoot.name) return;
    let existingRoot = creationData.value.spiritRoots.find(r => r.name === spiritRoot.name);
    if (!existingRoot) {
      const newId = Math.max(...creationData.value.spiritRoots.map(r => r.id), 0) + 1;
      const newRootWithId = { ...spiritRoot, id: newId };
      addSpiritRoot(newRootWithId);
      existingRoot = creationData.value.spiritRoots.find(r => r.name === spiritRoot.name); // Re-find it to be safe
      console.log(`[创世神殿] AI生成了新的灵根 "${spiritRoot.name}" 并已添加到列表中 (ID: ${newId})`);
    }
    if (existingRoot) {
        characterPayload.value.spirit_root_id = existingRoot.id;
        console.log(`[创世神殿] 已将玩家选择的灵根更新为AI生成的结果: "${existingRoot.name}"`);
    }
  }

  function setAIGeneratedOrigin(origin: Origin) {
    if (!origin || typeof origin !== 'object' || !origin.name) return;
    let existingOrigin = creationData.value.origins.find(o => o.name === origin.name);
    if (!existingOrigin) {
      const newId = Math.max(...creationData.value.origins.map(o => o.id), 0) + 1;
      const newOriginWithId = { ...origin, id: newId };
      addOrigin(newOriginWithId);
      existingOrigin = creationData.value.origins.find(o => o.name === origin.name); // Re-find it to be safe
      console.log(`[创世神殿] AI生成了新的出身 "${origin.name}" 并已添加到列表中 (ID: ${newId})`);
    }
    if (existingOrigin) {
        characterPayload.value.origin_id = existingOrigin.id;
        console.log(`[创世神殿] 已将玩家选择的出身更新为AI生成的结果: "${existingOrigin.name}"`);
    }
  }

  async function resetCharacter() {
    const newPayload = await createEmptyPayload();
    characterPayload.value = newPayload;
    resetExtras();
    selectedWorldMapId.value = '';
    selectedBirthPlace.value = null;
    lastRealmChoice.value = '';
    currentStep.value = 1;
  }
  function nextStep() { if (currentStep.value < TOTAL_STEPS) currentStep.value++; }
  function prevStep() { if (currentStep.value > 1) currentStep.value--; }
  function goToStep(step: number) { if (step >= 1 && step <= TOTAL_STEPS) currentStep.value = step; }
  function setInitialGameMessage(message: string) { initialGameMessage.value = message; }

  async function resetOnExit() { await resetCharacter(); }

  // ========== 创建流程状态管理函数 ==========
  function startCreation() {
    isCreating.value = true;
    creationPhase.value = 'preparing';
    creationError.value = null;
    console.log('[创世神殿] 开始创建角色流程');
  }

  function setCreationPhase(phase: CreationPhase) {
    creationPhase.value = phase;
    console.log(`[创世神殿] 创建阶段更新: ${phase}`);
  }

  function completeCreation() {
    isCreating.value = false;
    creationPhase.value = 'completed';
    creationError.value = null;
    console.log('[创世神殿] 角色创建完成');
  }

  function failCreation(errorMsg: string) {
    isCreating.value = false;
    creationPhase.value = 'failed';
    creationError.value = errorMsg;
    console.log(`[创世神殿] 角色创建失败: ${errorMsg}`);
  }

  function resetCreationState() {
    isCreating.value = false;
    creationPhase.value = 'idle';
    creationError.value = null;
    console.log('[创世神殿] 重置创建状态');
  }

  return {
    isLoading, error, creationData, characterPayload, characterExtras, currentStep, initialGameMessage, useStreamingStart, generateMode, splitResponseGeneration, reviewOpeningText,
    // 创建流程状态
    isCreating, creationPhase, creationError,
    gameDifficulty, currentDifficultyPrompt, // 难度配置
    totalSteps, attributes, innateAttributes, originAttributeModifiers, traitAttributeModifiers, selectedWorld, currentWorldGenre, selectedTalentTier, selectedOrigin, selectedSpiritRoot, selectedTalents, remainingTalentPoints, totalTalentCost, selectedRealm, realmCost, TOTAL_TALENT_POINTS, effectiveTalentTier,
    // 开局世界地图（第 2 步「勘定山河」）
    selectedWorldMapId, selectedWorldMap, selectWorldMap,
    selectedBirthPlace, setBirthPlace,
    lastRealmChoice, rememberRealmChoice,
    // 创角扩展选择
    selectedIdentity, selectedExtraTraits, isCustomCompanionSelected, isCustomCompanionReady,
    identityPointAdjustment, extrasCost, traitCost, companionCost, selectedTraitTalents,
    availableIdentities, customIdentityList, addCustomIdentity, editCustomIdentity, deleteCustomIdentity, loadCustomIdentities,
    // 开局方案（最后一页存 / 第一页取）
    openingSnapshots, refreshOpeningSnapshots, captureOpeningSnapshot, applyOpeningSnapshot, removeOpeningSnapshot,
    initializeStore, addWorld, addTalentTier, addOrigin, addSpiritRoot, addTalent, addGeneratedData,
    removeWorld, removeTalentTier, removeOrigin, removeSpiritRoot, removeTalent, // 导出删除函数
    updateWorld, updateTalentTier, updateOrigin, updateSpiritRoot, updateTalent, getItemById, // 导出编辑函数
    selectWorld, selectTalentTier, selectOrigin, selectSpiritRoot, setElementPoints, toggleTalent, setAttribute,
    selectIdentity, toggleTrait, setTraits, clearTraits, drawRandomTraits, selectCompanion, updateCustomCompanion, resetExtras,
    resetCharacter, nextStep, prevStep, goToStep, setInitialGameMessage,
    resetOnExit, persistCustomData,
    setAIGeneratedSpiritRoot,
    setAIGeneratedOrigin,
    // 创建流程状态管理函数
    startCreation, setCreationPhase, completeCreation, failCreation, resetCreationState,
  };
});
