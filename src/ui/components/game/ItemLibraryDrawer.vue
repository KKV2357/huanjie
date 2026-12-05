<!--
  本地物品库抽屉。

  左边是库里攒下的物件，按用过的次数与品级排。点「取一件」就把这条复制一份进背包，
  物品ID 是新的，数值与部位照库里的写法来，不必让模型重编。

  库有两层来源：随包发布的内置常见物件，和各存档背包里出现过的物件。
-->
<template>
  <SideDrawer :open="open" title="本地物品库" :width="560" @close="emit('close')">
    <template #head>
      <span class="ilib-stat">{{ stats.总数 }} 件 · 内置 {{ stats.内置 }} / 存档 {{ stats.存档 }}</span>
    </template>

    <div class="ilib-tools">
      <label class="gm-search ilib-search">
        <Search :size="15" />
        <input v-model="query" class="cc-input" type="search" placeholder="搜名称或描述" aria-label="搜索库中物品" />
      </label>
      <div class="ilib-kinds" role="group" aria-label="类型">
        <button
          v-for="k in KINDS"
          :key="k.key"
          type="button"
          class="ilib-kind"
          :class="{ active: kind === k.key }"
          @click="kind = k.key"
        >
          {{ k.label }}
        </button>
      </div>
    </div>

    <p class="ilib-hint">库里记的是「这件东西怎么写」，不记谁包里有几个。取用会另生成一件新的。</p>

    <EmptyState v-if="!shown.length" glyph="库" title="库里没有这一类" desc="换个词或换一类看看；玩过的存档里出现过的物件会自动收录" compact />
    <ul v-else class="ilib-list">
      <li v-for="e in shown" :key="e.id" class="ilib-row">
        <span class="ilib-icon" :style="{ '--quality': qualityTone(e.品质.quality) }">
          <ItemGlyph v-if="glyphAt(e)" :at="slotOf(e)" :type="e.类型" :name="e.名称" :size="28" :quality="e.品质" />
          <component :is="typeIcon(e.类型)" v-else :size="24" :stroke-width="1.6" />
        </span>
        <span class="ilib-main">
          <QualityText class="ilib-name" tag="b" :quality="e.品质">{{ e.名称 }}</QualityText>
          <span class="ilib-meta">
            {{ slotOf(e) || e.类型 }} · {{ e.品质.quality }}
            <template v-if="bonusOf(e)"> · {{ bonusOf(e) }}</template>
            <template v-if="e.出处 === '内置'"> · 内置</template>
          </span>
        </span>
        <button type="button" class="cc-btn small" :disabled="busy === e.id" @click="emit('take', e)">取一件</button>
      </li>
    </ul>

    <template #foot>
      <p class="ilib-foot">
        清空只会忘掉跨存档记下的写法，内置物件与已有存档不受影响。
        <button type="button" class="cc-btn small danger" @click="clearAll">重置物品库</button>
      </p>
    </template>
  </SideDrawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Search, Gem, Package } from 'lucide-vue-next';
import SideDrawer from '@/ui/components/game/SideDrawer.vue';
import ItemGlyph from '@/ui/components/game/ItemGlyph.vue';
import QualityText from '@/ui/components/game/QualityText.vue';
import EmptyState from '@/ui/components/game/EmptyState.vue';
import { glyphKeyOfItem } from '@/shared/constants/itemGlyphs';
import { clearItemLibrary, ensureItemLibraryLoaded, itemLibraryStats, listLibraryItems } from '@/engine/rules/item/itemLibrary';
import { bonusSummaryOfEntry, entrySlotOf, qualityRankOf } from '@/engine/rules/item/itemLibraryPlan';
import { qualityTone } from '@/engine/prompt/qualityTone';
import { confirmDialog } from '@/app/composables/useDialog';
import { toast } from '@/shared/utils/toast';
import type { LibItemEntry } from '@/shared/data/itemLibrarySeed';

const props = defineProps<{ open: boolean; busy?: string }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'take', entry: LibItemEntry): void }>();

const KINDS = [
  { key: '', label: '全部' },
  { key: '装备', label: '装备' },
  { key: '丹药', label: '丹药' },
  { key: '材料', label: '材料' },
  { key: '符篆', label: '符篆' },
] as const;

const rows = ref<LibItemEntry[]>([]);
const stats = ref({ 总数: 0, 内置: 0, 存档: 0 });
const query = ref('');
const kind = ref<'' | '装备' | '丹药' | '材料' | '符篆'>('');

const refresh = async () => {
  await ensureItemLibraryLoaded();
  rows.value = [...listLibraryItems()].sort(
    (a, b) => (b.使用次数 || 0) - (a.使用次数 || 0) || qualityRankOf(b.品质?.quality) - qualityRankOf(a.品质?.quality),
  );
  stats.value = itemLibraryStats();
};

watch(
  () => props.open,
  (open) => {
    if (open) void refresh();
  },
);

const slotOf = (e: LibItemEntry) => entrySlotOf(e);
const bonusOf = (e: LibItemEntry) => bonusSummaryOfEntry(e);

/** 装备按部位、丹药 / 符篆 按类出简图；材料这类没有图，退回线图标 */
const TYPE_ICON: Record<string, unknown> = { 材料: Gem };
const typeIcon = (t: string) => TYPE_ICON[t] || Package;
const glyphAt = (e: LibItemEntry) => glyphKeyOfItem(e.类型, slotOf(e), e.名称);

const shown = computed(() => {
  const q = query.value.trim();
  return rows.value.filter((e) => {
    if (kind.value && e.类型 !== kind.value) return false;
    if (!q) return true;
    return e.名称.includes(q) || e.描述.includes(q) || bonusOf(e).includes(q);
  });
});

const clearAll = async () => {
  const ok = await confirmDialog({
    title: '重置本地物品库',
    message: '跨存档记下的物件写法会被清掉，只留随包发布的内置物件。已有存档里的东西不受影响。',
    confirmText: '重置',
    danger: true,
  });
  if (!ok) return;
  await clearItemLibrary();
  await refresh();
  toast.success('本地物品库已重置为内置物件');
};
</script>

<style scoped>
.ilib-stat {
  font-size: 12.5px;
  color: var(--cc-text-2);
}

.ilib-tools {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.ilib-search {
  flex: 1 1 180px;
  min-width: 160px;
}

.ilib-kinds {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-inset);
}

.ilib-kind {
  padding: 3px 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--cc-text-2);
  cursor: pointer;
}

.ilib-kind.active {
  background: color-mix(in srgb, var(--cc-gold) 16%, transparent);
  color: var(--cc-gold);
}

.ilib-hint {
  margin: 0.6rem 0 0.4rem;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--cc-text-3, var(--cc-text-2));
}

.ilib-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ilib-row {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.45rem 0.2rem;
  border-bottom: 1px solid var(--gm-line);
}

.ilib-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--quality, var(--cc-border)) 10%, var(--gm-block));
  color: var(--quality, var(--cc-text-2));
}

.ilib-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.ilib-name {
  font-size: 14.5px;
  font-weight: 500;
}

.ilib-meta {
  font-size: 12px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.ilib-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 0.8rem;
  flex-wrap: wrap;
  width: 100%;
  margin: 0;
  font-size: 12.5px;
  color: var(--cc-text-3, var(--cc-text-2));
}
</style>
