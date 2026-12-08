/**
 * 全局界面模式：唯一的状态来源
 * - 三档：简洁（light）/ 日常（xianxia）/ 黑夜（dark），定义见 constants/uiModes.ts
 * - 持久化到 localStorage('theme')，写入 <html data-theme> 与 color-scheme
 *
 * 为什么 id 不改名：data-theme 同时被 CSS（:root[data-theme='xianxia']）与地图调色板
 * （utils/gameMapManager 的 PALETTES）读取，改 id 要三处一起改；对外只换显示名。
 */
import { computed, ref, watch } from 'vue';
import {
  DEFAULT_UI_MODE,
  UI_MODE_CYCLE,
  type UiModeId,
  hasHomeArt,
  normalizeUiMode,
  uiModeMeta,
} from '@/shared/constants/uiModes';

export type ThemePreference = UiModeId;
export type ResolvedTheme = ThemePreference;

const STORAGE_KEY = 'theme';

/** 顶栏按钮的循环顺序：简洁 → 日常 → 黑夜 → 简洁 */
export const THEME_CYCLE: ThemePreference[] = UI_MODE_CYCLE;

/** 短名，用于顶栏按钮与「切换到…」提示 */
export const THEME_LABELS: Record<ThemePreference, string> = {
  light: uiModeMeta('light').short,
  xianxia: uiModeMeta('xianxia').short,
  dark: uiModeMeta('dark').short,
  archive: uiModeMeta('archive').short,
};

const readInitialPreference = (): ThemePreference => {
  try {
    const stored = normalizeUiMode(localStorage.getItem(STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // 忽略存储不可用
  }
  return DEFAULT_UI_MODE;
};

const preference = ref<ThemePreference>(readInitialPreference());

const resolvedTheme = computed<ResolvedTheme>(() => preference.value);

watch(
  resolvedTheme,
  (theme) => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    // 只有黑夜是暗底；简洁与日常都按 light 画系统控件（滚动条、原生下拉、表单）
    root.style.colorScheme = uiModeMeta(theme).dark ? 'dark' : 'light';
  },
  { immediate: true },
);

watch(preference, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // 忽略存储不可用
  }
}, { immediate: true });

export function useTheme() {
  const setTheme = (value: unknown) => {
    const next = normalizeUiMode(value);
    if (next) preference.value = next;
  };

  /** 三模式循环：简洁 → 日常 → 黑夜 → 简洁 */
  const toggleTheme = () => {
    const index = THEME_CYCLE.indexOf(resolvedTheme.value);
    preference.value = THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
  };

  return {
    preference,
    resolvedTheme,
    isDark: computed(() => uiModeMeta(resolvedTheme.value).dark),
    /** 当前模式是否要在开始界面铺背景图 */
    homeHasArt: computed(() => hasHomeArt(resolvedTheme.value)),
    modeMeta: computed(() => uiModeMeta(resolvedTheme.value)),
    setTheme,
    toggleTheme,
  };
}
