/**
 * 预设覆盖策略 —— 「本地默认预设」与「外部导入预设」的取用规则
 *
 * 玩家口径（本文件实现的就是这条）：
 *   · 没有导入外部预设   → 正文以本地默认预设为准（内置提示词全量参与）
 *   · 导入了外部预设     → 外部预设完全覆盖本地默认预设的写作层，两者不再叠加
 *
 * 「完全覆盖」现在的边界：
 *   本地写作层（文风 / 主角性格 / 字数 / 节奏 / 画面感 / 收尾 / 人称 /
 *   防全知 / 判定格式 / 模型兼容约束）全部停用，正文规范只来自外部预设。
 *
 *   程序侧契约已经下沉到代码：JSON 容错解析、字段别名修复、指令路径与值校验、
 *   开局时间 / 出生日期 / 位置 / 境界 / 属性的本地兜底。这些不需要模型“听话”，
 *   因此也不再写进正文规则里和外部预设抢注意力。
 *
 *   唯一仍会出现在提示词里的是「机器封装说明」：一次性生成时程序必须知道
 *   哪段是 text、哪段是 tavern_commands；它明确声明不是文风要求。
 *
 * 本模块只做判定，不改任何内容；拼接侧（promptAssembler / AIBidirectionalSystem /
 * characterInitializationPrompts）按 isPresetOverrideActive() 跳过本地层。
 */
import { getRuntimePreset, type StPresetData } from '@/engine/prompt/library/stPresetLibrary';

const GAME_SETTINGS_KEY = 'dad_game_settings';
/** 设置里的开关名：外部预设覆盖本地默认预设（默认开） */
export const PRESET_OVERRIDE_SETTING = 'presetOverridesLocal';

function readGameSettings(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(GAME_SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** 开关本身是否打开（默认开：只要导入了预设就覆盖） */
export function readPresetOverrideSetting(): boolean {
  const settings = readGameSettings();
  return settings[PRESET_OVERRIDE_SETTING] !== false;
}

export function savePresetOverrideSetting(enabled: boolean): void {
  const settings = readGameSettings();
  settings[PRESET_OVERRIDE_SETTING] = !!enabled;
  localStorage.setItem(GAME_SETTINGS_KEY, JSON.stringify(settings));
}

/** 当前生效的外部预设（跟随自动 NSFW 通道解析，取到的是运行时那一份） */
export function getRuntimeExternalPreset(): StPresetData | null {
  try {
    const preset = getRuntimePreset();
    if (!preset) return null;
    if (preset.enabled === false) return null;
    return preset;
  } catch {
    return null;
  }
}

/** 外部预设里真正会注入正文的条目数（启用 + 有内容） */
export function countUsableEntries(preset: StPresetData | null): number {
  if (!preset || !Array.isArray(preset.entries)) return 0;
  return preset.entries.filter((e) => e && e.enabled && String(e.content || '').trim()).length;
}

/** 是否导入了可用的外部预设（不看开关，只看有没有东西） */
export function hasExternalPreset(): boolean {
  const preset = getRuntimeExternalPreset();
  if (!preset) return false;
  if (countUsableEntries(preset) > 0) return true;
  // 极端情况：条目全空但保留了原始 JSON（走 prompt_order 原生管线）
  return !!preset.raw;
}

/**
 * 覆盖是否生效：开关打开 + 有外部预设。
 * 拼接侧只认这一个函数 —— 为 true 时本地写作层全部跳过。
 */
export function isPresetOverrideActive(): boolean {
  if (!readPresetOverrideSetting()) return false;
  return hasExternalPreset();
}

/**
 * 覆盖模式下会「整体让位给外部预设」的本地写作层条目 key。
 * 与 promptAssembler / AIBidirectionalSystem 里跳过的是同一批，
 * 提示词管理页据此给这些条目标「预设接管」——界面口径和执行口径共用一处，避免各写一份漂移。
 * 注意：机器封装、数据结构、世界设定、对话引号口径不在此列，覆盖模式下仍照常发送。
 */
export const OVERRIDDEN_PROMPT_KEYS: ReadonlySet<string> = new Set([
  // 文风槽（style slots，在提示词页单独呈现）
  'styleNarrative',
  'playerPersonality',
  // 写作约束
  'antiOmniscient',
  'noPlayerControl',
  'emotionGuard',
  'conflictPacing',
  'perspectiveThird',
  'perspectiveFirst',
  'perspectiveSecond',
  // 判定思维链（写法层面的方法）
  'judgeCot',
  'combatCot',
  // 本地契约 / 文本格式 / 模型兼容
  'coreOutputRules',
  'textFormatRules',
  'providerCompat',
]);

/** 某个提示词条目当前是否被外部预设接管（不参与生成） */
export function isPromptKeyOverridden(key: string): boolean {
  return isPresetOverrideActive() && OVERRIDDEN_PROMPT_KEYS.has(key);
}

export interface PresetOverrideStatus {
  /** 覆盖是否生效 */
  active: boolean;
  /** 开关是否打开 */
  settingOn: boolean;
  /** 是否导入了外部预设 */
  imported: boolean;
  /** 生效 / 停用的外部预设名 */
  presetName: string;
  /** 给界面用的一句话结论 */
  summary: string;
}

export function describePresetOverride(): PresetOverrideStatus {
  const settingOn = readPresetOverrideSetting();
  const preset = getRuntimeExternalPreset();
  const imported = hasExternalPreset();
  const presetName = preset?.name || '';
  const active = settingOn && imported;

  let summary: string;
  if (!imported) {
    summary = '尚未导入外部预设，正文按本地默认预设生成';
  } else if (!settingOn) {
    summary = `已导入《${presetName}》，但覆盖已关闭：外部预设作为附加指令叠加在本地默认预设之后`;
  } else {
    summary = `正文以《${presetName}》为准，本地写作层已停用（解析、校验与开局数据兜底由代码层保证）`;
  }

  return { active, settingOn, imported, presetName, summary };
}
