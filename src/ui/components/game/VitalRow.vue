<template>
  <div class="gm-meter vital-row" :style="{ '--meter': meta.tone }">
    <div class="vital-line">
      <span class="vital-name">{{ info.key }}</span>
      <div v-if="info.showBar" class="gm-meter-track"><span :style="{ width: info.percent + '%' }"></span></div>
      <b class="vital-value" :class="{ low: info.low }">{{ info.cur }}<i v-if="info.max"> / {{ info.max }}</i></b>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { VITAL_META, type VitalInfo } from '@/shared/utils/gameDisplay';

const props = defineProps<{ info: VitalInfo }>();
const meta = computed(() => VITAL_META[props.info.key]);
</script>

<style scoped>
/*
 * 一行排开：名称 → 条 → 数值。
 * 原来名称和数值占一行、条压在下面，加上左侧图标，四项要占八行；
 * 拆成单行后图标没必要留，名称直接顶到条前面，条目少了近一半高度。
 */
.vital-line {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  font-size: 14px;
  color: var(--cc-text-2);
}

.vital-name {
  flex: 0 0 auto;
  min-width: 2.6em;
  letter-spacing: 0.15em;
  white-space: nowrap;
}

/* 条要能缩：宽度窄的容器（NPC 面板）里优先让条变短，名称和数值都不换行 */
.vital-line .gm-meter-track {
  flex: 1 1 auto;
  min-width: 1.5rem;
}

.vital-value {
  flex: 0 0 auto;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--cc-text);
  white-space: nowrap;
}

.vital-value i {
  font-style: normal;
  color: var(--cc-text-3);
}

.vital-value.low {
  color: var(--cc-danger);
}
</style>
