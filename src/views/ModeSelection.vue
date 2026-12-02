<!-- src/views/ModeSelection.vue -->
<!--
  开始界面 · 白瓷版
  纯白底、无视频、无光点、无回纹：所有层次只由「细线 / 极淡灰面 / 黑色实心按钮」构成。
  入口结构与上一版完全一致（2 条主线 + 5 个配置入口），只是换了一套视觉。
-->
<template>
  <div class="home">
    <header class="home-head">
      <div class="home-brand">
        <span class="home-mark" aria-hidden="true">幻</span>
        <span class="home-word">幻界</span>
      </div>

      <div class="home-tools">
        <button
          type="button"
          class="home-icon-btn"
          :title="$t('切换到' + themeNextLabel)"
          :aria-label="$t('切换到' + themeNextLabel)"
          @click="toggleTheme"
        >
          <component :is="themeIcon" :size="15" />
        </button>
      </div>
    </header>

    <main class="home-main">
      <div class="home-hero">
        <h1 class="home-title">{{ $t('幻界') }}</h1>
        <p class="home-sub">{{ $t('从零创建角色，或读档继续上一次的修行。') }}</p>
      </div>

      <div class="home-primary">
        <button type="button" class="home-btn solid" @click="startNewGame">
          <Sparkles :size="17" />
          <span>{{ $t('角色创建') }}</span>
        </button>
        <button type="button" class="home-btn" @click="enterCharacterSelection">
          <History :size="17" />
          <span>{{ $t('存档读取') }}</span>
        </button>
      </div>

      <div class="home-split" aria-hidden="true">
        <span>{{ $t('导入与设置') }}</span>
      </div>

      <div class="home-grid">
        <button type="button" class="home-tile" @click="emit('open-import')">
          <FolderInput :size="15" />
          <span>{{ $t('导入') }}</span>
        </button>
        <button type="button" class="home-tile" @click="emit('open-api')">
          <Plug :size="15" />
          <span>{{ $t('API 管理') }}</span>
        </button>
        <button type="button" class="home-tile" @click="emit('open-scripts')">
          <Puzzle :size="15" />
          <span>{{ $t('插件导入') }}</span>
        </button>
        <button type="button" class="home-tile" @click="emit('open-settings')">
          <Settings :size="15" />
          <span>{{ $t('系统设置') }}</span>
        </button>
      </div>
    </main>

    <footer class="home-foot">
      <span>{{ $t('本地单机 · 数据保存在本机') }}</span>
      <small class="home-foot-qq">{{ $t('QQ群：1136258713') }}</small>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Sparkles, History, Sun, Moon, Mountain, Plug, Settings, FolderInput, Puzzle } from 'lucide-vue-next';
import { useTheme } from '@/composables/useTheme';

const { preference, toggleTheme } = useTheme();
// 三主题时代：图标表示当前主题，标题说下一次会切到哪
const themeIcon = computed(() => (preference.value === 'dark' ? Moon : preference.value === 'xianxia' ? Mountain : Sun));
const themeNextLabel = computed(() =>
  preference.value === 'light' ? '青瓷' : preference.value === 'xianxia' ? '暗夜' : '白昼',
);

const emit = defineEmits<{
  (e: 'start-creation'): void;
  (e: 'show-character-list'): void;
  (e: 'open-api'): void;
  (e: 'open-settings'): void;
  /** 导入：提示词预设 / 世界书 同一个面板的两个标签 */
  (e: 'open-import'): void;
  /** 插件导入（酒馆脚本库） */
  (e: 'open-scripts'): void;
}>();

const startNewGame = () => {
  emit('start-creation');
};

const enterCharacterSelection = () => {
  emit('show-character-list');
};
</script>

<style scoped>
/* 所有颜色都取 white-ui.css 的 --ui-* 令牌，暗色主题自动跟随，不在这里写死色值 */
.home {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  background: var(--ui-bg, #fff);
  color: var(--ui-fg, #0a0a0a);
  font-family: var(--ui-font, sans-serif);
  -webkit-font-smoothing: antialiased;
}

/* ---------- 顶栏：品牌左、状态右，一条细线收口 ---------- */
.home-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-shrink: 0;
  height: 56px;
  padding: 0 1.25rem;
  border-bottom: 1px solid var(--ui-line, #ececec);
}

.home-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
}

.home-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--ui-solid, #171717);
  color: var(--ui-on-solid, #fff);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
}

.home-word {
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.home-tools {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.home-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-fg-3, #7a7a7a);
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease, border-color 0.16s ease;
}

.home-icon-btn:hover {
  border-color: var(--ui-line, #ececec);
  background: var(--ui-bg-subtle, #fafafa);
  color: var(--ui-fg, #0a0a0a);
}

/* ---------- 主区：一条居中的窄列 ---------- */
.home-main {
  display: flex;
  flex-direction: column;
  gap: 1.75rem;
  width: 100%;
  max-width: 380px;
  margin: auto;
  padding: 3rem 1.25rem 2.5rem;
  box-sizing: border-box;
}

.home-hero {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.home-title {
  margin: 0;
  font-size: 27px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.025em;
}

.home-sub {
  margin: 0;
  color: var(--ui-fg-3, #7a7a7a);
  font-size: 13.5px;
  line-height: 1.65;
}

/* ---------- 主入口 ---------- */
.home-primary {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.home-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  width: 100%;
  min-height: 42px;
  padding: 0 1rem;
  border: 1px solid var(--ui-line-strong, #e0e0e0);
  border-radius: 10px;
  background: var(--ui-bg, #fff);
  color: var(--ui-fg, #0a0a0a);
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.home-btn:hover {
  border-color: var(--ui-line-dark, #d4d4d4);
  background: var(--ui-bg-subtle, #fafafa);
}

.home-btn.solid {
  border-color: var(--ui-solid, #171717);
  background: var(--ui-solid, #171717);
  color: var(--ui-on-solid, #fff);
}

.home-btn.solid:hover {
  border-color: var(--ui-solid-hover, #262626);
  background: var(--ui-solid-hover, #262626);
}

/* ---------- 分组分隔 ---------- */
.home-split {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--ui-fg-4, #a3a3a3);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
  user-select: none;
}

.home-split::before,
.home-split::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--ui-line, #ececec);
}

.home-split span {
  white-space: nowrap;
}

/* ---------- 配置宫格 ---------- */
.home-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
}

.home-tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  min-width: 0;
  min-height: 38px;
  padding: 0 0.5rem;
  border: 1px solid var(--ui-line, #ececec);
  border-radius: 8px;
  background: var(--ui-bg, #fff);
  color: var(--ui-fg-2, #525252);
  font-family: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.home-tile svg {
  flex-shrink: 0;
  color: var(--ui-fg-3, #7a7a7a);
}

.home-tile:hover {
  border-color: var(--ui-line-dark, #d4d4d4);
  background: var(--ui-bg-subtle, #fafafa);
  color: var(--ui-fg, #0a0a0a);
}

.home-tile.wide {
  grid-column: 1 / -1;
}

.home-btn:focus-visible,
.home-tile:focus-visible,
.home-icon-btn:focus-visible {
  outline: 2px solid var(--ui-solid, #171717);
  outline-offset: 2px;
}

/* ---------- 页脚 ---------- */
.home-foot {
  flex-shrink: 0;
  padding: 0 1.25rem 1.25rem;
  color: var(--ui-fg-4, #a3a3a3);
  font-size: 11.5px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.35rem;
}

/* 群号比版权行再轻一档：是补充信息，不该和品牌行抢注意力 */
.home-foot-qq {
  color: var(--ui-fg-4, #a3a3a3);
  font-size: 11px;
  letter-spacing: 0.02em;
  user-select: text;
}

@media (max-width: 480px) {
  .home-main {
    padding: 1.75rem 1rem 2rem;
    gap: 1.5rem;
  }

  .home-title {
    font-size: 24px;
  }
}
</style>
