/**
 * 全局主题：唯一的主题状态来源
 * - 偏好：light（白昼·宣纸淡墨）/ dark（暗夜·夜山松烟）/ xianxia（古典仙侠·青瓷浅青）
 * - 持久化到 localStorage('theme')，并写入 <html data-theme> 与 color-scheme
 *
 * [本地改造] 从两主题扩到三主题。新增的「青瓷浅青」是浅青底 + 深青绿 + 金线的古典仙侠配色，
 * color-scheme 记为 light：系统控件（滚动条、原生下拉、表单）跟浅色走。
 *
 * 三个主题的 id 同时被 CSS（:root[data-theme='xianxia']）和地图调色板
 * （utils/gameMapManager 的 PALETTES）读取，改 id 要两边一起改。
 */
import { computed, ref, watch } from 'vue';

export type ThemePreference = 'light' | 'dark' | 'xianxia';
export type ResolvedTheme = ThemePreference;

const STORAGE_KEY = 'theme';

/** 顶栏按钮的循环顺序：白昼 → 青瓷 → 暗夜 → 白昼 */
export const THEME_CYCLE: ThemePreference[] = ['light', 'xianxia', 'dark'];

export const THEME_LABELS: Record<ThemePreference, string> = {
  light: '白昼',
  xianxia: '青瓷',
  dark: '暗夜',
};

const normalizePreference = (value: unknown): ThemePreference | null => {
  if (value === 'light' || value === 'dark' || value === 'xianxia') return value;
  // 旧值兜底：auto / huanjie 早就只做白昼了，别把它们静默变成别的东西
  if (value === 'auto' || value === 'huanjie') return 'light';
  return null;
};

const readInitialPreference = (): ThemePreference => {
  try {
    const stored = normalizePreference(localStorage.getItem(STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // 忽略存储不可用
  }
  return 'light';
};

const preference = ref<ThemePreference>(readInitialPreference());

const resolvedTheme = computed<ResolvedTheme>(() => preference.value);

watch(
  resolvedTheme,
  (theme) => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    // 只有暗夜是暗底；白昼与青瓷浅青都按 light 画系统控件（滚动条、原生下拉、表单）
    root.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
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
    const next = normalizePreference(value);
    if (next) preference.value = next;
  };

  /** 三主题循环：白昼 → 青绿水墨 → 暗夜 → 白昼 */
  const toggleTheme = () => {
    const index = THEME_CYCLE.indexOf(resolvedTheme.value);
    preference.value = THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
  };

  return {
    preference,
    resolvedTheme,
    isDark: computed(() => resolvedTheme.value === 'dark'),
    setTheme,
    toggleTheme,
  };
}
