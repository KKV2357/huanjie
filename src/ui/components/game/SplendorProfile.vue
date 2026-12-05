<template>
  <div class="splendor">
    <section v-if="view.summary" class="sp-sec">
      <h4 class="gm-label">外貌</h4>
      <p class="gm-prose">{{ view.summary }}</p>
    </section>

    <section v-if="view.features.length || view.colors.length || view.figure" class="sp-sec">
      <h4 class="gm-label">仙姿</h4>
      <div v-if="view.features.length || view.figure" class="sp-grid">
        <article v-for="f in view.features" :key="f.label" class="sp-card">
          <b>{{ f.label }}</b>
          <p>{{ f.text }}</p>
        </article>
        <article v-if="view.figure" class="sp-card">
          <b>体态</b>
          <p>{{ view.figure }}</p>
        </article>
      </div>
      <div v-if="view.colors.length" class="sp-chips">
        <span v-for="c in view.colors" :key="c.label" class="gm-chip">{{ c.label }} {{ c.text }}</span>
      </div>
    </section>

    <section v-if="view.measures.length || view.cup" class="sp-sec">
      <h4 class="gm-label">法身</h4>
      <div v-for="m in view.measures" :key="m.label" class="gm-meter sp-meter" style="--meter: var(--cc-gold)">
        <div class="gm-meter-row"><span>{{ m.label }}</span><b>{{ m.value }}</b></div>
        <div class="gm-meter-track"><span :style="{ width: bar(m.value) }"></span></div>
      </div>
      <div v-if="view.cup" class="sp-cup" :title="'罩杯 ' + view.cup">{{ view.cup }}</div>
    </section>

    <p v-if="!view.structured" class="gm-muted">仪容尚未入册。新结识的人物会写下眉眼、体态与衣着；已有的人可在后来的际遇中补上。</p>
  </div>
</template>

<script setup lang="ts">
import type { SplendorView } from '@/engine/rules/character/splendor';

defineProps<{ view: SplendorView }>();

const bar = (value: number) => `${Math.max(6, Math.min(100, value))}%`;
</script>

<style scoped>
.splendor {
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
  container-type: inline-size;
}

.sp-sec {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.sp-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
}

.sp-card {
  min-width: 0;
  padding: 0.7rem 0.8rem;
  border: 1px solid var(--gm-line);
  border-radius: 6px;
  background: var(--gm-block-2);
}

.sp-card b {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.16em;
  color: var(--cc-gold);
}

.sp-card p {
  margin: 0;
  font-size: 14px;
  line-height: 1.7;
  color: var(--cc-text);
}

.sp-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.sp-meter {
  max-width: 280px;
}

.sp-cup {
  width: 42px;
  height: 42px;
  margin-top: 0.2rem;
  display: grid;
  place-items: center;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.55);
  border-radius: 50%;
  background: rgba(var(--cc-gold-rgb), 0.08);
  font-family: var(--cc-calligraphy);
  font-size: 20px;
  color: var(--cc-gold);
}

@container (max-width: 640px) {
  .sp-grid {
    grid-template-columns: 1fr;
  }
}
</style>
