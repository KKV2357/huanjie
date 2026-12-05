<!--
  装备格位图。

  按玩家画的排列摆 17 个空格，不画人体：
    1 头 2 面 3 颈 竖在中间；4 上衣 5 内衣 并排；6 下装 7 内裤 并排在下一行；
    8 左手 9 左指 在左，10 右手 11 右指 在右；12/13/14 装备一/二/三 竖在右侧；15 足部 收在最下面；
    16 外套（披风、斗篷、兜帽）在颈部右边，17 耳环 在面部右边。
  行列号写在 constants/equipmentSlots.ts 的 EQUIP_SLOTS 里，这里只管画格子。

  格子里装了东西就显示名字（按品级染色），空槽显示槽名。点了哪格由父组件接住。
-->
<template>
  <div class="slot-grid" role="group" aria-label="装备格">
    <button
      v-for="cell in cells"
      :key="cell.key"
      type="button"
      class="slot-cell"
      :class="{
        filled: !!cell.item,
        active: active === cell.key,
        highlight: highlight.includes(cell.key),
        treasure: cell.group === 'treasure',
        'is-default': isDefaultCell(cell.item),
      }"
      :data-key="cell.key"
      :style="{
        gridRow: cell.row,
        gridColumn: cell.span ? `${cell.col} / span ${cell.span}` : cell.col,
        '--quality': cell.item ? qualityTone(cell.item.品质) : undefined,
      }"
      :title="`${cell.no}. ${cell.label}：${cell.item?.名称 || '空'}${isDefaultCell(cell.item) ? '（默认行头）' : ''}`"
      @click="emit('select', cell.key)"
    >
      <span class="cell-no">{{ cell.no }}</span>
      <ItemGlyph class="cell-glyph" :at="cell.key" :name="cell.item?.名称" :size="24" :quality="cell.item?.品质" />
      <span class="cell-slot">{{ cell.short }}</span>
      <span v-if="cell.item" class="cell-item">{{ cell.item.名称 }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { Item } from '@/schema/game';
import { qualityTone } from '@/engine/prompt/qualityTone';
import { EQUIP_SLOTS } from '@/shared/constants/equipmentSlots';
import ItemGlyph from '@/ui/components/game/ItemGlyph.vue';

export interface EquipCellView {
  key: string;
  label: string;
  group: 'body' | 'treasure';
  item: Item | null;
}

const props = withDefaults(defineProps<{
  slots: EquipCellView[];
  active?: string;
  /** 手上那件东西能放进哪些格，给这些格加个虚线提示 */
  highlight?: string[];
}>(), { active: '', highlight: () => [] });

const emit = defineEmits<{ (e: 'select', key: string): void }>();

/** 系统给 NPC 补的默认行头：字压淡一点，但照样占格 */
const isDefaultCell = (item: Item | null) => !!item && (item as unknown as Record<string, unknown>).默认填充 === true;

/** 序号与格位都从槽位表取，别在这里另抄一份 */
const cells = computed(() =>
  props.slots.map((slot) => {
    const at = EQUIP_SLOTS.findIndex((m) => m.key === slot.key);
    const meta = at >= 0 ? EQUIP_SLOTS[at] : null;
    return {
      ...slot,
      no: at + 1,
      short: meta?.short ?? slot.label,
      row: meta?.row ?? 1,
      col: meta?.col ?? 1,
      span: meta?.span,
    };
  }),
);
</script>

<style scoped>
.slot-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  grid-template-rows: repeat(6, minmax(58px, auto));
  gap: 0.55rem;
  width: 100%;
  max-width: 520px;
}

.slot-cell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 0.35rem 0.3rem;
  border: 1px solid color-mix(in srgb, var(--quality, var(--cc-border)) 42%, var(--cc-border));
  border-radius: 5px;
  background: color-mix(in srgb, var(--quality, transparent) 8%, var(--gm-block));
  font-family: inherit;
  color: var(--cc-text);
  text-align: center;
  cursor: pointer;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}

.slot-cell:hover {
  border-color: color-mix(in srgb, var(--quality, var(--cc-gold)) 75%, var(--cc-gold));
  transform: translateY(-1px);
}

.slot-cell.active {
  border-color: var(--cc-gold);
  box-shadow: 0 0 0 2px rgba(var(--cc-gold-rgb), 0.32);
}

.slot-cell.highlight {
  border-style: dashed;
  border-color: var(--cc-gold);
}

.slot-cell.treasure {
  border-style: dashed;
}

.slot-cell.treasure.filled,
.slot-cell.treasure.active {
  border-style: solid;
}

/* 序号：照手画的那张图，左上角小字 */
.cell-no {
  position: absolute;
  top: 2px;
  left: 5px;
  font-size: 10.5px;
  line-height: 1;
  color: var(--cc-text-3, var(--cc-text-2));
  opacity: 0.75;
}

/* 部位简图：空槽压暗，有东西时跟着品级染色 */
.cell-glyph {
  margin-bottom: 1px;
  color: var(--cc-text-3, var(--cc-text-2));
  opacity: 0.7;
}

.slot-cell.filled .cell-glyph {
  color: var(--quality, var(--cc-gold));
  opacity: 0.9;
}

.cell-slot {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--cc-text-3, var(--cc-text-2));
}

.slot-cell.filled .cell-slot {
  color: color-mix(in srgb, var(--quality, var(--cc-gold)) 65%, var(--cc-text-2));
}

.cell-item {
  max-width: 100%;
  overflow: hidden;
  font-size: 13px;
  color: var(--quality, var(--cc-text-3, var(--cc-text-2)));
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 默认行头：只是占位，压淡让它不抢眼 */
.slot-cell.is-default .cell-item,
.slot-cell.is-default .cell-glyph {
  opacity: 0.55;
}

@media (max-width: 900px) {
  .slot-grid {
    gap: 0.4rem;
    grid-template-rows: repeat(6, minmax(52px, auto));
  }

  .cell-item {
    font-size: 12px;
  }
}
</style>
