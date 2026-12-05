import { ref } from 'vue';
import { DEFAULT_DIALOGUE_QUOTE_STYLE, normalizeDialogueQuoteStyle, type DialogueQuoteStyle } from '@/engine/parse/dialogueQuotes';

/**
 * 对话引号口径的「当前值」。
 *
 * 为什么不能每次直接用 `useGameSettings()`：那个是 Vue composable（要组件上下文，
 * 还会牵进 store、主题、对话框一堆依赖），而正文清洗与提示词拼装都在纯函数里跑。
 * 这里用一个模块级 ref 做单一快照：
 *   - 设置页加载/改动时调 `setDialogueQuoteStyle` 推过来；
 *   - 读取方（正文渲染的 computed、提示词拼装）直接读它。
 * 用 ref 而不是普通变量，是为了让「切换设置后已经渲染出来的正文」当场重算 ——
 * 否则玩家改完设置，得等下一回合才看得出差别。
 */

const STORAGE_KEY = 'dad_game_settings';

/** 首次读取时翻一次存储（设置页可能还没打开过） */
function readStored(): DialogueQuoteStyle {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_DIALOGUE_QUOTE_STYLE;
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return normalizeDialogueQuoteStyle(parsed?.dialogueQuote);
  } catch {
    return DEFAULT_DIALOGUE_QUOTE_STYLE;
  }
}

export const dialogueQuoteStyle = ref<DialogueQuoteStyle>(readStored());

/** 读当前口径 */
export function getDialogueQuoteStyle(): DialogueQuoteStyle {
  return dialogueQuoteStyle.value;
}

/** 由设置页/composable 推送当前口径 */
export function setDialogueQuoteStyle(raw: unknown): DialogueQuoteStyle {
  dialogueQuoteStyle.value = normalizeDialogueQuoteStyle(raw);
  return dialogueQuoteStyle.value;
}

/** 「恢复默认」与测试用：重新对齐存储 */
export function resetDialogueQuoteCache(): DialogueQuoteStyle {
  dialogueQuoteStyle.value = readStored();
  return dialogueQuoteStyle.value;
}
