/**
 * 统一请求通道
 *
 * 全项目只有这里直接碰「怎么把请求发出去」。上层只管要什么，不关心：
 *   - 桌面版要走主进程代理（app:// 自定义源直连第三方 API 会被 CORS 预检拦掉）
 *   - 移动版要走 CapacitorHttp（WebView 的 fetch 同样受跨域限制）
 *   - 浏览器版才真的用 fetch
 *
 * 之前的写法是每个服务各写一份 `(window as any).huanJieBridge` 取值 + 各自的兜底，
 * 结果同一个问题（拿不到模型 / 连不上接口）在不同模块表现不一样、修的时候要改好几处。
 */

export interface BridgeFetchResult {
  ok: boolean;
  status: number;
  text: string;
  error?: string;
}

export interface NativeBridge {
  apiFetch?: (payload: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  }) => Promise<BridgeFetchResult>;
  /** 二进制响应（生图返回 ZIP / PNG），主进程用 base64 跨 IPC 传回来 */
  apiFetchBinary?: (payload: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  }) => Promise<{
    ok: boolean;
    status: number;
    base64: string;
    contentType?: string;
    error?: string;
  }>;
  /** 流式转发（SSE）：先 onApiStream 注册，再 apiStreamStart */
  apiStreamStart?: (payload: {
    requestId: number;
    url: string;
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
  }) => Promise<{ ok: boolean; status: number; contentType?: string; error?: string }>;
  apiStreamCancel?: (requestId: number) => Promise<void>;
  onApiStream?: (
    requestId: number,
    handlers: {
      onMeta?: (meta: { ok: boolean; status: number; contentType?: string }) => void;
      onChunk?: (text: string) => void;
      onEnd?: (result: { ok: boolean; error?: string }) => void;
    }
  ) => () => void;
  getApiSeed?: () => Promise<string | null>;
}

export interface ChannelRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ChannelResponse {
  ok: boolean;
  status: number;
  text: string;
  error?: string;
  /** 实际走通的通道，排查问题时很有用 */
  via: 'bridge' | 'capacitor' | 'fetch';
}

export interface ChannelBufferResponse {
  ok: boolean;
  status: number;
  buffer: ArrayBuffer;
  contentType: string;
  error?: string;
  via: 'bridge' | 'capacitor' | 'fetch';
}

const DEFAULT_TIMEOUT = 30000;

function abortError(): Error {
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  return error;
}

/**
 * 让「不认 AbortSignal」的通道也能被取消。
 *
 * 桌面 IPC 与 Capacitor 的 HTTP 插件都没有取消接口，请求一旦发出去只能等它自己回来。
 * 但回合被玩家打断、组件卸载时，调用方不该继续挂在那个 Promise 上：
 * 这里 signal 一响就立刻以 AbortError 结束等待，底层结果到达后安静丢弃。
 * （fetch 通道本来就支持 signal，不需要包这一层。）
 */
function withAbort<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  const work = run();
  if (!signal) return work;
  if (signal.aborted) {
    void work.catch(() => {});
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      void work.catch(() => {});
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** 桌面版 / 移动版注入的桥；浏览器版没有 */
export function getNativeBridge(): NativeBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { huanJieBridge?: NativeBridge }).huanJieBridge;
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return cap?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/**
 * 发一个请求。
 *
 * 任何通道抛错都收敛成 `{ ok:false, status:0, error }`，调用方只需要看返回值，
 * 不用为「桌面 / 移动 / 浏览器」分别写 try/catch。
 */
export async function httpRequest(req: ChannelRequest): Promise<ChannelResponse> {
  const method = req.method ?? 'GET';
  const headers = req.headers ?? {};
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? DEFAULT_TIMEOUT, 1000), 600000);

  const bridge = getNativeBridge();
  const bridgeFetch = bridge?.apiFetch;
  if (bridgeFetch) {
    try {
      const r = await withAbort(req.signal, () =>
        bridgeFetch({ url: req.url, method, headers, body: req.body, timeoutMs }),
      );
      return { ok: r.ok, status: r.status, text: r.text, ...(r.error ? { error: r.error } : {}), via: 'bridge' };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        text: '',
        error: error instanceof Error ? error.message : String(error),
        via: 'bridge',
      };
    }
  }

  if (isCapacitorNative()) {
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const res = await withAbort(req.signal, () =>
        CapacitorHttp.request({
          url: req.url,
          method,
          headers,
          data: req.body,
          connectTimeout: timeoutMs,
          readTimeout: timeoutMs,
        }),
      );
      const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
      return { ok: res.status >= 200 && res.status < 300, status: res.status, text, via: 'capacitor' };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        text: '',
        error: error instanceof Error ? error.message : String(error),
        via: 'capacitor',
      };
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abortRelay = () => controller.abort();
    req.signal?.addEventListener('abort', abortRelay);
    try {
      const res = await fetch(req.url, {
        method,
        headers,
        ...(req.body !== undefined ? { body: req.body } : {}),
        signal: controller.signal,
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text, via: 'fetch' };
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', abortRelay);
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      text: '',
      error: error instanceof Error ? error.message : String(error),
      via: 'fetch',
    };
  }
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function textToBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/**
 * Capacitor 的 `responseType: 'arraybuffer'` 在 JS 层**不会**给 ArrayBuffer，
 * web 实现是 readBlobAsBase64、Android 实现是 readStreamAsBase64，拿到的都是 base64 字符串。
 * 以前一律按文本编码，等于把 base64 再 base64 一次，移动端所有生图都解不出图片。
 * 这里按内容类型判断：JSON / 文本原样编码，二进制先 base64 解码。
 */
function capacitorBuffer(data: unknown, contentType: string): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  }
  if (typeof data !== 'string') {
    // Capacitor 遇到 application/json 会忽略 responseType 直接给对象，原样编码回去
    return textToBuffer(JSON.stringify(data ?? ''));
  }
  const ct = contentType.toLowerCase();
  const looksBinary = !ct.includes('json') && !ct.includes('text');
  const isBase64 = /^[A-Za-z0-9+/=\s]+$/.test(data);
  if (looksBinary || isBase64) {
    try {
      return base64ToBuffer(data);
    } catch {
      /* 不是合法 base64，退回文本编码 */
    }
  }
  return textToBuffer(data);
}

/**
 * 发一个需要二进制响应的请求（生图返回 ZIP / PNG）。
 *
 * 和 httpRequest 一样三级降级，只是桌面的主进程通道多带一个 base64 字段：
 * IPC 不能直接可靠地传 ArrayBuffer，转 base64 最稳。
 */
export async function httpFetchBuffer(req: ChannelRequest): Promise<ChannelBufferResponse> {
  const method = req.method ?? 'GET';
  const headers = req.headers ?? {};
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? DEFAULT_TIMEOUT, 1000), 600000);
  const empty = new ArrayBuffer(0);

  const bridge = getNativeBridge();
  const bridgeFetchBinary = bridge?.apiFetchBinary;
  if (bridgeFetchBinary) {
    try {
      const r = await withAbort(req.signal, () =>
        bridgeFetchBinary({ url: req.url, method, headers, body: req.body, timeoutMs }),
      );
      // 解码失败不能连带把真实状态码抹成 0，否则 4xx/5xx 会被误报成「连不上」
      let buffer = empty;
      try {
        buffer = base64ToBuffer(r.base64);
      } catch {
        /* 保留原状态码，buffer 留空 */
      }
      return {
        ok: r.ok,
        status: r.status,
        // 失败响应也要留着 body：上游常把错误原因放在 JSON 里
        buffer,
        contentType: r.contentType || '',
        ...(r.error ? { error: r.error } : {}),
        via: 'bridge',
      };
    } catch (error) {
      return {
        ok: false, status: 0, buffer: empty, contentType: '',
        error: error instanceof Error ? error.message : String(error), via: 'bridge',
      };
    }
  }

  if (isCapacitorNative()) {
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      const res = await withAbort(req.signal, () =>
        CapacitorHttp.request({
          url: req.url,
          method,
          headers,
          data: req.body,
          connectTimeout: timeoutMs,
          readTimeout: timeoutMs,
          responseType: 'arraybuffer',
        }),
      );
      const headersOut = res.headers || {};
      const contentType = Object.keys(headersOut).find((k) => k.toLowerCase() === 'content-type');
      const contentTypeValue = contentType ? String(headersOut[contentType] || '') : '';
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        buffer: capacitorBuffer(res.data, contentTypeValue),
        contentType: contentTypeValue,
        via: 'capacitor',
      };
    } catch (error) {
      return {
        ok: false, status: 0, buffer: empty, contentType: '',
        error: error instanceof Error ? error.message : String(error), via: 'capacitor',
      };
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abortRelay = () => controller.abort();
    req.signal?.addEventListener('abort', abortRelay);
    try {
      const res = await fetch(req.url, {
        method,
        headers,
        ...(req.body !== undefined ? { body: req.body } : {}),
        signal: controller.signal,
      });
      return {
        ok: res.ok,
        status: res.status,
        buffer: await res.arrayBuffer(),
        contentType: res.headers.get('content-type') || '',
        via: 'fetch',
      };
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', abortRelay);
    }
  } catch (error) {
    return {
      ok: false, status: 0, buffer: empty, contentType: '',
      error: error instanceof Error ? error.message : String(error), via: 'fetch',
    };
  }
}

// ── API 地址与鉴权 ────────────────────────────────────────────

/**
 * 把用户填的 API 地址规整成可以拼路径的基地址。
 *
 * 用户常见输入：
 *   apifuli.com             -> https://apifuli.com
 *   https://x/v1/           -> https://x
 *   https://x/v1/chat/completions -> https://x
 */
export function normalizeApiBase(raw: string): string {
  let url = String(raw ?? '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) {
    // 本机 / 内网地址用 http，其余一律 https
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url);
    url = `${isLocal ? 'http' : 'https'}://${url}`;
  }
  url = url.replace(/\/+$/, '');
  url = url.replace(/\/(v1|v1beta|openai|api)\/(chat\/completions|completions|responses|messages|models)$/i, '');
  url = url.replace(/\/(chat\/completions|completions|responses|messages)$/i, '');
  url = url.replace(/\/v1$/i, '');
  return url.replace(/\/+$/, '');
}

/**
 * 模型列表的候选地址。
 *
 * 大多数中转站给 `/v1/models`，但确实有一批只认 `/models`；
 * 两个都试一遍比让玩家自己猜地址靠谱。
 */
export function modelEndpointCandidates(base: string): string[] {
  const b = base.replace(/\/+$/, '');
  const out = [`${b}/v1/models`];
  if (!/\/v1$/i.test(b)) out.push(`${b}/models`);
  return out;
}

export type AuthFlavor = 'openai' | 'anthropic' | 'gemini';

/**
 * 按服务商风格构造鉴权头。
 *
 * 中转站经常同一把 key 既认 Bearer 也认 x-api-key，干脆一起带上 —— 多带一个
 * 无害的头，比让玩家在三种前缀之间猜要省事。
 */
export function buildAuthHeaders(apiKey: string, flavor: AuthFlavor = 'openai'): Record<string, string> {
  const key = String(apiKey ?? '').trim().replace(/^bearer\s+/i, '').trim();
  if (!key) return { Accept: 'application/json' };

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (flavor === 'gemini') {
    headers['x-goog-api-key'] = key;
    headers.Authorization = `Bearer ${key}`;
    return headers;
  }
  headers.Authorization = `Bearer ${key}`;
  headers['x-api-key'] = key;
  if (flavor === 'anthropic') headers['anthropic-version'] = '2023-06-01';
  return headers;
}
