/**
 * 插件网络桥（宿主 ↔ 沙箱的唯一出口）
 *
 * 为什么需要它：
 *   4A 这类插件的全部价值挂在「劫持 window.fetch 改写补全请求体」上。要让它们真的
 *   拦到流量，就必须让**我们自己的生成请求**从插件的 fetch 里走一遍。于是形成一条
 *   三段链路：
 *
 *     aiService（我方请求）
 *        → 沙箱：window.fetch('/api/backends/chat-completions/generate')
 *           → 插件 patch 改写 body
 *           → 垫片 rpcStream('net.generate', [改写后的 body])
 *              → 宿主桥（本文件注册的函数）：拿改写后的 body 发真实请求，逐条吐 SSE
 *
 * 这个文件刻意做成**叶子模块**（谁都不 import，只被 import），
 * 否则 aiService ↔ scriptRuntime 会绕成循环依赖：
 *   · aiService 启动时把「真实发请求」的能力注册进来；
 *   · scriptRuntime 在沙箱要 net.generate 时取出它调用。
 */

/** 一次真实上游请求的上下文（由 aiService 在发起前填好） */
export interface BridgeRequestContext {
  endpoint: string;
  headers: Record<string, string>;
  /** 用于日志与面板展示 */
  provider: string;
  /**
   * 酒馆形状 → 厂商原生请求体的转码（Claude / Gemini 用；OpenAI 兼容端点不需要）。
   *
   * 插件改的是酒馆形状（messages 数组），而我们的上游要的是原生体。
   * 没有这一步，非 OpenAI 协议的厂商就只能「装插件但不生效」。
   * 必须是纯函数：它会在插件改写完之后、发真实请求之前被调用一次。
   */
  transcode?: (st: Record<string, unknown>) => Record<string, unknown>;
  /**
   * 是否要求上游必须回流式。前端按 SSE 解析，所以流式通道一律 true；
   * 非流式通道（走 relayNonStreamingText）为 false —— Gemini 原生接口根本不认这个字段。
   */
  forceStream?: boolean;
}

/** 桥函数：输入是**插件改写后**的请求体字符串，输出是 SSE 文本片段的异步迭代 */
export type GenerationBridge = (stBody: string) => AsyncIterable<string>;

/**
 * 请求体里的桥接标记字段。
 *
 * 为什么需要它：上下文如果只存在一个全局变量里，主生成与辅助调用（记忆摘要、状态抽取）
 * 并发时就会串线 —— A 的请求可能被发到 B 的端点上。所以每次接管都发一个编号，
 * 塞进交给插件的请求体（JSON 往返不会丢自定义字段），回灌时按编号找回自己的上下文。
 * 编号只是数字，插件读到也拿不到 API Key。
 */
export const BRIDGE_MARKER = '__huanjieBridge';

/** 保留多少份上下文（并发上限的粗略值；插件重试会复用它） */
const CONTEXT_KEEP = 16;

let bridge: GenerationBridge | null = null;
let context: BridgeRequestContext | null = null;
let contextSeq = 0;
const contexts = new Map<number, BridgeRequestContext>();

export function setGenerationBridge(fn: GenerationBridge | null): void {
  bridge = fn;
}

export function hasGenerationBridge(): boolean {
  return !!bridge;
}

/** 登记一次请求上下文，返回它的编号（会写进请求体的 BRIDGE_MARKER 字段） */
export function setBridgeRequestContext(ctx: BridgeRequestContext | null): number {
  context = ctx;
  if (!ctx) return 0;
  contextSeq += 1;
  contexts.set(contextSeq, ctx);
  if (contexts.size > CONTEXT_KEEP) {
    const oldest = contexts.keys().next();
    if (!oldest.done) contexts.delete(oldest.value);
  }
  return contextSeq;
}

/**
 * 按编号取回请求上下文。
 *
 * 编号丢了（插件重建了整个 body）就退回「最近一次」—— 这是单请求场景下的正确行为，
 * 并发场景下可能串线，但那已经是插件破坏了请求体，只能退让。
 */
export function getBridgeContext(id?: number): BridgeRequestContext | null {
  if (typeof id === 'number') {
    const hit = contexts.get(id);
    if (hit) return hit;
  }
  return context;
}

export function getBridgeRequestContext(): BridgeRequestContext | null {
  return context;
}

/**
 * 跑一次被插件改写过的请求。
 *
 * 返回 SSE 文本片段的异步生成器；桥没注册时返回空流（调用方应回退到直连）。
 */
export async function* runBridgedGeneration(stBody: string): AsyncGenerator<string> {
  if (!bridge) return;
  yield* bridge(stBody);
}
