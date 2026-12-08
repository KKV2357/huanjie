<!-- src/views/ModeSelection.vue -->
<!--
  开始界面 · 满幅背景版
  · 简洁模式：不铺背景，纸面铺满整窗，与旧版一致
  · 日常 / 黑夜：整幅无字水墨（start-bg-ink.png，16:9）铺满整页，
    操作区收成一张居中的宣纸卡，窗口怎么拉都跟着自适应
  · 背景就用一张静态图：不做推近、不做模糊副本、不做摆动，
    画面保持宣纸与飞白的清晰度，细看也不糊
  · 画面框任意改比例都不变形：background-size: cover 铺满，
    只在极扁 / 极窄的画框里微调取景中心，保证石峰与亭角不被裁掉
-->
<template>
  <div class="home" :class="{ 'home--plain': !homeHasArt }">
    <div v-if="homeHasArt" class="home-bg" aria-hidden="true">
      <div class="home-bg__layer" :style="bgStyle"></div>
      <div class="home-bg__veil"></div>
    </div>

    <div class="home-pane">
    <main class="home-main">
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
        <button type="button" class="home-tile" @click="emit('open-gallery')">
          <Images :size="15" />
          <span>{{ $t('生图管理') }}</span>
        </button>
        <button type="button" class="home-tile" @click="emit('open-settings')">
          <Settings :size="15" />
          <span>{{ $t('系统设置') }}</span>
        </button>
        <button type="button" class="home-tile wide" @click="emit('open-logs')">
          <ScrollText :size="15" />
          <span>{{ $t('运行日志') }}</span>
        </button>
      </div>
    </main>

    <footer class="home-foot">
      <span>{{ $t('本地单机 · 数据保存在本机') }}</span>
      <small class="home-foot-qq">{{ $t('QQ群：1136258713') }}</small>
    </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Sparkles, History, Plug, Settings, FolderInput, Images, ScrollText } from 'lucide-vue-next';
import { useTheme } from '@/app/composables/useTheme';
import bgUrl from '@/ui/assets/start/start-bg-ink.png';

/** 背景只用一张静态图，这里只给图，不给尺寸 */
const bgStyle = { backgroundImage: `url(${bgUrl})` };

const { homeHasArt } = useTheme();

const emit = defineEmits<{
  (e: 'start-creation'): void;
  (e: 'show-character-list'): void;
  (e: 'open-api'): void;
  (e: 'open-settings'): void;
  /** 导入：提示词预设 / 世界书 同一个面板的两个标签 */
  (e: 'open-import'): void;
  /** 生图管理（独立页，无存档也能进） */
  (e: 'open-gallery'): void;
  /** 运行日志（独立页，无存档也能进） */
  (e: 'open-logs'): void;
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
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--ui-bg, #fff);
  color: var(--ui-fg, #0a0a0a);
  font-family: var(--ui-font, sans-serif);
  -webkit-font-smoothing: antialiased;
}

/* 简洁模式：没有画，纸面直接铺满整窗（不给卡片留边） */
.home--plain {
  align-items: stretch;
  justify-content: flex-start;
}

/* ---------- 背景：整幅无字水墨铺满整页（静态一张画） ---------- */
.home-bg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  /* 满幅背景自己成层，滚动与缩放都不影响它 */
  contain: strict;
}

/* cover 保证任何窗口比例都铺满、不变形；不做位移与缩放，避免整幅发糊 */
.home-bg__layer {
  position: absolute;
  inset: 0;
  background-repeat: no-repeat;
  background-position: 52% 44%;
  background-size: cover;
}

/* ---------- 画框比例变化时的取景微调 ----------
   cover 保证任何窗口尺寸都铺满、不变形；这里只改取景中心：
   · 竖窄框（把窗口拉成竖的）：可见范围只剩中间一条，右移到石峰，别只剩空云
   · 超宽框（把窗口拉成横条）：上下会被裁掉，稍微上移，保住峰顶的人影
   两只极端框之间不做别的处理，比例正常时就是 50% 46% 的原构图。 */
@media (max-aspect-ratio: 1/1) {
  .home-bg__layer {
    background-position: 58% 48%;
  }
}

@media (min-aspect-ratio: 2/1) {
  .home-bg__layer {
    background-position: 52% 44%;
  }
}

/* 遮罩：上下压暗当暗角，中间不压，让卡片之外的山与人还在 */
.home-bg__veil {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(130% 92% at 50% 44%, transparent 46%, rgba(0, 0, 0, 0.3) 100%),
    linear-gradient(180deg, rgba(0, 0, 0, 0.22) 0%, transparent 26%, transparent 78%, rgba(0, 0, 0, 0.26) 100%);
}

/* ---------- 居中纸面卡 ----------
   日常 / 黑夜：一张居中的宣纸卡浮在画上，窗口怎么拉都居中；
   宽度用 min() 和视口挂钩，矮窗时卡内自己滚动，卡片本身不溢出。 */
.home-pane {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  /* 卡片收窄：内容几乎贴边，边界只留一圈窄边距 */
  width: min(66vw, 246px);
  max-height: calc(100% - 3.5rem);
  min-width: 0;
  min-height: 0;
  margin: auto;
  overflow-y: auto;
  border: 1px solid color-mix(in srgb, var(--ui-line-strong, #e0e0e0) 62%, transparent);
  border-radius: 18px;
  background: color-mix(in srgb, var(--ui-bg, #fff) 90%, transparent);
  box-shadow:
    0 32px 72px -44px rgba(0, 0, 0, 0.6),
    0 0 0 1px rgba(255, 255, 255, 0.16) inset;
  backdrop-filter: blur(7px) saturate(1.03);
  -webkit-backdrop-filter: blur(7px) saturate(1.03);
}

/* 简洁模式：回到原来的满幅纸面，卡片的所有装饰都撤掉 */
.home--plain .home-pane {
  width: 100%;
  max-height: none;
  height: 100%;
  margin: 0;
  border: none;
  border-radius: 0;
  background: var(--ui-bg, #fff);
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

/* 很矮的窗口（比如把窗口拉成一条）就把卡片贴边，别留半截阴影 */
@media (max-height: 520px) {
  .home-pane {
    max-height: 100%;
    border-radius: 0;
  }
}

/* ---------- 主区：一条居中的窄列（顶栏与标题已去掉，直接从主按钮开始） ---------- */
.home-main {
  display: flex;
  flex-direction: column;
  gap: 1.05rem;
  width: 100%;
  /* 卡片模式里 pane 只有 246px，这条上限不生效；简洁模式 pane 铺满整窗时，
     靠它把内容收回成一条居中窄列，别让入口随窗口拉成一整行 */
  max-width: 380px;
  margin: auto;
  padding: 1.25rem 0.6rem 1.15rem;
  box-sizing: border-box;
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
.home-tile:focus-visible {
  outline: 2px solid var(--ui-solid, #171717);
  outline-offset: 2px;
}

/* ---------- 页脚 ---------- */
.home-foot {
  flex-shrink: 0;
  padding: 0 0.6rem 0.9rem;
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
    padding: 1.15rem 0.55rem 1.05rem;
    gap: 0.95rem;
  }

  .home-tile {
    font-size: 12px;
    padding: 0 0.35rem;
  }
}
</style>
