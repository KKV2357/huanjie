/**
 * 流式请求代理。
 *
 * 为什么要单独一层：对话生成走 SSE，渲染进程直接 fetch 第三方 API 时，
 * 像 apifuli.com 这种不下发 Access-Control-Allow-Origin、还拒绝 OPTIONS
 * 预检的中转站会被浏览器拦掉；axios 侧拿到 error.request 有、error.response 无，
 * 最后被翻成「网络错误：无法连接到API服务器」，看起来像上游宕机，其实请求根本没发出去。
 *
 * 这里把「拿一个 Response 回来」这件事统一：
 *   - 桌面：走主进程 net.fetch 代理，分片用事件推回，再拼成 Response 给 SSE 解析器
 *   - 移动：CapacitorHttp 不支持流，一次性拿完整文本后包成 Response（没有逐字效果，但能用）
 *   - 浏览器：返回 null，由调用方用原生 fetch（本地开发用）
 *
 * 桌面桥不可用时一律返回 null —— 不能因为桥接改动让原本能连的渠道连不上。
 */
import { getNativeBridge, httpRequest, isCapacitorNative, type NativeBridge } from './channel';

export interface StreamRequest {
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

let requestSeq = 0;

/**
 * 返回可直接交给 processSSEStream 的 Response；本环境没有可用代理时返回 null。
 */
export async function httpFetchResponse(req: StreamRequest): Promise<Response | null> {
  const bridge = getNativeBridge();
  if (bridge?.apiStreamStart && bridge.apiStreamCancel && bridge.onApiStream) {
    return await viaBridge(req, bridge);
  }

  if (isCapacitorNative()) {
    // CapacitorHttp 是「一次性」的，拿不到分片；但至少能把不支持 CORS 的渠道接通。
    const r = await httpRequest({
      url: req.url,
      method: 'POST',
      headers: req.headers,
      body: req.body,
      timeoutMs: req.timeoutMs ?? 120000,
      signal: req.signal,
    });
    if (r.status === 0) return null;
    const isJson = r.text.trimStart().startsWith('{');
    return new Response(r.text, {
      status: r.status,
      headers: { 'content-type': isJson ? 'application/json' : 'text/event-stream' },
    });
  }

  return null;
}

/** 桌面桥：把分片事件流拼成一个 ReadableStream<Response> */
function viaBridge(req: StreamRequest, bridge: NativeBridge): Promise<Response> {
  const requestId = ++requestSeq;
  const encoder = new TextEncoder();

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let ended = false;
    let endError = '';
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    const pending: string[] = [];
    let unsubscribe: (() => void) | null = null;

    const closeController = () => {
      if (!controller) return;
      if (endError) controller.error(new Error(endError));
      else controller.close();
      controller = null;
    };

    const flushPending = () => {
      if (!controller) return;
      for (const text of pending) controller.enqueue(encoder.encode(text));
      pending.length = 0;
    };

    const makeResponse = (meta: { ok: boolean; status: number; contentType?: string }) => {
      if (settled) return;
      settled = true;
      if (!meta.ok) {
        unsubscribe?.();
        reject(new Error(`API错误 ${meta.status}`));
        return;
      }
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
          flushPending();
          if (ended) closeController();
        },
        cancel() {
          // 玩家点「停止」时 SSE reader 会 cancel，这里把 abort 传回主进程，
          // 否则上游还在继续生成、继续计费。
          // 同时清空 controller：IPC 队列里可能还有几条分片，到达后 enqueue 已关闭的流会抛错。
          controller = null;
          void bridge.apiStreamCancel?.(requestId);
        },
      });
      resolve(new Response(stream, {
        status: meta.status,
        headers: { 'content-type': meta.contentType || 'text/event-stream' },
      }));
    };

    // 必须先注册监听再 start，否则第一条分片可能丢。
    unsubscribe = bridge.onApiStream!(requestId, {
      onMeta: makeResponse,
      onChunk: (text) => {
        if (!controller) pending.push(text);
        else controller.enqueue(encoder.encode(text));
      },
      onEnd: (result) => {
        ended = true;
        if (!result.ok) endError = result.error || '流中断';
        if (!settled) {
          unsubscribe?.();
          reject(new Error(endError || '上游未返回响应'));
          return;
        }
        closeController();
        unsubscribe?.();
      },
    });

    const relayAbort = () => void bridge.apiStreamCancel?.(requestId);
    if (req.signal) {
      if (req.signal.aborted) relayAbort();
      else req.signal.addEventListener('abort', relayAbort, { once: true });
    }

    bridge.apiStreamStart!({
      requestId,
      url: req.url,
      headers: req.headers ?? {},
      body: req.body ?? '',
      timeoutMs: req.timeoutMs ?? 120000,
    }).then(makeResponse).catch((error) => {
      if (!settled) {
        settled = true;
        unsubscribe?.();
        reject(error);
      }
    });
  });
}
