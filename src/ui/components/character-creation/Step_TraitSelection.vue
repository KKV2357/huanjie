<template>
  <div class="ce-container trait-step">
    <div class="ce-toolbar">
      <WorldGenreTag suffix="词条已按世界观筛选" />
      <div class="ce-search">
        <Search :size="15" class="ce-search-icon" />
        <input
          v-model="keyword"
          type="text"
          class="cc-input"
          :placeholder="$t('搜索特质词条...')"
          aria-label="搜索特质词条"
        />
      </div>
      <span class="ce-counter">
        {{ $t('已选') }} <strong>{{ store.selectedExtraTraits.length }}</strong>/{{ TRAIT_COUNT_MAX }}
      </span>
      <span class="ce-counter" :class="{ warn: store.remainingTalentPoints < 0 }">
        {{ $t('剩余') }} <strong>{{ store.remainingTalentPoints }}</strong>
      </span>
      <button type="button" class="cc-btn small" @click="handleRandomDraw">
        <Dices :size="14" />
        <span>{{ $t('随机抽取') }}</span>
      </button>
      <button type="button" class="cc-btn small" :disabled="store.selectedExtraTraits.length === 0" @click="store.clearTraits()">
        <Trash2 :size="14" />
        <span>{{ $t('清空') }}</span>
      </button>
    </div>

    <button
      type="button"
      class="ce-rules-toggle"
      :aria-expanded="rulesOpen"
      @click="rulesOpen = !rulesOpen"
    >
      <Info :size="13" />
      <span>{{ rulesOpen ? $t('收起计价规则') : $t('计价规则') }}</span>
      <ChevronDown :size="13" class="ce-rules-arrow" :class="{ open: rulesOpen }" />
    </button>

    <p v-show="rulesOpen" class="ce-hint trait-pricing">
      {{ $t('每条词条的单项属性在 ±5 以内、总属性在 ±10 以内；按先天八司属性净增减计价，消耗记「+」、返还记「-」：如「悟性+2、体魄-1」是 +1 点，「悟性+2、体魄-4」是 -2 点。气血主血量，体魄主防御与血量恢复速度，身法主移速，灵性主法力与法力回复。') }}
      {{ $t('标注「AI 生成」的，是你在别的存档里遇到过的 NPC 天赋：系统把它补全后收进了天赋库，这里可以像内置词条一样选，一样按属性净增减扣点。') }}
    </p>
    <p v-if="traitBonusText" class="ce-hint trait-effect-preview">{{ traitBonusText }}</p>

    <div class="ce-chips">
      <button
        v-for="group in groupOptions"
        :key="group"
        type="button"
        class="ce-chip"
        :class="{ active: activeGroup === group }"
        @click="activeGroup = group"
      >
        {{ groupLabel(group) }} {{ groupCount(group) }}
      </button>
      <span style="width: 0.6rem"></span>
      <button
        v-for="tier in tierOptions"
        :key="tier"
        type="button"
        class="ce-chip"
        :class="{ active: activeTier === tier }"
        @click="activeTier = tier"
      >
        {{ tier }}
      </button>
    </div>

    <div class="ce-scroll">
      <section
        v-for="tier in visibleTiers"
        :key="tier.key"
        class="ce-group"
        :style="{ '--ce-tier-color': tier.color }"
      >
        <button type="button" class="ce-group-head" @click="toggleTier(tier.key)">
          <span class="ce-group-title">{{ tier.key }}</span>
          <span class="ce-group-meta">
            {{ tierCount(tier.key) }} {{ $t('个') }} · {{ $t('按属性净增减计价') }} · {{ tier.hint }}
          </span>
          <ChevronDown :size="15" class="ce-group-arrow" :class="{ open: !collapsed.has(tier.key) }" />
        </button>
        <div v-show="!collapsed.has(tier.key)" class="ce-grid">
          <div
            v-for="trait in traitsOfTier(tier.key)"
            :key="trait.id"
            class="ce-card"
            role="checkbox"
            tabindex="0"
            :aria-checked="isSelected(trait.id)"
            :class="{
              selected: isSelected(trait.id),
              unaffordable: !isSelected(trait.id) && !canAdd(trait.cost),
            }"
            @click="handleToggle(trait)"
            @keydown.enter.prevent="handleToggle(trait)"
            @keydown.space.prevent="handleToggle(trait)"
          >
            <Check :size="15" :stroke-width="3" class="ce-check" />
            <div class="ce-card-head">
              <span class="ce-card-name">{{ trait.name }}</span>
              <span class="ce-cost" :class="{ refund: trait.cost < 0 }">{{ formatTraitCost(trait.cost) }}</span>
            </div>
            <p class="ce-card-desc">{{ trait.description }}</p>
            <p v-if="trait.effect" class="ce-card-effect">效果：{{ trait.effect }}</p>
            <div v-if="trait.bonuses.length > 0" class="ce-bonuses">
              <span
                v-for="bonus in trait.bonuses"
                :key="bonus"
                class="ce-bonus"
                :class="{ negative: bonus.includes('-') }"
              >
                {{ bonus }}
              </span>
            </div>
            <span v-if="trait.group === '扩展'" class="ce-tag" style="align-self: flex-start">{{ $t('扩展词条') }}</span>
            <span v-else-if="trait.group === 'AI'" class="ce-tag ai-tag" style="align-self: flex-start">{{ $t('AI 生成') }}</span>
          </div>
        </div>
        <div v-if="!collapsed.has(tier.key) && traitsOfTier(tier.key).length === 0" class="ce-empty">
          {{ $t('该品级下没有匹配的词条。') }}
        </div>
      </section>

      <div v-if="visibleTiers.length === 0" class="ce-empty">{{ $t('没有找到匹配的词条。') }}</div>
    </div>

    <div class="ce-summary">
      <div class="ce-summary-head">
        <span>
          {{ $t('已选词条') }}
          <b class="trait-picked-count">{{ store.selectedExtraTraits.length }}/{{ TRAIT_COUNT_MAX }}</b>
          <em>{{ $t('· 点击标签可移除') }}</em>
        </span>
        <strong>{{ traitCostLabel }}</strong>
      </div>
      <div v-if="store.selectedExtraTraits.length > 0" class="ce-summary-list">
        <button
          v-for="trait in store.selectedExtraTraits"
          :key="trait.id"
          type="button"
          class="ce-pill"
          :title="traitTooltip(trait)"
          @click="store.toggleTrait(trait.id)"
        >
          <span class="ce-pill-name">{{ trait.name }}</span>
          <span class="ce-pill-meta">
            <span class="ce-pill-cost">{{ formatTraitCost(trait.cost) }}</span>
            <span class="ce-pill-x">×</span>
          </span>
        </button>
      </div>
      <p v-else class="ce-hint" style="margin: 0.4rem 0 0">
        {{ $t('每个角色 1~3 条特质：至少选 1 条才能进下一步，最多 3 条；可手动点选，或用「随机抽取」直接加入。') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Search, ChevronDown, Dices, Trash2, Check, Info } from 'lucide-vue-next';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import { TRAIT_TIERS, traitsForGenre, formatTraitCost, type TraitTierKey, type TraitEntry } from '@/shared/data/creationExtras';
import { TRAIT_COUNT_MAX } from '@/shared/constants/talentDb';
import WorldGenreTag from '@/ui/components/character-creation/WorldGenreTag.vue';
import { toast } from '@/shared/utils/toast';

const store = useCharacterCreationStore();
const keyword = ref('');
type GroupKey = '全部' | '原版' | '扩展' | 'AI';
const activeGroup = ref<GroupKey>('全部');
const activeTier = ref<'全部' | TraitTierKey>('全部');
const collapsed = ref<Set<TraitTierKey>>(new Set());
/** 手机上计价说明折起来，默认收起；桌面端这行说明直接摊开、没有折叠按钮 */
const rulesOpen = ref(typeof window === 'undefined' ? true : window.innerWidth > 820);

const groupOptions: GroupKey[] = ['全部', '原版', '扩展', 'AI'];
const tierOptions: Array<'全部' | TraitTierKey> = ['全部', '平庸', '普通', '稀有', '史诗', '传说'];

/** 分组标签：'AI' 在界面上叫「AI 生成」，与卡片角标一致 */
function groupLabel(group: GroupKey): string {
  if (group === 'AI') return 'AI 生成';
  return group;
}

/** 只展示当前世界观允许的词条（通用 + 本类专属） */
const availableTraits = computed(() => traitsForGenre(store.currentWorldGenre));
const traitCostLabel = computed(() => formatTraitCost(store.traitCost));

const ATTR_LABELS: Record<string, string> = {
  vitality: '气血', physique: '体魄', spirituality: '灵性', temperament: '精神',
  agility: '身法', comprehension: '悟性', fortune: '气运', charm: '魅力',
};

/** 已选词条合计带来的先天八司增减，让玩家在选的时候就看到最终属性会怎么变 */
const traitBonusText = computed(() => {
  const mods = store.traitAttributeModifiers;
  const parts = (Object.keys(mods) as Array<keyof typeof mods>)
    .filter(key => mods[key] !== 0)
    .map(key => `${ATTR_LABELS[key] || key}${mods[key] > 0 ? '+' : ''}${mods[key]}`);
  if (parts.length === 0) return '';
  return `当前词条合计：${parts.join('、')}（开局直接计入先天八司）`;
});

const originalCount = computed(() => availableTraits.value.filter(t => t.group === '原版').length);
const extensionCount = computed(() => availableTraits.value.filter(t => t.group === '扩展').length);
const aiCount = computed(() => availableTraits.value.filter(t => t.group === 'AI').length);

/** 分组角标上的条数：'全部' 用整池数，其余用各自分组数 */
function groupCount(group: GroupKey): number {
  if (group === '原版') return originalCount.value;
  if (group === '扩展') return extensionCount.value;
  if (group === 'AI') return aiCount.value;
  return availableTraits.value.length;
}

function matchesFilter(trait: TraitEntry) {
  const kw = keyword.value.trim().toLowerCase();
  const matchGroup = activeGroup.value === '全部' || trait.group === activeGroup.value;
  const matchTier = activeTier.value === '全部' || trait.tier === activeTier.value;
  const matchKeyword =
    !kw ||
    trait.name.toLowerCase().includes(kw) ||
    trait.description.toLowerCase().includes(kw) ||
    trait.effect.toLowerCase().includes(kw) ||
    trait.bonuses.some(b => b.toLowerCase().includes(kw));
  return matchGroup && matchTier && matchKeyword;
}

const visibleTiers = computed(() =>
  TRAIT_TIERS.filter(t => activeTier.value === '全部' || t.key === activeTier.value),
);

const traitsOfTier = (tier: TraitTierKey): TraitEntry[] =>
  availableTraits.value.filter(t => t.tier === tier && matchesFilter(t));

const tierCount = (tier: TraitTierKey): number =>
  availableTraits.value.filter(
    t => t.tier === tier && (activeGroup.value === '全部' || t.group === activeGroup.value),
  ).length;

function toggleTier(tier: TraitTierKey) {
  const next = new Set(collapsed.value);
  if (next.has(tier)) next.delete(tier);
  else next.add(tier);
  collapsed.value = next;
}

function isSelected(id: string) {
  return store.characterExtras.trait_ids.includes(id);
}

/** 已选字条的悬停说明：名称在上、介绍在下，鼠标停住就能看全这一条讲什么 */
function traitTooltip(trait: TraitEntry) {
  const lines = [`${trait.name}（${formatTraitCost(trait.cost)}）`, trait.description];
  if (trait.effect) lines.push(`效果：${trait.effect}`);
  if (trait.bonuses.length > 0) lines.push(trait.bonuses.join('、'));
  lines.push('点击移出');
  return lines.filter(Boolean).join('\n');
}

function canAdd(cost: number) {
  if (store.characterExtras.trait_ids.length >= TRAIT_COUNT_MAX) return false;
  return cost <= store.remainingTalentPoints;
}

function handleToggle(trait: TraitEntry) {
  if (!isSelected(trait.id)) {
    if (store.characterExtras.trait_ids.length >= TRAIT_COUNT_MAX) {
      toast.warning(`特质最多 ${TRAIT_COUNT_MAX} 条，先移除一条再选。`);
      return;
    }
    if (!canAdd(trait.cost)) {
      toast.warning('天道点不足，无法选择该词条。');
      return;
    }
  }
  store.toggleTrait(trait.id);
}

function handleRandomDraw() {
  const count = store.drawRandomTraits(TRAIT_COUNT_MAX);
  if (count > 0) toast.success(`已随机抽取 ${count} 条词条`);
  else toast.warning(`特质最多 ${TRAIT_COUNT_MAX} 条，剩余天道点不足，或已没有可选词条`);
}
</script>

<style scoped>
.trait-step .ce-card:focus-visible {
  outline: 2px solid rgba(var(--cc-gold-rgb), 0.65);
  outline-offset: 2px;
}

.trait-pricing {
  margin: 0;
  padding: 0 0.15rem;
  line-height: 1.5;
}

/* 「计价规则」折叠按钮：只在手机端出现，桌面端整段说明本来就是摊开的 */
.ce-rules-toggle {
  display: none;
  align-items: center;
  gap: 0.3rem;
  align-self: flex-start;
  min-height: 32px;
  padding: 0 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: var(--cc-surface);
  color: var(--cc-text-2);
  font-family: inherit;
  font-size: 0.76rem;
  cursor: pointer;
}

.ce-rules-arrow {
  transition: transform 0.2s ease;
}

.ce-rules-arrow.open {
  transform: rotate(180deg);
}

@media (max-width: 820px) {
  .ce-rules-toggle {
    display: inline-flex;
  }

  /* 折叠状态下别把两段长说明挤在列表上方 */
  .trait-pricing {
    font-size: 0.76rem;
    line-height: 1.55;
  }
}

.trait-effect-preview {
  margin: 0.15rem 0 0;
  padding: 0.35rem 0.6rem;
  border-radius: 0.4rem;
  background: rgba(120, 160, 220, 0.12);
  color: #8fb6e8;
  font-weight: 600;
  line-height: 1.5;
}

.trait-step .ce-cost.refund {
  color: #6fae7c;
  font-weight: 600;
}

/* AI 亲手长出来的词条：与内置的「扩展词条」角标区分开，玩家一眼看得出，
   这是哪个存档里的 NPC 造出来、以后所有角色都能选的那条 */
.trait-step .ce-tag.ai-tag {
  color: #7f6bb0;
  border-color: rgba(127, 107, 176, 0.5);
  background: rgba(127, 107, 176, 0.1);
}

/* 已选字条的两行排版见 styles/creation-extras.css（.trait-step .ce-pill 一组） */

/* 标题行里的「2/3」：比说明字更靠前，一眼看到还差几条 */
.trait-picked-count {
  margin: 0 0.25rem 0 0.3rem;
  color: var(--cc-gold);
  font-size: 0.95rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.ce-summary-head em {
  font-style: normal;
  color: var(--cc-text-3);
  font-size: 0.75rem;
}

/* 网格里已选中的卡片：金边再压一道内描边，扫一眼就能分清哪些已经拿在手上 */
.trait-step :deep(.ce-card.selected) {
  border-color: rgba(var(--cc-gold-rgb), 0.9);
  box-shadow: var(--cc-glow), inset 0 0 0 1px rgba(var(--cc-gold-rgb), 0.5);
}
</style>
