/**
 * 提示词链路 —— 一条链路 = 一次真实请求要用到的所有段落，按层排好
 *
 * 为什么要这个：提示词本体已经按「键 + 分类」可编辑了，但**哪段属于哪次请求**
 * 只存在于调用点的代码里（AIBidirectionalSystem 里 step1 / step2、记忆总结、
 * 事件生成……各取各的）。想改一条链路的语气，得先去翻代码确认它到底发了什么，
 * 这就是「没有装配清单」的代价。
 *
 * 这里把每条链路的段落清单显式写下来：键名 + 层级 + 说明。
 * - 主流程（turn）走 buildSystemPromptSections，是真实装配，输出与改造前逐字一致；
 * - 单条提示词的链路（变量审查 / 生图锚点）由 buildChainPrompt 直接取键拼装；
 * - 拼装发生在别处的链路（step1 / step2 / 开局 / 记忆总结）标 previewOnly，
 *   清单用于「看它发了什么」，实际拼装仍在原调用点 —— 不复制一份会漂移的逻辑。
 */

import { getPrompt, getSystemPrompts } from '@/engine/prompt/library/defaultPrompts';
import { buildSystemPromptSections } from '@/engine/prompt/assembly/promptAssembler';
import { joinLayeredSections, summarizeLayers, type LayeredSection, type PromptLayer } from '@/engine/prompt/library/layers';

/** 链路里的一段：键名 + 层 + 可选说明 */
export interface ChainSectionSpec {
  key: string;
  layer: PromptLayer;
  note?: string;
  /** 条件式段落：说明什么情况下才会下发 */
  when?: string;
}

export interface PromptChainContext {
  activePrompts?: string[];
  customActionPrompt?: string;
  gameState?: unknown;
  [key: string]: unknown;
}

export interface PromptChain {
  id: string;
  label: string;
  description: string;
  /** 这条链路用哪份 API（对应 API 管理里的功能槽位） */
  usageType?: string;
  /** 本链路的段落清单，顺序即下发顺序 */
  sections: ChainSectionSpec[];
  /** 拼装发生在别处，这里只做清单与预览 */
  previewOnly?: boolean;
  /** 真实装配：缺省按 sections 取键拼接 */
  build?: (ctx: PromptChainContext) => Promise<string>;
}

/** 主流程：真实装配，输出即请求里那段 system prompt */
async function buildTurnChain(ctx: PromptChainContext): Promise<string> {
  const built = await buildSystemPromptSections(
    ctx.activePrompts ?? ['actionOptions'],
    ctx.customActionPrompt,
    ctx.gameState,
  );
  return built.text;
}

const TURN_KEYS: ChainSectionSpec[] = [
  { key: 'coreOutputRules', layer: 'contract', note: '输出封装、指令类型、路径', when: '未启用预设覆盖时' },
  { key: 'businessRules', layer: 'rules' },
  { key: 'extendedBusinessRules', layer: 'rules', when: '用户手动启用时（默认关）' },
  { key: 'styleNarrative', layer: 'style', when: '未启用预设覆盖时' },
  { key: 'playerPersonality', layer: 'style', when: '未启用预设覆盖时' },
  { key: 'antiOmniscient', layer: 'style', when: '未启用预设覆盖时' },
  { key: 'noPlayerControl', layer: 'style', when: '未启用预设覆盖时' },
  { key: 'emotionGuard', layer: 'style', when: '未启用预设覆盖时' },
  { key: 'conflictPacing', layer: 'style', when: '未启用预设覆盖时' },
  { key: 'perspectiveThird', layer: 'style', note: '三选一，默认第三人称' },
  { key: 'judgeCot', layer: 'method', when: '未启用预设覆盖时' },
  { key: 'combatCot', layer: 'method', when: 'activePrompts 含 combat' },
  { key: 'dataDefinitions', layer: 'contract' },
  { key: 'textFormatRules', layer: 'format', when: '未启用预设覆盖时' },
  { key: 'dialogueQuote', layer: 'format', note: '代码内生成，跟随设置里的引号口径' },
  { key: 'worldStandards', layer: 'world' },
  { key: 'actionOptions', layer: 'rules', when: '本局启用行动选项' },
  { key: 'eventSystemRules', layer: 'rules', when: '本局启用世界事件' },
  { key: 'preset', layer: 'preset', when: '导入并启用了外部预设' },
  { key: 'providerCompat', layer: 'compat', when: '未启用预设覆盖时' },
];

export const PROMPT_CHAINS: PromptChain[] = [
  {
    id: 'turn',
    label: '主流程（回合）',
    description: '每回合生成正文 + 行动选项 + 游戏指令的那次请求。真实装配走 buildSystemPromptSections。',
    usageType: 'main',
    sections: TURN_KEYS,
    build: buildTurnChain,
  },
  {
    id: 'step1',
    label: '分步生成：正文',
    description: '分步模式的第 1 步，只写正文，不吐 JSON。拼装在各调用点，这里列出它实际带的段。',
    usageType: 'main',
    previewOnly: true,
    sections: [
      { key: 'coreOutputRules', layer: 'contract', note: '纯正文版契约（不带 JSON 要求）' },
      { key: 'splitGenerationStep1', layer: 'rules' },
      { key: 'styleNarrative', layer: 'style' },
      { key: 'writingRules', layer: 'style', note: '防全知 / 玩家主导 / 人称' },
      { key: 'preset', layer: 'preset', when: '导入并启用了外部预设' },
      { key: 'providerCompat', layer: 'compat' },
    ],
  },
  {
    id: 'step2',
    label: '分步生成：指令',
    description: '分步模式的第 2 步，把正文翻译成 tavern_commands。只认结构化输出，不要文风段。',
    usageType: 'instruction_generation',
    previewOnly: true,
    sections: [
      { key: 'coreOutputRules', layer: 'contract' },
      { key: 'splitGenerationStep2', layer: 'contract', note: '指令清单与必填项' },
      { key: 'dataDefinitions', layer: 'contract' },
      { key: 'textFormatRules', layer: 'format' },
    ],
  },
  {
    id: 'openingStep1',
    label: '开局：正文',
    description: '开局分步的第 1 步，纯正文。',
    usageType: 'main',
    previewOnly: true,
    sections: [
      { key: 'splitInitStep1', layer: 'rules' },
      { key: 'styleNarrative', layer: 'style' },
      { key: 'providerCompat', layer: 'compat' },
    ],
  },
  {
    id: 'openingStep2',
    label: '开局：指令',
    description: '开局分步的第 2 步，产出开局数据指令。',
    usageType: 'instruction_generation',
    previewOnly: true,
    sections: [
      { key: 'splitInitStep2', layer: 'contract' },
      { key: 'dataDefinitions', layer: 'contract' },
    ],
  },
  {
    id: 'memorySummary',
    label: '记忆总结',
    description: '短期压中期、中期压长期时的那次请求。',
    usageType: 'memory_summary',
    previewOnly: true,
    sections: [{ key: 'memorySummary', layer: 'rules', note: '{{记忆内容}} 由代码填入' }],
  },
  {
    id: 'eventGeneration',
    label: '世界事件生成',
    description: '生成一件正在发生的世界事件，注入主线。',
    usageType: 'event_generation',
    previewOnly: true,
    sections: [{ key: 'eventGeneration', layer: 'rules' }],
  },
  {
    id: 'textOptimization',
    label: '文本润色',
    description: '对已生成正文再润一遍。',
    usageType: 'text_optimization',
    previewOnly: true,
    sections: [{ key: 'textOptimization', layer: 'style' }],
  },
  {
    id: 'variableReview',
    label: '变量一致性审查',
    description: '回合后核对「正文说了什么」与「存档改了什么」：装备槽引用、背包标记、数值异常。',
    usageType: 'variable_review',
    sections: [{ key: 'variableReview', layer: 'method', note: '取证 → 判定 → 指令，三段式' }],
  },
  {
    id: 'imageAnchor',
    label: '生图锚点抽取',
    description: '从角色档案里抽出稳定的视觉特征，压成一句锚点，保证同一角色每次出图长一个样。',
    usageType: 'image_anchor',
    sections: [{ key: 'imageAnchorExtract', layer: 'method', note: '先剔除临时状态，再按固定字段填' }],
  },
];

export function getPromptChain(id: string): PromptChain | undefined {
  return PROMPT_CHAINS.find((c) => c.id === id);
}

/**
 * 按链路拼提示词。
 * 有 build 的走 build（真实装配），没有的按 sections 逐个取键 —— 空段自动跳过。
 */
export async function buildChainPrompt(id: string, ctx: PromptChainContext = {}): Promise<string> {
  const chain = getPromptChain(id);
  if (!chain) throw new Error(`未知的提示词链路：${id}`);
  if (chain.build) return await chain.build(ctx);
  const parts = await Promise.all(chain.sections.map((s) => getPrompt(s.key)));
  const sections: LayeredSection[] = chain.sections.map((s, i) => ({
    id: s.key,
    layer: s.layer,
    content: parts[i] ?? '',
    note: s.note,
  }));
  return joinLayeredSections(sections);
}

/** 链路的段落内容（面板预览用，不拼成一段） */
export async function readChainSections(
  id: string,
): Promise<{ sections: LayeredSection[]; byLayer: ReturnType<typeof summarizeLayers>; chars: number }> {
  const chain = getPromptChain(id);
  if (!chain) throw new Error(`未知的提示词链路：${id}`);
  const parts = await Promise.all(chain.sections.map((s) => getPrompt(s.key)));
  const sections: LayeredSection[] = chain.sections
    .map((s, i) => ({ id: s.key, layer: s.layer, content: parts[i] ?? '', note: s.note }))
    .filter((s) => s.content.trim());
  return {
    sections,
    byLayer: summarizeLayers(sections),
    chars: sections.reduce((n, s) => n + s.content.trim().length, 0),
  };
}

/**
 * 自检：清单里的键必须真的存在。
 * 改提示词名前忘了改链路清单，是这类「声明式清单」最常见的腐坏方式 —— 让它自己喊出来。
 */
export function validateChainRegistry(): string[] {
  const known = new Set(Object.keys(getSystemPrompts()));
  const problems: string[] = [];
  // 代码内生成、不是提示词键的段
  const codeIds = new Set(['dialogueQuote', 'search', 'preset', 'cot', 'writingRules', 'nsfwSettings']);
  for (const chain of PROMPT_CHAINS) {
    const seen = new Set<string>();
    for (const s of chain.sections) {
      if (codeIds.has(s.key)) continue;
      if (!known.has(s.key)) problems.push(`链路「${chain.label}」引用了不存在的提示词键：${s.key}`);
      if (seen.has(s.key)) problems.push(`链路「${chain.label}」重复引用：${s.key}`);
      seen.add(s.key);
    }
  }
  return problems;
}
