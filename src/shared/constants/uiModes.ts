/**
 * 界面模式：三种模式 = 原来三套主题的「人话版本」。
 *
 * 用户视角只有三档，代码里的 id 仍是 CSS 与地图调色板在用的 light / xianxia / dark，
 * 不为改名去动 CSS 选择器和 gameMapManager 的 PALETTES —— 那是三处联动，改一次要跟着改三次。
 *
 *   light    → 简洁模式：白瓷、无装饰，开始界面不铺背景图
 *   xianxia  → 日常模式：青瓷浅青、正文分类着色，开始界面铺宣传图（默认）
 *   dark     → 黑夜模式：夜山松烟、同样铺宣传图
 *
 * 本文件不碰 DOM、不碰 localStorage，所以能被 node 直接 import 做回归。
 */
export type UiModeId = 'light' | 'xianxia' | 'dark' | 'archive';

export interface UiModeMeta {
  id: UiModeId;
  /** 设置里显示的完整名字 */
  name: string;
  /** 顶栏按钮与紧凑位置的短名 */
  short: string;
  /** 设置里那句话 */
  desc: string;
  /** 开始界面是否铺宣传图当背景 */
  hasHomeArt: boolean;
  /** 是否暗底（决定 color-scheme 与暗色变体） */
  dark: boolean;
}

export const UI_MODES: UiModeMeta[] = [
  {
    id: 'light',
    name: '简洁模式',
    short: '简洁',
    desc: '纯白纸面、无装饰、无背景图，只留线条与文字',
    hasHomeArt: false,
    dark: false,
  },
  {
    id: 'xianxia',
    name: '日常模式',
    short: '日常',
    desc: '青瓷浅青纸面，开始界面铺宣传图，正文按对话 / 环境 / 心理分色',
    hasHomeArt: true,
    dark: false,
  },
  {
    id: 'dark',
    name: '黑夜模式',
    short: '黑夜',
    desc: '夜山松烟底，同样铺宣传图，夜里读长文不刺眼',
    hasHomeArt: true,
    dark: true,
  },
  {
    id: 'archive',
    name: '档案模式',
    short: '档案',
    desc: '暖米纸面 + 细棕线 + 金棕实心按钮，像一册纸质档案，不铺背景图',
    hasHomeArt: false,
    dark: false,
  },
];

export const DEFAULT_UI_MODE: UiModeId = 'xianxia';

/** 顶栏按钮的循环顺序：简洁 → 日常 → 黑夜 → 简洁 */
export const UI_MODE_CYCLE: UiModeId[] = UI_MODES.map((m) => m.id);

const BY_ID = new Map<UiModeId, UiModeMeta>(UI_MODES.map((m) => [m.id, m]));

export function isUiModeId(value: unknown): value is UiModeId {
  return value === 'light' || value === 'xianxia' || value === 'dark' || value === 'archive';
}

/** 认不出的一律按默认模式；老配置里的 auto / huanjie 也走这里 */
export function normalizeUiMode(value: unknown): UiModeId | null {
  if (isUiModeId(value)) return value;
  if (value === 'auto' || value === 'huanjie') return DEFAULT_UI_MODE;
  return null;
}

export function uiModeMeta(id: UiModeId): UiModeMeta {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_UI_MODE)!;
}

export function hasHomeArt(id: UiModeId): boolean {
  return uiModeMeta(id).hasHomeArt;
}
