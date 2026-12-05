<template>
  <div class="ce-container identity-step">
    <div class="ce-toolbar">
      <WorldGenreTag suffix="身份已按世界观筛选" />
      <div class="ce-search">
        <Search :size="15" class="ce-search-icon" />
        <input
          v-model="keyword"
          type="text"
          class="cc-input"
          :placeholder="$t('搜索身份...')"
          aria-label="搜索身份"
        />
      </div>
      <span class="ce-counter">
        {{ $t('剩余天道点') }} <strong>{{ store.remainingTalentPoints }}</strong>
      </span>
      <button type="button" class="cc-btn small" @click="isCustomModalVisible = true">
        <PenLine :size="14" />
        <span>{{ $t('自定义身份') }}</span>
      </button>
      <button
        type="button"
        class="cc-btn small"
        :disabled="!store.selectedIdentity || !canDeselect()"
        @click="handleReset"
      >
        <RotateCcw :size="14" />
        <span>{{ $t('恢复默认') }}</span>
      </button>
    </div>

    <div class="ce-chips">
      <button
        v-for="cat in categoryOptions"
        :key="cat"
        type="button"
        class="ce-chip"
        :class="{ active: activeCategory === cat }"
        @click="activeCategory = cat"
      >
        {{ cat }}
      </button>
      <span class="ce-toolbar-spacer"></span>
      <span class="ce-hint">{{ $t('正数消耗天道点（有优势） · 负数返还天道点（有弊端或低贱） · 可自建身份') }}</span>
    </div>

    <div class="ce-scroll">
      <template v-for="group in groupedIdentities" :key="group.category">
        <section class="ce-group">
          <button type="button" class="ce-group-head" @click="toggleGroup(group.category)">
            <span class="ce-group-title">{{ group.category }}</span>
            <span class="ce-group-meta">{{ group.items.length }} {{ $t('项') }}</span>
            <ChevronDown :size="15" class="ce-group-arrow" :class="{ open: !collapsed.has(group.category) }" />
          </button>
          <div v-show="!collapsed.has(group.category)" class="ce-row-list">
            <div
              v-for="identity in group.items"
              :key="identity.id"
              class="ce-row"
              :class="{ selected: isSelected(identity.id) }"
              role="button"
              tabindex="0"
              @click="handleSelect(identity)"
              @keydown.enter.prevent="handleSelect(identity)"
            >
              <div class="ce-row-main">
                <div class="ce-row-title">
                  <span>{{ identity.name }}</span>
                  <span class="ce-tag">{{ identity.category }}</span>
                  <span v-if="isCustom(identity.id)" class="ce-tag rare">{{ $t('自定义') }}</span>
                  <span v-if="isSelected(identity.id)" class="ce-tag rare">{{ $t('当前身份') }}</span>
                </div>
                <p class="ce-row-desc">{{ identity.description }}</p>
              </div>
              <div class="ce-row-side">
                <span class="ce-delta" :class="deltaClass(identity.point_adjustment)">
                  {{ deltaLabel(identity.point_adjustment) }}
                </span>
                <button
                  type="button"
                  class="ce-add-btn"
                  :class="{ picked: isSelected(identity.id) }"
                  :disabled="!canSelect(identity)"
                  @click.stop="handleSelect(identity)"
                >
                  {{ isSelected(identity.id) ? $t('取消') : canSelect(identity) ? $t('选择') : $t('点数不足') }}
                </button>
                <div v-if="isCustom(identity.id)" class="identity-custom-tools">
                  <button type="button" class="cc-icon-btn" :title="$t('编辑此项')" @click.stop="openEditModal(identity)">
                    <Edit :size="13" />
                  </button>
                  <button type="button" class="cc-icon-btn danger" :title="$t('删除此项')" @click.stop="handleDelete(identity)">
                    <Trash2 :size="13" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </template>

      <div v-if="groupedIdentities.length === 0" class="ce-empty">{{ $t('未找到匹配的身份，可更换关键词或自行创建。') }}</div>
    </div>

    <div class="ce-summary">
      <div class="ce-summary-head">
        <span>{{ $t('当前身份') }}</span>
        <strong>{{ summaryText }}</strong>
      </div>
      <p class="ce-row-desc" style="margin-top: 0.35rem">
        {{ store.selectedIdentity?.description || $t('未指定时默认「非贵族平民」，不加不扣天道点；身份只影响开局处境与点数，不影响出身与灵根。') }}
      </p>
      <div v-if="isSectIdentityForUi" class="sect-name-row">
        <label for="identity-sect-name">{{ $t('所属宗门（可选）') }}</label>
        <input
          id="identity-sect-name"
          v-model="sectName"
          type="text"
          class="cc-input"
          :placeholder="$t('填了就用这个名字；留空则开局按世界势力随机分配')"
          maxlength="24"
        />
        <small>{{ $t('宗门弟子类身份开局会写入势力栏；不填会自动分配一个宗门。') }}</small>
      </div>
    </div>

    <!-- 自定义身份：与「因果转世」的自建出身同一套弹窗 -->
    <CustomCreationModal
      :visible="isCustomModalVisible"
      :title="$t('自定义身份')"
      :fields="customIdentityFields"
      :validationFn="validateCustomIdentity"
      @close="isCustomModalVisible = false"
      @submit="handleCustomSubmit"
    />

    <CustomCreationModal
      :visible="isEditModalVisible"
      :title="$t('编辑自定义身份')"
      :fields="customIdentityFields"
      :validationFn="validateCustomIdentity"
      :initialData="editInitialData"
      @close="isEditModalVisible = false; editingIdentity = null"
      @submit="handleEditSubmit"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Search, ChevronDown, RotateCcw, PenLine, Edit, Trash2 } from 'lucide-vue-next';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import {
  CUSTOM_IDENTITY_PREFIX,
  IDENTITY_CATEGORY_ORDER,
  type IdentityEntry,
} from '@/shared/data/creationExtras';
import { WORLD_GENRES, type ContentGenre } from '@/shared/data/worldGenres';
import CustomCreationModal, { type ModalField } from '@/ui/components/character-creation/CustomCreationModal.vue';
import WorldGenreTag from '@/ui/components/character-creation/WorldGenreTag.vue';
import { toast } from '@/shared/utils/toast';
import { isSectIdentity as checkSectIdentity } from '@/engine/rules/sect/identitySectResolver';

const store = useCharacterCreationStore();
const sectName = computed({
  get: () => store.characterExtras.sectName || '',
  set: (value: string) => { store.characterExtras.sectName = value; },
});
const isSectIdentityForUi = computed(() => {
  const identity = store.selectedIdentity as any;
  return Boolean(identity && checkSectIdentity({ 名称: identity.name, 分类: identity.category }));
});
const keyword = ref('');
const activeCategory = ref<string>('全部');
const collapsed = ref<Set<string>>(new Set());
const isCustomModalVisible = ref(false);
const isEditModalVisible = ref(false);
const editingIdentity = ref<IdentityEntry | null>(null);

/** 只展示当前世界观可用的身份（含玩家自建）；分类 chips 也只列出实际存在的分类 */
const availableIdentities = computed(() => store.availableIdentities);
const categoryOptions = computed(() => {
  const present = Array.from(new Set(availableIdentities.value.map(i => i.category)));
  const rank = (c: string) => {
    const i = IDENTITY_CATEGORY_ORDER.indexOf(c);
    return i < 0 ? IDENTITY_CATEGORY_ORDER.length : i;
  };
  // 自建分类没有排位，统一落到末尾，彼此按出现先后
  return ['全部', ...present.sort((a, b) => rank(a) - rank(b))];
});

const groupedIdentities = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const filtered = availableIdentities.value.filter(i => {
    const matchCategory = activeCategory.value === '全部' || i.category === activeCategory.value;
    const matchKeyword = !kw || i.name.toLowerCase().includes(kw) || i.description.toLowerCase().includes(kw);
    return matchCategory && matchKeyword;
  });
  const groups: { category: string; items: IdentityEntry[] }[] = [];
  for (const category of categoryOptions.value.slice(1)) {
    const items = filtered.filter(i => i.category === category);
    if (items.length > 0) groups.push({ category, items });
  }
  return groups;
});

const customIdentityFields: ModalField[] = [
  { key: 'name', label: '身份名称', type: 'text', placeholder: '例如：没落世家的剑侍' },
  { key: 'category', label: '身份分类', type: 'text', placeholder: '例如：自定义 / 凡俗平民 / 修真门第' },
  { key: 'point_adjustment', label: '天道点调整（正数消耗、负数返还）', type: 'number', placeholder: '例如：10 或 -8' },
  {
    key: 'genre',
    label: '所属世界观',
    type: 'select',
    options: [
      { value: '', label: '跟随当前世界（推荐）' },
      ...WORLD_GENRES.map(g => ({ value: g.key, label: g.label })),
      { value: '通用', label: '通用（三种世界均可）' },
    ],
  },
  { key: 'description', label: '身份描述', type: 'textarea', placeholder: '描述这个身份的来历、处境，以及旁人会怎样待他...' },
];

function validateCustomIdentity(data: Record<string, unknown>) {
  const errors: string[] = [];
  if (!String(data.name ?? '').trim()) errors.push('身份名称不可为空');
  if (!String(data.description ?? '').trim()) errors.push('身份描述不可为空');
  const raw = data.point_adjustment;
  const value = Number(raw);
  if (raw !== '' && raw !== undefined && raw !== null && Number.isNaN(value)) {
    errors.push('天道点调整必须是数字');
  } else if (value > 60 || value < -60) {
    errors.push('天道点调整请控制在 -60 ~ 60 之间');
  }
  return { valid: errors.length === 0, errors };
}

function toIdentityInput(data: Record<string, unknown>) {
  return {
    name: String(data.name ?? '').trim(),
    category: String(data.category ?? '').trim() || '自定义',
    point_adjustment: Math.trunc(Number(data.point_adjustment) || 0),
    description: String(data.description ?? '').trim(),
    genre: (String(data.genre ?? '') || store.currentWorldGenre) as ContentGenre,
  };
}

function handleCustomSubmit(data: Record<string, unknown>) {
  const entry = store.addCustomIdentity(toIdentityInput(data));
  store.selectIdentity(entry.id);
  activeCategory.value = '全部';
  keyword.value = '';
  if (store.characterExtras.identity_id === entry.id) {
    toast.success(`自定义身份「${entry.name}」已加入并选中`);
  } else {
    toast.success(`已创建「${entry.name}」，切换到对应世界观后即可选择`);
  }
}

function openEditModal(identity: IdentityEntry) {
  editingIdentity.value = identity;
  isEditModalVisible.value = true;
}

const editInitialData = computed(() => {
  const e = editingIdentity.value;
  if (!e) return {};
  return {
    name: e.name,
    category: e.category,
    point_adjustment: String(e.point_adjustment),
    genre: e.genre,
    description: e.description,
  };
});

function handleEditSubmit(data: Record<string, unknown>) {
  const e = editingIdentity.value;
  if (!e) return;
  store.editCustomIdentity(e.id, toIdentityInput(data));
  editingIdentity.value = null;
  toast.success('自定义身份已更新');
}

function handleDelete(identity: IdentityEntry) {
  store.deleteCustomIdentity(identity.id);
  toast.success(`已删除自定义身份「${identity.name}」`);
}

function isCustom(id: string) {
  return id.startsWith(CUSTOM_IDENTITY_PREFIX);
}

function toggleGroup(category: string) {
  const next = new Set(collapsed.value);
  if (next.has(category)) next.delete(category);
  else next.add(category);
  collapsed.value = next;
}

function isSelected(id: string) {
  return store.characterExtras.identity_id === id;
}

/**
 * 点数展示统一成 + / -：
 *   +N = 要花掉 N 点（身份有优势）
 *   -N = 能拿回 N 点（身份有弊端或低贱）
 * 颜色跟着走：消耗是代价（红），返还是收益（绿）。
 */
function deltaLabel(value: number) {
  if (value > 0) return `+${value} 点`;
  if (value < 0) return `${value} 点`;
  return '±0 点';
}

function deltaClass(value: number) {
  if (value > 0) return 'cost';
  if (value < 0) return 'refund';
  return 'zero';
}

/** 切换身份后剩余点数不得为负 —— 正数是消耗，所以是「减去这次变化量」 */
function canSelect(identity: IdentityEntry) {
  if (isSelected(identity.id)) return canDeselect();
  const delta = identity.point_adjustment - store.identityPointAdjustment;
  return store.remainingTalentPoints - delta >= 0;
}

/** 取消当前身份：原先扣掉的点数要退回来，所以是「加回」 */
function canDeselect() {
  return store.remainingTalentPoints + store.identityPointAdjustment >= 0;
}

function handleSelect(identity: IdentityEntry) {
  if (!canSelect(identity)) {
    toast.warning('天道点不足，无法切换此身份，请先撤销部分特质或物品。');
    return;
  }
  store.selectIdentity(isSelected(identity.id) ? null : identity.id);
}

function handleReset() {
  if (!canDeselect()) {
    toast.warning('天道点不足，请先撤销部分特质或物品。');
    return;
  }
  store.selectIdentity(null);
}

const summaryText = computed(() => {
  const identity = store.selectedIdentity;
  if (!identity) return '非贵族平民（默认） · ±0 点';
  return `${identity.name} · ${deltaLabel(identity.point_adjustment)}`;
});
</script>

<style scoped>
.ce-row-list {
  padding: 0.7rem;
}

.identity-step .ce-row {
  cursor: pointer;
}

.identity-step .ce-row:focus-visible {
  outline: 2px solid rgba(var(--cc-gold-rgb), 0.65);
  outline-offset: 2px;
}

.identity-custom-tools {
  display: flex;
  justify-content: flex-end;
  gap: 0.3rem;
  margin-top: 0.35rem;
}

.sect-name-row {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin-top: 0.7rem;
  padding-top: 0.65rem;
  border-top: 1px solid rgba(var(--cc-gold-rgb), 0.25);
}

.sect-name-row label {
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--cc-text);
}

.sect-name-row small {
  font-size: 0.75rem;
  color: var(--cc-text-muted, var(--cc-text));
  opacity: 0.8;
}
</style>
