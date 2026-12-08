<!--
  生图管理（独立页）
  ---------------------------------------------------------------------------
  首页「生图管理」与游戏内左侧栏「生图管理」指向同一个 GalleryPage，
  这里只补一层壳：返回、标题、页头按钮。

  GalleryPage 的导出/清空由页面自己通过 usePageActions 声明，
  在游戏内由 GameView 的页头渲染；独立页没有 GameView，故由本壳渲染。
-->
<template>
  <div class="api-view">
    <header class="av-head">
      <button type="button" class="cc-btn small av-back" @click="goBack">
        <ArrowLeft :size="15" />
        <span>{{ $t('返回') }}</span>
      </button>

      <div class="av-title">
        <div class="header-emblem" aria-hidden="true"><span class="emblem-glyph">枢</span></div>
        <div class="av-title-text">
          <h1>{{ $t('生图管理') }}</h1>
          <span>{{ $t('生图渠道、三类用途与画风模板') }}</span>
        </div>
      </div>

      <div class="av-tools">
        <button
          v-for="btn in actions"
          :key="btn.key"
          type="button"
          class="cc-btn small"
          :class="{ primary: btn.primary, danger: btn.danger }"
          :title="$t(btn.title)"
          :disabled="btn.disabled || btn.busy"
          @click="btn.onClick()"
        >
          <Loader2 v-if="btn.busy" :size="14" class="av-spin" />
          <component :is="btn.icon" v-else-if="btn.icon" :size="14" />
          <span>{{ $t(btn.title) }}</span>
        </button>
      </div>
    </header>

    <main class="av-body">
      <GalleryPage />
    </main>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router';
import { ArrowLeft, Loader2 } from 'lucide-vue-next';
import GalleryPage from '@/ui/views/game/GalleryPage.vue';
import { useCurrentPageActions } from '@/app/composables/usePageActions';

const router = useRouter();

/** 页面自己声明的页头按钮（导入 / 导出 / 新增） */
const actions = useCurrentPageActions();

const goBack = () => {
  // 从首页进来的概率远高于从游戏内：统一回首页，游戏内仍走 /game/api-management
  router.push('/');
};
</script>

<style scoped>
.api-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--cc-shell-bg);
  color: var(--cc-text);
}

/* ---------- 页头：返回在左，标题居中段，按钮在右 ---------- */
.av-head {
  position: relative;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.85rem;
  padding: 1rem 1.25rem;
  border-bottom: 1px solid var(--cc-border);
  flex-shrink: 0;
}

.av-head::after {
  content: '';
  position: absolute;
  left: 1.25rem;
  right: 1.25rem;
  bottom: -1px;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(var(--cc-gold-rgb), 0.55), transparent);
}

.av-back {
  flex-shrink: 0;
}

.av-title {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
  flex: 1;
}

.header-emblem {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, rgba(var(--cc-accent-rgb), 0.25) 0%, rgba(var(--cc-accent-rgb), 0.06) 75%);
  box-shadow: 0 0 0 1px rgba(var(--cc-gold-rgb), 0.5);
}

.header-emblem::before {
  content: '';
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  border: 1px dashed rgba(var(--cc-gold-rgb), 0.4);
}

.emblem-glyph {
  font-family: var(--cc-calligraphy);
  font-size: 1.2rem;
  line-height: 1;
  color: var(--cc-accent);
}

.av-title-text {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.av-title-text h1 {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 600;
  letter-spacing: 0.16em;
  white-space: nowrap;
}

.av-title-text span {
  font-size: 0.76rem;
  color: var(--cc-text-3);
  white-space: nowrap;
}

.av-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
}

/* ---------- 内容 ---------- */
.av-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  /* GalleryPage 自身不带左右留白（游戏内由外壳提供），这里补上 */
  padding: 0.75rem 1.25rem 1rem;
  overflow: hidden;
}

.av-spin {
  animation: av-spin 1s linear infinite;
}

@keyframes av-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 窄屏：返回键 / 标题 / 按钮分三行，标题不再被挤成竖排 */
@media (max-width: 640px) {
  .av-head {
    gap: 0.6rem;
    padding: 0.75rem 1rem;
  }

  .av-title {
    flex: 1 1 100%;
    order: -1;
  }

  .av-tools {
    flex: 1 1 100%;
  }
}
</style>
