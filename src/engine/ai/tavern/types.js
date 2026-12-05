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
};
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
};
// ───────────────────────── 正则 ─────────────────────────
/** 作用位置，数值与 ST 保持一致 */
export const REGEX_PLACEMENT = {
    MD_DISPLAY: 0,
    USER_INPUT: 1,
    AI_OUTPUT: 2,
    SLASH_COMMAND: 3,
    WORLD_INFO: 5,
    REASONING: 6
};
/** 查找表达式的宏替换方式：0 不替换 / 1 原文替换 / 2 转义后替换 */
export const SUBSTITUTE_FIND_REGEX = { NONE: 0, RAW: 1, ESCAPED: 2 };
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
};
