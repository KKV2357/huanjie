import { ref } from 'vue';

/**
 * 对白在正文里怎么显示 —— 玩家自己选。
 *
 * 以前这件事绑在主题上：简洁模式只换字色，日常 / 黑夜画框。但口味和主题是两回事，
 * 有人用黑夜模式也嫌满屏框把文章切碎，有人用简洁模式就想要框。所以拆成独立开关：
 *
 *   auto  = 跟随主题（简洁模式纯颜色，日常 / 黑夜画框），等于升级前的观感，默认值；
 *   color = 只用字色，不画框也不加行内底色；
 *   box   = 独立成段的画框，夹在叙述里的对白加行内浅底。
 *
 * 和 dialogueQuotePref 一样用模块级 ref 做快照：正文渲染在 computed 里跑，
 * 拿不到 Vue 组件上下文；用 ref 才能让「改完设置，已经渲染出来的正文当场重算」。
 */

export type DialogueDisplay = 'auto' | 'color' | 'box';

export const DIALOGUE_DISPLAY_OPTIONS: readonly DialogueDisplay[] = ['auto', 'color', 'box'];

export const DEFAULT_DIALOGUE_DISPLAY: DialogueDisplay = 'auto';

const STORAGE_KEY = 'dad_game_settings';

export function normalizeDialogueDisplay(
  raw: unknown,
  fallback: DialogueDisplay = DEFAULT_DIALOGUE_DISPLAY,
): DialogueDisplay {
  return typeof raw === 'string' && (DIALOGUE_DISPLAY_OPTIONS as readonly string[]).includes(raw)
    ? (raw as DialogueDisplay)
    : fallback;
}

/** 首次读取时翻一次存储（设置页可能还没打开过） */
function readStored(): DialogueDisplay {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_DIALOGUE_DISPLAY;
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return normalizeDialogueDisplay(parsed?.dialogueDisplay);
  } catch {
    return DEFAULT_DIALOGUE_DISPLAY;
  }
}

export const dialogueDisplay = ref<DialogueDisplay>(readStored());

/** 读当前口径 */
export function getDialogueDisplay(): DialogueDisplay {
  return dialogueDisplay.value;
}

/** 由设置页 / composable 推送当前口径 */
export function setDialogueDisplay(raw: unknown): DialogueDisplay {
  dialogueDisplay.value = normalizeDialogueDisplay(raw);
  return dialogueDisplay.value;
}

/** 「恢复默认」与测试用：重新对齐存储 */
export function resetDialogueDisplayCache(): DialogueDisplay {
  dialogueDisplay.value = readStored();
  return dialogueDisplay.value;
}
