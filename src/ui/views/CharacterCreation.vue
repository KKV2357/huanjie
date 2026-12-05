<template>
  <div class="creation-container">
    <div class="creation-stage">
      <div class="creation-shell">
        <!-- 顶栏：身份、进度与工具。原来标题、点数与四卷页签占了近三分之一的屏，收成一行 -->
        <header class="shell-head">
          <div class="head-id">
            <div class="head-text">
              <h1 class="head-title">{{ $t('命格天定') }}</h1>
              <p class="head-sub">
                <span class="head-step-no">{{ currentStepIndex + 1 }}/{{ STEPS.length }}</span>
                <span class="head-step-name">{{ $t(STEPS[currentStepIndex].label) }}</span>
              </p>
            </div>
          </div>

          <div class="head-tools">
            <span class="points-chip" :class="{ low: store.remainingTalentPoints < 0 }">
              <span class="points-label">{{ $t('天道点') }}</span>
              <b class="points-value">{{ store.remainingTalentPoints }}</b>
              <span class="points-total">/ {{ store.TOTAL_TALENT_POINTS }}</span>
            </span>
            <div class="preset-tools">
              <StorePreSeting
                variant="compact"
                size="small"
                :current-step="store.currentStep"
                :total-steps="store.totalSteps"
                :character-data="characterDataForPreset"
                @store-completed="onStoreCompleted"
              />
              <LoadingPreSeting variant="compact" size="small" @load-completed="onLoadCompleted" />
              <DataClearButtons variant="horizontal" size="small" @data-cleared="onDataCleared" />
            </div>
          </div>
        </header>

        <!-- 主体：左侧步骤导航，中间当前一步，右侧命格总览 -->
        <div class="shell-body">
          <nav class="step-rail" :aria-label="$t('创角步骤')">
            <section v-for="group in STEP_GROUPS" :key="group.key" class="rail-group">
              <h2 class="rail-group-title">{{ $t(group.label) }}</h2>
              <ul class="rail-list">
                <li v-for="n in group.steps" :key="n">
                  <button
                    type="button"
                    class="rail-item"
                    :class="{ active: n === store.currentStep, done: isStepDone(n) }"
                    :disabled="store.isCreating"
                    :aria-current="n === store.currentStep ? 'step' : undefined"
                    @click="goStep(n)"
                  >
                    <span class="rail-num">{{ STEPS[n - 1].numeral }}</span>
                    <span class="rail-name">{{ $t(STEPS[n - 1].label) }}</span>
                    <Check v-if="isStepDone(n)" :size="13" class="rail-check" />
                  </button>
                </li>
              </ul>
            </section>
          </nav>

          <main class="step-stage">
            <transition name="fade-step" mode="out-in">
              <div :key="store.currentStep" class="step-pane">
                <Step1_WorldSelection v-if="store.currentStep === 1" />
                <Step_WorldMapSelection v-else-if="store.currentStep === 2" />
                <Step4_SpiritRootSelection v-else-if="store.currentStep === 3" />
                <Step3_OriginSelection v-else-if="store.currentStep === 4" />
                <Step_IdentitySelection v-else-if="store.currentStep === 5" />
                <Step_TraitSelection v-else-if="store.currentStep === 6" />
                <Step_CompanionSelection v-else-if="store.currentStep === 7" />
                <Step6_AttributeAllocation v-else-if="store.currentStep === 8" />
                <Step7_Preview v-else />
              </div>
            </transition>
          </main>

          <aside class="mirror" :aria-label="$t('命格总览')">
            <h2 class="mirror-title">{{ $t('命格总览') }}</h2>
            <dl class="mirror-kv">
              <div v-for="row in summaryRows" :key="row.key" class="mirror-row">
                <dt>{{ $t(row.label) }}</dt>
                <dd :class="{ empty: !row.value }">{{ row.value || $t('未定') }}</dd>
              </div>
            </dl>

            <h3 class="mirror-sub">{{ $t('先天八司') }}</h3>
            <ul class="mirror-attrs">
              <li v-for="attr in attributeRows" :key="attr.key">
                <span>{{ $t(attr.label) }}</span>
                <b>{{ attr.value }}<em v-if="attr.bonus" class="mirror-attr-bonus">+{{ attr.bonus }}</em></b>
              </li>
            </ul>

            <p class="mirror-hint">{{ $t('左侧可随时回到任一步修改，右侧会实时跟着变') }}</p>
          </aside>
        </div>

        <!-- 底部操作栏 -->
        <footer class="shell-foot">
          <button type="button" class="cc-btn foot-back" @click="handleBack">
            <ArrowLeft :size="15" />
            <span>{{ store.currentStep === 1 ? $t('返回道途') : $t('上一步') }}</span>
          </button>

          <div class="foot-progress" aria-hidden="true">
            <span class="foot-bar"><b :style="{ width: progressPct + '%' }"></b></span>
            <span class="foot-text">{{ $t('进度') }} {{ currentStepIndex + 1 }}/{{ STEPS.length }}</span>
          </div>

          <button
            type="button"
            class="cc-btn primary foot-next"
            :disabled="isNextBlocked"
            @click="handleNext"
          >
            <template v-if="store.currentStep === STEPS.length">
              <Sparkles :size="15" />
              <span>{{ $t('开启幻界') }}</span>
            </template>
            <template v-else>
              <span>{{ $t('下一步') }}</span>
              <ArrowRight :size="15" />
            </template>
          </button>
        </footer>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import DataClearButtons from '@/ui/components/common/DataClearButtons.vue';
import StorePreSeting from '@/ui/components/common/StorePreSeting.vue';
import LoadingPreSeting from '@/ui/components/common/LoadingPreSeting.vue';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import Step1_WorldSelection from '@/ui/components/character-creation/Step1_WorldSelection.vue'
import Step_WorldMapSelection from '@/ui/components/character-creation/Step_WorldMapSelection.vue'
import Step3_OriginSelection from '@/ui/components/character-creation/Step3_OriginSelection.vue'
import Step4_SpiritRootSelection from '@/ui/components/character-creation/Step4_SpiritRootSelection.vue'
import Step6_AttributeAllocation from '@/ui/components/character-creation/Step6_AttributeAllocation.vue'
import Step_IdentitySelection from '@/ui/components/character-creation/Step_IdentitySelection.vue'
import Step_TraitSelection from '@/ui/components/character-creation/Step_TraitSelection.vue'
import Step_CompanionSelection from '@/ui/components/character-creation/Step_CompanionSelection.vue'
import Step7_Preview from '@/ui/components/character-creation/Step7_Preview.vue'
import { ArrowLeft, ArrowRight, Sparkles, Check } from 'lucide-vue-next';
import '@/ui/styles/creation-theme.css';
import '@/ui/styles/creation-extras.css';
import { toast } from '@/shared/utils/toast'
import { onMounted, onUnmounted, computed, nextTick } from 'vue';
import { getCurrentCharacterName } from '@/engine/ai/tavern';
import type { CharacterPreset } from '@/engine/ai/presetManager';
import { createDefaultExtras, pruneExtrasForGenre, type CreationExtras } from '@/shared/data/creationExtras';
import { practiceElements, clampPoints, type ElementPoints } from '@/shared/data/spiritRoots';
import { DEFAULT_REALM_LABEL } from '@/shared/data/realmOptions';
import { MORTAL_LIFESPAN_MAX, lifespanBonusOf } from '@/shared/constants/lifespan';
import { lateFieldsHint } from '@/platform/storage/legacyRestoreHint';
import { stripInnateBonuses, mergeAttributeModifiers } from '@/engine/rules/character/presetAttributes';


const props = defineProps<{
  onBack: () => void;
}>();

const emit = defineEmits<{
  (e: 'creation-complete', payload: { error?: unknown; [key: string]: unknown }): void; // 允许传递错误对象
}>()
const store = useCharacterCreationStore();

type PresetGender = NonNullable<CharacterPreset['data']['gender']>;

function normalizeGender(value: unknown): CharacterPreset['data']['gender'] {
  if (value === '双性') return '扶他';
  if (value === '男' || value === '女' || value === '扶他' || value === '伪娘' || value === '其他') return value satisfies PresetGender;
  return undefined;
}

onMounted(async () => {
  // 初始化创世神殿：载入本地预设与玩家自建数据
  await store.initializeStore();

  console.log('【角色创建】当前数据量: 世界', store.creationData.worlds.length,
    '天赋', store.creationData.talents.length);

  // 角色名自动从酒馆角色卡取，取不到用默认值
  try {
    const tavernCharacterName = await getCurrentCharacterName();
    if (tavernCharacterName) {
      console.log('【角色创建】成功获取酒馆角色卡名字:', tavernCharacterName);
      store.characterPayload.character_name = tavernCharacterName;
    } else {
      console.log('【角色创建】无法获取酒馆角色卡名字，使用默认值');
      store.characterPayload.character_name = '无名者';
    }
  } catch (error) {
    console.error('【角色创建】获取角色名字时出错:', error);
    store.characterPayload.character_name = '无名者';
  }
});

onUnmounted(() => {
  store.resetOnExit();
});

/**
 * 创角步骤表（唯一事实源）
 *
 * 为什么改成「一步一屏」而不是原来的「四卷竖排」：
 *   旧版把 5 个步骤组件叠在同一个滚动列里（诸天问道 → 勘定山河 → 测灵问境 →
 *   转世因果 → 命格天成），用户滚到一半既不知道自己走到第几步，也没法跳回上一步；
 *   而 store 里本来就是 10 个扁平步骤（currentStep 1..10），视图这层分组等于自己
 *   造了一套和 store 不一致的导航。
 *   现在视图直接以 store.currentStep 为准：左栏列出十步、中栏只渲染当前一步、
 *   右栏是实时命格总览。
 */
interface CreationStep {
  /** 与 store.currentStep 同一套编号（1..9） */
  n: number;
  /** 所属卷（左栏分组标题） */
  group: 'info' | 'standing' | 'company' | 'fate' | 'confirm';
  label: string;
  /** 中文数字序号，左栏显示 */
  numeral: string;
}

// 先天八司从第 5 步挪到倒数第二步（第 8 步）：先定身份、词条、伙伴，
// 最后在看清所有点数开销后再分配八司。第 7 步伙伴 = 倒数第三步，第 9 步预览不变。
const STEPS: CreationStep[] = [
  { n: 1, group: 'info', label: '诸天问道', numeral: '壹' },
  { n: 2, group: 'info', label: '勘定山河', numeral: '贰' },
  { n: 3, group: 'info', label: '测灵问境', numeral: '叁' },
  { n: 4, group: 'info', label: '转世因果', numeral: '肆' },
  { n: 5, group: 'standing', label: '定身立命', numeral: '伍' },
  { n: 6, group: 'standing', label: '命格词条', numeral: '陆' },
  { n: 7, group: 'company', label: '同道伙伴', numeral: '柒' },
  { n: 8, group: 'fate', label: '命格天成', numeral: '捌' },
  { n: 9, group: 'confirm', label: '窥天算命', numeral: '玖' },
];

const STEP_GROUPS = [
  { key: 'info' as const, label: '信息 / 出身', steps: [1, 2, 3, 4] },
  { key: 'standing' as const, label: '立身 / 词条', steps: [5, 6] },
  { key: 'company' as const, label: '伙伴', steps: [7] },
  { key: 'fate' as const, label: '命格 / 属性', steps: [8] },
  { key: 'confirm' as const, label: '确认', steps: [9] },
];

/** 当前步骤下标（0 基），给进度条和「第几步」用 */
const currentStepIndex = computed(() => Math.min(Math.max(store.currentStep, 1), STEPS.length) - 1);

const progressPct = computed(() => ((currentStepIndex.value + 1) / STEPS.length) * 100);

/**
 * 每个步骤「是否已定」：只做提示，不做拦截 —— 创角允许随时回改，
 * 真正的校验集中在「下一步」按钮的禁用条件和 createCharacter()。
 */
function isStepDone(n: number): boolean {
  switch (n) {
    case 1: return Boolean(store.selectedWorld);
    case 2: return Boolean(store.selectedWorldMap);
    case 3: return Boolean(store.selectedSpiritRoot);
    // 出身默认就是「随机出身」：store 用 origin_id === null 表示它，
    // 所以这里不能用 Boolean(selectedOrigin) 判断，否则随机出身永远显示未定。
    case 4: return true;
    case 5: return Boolean(store.characterExtras.identity_id);
    case 6: return store.characterExtras.trait_ids.length > 0;
    case 7: return true;
    case 8: return store.remainingTalentPoints === 0;
    case 9: return false;
    default: return false;
  }
}

/** 左栏跳转：允许任意跳，创角参数互不依赖；正在创建时锁住 */
function goStep(n: number) {
  if (store.isCreating) return;
  store.goToStep(n);
}

/** 右栏总览用的名字（缺省统一显示「未定」，避免空白格看起来像坏了） */
const summary = computed(() => {
  const map = store.selectedWorldMap as unknown as Record<string, unknown> | null;
  return {
    world: store.selectedWorld?.name || '',
    map: String(map?.名称 ?? map?.name ?? ''),
    spiritRoot: store.selectedSpiritRoot?.name || '',
    origin: store.selectedOrigin?.name || '',
    identity: store.selectedIdentity?.name || '',
    talents: store.selectedTalents?.length ?? 0,
    traits: store.selectedExtraTraits?.length ?? 0,
    companion: store.isCustomCompanionSelected
      ? String(store.characterExtras.custom_companion?.name || '')
      : '',
  };
});

const summaryRows = computed(() => [
  { key: 'world', label: '世界', value: summary.value.world },
  { key: 'map', label: '开局地图', value: summary.value.map },
  { key: 'spiritRoot', label: '灵根', value: summary.value.spiritRoot },
  { key: 'origin', label: '出身', value: summary.value.origin },
  { key: 'identity', label: '身份', value: summary.value.identity },
  { key: 'traits', label: '词条', value: summary.value.traits ? `${summary.value.traits} 条` : '' },
  { key: 'companion', label: '同道', value: summary.value.companion },
]);

/** 先天八司（八项）：右栏用两列小数字展示，比折线图省地方 */
const ATTR_ROWS = [
  { key: 'vitality', label: '气血' },
  { key: 'physique', label: '体魄' },
  { key: 'spirituality', label: '灵性' },
  { key: 'temperament', label: '精神' },
  { key: 'agility', label: '身法' },
  { key: 'comprehension', label: '悟性' },
  { key: 'fortune', label: '气运' },
  { key: 'charm', label: '魅力' },
] as const;

/**
 * 右侧栏的先天八司。
 * 用 innateAttributes（含出身/词条加成）而不是 attributes，否则会和预览页卡片
 * 显示成两个不同的数：侧栏 10、正页 15+5，玩家会以为哪里算错了。
 * 加成部分用小字标出来，说明这 15 里有 5 不是自己分的。
 */
const attributeRows = computed(() =>
  ATTR_ROWS.map((row) => ({
    ...row,
    value: Number(store.innateAttributes[row.key] ?? 0),
    bonus:
      (Number((store.originAttributeModifiers as Record<string, number> | undefined)?.[row.key]) || 0) +
      (Number((store.traitAttributeModifiers as Record<string, number> | undefined)?.[row.key]) || 0),
  }))
);

const isNextBlocked = computed(
  () => store.isCreating || isNextDisabled.value || (currentStepIndex.value === STEPS.length - 1 && store.remainingTalentPoints < 0)
);

const characterDataForPreset = computed(() => ({
  // 基础信息
  character_name: store.characterPayload.character_name,
  gender: store.characterPayload.gender,
  race: store.characterPayload.race,
  current_age: store.characterPayload.current_age,

  // 创角选择（完整对象）
  world: store.selectedWorld,
  worldMapId: store.selectedWorldMapId,
  talentTier: store.effectiveTalentTier,
  origin: store.selectedOrigin,
  spiritRoot: store.selectedSpiritRoot,
  talents: store.selectedTalents,

  // 创角扩展选择
  extras: {
    identity_id: store.characterExtras.identity_id,
    trait_ids: [...store.characterExtras.trait_ids],
    companion_id: store.characterExtras.companion_id,
    custom_companion: { ...store.characterExtras.custom_companion },
    custom_identities: store.customIdentityList.map(i => ({ ...i })),
  },

  // 先天八司
  baseAttributes: {
    vitality: store.attributes.vitality,
    physique: store.attributes.physique,
    agility: store.attributes.agility,
    spirituality: store.attributes.spirituality,
    comprehension: store.attributes.comprehension,
    fortune: store.attributes.fortune,
    charm: store.attributes.charm,
    temperament: store.attributes.temperament,
  }
}))

const handleBack = () => {
  if (store.currentStep > 1) {
    store.goToStep(store.currentStep - 1);
  } else {
    props.onBack();
  }
}

/**
 * 逐步校验：只挡「当前这一步没做完就往下走」这一种情况。
 * 世界与地图是后面所有推演的前提，必须最先定；其余步骤允许跳着改、最后统一在预览页确认。
 */
const isNextDisabled = computed(() => {
  if (store.currentStep === 1 && !store.selectedWorld) return true;
  if (store.currentStep === 2 && !store.selectedWorldMap) return true;
  if (store.currentStep === 3 && !store.selectedSpiritRoot) return true;
  // 第 4 步不设限：「随机出身」在 store 里就是 origin_id === null，
  // 用 !store.selectedOrigin 判断会把它当成「还没选」，选随机后就永远进不了下一步。
  // 出身本身没有空值语义 —— null 即随机，是合法选择。
  return false;
})

async function handleNext(event?: Event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  if (store.currentStep < STEPS.length) {
    store.goToStep(store.currentStep + 1);
  } else {
    // 最后一步：创建角色
    await createCharacter()
  }
}

async function createCharacter() {
  console.log('[DEBUG] createCharacter 开始执行');
  console.log('[DEBUG] store.isCreating:', store.isCreating);

  if (store.isCreating) {
    console.warn('[CharacterCreation.vue] 角色创建已在进行中，忽略重复请求');
    return;
  }
  console.log('[CharacterCreation.vue] createCharacter() called.');

  // 1. 统一数据校验
  console.log('[DEBUG] 开始数据校验');
  console.log('[DEBUG] 角色名:', store.characterPayload.character_name);
  console.log('[DEBUG] 选中的世界:', store.selectedWorld);
  console.log('[DEBUG] 选中的天资:', store.selectedTalentTier);
  console.log('[DEBUG] 选中的出身:', store.selectedOrigin);
  console.log('[DEBUG] 选中的灵根:', store.selectedSpiritRoot);

  // 角色名自动获取，如果为空则使用默认值
  if (!store.characterPayload.character_name) {
    console.log('[DEBUG] 角色名为空，使用默认值');
    store.characterPayload.character_name = '修士';
  }
  if (!store.selectedWorld) {
    console.log('[DEBUG] 验证失败：缺少必需选择项');
    toast.error('创建数据不完整，请先选择世界');
    return;
  }

  // 开局必须带图：没有世界地图，存档里的「世界.信息」只剩一个占位落脚点，
  // 地图页会是空白、AI 写出来的地点也无处落坐标。
  if (!store.selectedWorldMap) {
    toast.error('还没有选定开局世界地图，请回到「勘定山河」选一张图再开局。');
    store.goToStep(2);
    return;
  }

  // 出身和灵根可以为空（表示随机选择）
  console.log('[DEBUG] selectedOrigin:', store.selectedOrigin, '(可为空，表示随机出生)');
  console.log('[DEBUG] selectedSpiritRoot:', store.selectedSpiritRoot, '(可为空，表示随机灵根)');

  // 天道点不得透支：身份扣点、境界消耗、词条/伙伴叠加后仍可能为负，
  // 之前只在预览页提示，实际上仍能开局，这里补一道硬校验。
  if (store.remainingTalentPoints < 0) {
    toast.error(`天道点已透支 ${Math.abs(store.remainingTalentPoints)} 点，请返回前面步骤撤销部分选择后再开局。`);
    return;
  }

  // 凡人规则硬校验：五行没有任何一项 ≥10 点（无灵根）时，固定为凡人，无法选择其他境界。
  const mortalRootPoints = store.characterPayload.五行点数;
  if (
    store.characterPayload.realm !== DEFAULT_REALM_LABEL &&
    (!mortalRootPoints || practiceElements(mortalRootPoints).length === 0)
  ) {
    toast.error('五行皆不足十点，无灵根，固定为凡人，无法选择其他境界。请回到「测灵问境」调整灵根或修为。');
    store.goToStep(3);
    return;
  }

  // 寿元硬校验：年龄必须小于该境界的寿元上限。
  // 死亡判定写的是 `年龄 >= 寿元上限`（MainGamePanel 的寿元检查），填到相等也算寿元耗尽，
  // 所以这里要求 age <= cap - 1；预览页会夹住，这一道是防绕过（改存档 / 回退步骤）。
  const lifespanCap = MORTAL_LIFESPAN_MAX + lifespanBonusOf(store.characterPayload.realm);
  if (store.characterPayload.current_age >= lifespanCap) {
    toast.error(
      `年龄 ${store.characterPayload.current_age} 岁已达到「${store.characterPayload.realm}」的寿元上限 ${lifespanCap} 岁，开局即会寿元耗尽。请回到最后一步把年龄改小。`,
    );
    store.goToStep(6);
    return;
  }

  // 开局年月日：最早 1 年 1 月 1 日；出生年由「开局年 − 年龄」反推，允许为 0 或负数
  const openingTime = store.characterPayload.开局时间;
  if (
    !openingTime ||
    !Number.isFinite(Number(openingTime.年)) ||
    Number(openingTime.年) < 1 ||
    Number(openingTime.月) < 1 ||
    Number(openingTime.月) > 12 ||
    Number(openingTime.日) < 1 ||
    Number(openingTime.日) > 30
  ) {
    toast.error('开局日期不合规：最早为 1 年 1 月 1 日，月份 1~12、日 1~30。请回到最后一步调整。');
    store.goToStep(6);
    return;
  }

  // 进入创建流程后锁定按钮，防止重复点击/重复请求
  store.startCreation();
  console.log('[DEBUG] 数据校验通过，开始创建角色');

  try {
    // 2. 角色名由酒馆助手的角色管理功能编辑，此处不同步

    // 3. 角色基础信息由 characterStore.createCharacter 用创角 store 组装（此处不再重复构造）

    // 4. 构造完整的创建载荷并发射creation-complete事件
    const creationPayload = {
      charId: `char_${Date.now()}`,
      characterName: store.characterPayload.character_name,
      world: store.selectedWorld,
      // 开局地图：把库里选中的那张图带上，初始化时直接铺成 世界.信息
      worldMapId: store.selectedWorldMapId,
      // 开局出生点：首幕正文据此落点（大陆 / 势力 / 具体地点）
      birthPlace: store.selectedBirthPlace,
      talentTier: store.effectiveTalentTier,
      origin: store.selectedOrigin,
      spiritRoot: store.selectedSpiritRoot,
      talents: store.selectedTalents,
      baseAttributes: {
        vitality: store.innateAttributes.vitality,
        physique: store.innateAttributes.physique,
        agility: store.innateAttributes.agility,
        spirituality: store.innateAttributes.spirituality,
        comprehension: store.innateAttributes.comprehension,
        fortune: store.innateAttributes.fortune,
        charm: store.innateAttributes.charm,
        temperament: store.innateAttributes.temperament,
      },
      age: store.characterPayload.current_age,
      gender: store.characterPayload.gender,
      race: store.characterPayload.race, // 添加种族字段
      realm: store.characterPayload.realm,
      appearance: store.characterPayload.appearance,
      personality: store.characterPayload.personality,
      openingScene: store.characterPayload.openingScene,
      openingBackground: store.characterPayload.openingBackground,
      // 开局时间：玩家自定的仙道历年月日，出生年由它与年龄反推
      openingTime: { ...store.characterPayload.开局时间 },
      // 创角扩展：身份 / 特质词条 / 伙伴
      identity: store.selectedIdentity,
      traits: store.selectedExtraTraits,
      customCompanion: store.isCustomCompanionSelected
        ? { ...store.characterExtras.custom_companion }
        : null,
    };

    console.log('[角色创建] 当前选择的开局年龄:', store.characterPayload.current_age);
    console.log('[角色创建] 当前选择的种族:', store.characterPayload.race);
    console.log('发射creation-complete事件，载荷:', creationPayload);

    // 发射事件让App.vue处理创建逻辑
    emit('creation-complete', creationPayload);

  } catch (error: unknown) {
    console.error('创建角色时发生严重错误:', error);
    // 重置状态
    store.failCreation(error instanceof Error ? error.message : '未知错误');
    // 错误现在由App.vue统一处理，这里只记录日志并重新抛出，以便App.vue捕获
    emit('creation-complete', { error: error }); // 发射一个带错误的事件
  }
  // 注意：成功情况下不在这里重置状态，因为需要等待App.vue处理完成后再重置
}

// 处理数据清除完成事件
function onDataCleared(type: string, count: number) {
  console.log('[角色创建] 数据清除完成:', { type, count });
  // 清除数据后可能需要重置当前选择
  if (count > 0) {
    // 如果清除的数据包含当前选中的项目，重置选择
    store.resetCharacter();
  }
}

// 处理存储预设完成事件
async function onStoreCompleted(result: { success: boolean; message: string; presetData?: { name?: unknown; description?: unknown } }) {
  console.log('[角色创建] 存储预设完成:', result);
  if (result.success && result.presetData) {
    try {
      const { savePreset } = await import('@/engine/ai/presetManager');
      
      const presetName = typeof result.presetData.name === 'string' ? result.presetData.name : '未命名预设';
      const presetDescription = typeof result.presetData.description === 'string' ? result.presetData.description : '';

      // 构造预设数据
      const presetData: Omit<CharacterPreset, 'id' | 'savedAt'> = {
        name: presetName,
        description: presetDescription,
        data: {
          character_name: store.characterPayload.character_name,
          gender: normalizeGender(store.characterPayload.gender),
          race: store.characterPayload.race,
          current_age: store.characterPayload.current_age,
          world: store.selectedWorld ?? null,
          worldMapId: store.selectedWorldMapId || undefined,
          talentTier: store.effectiveTalentTier ?? null,
          origin: store.selectedOrigin ?? null,
          spiritRoot: store.selectedSpiritRoot ?? null,
          talents: store.selectedTalents ?? [],
          extras: {
            identity_id: store.characterExtras.identity_id,
            trait_ids: [...store.characterExtras.trait_ids],
            companion_id: store.characterExtras.companion_id,
            custom_companion: { ...store.characterExtras.custom_companion },
            custom_identities: store.customIdentityList.map(i => ({ ...i })),
          },
          // 存「玩家自己分配的值」而不是 innateAttributes。
          // innateAttributes 已经把出身与词条的属性加成折进去了（见 store 里的定义），
          // 存它再当分配值读回来，等于加成算两次：玩家每次读预设都会多扣一遍点数。
          baseAttributes: {
            vitality: store.attributes.vitality,
            physique: store.attributes.physique,
            agility: store.attributes.agility,
            spirituality: store.attributes.spirituality,
            comprehension: store.attributes.comprehension,
            fortune: store.attributes.fortune,
            charm: store.attributes.charm,
            temperament: store.attributes.temperament,
          },
          attributeBasis: 'allocated',
          // 最后一页的开局设定：不存这几项，载入后「改两个字再来一次」就变成重填一遍
          appearance: store.characterPayload.appearance,
          personality: store.characterPayload.personality,
          openingScene: store.characterPayload.openingScene,
          openingBackground: store.characterPayload.openingBackground,
          realm: store.characterPayload.realm,
          elementPoints: store.characterPayload.五行点数 ? { ...store.characterPayload.五行点数 } : null,
          birthPlace: store.selectedBirthPlace ? { ...store.selectedBirthPlace } : null,
          useStreamingStart: store.useStreamingStart,
          splitResponseGeneration: store.splitResponseGeneration,
          reviewOpeningText: store.reviewOpeningText,
        }
      };
      
      // 保存到 IndexedDB
      const presetId = await savePreset(presetData);
      console.log('[角色创建] 预设已保存到 IndexedDB, ID:', presetId);
      toast.success('预设已保存');
    } catch (error) {
      console.error('[角色创建] 保存预设到 IndexedDB 失败:', error);
      toast.error('预设保存失败');
    }
  }
}

// 处理加载预设完成事件
async function onLoadCompleted(result: { success: boolean; message: string; presetData?: CharacterPreset }) {
  console.log('[角色创建] 加载预设完成:', result);
  
  if (!result.success) {
    toast.error(result.message);
    return;
  }

  if (!result.presetData) {
    console.warn('[角色创建] 预设数据为空');
    toast.error('预设数据无效');
    return;
  }

  console.log('[角色创建] 准备使用预设数据创建角色:', result.presetData);
  
  // 使用预设数据恢复store状态
  try {
    const presetData = result.presetData.data;

    // 1. 查找对象
    const world = store.creationData.worlds.find(w => w.name === presetData.world?.name);
    const talentTier = store.creationData.talentTiers.find(t => t.name === presetData.talentTier?.name);
    const origin = store.creationData.origins.find(o => o.name === presetData.origin?.name);
    const spiritRoot = store.creationData.spiritRoots.find(s => s.name === presetData.spiritRoot?.name);
    
    // 2. 显式注解类型来解决 TypeScript 推断问题
    const worldId: number | '' = world ? world.id : '';
    const talentTierId: number | '' = talentTier ? talentTier.id : '';

    const talentIds = (presetData.talents && Array.isArray(presetData.talents))
      ? presetData.talents
          .map((presetTalent: any) => store.creationData.talents.find(t => t.name === presetTalent.name)?.id)
          // 显式为 'id' 参数添加类型注解
          .filter((id: number | undefined): id is number => id !== undefined)
      : [];

    // 3. 构建新的 payload 对象
    const newPayload = {
      ...store.characterPayload,
      character_name: presetData.character_name || '无名者',
      gender: presetData.gender || '男',
      race: presetData.race || '人族',
      current_age: presetData.current_age ?? 16,
      world_id: worldId,
      talent_tier_id: talentTierId,
      origin_id: origin ? origin.id : null,
      spirit_root_id: spiritRoot ? spiritRoot.id : null,
      // 预设里存了玩家自己分配的五行点数就用它；老预设没有这个字段，回落到灵根自带的那份
      五行点数: (presetData.elementPoints as ElementPoints | null | undefined)
        ?? (spiritRoot?.五行点数 ? clampPoints(spiritRoot.五行点数 as ElementPoints) : null),
      realm: presetData.realm || DEFAULT_REALM_LABEL,
      selected_talent_ids: talentIds,
      vitality: presetData.baseAttributes?.vitality ?? 0,
      physique: presetData.baseAttributes?.physique ?? 0,
      agility: presetData.baseAttributes?.agility ?? 0,
      spirituality: presetData.baseAttributes?.spirituality ?? 0,
      comprehension: presetData.baseAttributes?.comprehension ?? 0,
      fortune: presetData.baseAttributes?.fortune ?? 0,
      charm: presetData.baseAttributes?.charm ?? 0,
      temperament: presetData.baseAttributes?.temperament ?? 0,
      // 最后一页的开局设定，老预设缺省为空
      appearance: presetData.appearance ?? '',
      personality: presetData.personality ?? '',
      openingScene: presetData.openingScene ?? '',
      openingBackground: presetData.openingBackground ?? '',
    };

    // 4. 一次性更新整个 payload
    store.characterPayload = newPayload;

    // 4.1 恢复创角扩展选择（兼容不含 extras 的旧预设）
    const savedExtras = presetData.extras as Partial<CreationExtras> | undefined;
    if (savedExtras) {
      const defaults = createDefaultExtras();
      // 先重建自建身份，保证 identity_id 能被 findIdentity 解析
      store.loadCustomIdentities(savedExtras.custom_identities);
      store.characterExtras = {
        identity_id: savedExtras.identity_id ?? defaults.identity_id,
        trait_ids: Array.isArray(savedExtras.trait_ids) ? [...savedExtras.trait_ids] : [],
        companion_id: savedExtras.companion_id ?? null,
        custom_companion: { ...defaults.custom_companion, ...(savedExtras.custom_companion ?? {}) },
        custom_identities: store.customIdentityList.map(i => ({ ...i })),
      };
      // 预设可能建立于另一类世界观，按当前所选世界剔除串味内容
      store.characterExtras = pruneExtrasForGenre(store.characterExtras, store.currentWorldGenre);
    }

    // 4.1b 旧预设兼容：把 innate 层级的属性换算回「玩家分配」层级
    //
    // 2026-11-25 之前保存的预设，baseAttributes 存的是 innateAttributes ——
    // 也就是「分配值 + 出身加成 + 词条加成」的最终值。直接当分配值回填，
    // 出身与词条的加成就被算了两次，玩家看到的现象是「保存时正好 200 点，
    // 每次读取都多扣 10 点」。新预设带 attributeBasis: 'allocated'，跳过这段。
    const attributeBasis = (presetData as { attributeBasis?: 'allocated' | 'innate' }).attributeBasis;
    if (attributeBasis !== 'allocated' && presetData.baseAttributes) {
      // 此刻 payload 的 origin_id / spirit_root_id 和 extras 都已就位，
      // 两个修正表能算出正确值；pruneExtrasForGenre 剔掉的词条也不会再被计入。
      const bonus = mergeAttributeModifiers(store.originAttributeModifiers, store.traitAttributeModifiers);
      const { attrs, detail } = stripInnateBonuses(
        store.characterPayload as unknown as Record<string, number>,
        bonus,
      );
      if (detail.length) {
        store.characterPayload = { ...store.characterPayload, ...attrs };
        console.log('[角色创建] 旧预设属性已剥离出身/词条加成:', detail.join('，'));
      }
    }

    // 4.2 恢复开局地图：旧预设没有这个字段，或那张图已被删掉，都回到第 2 步补选
    store.selectWorldMap(presetData.worldMapId ?? '');
    // 先换图再落出生点：换图会清空出生点
    store.setBirthPlace(presetData.birthPlace ?? null);
    if (typeof presetData.useStreamingStart === 'boolean') store.useStreamingStart = presetData.useStreamingStart;
    if (typeof presetData.splitResponseGeneration === 'boolean') store.splitResponseGeneration = presetData.splitResponseGeneration;
    if (typeof presetData.reviewOpeningText === 'boolean') store.reviewOpeningText = presetData.reviewOpeningText;

    console.log('[角色创建] 预设数据已原子性恢复, 新的Payload:', newPayload);

    // 5. 验证恢复后的状态
    await nextTick();

    if (!store.selectedWorld || !store.selectedTalentTier) {
      console.error('[角色创建] 预设恢复后检查失败，核心数据缺失。');
      toast.error('预设数据不完整或已失效，请重新选择。');
      store.currentStep = 1;
      return;
    }

    if (!store.selectedWorldMap) {
      toast.warning('这份预设没有可用的世界地图，请在「勘定山河」选一张图再开局。');
      store.currentStep = 2;
      return;
    }

    // 7. 只回填，不替玩家开局
    //  原先这里恢复完直接 createCharacter()，等于「一套预设只能用一次」：
    //  想改个道号、换个开局场景再试一次，都只能重新填一遍。
    //  现在停在最后一页等玩家确认，改完自己点「开启幻界」。
    store.currentStep = store.totalSteps;
    await nextTick();
    toast.success('预设已载入，可逐项调整后再开局');

    // 老预设里压根没有这三项（保存侧是 R113 才补的），空着不是载入失败，
    // 得让玩家知道「补填一次、再存一次」就带上了，别以为自己填的丢了。
    const legacyHint = lateFieldsHint(presetData);
    if (legacyHint) {
      setTimeout(() => toast.warning(legacyHint, { duration: 6000 }), 400);
    }

  } catch (error) {
    console.error('[角色创建] 使用预设数据失败:', error);
    toast.error('预设数据处理失败');
  }
}
</script>

<style>
/* Step transition animation */
.fade-step-enter-active,
.fade-step-leave-active {
  transition: opacity 0.3s ease;
}

.fade-step-enter-from,
.fade-step-leave-to {
  opacity: 0;
}
</style>


<style scoped>
/* ============================================================
   创角外壳 · 白瓷版
   ------------------------------------------------------------
   三区布局：左「十步导航」/ 中「当前一步」/ 右「命格总览」，底部一条操作栏。
   所有颜色取 white-ui.css 的 --ui-* 令牌；内部各步骤组件仍读 --cc-*，
   由 .creation-container 继承同一套中性色，不需要各自改样式。
   ============================================================ */
.creation-container {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 1.25rem;
  box-sizing: border-box;
  background: var(--ui-bg, #fff);
  color: var(--ui-fg, #0a0a0a);
  font-family: var(--ui-font, sans-serif);
}

.creation-stage {
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 0.9rem;
  width: min(1320px, 100%);
  height: min(calc(var(--app-vh) * 0.94), 1000px);
}

/* 一张卡片包住三区 + 底部栏：不再是一整块长滚动 */
.creation-shell {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-line, #ececec);
  border-radius: var(--ui-radius-lg, 14px);
  background: var(--ui-bg, #fff);
  box-shadow: var(--ui-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.04));
}

/* ---------- 顶栏 ---------- */
.shell-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-shrink: 0;
  padding: 0.75rem 1.1rem;
  border-bottom: 1px solid var(--ui-line, #ececec);
}

.head-id {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 0.7rem;
  min-width: 0;
}

.head-text {
  min-width: 0;
}

.head-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
  white-space: nowrap;
}

.head-sub {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0.15rem 0 0;
  font-size: 11.5px;
  line-height: 1.2;
  color: var(--ui-fg-3, #7a7a7a);
  white-space: nowrap;
}

.head-step-no {
  color: var(--ui-fg-4, #a3a3a3);
  font-variant-numeric: tabular-nums;
}

/* 顶栏不再有进度格之后，「第几步 + 步骤名」是唯一的定位信息，这里要压得住 */
.head-step-name {
  color: var(--ui-fg, #0a0a0a);
  font-weight: 600;
  letter-spacing: 0;
}

.head-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
  min-width: 0;
  margin-left: auto;
}

.points-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 0.25rem;
  flex-shrink: 0;
  height: 26px;
  padding: 0 0.6rem;
  border: 1px solid var(--ui-line, #ececec);
  border-radius: 999px;
  background: var(--ui-bg-subtle, #fafafa);
  color: var(--ui-fg-2, #525252);
  font-size: 11.5px;
  line-height: 26px;
}

.points-value {
  color: var(--ui-fg, #0a0a0a);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.points-total {
  color: var(--ui-fg-4, #a3a3a3);
}

.points-chip.low {
  border-color: color-mix(in srgb, var(--ui-danger, #b91c1c) 30%, transparent);
  background: var(--ui-danger-soft, rgba(185, 28, 28, 0.07));
}

.points-chip.low .points-value {
  color: var(--ui-danger, #b91c1c);
}

.preset-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.3rem;
  min-width: 0;
}

/* ---------- 主体三栏 ---------- */
.shell-body {
  display: grid;
  grid-template-columns: 190px minmax(0, 1fr) 224px;
  flex: 1 1 auto;
  min-height: 0;
}

/* 左：十步导航 */
.step-rail {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 0.9rem 0.55rem 1rem 0.7rem;
  border-right: 1px solid var(--ui-line, #ececec);
}

.rail-group + .rail-group {
  margin-top: 0.85rem;
}

.rail-group-title {
  margin: 0 0 0.3rem 0.45rem;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ui-fg-4, #a3a3a3);
}

.rail-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rail-item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.46rem 0.5rem;
  border: 1px solid transparent;
  border-radius: var(--ui-radius-sm, 6px);
  background: transparent;
  color: var(--ui-fg-2, #525252);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.rail-item:hover:not(:disabled) {
  background: var(--ui-bg-subtle, #fafafa);
  color: var(--ui-fg, #0a0a0a);
}

.rail-item.active {
  border-color: var(--ui-line, #ececec);
  background: var(--ui-bg-muted, #f4f4f4);
  color: var(--ui-fg, #0a0a0a);
  font-weight: 550;
}

/* 已定的步骤：正文色压深一档，和「还没动过」的浅灰项分开，不只靠右侧对勾 */
.rail-item.done:not(.active) {
  color: var(--ui-fg, #0a0a0a);
}

.rail-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.rail-num {
  flex-shrink: 0;
  width: 1.15rem;
  /* 中文数字（贰/叁/柒）笔画多，11px 会糊成一团灰，提到 12px 并加深一档 */
  color: var(--ui-fg-3, #7a7a7a);
  font-size: 12px;
  line-height: 1.1;
}

.rail-item.active .rail-num {
  color: var(--ui-fg, #0a0a0a);
}

.rail-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rail-check {
  flex-shrink: 0;
  color: var(--ui-success, #15803d);
}

/* 中：当前一步（只渲染这一屏，内部自己滚） */
.step-stage {
  display: flex;
  min-width: 0;
  min-height: 0;
}

.step-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 1rem 1.15rem 1.25rem;
}

/* 右：命格总览 */
.mirror {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-height: 0;
  overflow-y: auto;
  padding: 0.95rem 1rem;
  border-left: 1px solid var(--ui-line, #ececec);
}

.mirror-title {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ui-fg-4, #a3a3a3);
}

.mirror-kv {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  margin: 0;
}

.mirror-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.6rem;
  font-size: 12.5px;
}

.mirror-row dt {
  flex-shrink: 0;
  color: var(--ui-fg-3, #7a7a7a);
}

.mirror-row dd {
  margin: 0;
  min-width: 0;
  color: var(--ui-fg, #0a0a0a);
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mirror-row dd.empty {
  color: var(--ui-fg-4, #a3a3a3);
}

.mirror-sub {
  margin: 0.35rem 0 0;
  padding-top: 0.7rem;
  border-top: 1px solid var(--ui-line, #ececec);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ui-fg-4, #a3a3a3);
}

.mirror-attrs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  /* 列间距要明显大于「标签-数值」间距，否则「气血 0 体魄 0」会被读成一串 */
  gap: 0.3rem 1.2rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mirror-attrs li {
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
  color: var(--ui-fg-3, #7a7a7a);
  font-size: 12px;
}

.mirror-attrs b {
  color: var(--ui-fg, #0a0a0a);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* 出身/词条加成：上标小字，不占额外一行宽度 */
.mirror-attr-bonus {
  margin-left: 1px;
  font-size: 9px;
  font-style: normal;
  font-weight: 600;
  color: var(--cc-success, #10b981);
  vertical-align: super;
}

.mirror-hint {
  margin: auto 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--ui-fg-4, #a3a3a3);
}

/* ---------- 底部操作栏 ---------- */
.shell-foot {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex-shrink: 0;
  padding: 0.65rem 1.1rem;
  border-top: 1px solid var(--ui-line, #ececec);
}

.foot-back,
.foot-next {
  min-width: 108px;
}

.foot-next {
  margin-left: auto;
}

.foot-progress {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.55rem;
  flex: 1;
  color: var(--ui-fg-4, #a3a3a3);
  font-size: 11.5px;
}

.foot-bar {
  display: block;
  width: min(180px, 20vw);
  height: 3px;
  border-radius: 999px;
  /* 轨道必须看得见：纯白底上 #f4f4f4 的轨道会消失，只省下 10% 的深色填充像一道杂线 */
  background: var(--ui-line-strong, #e2e2e2);
  overflow: hidden;
}

.foot-bar b {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--ui-solid, #171717);
  transition: width 0.28s cubic-bezier(0.2, 0, 0, 1);
}

/* 步骤切换 */
.fade-step-enter-active,
.fade-step-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.fade-step-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.fade-step-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* ---------- 窄屏：依次收起右栏、左栏，顶栏改两行 ---------- */
@media (max-width: 1180px) {
  .shell-body {
    grid-template-columns: 176px minmax(0, 1fr);
  }

  .mirror {
    display: none;
  }
}

@media (max-width: 900px) {
  .shell-head {
    flex-wrap: wrap;
    row-gap: 0.5rem;
  }

  .shell-body {
    grid-template-columns: 1fr;
  }

  .step-rail {
    display: none;
  }
}

@media (max-width: 768px) {
  .creation-container {
    padding: 0.6rem;
    padding-top: calc(0.6rem + env(safe-area-inset-top));
    padding-bottom: calc(0.6rem + env(safe-area-inset-bottom));
  }

  .creation-stage {
    height: calc(var(--app-vh) * 0.96 - 1.2rem);
  }

  /* 原先只靠 flex-wrap 硬折：三个预设按钮各占一行 + 天道点单独一行，
     顶栏被撑到 180px 左右（接近屏幕五分之一）。这里明确分成两行：
     第一行标题，第二行「天道点 + 三个按钮」，按钮三等分。 */
  .shell-head {
    flex-wrap: wrap;
    row-gap: 0.45rem;
    padding: 0.6rem 0.7rem;
  }

  .head-id {
    flex: 1 1 100%;
  }

  .head-tools {
    flex: 1 1 100%;
    width: 100%;
    gap: 0.4rem;
    margin-left: 0;
  }

  .preset-tools {
    flex: 1 1 auto;
    flex-wrap: nowrap;
    justify-content: flex-end;
    min-width: 0;
  }

  /* 三个预设按钮在窄屏均分剩余宽度，不再各自折行 */
  .preset-tools > * {
    flex: 1 1 0;
    min-width: 0;
  }

  .head-title {
    font-size: 14px;
  }

  .step-pane {
    padding: 0.75rem 0.7rem 1rem;
  }

  .shell-foot {
    position: sticky;
    bottom: 0;
    gap: 0.5rem;
    padding: 0.55rem 0.7rem;
    background: var(--ui-bg, #fff);
  }

  .foot-progress {
    display: none;
  }

  .foot-back,
  .foot-next {
    flex: 1;
    min-width: 0;
  }
}
</style>
