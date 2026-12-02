/**
 * 酒馆（SillyTavern）数据模型
 *
 * 本文件严格对齐 SillyTavern 官方源码里的结构定义，目的只有一个：
 * 让酒馆导出的世界书 / 预设 / 正则 / 角色卡能原样读进来、原样写回去，
 * 不在导入环节悄悄丢字段。
 *
 * 字段来源（对照 2026-11 上游）：
 *   - public/scripts/world-info.js  newWorldInfoEntryDefinition / world_info_position / world_info_logic
 *   - public/scripts/char-data.js   RegexScriptData
 *   - public/scripts/extensions/regex/engine.js  regex_placement / substitute_find_regex
 *   - default/content/presets/openai/*.json     OpenAI 预设
 */

// ───────────────────────── 世界书 ─────────────────────────

/** 次要关键词逻辑：0 任一命中 / 1 非全命中 / 2 全不命中 / 3 全部命中 */
export const WORLD_INFO_LOGIC = {
  AND_ANY: 0,
  NOT_ALL: 1,
  NOT_ANY: 2,
  AND_ALL: 3
} as const

/** 注入位置：0 角色前 / 1 角色后 / 2 作者注顶 / 3 作者注底 / 4 指定深度 / 5 示例顶 / 6 示例底 / 7 出口 */
export const WI_POSITION = {
  before: 0,
  after: 1,
  ANTop: 2,
  ANBottom: 3,
  atDepth: 4,
  EMTop: 5,
  EMBottom: 6,
  outlet: 7
} as const

export type WiPosition = (typeof WI_POSITION)[keyof typeof WI_POSITION]
export type WiLogic = (typeof WORLD_INFO_LOGIC)[keyof typeof WORLD_INFO_LOGIC]

/** 与 ST 完全一致的世界书条目；未知字段通过 index signature 原样保留 */
export interface StWorldInfoEntry {
  uid: number
  key: string[]
  keysecondary: string[]
  comment: string
  content: string
  constant: boolean
  vectorized: boolean
  selective: boolean
  selectiveLogic: WiLogic
  addMemo: boolean
  order: number
  position: WiPosition
  disable: boolean
  ignoreBudget: boolean
  excludeRecursion: boolean
  preventRecursion: boolean
  matchPersonalityDescription?: boolean
  matchCharacterDescription?: boolean
  matchCharacterPersonality?: boolean
  matchCharacterDepthPrompt?: boolean
  matchScenario?: boolean
  matchCreatorNotes?: boolean
  delayUntilRecursion: number
  probability: number
  useProbability: boolean
  depth: number
  outletName: string
  group: string
  groupOverride: boolean
  groupWeight: number
  scanDepth: number | null
  caseSensitive: boolean | null
  matchWholeWords: boolean | null
  useGroupScoring: boolean | null
  automationId: string
  role: 0 | 1 | 2 | null
  sticky: number | null
  cooldown: number | null
  delay: number | null
  characterFilter?: { names: string[]; tags: string[]; isExclude: boolean }
  triggers?: string[]
  /** 上游未来新增字段，原样保留以支持无损往返 */
  [extra: string]: unknown
}

/** 一本世界书在 ST 里的原始形态（entries 可能是数组，也可能是 uid 为键的对象） */
export interface StWorldInfoBook {
  name?: string
  entries: StWorldInfoEntry[] | Record<string, StWorldInfoEntry>
  extensions?: Record<string, unknown>
  [extra: string]: unknown
}

// ───────────────────────── 正则 ─────────────────────────

/** 作用位置，数值与 ST 保持一致 */
export const REGEX_PLACEMENT = {
  MD_DISPLAY: 0,
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6
} as const

export type RegexPlacement = (typeof REGEX_PLACEMENT)[keyof typeof REGEX_PLACEMENT]

/** 查找表达式的宏替换方式：0 不替换 / 1 原文替换 / 2 转义后替换 */
export const SUBSTITUTE_FIND_REGEX = { NONE: 0, RAW: 1, ESCAPED: 2 } as const

/** 与 ST RegexScriptData 完全一致 */
export interface StRegexScript {
  id: string
  scriptName: string
  findRegex: string
  replaceString: string
  trimStrings: string[]
  placement: RegexPlacement[]
  disabled: boolean
  markdownOnly: boolean
  promptOnly: boolean
  runOnEdit: boolean
  substituteRegex: number
  minDepth: number | null
  maxDepth: number | null
  /** 来源标记（仅本地使用，不写回 ST 格式） */
  __source?: 'global' | 'preset' | 'character' | 'scoped'
  __characterName?: string
  /**
   * 归属的预设 id（仅本地使用）。
   *
   * 预设内嵌正则是**绑在预设上**的：切到别的预设时它必须跟着关掉，
   * 否则两套预设的正则会叠在一起跑（比如两边都有「输入包裹」就会包两层）。
   * 只有打了这个标才敢在切换时动它的开关；老数据没有这个字段就原样不动。
   */
  __presetId?: string
  /**
   * 作者写进预设里的开关（仅本地使用）。
   *
   * 预设 JSON 里 `disabled: true` 表示「作者故意关掉、要用户自己决定」的那几条
   * （例如「输入包裹」与「旧用户输入」是二选一）。重新激活该预设时按这个值还原，
   * 而不是无脑全开。
   */
  __defaultDisabled?: boolean
  [extra: string]: unknown
}

// ───────────────────────── 预设 ─────────────────────────

export interface StPresetPrompt {
  identifier: string
  name: string
  system_prompt?: boolean
  role?: 'system' | 'user' | 'assistant'
  content?: string
  marker?: boolean
  forbid_overrides?: boolean
  injection_position?: number
  injection_depth?: number
  injection_order?: number
  injection_trigger?: string[]
  [extra: string]: unknown
}

export interface StPromptOrderEntry {
  identifier: string
  enabled: boolean
}

export interface StPromptOrder {
  character_id: number
  order: StPromptOrderEntry[]
}

export interface StPreset {
  prompts: StPresetPrompt[]
  prompt_order: StPromptOrder[]
  /** 采样参数与聊天补全设置，全部原样保留 */
  [extra: string]: unknown
}

/** ST 预设里会被当作「注入点」的 marker 标识 */
export const ST_MARKERS = {
  worldInfoBefore: 'worldInfoBefore',
  worldInfoAfter: 'worldInfoAfter',
  charDescription: 'charDescription',
  charPersonality: 'charPersonality',
  scenario: 'scenario',
  dialogueExamples: 'dialogueExamples',
  chatHistory: 'chatHistory',
  personaDescription: 'personaDescription'
} as const

// ───────────────────── 世界书内嵌段（character_book 形态） ─────────────────────
// 说明：本项目不导入角色卡，此结构仅用于识别某些世界书文件被包了一层
// `{ entries: [...] }` 或 `{ character_book: {...} }` 的外壳，属于世界书解析的容错路径。

export interface StCharacterBookEntry extends Omit<Partial<StWorldInfoEntry>, 'position' | 'key' | 'keysecondary' | 'content'> {
  id?: number
  keys: string[]
  secondary_keys?: string[]
  content: string
  enabled?: boolean
  insertion_order?: number
  /** 旧格式里可能是字符串（before_char / after_char / at_depth） */
  position?: string | number
  extensions?: Record<string, unknown>
}

export interface StCharacterBook {
  name?: string
  entries: StCharacterBookEntry[]
  extensions?: Record<string, unknown>
}

// ───────────────────────── 导入结果 ─────────────────────────

export interface TavernImportIssue {
  level: 'info' | 'warn' | 'error'
  message: string
}

export interface TavernImportReport {
  ok: boolean
  summary: string
  issues: TavernImportIssue[]
  stats: Record<string, number | string>
}
