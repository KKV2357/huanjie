<template>
  <div class="stat-block">
    <!-- 血量 / 法力 / 神识 / 寿元：带进度条，沿用 VitalRow -->
    <VitalRow v-for="v in vitals" :key="v.key" :info="v" />

    <!-- 防御 / 移速 / 三条恢复：只有数值，没有进度条 -->
    <div v-for="row in extras" :key="row.key" class="gm-meter stat-row">
      <div class="gm-meter-row">
        <span>{{ row.key }}</span>
        <b>{{ row.value }}<i v-if="row.unit" class="unit">{{ row.unit }}</i></b>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import VitalRow from '@/ui/components/game/VitalRow.vue';
import type { VitalInfo } from '@/shared/utils/gameDisplay';
import type { CharacterStats } from '@/engine/rules/character/characterStats';
import { fateDisplayInt } from '@/shared/constants/fateAttributes';

const props = defineProps<{
  vitals: VitalInfo[];
  stats: CharacterStats;
}>();

/**
 * 九项里剩下的五项。
 * 防御同时给「防御值」和「减伤%」：减伤是 100×7×体魄÷(7×体魄+3000) 算出来的，
 * 不是防御值本身，所以两个都得写，否则玩家会以为 2000 防御 = 2000% 减伤。
 * 移速同时给「移速点」和「实际速度」：4 移速点 = 1 m/s，
 * 只写 2000 点玩家没有尺度感，补一个「实际 500 m/s」才知道那是御空全速（不是起步爆发）。
 * 三条恢复后面挂「×N倍」，让玩家知道这是境界带来的恢复倍率。
 *
 * 显示口径：点数（防御值/移速点/三条恢复）**截断取整、不四舍五入**；
 * 减伤% 与 m/s 是换算单位，保留各一位小数。
 */
const extras = computed(() => {
  const s = props.stats;
  const bonus = s.恢复倍率 && s.恢复倍率 !== 100 ? `×${(s.恢复倍率 / 100).toFixed(1)}` : '';
  return [
    { key: '防御', value: fateDisplayInt(s.防御), unit: `减伤 ${s.减伤}%` },
    { key: '移速', value: fateDisplayInt(s.移速), unit: `实际 ${s.实际速度} m/s` },
    { key: '血量恢复', value: fateDisplayInt(s.血量恢复), unit: `/日${bonus}` },
    { key: '法力恢复', value: fateDisplayInt(s.法力恢复), unit: `/日${bonus}` },
    { key: '神识恢复', value: fateDisplayInt(s.神识恢复), unit: `/日${bonus}` },
  ];
});
</script>

<style scoped>
.stat-block {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.stat-row .gm-meter-row b {
  font-variant-numeric: tabular-nums;
}

.stat-row .unit {
  margin-left: 0.15rem;
  font-size: 11px;
  font-style: normal;
  color: var(--cc-text-3);
}
</style>
