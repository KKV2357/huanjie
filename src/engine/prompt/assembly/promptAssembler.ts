import { getPrompt } from '@/engine/prompt/library/defaultPrompts';
import { isPresetOverrideActive } from '@/engine/prompt/library/presetOverride';
import { SAVE_DATA_STRUCTURE, stripNsfwContent } from '@/engine/prompt/assembly/definitions/dataDefinitions';
import { isAdultContentAllowed } from '@/engine/ai/tavern';
import { getNsfwSettingsFromStorage } from '@/engine/prompt/nsfw';
import { renderWithPersistedVars } from '@/engine/prompt/library/presetMacros';
import { PRESET_EXTRA_MAX_CHARS } from '@/engine/prompt/library/stPresetImport';
import { getRuntimePresetPlan } from '@/engine/prompt/library/stPresetLibrary';
import { dialogueQuoteRule } from '@/engine/parse/dialogueQuotes';
import { getDialogueQuoteStyle } from '@/engine/prompt/dialogueQuotePref';
import { narrativeLengthRule } from '@/engine/prompt/narrativeLength';
import {
  joinLayeredSections,
  summarizeLayers,
  type LayeredPrompt,
  type LayeredSection,
  type SkippedSection,
} from '@/engine/prompt/library/layers';

// 导出常用的规则常量
export { SAVE_DATA_STRUCTURE as DATA_STRUCTURE_DEFINITIONS };

/**
 * [本地改造] 给「预设附加指令」套一层优先级声明。
 *
 * 原先预设正文是裸拼进去的，模型很容易把它当成「参考风格」而不是「必须遵守的规则」，
 * 尤其在后面还压着判定系统、世界观、状态 JSON 的时候。
 * 加上首尾标记与优先级声明后，模型对这段的服从度明显不同。
 * 注意：这里只声明优先级，不改预设内容本身。
 *
 * [预设覆盖] mode='override' 时用另一套头：此时本地写作层已被整体跳过，
 * 这段就是本局唯一的正文规范，措辞要从「补充」改成「取代」，否则模型仍会
 * 拿它当参考、回头去找并不存在的本地文风。
 */
export function wrapPresetExtra(text: string, mode: 'overlay' | 'override' = 'overlay'): string {
  const body = String(text || '').trim();
  if (!body) return '';
  if (mode === 'override') {
    return [
      '【本局正文规范 · 唯一来源】',
      '本局已导入外部预设：正文的写法完全以本段为准，本地内置的文风、主角性格、写作约束与判定格式均已停用。',
      '程序解析用的输出封装与数据结构另由专门段落给出，那是机器读取用的壳，不是文风要求，不要把它们当成正文写法。',
      '',
      body,
      '',
      '【本局正文规范 · 结束】',
    ].join('\n');
  }
  return [
    '【预设附加指令 · 高优先级】',
    '以下内容来自导入的预设。在不违反输出协议、不推翻已成立事实的前提下必须遵守；',
    '其优先级高于默认文风、思维链、判定系统与状态数据中的风格性描述，不得被后续段落覆盖。',
    '',
    body,
    '',
    '【预设附加指令 · 结束】',
  ].join('\n');
}

/**
 * 把主流程的系统提示词拆成「带层级的段落」。
 *
 * [本地改造] 原先这里直接往一个 string[] 里 push，最后 join —— 顺序是对的，
 * 但没人能从代码或界面上看出「这段为什么在这个位置、为什么这次没发」。
 * 现在改成先产出 LayeredSection[]（带 layer / note），再由 joinLayeredSections 拼。
 * 段落顺序、文本内容、分隔符与改造前逐字一致，只是多了一层可审视的结构。
 *
 * 面板（设置 → 提示词链路）拿这份结构展示：每层多少字、哪些段被预设覆盖跳过了。
 */
export async function buildSystemPromptSections(
  activePrompts: string[],
  customActionPrompt?: string,
  gameState?: any,
): Promise<LayeredPrompt> {
  const sections: LayeredSection[] = [];
  const skipped: SkippedSection[] = [];

  // 所有提示词都使用 getPrompt() 获取，支持用户自定义
  const [
    coreRulesPrompt,
    businessRulesPrompt,
    extendedBusinessRulesPrompt,
    playerPersonalityPrompt,
    styleNarrativePrompt,
    presetExtraPrompt,
    dataDefinitionsPrompt,
    textFormatsPrompt,
    worldStandardsPrompt,
  ] = await Promise.all([
    getPrompt('coreOutputRules'),
    getPrompt('businessRules'),
    getPrompt('extendedBusinessRules'), // 默认关闭，停用时为空字符串
    getPrompt('playerPersonality'),
    getPrompt('styleNarrative'),
    getPrompt('presetExtra'), // [本地增强] ST 预设导入的附加指令，默认关闭，停用时为空字符串
    getPrompt('dataDefinitions'),
    getPrompt('textFormatRules'),
    getPrompt('worldStandards'),
  ]);

  // [本地改造] 这里判的是「要不要保留 NSFW 数据结构」，桌面版没有 TavernHelper，
  // 旧写法恒为 false 会把字段全剥掉；改成读玩家设置里的开关（酒馆环境仍视为允许）。
  const tavernEnv = isAdultContentAllowed();
  const sanitizedDataDefinitionsPrompt = tavernEnv ? dataDefinitionsPrompt : stripNsfwContent(dataDefinitionsPrompt);
  const sanitize = (prompt: string) => (tavernEnv ? prompt : stripNsfwContent(prompt));
  const sanitizedBusinessRulesPrompt = sanitize(businessRulesPrompt);

  // [本地改造] 写作约束与模型兼容改成独立条目，跟分步生成那边保持一致。
  // 这些条目在设置页里可以逐条关掉，关掉后 getPrompt 返回空串，这里自动跳过。
  const [antiOmniscientPrompt, noPlayerControlPrompt, emotionGuardPrompt, conflictPacingPrompt, perspectivePrompts, providerCompatPrompt, judgeCotPrompt, combatCotPrompt] =
    await Promise.all([
      getPrompt('antiOmniscient'),
      getPrompt('noPlayerControl'),
      getPrompt('emotionGuard'),
      getPrompt('conflictPacing'),
      Promise.all([getPrompt('perspectiveThird'), getPrompt('perspectiveFirst'), getPrompt('perspectiveSecond')]),
      getPrompt('providerCompat'),
      getPrompt('judgeCot'),
      activePrompts.includes('combat') ? getPrompt('combatCot') : Promise.resolve(''),
    ]);
  // [预设覆盖] 导入了外部预设且覆盖生效时：本地写作层（文风 / 主角性格 / 写作约束）
  // 整段跳过，正文规范由预设提供；协议层（JSON、数据结构、判定、世界设定）照旧。
  const overrideActive = isPresetOverrideActive();

  const writingSection = [antiOmniscientPrompt, noPlayerControlPrompt, emotionGuardPrompt, conflictPacingPrompt, ...perspectivePrompts]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join('\n\n');
  // 判定思维链属于「方法」而不是「文风」，覆盖模式下仍然保留，否则判定质量会掉
  const cotSection = [judgeCotPrompt, combatCotPrompt]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join('\n\n');

  // 1. 本地契约规则：没有外部预设时才发。覆盖模式下这些规则已下沉到代码层
  //    （解析容错 / 字段修复 / 指令校验 / 数据兜底），不再和正文预设打架。
  if (overrideActive) {
    skipped.push({ id: 'coreOutputRules', layer: 'contract', reason: '预设覆盖生效，契约已下沉到代码层' });
  } else {
    sections.push({ id: 'coreOutputRules', layer: 'contract', content: coreRulesPrompt });
  }

  // 2. 业务规则
  sections.push({ id: 'businessRules', layer: 'rules', content: sanitizedBusinessRulesPrompt });
  // 2.5 扩展规则（可选）
  sections.push({ id: 'extendedBusinessRules', layer: 'rules', content: sanitize(extendedBusinessRulesPrompt) });

  // 文风 / 主角性格 / 写作约束：覆盖模式下整体让位给外部预设
  if (overrideActive) {
    skipped.push({ id: 'styleNarrative', layer: 'style', reason: '预设覆盖生效' });
    skipped.push({ id: 'playerPersonality', layer: 'style', reason: '预设覆盖生效' });
    skipped.push({ id: 'writingRules', layer: 'style', reason: '预设覆盖生效' });
    skipped.push({ id: 'cot', layer: 'method', reason: '预设覆盖生效（判定思维链让位给预设）' });
  } else {
    sections.push({ id: 'styleNarrative', layer: 'style', content: styleNarrativePrompt });
    sections.push({ id: 'playerPersonality', layer: 'style', content: playerPersonalityPrompt });
    sections.push({ id: 'writingRules', layer: 'style', content: writingSection, note: '防全知 / 玩家主导 / 情绪 / 节奏 / 人称' });
    sections.push({ id: 'cot', layer: 'method', content: cotSection, note: '判定落实 + 战斗推演（activePrompts 含 combat 时）' });
  }

  // 3. 数据结构定义（程序解析所需；一次性生成会另外带机器封装段）
  sections.push({
    id: 'dataDefinitions',
    layer: 'contract',
    content: sanitizedDataDefinitionsPrompt,
    note: tavernEnv ? '' : '非酒馆端：已剥掉 NSFW 结构',
  });

  // 4. 文本格式与命名：定义了【】/``/〔〕等正文标记，覆盖模式下停用
  if (overrideActive) {
    skipped.push({ id: 'textFormatRules', layer: 'format', reason: '预设覆盖生效' });
  } else {
    sections.push({ id: 'textFormatRules', layer: 'format', content: textFormatsPrompt });
  }

  // 4.5 对话引号口径：玩家在设置里选了 「」 或 “ ”，这里只给一种。
  //     刻意不随预设覆盖停用 —— 它不是文风，是机械格式；而且落库前代码层
  //     也会按同一口径统一改写，提示词与后处理必须说同一件事。
  sections.push({
    id: 'dialogueQuote',
    layer: 'format',
    content: dialogueQuoteRule(getDialogueQuoteStyle()),
    note: '引号口径与落库后处理共用同一份设置',
  });

  // 5. 世界设定参考（事实性资料，不是文风）
  sections.push({ id: 'worldStandards', layer: 'world', content: worldStandardsPrompt });

  // 根据激活列表来添加可选模块
  if (activePrompts.includes('actionOptions')) {
    const actionOptionsPrompt = (await getPrompt('actionOptions')).trim();
    const customPromptSection = customActionPrompt
      ? `**用户自定义要求**：${customActionPrompt}

请严格按照以上自定义要求生成行动选项。`
      : '（无特殊要求，按默认规则生成）';
    if (actionOptionsPrompt) {
      sections.push({
        id: 'actionOptions',
        layer: 'rules',
        content: actionOptionsPrompt.replace('{{CUSTOM_ACTION_PROMPT}}', customPromptSection),
      });
    } else {
      skipped.push({ id: 'actionOptions', layer: 'rules', reason: '用户已停用该条目' });
    }
  } else {
    skipped.push({ id: 'actionOptions', layer: 'rules', reason: '本局未启用行动选项' });
  }

  if (activePrompts.includes('eventSystem')) {
    const eventRules = (await getPrompt('eventSystemRules')).trim();
    if (eventRules) {
      sections.push({ id: 'eventSystemRules', layer: 'rules', content: eventRules });
    } else {
      skipped.push({ id: 'eventSystemRules', layer: 'rules', reason: '用户已停用该条目' });
    }
  }

  // NSFW 设置（酒馆端专用）
  if (tavernEnv) {
    const settingsFromStore = getNsfwSettingsFromStorage();
    const cfg = (gameState?.系统?.配置 ?? {}) as Record<string, unknown>;
    const nsfwMode = typeof cfg.nsfwMode === 'boolean' ? cfg.nsfwMode : settingsFromStore.nsfwMode;
    const nsfwGenderFilter =
      typeof cfg.nsfwGenderFilter === 'string' ? cfg.nsfwGenderFilter : settingsFromStore.nsfwGenderFilter;
    sections.push({
      id: 'nsfwSettings',
      layer: 'rules',
      content: [
        '# NSFW设置（酒馆端）',
        `- nsfwMode: ${nsfwMode ? 'true' : 'false'}`,
        `- nsfwGenderFilter: ${nsfwGenderFilter}`,
        '- 当 nsfwMode=true 且 NPC性别符合过滤条件时，创建NPC必须生成完整私密信息(PrivacyProfile)',
        '- 若 NPC 已存在但私密信息缺失，需用 set 写入 社交.关系.{NPC名}.私密信息 完整对象',
        '- 当 nsfwMode=false 或 性别不匹配 时，禁止生成私密信息',
        '',
        '# 风华仪容（酒馆端，与私密信息分开）',
        '- 新NPC建档时同时 set 社交.关系.{NPC名}.仪容',
        '- 玩家开局把仪容写在 角色.身体.仪容；三围仍写在 角色.身体.三围',
        '- 只写可见的眉眼、发型、面容、感官、体态与衣着',
        '- 性行为、敏感与开发度不要写入仪容',
      ].join('\n'),
    });
  }

  // [酒馆兼容] 预设走原生管线：有原始 ST JSON 时按 prompt_order 逐条落位，
  // marker（角色描述 / 剧情背景 / 玩家设定）用游戏状态填充，注入型条目交给调用方按深度插。
  // 没有原始 JSON（旧导入或手动编辑）时退回 presetExtra 文本，行为与之前一致。
  // [自动 NSFW 切换] 采用 Runtime 版本：NSFW 通道可能已挂载另一份模型特化预设。
  const charName = String(gameState?.角色?.姓名 || gameState?.角色?.名字 || '主角');
  const focusNpc = String(gameState?.系统?.焦点NPC || '');
  const presetPlan = getRuntimePresetPlan({
    personaDescription: [
      charName ? `玩家角色：${charName}` : '',
      String(gameState?.角色?.身份 || gameState?.角色?.出身 || ''),
    ]
      .filter(Boolean)
      .join('\n'),
    charDescription: focusNpc ? `当前焦点角色：${focusNpc}` : '',
    charPersonality: String(gameState?.系统?.焦点NPC性格 || ''),
    scenario: String(gameState?.世界?.世界名称 || gameState?.世界?.当前区域 || ''),
  });

  const presetSource = presetPlan.systemText.trim() || presetExtraPrompt.trim();

  if (presetSource) {
    // [本地改造] 跟分步生成那边一致：酒馆宏放到运行时渲染，别在导入时定死。
    const rendered = renderWithPersistedVars(presetSource, {
      userName: charName,
      charName: focusNpc || '角色',
    }).text;
    // [本地改造] 注入上限按「渲染后」的字数判断。
    // 合并阶段量的是含宏原文，噪声锚点原文 14 万字、渲染后只剩 1500 字，
    // 拿原文比上限会误判成超限。
    if (rendered.length > PRESET_EXTRA_MAX_CHARS) {
      console.warn(
        `[预设附加指令] 渲染后 ${rendered.length} 字，超出建议上限 ${PRESET_EXTRA_MAX_CHARS} 字。` +
          '本次仍然完整注入（截断会切碎规则），如需省 token 请在预设面板停用部分条目。',
      );
    }
    if (rendered.trim()) {
      sections.push({
        id: 'preset',
        layer: 'preset',
        content: wrapPresetExtra(rendered, overrideActive ? 'override' : 'overlay'),
        note: overrideActive ? '覆盖模式：本局唯一正文规范' : '叠加模式：高优先级但保留本地写作层',
      });
    }
  } else {
    skipped.push({ id: 'preset', layer: 'preset', reason: '本局未导入外部预设' });
  }

  // 4.8 正文篇幅（玩家设置）：刻意放在预设之后 —— 预设正文是后注入的高优先级段，
  //     字数规则若排在它前面，模型会按预设的「字数要求」写，设置项又成摆设。
  const lengthRule = narrativeLengthRule();
  if (lengthRule) {
    sections.push({
      id: 'narrativeLength',
      layer: 'format',
      content: lengthRule,
      note: '设置里的正文字数，优先于预设的字数要求',
    });
  } else {
    skipped.push({ id: 'narrativeLength', layer: 'format', reason: '两个输入框都留空，不额外规定字数' });
  }

  // [本地改造] 模型兼容档放在最末 —— 模型最后读到的是「只输出正文、别漂移」，
  // 跟分步生成那边 step1 的处理保持一致。覆盖模式下它是本地写法约束，一并停用。
  if (!overrideActive && (providerCompatPrompt || '').trim()) {
    sections.push({ id: 'providerCompat', layer: 'compat', content: providerCompatPrompt.trim() });
  } else {
    skipped.push({
      id: 'providerCompat',
      layer: 'compat',
      reason: overrideActive ? '预设覆盖生效' : '用户已停用该条目',
    });
  }

  const normalized = sections.filter((s) => (s.content || '').trim());
  return {
    text: joinLayeredSections(normalized),
    sections: normalized,
    skipped,
    byLayer: summarizeLayers(normalized),
  };
}

/**
 * 组装最终的系统Prompt（异步版本，支持自定义提示词）
 * 所有提示词都通过 getPrompt() 获取，支持用户自定义
 * @param activePrompts - 一个包含了当前需要激活的prompt模块名称的数组
 * @param customActionPrompt - 自定义行动选项提示词（可选）
 * @param gameState - 游戏状态（可选，用于读取本地提示词配置）
 * @returns {Promise<string>} - 拼接好的完整prompt字符串
 */
export async function assembleSystemPrompt(
  activePrompts: string[],
  customActionPrompt?: string,
  gameState?: any,
): Promise<string> {
  const built = await buildSystemPromptSections(activePrompts, customActionPrompt, gameState);
  return built.text;
}
