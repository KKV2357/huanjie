<template>
  <div class="inv-page">
    <PageTabs v-model="tab" :tabs="tabs" label="背包分类">
      <template v-if="tab === 'items'">
        <label class="gm-search inv-search">
          <Search :size="15" />
          <input v-model="query" class="cc-input" type="search" placeholder="搜索物品" aria-label="搜索物品" />
        </label>
        <select v-model="typeFilter" class="gm-field" aria-label="分类">
          <option value="">全部类型</option>
          <option v-for="ty in presentTypes" :key="ty" :value="ty">{{ ty }}</option>
        </select>
        <select v-model="sortKey" class="gm-field" aria-label="排序">
          <option value="default">默认</option>
          <option value="quality">按品质</option>
          <option value="name">按名称</option>
        </select>
      </template>
    </PageTabs>

    <!-- 物品与装备同屏：左边 17 个格子，右边背包 -->
    <div v-if="tab === 'items'" class="loadout">
      <aside class="loadout-gear">
        <header class="gear-head">
          <label class="gear-target">
            <span class="gm-label plain">整装对象</span>
            <select v-model="target" class="gm-field" aria-label="整装对象">
              <option value="">自己</option>
              <option v-for="t in npcTargets" :key="t.id" :value="t.id">{{ t.name }}（好感 {{ t.favor }}）</option>
            </select>
          </label>
          <p class="gear-count">已装备 <b>{{ equippedCount }}</b> / {{ EQUIP_SLOTS.length }}</p>
        </header>

        <EquipSlots
          class="gear-slots"
          :slots="slotViews"
          :active="activeSlot"
          :highlight="placeableSlotKeys"
          @select="activeSlot = $event"
        />

        <div class="slot-panel">
          <header class="panel-head">
            <h3 class="panel-title">{{ activeMeta?.label || '装备' }}</h3>
            <span class="panel-tag">{{ activeTagText }}</span>
          </header>

          <template v-if="activeItem">
            <QualityText tag="h4" class="panel-item" :quality="activeItem.品质">{{ activeItem.名称 }}</QualityText>
            <p class="panel-meta">{{ qualityLabel(activeItem.品质) || activeItem.类型 }}</p>
            <ul v-if="panelLines.length" class="lines panel-lines">
              <li v-for="l in panelLines" :key="l">{{ l }}</li>
            </ul>
            <button
              v-if="!isDefault(activeItem)"
              type="button"
              class="cc-btn small panel-btn"
              :disabled="isBusy(activeItem)"
              @click="act(activeItem, 'unequip')"
            >
              <ShieldOff :size="14" /><span>卸下</span>
            </button>
            <p v-else class="panel-empty">默认行头：正文没提衣着时自动补的，不算装备，也卸不掉。换一件就顶下去了。</p>
          </template>
          <p v-else class="panel-empty">这一格还空着</p>

          <template v-if="placeable.length">
            <h4 class="gm-label panel-sub">可放入</h4>
            <ul class="placeable">
              <li v-for="it in placeable" :key="it.物品ID">
                <button type="button" class="placeable-btn" :disabled="isBusy(it)" @click="equipTo(it)">
                  <QualityText tag="span" :quality="it.品质">{{ it.名称 }}</QualityText>
                  <em v-if="qualityLabel(it.品质)">{{ qualityLabel(it.品质) }}</em>
                </button>
              </li>
            </ul>
          </template>
        </div>
      </aside>

      <ListDetail class="inv-body loadout-bag" :open="!!selected && detailOpen" :detail-width="300" detail-label="物品详情" @close="detailOpen = false">
        <template #list>
          <p class="bag-hint">
            右键物品直接装到对应格子里{{ target ? `（替${targetName}整装）` : '' }}
          </p>
          <EmptyState v-if="!allItems.length" glyph="囊" title="空空如也" desc="行囊里还没有任何物品" />
          <EmptyState v-else-if="!items.length" glyph="寻" title="没有符合条件的物品" compact>
            <button type="button" class="cc-btn small" @click="clearFilters">清除筛选</button>
          </EmptyState>
          <ul v-else class="grid" aria-label="物品">
            <li v-for="it in items" :key="it.物品ID">
              <button
                type="button"
                class="tile"
                :class="{ active: selected?.物品ID === it.物品ID }"
                :style="{ '--quality': qualityTone(it.品质) }"
                :title="`${it.名称}${qualityLabel(it.品质) ? ' · ' + qualityLabel(it.品质) : ''}（右键装备）`"
                @click="select(it.物品ID)"
                @contextmenu.prevent="quickEquip(it)"
              >
                <ItemGlyph v-if="glyphAt(it)" :at="slotOf(it)" :type="it.类型" :name="it.名称" :size="30" :quality="it.品质" />
                <component :is="typeIcon(it.类型)" v-else :size="26" :stroke-width="1.6" />
                <span class="tile-name">{{ it.名称 }}</span>
                <span v-if="it.数量 > 1" class="tile-qty">{{ it.数量 }}</span>
                <span v-if="isEquipped(it)" class="gm-seal tile-seal" title="已装备">装</span>
                <span v-else-if="isCultivating(it)" class="gm-seal tile-seal" title="修炼中">修</span>
              </button>
            </li>
          </ul>
        </template>

        <template #detail>
          <div v-if="selected" class="detail">
            <div class="gm-detail-body">
              <div class="d-head" :style="{ '--quality': qualityTone(selected.品质) }">
                <span class="d-icon">
                  <ItemGlyph v-if="glyphAt(selected)" :at="slotOf(selected)" :type="selected.类型" :name="selected.名称" :size="40" :quality="selected.品质" />
                  <component :is="typeIcon(selected.类型)" v-else :size="30" :stroke-width="1.5" />
                </span>
                <div>
                  <QualityText tag="h2" class="gm-detail-name d-name" :quality="selected.品质">{{ selected.名称 }}</QualityText>
                  <p class="d-meta">
                    {{ selected.类型 }}
                    <template v-if="selected.类型 === '符篆'">
                      <template v-if="(selected as any).法术阶"> · {{ (selected as any).法术阶 }}{{ (selected as any).符品 || '' }}</template>
                    </template>
                    <template v-else-if="qualityLabel(selected.品质)"> · {{ qualityLabel(selected.品质) }}</template>
                    <template v-if="selected.数量 > 1"> · 数量 {{ selected.数量 }}</template>
                  </p>
                </div>
              </div>
              <div class="d-badges">
                <SealBadge v-if="isEquipped(selected)" tone="seal">已装备</SealBadge>
                <SealBadge v-if="isCultivating(selected)" tone="seal">修炼中</SealBadge>
                <SealBadge v-if="selected.类型 === '功法' && selected.修炼进度 !== undefined" tone="gold">修炼进度 {{ selected.修炼进度 }}%</SealBadge>
              </div>

              <p class="gm-prose d-desc">{{ descOf(selected) }}</p>

              <p v-if="selected.类型 === '符篆'" class="gm-prose talis-line">{{ talismanSentence(selected) }}</p>

              <section v-if="effectLines(selected, '功法效果').length" class="gm-section">
                <h4 class="gm-label">功法效果</h4>
                <ul class="lines"><li v-for="l in effectLines(selected, '功法效果')" :key="l">{{ l }}</li></ul>
              </section>
              <section v-if="skillsOf(selected).length" class="gm-section">
                <h4 class="gm-label">所含功法</h4>
                <ul class="skills">
                  <li v-for="sk in skillsOf(selected)" :key="sk.技能名称">
                    <b>{{ sk.技能名称 }}</b>
                    <span class="sk-meta">
                      {{ rankOf(sk) }}
                      <template v-if="(sk as any).解锁层"> · 第 {{ (sk as any).解锁层 }} 层解锁</template>
                      <template v-else> · 入门即得</template>
                      <template v-if="sk.消耗"> · 消耗 {{ costText(sk.消耗) }}</template>
                    </span>
                    <p v-if="sk.技能描述">{{ sk.技能描述 }}</p>
                  </li>
                </ul>
              </section>
              <section v-if="itemBonusLines.length" class="gm-section">
                <h4 class="gm-label">装备增幅</h4>
                <ul class="lines"><li v-for="l in itemBonusLines" :key="l">{{ l }}</li></ul>
              </section>
              <section v-if="effectLines(selected, '特殊效果').length" class="gm-section">
                <h4 class="gm-label">特殊效果</h4>
                <ul class="lines"><li v-for="l in effectLines(selected, '特殊效果')" :key="l">{{ l }}</li></ul>
              </section>
              <section v-if="selected.类型 !== '符篆' && effectLines(selected, '使用效果').length" class="gm-section">
                <h4 class="gm-label">使用效果</h4>
                <ul class="lines"><li v-for="l in effectLines(selected, '使用效果')" :key="l">{{ l }}</li></ul>
              </section>
              <section v-if="historyLines.length" class="gm-section">
                <h4 class="gm-label">履历</h4>
                <ul class="lines history"><li v-for="(l, i) in historyLines" :key="i">{{ l }}</li></ul>
              </section>
            </div>

            <footer class="gm-detail-foot">
              <template v-if="selected.类型 === '装备'">
                <button v-if="isEquipped(selected)" type="button" class="cc-btn" :disabled="isBusy(selected)" @click="act(selected, 'unequip')">
                  <ShieldOff :size="15" /><span>卸下</span>
                </button>
                <button v-else type="button" class="cc-btn primary" :disabled="isBusy(selected)" @click="act(selected, 'equip')">
                  <Shield :size="15" /><span>装备</span>
                </button>
              </template>
              <template v-if="!target">
                <template v-if="selected.类型 === '功法'">
                  <button v-if="isCultivating(selected)" type="button" class="cc-btn" :disabled="isBusy(selected)" @click="act(selected, 'stop')">
                    <Pause :size="15" /><span>停止修炼</span>
                  </button>
                  <button v-else type="button" class="cc-btn primary" :disabled="isBusy(selected)" @click="act(selected, 'cultivate')">
                    <Flame :size="15" /><span>修炼</span>
                  </button>
                </template>
                <button v-if="canUse(selected)" type="button" class="cc-btn primary" :disabled="isBusy(selected)" @click="act(selected, 'use')">
                  <Sparkles :size="15" /><span>{{ selected.类型 === '符篆' ? '激发' : '使用' }}</span>
                </button>
                <button v-if="!isEquipped(selected) && !isCultivating(selected)" type="button" class="cc-btn danger" :disabled="isBusy(selected)" @click="act(selected, 'discard')">
                  <Trash2 :size="15" /><span>丢弃</span>
                </button>
              </template>
            </footer>
          </div>
          <EmptyState v-else glyph="囊" title="选择一件物品" desc="点选左侧格子查看详情，右键直接装备" compact />
        </template>
      </ListDetail>
    </div>

    <!-- 财产 -->
    <div v-else class="wealth">
      <header class="wealth-head">
        <div>
          <span class="gm-label plain">总价值</span>
          <p class="wealth-total"><b>{{ formatNumber(wallet.totalInBase.value) }}</b><span>{{ wallet.baseName.value }}</span></p>
        </div>
        <p class="market">
          <MapPin :size="14" />
          {{ wallet.market.value.place }}
          <span>· {{ wallet.market.value.stable ? '汇率平稳' : `市场倍率 ×${wallet.market.value.multiplier.toFixed(2)}` }}</span>
        </p>
      </header>

      <!-- [现金] 现代背景的纸币：可以同时持有多种，单列一行显示 -->
      <section class="cash" :class="{ empty: !wallet.cashRows.value.length }">
        <header class="cash-head">
          <span class="gm-label plain">现金</span>
          <span class="cash-hint">点金额可直接订正</span>
        </header>
        <p class="cash-line" :class="{ muted: !wallet.cashText.value }">{{ wallet.cashText.value || '身上没带现金' }}</p>
        <ul class="cash-rows">
          <li v-for="c in cashChoices" :key="c.id">
            <span class="cash-name">{{ c.name }}</span>
            <button type="button" class="cash-amount" :class="{ 'is-empty': c.amount <= 0 }" :disabled="coinBusy" @click="editCash(c.id, c.name)">
              <template v-if="c.amount > 0">{{ exactNumber(c.amount) }}</template>
              <template v-else><Plus :size="12" /><span>记账</span></template>
            </button>
          </li>
        </ul>
      </section>

      <EmptyState v-if="!wallet.rows.value.length" glyph="财" title="囊中羞涩" desc="还没有任何钱财" compact />
      <ul v-else class="coins">
        <li v-for="row in wallet.rows.value" :key="row.id" class="coin" :class="{ stone: row.tier >= 0 }" :style="{ '--tier': row.tier }">
          <span class="coin-mark"><Gem v-if="row.tier >= 0" :size="18" /><Coins v-else :size="18" /></span>
          <span class="coin-main">
            <b>{{ row.name }}</b>
            <small>{{ row.desc || `价值度 ${row.valueDegree}` }}</small>
          </span>
          <span class="coin-amount">
            <b>{{ exactNumber(row.amount) }}</b>
            <small>≈ {{ exactNumber(row.baseValue) }} {{ wallet.baseName.value }}</small>
          </span>
          <span class="coin-ops">
            <button
              v-if="row.up"
              type="button"
              class="cc-btn small"
              :disabled="row.amount < row.up.cost || coinBusy"
              :title="`${row.up.cost} ${row.name} → 1 ${row.up.toName}`"
              @click="exchange(row.id, 'up')"
            >
              <ArrowUp :size="13" /><span>兑换</span>
            </button>
            <button
              v-if="row.down"
              type="button"
              class="cc-btn small"
              :disabled="row.amount < 1 || coinBusy"
              :title="`1 ${row.name} → ${row.down.yield} ${row.down.toName}`"
              @click="exchange(row.id, 'down')"
            >
              <ArrowDown :size="13" /><span>分解</span>
            </button>
            <button type="button" class="cc-icon-btn danger" title="删除币种" aria-label="删除币种" :disabled="coinBusy" @click="removeCoin(row.id, row.name)">
              <Trash2 :size="14" />
            </button>
          </span>
        </li>
      </ul>
      <p class="wealth-note">兑换 = 用本币换一枚上一级（基准 100 : 1，手续费 2%）；分解 = 一枚拆成下一级。实际比例随所在地区市场倍率浮动，按钮悬停可看换算。</p>
    </div>

    <ItemLibraryDrawer :open="libraryOpen" :busy="libraryBusy" @close="libraryOpen = false" @take="takeFromItemLibrary" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  ArrowDown, ArrowUp, BookOpen, Coins, Flame, Gem, LibraryBig, MapPin, Package, Pause, Plus, RefreshCw, Search, Shield, ShieldOff,
  Sparkles, Trash2, Undo2,
} from 'lucide-vue-next';
import type { Item } from '@/schema/game';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { EnhancedActionQueueManager } from '@/shared/utils/enhancedActionQueue';
import { qualityTone, qualityKey } from '@/engine/prompt/qualityTone';
import {
  EQUIP_SLOTS, canPlaceAt, equipSlotMeta, equipmentBonusLines, slotItemIdOf, slotOfItem,
} from '@/shared/constants/equipmentSlots';
import { flattenEffect, qualityLabel, toNumber } from '@/shared/utils/gameDisplay';
import { isTavernEnv } from '@/engine/ai/tavern';
import { concreteCostText } from '@/engine/rules/technique/spellCost';
import { talismanSentence } from '@/engine/rules/technique/talisman';
import { glyphKeyOfItem } from '@/shared/constants/itemGlyphs';
import { rankOf } from '@/engine/rules/technique/spellRank';
import { techniqueDescOf } from '@/engine/rules/technique/techniqueDesc';
import { toast } from '@/shared/utils/toast';
import { useWallet } from '@/app/composables/useWallet';
import { usePageActions } from '@/app/composables/usePageActions';
import { askQuantity, confirmDialog } from '@/app/composables/useDialog';
import PageTabs from '@/ui/components/game/PageTabs.vue';
import ListDetail from '@/ui/components/game/ListDetail.vue';
import EmptyState from '@/ui/components/game/EmptyState.vue';
import EquipSlots, { type EquipCellView } from '@/ui/components/game/EquipSlots.vue';
import ItemGlyph from '@/ui/components/game/ItemGlyph.vue';
import ItemLibraryDrawer from '@/ui/components/game/ItemLibraryDrawer.vue';
import { takeFromLibrary } from '@/engine/rules/item/itemLibrary';
import type { LibItemEntry } from '@/shared/data/itemLibrarySeed';
import { npcEquip, npcEquipSlots, npcEquipTargets, npcUnequip } from '@/engine/rules/item/npcEquipment';
import { isDefaultOutfit } from '@/shared/constants/npcDefaultOutfit';
import { itemHistoryLines } from '@/engine/rules/item/itemHistory';
import QualityText from '@/ui/components/game/QualityText.vue';
import SealBadge from '@/ui/components/game/SealBadge.vue';

defineOptions({ name: 'InventoryPage' });

const gs = useGameStateStore();
const characterStore = useCharacterStore();

// 消耗一律显示成具体点数（旧存档的百分比在这里按当前上限折算）
const costText = (raw: unknown) => {
  const a = (gs.attributes || {}) as Record<string, any>;
  return concreteCostText(raw, {
    法力: Number(a.法力?.上限 ?? 0),
    血量: Number(a.血量?.上限 ?? 0),
    神识: Number(a.神识?.上限 ?? 0),
  });
};
const queue = EnhancedActionQueueManager.getInstance();
const wallet = useWallet();

/**
 * 整装对象：空串是自己，否则是 社交.关系 的键。
 * 只列好感度 ≥ 90 的人，别人的包不给翻。
 */
const target = ref('');
const route = useRoute();
const relationships = computed(() => (gs.relationships || {}) as Record<string, any>);
const npcTargets = computed(() => npcEquipTargets(relationships.value));
const targetNpc = computed(() => (target.value ? relationships.value[target.value] ?? null : null));
const targetName = computed(() => (targetNpc.value ? String(targetNpc.value.名字 || target.value) : '自己'));

// 人物名录的「去整装」带 ?equip=名字 过来，直接选中那个人
onMounted(() => {
  const want = route.query.equip;
  if (typeof want === 'string' && want && npcTargets.value.some((t) => t.id === want || t.name === want)) {
    const hit = npcTargets.value.find((t) => t.id === want || t.name === want);
    if (hit) target.value = hit.id;
  }
});

/** 背包与装备栏都跟着整装对象走 */
const bagSource = computed<Record<string, any>>(() =>
  targetNpc.value ? (targetNpc.value.背包?.物品 ?? {}) : ((gs.inventory as any)?.物品 || {}),
);
/** 包里全部东西，含系统给 NPC 补的默认行头：格架要看得见它们 */
const bagItems = computed<Item[]>(() =>
  Object.entries(bagSource.value)
    .filter(([, v]) => v && typeof v === 'object')
    .map(([id, v]) => ({ ...(v as Item), 物品ID: (v as Item).物品ID || id })),
);
/** 物品栏列表：默认行头不在这里露脸（只占槽，不是一件「东西」） */
const allItems = computed<Item[]>(() => bagItems.value.filter((it) => !isDefaultOutfit(it)));

const equipSlotIds = computed<Record<string, unknown>>(() =>
  targetNpc.value ? npcEquipSlots(targetNpc.value) : ((gs.equipment || {}) as Record<string, unknown>),
);

const tab = ref<'items' | 'wealth'>('items');

// ─── 筛选 ───
const query = ref('');
const typeFilter = ref('');
const sortKey = ref<'default' | 'quality' | 'name'>('default');
const QUALITY_ORDER = ['凡', '黄', '玄', '地', '天', '仙', '神', '圣', '道'];
const presentTypes = computed(() => [...new Set(allItems.value.map((i) => i.类型).filter(Boolean))]);

const items = computed(() => {
  const q = query.value.trim();
  let arr = allItems.value.filter((i) => (!q || i.名称.includes(q)) && (!typeFilter.value || i.类型 === typeFilter.value));
  if (sortKey.value === 'quality') {
    arr = [...arr].sort((a, b) =>
      QUALITY_ORDER.indexOf(qualityKey(b.品质)) - QUALITY_ORDER.indexOf(qualityKey(a.品质))
      || toNumber((b.品质 as any)?.grade) - toNumber((a.品质 as any)?.grade));
  } else if (sortKey.value === 'name') {
    arr = [...arr].sort((a, b) => a.名称.localeCompare(b.名称, 'zh'));
  }
  return arr;
});

const clearFilters = () => {
  query.value = '';
  typeFilter.value = '';
};

// ─── 选中 ───
const selectedId = ref('');
const detailOpen = ref(false);
const selected = computed(() => allItems.value.find((i) => i.物品ID === selectedId.value) || null);
const select = (id: string) => {
  selectedId.value = id;
  detailOpen.value = true;
};

/**
 * 换整装对象：财产页说的是自己身上的钱，替别人整装时收回物品页；
 * 选中的那件未必在新包里，一并清掉。
 */
watch(target, () => {
  if (target.value && tab.value === 'wealth') tab.value = 'items';
  selectedId.value = '';
  detailOpen.value = false;
});

// ─── 展示辅助 ───
const TYPE_ICON: Record<string, unknown> = { 功法: BookOpen, 材料: Gem };
const typeIcon = (t: string) => TYPE_ICON[t] || Package;
/** 装备按部位画简图（戒指、外套、护腕各一张），丹药 / 符篆 按类出图 */
const slotOf = (it: Item) => slotOfItem(it);
const glyphAt = (it: Item) => glyphKeyOfItem(it.类型, slotOf(it), it.名称);

// 只认槽位：背包里的 已装备 会跟槽位脱节，拿它兜底的话，脱下来的东西还挂着「已装备」的印
const isEquipped = (it: Item) => equippedIds.value.includes(it.物品ID);
const isCultivating = (it: Item) => it.类型 === '功法' && (gs.cultivation as any)?.修炼功法?.物品ID === it.物品ID;
const canUse = (it: Item) => it.类型 === '符篆' || it.类型 === '丹药'
  || (it.类型 !== '装备' && it.类型 !== '功法' && !!(it as any).使用效果);
const skillsOf = (it: Item) => (it.类型 === '功法' && Array.isArray((it as any).功法技能) ? (it as any).功法技能 : []);
/**
 * [R56] 功法描述用模板句（属性 / 境界天花板 / 所需灵根），品级不进描述；
 * 其它物品照旧用存档里的 描述。
 */
const descOf = (it: Item) => (it.类型 === '功法' ? techniqueDescOf(it as any) : it.描述 || '暂无描述');
const effectLines = (it: Item, key: string) => flattenEffect((it as any)[key]);

const formatNumber = (n: number) => {
  const v = Math.round(n * 100) / 100;
  return v >= 10000 ? `${(v / 10000).toFixed(v >= 100000 ? 1 : 2)}万` : v.toLocaleString('zh-CN');
};
/** 货币金额按原样给：不缩写（2.00万 看不出到底带了多少）、不加单位、不加千分位 */
const exactNumber = (n: number) => String(Math.round((Number(n) || 0) * 100) / 100);

// ─── 物品操作（带忙碌锁） ───
const busyIds = ref(new Set<string>());
const isBusy = (it: Item) => busyIds.value.has(it.物品ID);
const undoCount = ref(queue.getUndoActionsCount());

/**
 * 装备与卸下的落点：
 *   自己 → 交给动作队列（带撤回历史，属性加成也一并加减）
 *   NPC → 直接改 NPC 自己的 装备/背包 再整档回写。NPC 的增幅是现算的，不写后天八司。
 */
const equipCore = async (it: Item, slotKey?: string): Promise<boolean> => {
  const npc = targetNpc.value;
  if (!npc) return queue.equipItem(it, slotKey);
  const save = gs.toSaveData();
  const lived = (save as any)?.社交?.关系?.[target.value];
  if (!save || !lived) {
    toast.error('取不到这个人的存档记录，这次换装没做');
    return false;
  }
  const res = npcEquip(lived, it, slotKey);
  if (!res.ok) {
    toast.error(res.message);
    return false;
  }
  gs.loadFromSaveData(save);
  const saved = await gs.saveGame();
  if (!saved) toast.error('存档没写进去，这次换装可能白做');
  else toast.success(`已替${targetName.value}换上《${it.名称}》`);
  return true;
};

const unequipCore = async (it: Item): Promise<boolean> => {
  const npc = targetNpc.value;
  if (!npc) return queue.unequipItem(it);
  const save = gs.toSaveData();
  const lived = (save as any)?.社交?.关系?.[target.value];
  if (!save || !lived) {
    toast.error('取不到这个人的存档记录，这次卸装没做');
    return false;
  }
  const res = npcUnequip(lived, it.物品ID);
  if (!res.ok) {
    toast.error(res.message);
    return false;
  }
  gs.loadFromSaveData(save);
  await gs.saveGame();
  return true;
};

/** 右键物品：能放进当前格就放当前格，放不下按部位自己找 */
const quickEquip = (it: Item) => {
  if (it.类型 !== '装备') {
    toast.info(`《${it.名称}》不是装备，装不上去`);
    return;
  }
  if (isEquipped(it)) {
    toast.info(`《${it.名称}》已经穿在身上了`);
    return;
  }
  const prefer = canPlaceAt(it, activeSlot.value) ? activeSlot.value : undefined;
  void act(it, 'equip', prefer);
};

type Act = 'equip' | 'unequip' | 'cultivate' | 'stop' | 'use' | 'discard';
const act = async (it: Item, kind: Act, slotKey?: string) => {
  if (isBusy(it)) return;
  let qty = 1;
  if (kind === 'use' || kind === 'discard') {
    const isTalisUse = kind === 'use' && it.类型 === '符篆';
    if (it.数量 > 1) {
      const n = await askQuantity({
        title: isTalisUse ? '激发符篆' : kind === 'use' ? '使用物品' : '丢弃物品',
        itemName: it.名称,
        max: it.数量,
        confirmText: isTalisUse ? '激发' : kind === 'use' ? '使用' : '丢弃',
        danger: kind === 'discard',
      });
      if (!n) return;
      qty = n;
    } else if (kind === 'discard') {
      const ok = await confirmDialog({ title: '丢弃物品', message: `丢弃《${it.名称}》？丢弃后可在页头撤销。`, confirmText: '丢弃', danger: true });
      if (!ok) return;
    }
  }
  busyIds.value = new Set(busyIds.value).add(it.物品ID);
  try {
    if (kind === 'equip') await equipCore(it, slotKey);
    else if (kind === 'unequip') await unequipCore(it);
    else if (kind === 'cultivate') await queue.cultivateItem(it);
    else if (kind === 'stop') await queue.stopCultivation(it);
    else if (kind === 'use') await queue.useItem(it, qty);
    else await queue.discardItem(it, qty);
  } finally {
    const next = new Set(busyIds.value);
    next.delete(it.物品ID);
    busyIds.value = next;
    undoCount.value = queue.getUndoActionsCount();
  }
};

// ─── 装备槽 ───
/** 17 个具名槽的当前状态：槽里只存物品ID，名称与品级回背包查 */
const slotViews = computed<EquipCellView[]>(() =>
  EQUIP_SLOTS.map((meta) => {
    const id = slotItemIdOf(equipSlotIds.value[meta.key]);
    const item = id ? bagItems.value.find((it) => it.物品ID === id) || null : null;
    return { key: meta.key, label: meta.label, group: meta.group, item };
  }),
);
const equippedIds = computed(() =>
  slotViews.value.map((s) => s.item?.物品ID).filter((id): id is string => !!id),
);
// 系统补的默认行头不算「已装备」：它只占格，穿不出任何效果，算进来会让人以为自己有三件装备
const equippedCount = computed(() => slotViews.value.filter((s) => s.item && !isDefault(s.item)).length);

const tabs = computed(() => [
  { key: 'items', label: '物品装备', count: `${equippedCount.value}/${EQUIP_SLOTS.length}` },
  { key: 'wealth', label: '财产', hidden: !!target.value },
]);

const activeSlot = ref('头部');
const activeMeta = computed(() => equipSlotMeta(activeSlot.value));
/** 装备栏收的是「法宝」标签，但凡俗兵器（刀剑手枪）也算，所以面板把两样都写出来 */
const activeTagText = computed(() => {
  const meta = activeMeta.value;
  if (!meta) return '';
  return meta.group === 'treasure' ? '法宝 · 兵器' : meta.tags.join(' / ');
});
const activeItem = computed(() => slotViews.value.find((s) => s.key === activeSlot.value)?.item ?? null);
/** 当前格里的东西值多少：三块增幅 + 特殊效果 */
const panelLines = computed(() => {
  const it = activeItem.value;
  if (!it) return [];
  return [...equipmentBonusLines(it), ...effectLines(it as Item, '特殊效果')];
});
/** 能放进当前格的装备（已在身上的不算） */
const placeable = computed(() =>
  allItems.value.filter((it) => it.类型 === '装备' && !isEquipped(it) && canPlaceAt(it, activeSlot.value)),
);
/** 详情页的增幅：装备统一走三块增幅合成后的文案 */
const itemBonusLines = computed(() => {
  const it = selected.value;
  if (!it) return [];
  return it.类型 === '装备' ? equipmentBonusLines(it) : effectLines(it, '装备增幅');
});
/** 物品页选中一件装备时，图上给它亮出能放的格子 */
const placeableSlotKeys = computed(() => {
  const it = selected.value;
  if (!it || it.类型 !== '装备' || isEquipped(it)) return [];
  return EQUIP_SLOTS.filter((m) => canPlaceAt(it, m.key)).map((m) => m.key);
});
/** [物品履历] 这件东西怎么来的、被谁穿过 —— 系统每回合按数据变化记的账 */
const historyLines = computed(() => (selected.value ? itemHistoryLines(selected.value) : []));
const equipTo = (it: Item) => void act(it, 'equip', activeSlot.value);
/** 系统给 NPC 补的默认行头：看得见、换得掉，但卸不下来 */
const isDefault = (it: Item | null) => isDefaultOutfit(it);

// ─── 财产 ───
const coinBusy = ref(false);
const exchange = async (id: string, dir: 'up' | 'down') => {
  coinBusy.value = true;
  try {
    if (dir === 'up') await wallet.exchangeUp(id);
    else await wallet.exchangeDown(id);
  } finally {
    coinBusy.value = false;
  }
};
const removeCoin = async (id: string, name: string) => {
  const ok = await confirmDialog({
    title: '删除币种',
    message: `删除「${name}」并清空其数量？之后剧情里仍可能由 AI 重新创建。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  coinBusy.value = true;
  try {
    await wallet.removeCurrency(id);
  } finally {
    coinBusy.value = false;
  }
};

/**
 * [现金] 现代背景的纸币：列出常用币种，点金额直接改。
 * 模型有时漏写、有时写错金额，玩家需要能自己订正（写入走钱包同一条落盘路径）。
 */
const CASH_CHOICES = [
  { id: '人民币', name: '人民币' },
  { id: '美元', name: '美元' },
  { id: '欧元', name: '欧元' },
  { id: '日元', name: '日元' },
  { id: '英镑', name: '英镑' },
  { id: '港币', name: '港币' },
] as const;
const cashChoices = computed(() =>
  CASH_CHOICES.map((c) => ({
    ...c,
    amount: wallet.cashRows.value.find((r) => r.id === c.id)?.amount ?? 0,
  }))
);
const editCash = async (id: string, name: string) => {
  const amount = await askQuantity({
    title: `设定${name}现金`,
    message: '填当前实际持有的金额；填 0 表示没有。',
    min: 0,
    max: 1e12,
    defaultValue: cashChoices.value.find((c) => c.id === id)?.amount ?? 0,
    confirmText: '保存',
  });
  if (amount === null) return;
  coinBusy.value = true;
  try {
    await wallet.setCash(id, amount);
    toast.success(`现金已更新：${wallet.cashText.value || '无'}`);
  } finally {
    coinBusy.value = false;
  }
};

// ─── 页头 ───
const syncing = ref(false);
const syncFromTavern = async () => {
  syncing.value = true;
  try {
    await characterStore.reloadFromStorage();
  } finally {
    syncing.value = false;
  }
};
const undo = async () => {
  await queue.undoLastAction();
  undoCount.value = queue.getUndoActionsCount();
};

// ─── 本地物品库 ───
const libraryOpen = ref(false);
const libraryBusy = ref('');
/**
 * 取用：复制一件进自己背包。
 *
 * 取用一律进玩家行囊，与「整装对象」无关 —— 替人整装翻的是别人的包，
 * 往里塞东西该由剧情给，不该由取用按钮给。
 */
const takeFromItemLibrary = async (entry: LibItemEntry) => {
  if (libraryBusy.value) return;
  libraryBusy.value = entry.id;
  try {
    const item = takeFromLibrary(entry);
    const inv = JSON.parse(JSON.stringify(gs.inventory || {})) as any;
    inv.物品 = inv.物品 || {};
    inv.物品[item.物品ID] = item;
    gs.updateState('inventory', inv);
    await characterStore.saveCurrentGame();
    toast.success(`已取用《${item.名称}》，放进你的行囊`);
  } catch (e) {
    toast.error(e instanceof Error ? `取用失败：${e.message}` : '取用失败');
  } finally {
    libraryBusy.value = '';
  }
};

usePageActions(() => [
  { key: 'library', title: '本地物品库', icon: LibraryBig, onClick: () => { libraryOpen.value = true; } },
  { key: 'undo', title: '撤销上次操作', icon: Undo2, onClick: undo, hidden: undoCount.value === 0 },
  { key: 'sync', title: '从酒馆同步', icon: RefreshCw, onClick: syncFromTavern, busy: syncing.value, hidden: !isTavernEnv() },
]);
</script>

<style scoped>
.inv-page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  height: 100%;
  min-height: 0;
  padding-top: 0.5rem;
}

.inv-search {
  width: 200px;
}

.inv-body {
  min-height: 0;
}

/* ---------- 格架 ---------- */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  gap: 0.6rem;
  margin: 0;
  padding: 0 0.25rem 1rem 0;
  list-style: none;
}

.tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  width: 100%;
  aspect-ratio: 1 / 1.08;
  padding: 0.5rem 0.35rem 0.4rem;
  border: 1px solid color-mix(in srgb, var(--quality) 45%, var(--cc-border));
  border-radius: 6px;
  background: radial-gradient(circle at 50% 38%, color-mix(in srgb, var(--quality) 14%, transparent), var(--gm-block) 70%);
  color: var(--quality);
  cursor: pointer;
  transition: border-color 0.2s ease, transform 0.2s ease, box-shadow 0.2s ease;
}

.tile:hover {
  border-color: color-mix(in srgb, var(--quality) 80%, transparent);
  transform: translateY(-1px);
}

.tile.active {
  border-color: var(--cc-gold);
  box-shadow: 0 0 0 2px rgba(var(--cc-gold-rgb), 0.35);
}

.tile-name {
  max-width: 100%;
  overflow: hidden;
  font-size: 13px;
  /* 物品名按品级染色（--quality 由 tile 上的 qualityTone 注入） */
  color: var(--quality, var(--cc-text));
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tile-qty {
  position: absolute;
  top: 4px;
  left: 4px;
  min-width: 20px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--cc-inset);
  color: var(--cc-text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.tile-seal {
  position: absolute;
  top: 4px;
  right: 4px;
  font-size: 12px;
}

/* ---------- 详情 ---------- */
.detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.d-head {
  display: flex;
  align-items: center;
  gap: 0.9rem;
}

.d-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, color-mix(in srgb, var(--quality) 22%, transparent), var(--gm-block-2) 70%);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--quality) 50%, transparent);
  color: var(--quality);
}

.d-name {
  font-size: 26px;
}

.d-meta {
  margin: 0.2rem 0 0;
  font-size: 13px;
  color: var(--cc-text-2);
  /* 只在「 · 」后面换行：「数量 5」这类词组不许拆成两行 */
  word-break: keep-all;
}

.d-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin: 0.8rem 0 0;
}

.d-desc {
  margin: 0.9rem 0 0;
}

.detail .gm-section {
  margin-top: 1.1rem;
}

/* 符篆：撕开之后的那一句放正，纸墨与结算口径退成小字 */
.talis-line {
  margin: 0 0 0.4rem;
}

.lines {
  margin: 0;
  padding-left: 1.1rem;
  font-size: 14px;
  line-height: 1.8;
  color: var(--cc-text);
}

/* 履历是流水账：字号与颜色压一档，别跟「装备增幅」抢注意力 */
.lines.history {
  font-size: 13px;
  line-height: 1.75;
  color: var(--cc-text-2);
}

.skills {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.skills li {
  padding: 0.55rem 0.7rem;
  border-left: 2px solid rgba(var(--cc-gold-rgb), 0.4);
  background: var(--gm-block-2);
}

.skills b {
  font-size: 15px;
  font-weight: 500;
}

.sk-meta {
  display: block;
  font-size: 12px;
  color: var(--cc-text-2);
}

.skills p {
  margin: 0.25rem 0 0;
  font-size: 14px;
  line-height: 1.7;
  color: var(--cc-text-2);
}

.gm-detail-foot {
  flex-wrap: wrap;
}

/* ---------- 整装：左格架 右背包 ---------- */
/* 两栏各自滚动，页面本身不滚。窄屏在断点里收成一栏。 */
.loadout {
  display: grid;
  grid-template-columns: minmax(330px, 0.82fr) minmax(0, 1.18fr);
  gap: 1rem;
  flex: 1;
  min-height: 0;
  align-items: stretch;
}

.loadout-gear {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  min-width: 0;
  min-height: 0;
  padding-right: 0.25rem;
  overflow-y: auto;
}

.loadout-bag {
  min-height: 0;
}

.gear-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.45rem 0.8rem;
}

.gear-target {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.gear-target select {
  min-width: 132px;
  max-width: 230px;
}

.gear-count {
  margin: 0;
  font-size: 14px;
  color: var(--cc-text-2);
}

.gear-count b {
  font-size: 18px;
  color: var(--cc-gold);
}

.gear-slots {
  min-width: 0;
}

.bag-hint {
  margin: 0 0 0.55rem;
  font-size: 12.5px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.slot-panel {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-height: 190px;
  padding: 0.9rem 1rem 1rem;
  border: 1px solid color-mix(in srgb, var(--quality, var(--cc-border)) 40%, var(--cc-border));
  border-radius: 8px;
  background: linear-gradient(160deg, color-mix(in srgb, var(--quality, transparent) 8%, transparent), transparent 60%), var(--gm-block);
}

.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.6rem;
  padding-bottom: 0.45rem;
  border-bottom: 1px solid var(--gm-line);
}

.panel-title {
  margin: 0;
  font-family: var(--cc-calligraphy);
  font-size: 20px;
  font-weight: 400;
  letter-spacing: 0.1em;
  color: var(--cc-gold);
}

.panel-tag {
  font-size: 12px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.panel-item {
  margin: 0.5rem 0 0;
  font-family: var(--cc-calligraphy);
  font-size: 22px;
  font-weight: 400;
  letter-spacing: 0.06em;
}

.panel-meta {
  margin: 0;
  font-size: 12.5px;
  color: var(--cc-text-2);
}

.panel-desc {
  margin: 0.35rem 0 0;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--cc-text-2);
}

.panel-lines {
  margin: 0.15rem 0 0;
  font-size: 13px;
  line-height: 1.7;
}

.panel-btn {
  align-self: flex-start;
  margin-top: 0.3rem;
}

.panel-empty {
  margin: 0.6rem 0 0;
  font-size: 13px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.panel-sub {
  margin: 0.9rem 0 0.35rem;
}

.placeable {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  max-height: 220px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.placeable-btn {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  width: 100%;
  padding: 0.3rem 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 4px;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--cc-text);
  text-align: left;
  cursor: pointer;
}

.placeable-btn:hover:not(:disabled) {
  border-color: var(--cc-gold);
  background: color-mix(in srgb, var(--cc-gold) 8%, transparent);
}

.placeable-btn em {
  font-style: normal;
  font-size: 11.5px;
  color: var(--cc-text-3, var(--cc-text-2));
}

/* ---------- 现金 ---------- */
.cash {
  margin: 1rem 0 0.4rem;
  padding: 0.85rem 1rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.22);
  border-radius: 10px;
  background: var(--cc-surface, rgba(248, 244, 232, 0.6));
}

.cash.empty {
  border-style: dashed;
  opacity: 0.9;
}

.cash-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.6rem;
}

.cash-hint {
  font-size: 11.5px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.cash-line {
  margin: 0.35rem 0 0.5rem;
  font-size: 15px;
  font-weight: 600;
  color: var(--cc-text);
}

.cash-line.muted {
  font-weight: 400;
  color: var(--cc-text-3, var(--cc-text-2));
}

/* 六个币种排成三列：一行硬挤在一起时「欧元 记账 / 日元 记账」会糊成一片，
   分列之后每个币种的名称与金额各自对齐，扫一眼就能数清身上带了多少钱。 */
.cash-rows {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.45rem 1.1rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

@media (max-width: 720px) {
  .cash-rows {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* 币种名占固定宽度，金额从同一列起排：一列列对齐，扫起来才知道哪个数字属于哪个币种 */
.cash-rows li {
  display: grid;
  grid-template-columns: 4.6em minmax(0, 1fr);
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.cash-amount.is-empty {
  border-style: dashed;
  color: var(--cc-text-3, var(--cc-text-2));
  font-weight: 500;
}

.cash-name {
  font-size: 12px;
  color: var(--cc-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cash-amount {
  display: inline-flex;
  align-items: baseline;
  justify-self: start;
  gap: 2px;
  min-height: 26px;
  padding: 0 0.55rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.3);
  border-radius: 999px;
  background: var(--cc-bg-soft, rgba(255, 255, 255, 0.7));
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--cc-text);
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.cash-amount:hover:not(:disabled) {
  border-color: var(--cc-gold);
  background: #ffffff;
}

.cash-amount small {
  font-weight: 400;
  color: var(--cc-text-3, var(--cc-text-2));
}

/* ---------- 财产 ---------- */
.wealth {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  max-width: 900px;
}

.wealth-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid rgba(var(--cc-gold-rgb), 0.28);
}

.wealth-total {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  margin: 0.4rem 0 0;
}

.wealth-total b {
  font-family: var(--cc-calligraphy);
  font-size: 44px;
  font-weight: 400;
  line-height: 1;
  color: var(--cc-gold);
}

.wealth-total span {
  font-size: 14px;
  color: var(--cc-text-2);
}

.market {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0;
  font-size: 14px;
  color: var(--cc-text);
}

.market span {
  color: var(--cc-text-2);
}

.coins {
  margin: 0;
  padding: 0;
  list-style: none;
}

.coin {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 1rem;
  padding: 0.85rem 0.25rem;
  border-bottom: 1px solid var(--gm-line);
}

.coin-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--gm-block-2);
  color: var(--cc-text-2);
}

.coin.stone .coin-mark {
  background: color-mix(in srgb, var(--q-rare) calc(8% + var(--tier) * 8%), transparent);
  color: var(--q-rare);
}

.coin-main,
.coin-amount {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  min-width: 0;
}

.coin-main b {
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.08em;
}

.coin-main small,
.coin-amount small {
  font-size: 12px;
  color: var(--cc-text-3);
}

.coin-amount {
  align-items: flex-end;
}

.coin-amount b {
  font-size: 18px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.coin-ops {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.wealth-note {
  margin: 1rem 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--cc-text-3);
}

@media (max-width: 1100px) {
  .loadout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 0.75rem;
  }

  .gear-target .gm-label {
    display: none;
  }
}

@media (max-width: 768px) {
  .inv-search {
    width: 140px;
  }

  .grid {
    grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  }

  /* 窄屏改成单列纵向滚动。继续用 grid + flex:1 会在窗口矮时把背包列表
     压到装备详情面板上面，出现「右键物品…」和「头部」叠在一起。 */
  .loadout {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 1rem;
    overflow-y: auto;
  }

  .loadout-gear,
  .loadout-bag {
    flex: 0 0 auto;
    width: 100%;
    min-height: 0;
    overflow: visible;
  }

  .loadout-gear {
    padding-right: 0;
  }

  .slot-panel {
    min-height: 0;
  }

  .coin {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }

  .coin-ops {
    grid-column: 2 / -1;
    justify-content: flex-end;
  }
}
</style>
