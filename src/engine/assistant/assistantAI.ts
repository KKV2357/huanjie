/**
 * 数据助手 —— 模型那一半
 *
 * 玩家说一句人话，模型给出「回复 + 若干条改动」，代码校验后由玩家点应用才落地。
 * 这一层只负责组装请求、约束输出格式、把回包解析成 ops；不判断改动对不对 ——
 * 那是 assistantOps 的白名单和玩家的眼睛该干的事。
 *
 * 和变量审查的区别：那边是「找矛盾」，这边是「照玩家说的改」。所以提示词里反复强调
 * 「没把握就别动」：助手最糟的结果不是不改，是自作主张改了一堆玩家没要的东西。
 */

import { aiService } from '@/engine/ai/aiService';
import { useAPIManagementStore } from '@/app/stores/apiManagementStore';
import {
  ASSISTANT_ROOTS,
  parseAssistantReply,
  validateAssistantOps,
  type AssistantOp,
} from '@/engine/assistant/assistantOps';
import { buildAssistantSnapshot, readAssistantSave } from '@/engine/assistant/assistantBridge';

export interface AssistantTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantChatResult {
  /** 助手说的话（可能只是解释，没有改动） */
  reply: string;
  /** 已过白名单的操作 */
  ops: AssistantOp[];
  /** 被拦下的条数，界面要能看见「模型想改但没让它改」 */
  rejected: number;
  /** 校验错误原文，调试与提示用 */
  errors: string[];
}

const SYSTEM_PROMPT_HEAD = `你是「幻界」这款文字修仙游戏的数据助手，坐在玩家旁边帮忙改存档。

玩家会用日常语言提要求（改名字、加属性、删记忆、调功法、清背包……）。你要做的：
1. 看懂他要改什么，从下面的路径表里挑出准确的存档路径；
2. 只改他明确要求的，不要顺手「优化」别的东西；
3. 没把握就只回话不动手 —— 宁可让他补一句，也不要猜一个路径乱写。

# 输出格式（必须是纯 JSON，不要代码块之外的任何解释）

{
  "reply": "给玩家看的一句话，说明你改了什么；没改就说清楚为什么没改",
  "ops": [
    { "op": "set",  "path": "角色.属性.气血.当前值", "value": 80, "note": "气血回满" },
    { "op": "del",  "path": "社交.记忆.短期记忆.3" },
    { "op": "push", "path": "角色.背包.物品", "value": { "物品ID": "玉佩", "名称": "羊脂玉佩", "数量": 1 } }
  ]
}

# 三种操作的语义
- set：把路径设成 value。路径不存在会逐层创建，所以「新增」也用 set。
- del：删掉这个键。数组用下标，例如 社交.记忆.短期记忆.3 删第 4 条（下标从 0 开始）。
- push：往数组末尾追加一项，只对数组有效。

# 可改的路径根（超出范围的一律会被代码驳回）
`;

const SYSTEM_PROMPT_TAIL = `# 硬规则
- 只在玩家明确要求时才产生 ops；闲聊与提问就只回 reply，ops 给空数组。
- 一次最多 40 条；同一条消息里不要重复改同一个路径。
- 元数据、系统设置、叙事历史、联机状态是存档骨架，绝对不能写。
- 数组下标必须按摘要里的顺序数，删记忆前先确认下标对不对。
- 改动要具体：不要写「把气血调高」这种模糊值，直接给数字。
- 回复用简体中文，短句，别复述路径表，别写「好的我明白了」这类空话。`;

function buildSystemPrompt(): string {
  const roots = ASSISTANT_ROOTS.map((root) => `- ${root.prefix}：${root.label}`).join('\n');
  return [SYSTEM_PROMPT_HEAD, roots, '', SYSTEM_PROMPT_TAIL].join('\n');
}

/** 助手要用的渠道配好了没：没配 API 时页面直接引导去 API 管理，别等发出去才报错 */
export function isAssistantReady(): boolean {
  try {
    const store = useAPIManagementStore();
    if (!store.isFunctionEnabled('assistant')) return false;
    const api = store.getAPIForType('assistant');
    if (!api) return false;
    // 有 Key 或有模型名都算配过：本地 Ollama / 中转可能不需要 Key，酒馆端则根本不看 Key
    return !!(String(api.apiKey || '').trim() || String(api.model || '').trim());
  } catch {
    return false;
  }
}

/** 当前助手用的渠道名，界面顶部显示，让玩家知道话费算在谁头上 */
export function assistantChannelLabel(): string {
  try {
    const api = useAPIManagementStore().getAPIForType('assistant');
    if (!api) return '未配置';
    const model = String(api.model || '').trim();
    return model ? `${api.name || api.provider}｜${model}` : api.name || api.provider || '未配置';
  } catch {
    return '未配置';
  }
}

/**
 * 发一轮对话。
 * 历史只带最近 8 轮：助手是「改数据」不是「聊天陪伴」，带太多反而让它把上文的改动又提一遍。
 */
export async function requestAssistant(input: {
  history: AssistantTurn[];
  userText: string;
}): Promise<AssistantChatResult> {
  const save = readAssistantSave();
  if (!save) throw new Error('还没有进行中的存档');

  const snapshot = buildAssistantSnapshot(save);
  const recent = input.history.slice(-8);

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: buildSystemPrompt() },
    {
      role: 'user',
      content: ['# 当前存档摘要', snapshot || '（存档是空的）', '', '下面开始是我的要求，请按 JSON 格式回答。'].join('\n'),
    },
  ];

  for (const turn of recent) {
    messages.push({ role: turn.role, content: String(turn.content || '').slice(0, 4000) });
  }
  messages.push({ role: 'user', content: input.userText });

  const raw = await aiService.generateRaw({
    ordered_prompts: messages,
    usageType: 'assistant',
    should_stream: false,
    responseFormat: 'json_object',
  });

  const parsed = parseAssistantReply(raw);
  if (!parsed) throw new Error('助手返回的不是合法 JSON');

  const validation = validateAssistantOps(parsed.ops, save);
  const rejected = parsed.ops.length - validation.ops.length;

  return {
    reply: parsed.reply || (validation.ops.length ? '改动准备好了，确认后应用。' : '这次没有要改的地方。'),
    ops: validation.ops,
    rejected,
    errors: validation.errors,
  };
}
