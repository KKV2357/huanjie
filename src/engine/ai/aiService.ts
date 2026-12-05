/**
 * 统一AI服务 - 支持酒馆和自定义API
 *
 * 双模式架构：
 * 1. 酒馆模式（Tavern）:
 *    - 主API（main）: 永远通过酒馆TavernHelper调用，使用酒馆配置的API
 *    - 辅助功能（cot/text_optimization等）: 如果配置了独立API，则使用自定义API调用
 *
 * 2. 网页模式（Web/Custom）:
 *    - 所有功能都通过配置的自定义API调用
 *    - 可为不同功能分配不同的API
 */
import axios from 'axios';
import { httpRequest, modelEndpointCandidates } from '@/platform/http/channel';
import { httpFetchResponse } from '@/platform/http/stream';
import type { APIUsageType, APIConfig as StoreAPIConfig } from '@/app/stores/apiManagementStore';
// [主动取消] 粘滞取消闸门：区分「这一轮在跑」和「玩家叫停了」，纯函数便于回归测试
import {
  createCancelGate,
  isGenerationBlocked,
  shouldDropStreamChunk,
} from '@/engine/ai/generationCancelGate';
import { chatRequestPath, geminiStreamPath, joinApiUrl, modelsRequestPath } from '@/engine/ai/apiEndpoint';
import { JSON_CAPABLE, findModelPreset } from '@/shared/data/apiProviders';
import { readNsfwModeFromStorage } from '@/engine/prompt/adultContent';
import { estimateCost } from '@/engine/ai/tokenMeter';
import { guardClaudePayload, guardGeminiPayload, guardOpenAIPayload, guardResponseText, createStreamRestorer, shouldRaiseMaxTokens, MAX_TOKENS_FLOOR } from '@/engine/ai/promptGuard';
// [插件宿主] 生成请求的接管入口（叶子模块，不反向依赖本文件，避免循环依赖）
import { isPluginInterceptActive, fetchThroughPlugins } from '@/platform/native/pluginIntercept';
import { setGenerationBridge, setBridgeRequestContext, getBridgeContext, BRIDGE_MARKER } from '@/platform/native/networkBridge';
// [插件宿主] 酒馆形状 ↔ 厂商原生体的转码（Claude / Gemini 走原生协议，插件改的是酒馆形状）
import { OPENAI_SHAPE, CLAUDE_SHAPE, GEMINI_SHAPE, type RelayShape } from '@/platform/native/pluginRelayShapes';
import {
  StreamIdleTimeoutError,
  StreamSizeLimitError,
  loadStreamGuardSettings,
  readWithIdleTimeout,
} from '@/engine/ai/streamGuard';
import { shouldKeepPartial, idleToleranceMs } from '@/engine/ai/streamRetryGuard';

/**
 * 判断上游结束原因是否意味着「正文被拦下或没写出来」。
 *
 * 这些情况下 HTTP 状态码仍是 200、SSE 也正常收完，只是 content 为空。
 * 不单独识别的话，空正文会被上层当成「模型这轮没说话」而静默通过。
 */
function isBlockedFinishReason(reason: string): boolean {
  if (!reason) return false;
  return /SAFETY|PROHIBITED|RECITATION|BLOCKLIST|SPII|content_filter|refusal|MAX_TOKENS|length/i.test(reason);
}

/** 把结束原因翻译成玩家能看懂的一句话 */
function describeFinishReason(reason: string): string {
  const r = reason.toUpperCase();
  if (/SAFETY|PROHIBITED|BLOCKLIST|SPII|CONTENT_FILTER|REFUSAL/.test(r)) {
    return `上游内容审核拦截（finishReason=${reason}）`;
  }
  if (/MAX_TOKENS|LENGTH/.test(r)) {
    return `输出预算耗尽（finishReason=${reason}），通常是思考过程占满了 maxOutputTokens`;
  }
  return `上游提前结束（finishReason=${reason}）`;
}

// ============ API提供商类型 ============
export type APIProvider = 'openai' | 'claude' | 'gemini' | 'deepseek' | 'zhipu' | 'volcengine' | 'siliconflow-embedding' | 'nai' | 'gpt-image' | 'custom';
export type ThinkingLevel = 'default' | 'off' | 'low' | 'medium' | 'high';

// ============ 配置接口 ============
export interface AIConfig {
  mode: 'tavern' | 'custom';
  streaming?: boolean;
  memorySummaryMode?: 'raw' | 'standard';
  initMode?: 'generate' | 'generateRaw';
  maxRetries?: number; // API调用失败后的重试次数，默认1
  customAPI?: {
    provider: APIProvider;  // API提供商
    url: string;
    apiKey: string;
    model: string;
    temperature?: number;
    maxTokens?: number;
    thinkingLevel?: ThinkingLevel;
    forceJsonOutput?: boolean;
    /** 酒馆预设声明的采样参数（请求期覆盖，不改全局配置） */
    topP?: number;
    presencePenalty?: number;
    frequencyPenalty?: number;
  };
}

/** 一次请求实际使用的 API 配置（显式传参，不再临时改写 this.config.customAPI） */
type CustomAPIConfig = NonNullable<AIConfig['customAPI']>;

/** 用户经常把「Bearer xxx」整段粘进密钥框，统一还原成裸 key。 */
function normalizeApiKey(raw: string | undefined): string {
  return String(raw || '').trim().replace(/^bearer\s+/i, '').trim();
}

/** 错误提示/日志兜底脱敏，避免上游回包把 key 原样带回界面。 */
function sanitizeModelErrorText(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/\b(sk|cat)-[A-Za-z0-9_-]{6,}/gi, '$1-***REDACTED***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{6,}/gi, '$1***REDACTED***')
    .replace(/([?&](?:key|api_key|apikey|token)=)[^&\s"']{6,}/gi, '$1***REDACTED***')
    .slice(0, 240);
}

/**
 * 模型列表请求失败：保留原始原因给界面，别被外层兜底文案吃掉。
 * status 供 Gemini 判断是否需要从查询参数认证切换到 Bearer 认证。
 */
class ModelFetchError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

/**
 * 统一解析各家的模型列表返回：
 * - OpenAI 兼容：{ data: [{ id }] }
 * - Gemini：{ models: [{ name }] }
 * - 部分中转站：顶层数组、{ models: ["m"] }、{ data: ["m"] }、{ results: [{ id }] }
 */
function normalizeModelList(payload: unknown): string[] {
  const root = payload as Record<string, unknown> | undefined;
  const rows: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(root?.data) ? root.data
    : Array.isArray(root?.models) ? root.models
    : Array.isArray(root?.results) ? root.results
    : [];
  const out: string[] = [];
  for (const row of rows) {
    const raw = typeof row === 'string'
      ? row
      : row && typeof row === 'object'
        ? String(
            (row as Record<string, unknown>).id ??
            (row as Record<string, unknown>).name ??
            (row as Record<string, unknown>).model ??
            (row as Record<string, unknown>).model_name ??
            ''
          )
        : '';
    const id = raw.replace(/^models\//, '').trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * 拉取模型列表的原始文本。
 *
 * 统一走 platform/http：桌面版自动走主进程代理（app:// 自定义源直连第三方 API
 * 会被 CORS 预检拦掉），移动版走 CapacitorHttp，浏览器版才用 fetch。
 *
 * 404 时换一个候选路径再试一次 —— 有一批中转站只认 `/models` 不认 `/v1/models`，
 * 只试一个地址就会表现成「填好了 url 和 key 却拿不到模型」。
 */
async function requestModelsText(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<string> {
  const attempt = async (target: string): Promise<string> => {
    const r = await httpRequest({
      url: target,
      method: 'GET',
      headers,
      timeoutMs: 15000,
      ...(signal ? { signal } : {}),
    });

    if (r.ok) return r.text;

    let msg = r.status === 0 ? r.error || '网络错误' : `HTTP ${r.status}`;
    let snippet = '';
    try {
      const body = JSON.parse(r.text);
      msg = body?.error?.message || body?.message || msg;
    } catch {
      // 网关有时回 HTML/纯文本，只截取一小段并脱敏，帮你判断是 401/404 还是站点维护。
      snippet = sanitizeModelErrorText(r.text);
      if (snippet) msg = `${msg}：${snippet}`;
    }
    console.warn('[AI服务] 模型列表请求失败', { url: target, status: r.status, via: r.via, message: msg });
    throw new ModelFetchError(typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 160), r.status);
  };

  try {
    return await attempt(url);
  } catch (error) {
    const is404 = error instanceof ModelFetchError && error.status === 404;
    if (!is404) throw error;

    const alternates = modelEndpointCandidates(url).filter((u) => u !== url);
    if (alternates.length === 0) throw error;

    console.warn('[AI服务] 模型列表 404，换候选路径重试', { from: url, to: alternates[0] });
    return await attempt(alternates[0]);
  }
}

/** 把回包文本解析成 JSON；不是 JSON 时给出能直接看懂的报错 */
function parseModelsPayload(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ModelFetchError('模型列表接口返回的不是 JSON，请检查 API 地址是否正确');
  }
}

type APIConfigInput = {
  provider: APIProvider;
  url: string;
  apiKey: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  thinkingLevel?: ThinkingLevel;
  forceJsonOutput?: boolean;
  /** 以下三项由「导入的酒馆预设」在请求期覆盖，不写回全局配置 */
  topP?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
};

const toCustomAPIConfig = (api: APIConfigInput, defaultMaxTokens = 16000): CustomAPIConfig => ({
  provider: api.provider,
  url: api.url,
  apiKey: api.apiKey,
  model: api.model,
  temperature: api.temperature ?? 0.7,
  maxTokens: api.maxTokens ?? defaultMaxTokens,
  thinkingLevel: api.thinkingLevel ?? 'default',
  forceJsonOutput: api.forceJsonOutput,
  topP: api.topP,
  presencePenalty: api.presencePenalty,
  frequencyPenalty: api.frequencyPenalty,
});

// API提供商预设配置
export const API_PROVIDER_PRESETS: Record<APIProvider, {
  url: string;
  defaultModel: string;
  name: string;
  defaultMaxTokens?: number;
  maxOutputTokens?: number;
}> = {
  openai: { url: 'https://api.openai.com', defaultModel: 'gpt-6-astra', name: 'OpenAI', defaultMaxTokens: 32000, maxOutputTokens: 128000 },
  claude: { url: 'https://api.anthropic.com', defaultModel: 'claude-fable-5-1', name: 'Claude', defaultMaxTokens: 32000, maxOutputTokens: 128000 },
  gemini: { url: 'https://generativelanguage.googleapis.com', defaultModel: 'gemini-3.8-flash', name: 'Gemini', defaultMaxTokens: 16000, maxOutputTokens: 65536 },
  deepseek: { url: 'https://api.deepseek.com', defaultModel: 'deepseek-flash', name: 'DeepSeek', defaultMaxTokens: 64000, maxOutputTokens: 384000 },
  zhipu: { url: 'https://open.bigmodel.cn', defaultModel: 'glm-5.3-flash', name: '智谱AI', defaultMaxTokens: 24000, maxOutputTokens: 128000 },
  volcengine: { url: 'https://ark.cn-beijing.volces.com', defaultModel: 'doubao-seed-evolving', name: '火山引擎(豆包)', defaultMaxTokens: 64000, maxOutputTokens: 256000 },
  'siliconflow-embedding': { url: 'https://api.siliconflow.cn', defaultModel: 'BAAI/bge-m3', name: '硅基流动(Embedding)' },
  nai: { url: 'https://create.suanbohe.com/api', defaultModel: 'nai-diffusion-4-5-full', name: 'NAI 生图' },
  'gpt-image': { url: 'https://api.openai.com', defaultModel: 'gpt-image-2.5-sunburst', name: 'GPT 生图' },
  custom: { url: '', defaultModel: '', name: '自定义(OpenAI兼容)', defaultMaxTokens: 16000, maxOutputTokens: 384000 }
};

const DEEPSEEK_V4_CONTEXT_WINDOW = 1_000_000;
const DEEPSEEK_V4_MAX_OUTPUT_TOKENS = 384_000;

export interface AIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GenerateOptions {
  user_input?: string;
  ordered_prompts?: AIMessage[];
  should_stream?: boolean;
  generation_id?: string;
  /** 功能类型，用于多API配置时选择对应的API，不填则使用主API */
  usageType?: APIUsageType;
  injects?: Array<{
    content: string;
    role: 'system' | 'assistant' | 'user';
    depth: number;
    position: 'in_chat' | 'none';
  }>;
  overrides?: {
    world_info_before?: string;
    world_info_after?: string;
  };
  onStreamChunk?: (chunk: string) => void;
  /**
   * 流式重试前通知前端清空已渲染的正文。
   *
   * 流式回调是「追加」语义：请求中途失败（空闲超时 / 断连）后重试会把整段内容
   * 从头再吐一遍，前端只会在后面继续追加，玩家就看到同一段正文出现两份。
   * 重试前必须先让消费方丢掉上一遍的残段。
   */
  onStreamReset?: () => void;
  /** 强制JSON格式输出（仅支持OpenAI兼容API，如DeepSeek）*/
  responseFormat?: 'json_object';
  /**
   * 采样参数覆盖（来自导入的酒馆预设）。
   * 酒馆预设里的 temperature / top_p / presence_penalty / frequency_penalty / openai_max_tokens
   * 在酒馆里会直接进请求体；本项目原先只把它们抽出来展示、没有真正发送，
   * 这里补上「请求期覆盖」的通道，不动用户的全局 API 配置。
   */
  sampling?: {
    temperature?: number;
    top_p?: number;
    presence_penalty?: number;
    frequency_penalty?: number;
    max_tokens?: number;
  };
  /**
   * 请求期覆盖「思考等级」，不改写 API 配置。
   *
   * 为什么需要它：思考开关 UI 只挂在主流程 API 上（MainGamePanel 的思考强度条读的是
   * getAPIForType('main')），第 2 步用的「副」API 永远停在 thinkingLevel='default' ——
   * 而 default 意味着「一个思考参数都不发」，由供应商自己决定。DeepSeek 的官方 API 默认
   * 是「思考开启 + high effort」，于是纯格式化的指令生成也要先想几十秒。
   */
  thinkingLevel?: ThinkingLevel;
}

/** 代理层把 401 装成普通 Error，浏览器直连仍是 AxiosError，两种都要认 */
function isGeminiAuth401(error: unknown): boolean {
  if (axios.isAxiosError(error)) return error.response?.status === 401;
  return error instanceof Error && /API错误 401\b/.test(error.message);
}

// ============ AI服务类 ============
class AIService {
  /**
   * 插件通道的真实实现。
   *
   * 输入是**插件改写之后**的请求体（酒馆补全端点的 body 形态，与 OpenAI 兼容体基本同构），
   * 输出是上游 SSE 的文本片段 —— 沙箱拿到后重新包成 Response 给插件读，插件再还原一遍。
   *
   * 注意：这里必须用原生 fetch，绝不能走 sendChatRequest，否则插件会拦到自己，
   * 形成「请求 → 插件 → 请求 → 插件」的死循环。
   */
  private async *bridgeGeneration(stBody: string): AsyncGenerator<string> {
    let bodyObj: Record<string, unknown>;
    try {
      bodyObj = JSON.parse(stBody || '{}') as Record<string, unknown>;
    } catch {
      throw new Error('插件返回的请求体不是合法 JSON');
    }
    // 按标记找回这次请求自己的上下文；插件把标记弄丢了才退回全局（并发下可能串线）
    const markerId = typeof bodyObj[BRIDGE_MARKER] === 'number' ? (bodyObj[BRIDGE_MARKER] as number) : undefined;
    delete bodyObj[BRIDGE_MARKER];

    const ctx = getBridgeContext(markerId);
    if (!ctx) throw new Error('插件通道缺少请求上下文（宿主未登记 endpoint）');

    // 插件可能把 stream 删了或改成 false，但前端是按 SSE 解析的，这里强制拉回流式。
    // Claude / Gemini 的原生协议和酒馆形状不同：插件改完必须转回原生体才能发上游。
    // 转码层自己决定要不要写 stream（Gemini 不认这个字段），这里不硬加。
    if (ctx.transcode) {
      bodyObj = ctx.transcode(bodyObj);
    } else {
      bodyObj.stream = true;
    }

    // 插件通道的请求由插件自己转发，这里必须保持原生 fetch，不能再套一层主进程代理
    const response = await this.fetchStreamResponse(ctx.endpoint, {
      method: 'POST',
      headers: ctx.headers,
      body: JSON.stringify(bodyObj),
      signal: this.getAbortSignal()
    }, '插件通道', false);
    if (!response.ok) {
      throw new Error(`API错误 ${response.status}: ${await response.text()}`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('插件通道：上游没有返回可读流');

    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const text = decoder.decode(value, { stream: true });
          if (text) yield text;
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* 已释放 */
      }
    }
  }

  /**
   * 发一次对话补全请求（OpenAI 兼容协议）。
   *
   * 有插件接管时：把请求伪装成酒馆补全端点交给插件的 fetch（它才能改写 body / 包住流），
   * 真正的网络请求由 bridgeGeneration 发出；插件那侧处理完的分片再流回这里。
   * 没有插件接管、或插件这条链路出错时，一律回退直连 —— 插件不能成为「装了就发不出请求」的原因。
   */
  private async sendChatRequest(
    endpoint: string,
    headers: Record<string, string>,
    bodyText: string
  ): Promise<Response> {
    let stBody: Record<string, unknown> | null = null;
    try {
      stBody = JSON.parse(bodyText || '{}') as Record<string, unknown>;
    } catch {
      stBody = null; // 体都解析不了就别谈改写了
    }
    if (stBody) {
      const relayed = await this.tryPluginRelay(endpoint, headers, stBody, OPENAI_SHAPE);
      if (relayed) return relayed;
    }
    return this.fetchStreamResponse(endpoint, {
      method: 'POST',
      headers,
      body: bodyText,
      signal: this.getAbortSignal()
    }, 'OpenAI兼容流式');
  }

  /**
   * 把请求交给插件改写的唯一入口（流式）。
   *
   * @param endpoint   真实上游地址（bridgeGeneration 会往这里发）
   * @param nativeHeaders 真实上游需要的头（含 API Key；不会进沙箱）
   * @param stBody     交给插件的**酒馆形状**请求体
   * @param shape      酒馆形状 ↔ 原生体的转码规则
   * @returns 插件那侧包好的 Response；没接管 / 失败时返回 null（调用方直连）
   */
  private async tryPluginRelay(
    endpoint: string,
    nativeHeaders: Record<string, string>,
    stBody: Record<string, unknown>,
    shape: RelayShape,
    forceStream = true
  ): Promise<Response | null> {
    if (!isPluginInterceptActive()) return null;
    try {
      const bridgeId = setBridgeRequestContext({
        endpoint,
        headers: nativeHeaders,
        provider: shape.label,
        forceStream,
        // 只把「酒馆形状的 messages」喂给插件，上游要的原生体在 fromSt 里重建
        transcode: (st) => shape.fromSt(st, stBody, forceStream)
      });
      // 交给插件的头是脱敏的：Authorization 不能出宿主，插件也不需要它
      const viaPlugin = await fetchThroughPlugins('/api/backends/chat-completions/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ ...shape.toSt(stBody), [BRIDGE_MARKER]: bridgeId })
      });
      if (viaPlugin) {
        if (!viaPlugin.ok) throw new Error(`插件通道返回 ${viaPlugin.status}`);
        return viaPlugin;
      }
    } catch (err) {
      console.warn('[AI服务-插件] 接管失败，回退直连：', err instanceof Error ? err.message : err);
    }
    return null;
  }

  /**
   * 非流式补全的插件接管。
   *
   * 插件链路对外的回包形态取决于上游：OpenAI 兼容端点被强制 stream=true 会回 SSE，
   * Gemini 原生接口不认 stream 字段、直接回 JSON。两种都要能读，所以先试 JSON，再退化到 SSE 聚合。
   * 返回 null 表示没接管，调用方走原来的 axios 路径。
   */
  private async relayNonStreamingText(
    endpoint: string,
    nativeHeaders: Record<string, string>,
    stBody: Record<string, unknown>,
    shape: RelayShape
  ): Promise<string | null> {
    const relayed = await this.tryPluginRelay(endpoint, nativeHeaders, stBody, shape, false);
    if (!relayed) return null;

    const raw = await relayed.text();
    const viaJson = shape.fullText(raw);
    if (viaJson !== null) return viaJson;

    // 整段不是 JSON：上游按 SSE 回了，重新包成流再聚合
    const wrapped = new Response(raw, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
    });
    return await this.processSSEStream(wrapped, (data) => shape.delta(JSON.parse(data) as Record<string, unknown>));
  }

  /** Claude 的 JSON 模式靠 prefill 实现：走的不是 axios 那条路时要自己把被吃掉的首字符补回来 */
  private applyJsonPrefill(text: string, responseFormat?: 'json_object'): string {
    if (responseFormat === 'json_object' && text && !text.startsWith('{')) return '{' + text;
    return text;
  }

  private config: AIConfig = {
    mode: 'tavern',
    streaming: true,
    memorySummaryMode: 'raw',
    initMode: 'generate',
    maxRetries: 1, // 默认重试1次
    customAPI: {
      provider: 'openai',
      url: '',
      apiKey: '',
      model: 'gpt-6-astra',
      temperature: 0.7,
      maxTokens: 16000,
      thinkingLevel: 'default'
    }
  };

  // 用于取消正在进行的请求
  private abortController: AbortController | null = null;
  /**
   * 所有仍在飞行中的请求控制器。
   *
   * 以前只有一个 abortController 字段，新请求调用 resetAbortState() 就把它整个换掉，
   * 于是「取消」只能打断最后一个请求；之前那个还在跑（例如正文生成时后台的记忆总结），
   * 既停不下来，也会继续往正文里写。这里把每个请求的控制器都登记下来，取消时全部 abort。
   */
  private readonly abortRegistry = new Set<AbortController>();
  private isAborted = false;

  /**
   * [主动取消 · 粘滞闸门] 玩家按下「停止」后锁死，一直到 `beginNewRound()` 才解除。
   *
   * 为什么不能只用 isAborted：`routeGeneration` 每开一次生成都会 `resetAbortState()`
   * 把 isAborted 重置成 false。于是「取消」只对当时在飞的那一个请求有效 ——
   * 流水线一往下走（第 2 步指令、润色、副模型补录、失败重试）就立刻撤销了取消，
   * 新请求照发，玩家看到的就是「点了停止，正文还在继续生成」。
   *
   * 判定逻辑在 utils/generationCancelGate.ts（纯函数，有独立回归测试）。
   */
  private readonly cancelGate = createCancelGate();

  /**
   * 最近一次流式请求的结束原因（Gemini 的 finishReason / OpenAI 的 finish_reason /
   * Claude 的 stop_reason）。
   *
   * 存在的意义：上游被内容审核拦下时通常仍返回 200，只是 content 为空。
   * 不把这个原因记下来，上层只能看到「空字符串」，误判成模型没说话，
   * 于是空正文被当成成功一路存进历史 —— 玩家看到的就是「显示成功但没有正文」。
   */
  private lastFinishReason = '';

  constructor() {
    // 注册「插件通道」的真实发请求能力：沙箱里的 net.generate 最终落到这里。
    // 放在构造函数里而不是模块顶层，是为了能用到 this.getAbortSignal() 等实例状态。
    setGenerationBridge((stBody: string) => this.bridgeGeneration(stBody));
    this.loadConfig();
  }

  /**
   * 取消所有正在进行的请求（包括重试中的请求）
   */
  cancelAllRequests() {
    console.log('[AI服务] 取消所有请求');
    this.isAborted = true;
    // [主动取消] 粘滞标记：不把这个打开，下面 abort 掉的那一个请求是停住了，
    // 但流水线下一个步骤会重新走 routeGeneration → resetAbortState → isAborted=false，
    // 取消当场被撤销。这是「取消了还在跑」最根本的一条缝。
    this.cancelGate.cancel('玩家主动停止');
    // 逐个 abort：所有在飞的请求都要停，不能只停最后一个
    for (const controller of this.abortRegistry) {
      try {
        controller.abort();
      } catch (error) {
        console.warn('[AI服务] 取消请求时出错（忽略）:', error);
      }
    }
    this.abortRegistry.clear();
    this.abortController = null;
    const tavernHelper = this.getTavernHelper();
    if (tavernHelper) {
      if (typeof (tavernHelper as any).abortGeneration === 'function') {
        (tavernHelper as any).abortGeneration();
      }
      if (typeof (tavernHelper as any).stopGeneration === 'function') {
        (tavernHelper as any).stopGeneration();
      }
      if (typeof (tavernHelper as any).cancelGeneration === 'function') {
        (tavernHelper as any).cancelGeneration();
      }
    }
  }

  /**
   * 玩家发起新一轮（发送、收下抢救正文、开新局）时调用，解除粘滞取消。
   *
   * 只有「玩家主动开始新动作」才算解除。流水线内部步骤、重试、补录都不许调它 ——
   * 否则取消又会被自己的后续步骤撤销。
   */
  beginNewRound() {
    this.cancelGate.beginNewRound();
    this.isAborted = false;
  }

  /** 供上层查询：是否处于「玩家已叫停、尚未开新一轮」状态 */
  get isCancelledByPlayer(): boolean {
    return this.cancelGate.isCancelled();
  }

  /** 供上层查询：当前还有几个请求在飞 */
  get inFlightCount(): number {
    return this.abortRegistry.size;
  }

  /**
   * 重置取消状态（在新请求开始前调用）
   * @returns 本次请求专属的控制器，调用方应在结束时交给 releaseAbortState 注销
   */
  private resetAbortState(): AbortController {
    this.isAborted = false;
    const controller = new AbortController();
    this.abortController = controller;
    this.abortRegistry.add(controller);
    return controller;
  }

  /** 请求结束后注销控制器，避免登记表无限增长 */
  private releaseAbortState(controller: AbortController) {
    this.abortRegistry.delete(controller);
    if (this.abortController === controller) {
      // 只清指针，不动 abortRegistry 里其它请求
      this.abortController = null;
    }
  }

  /**
   * 带重试的执行函数
   *
   * `guard.partialOutputChars` 用于「已经流给玩家看的正文」：超过阈值就不再重试。
   * 重试会先 onStreamReset 清屏、再从头生成一遍 —— 对慢通道（实测单回合 500 秒以上）
   * 等于把玩家已经读到的一段擦掉重写，观感就是「正文出现了又消失」。
   * 宁可把这段收下（上层会走降级提交 + 副模型补录指令），也不重来。
   * 判定本身在 utils/streamRetryGuard.ts，有独立回归测试。
   */
  private async executeWithRetry<T>(
    fn: (attemptIndex: number) => Promise<T>,
    operationName: string,
    guard?: { partialOutputChars?: () => number; onNsfwFallback?: (reason: string) => boolean }
  ): Promise<T> {
    // budget 可被 NSFW 兜底抬高一次：哪怕玩家把 maxRetries 设成 0，
    // 「判定 NSFW + 正文失败」也要保证有一次改用 API2 的机会。
    const configuredRetries = this.config.maxRetries ?? 1;
    let maxRetries = configuredRetries;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        // 在每次尝试前检查是否已取消
        if (this.isAborted) {
          console.log(`[AI服务] ${operationName} 已被取消，停止执行`);
          throw new Error('请求已被取消');
        }

        if (attempt > 0) {
          console.log(`[AI服务] ${operationName} 重试第 ${attempt}/${maxRetries} 次`);
        }

        return await fn(attempt);
      } catch (error) {
        lastError = error as Error;

        // 如果是取消操作，立即停止，不重试
        if (this.isAborted || lastError.message?.includes('取消') || lastError.message?.includes('abort')) {
          console.log(`[AI服务] ${operationName} 检测到取消信号，立即停止`);
          throw lastError;
        }

        // 已经流出一大段正文：不再重试，直接交给上层抢救提交
        const partial = guard?.partialOutputChars?.() ?? 0;
        const keep = shouldKeepPartial({ partialChars: partial, attemptIndex: attempt, maxRetries });
        if (keep.keep) {
          console.warn(
            `[AI服务] ${operationName} ${keep.reason}，放弃自动重试，改为把这段收下。原因：${lastError.message}`
          );
          throw lastError;
        }

        // [自动 NSFW 切换] 只有「本回合判定为 NSFW」+「正文失败」才切 API2。
        // 回调自己核对资格且幂等；返回 true 表示下一attempt 会走 NSFW 通道。
        // 放在 partial 守卫后面：已经流出一大段正文就不清屏重写。
        if (guard?.onNsfwFallback?.(lastError.message || '正文输出失败')) {
          maxRetries = Math.max(maxRetries, attempt + 1);
        }

        // 如果还有重试机会，等待后继续
        if (attempt < maxRetries) {
          console.warn(`[AI服务] ${operationName} 失败，准备重试:`, lastError.message);

          // 在延迟期间也检查取消状态
          const delayMs = 1000 * (attempt + 1);
          const checkInterval = 100; // 每100ms检查一次
          for (let waited = 0; waited < delayMs; waited += checkInterval) {
            if (this.isAborted) {
              console.log(`[AI服务] ${operationName} 在重试等待期间被取消`);
              throw new Error('请求已被取消');
            }
            await new Promise(resolve => setTimeout(resolve, Math.min(checkInterval, delayMs - waited)));
          }
        }
      }
    }

    throw lastError || new Error(`${operationName} 失败`);
  }

  private getAbortSignal(): AbortSignal | undefined {
    return this.abortController?.signal;
  }

  /**
   * 带「首包超时」的流式请求。
   *
   * 流式链路上原先只有 readWithIdleTimeout 在管空闲，但它拿到 reader 之后才生效：
   * 上游一直不回响应头（网关排队、连接被黑洞、供应商挂死）时，fetch 会永久挂在那里，
   * 前端就永远停在"生成中"，取消按钮也点不掉。这里给「等到响应头」这一步单独设上限，
   * 超时按空闲超时同样处理（StreamIdleTimeoutError → 上层可重试）。
   */
  /**
   * 非流式 JSON 请求统一走 platform/http 通道。
   * 桌面版由主进程 net.fetch 转发，绕开 app:// 下的 CORS 预检；
   * 浏览器版回落到 fetch。以前这里用 axios.post 直连，福利站那类中转
   * 不下发 ACAO 时会被浏览器拦掉，还被误报成「无法连接到API服务器」。
   */
  private async postJsonViaChannel(
    url: string,
    headers: Record<string, string>,
    body: unknown,
    timeoutMs = 120000
  ): Promise<any> {
    const r = await httpRequest({
      url,
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      timeoutMs,
      signal: this.getAbortSignal(),
    });
    if (!r.ok) {
      if (r.status === 0) throw new Error(r.error || '网络请求失败：请检查 API 地址、网络或代理设置');
      throw new Error(`API错误 ${r.status}: ${r.text}`);
    }
    try {
      return JSON.parse(r.text);
    } catch {
      throw new Error(`上游返回的不是 JSON：${r.text.slice(0, 200)}`);
    }
  }

  private async fetchStreamResponse(
    endpoint: string,
    init: RequestInit,
    label: string,
    useProxy = true
  ): Promise<Response> {
    const guard = loadStreamGuardSettings();

    // 桌面 / 移动端优先走主进程代理：apifuli 这类中转站不下发 CORS 头、还拒绝
    // OPTIONS 预检，渲染进程 fetch 会被浏览器拦在门口，报成「无法连接到API服务器」。
    // 没有代理（浏览器版）返回 null，继续走下面的原生 fetch。
    if (useProxy) {
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
      const proxied = await httpFetchResponse({
        url: endpoint,
        headers,
        body: typeof init.body === 'string' ? init.body : undefined,
        timeoutMs: guard.idleTimeoutMs,
        signal: init.signal as AbortSignal | undefined,
      });
      if (proxied) return proxied;
    }

    if (!guard.enabled) {
      return fetch(endpoint, init);
    }

    const outerSignal = init.signal as AbortSignal | undefined;
    const controller = new AbortController();
    let timedOut = false;

    // [高-7] 取消转发必须活到「流读完」，不能在拿到响应头时就摘掉。
    // 拿到响应头之后真正读数据的是 response.body 的 reader，它只认这个内部 controller；
    // 以前在 finally 里 removeEventListener，内部流就再没有第二个中断源 ——
    // 玩家点停止，界面显示「已停止」，上游却继续生成到下一个分片或空闲容忍上限（封顶 10 分钟），
    // 这段时间照常计费。现在监听用 { once: true } 保留，只在真的 abort 时自行解绑，
    // 请求结束后随 outerSignal 一起释放，不会累积。
    const forwardAbort = () => controller.abort();
    if (outerSignal) {
      if (outerSignal.aborted) controller.abort();
      else outerSignal.addEventListener('abort', forwardAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, guard.idleTimeoutMs);

    try {
      return await fetch(endpoint, { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) {
        console.warn(`[AI服务-流式] ${label} 等待响应头超过 ${(guard.idleTimeoutMs / 1000).toFixed(0)}s，按超时中断`);
        throw new StreamIdleTimeoutError(guard.idleTimeoutMs, 0);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private syncModeWithEnvironment() {
    this.config.mode = this.isTavernEnvironment() ? 'tavern' : 'custom';
  }

  private loadConfig() {
    try {
      const saved = localStorage.getItem('ai_service_config');
      if (saved) {
        const parsed = JSON.parse(saved);
        this.config = { ...this.config, ...parsed };
        console.log('[AI服务] 配置已加载:', this.config.mode);
        // 强制按运行环境选择默认模式：酒馆=酒馆API，非酒馆=自定义API
        this.syncModeWithEnvironment();
        return;
      }
      // 没有保存配置时：酒馆默认用酒馆模式，网页版默认用自定义API
      this.syncModeWithEnvironment();
    } catch (e) {
      console.error('[AI服务] 加载配置失败:', e);
    }
  }

  saveConfig(config: Partial<AIConfig>) {
    this.config = { ...this.config, ...config };
    // 强制按运行环境选择默认模式：酒馆=酒馆API，非酒馆=自定义API
    this.syncModeWithEnvironment();
    // 自动清理自定义API URL末尾的 /v1 和 / 后缀
    if (this.config.customAPI?.url) {
      this.config.customAPI.url = this.config.customAPI.url
        .replace(/\/v1\/?$/, '')  // 移除末尾的 /v1 或 /v1/
        .replace(/\/+$/, '');      // 移除末尾的斜杠
    }
    localStorage.setItem('ai_service_config', JSON.stringify(this.config));
    console.log('[AI服务] 配置已保存:', this.config.mode);
  }

  /**
   * 直接使用指定API配置进行测试（绕过环境检测，强制直连）
   */
  async testAPIDirectly(apiConfig: {
    provider: APIProvider;
    url: string;
    apiKey: string;
    model: string;
    temperature?: number;
    maxTokens?: number;
    thinkingLevel?: ThinkingLevel;
    forceJsonOutput?: boolean;
  }, testPrompt: string): Promise<string> {
    console.log(`[AI服务] 直接测试API: ${apiConfig.url}, model: ${apiConfig.model}`);

    // 直接用传入的配置请求（不走环境检测，也不改动全局配置，避免影响同时进行的游戏请求）
    return await this.generateWithCustomAPI(
      { user_input: testPrompt, should_stream: false },
      toCustomAPIConfig({ ...apiConfig, url: apiConfig.url.replace(/\/v1\/?$/, '').replace(/\/+$/, '') }, 1000),
    );
  }

  getConfig(): AIConfig {
    return { ...this.config };
  }

  /**
   * 获取可用模型列表
   */
  async fetchModels(): Promise<string[]> {
    if (!this.config.customAPI?.url || !this.config.customAPI?.apiKey) {
      throw new Error('请先配置API地址和密钥');
    }

    const { provider, url } = this.config.customAPI;
    const apiKey = normalizeApiKey(this.config.customAPI.apiKey);
    if (!apiKey) throw new Error('API 密钥无效，请检查是否误填了 Bearer 前缀或多余空格');
    const baseUrl = url.trim().replace(/\/+$/, '');

    try {
      switch (provider) {
        case 'gemini': {
          // Gemini API: GET /v1beta/models?key={apiKey}
          // 官方用查询参数；中转站可能改用 Bearer，401/403 时切换一次。
          const modelsPath = joinApiUrl(baseUrl, modelsRequestPath('gemini'));
          let text = '';
          try {
            text = await requestModelsText(`${modelsPath}?key=${encodeURIComponent(apiKey)}`, {}, this.getAbortSignal());
          } catch (error) {
            if (error instanceof ModelFetchError && (error.status === 401 || error.status === 403)) {
              text = await requestModelsText(
                modelsPath,
                {
                  Authorization: `Bearer ${apiKey}`,
                  'x-goog-api-key': apiKey,
                  'x-api-key': apiKey,
                  Accept: 'application/json',
                },
                this.getAbortSignal()
              );
            } else {
              throw error;
            }
          }
          const payload = parseModelsPayload(text) as { models?: unknown };
          const rows = Array.isArray(payload?.models) ? payload.models : [];
          // 中转站常省略 supportedGenerationMethods：字段存在时才按它过滤。
          const usable = rows.filter((m: any) => {
            const methods = m && typeof m === 'object' ? m.supportedGenerationMethods : null;
            return !Array.isArray(methods) || methods.includes('generateContent');
          });
          const models = normalizeModelList({ models: usable });
          if (!models.length) throw new ModelFetchError('该 API 没有返回可用的生成模型');
          return models;
        }

        case 'claude': {
          // Claude API 不提供模型列表端点，返回常用模型列表
          console.warn('[AI服务] Claude API不支持获取模型列表，返回预设模型');
          return [
            'claude-fable-5-1',
            'claude-opus-5-5',
            'claude-sonnet-5',
            'claude-haiku-4-5'
          ];
        }

        case 'siliconflow-embedding': {
          // 硅基流动 Embedding 模型：使用 sub_type=embedding 过滤
          const text = await requestModelsText(
            joinApiUrl(baseUrl, modelsRequestPath('siliconflow-embedding')),
            {
              Authorization: `Bearer ${apiKey}`,
              'x-api-key': apiKey,
              'x-goog-api-key': apiKey,
              Accept: 'application/json',
            },
            this.getAbortSignal()
          );
          const models = normalizeModelList(parseModelsPayload(text));
          if (!models.length) throw new ModelFetchError('该 API 没有返回 Embedding 模型');
          return models;
        }

        case 'openai':
        case 'deepseek':
        case 'volcengine':
        case 'custom':
        default: {
          // OpenAI 兼容 API: 不同提供商的 models 端点可能不同
          const modelsEndpoint = this.getModelsEndpoint(baseUrl, provider);
          const text = await requestModelsText(
            modelsEndpoint,
            {
              Authorization: `Bearer ${apiKey}`,
              'x-api-key': apiKey,
              'x-goog-api-key': apiKey,
              Accept: 'application/json',
            },
            this.getAbortSignal()
          );
          const models = normalizeModelList(parseModelsPayload(text));
          if (!models.length) {
            throw new ModelFetchError('该 API 返回的模型列表为空，请检查地址与密钥是否正确');
          }
          return models;
        }
      }
    } catch (error) {
      // 明确原因直接透传给界面，不再套一层笼统的「请检查网络和API配置」
      if (error instanceof ModelFetchError) throw error;
      console.error('[AI服务] 获取模型列表失败:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new Error('API密钥无效或已过期');
        } else if (error.response?.status === 404) {
          throw new Error('API端点不存在，请检查URL配置是否正确');
        } else if (error.response) {
          throw new Error(`获取模型列表失败: ${error.response.status} ${error.response.statusText}`);
        } else if (error.code === 'ECONNABORTED') {
          throw new Error('请求超时，请检查网络连接');
        }
      }
      throw new Error('获取模型列表失败，请检查网络连接和API配置');
    }
  }

  /**
   * 根据 usageType 获取对应的 API 配置
   * 返回 null 表示使用默认配置（aiService.customAPI 或酒馆代理）。
   *
   * 额外兜底：
   * - 当某个功能仍使用 default 分配时，如果主流程（main）分配了非 default 的独立 API，
   *   则该功能默认跟随 main，避免出现“主流程能用但某些生成按钮用不了”的割裂体验。
   */
  private getAPIConfigForUsageType(usageType?: APIUsageType): StoreAPIConfig | null {
    if (!usageType) return null;

    try {
      // 动态导入 store 避免循环依赖
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { useAPIManagementStore } = require('@/app/stores/apiManagementStore');
      const apiStore = useAPIManagementStore();

      // [自动 NSFW 切换] 只有「判定 NSFW + 正文 API 失败」之后，状态才置为 nsfw；
      // 这里读到 nsfw 时改用玩家指定的 API2。只影响「本轮用谁」：不动功能分配表，
      // 也不改 API 配置本身。判定命中但正文正常时，状态仍是 normal，这里不覆盖。
      //
      // 注：只作用于正文（main）。第 2 步（指令生成）不跟着切 —— 玩家 2026-11-21 明确否掉了
      // 「再加一条通道」的方案（手上没有那么多 API）。要让第 2 步也过 NSFW，正确做法是
      // 主流程与第 2 步指向同一个「审核宽松」的通道，而不是在这里多切一次。
      if (usageType === 'main') {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { resolveMainApiOverrideId } = require('@/engine/prompt/autoNsfwSwitch');
        const overrideId: string | null = resolveMainApiOverrideId();
        if (overrideId) {
          const overrideApi = apiStore.apiConfigs.find((a: StoreAPIConfig) => a.id === overrideId && a.enabled);
          if (overrideApi) {
            console.log(`[自动NSFW] 正文失败兜底，改用 NSFW 通道：${overrideApi.name}`);
            return overrideApi;
          }
          console.warn(`[自动NSFW] 指定的 NSFW API（${overrideId}）已不存在或已停用，本轮退回常态通道`);
        }
      }

      // 获取该功能分配的 API
      const apiConfig = apiStore.getAPIForType(usageType);
      if (!apiConfig) return null;

      // 该功能明确分配了非 default API：直接使用
      if (apiConfig.id !== 'default') return apiConfig;

      // 该功能仍为 default：如果 main 使用了独立 API，则跟随 main（提升可用性）
      if (usageType !== 'main') {
        const mainApi = apiStore.getAPIForType('main');
        if (mainApi && mainApi.id !== 'default') return mainApi;
      }

      // 返回 default API 配置（而不是 null），以便读取 forceJsonOutput 等设置
      return apiConfig;
    } catch (e) {
      console.warn('[AI服务] 获取功能API配置失败，使用默认配置:', e);
      return null;
    }
  }

  /**
   * 标准生成（带角色卡、聊天历史，使用 injects + user_input）
   *
   * 路由规则（generate / generateRaw 相同）：
   * - 酒馆端：该功能分配了非 default 的独立 API → 直连该 API；否则走酒馆 TavernHelper
   * - 网页端：使用该功能分配的 API；都没有时使用默认 customAPI
   */
  async generate(options: GenerateOptions): Promise<string> {
    return this.routeGeneration('generate', options);
  }

  /**
   * 纯净生成（不带角色卡，使用 ordered_prompts）。路由规则同 generate。
   */
  async generateRaw(options: GenerateOptions): Promise<string> {
    return this.routeGeneration('raw', options);
  }

  private async routeGeneration(kind: 'generate' | 'raw', options: GenerateOptions): Promise<string> {
    // [主动取消 · 源头闸] 玩家叫停之后，本轮剩下的任何生成请求（第 2 步指令、
    // 润色、副模型补录、失败重试）一个都不发。放在 resetAbortState 之前，
    // 免得白建一个 controller 又立刻 abort。
    // 消息里带「取消」二字：executeWithRetry / 上层都按「取消」而不是「可重试错误」处理。
    if (isGenerationBlocked(this.cancelGate)) {
      throw new Error('请求已取消（玩家停止）');
    }
    const abortScope = this.resetAbortState();
    // 结束原因属于单次请求：上一次的 finishReason 残留会让本次空回复被误报成"被审核拦截"
    this.lastFinishReason = '';
    const usageType = options.usageType || 'main';

    // [正文别被重试抹掉] 统计本次已经流给玩家看的字符数。
    // 上游慢（思考模型 + 中转排队，实测单回合输出 500 秒以上）时，空闲超时会在正文
    // 流到一半时触发；executeWithRetry 一重试就会 onStreamReset 清屏，玩家看到的就是
    // 「正文出现了又消失」，而且每重试一次就再消失一次。
    const streamed = { chars: 0 };
    if (options.onStreamChunk) {
      const originalOnChunk = options.onStreamChunk;
      options = {
        ...options,
        onStreamChunk: (chunk: string) => {
          // [主动取消 · 底层闸] abort 之后，SSE 里已经排队的 chunk 仍会回调进来
          // （fetch 的 body reader 中断是异步的，已解码的那几块照样往外走）。
          // 这里是**最底层**的最后一关：不管 UI 层哪条路径漏了判断，
          // 取消之后一个字节都不会再流向屏幕。
          if (shouldDropStreamChunk(this.cancelGate, this.isAborted)) return;
          streamed.chars += chunk.length;
          originalOnChunk(chunk);
        },
      };
    }

    // [酒馆兼容] 正文生成（main）自动套用当前预设声明的采样参数。
    // 只作用于 main：记忆总结 / 文本优化 / 指令生成走各自的功能分配，不该被角色扮演预设的温度影响。
    if (usageType === 'main' && !options.sampling) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getActivePresetSamplingForRequest } = require('@/engine/prompt/library/stPresetLibrary');
        const sampling = getActivePresetSamplingForRequest();
        if (sampling && Object.keys(sampling).length) {
          options = { ...options, sampling };
        }
      } catch {
        /* 预设模块不可用时按原配置生成 */
      }
    }

    // [酒馆兼容] 预设采样参数在请求期套到 API 配置上（临时对象，不污染全局）
    const withSampling = (cfg: APIConfigInput): APIConfigInput => {
      // 请求期覆盖思考等级（第 2 步用它关掉思考）。放在采样前面，两者互不影响。
      const base: APIConfigInput = options.thinkingLevel
        ? { ...cfg, thinkingLevel: options.thinkingLevel }
        : cfg;
      const s = options.sampling;
      if (!s) return base;
      const next: APIConfigInput = { ...base };
      if (typeof s.temperature === 'number') next.temperature = s.temperature;
      if (typeof s.max_tokens === 'number' && s.max_tokens > 0) {
        // 预设常写满「模型理论上限」（Meowssiah 写 65535）。渠道真实配额更小时，
        // 原样下发会直接 400，整回合生成不出来；按 API 自己配的上限收口，
        // 配得够大就照预设走。
        next.maxTokens =
          typeof cfg.maxTokens === 'number' && cfg.maxTokens > 0
            ? Math.min(cfg.maxTokens, s.max_tokens)
            : s.max_tokens;
      }
      if (typeof s.top_p === 'number') next.topP = s.top_p;
      if (typeof s.presence_penalty === 'number') next.presencePenalty = s.presence_penalty;
      if (typeof s.frequency_penalty === 'number') next.frequencyPenalty = s.frequency_penalty;
      return next;
    };

    // [自动 NSFW 切换] 正文失败兜底：只有「本回合判定为 NSFW」+「API1 报错」
    // 才改用玩家指定的 API2。判定模块本身不切通道，这里在失败回调里做最后一次把关。
    // 每回合最多切一次，避免同一次失败触发多次切换。
    let nsfwFallbackAttempted = false;
    const onNsfwFallback = (reason: string): boolean => {
      if (usageType !== 'main' || nsfwFallbackAttempted) return false;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const ns = require('@/engine/prompt/autoNsfwSwitch');
        if (typeof ns.isNsfwFallbackReady !== 'function' || !ns.isNsfwFallbackReady()) return false;
        const cfg = ns.loadAutoNsfwConfig() as { nsfwApiId: string };
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { useAPIManagementStore } = require('@/app/stores/apiManagementStore');
        const apiStore = useAPIManagementStore();
        const api = apiStore.apiConfigs.find((a: StoreAPIConfig) => a.id === cfg.nsfwApiId && a.enabled);
        if (!api) {
          console.warn(`[自动NSFW] 指定的 API2（${cfg.nsfwApiId}）不存在或已停用，本轮不切换`);
          return false;
        }
        nsfwFallbackAttempted = true;
        return ns.activateNsfwFallback(reason) === true;
      } catch (e) {
        console.warn('[自动NSFW] 兜底切换失败，继续按常态通道处理:', e);
        return false;
      }
    };

    try {
      return await this.executeWithRetry(async (attemptIndex) => {
        // 重试前先让前端清掉上一遍已经追加的正文，否则整段内容会出现两份
        if (attemptIndex > 0 && options.onStreamChunk) {
          try {
            options.onStreamReset?.();
            // [补审-9] 清屏之后计数必须一起归零。
            // 不归零的话，重试阈值（240 字）仍然按已经清掉的旧正文计数，
            // 第二遍刚开始就判「已经流出很多了，别再试」，把本该进行的重试放弃掉，
            // 玩家看到的还是一片空。
            streamed.chars = 0;
          } catch (error) {
            console.warn('[AI服务] 重试前重置流式缓冲失败（忽略）:', error);
          }
        }
        this.syncModeWithEnvironment();
        const apiConfig = this.getAPIConfigForUsageType(usageType);

        // 酒馆端：default 表示「使用酒馆配置」，只有非 default 的独立 API 才直连
        const useDirectAPI = this.config.mode === 'tavern' ? !!apiConfig && apiConfig.id !== 'default' : !!apiConfig;

        if (useDirectAPI && apiConfig) {
          console.log(`[AI服务] 功能[${usageType}]使用API直连${kind === 'raw' ? '(Raw)' : ''}: ${apiConfig.name}`);
          const requestOptions = apiConfig.forceJsonOutput && !options.responseFormat
            ? { ...options, responseFormat: 'json_object' as const }
            : options;
          return kind === 'raw'
            ? this.generateRawWithCustomAPI(requestOptions, toCustomAPIConfig(withSampling(apiConfig)))
            : this.generateWithCustomAPI(requestOptions, toCustomAPIConfig(withSampling(apiConfig)));
        }

        if (this.config.mode === 'tavern') {
          return kind === 'raw' ? this.generateRawWithTavern(options) : this.generateWithTavern(options);
        }

        // 网页端且没有分配任何 API：使用默认 customAPI
        const fallback = options.sampling || options.thinkingLevel
          ? toCustomAPIConfig(withSampling(this.config.customAPI as APIConfigInput))
          : null;
        return kind === 'raw'
          ? this.generateRawWithCustomAPI(options, fallback ?? undefined)
          : this.generateWithCustomAPI(options, fallback ?? undefined);
      }, `${kind === 'raw' ? 'generateRaw' : 'generate'}[${usageType}]`, {
        // 只有正文（main）走「已流出就不要再重试」：第 2 步流的是 JSON，
        // 半截 JSON 重试一次反而更有价值（JSON 必须完整）。
        partialOutputChars: usageType === 'main' ? () => streamed.chars : undefined,
        onNsfwFallback,
      });
    } finally {
      // 无论成功、失败还是取消，都要把本次的控制器从登记表里摘掉
      this.releaseAbortState(abortScope);
    }
  }

  /**
   * 使用指定的API配置进行生成（显式传参，不改动全局配置，可安全并发）
   */
  async generateWithAPIConfig(options: GenerateOptions, apiConfig: APIConfigInput): Promise<string> {
    const abortScope = this.resetAbortState();
    this.lastFinishReason = '';
    // 显式指定 API 的路径也要认 thinkingLevel 覆盖（第 3 步兜底、副模型补录走这里）
    const withThinking: APIConfigInput = options.thinkingLevel
      ? { ...apiConfig, thinkingLevel: options.thinkingLevel }
      : apiConfig;
    try {
      return await this.generateWithCustomAPI(options, toCustomAPIConfig(withThinking));
    } finally {
      this.releaseAbortState(abortScope);
    }
  }

  /**
   * 使用指定的API配置进行纯净生成（不带角色卡）
   */
  async generateRawWithAPIConfig(options: GenerateOptions, apiConfig: APIConfigInput): Promise<string> {
    const abortScope = this.resetAbortState();
    this.lastFinishReason = '';
    const withThinking: APIConfigInput = options.thinkingLevel
      ? { ...apiConfig, thinkingLevel: options.thinkingLevel }
      : apiConfig;
    try {
      return await this.generateRawWithCustomAPI(options, toCustomAPIConfig(withThinking));
    } finally {
      this.releaseAbortState(abortScope);
    }
  }

  // ============ 酒馆模式实现 ============
  private async generateWithTavern(options: GenerateOptions): Promise<string> {
    const tavernHelper = this.getTavernHelper();
    if (!tavernHelper) {
      throw new Error(this.isTavernEnvironment()
        ? '酒馆环境不可用，请切换到自定义API模式或在SillyTavern中打开'
        : '当前环境不可用，请切换到自定义API模式');
    }

    console.log('[AI服务-酒馆] 调用tavernHelper.generate');
    try {
      return await this.withRetry('tavern.generate', async () => {
        // 在调用前检查是否已取消
        if (this.isAborted) {
          throw new Error('请求已被取消');
        }
        return await tavernHelper.generate(options);
      });
    } catch (error) {
      throw this.toUserFacingError(error);
    }
  }

  private async generateRawWithTavern(options: GenerateOptions): Promise<string> {
    const tavernHelper = this.getTavernHelper();
    if (!tavernHelper) {
      throw new Error(this.isTavernEnvironment()
        ? '酒馆环境不可用，请切换到自定义API模式或在SillyTavern中打开'
        : '当前环境不可用，请切换到自定义API模式');
    }

    console.log('[AI服务-酒馆] 调用tavernHelper.generateRaw');
    try {
      const result = await this.withRetry('tavern.generateRaw', async () => {
        // 在调用前检查是否已取消
        if (this.isAborted) {
          throw new Error('请求已被取消');
        }
        return await tavernHelper.generateRaw(options);
      });
      return String(result);
    } catch (error) {
      throw this.toUserFacingError(error);
    }
  }

  private async withRetry<T>(
    label: string,
    fn: () => Promise<T>,
    opts?: { retries?: number; baseDelayMs?: number },
  ): Promise<T> {
    const retries = opts?.retries ?? this.config.maxRetries ?? 2;
    const baseDelayMs = opts?.baseDelayMs ?? 800;

    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      // 检查是否已取消
      if (this.isAborted) {
        console.log(`[AI服务] ${label} 请求已被取消，停止重试`);
        throw new Error('请求已取消');
      }

      try {
        // 使用 Promise.race 来同时监听函数执行和取消信号
        let checkInterval: NodeJS.Timeout | null = null;
        const abortPromise = new Promise<never>((_, reject) => {
          checkInterval = setInterval(() => {
            if (this.isAborted) {
              if (checkInterval) clearInterval(checkInterval);
              reject(new Error('请求已被取消'));
            }
          }, 50); // 每50ms检查一次，更快响应
        });

        try {
          const result = await Promise.race([fn(), abortPromise]);
          // 函数正常完成，清理检查器
          if (checkInterval) clearInterval(checkInterval);
          return result;
        } catch (error) {
          // 出错时也要清理检查器
          if (checkInterval) clearInterval(checkInterval);
          throw error;
        }
      } catch (error) {
        // 再次检查取消状态
        if (this.isAborted) {
          console.log(`[AI服务] ${label} 请求已被取消，停止重试`);
          throw new Error('请求已取消');
        }

        lastError = error;
        const retryable = this.isRetryableError(error);
        if (!retryable || attempt >= retries) break;

        const jitter = Math.floor(Math.random() * 250);
        const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
        console.warn(`[AI服务] ${label} 失败，准备重试 (${attempt + 1}/${retries + 1})，${delay}ms`, error);

        // 使用可中断的延迟
        await new Promise((resolve, reject) => {
          let timer: NodeJS.Timeout | null = null;
          let checkAbort: NodeJS.Timeout | null = null;

          const cleanup = () => {
            if (timer) clearTimeout(timer);
            if (checkAbort) clearInterval(checkAbort);
          };

          timer = setTimeout(() => {
            cleanup();
            resolve(undefined);
          }, delay);

          // 如果在等待期间被取消，立即结束
          checkAbort = setInterval(() => {
            if (this.isAborted) {
              cleanup();
              reject(new Error('请求已取消'));
            }
          }, 100);
        });
      }
    }
    throw lastError;
  }

  private isRetryableError(error: unknown): boolean {
    const message = (() => {
      if (!error) return '';
      if (typeof error === 'string') return error;
      if (error instanceof Error) return error.message || '';
      return String(error);
    })();

    // axios / fetch-like errors
    const status = (() => {
      const anyErr = error as any;
      return anyErr?.status ?? anyErr?.response?.status ?? anyErr?.cause?.status ?? anyErr?.cause?.response?.status;
    })();

    if (typeof status === 'number') {
      return [408, 409, 425, 429, 500, 502, 503, 504].includes(status);
    }

    // SillyTavern/OpenAI proxy errors often只有 message
    if (/service unavailable/i.test(message)) return true;
    if (/\b(429|500|502|503|504)\b/.test(message)) return true;
    if (/timeout|timed out|network error|fetch failed/i.test(message)) return true;

    return false;
  }

  private toUserFacingError(error: unknown): Error {
    const anyErr = error as any;
    const message = (() => {
      if (!error) return '未知错误';
      if (typeof error === 'string') return error;
      if (error instanceof Error) return error.message || '未知错误';
      return String(error);
    })();

    const status = anyErr?.status ?? anyErr?.response?.status ?? anyErr?.cause?.status ?? anyErr?.cause?.response?.status;

    // 重点提示：503/服务不可用（用户日志里就是这个）
    if (status === 503 || /service unavailable/i.test(message)) {
      const e = new Error(
        'AI 服务暂不可用（Service Unavailable/503）。我已自动重试仍失败：如果在 SillyTavern 内使用，请检查当前 API 提供方/代理/额度是否正常；也可能是上游临时故障，稍后再试。'
      );
      (e as any).cause = error;
      return e;
    }

    if (status === 429 || /\b429\b/.test(message)) {
      const e = new Error('AI 请求过于频繁（429）。我已自动重试，仍失败请稍后再试或降低并发/频率。');
      (e as any).cause = error;
      return e;
    }

    // 保留原始信息，但避免直接把对象打印到 toast 里
    const e = new Error(message || 'AI 调用失败');
    (e as any).cause = error;
    return e;
  }

  /**
   * 递归向上查找 TavernHelper，兼容多层 iframe 嵌套
   * 最多查找 5 层，防止无限循环
   */
  private getTavernHelper(): any {
    if (typeof window === 'undefined') return null;

    // 先检查当前 window
    if ((window as any).TavernHelper) {
      return (window as any).TavernHelper;
    }

    try {
      // 尝试直接访问 top（最顶层窗口）
      if (window.top && window.top !== window && (window.top as any).TavernHelper) {
        return (window.top as any).TavernHelper;
      }
    } catch {
      // 跨域访问失败，忽略
    }

    // 逐层向上查找，最多 5 层
    let currentWindow: Window = window;
    for (let i = 0; i < 5; i++) {
      try {
        if (currentWindow.parent && currentWindow.parent !== currentWindow) {
          if ((currentWindow.parent as any).TavernHelper) {
            return (currentWindow.parent as any).TavernHelper;
          }
          currentWindow = currentWindow.parent;
        } else {
          break;
        }
      } catch {
        // 跨域访问失败，停止向上查找
        break;
      }
    }

    return null;
  }

  private isTavernEnvironment(): boolean {
    return !!this.getTavernHelper();
  }

  /**
   * 检测 API 是否不支持 response_format 参数
   * 某些中转API（如豆包/Doubao、部分Claude中转）不支持该参数
   */
  private isResponseFormatUnsupported(url: string, model: string, provider?: APIProvider): boolean {
    // 火山引擎(doubao) API 是 OpenAI 兼容的，支持 response_format
    if (provider === 'volcengine') return false;

    const lowerUrl = (url || '').toLowerCase();
    const lowerModel = (model || '').toLowerCase();

    // 某些 Claude 中转服务
    if (lowerUrl.includes('anthropic') || lowerModel.includes('claude')) {
      return true;
    }

    // 通义千问某些版本
    if (lowerUrl.includes('dashscope') && !lowerModel.includes('qwen-max')) {
      return true;
    }

    return false;
  }

  // ============ 自定义API模式实现 ============
  private async generateWithCustomAPI(options: GenerateOptions, api: CustomAPIConfig | undefined = this.config.customAPI): Promise<string> {
    if (!api) {
      throw new Error('自定义API未配置');
    }

    console.log('[AI服务-自定义] 构建消息列表');
    console.log(`[AI服务-自定义] hasOnStreamChunk=${!!options.onStreamChunk}, should_stream=${options.should_stream}`);

    // 构建消息列表
    const messages: AIMessage[] = [];

    // 处理 injects（注入的系统提示词）
    if (options.injects && options.injects.length > 0) {
      // 按 depth 排序（depth越大越靠前）
      const sortedInjects = [...options.injects].sort((a, b) => b.depth - a.depth);
      sortedInjects.forEach(inject => {
        // 跳过占位消息
        if (inject.content === '</input>') {
          return;
        }
        messages.push({
          role: inject.role,
          content: inject.content
        });
      });
      console.log(`[AI服务-自定义] 已添加 ${messages.length} 条inject消息`);

    }

    // 添加用户输入
    if (options.user_input) {
      messages.push({
        role: 'user',
        content: options.user_input
      });
      console.log('[AI服务-自定义] 已添加用户输入');
    }

    const shouldStream = options.should_stream ?? this.config.streaming ?? false;
    // 读取功能对应的 API 配置的 forceJsonOutput 设置
    const usageType = options.usageType;

    // [Token诊断] 每轮把各条消息的体量打到 warning 级 —— 打包版的 console.log 不进日志文件，
    // 只有 warning 及以上会被 electron 的日志钩子收走。想省 token 得先知道钱花在哪一段。
    // 只统计字符数，不改动任何内容。
    if (usageType === 'main' || usageType === 'instruction_generation') {
      try {
        const parts = messages.map((m, i) => {
          const text = String(m.content ?? '');
          const head = text.replace(/\s+/g, ' ').slice(0, 36);
          return `#${i + 1} ${m.role} ${text.length}字 「${head}」`;
        });
        const totalChars = messages.reduce((n, m) => n + String(m.content ?? '').length, 0);
        console.warn(
          `[Token诊断] 步骤=${usageType} 消息=${messages.length} 合计=${totalChars}字\n  ` + parts.join('\n  ')
        );
      } catch (e) {
        console.warn('[Token诊断] 统计失败:', e);
      }
    }
    const apiConfig = usageType ? this.getAPIConfigForUsageType(usageType) : null;
    // [补审-12] 强制 JSON 取「这次真正用的这份 API」的开关：按 usageType 回 store 再查一遍，
    // 拿到的是分配表里那份，兜底模型单独勾的「强制 JSON」就不生效（补录静默失败）。
    const forceJson = api.forceJsonOutput ?? apiConfig?.forceJsonOutput;
    const responseFormat = options.responseFormat || (forceJson ? 'json_object' : undefined);

    // [诊断] 记录本次请求实际带上了哪些关键段落，用于排查「NSFW 没生效」到底卡在哪一层：
    //   提示词里没有这些字样 → 项目侧注入有问题；
    //   有、但模型仍拒答 → 是上游模型的内容审核。
    // 只覆盖写一个 key，不进存档、不影响生成。
    if (usageType === 'main') {
      try {
        const joined = messages.map((m) => String(m.content ?? '')).join('\n');
        // [本地改造] 顺便算一下这一次请求的 token 与成本量级，供界面显示与排查用。
        // 这是估算：真实数值以 API 返回的 usage 为准。
        const cost = estimateCost({ inputChars: joined.length, outputChars: 0, modelName: api?.model });
        const prev = (() => {
          try {
            const raw = localStorage.getItem('huanjie_diag_last_request');
            return raw ? JSON.parse(raw) : null;
          } catch {
            return null;
          }
        })();
        // 累计本日花费（只累加，不回溯）
        const today = new Date().toISOString().slice(0, 10);
        const accRaw = localStorage.getItem('huanjie_cost_accumulator');
        let acc: { date: string; cny: number; rounds: number } = { date: today, cny: 0, rounds: 0 };
        try {
          if (accRaw) {
            const parsed = JSON.parse(accRaw);
            if (parsed && parsed.date === today) acc = { date: today, cny: Number(parsed.cny) || 0, rounds: Number(parsed.rounds) || 0 };
          }
        } catch {
          /* 解析失败就重置 */
        }
        acc.cny += cost.cny;
        acc.rounds += 1;
        localStorage.setItem('huanjie_cost_accumulator', JSON.stringify(acc));

        localStorage.setItem('huanjie_diag_last_request', JSON.stringify({
          at: new Date().toISOString(),
          chars: joined.length,
          messages: messages.length,
          roleLine: messages.map((m) => m.role).join(','),
          model: api?.model || '',
          inputTokens: cost.inputTokens,
          estCny: Number(cost.cny.toFixed(4)),
          peak: cost.peak,
          todayCny: Number(acc.cny.toFixed(4)),
          todayRequests: acc.rounds,
          prevChars: prev?.chars ?? null,
          私密信息: joined.includes('私密信息'),
          身体部位开发: joined.includes('身体部位开发'),
          风华仪容: joined.includes('风华仪容'),
          内容取向: joined.includes('内容取向'),
          浪潮预设: joined.includes('并肩革命') || joined.includes('文学革命的边界'),
          // [本地改造] 预设到底注入了多少字。
          // 旧版只用「浪潮预设」这类关键词判断，换了预设就一直是 false，容易误判成没注入。
          预设段字数: (() => {
            const start = joined.indexOf('【预设附加指令');
            if (start < 0) return 0;
            const end = joined.indexOf('【预设附加指令 · 结束】');
            return end > start ? end - start : joined.length - start;
          })(),
          NSFW设置段: joined.includes('NSFW设置'),
          写作约束: joined.includes('[认知边界]') || joined.includes('[玩家主导权]'),
          模型兼容档: joined.includes('[模型协作约定'),
        }));
      } catch { /* 诊断失败不影响主流程 */ }
    }

    return this.callAPI(api, messages, shouldStream, options.onStreamChunk, responseFormat);
  }

  private async generateRawWithCustomAPI(options: GenerateOptions, api: CustomAPIConfig | undefined = this.config.customAPI): Promise<string> {
    if (!api) {
      throw new Error('自定义API未配置');
    }

    console.log('[AI服务-自定义Raw] 使用ordered_prompts');

    // 过滤掉占位消息
    const messages = (options.ordered_prompts || []).filter(msg => msg.content !== '</input>');

    console.log(`[AI服务-自定义Raw] 消息数量: ${messages.length}`);
    const shouldStream = options.should_stream ?? this.config.streaming ?? false;
    // 读取本次实际使用的那份 API 的 forceJsonOutput 设置（补审-12，与 generateWithCustomAPI 同口径）
    const usageType = options.usageType;
    const apiConfig = usageType ? this.getAPIConfigForUsageType(usageType) : null;
    const forceJson = api.forceJsonOutput ?? apiConfig?.forceJsonOutput;
    const responseFormat = options.responseFormat || (forceJson ? 'json_object' : undefined);
    console.log(`[AI服务-自定义Raw] shouldStream=${shouldStream}, hasOnStreamChunk=${!!options.onStreamChunk}, options.should_stream=${options.should_stream}, config.streaming=${this.config.streaming}`);
    return this.callAPI(api, messages, shouldStream, options.onStreamChunk, responseFormat);
  }

  private async callAPI(
    api: CustomAPIConfig,
    messages: AIMessage[],
    streaming: boolean,
    onStreamChunk?: (chunk: string) => void,
    responseFormat?: 'json_object'
  ): Promise<string> {
    const { provider, url, model } = api;

    // 某些模型/API不支持 response_format: json_object
    const isReasonerModel = model.includes('reasoner') || model.includes('r1');
    const isClaudeModel = model.includes('claude');
    const isUnsupportedAPI = this.isResponseFormatUnsupported(url, model, provider);
    const jsonCapable = JSON_CAPABLE.includes(provider);
    const shouldSkipResponseFormat = !jsonCapable || isReasonerModel || isClaudeModel || isUnsupportedAPI;
    const effectiveResponseFormat = (responseFormat && !shouldSkipResponseFormat) ? responseFormat : undefined;
    if (responseFormat && shouldSkipResponseFormat) {
      const reason = isReasonerModel ? 'reasoner模型' : isClaudeModel ? 'Claude模型' : '该API';
      console.log(`[AI服务-API调用] 跳过JSON格式输出（${reason} 不支持 response_format）`);
    }

    // DeepSeek 等 API 使用 response_format: json_object 时，要求 prompt 中包含 "json"
    let finalMessages = messages;
    if (effectiveResponseFormat === 'json_object') {
      const hasJsonKeyword = messages.some(msg => msg.content.toLowerCase().includes('json'));
      if (!hasJsonKeyword) {
        finalMessages = [...messages];
        const sysIdx = finalMessages.findIndex(m => m.role === 'system');
        if (sysIdx >= 0) {
          finalMessages[sysIdx] = { ...finalMessages[sysIdx], content: finalMessages[sysIdx].content + '\n\nRespond in JSON format.' };
        } else {
          finalMessages.unshift({ role: 'system', content: 'Respond in JSON format.' });
        }
        console.log('[AI服务-API调用] 已自动添加JSON格式提示（API要求prompt中包含"json"）');
      }
    }

    console.log(`[AI服务-API调用] Provider: ${provider}, URL: ${url}, Model: ${model}, 消息数: ${finalMessages.length}, 流式: ${streaming}`);

    // 根据provider选择不同的调用方式
    const dispatch = async (format?: 'json_object'): Promise<string> => {
      switch (provider) {
        case 'claude':
          return this.callClaudeAPI(api, finalMessages, streaming, onStreamChunk, format);
        case 'gemini':
          return this.callGeminiAPI(api, finalMessages, streaming, onStreamChunk, format);
        case 'openai':
        case 'deepseek':
        case 'zhipu':
        case 'volcengine':
        case 'custom':
        default:
          return this.callOpenAICompatibleAPI(api, finalMessages, streaming, onStreamChunk, format);
      }
    };

    try {
      let text: string;
      try {
        text = await dispatch(effectiveResponseFormat);
      } catch (error) {
        // 部分中转/旧版模型不接受 response_format：一旦报参数错误，去掉该参数重试一次，
        // 避免「开了强制 JSON 就完全用不了」。
        const message = error instanceof Error ? error.message : String(error);
        const looksLikeFormatRejection = /response_format|json_object|response_mime|json mode|invalid.*(param|request)|400|422/i.test(message);
        if (!effectiveResponseFormat || !looksLikeFormatRejection) throw error;
        console.warn('[AI服务-API调用] response_format 被接口拒绝，已去除该参数重试:', message.slice(0, 160));
        text = await dispatch(undefined);
      }
      // [融合] 回包清理：剥掉漏进正文的注入残留 / 零宽字符，并还原出站占位符
      const cleaned = guardResponseText(text);
      if (cleaned.stripped > 0 || cleaned.text !== text) {
        console.warn(`[AI服务-回包清理] 剥离 ${cleaned.stripped} 处残留标记，长度 ${text.length} → ${cleaned.text.length}`);
      }
      return cleaned.text;
    } catch (error) {
      throw error;
    }
  }

  private getChatEndpoint(url: string, provider: APIProvider): string {
    return joinApiUrl(url, chatRequestPath(provider));
  }

  private getModelsEndpoint(url: string, provider: APIProvider): string {
    return joinApiUrl(url, modelsRequestPath(provider) || '/v1/models');
  }

  // OpenAI兼容格式（OpenAI、DeepSeek、自定义）
  private estimateTokensForText(text: string): number {
    if (!text) return 0;
    let cjkCount = 0;
    for (const ch of text) {
      const code = ch.charCodeAt(0);
      if (code >= 0x4e00 && code <= 0x9fff) cjkCount++;
    }
    const nonCjkCount = Math.max(0, text.length - cjkCount);
    return cjkCount + Math.ceil(nonCjkCount / 4);
  }

  private estimateTokensForMessages(messages: Array<{ content: string }>): number {
    const overheadPerMessage = 8;
    return messages.reduce((sum, msg) => sum + overheadPerMessage + this.estimateTokensForText(msg.content || ''), 0);
  }

  private getApproxContextWindow(provider: APIProvider, model: string): number | null {
    const m = (model || '').toLowerCase();

    // 优先按模型目录里的声明解析（如「1M 上下文」「256K 上下文」「8192 token」），
    // 避免把 claude-fable-5-1（目录标 1M）一律按 200K 截断。
    const presetContext = this.parsePresetContextWindow(provider, model);
    if (presetContext) return presetContext;

    // Provider/model with known large context windows
    if (provider === 'claude' || m.includes('claude')) return 200_000;
    if (provider === 'gemini' || m.includes('gemini')) return 1_000_000;

    // Many OpenAI-compatible providers expose these model names; match by model string first.
    if (provider === 'deepseek' || m.includes('deepseek')) return DEEPSEEK_V4_CONTEXT_WINDOW;
    if (m.includes('moonshot') || m.includes('kimi')) return 128_000;
    if (provider === 'zhipu' || m.includes('glm')) return 256_000;
    if (provider === 'volcengine' || m.includes('doubao-seed')) return 1_000_000;

    // OpenAI-compatible defaults
    if (m.includes('gpt-6') || m.includes('gpt-5.6') || m.includes('gpt-5')) return 1_050_000;
    if (m.includes('gpt-4o') || m.includes('gpt-4.1') || m.includes('o1') || m.includes('o3')) return 128_000;
    if (m.includes('gpt-4')) return 128_000;
    if (m.includes('gpt-3.5')) return 16_385;

    // Unknown model: don't guess (this project often uses 10k+ token prompts).
    return null;
  }

  /** 解析模型目录里的 context 文案为 token 数；解析不出来返回 null */
  private parsePresetContextWindow(provider: APIProvider, model: string): number | null {
    const preset = findModelPreset(provider, model);
    const text = preset?.context || '';
    const scaled = text.match(/([\d.]+)\s*([MK])/i);
    if (scaled) {
      const value = Number(scaled[1]);
      if (Number.isFinite(value) && value > 0) {
        return Math.round(value * (scaled[2].toUpperCase() === 'M' ? 1_000_000 : 1_000));
      }
    }
    const plain = text.match(/(\d{3,})\s*token/i);
    if (plain) return Number(plain[1]);
    return null;
  }

  private getApproxMaxOutputTokens(provider: APIProvider, model: string): number | null {
    const m = (model || '').toLowerCase();

    if (provider === 'deepseek' || m.includes('deepseek')) return DEEPSEEK_V4_MAX_OUTPUT_TOKENS;
    if (provider === 'gemini' || m.includes('gemini')) return API_PROVIDER_PRESETS.gemini.maxOutputTokens || null;
    if (provider === 'claude' || m.includes('claude')) return API_PROVIDER_PRESETS.claude.maxOutputTokens || null;
    if (provider === 'zhipu' || m.includes('glm')) return API_PROVIDER_PRESETS.zhipu.maxOutputTokens || null;
    if (provider === 'openai' || m.includes('gpt-') || m.includes('o1') || m.includes('o3')) {
      return API_PROVIDER_PRESETS.openai.maxOutputTokens || null;
    }

    return null;
  }

  private clampMaxTokensForOutputLimit(
    provider: APIProvider,
    model: string,
    requestedMaxTokens: number
  ): number {
    const maxOutputTokens = this.getApproxMaxOutputTokens(provider, model);
    if (!maxOutputTokens) return requestedMaxTokens;

    const clamped = Math.min(requestedMaxTokens, maxOutputTokens);
    if (clamped < requestedMaxTokens) {
      console.warn(`[AI服务] maxTokens超过模型输出上限，已自动下调：${requestedMaxTokens} -> ${clamped}（模型最大输出≈${maxOutputTokens}）`);
    }
    return clamped;
  }

  private clampMaxTokensForContext(
    provider: APIProvider,
    model: string,
    messagesForEstimate: Array<{ content: string }>,
    requestedMaxTokens: number
  ): number {
    // [4A 移植] max_tokens 保底：原插件固定拉到 32768，避免长回复被中间层提前掐断。
    // 放在两道夹取（模型输出上限 / 上下文余量）之前，所以开着小模型也不会报 400。
    const raised = shouldRaiseMaxTokens()
      ? Math.max(requestedMaxTokens, MAX_TOKENS_FLOOR)
      : requestedMaxTokens;
    const outputLimitedMaxTokens = this.clampMaxTokensForOutputLimit(provider, model, raised);
    const contextWindow = this.getApproxContextWindow(provider, model);
    if (!contextWindow) return outputLimitedMaxTokens;

    const inputTokens = this.estimateTokensForMessages(messagesForEstimate);
    const safety = 512;
    const available = contextWindow - inputTokens - safety;

    if (available < 256) {
      throw new Error(`API上下文长度不足：输入过长（估算输入≈${inputTokens} tokens），请减少世界/提示词长度或更换更大上下文模型。`);
    }

    const clamped = Math.min(outputLimitedMaxTokens, Math.max(256, available));
    if (clamped < outputLimitedMaxTokens) {
      console.warn(`[AI服务] maxTokens过大，已自动下调：${outputLimitedMaxTokens} -> ${clamped}（估算输入≈${inputTokens}，模型上下文≈${contextWindow}）`);
    }
    return clamped;
  }

  /**
   * [补审-13] Gemini 非流式回包取正文：拼接 candidates[0].content.parts 里所有
   * 「非思考」文本块。原来只取 parts[0].text —— 开启思考档位时 parts[0] 往往是
   * thought 块，于是把思维链当正文返回；多块文本也只拿到第一块。
   */
  private extractGeminiText(data: any): string {
    const candidate = data?.candidates?.[0];
    const parts = candidate?.content?.parts;
    const texts = Array.isArray(parts)
      ? parts
          .filter((p: any) => p && typeof p === 'object' && p.thought !== true && typeof p.text === 'string')
          .map((p: any) => String(p.text))
      : [];
    const joined = texts.join('');
    if (joined.trim()) return joined;
    // 空正文多半是被拦了，把上游原因带出来，别当成「成功但没内容」
    const blocked = candidate?.finishReason || data?.promptFeedback?.blockReason;
    throw new Error(
      `Gemini 返回空正文${blocked ? `（finishReason=${blocked}）` : ''}：${JSON.stringify(data).slice(0, 200)}`
    );
  }

  /**
   * [补审-8/13] Claude 非流式回包取正文：只拼 `type: 'text'` 的块。
   * 原来写 `content[0].text`：content 缺失时直接 TypeError（把审核/余额原因盖成
   * 「Cannot read properties」），开了思考时 content[0] 可能是 thinking 块。
   */
  private extractClaudeText(data: any): string {
    const blocks = data?.content;
    const texts = Array.isArray(blocks)
      ? blocks
          .filter((b: any) => b && typeof b === 'object' && (b.type === 'text' || typeof b.text === 'string'))
          .map((b: any) => String(b.text ?? ''))
      : [];
    const joined = texts.join('');
    if (joined.trim()) return joined;
    const reason = data?.stop_reason || data?.error?.type;
    throw new Error(
      `Claude 返回空正文${reason ? `（stop_reason=${reason}）` : ''}：${JSON.stringify(data).slice(0, 200)}`
    );
  }

  private shouldUseMaxCompletionTokens(provider: APIProvider, model: string): boolean {
    const m = (model || '').toLowerCase();
    return provider === 'openai' && (m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4'));
  }

  private applyMaxTokensParam(requestBody: Record<string, unknown>, provider: APIProvider, model: string, maxTokens: number) {
    if (this.shouldUseMaxCompletionTokens(provider, model)) {
      requestBody.max_completion_tokens = maxTokens;
      return;
    }
    requestBody.max_tokens = maxTokens;
  }

  private isStreamUnsupportedError(message: string): boolean {
    const m = (message || '').toLowerCase();
    // [补审-11] 判定不能用裸子串：`upstream` 里含 stream、`assertion` 里含 sse。
    // 真实故障（网关 502 upstream error / assertion failed）会被误判成「不支持流式」，
    // 于是静默改用非流式整条重发 —— 多花一次钱，而且没有 onStreamReset，界面上正文可能两份。
    // 收紧成：stream/sse 必须是独立词，且同时出现「不支持」类措辞。
    const mentionsStream = /(^|[^a-z])stream(s|ing)?([^a-z]|$)/.test(m);
    const mentionsSse = /(^|[^a-z])sse([^a-z]|$)/.test(m);
    const notSupported = /(not supported|unsupported|not support|invalid|unknown|not allowed|不支持)/.test(m);
    const chineseStreamUnsupported = /流式/.test(m) && /不支持|不可用/.test(m);
    return (
      (mentionsStream && notSupported) ||
      (mentionsSse && notSupported) ||
      m.includes('text/event-stream') ||
      chineseStreamUnsupported
    );
  }

  /**
   * [酒馆预设兼容] 把预设里声明的 top_p / presence_penalty / frequency_penalty 写进请求体。
   * 只有预设真的声明了才写，未声明时请求体保持原样，不影响默认行为。
   */
  private applySamplingExtras(body: Record<string, any>, api: CustomAPIConfig): void {
    if (typeof api.topP === 'number') body.top_p = api.topP;
    if (typeof api.presencePenalty === 'number') body.presence_penalty = api.presencePenalty;
    if (typeof api.frequencyPenalty === 'number') body.frequency_penalty = api.frequencyPenalty;
  }

  private async callOpenAICompatibleAPI(
    api: CustomAPIConfig,
    messages: AIMessage[],
    streaming: boolean,
    onStreamChunk?: (chunk: string) => void,
    responseFormat?: 'json_object'
  ): Promise<string> {
    const { provider, url, apiKey, model, temperature, maxTokens, thinkingLevel = 'default' } = api;
    if (provider === 'siliconflow-embedding') {
      throw new Error('这是向量模型，不能用对话接口测试。请重新打开页面后再测一次连接。');
    }
    const safeMaxTokens = this.clampMaxTokensForContext(provider, model, messages, maxTokens || 16000);

    // 不同提供商使用不同的API路径
    const chatEndpoint = this.getChatEndpoint(url, provider);

    console.log(`[AI服务-OpenAI兼容] streaming=${streaming}, hasOnStreamChunk=${!!onStreamChunk}`);

    try {
      if (streaming) {
        try {
          return await this.streamingRequestOpenAI(url, apiKey, model, messages, temperature ?? 0.7, safeMaxTokens, onStreamChunk, responseFormat, provider, thinkingLevel, api);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (!this.isStreamUnsupportedError(msg)) throw e;
          console.warn('[AI服务-OpenAI兼容] 当前API可能不支持流式传输，已自动降级为非流式请求。');

          const requestBody: any = {
            model,
            messages,
            temperature: temperature ?? 0.7,
            stream: false
          };
          this.applySamplingExtras(requestBody, api);
          this.applyMaxTokensParam(requestBody, provider, model, safeMaxTokens);
          this.applyThinkingParam(requestBody, provider, thinkingLevel);

          // 如果指定了 JSON 格式，添加 response_format
          // 注意：某些模型/API不支持 response_format
          const isReasonerModel = model.includes('reasoner') || model.includes('r1');
          const isClaudeModel = model.includes('claude');
          const isUnsupportedAPI = this.isResponseFormatUnsupported(url, model, provider);
          if (responseFormat === 'json_object' && !isReasonerModel && !isClaudeModel && !isUnsupportedAPI) {
            requestBody.response_format = { type: 'json_object' };
            console.log('[AI服务-OpenAI兼容] 启用JSON格式输出(降级非流式)');
          }

          guardOpenAIPayload(requestBody as Record<string, unknown>);

          const fallbackHeaders = {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          };
          // 插件接管：非流式也要能改（否则「模型不支持流式」时会绕过插件）
          const relayedText = await this.relayNonStreamingText(
            chatEndpoint,
            fallbackHeaders,
            requestBody as Record<string, unknown>,
            OPENAI_SHAPE
          );
          if (relayedText !== null) return relayedText;

          const payload = await this.postJsonViaChannel(chatEndpoint, fallbackHeaders, requestBody, 60000);

          // 这里原来直接取 choices[0].message.content / .length：
          // 中转站返回空 choices 时会先抛 TypeError（Cannot read properties of undefined），
          // 把真实原因（审核 / 额度）盖掉；而且那行日志本身是乱码，排查时根本搜不到。
          const choice = payload?.choices?.[0];
          const content = choice?.message?.content;
          if (typeof content !== 'string' || !content) {
            const finish = choice?.finish_reason ? `，finish_reason=${choice.finish_reason}` : '';
            throw new Error(
              `上游没有返回正文（HTTP 200 成功但 content 为空${finish}）：可能被内容审核拦截、额度耗尽，或模型只返回了工具调用`
            );
          }
          console.log(`[AI服务-OpenAI] 响应长度: ${content.length}（非流式降级）`);
          return content;
        }
      } else {
        const requestBody: any = {
          model,
          messages,
          temperature: temperature ?? 0.7,
          stream: false
        };
        this.applySamplingExtras(requestBody, api);
        this.applyMaxTokensParam(requestBody, provider, model, safeMaxTokens);
        this.applyThinkingParam(requestBody, provider, thinkingLevel);

        // 如果指定了 JSON 格式，添加 response_format
        // 注意：某些模型/API不支持 response_format
        const isReasonerModel = model.includes('reasoner') || model.includes('r1');
        const isClaudeModel = model.includes('claude');
        const isUnsupportedAPI = this.isResponseFormatUnsupported(url, model);
        if (responseFormat === 'json_object' && !isReasonerModel && !isClaudeModel && !isUnsupportedAPI) {
          requestBody.response_format = { type: 'json_object' };
          console.log('[AI服务-OpenAI兼容] 启用JSON格式输出(非流式)');
        }

        guardOpenAIPayload(requestBody as Record<string, unknown>);

        const plainHeaders = {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        };
        const relayedText = await this.relayNonStreamingText(
          chatEndpoint,
          plainHeaders,
          requestBody as Record<string, unknown>,
          OPENAI_SHAPE
        );
        if (relayedText !== null) return relayedText;

        const payload = await this.postJsonViaChannel(chatEndpoint, plainHeaders, requestBody, 120000);

        // 200 不等于有内容：中转站额度耗尽、上游内容审核拦截、模型只回 tool_calls
        // 都会给出 choices 为空或 content 为 null 的响应。直接取 [0].message.content
        // 会抛 TypeError，把真实原因（审核/额度）盖成一句无意义的 "Cannot read properties"。
        const choice = payload?.choices?.[0];
        const content = choice?.message?.content;
        if (typeof content !== 'string' || !content) {
          const upstream = payload?.error?.message || choice?.finish_reason || '';
          throw new Error(
            `上游返回空内容${upstream ? `（${upstream}）` : ''}：可能被内容审核拦截、额度耗尽，或模型只返回了工具调用`
          );
        }
        console.log(`[AI服务-OpenAI] 响应长度: ${content.length}`);
        return content;
      }
    } catch (error) {
      console.error('[AI服务-OpenAI] 失败:', error);
      if (axios.isAxiosError(error)) {
        if (error.response) {
          throw new Error(`API错误 ${error.response.status}: ${JSON.stringify(error.response.data)}`);
        } else if (error.request) {
          // 这种「请求发出但没收到任何响应」最常见的原因是 CORS 预检被上游拒绝，
          // 不是服务器宕机。旧文案「无法连接到API服务器」把人往错方向带。
          throw new Error('请求没有收到响应：可能是上游未开放跨域、网络不通或地址写错');
        }
      }
      const message = error instanceof Error ? error.message : String(error);
      // 代理层已经给出明确原因时不要再加一层前缀，否则玩家看到两遍。
      if (/^(API错误|网络请求|网络错误|请求没有收到响应|上游)/.test(message)) throw error;
      throw new Error(`OpenAI API调用失败: ${message}`);
    }
  }

  private applyThinkingParam(requestBody: Record<string, unknown>, provider: APIProvider, level: ThinkingLevel) {
    if (level === 'default' || (provider !== 'deepseek' && provider !== 'volcengine')) return;
    requestBody.thinking = { type: level === 'off' ? 'disabled' : 'enabled' };
    if (provider === 'deepseek' && level !== 'off') requestBody.reasoning_effort = level;
  }

  // Claude API格式
  private async callClaudeAPI(
    api: CustomAPIConfig,
    messages: AIMessage[],
    streaming: boolean,
    onStreamChunk?: (chunk: string) => void,
    responseFormat?: 'json_object'
  ): Promise<string> {
    const { provider, url, apiKey, model, temperature, maxTokens, thinkingLevel = 'default' } = api;

    // 转换消息格式：提取system消息，其余转为Claude格式
    let systemPrompt = '';
    const claudeMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];

    for (const msg of messages) {
      if (msg.role === 'system') {
        systemPrompt += (systemPrompt ? '\n\n' : '') + msg.content;
      } else {
        claudeMessages.push({ role: msg.role as 'user' | 'assistant', content: msg.content });
      }
    }

    // 确保第一条是user消息（Claude要求）
    if (claudeMessages.length === 0 || claudeMessages[0].role !== 'user') {
      claudeMessages.unshift({ role: 'user', content: '请开始。' });
    }

    const baseUrl = url || 'https://api.anthropic.com';
    const safeMaxTokens = this.clampMaxTokensForContext(
      provider,
      model,
      [
        ...(systemPrompt ? [{ content: systemPrompt }] : []),
        ...claudeMessages.map(m => ({ content: m.content })),
      ],
      maxTokens || 8192
    );

    // 构建请求体
    const buildRequestBody = () => {
      const body: any = {
        model,
        max_tokens: safeMaxTokens,
        system: systemPrompt || undefined,
        messages: claudeMessages,
        temperature: temperature ?? 0.7
      };

      if (thinkingLevel !== 'default') {
        if (thinkingLevel !== 'off') {
          const budget = thinkingLevel === 'low' ? 2048 : thinkingLevel === 'medium' ? 8192 : 16384;
          body.thinking = { type: 'enabled', budget_tokens: budget };
          body.max_tokens = Math.max(body.max_tokens, budget + 1024);
          delete body.temperature;
        }
      }

      // Claude 支持 JSON 模式（通过 prefill 技巧）
      if (responseFormat === 'json_object') {
        console.log('[AI服务-Claude] 启用JSON格式输出（使用prefill技巧）');
        // 在最后一条用户消息后添加助手的 prefill，强制 JSON 输出
        const lastMsg = body.messages[body.messages.length - 1];
        if (lastMsg && lastMsg.role === 'user') {
          body.messages.push({ role: 'assistant', content: '{' });
        }
      }

      // 提示词防护层：开关关着时这里是空操作
      guardClaudePayload(body);

      return body;
    };

    try {
      if (streaming) {
        try {
          return await this.streamingRequestClaude(baseUrl, apiKey, model, systemPrompt, claudeMessages, temperature ?? 0.7, safeMaxTokens, onStreamChunk, thinkingLevel);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (!this.isStreamUnsupportedError(msg)) throw e;
          console.warn('[AI服务-Claude] 当前API可能不支持流式传输，已自动降级为非流式请求。');

          const claudePlainHeaders = {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json'
          };
          const claudeBody = buildRequestBody();
          const relayedText = await this.relayNonStreamingText(
            joinApiUrl(baseUrl, chatRequestPath('claude')),
            claudePlainHeaders,
            claudeBody as Record<string, unknown>,
            CLAUDE_SHAPE
          );
          if (relayedText !== null) return this.applyJsonPrefill(relayedText, responseFormat);

          const payload = await this.postJsonViaChannel(
            joinApiUrl(baseUrl, chatRequestPath('claude')),
            claudePlainHeaders,
            claudeBody,
            60000
          );

          let content = this.extractClaudeText(payload);
          // 如果使用了 prefill，需要在返回内容前加上 '{'
          if (responseFormat === 'json_object' && content && !content.startsWith('{')) {
            content = '{' + content;
          }
          console.log(`[AI服务-Claude] 响应长度: ${content.length}`);
          return content;
        }
      } else {
        const claudePlainHeaders = {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json'
        };
        const claudeBody = buildRequestBody();
        const relayedText = await this.relayNonStreamingText(
          joinApiUrl(baseUrl, chatRequestPath('claude')),
          claudePlainHeaders,
          claudeBody as Record<string, unknown>,
          CLAUDE_SHAPE
        );
        if (relayedText !== null) return this.applyJsonPrefill(relayedText, responseFormat);

        const payload = await this.postJsonViaChannel(
          joinApiUrl(baseUrl, chatRequestPath('claude')),
          claudePlainHeaders,
          claudeBody,
          120000
        );

        let content = this.extractClaudeText(payload);
        // 如果使用了 prefill，需要在返回内容前加上 '{'
        if (responseFormat === 'json_object' && content && !content.startsWith('{')) {
          content = '{' + content;
        }
        console.log(`[AI服务-Claude] 响应长度: ${content.length}`);
        return content;
      }
    } catch (error) {
      console.error('[AI服务-Claude] 失败:', error);
      if (axios.isAxiosError(error)) {
        if (error.response) {
          throw new Error(`Claude API错误 ${error.response.status}: ${JSON.stringify(error.response.data)}`);
        }
      }
      throw new Error(`Claude API调用失败: ${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  // Gemini API格式
  private async callGeminiAPI(
    api: CustomAPIConfig,
    messages: AIMessage[],
    streaming: boolean,
    onStreamChunk?: (chunk: string) => void,
    responseFormat?: 'json_object'
  ): Promise<string> {
    const { provider, url, apiKey, model, temperature, maxTokens, thinkingLevel = 'default' } = api;

    // 验证必需参数
    if (!model || model.trim() === '') {
      throw new Error('Gemini API调用失败：未指定模型名称');
    }

    // 转换为Gemini格式
    let systemInstruction = '';
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

    for (const msg of messages) {
      if (msg.role === 'system') {
        systemInstruction += (systemInstruction ? '\n\n' : '') + msg.content;
      } else {
        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }]
        });
      }
    }

    // 确保至少有一条消息
    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: '请开始。' }] });
    }

    const baseUrl = url || 'https://generativelanguage.googleapis.com';
    const safeMaxTokens = this.clampMaxTokensForContext(
      provider,
      model,
      [
        ...(systemInstruction ? [{ content: systemInstruction }] : []),
        ...contents.map(c => ({ content: (c.parts || []).map(p => p.text).join('\n') })),
      ],
      maxTokens || 8192
    );

    // 构建 generationConfig
    const buildGenerationConfig = () => {
      const config: any = {
        temperature: temperature ?? 0.7,
        maxOutputTokens: safeMaxTokens
      };

      if (thinkingLevel !== 'default') {
        const isGemini3 = /^gemini-3/i.test(model);
        config.thinkingConfig = isGemini3
          ? { thinkingLevel: thinkingLevel === 'off' ? 'low' : thinkingLevel, includeThoughts: thinkingLevel !== 'off' }
          : { thinkingBudget: thinkingLevel === 'off' ? 0 : thinkingLevel === 'low' ? 1024 : thinkingLevel === 'medium' ? 4096 : 8192, includeThoughts: thinkingLevel !== 'off' };
      }

      // Gemini 支持 JSON 模式（通过 response_mime_type）
      if (responseFormat === 'json_object') {
        console.log('[AI服务-Gemini] 启用JSON格式输出（使用response_mime_type）');
        config.response_mime_type = 'application/json';
      }

      return config;
    };

    // 构建请求体
    const requestBody = {
      contents,
      systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
      generationConfig: buildGenerationConfig(),
      // [本地改造] Gemini 默认按 BLOCK_MEDIUM_AND_ABOVE 拦内容，露骨场景会被直接拒成
      // 「I cannot generate…」或英文拒绝语。玩家开启 NSFW 模式时把四类阈值放到 BLOCK_NONE。
      // 注意：这只对原生 generativelanguage 接口生效；走 OpenAI 兼容中转站时该字段会被忽略，
      // 那种情况下能否破限完全取决于中转站与上游模型。
      safetySettings: readNsfwModeFromStorage()
        ? [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' }
          ]
        : undefined
    };

    // 提示词防护层：开关关着时这里是空操作，请求体原样不动
    guardGeminiPayload(requestBody as unknown as Record<string, unknown>);

    const makeGeminiRequest = async (urlPath: string, useQueryParam: boolean = true) => {
      const endpoint = joinApiUrl(baseUrl, urlPath);
      const requestUrl = useQueryParam
        ? `${endpoint}?key=${encodeURIComponent(apiKey)}`
        : endpoint;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (!useQueryParam) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      // 插件接管：包成和 axios 一样的 { data } 形态，调用方一行都不用改
      const relayedText = await this.relayNonStreamingText(
        requestUrl,
        headers,
        requestBody as unknown as Record<string, unknown>,
        GEMINI_SHAPE
      );
      if (relayedText !== null) {
        return { data: { candidates: [{ content: { parts: [{ text: relayedText }] } }] } };
      }

      // 保持和 axios 一样的 { data } 外壳，调用方不用改
      const payload = await this.postJsonViaChannel(requestUrl, headers, requestBody, 120000);
      return { data: payload };
    };

    try {
      if (streaming) {
        try {
          return await this.streamingRequestGemini(baseUrl, apiKey, model, systemInstruction, contents, temperature ?? 0.7, safeMaxTokens, onStreamChunk, responseFormat, thinkingLevel);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (!this.isStreamUnsupportedError(msg)) throw e;
          console.warn('[AI服务-Gemini] 当前API可能不支持流式传输，已自动降级为非流式请求。');

          // 尝试查询参数方式
          try {
            const response = await makeGeminiRequest(chatRequestPath('gemini', model), true);
            const content = this.extractGeminiText(response.data);
            console.log(`[AI服务-Gemini] 响应长度: ${content.length}`);
            return content;
          } catch (queryError) {
            // 如果查询参数方式失败且是401错误，尝试Bearer token方式
            if (isGeminiAuth401(queryError)) {
              console.warn('[AI服务-Gemini] 查询参数认证失败，尝试Bearer token方式');
              const response = await makeGeminiRequest(chatRequestPath('gemini', model), false);
              const content = this.extractGeminiText(response.data);
              console.log(`[AI服务-Gemini] 响应长度: ${content.length}`);
              return content;
            }
            throw queryError;
          }
        }
      } else {
        // 尝试查询参数方式
        try {
          const response = await makeGeminiRequest(chatRequestPath('gemini', model), true);
          const content = this.extractGeminiText(response.data);
          console.log(`[AI服务-Gemini] 响应长度: ${content.length}`);
          return content;
        } catch (queryError) {
          // 如果查询参数方式失败且是401错误，尝试Bearer token方式
          if (isGeminiAuth401(queryError)) {
            console.warn('[AI服务-Gemini] 查询参数认证失败，尝试Bearer token方式');
            const response = await makeGeminiRequest(chatRequestPath('gemini', model), false);
            const content = this.extractGeminiText(response.data);
            console.log(`[AI服务-Gemini] 响应长度: ${content.length}`);
            return content;
          }
          throw queryError;
        }
      }
    } catch (error) {
      console.error('[AI服务-Gemini] 失败:', error);
      if (axios.isAxiosError(error)) {
        if (error.response) {
          throw new Error(`Gemini API错误 ${error.response.status}: ${JSON.stringify(error.response.data)}`);
        }
      }
      throw new Error(`Gemini API调用失败: ${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  // OpenAI格式流式请求
  private async streamingRequestOpenAI(
    url: string,
    apiKey: string,
    model: string,
    messages: AIMessage[],
    temperature: number,
    maxTokens: number,
    onStreamChunk?: (chunk: string) => void,
    responseFormat?: 'json_object',
    provider?: APIProvider,
    thinkingLevel: ThinkingLevel = 'default',
    api?: CustomAPIConfig
  ): Promise<string> {
    console.log('[AI服务-OpenAI流式] 开始');

    const requestBody: any = {
      model,
      messages,
      temperature,
      stream: true
    };
    // o1/o3/o4 只认 max_completion_tokens，写死 max_tokens 会被 400 顶回来；
    // 非流式分支一直走 applyMaxTokensParam，流式这里漏了。
    this.applyMaxTokensParam(requestBody, provider as APIProvider, model, maxTokens);
    if (api) this.applySamplingExtras(requestBody, api);

    if (thinkingLevel !== 'default' && (provider === 'deepseek' || provider === 'volcengine')) {
      requestBody.thinking = { type: thinkingLevel === 'off' ? 'disabled' : 'enabled' };
    }
    if (thinkingLevel !== 'default' && provider === 'deepseek' && thinkingLevel !== 'off') {
      requestBody.reasoning_effort = thinkingLevel;
    }

    // 如果指定了 JSON 格式，添加 response_format
    // 注意：某些模型/API不支持 response_format
    const isReasonerModel = model.includes('reasoner') || model.includes('r1');
    const isClaudeModel = model.includes('claude');
    const isUnsupportedAPI = this.isResponseFormatUnsupported(url, model);
    const shouldSkipFormat = isReasonerModel || isClaudeModel || isUnsupportedAPI;
    if (responseFormat === 'json_object' && !shouldSkipFormat) {
      requestBody.response_format = { type: 'json_object' };
      console.log('[AI服务-OpenAI流式] 启用JSON格式输出');
    } else if (responseFormat === 'json_object' && shouldSkipFormat) {
      const reason = isReasonerModel ? 'reasoner模型' : isClaudeModel ? 'Claude模型' : '该API';
      console.log(`[AI服务-OpenAI流式] 跳过JSON格式输出（${reason}不支持）`);
    }

    // 不同提供商使用不同的API路径
    const chatEndpoint = this.getChatEndpoint(url, provider ?? 'custom');

    // 提示词防护层：开关关着时这里是空操作
    guardOpenAIPayload(requestBody as Record<string, unknown>);

    const response = await this.sendChatRequest(
      chatEndpoint,
      {
        'Authorization': `Bearer ${apiKey}`,
        'Accept': 'text/event-stream',
        'Content-Type': 'application/json'
      },
      JSON.stringify(requestBody)
    );

    if (!response.ok) {
      throw new Error(`API错误 ${response.status}: ${await response.text()}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      throw new Error(`Stream unsupported (content-type=${contentType || 'unknown'})`);
    }

    // 统计帧数：空正文时用来区分「上游压根没发帧」和「发了帧但 content 全是空」
    let sseFrameCount = 0;
    let sseEmptyFrames = 0;
    const result = await this.processSSEStream(response, (data) => {
      const parsed = JSON.parse(data);
      sseFrameCount += 1;
      const delta = parsed.choices[0]?.delta;
      // 记下结束原因：content_filter 时正文会被拦成空
      const finishReason = parsed.choices[0]?.finish_reason;
      if (finishReason) this.lastFinishReason = String(finishReason);

      // DeepSeek Reasoner / R1 等：丢弃 reasoning_content（思维链），只保留正式内容。
      // 注意：部分服务商 / 中转会在每块里附带空的 reasoning_content，不能因此丢掉同一块里的正文。
      const hasActualContent = delta?.content !== undefined && delta?.content !== null && delta?.content !== '';
      if (!hasActualContent) sseEmptyFrames += 1;
      return hasActualContent ? delta.content : '';
    }, onStreamChunk);

    if (!result.trim()) {
      if (isBlockedFinishReason(this.lastFinishReason)) {
        throw new Error(`${describeFinishReason(this.lastFinishReason)}，本轮未返回正文`);
      }
      // 「上游没给结束原因就断流」是内容审核静默拦截的典型指纹。
      // 实测（.preview/_probe-nsfw-tier.mjs，主2 / gemini-3.8-flash-low）：
      //   正常恋爱场景 → 9 帧、finish_reason=stop、120 字
      //   露骨场景     → 2 帧、finish_reason=null、0 字、2.3 秒返回
      // 上游既不写 SAFETY 也不报错，HTTP 还是 200，靠 finish_reason 判不出来，
      // 于是整段被当成「偶发空回」，玩家反复重试也过不去。
      const noFinishReason = !this.lastFinishReason;
      if (noFinishReason) {
        throw new Error(
          `上游未给出结束原因就断流，正文为空（内容策略静默拦截，${sseFrameCount} 个数据块全部没有正文）：` +
            `这一段可能触发了上游的内容审核。若同样长度的正常内容也这样，则是中转站抖动`
        );
      }
      // 走到这里说明 SSE 正常收完、给了结束原因、也不像被拦，但一个字都没有。
      // 以前这里直接 return ''，上层只能报一句「响应为空」，玩家完全不知道发生了什么。
      // 把帧数带出去：0 帧 = 中转站把流吞了 / 连接被中途掐断；
      // 有帧但全空 = 模型把内容写进了非 content 字段（thought / tool_calls），或输出预算被思考吃满。
      throw new Error(
        `上游没有返回正文（收到 ${sseFrameCount} 个数据块，其中 ${sseEmptyFrames} 个的 content 为空，` +
          `finish_reason=${this.lastFinishReason || '未给出'}）`
      );
    }
    return result;
  }

  // Claude格式流式请求
  private async streamingRequestClaude(
    url: string,
    apiKey: string,
    model: string,
    systemPrompt: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    temperature: number,
    maxTokens: number,
    onStreamChunk?: (chunk: string) => void,
    thinkingLevel: ThinkingLevel = 'default'
  ): Promise<string> {
    console.log(`[AI服务-Claude流式] 开始`);

    const requestBody: any = {
      model,
      max_tokens: maxTokens,
      system: systemPrompt || undefined,
      messages,
      temperature,
      stream: true
    };
    if (thinkingLevel !== 'default') {
      if (thinkingLevel !== 'off') {
        const budget = thinkingLevel === 'low' ? 2048 : thinkingLevel === 'medium' ? 8192 : 16384;
        requestBody.thinking = { type: 'enabled', budget_tokens: budget };
        requestBody.max_tokens = Math.max(maxTokens, budget + 1024);
        delete requestBody.temperature;
      }
    }

    // 提示词防护层：开关关着时这里是空操作
    guardClaudePayload(requestBody as Record<string, unknown>);

    const claudeEndpoint = joinApiUrl(url, chatRequestPath('claude'));
    const claudeHeaders = {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Accept': 'text/event-stream',
      'Content-Type': 'application/json'
    };
    // 先问一遍插件：它改的是酒馆形状的 messages，我们再把结果转回 Claude 原生体
    const relayed = await this.tryPluginRelay(
      claudeEndpoint,
      claudeHeaders,
      requestBody as Record<string, unknown>,
      CLAUDE_SHAPE
    );

    const response = relayed ?? await this.fetchStreamResponse(claudeEndpoint, {
      method: 'POST',
      headers: claudeHeaders,
      body: JSON.stringify(requestBody),
      signal: this.getAbortSignal()
    }, 'Claude流式');

    if (!response.ok) {
      throw new Error(`Claude API错误 ${response.status}: ${await response.text()}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      throw new Error(`Stream unsupported (content-type=${contentType || 'unknown'})`);
    }

    // Claude thinking 状态追踪
    let inThinkingPhase = false;

    const claudeStream = this.processSSEStream(response, (data) => {
      const parsed = JSON.parse(data);
      // 记下结束原因：refusal 时正文会被拦成空
      const stopReason = parsed.delta?.stop_reason || parsed.stop_reason;
      if (stopReason) this.lastFinishReason = String(stopReason);

      // Claude extended thinking: 处理 thinking content block
      if (parsed.type === 'content_block_start') {
        if (parsed.content_block?.type === 'thinking') {
          inThinkingPhase = true;
          return '<thinking>';
        }
      }

      if (parsed.type === 'content_block_stop' && inThinkingPhase) {
        inThinkingPhase = false;
        return '</thinking>';
      }

      // Claude流式响应格式：content_block_delta事件
      if (parsed.type === 'content_block_delta') {
        // thinking_delta 事件
        if (parsed.delta?.type === 'thinking_delta') {
          return parsed.delta?.thinking || '';
        }
        // 普通 text_delta 事件
        return parsed.delta?.text || '';
      }
      return '';
    }, onStreamChunk);

    const claudeText = await claudeStream;
    if (!claudeText.trim() && isBlockedFinishReason(this.lastFinishReason)) {
      throw new Error(`${describeFinishReason(this.lastFinishReason)}，本轮未返回正文`);
    }
    return claudeText;
  }

  // Gemini格式流式请求
  private async streamingRequestGemini(
    url: string,
    apiKey: string,
    model: string,
    systemInstruction: string,
    contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>,
    temperature: number,
    maxTokens: number,
    onStreamChunk?: (chunk: string) => void,
    responseFormat?: 'json_object',
    thinkingLevel: ThinkingLevel = 'default'
  ): Promise<string> {
    console.log(`[AI服务-Gemini流式] 开始`);
    this.lastFinishReason = '';

    const generationConfig: any = {
      temperature,
      maxOutputTokens: maxTokens
    };
    if (responseFormat === 'json_object') {
      generationConfig.response_mime_type = 'application/json';
    }
    if (thinkingLevel !== 'default') {
      const isGemini3 = /^gemini-3/i.test(model);
      generationConfig.thinkingConfig = isGemini3
        ? { thinkingLevel: thinkingLevel === 'off' ? 'low' : thinkingLevel, includeThoughts: thinkingLevel !== 'off' }
        : { thinkingBudget: thinkingLevel === 'off' ? 0 : thinkingLevel === 'low' ? 1024 : thinkingLevel === 'medium' ? 4096 : 8192, includeThoughts: thinkingLevel !== 'off' };
    }

    const streamUrl = `${joinApiUrl(url, geminiStreamPath(model))}?key=${apiKey}&alt=sse`;

    // 抽成变量是为了能在序列化前过一遍提示词防护层
    const streamPayload: Record<string, unknown> = {
      contents,
      systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
      generationConfig,
      // [本地改造] 与同步请求保持一致：开启 NSFW 时关闭 Gemini 安全过滤，
      // 否则流式路径仍会被 BLOCK_MEDIUM_AND_ABOVE 拦成拒答。
      safetySettings: readNsfwModeFromStorage()
        ? [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' }
          ]
        : undefined
    };
    guardGeminiPayload(streamPayload);

    const geminiHeaders: Record<string, string> = { 'Accept': 'text/event-stream', 'Content-Type': 'application/json' };
    // Gemini 把模型名放在 URL 里、正文用 contents/parts，插件的 messages 改完要转回去
    const relayed = await this.tryPluginRelay(streamUrl, geminiHeaders, streamPayload, GEMINI_SHAPE);

    const response = relayed ?? await this.fetchStreamResponse(streamUrl, {
      method: 'POST',
      headers: geminiHeaders,
      body: JSON.stringify(streamPayload),
      signal: this.getAbortSignal()
    }, 'Gemini流式');

    if (!response.ok) {
      throw new Error(`Gemini API错误 ${response.status}: ${await response.text()}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      throw new Error(`Stream unsupported (content-type=${contentType || 'unknown'})`);
    }

    // Gemini thinking 状态追踪
    let lastWasThought = false;

    const geminiStream = this.processSSEStream(response, (data) => {
      const parsed = JSON.parse(data);
      // 输入侧拦截走的是 promptFeedback，此时 candidates 为空、连 finishReason 都没有，
      // 只靠 finishReason 判断会漏掉这一类，空正文照样静默通过。
      const blockReason = parsed.promptFeedback?.blockReason;
      if (blockReason) this.lastFinishReason = String(blockReason);
      const parts = parsed.candidates?.[0]?.content?.parts || [];
      // 记下结束原因：SAFETY / PROHIBITED_CONTENT / MAX_TOKENS 时正文可能是空的
      const finishReason = parsed.candidates?.[0]?.finishReason;
      if (finishReason) this.lastFinishReason = String(finishReason);
      let result = '';
      for (const part of parts) {
        // Gemini thinking mode: thought 字段包含思维内容
        if (part.thought) {
          if (!lastWasThought) {
            result += '<thinking>';
            lastWasThought = true;
          }
          result += part.thought;
        } else if (part.text) {
          if (lastWasThought) {
            result += '</thinking>';
            lastWasThought = false;
          }
          result += part.text;
        }
      }

      return result;
    }, onStreamChunk);

    const geminiText = await geminiStream;
    if (!geminiText.trim() && isBlockedFinishReason(this.lastFinishReason)) {
      throw new Error(`${describeFinishReason(this.lastFinishReason)}，本轮未返回正文`);
    }
    return geminiText;
  }

  // 通用SSE流处理 - 真流式版本（保留thinking标签，前端处理显示）
  private async processSSEStream(
    response: Response,
    extractContent: (data: string) => string,
    onStreamChunk?: (chunk: string) => void
  ): Promise<string> {
    console.log(`[AI服务-流式] processSSEStream 开始, hasOnStreamChunk=${!!onStreamChunk}`);

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('无法获取响应流');
    }

    const decoder = new TextDecoder();
    let rawFullText = '';
    let buffer = '';
    let chunkCount = 0;

    // [融合] 流式抗截断：空闲超时 + 字节上限 + 心跳日志
    const guard = loadStreamGuardSettings();
    let receivedBytes = 0;
    let lastDataAt = Date.now();
    /**
     * 已经出过数据之后的空闲容忍度。
     *
     * 纯「卡死检测」只需要管「一个字节都没来」——那是网关排队或连接被黑洞。
     * 但「思考型模型 + 中转」在正文中途会静默很久：实测单回合输出 513 秒、
     * 思考 3600 token，思考阶段一口气两分钟没有可见正文是常态。按 120 秒硬掐，
     * 玩家看到的就是「正文流了一半突然消失」（掐断 → 重试 → 清屏重写）。
     * 所以首包仍按用户设置的上限判死，一旦开始出数据，容忍度放宽到 3 倍（封顶 10 分钟）。
     */
    const idleForChunk = () => idleToleranceMs({ baseMs: guard.idleTimeoutMs, receivedBytes });
    const heartbeat = guard.enabled
      ? setInterval(() => {
          const idleMs = Date.now() - lastDataAt;
          if (idleMs >= guard.heartbeatMs * 2) {
            console.warn(
              `[AI服务-流式] 已 ${(idleMs / 1000).toFixed(0)}s 无新数据（累计 ${(receivedBytes / 1024).toFixed(1)} KB，chunk=${chunkCount}），仍在等待` +
                `（容忍上限 ${(idleForChunk() / 1000).toFixed(0)}s）`
            );
          }
        }, guard.heartbeatMs)
      : null;

    // 立即发送内容到前端（真流式，不做任何过滤）
    // [破词装甲] 开了破词时，分片要先过还原器：`肉-` / `棒` 常落在不同分片里，
    // 直接吐给前端会让玩家看到 `肉-棒`，直到最后才跳回原样。
    // 还原器未启用时为 null，走原来的直通路径，不引入任何延迟。
    const restorer = createStreamRestorer();
    const sendChunk = (text: string) => {
      if (!text || !onStreamChunk) return;
      const display = restorer ? restorer.feed(text) : text;
      if (!display) return;
      chunkCount++;
      if (chunkCount <= 3 || chunkCount % 100 === 0) {
        console.log(`[AI服务-流式] chunk #${chunkCount}: "${display.substring(0, 30)}..."`);
      }
      onStreamChunk(display);
    };

    try {
      while (true) {
        if (this.isAborted) {
          try { await reader.cancel(); } catch { /* ignore */ }
          throw new Error('请求已取消');
        }

        let done: boolean;
        let value: Uint8Array | undefined;
        if (guard.enabled) {
          const idleMs = idleForChunk();
          const raced = await readWithIdleTimeout(() => reader.read(), idleMs);
          if (raced.timedOut) {
            try { await reader.cancel(); } catch { /* ignore */ }
            throw new StreamIdleTimeoutError(idleMs, receivedBytes);
          }
          const chunk = raced.value as ReadableStreamReadResult<Uint8Array>;
          done = chunk.done;
          value = chunk.value;
        } else {
          const chunk = await reader.read();
          done = chunk.done;
          value = chunk.value;
        }
        if (done) break;

        lastDataAt = Date.now();
        if (value) {
          receivedBytes += value.byteLength;
          if (guard.enabled && receivedBytes > guard.maxBytes) {
            try { await reader.cancel(); } catch { /* ignore */ }
            throw new StreamSizeLimitError(guard.maxBytes);
          }
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;

          let data = trimmed.slice(5);
          if (data.startsWith(' ')) data = data.slice(1);
          if (data === '[DONE]') continue;

          try {
            const content = extractContent(data);
            if (content) {
              rawFullText += content;
              // 真流式：立即发送，不做任何缓冲
              sendChunk(content);
            }
          } catch {
            console.warn('[AI服务-流式] 解析chunk失败:', data.substring(0, 100));
          }
        }
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      reader.releaseLock();
    }

    // 流结束时把还原器缓冲里剩的尾巴吐出去（通常是被截断的半个破词）
    if (restorer) {
      try {
        const tail = restorer.flush();
        if (tail) onStreamChunk?.(tail);
      } catch (e) {
        console.warn('[AI服务-流式] 还原器收尾失败:', e);
      }
    }

    console.log(`[AI服务-流式] 完成，总长度: ${rawFullText.length}，累计接收 ${(receivedBytes / 1024).toFixed(1)} KB`);
    return rawFullText;
  }

  /**
   * 检查指定功能是否启用了强制JSON输出
   * @param usageType 功能类型
   * @returns 是否启用强制JSON输出
   */
  isForceJsonEnabled(usageType?: APIUsageType): boolean {
    const apiConfig = this.getAPIConfigForUsageType(usageType);
    return apiConfig?.forceJsonOutput === true;
  }

  /**
   * 检查当前模式是否可用
   */
  checkAvailability(): { available: boolean; message: string } {
    if (this.config.mode === 'tavern') {
      const tavernHelper = this.getTavernHelper();
      if (!tavernHelper) {
        return {
          available: false,
          message: this.isTavernEnvironment()
            ? '酒馆环境不可用。请在SillyTavern中打开，或切换到自定义API模式。'
            : '当前环境不可用，请切换到自定义API模式。'
        };
      }
      return { available: true, message: '酒馆模式已就绪' };
    } else {
      if (!this.config.customAPI?.url || !this.config.customAPI?.apiKey) {
        return {
          available: false,
          message: '自定义API未配置。请在设置中配置API地址和密钥。'
        };
      }
      return { available: true, message: '自定义API模式已就绪' };
    }
  }
}

export const aiService = new AIService();
