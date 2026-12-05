<template>
  <div class="import-page">
    <ImportPanel embedded initial-tab="prompt" />
  </div>
</template>

<script setup lang="ts">
import ImportPanel from '@/ui/components/dashboard/ImportPanel.vue';

defineOptions({ name: 'ImportPage' });
</script>

<style scoped>
/* 与其它功能页同构：撑满外壳给的内容区，滚动交给面板内部 */
.import-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--cc-text);
}
</style>
