/**
 * 脚本沙箱
 *
 * 一个 iframe 承载所有已启用脚本（与酒馆助手一致：脚本之间共享一个全局作用域，
 * 因此可以互相读写全局变量）。
 *
 * 隔离策略（2026-11 修订）：
 *   原本是 `sandbox="allow-scripts"`（不给 allow-same-origin），iframe origin 为 null，
 *   脚本碰不到宿主的 window/document。听起来很安全，实测却把主力插件全废了：
 *   4A 这类引擎型插件初始化时要 `window.top[API_NAME] = api` 挂自己的全局、
 *   要往宿主 document 里插悬浮球/样式，跨源访问直接抛 SecurityError(DOMException)，
 *   init() 在装 fetch 补丁之前就中断 —— 插件等于没生效（日志只剩一行 initialization failed）。
 *
 *   现在改成 `allow-scripts allow-same-origin`，与酒馆助手（JS-Slash-Runner）的行为一致：
 *   脚本能访问宿主 DOM、能挂按钮、能读写 localStorage，这才是酒馆脚本原本的运行环境。
 *   代价是「API 白名单」不再是安全边界 —— 脚本理论上能直接操作宿主界面，
 *   所以面板里明确写了「只导入你信任的脚本」。
 *
 * 生命周期：mount → ready → 依次 run 每个脚本 → 常驻接事件 → dispose
 */

import type { HostedScript, PluginContextSnapshot, SandboxState, SandboxToHost } from '@/platform/native/types';
import { SHIM_SOURCE, buildSandboxDocument } from '@/platform/native/shimSource';
import { callHostApi, hostToast } from '@/platform/native/hostApi';

const MARK = '__huanjie_script_host__';

export interface SandboxCallbacks {
  onStateChange?: (state: SandboxState) => void;
  onLog?: (level: 'log' | 'warn' | 'error', args: string[], scriptName: string) => void;
  onToast?: (level: 'info' | 'success' | 'warning' | 'error', text: string, scriptName: string) => void;
  onError?: (message: string, stack: string, scriptName: string) => void;
  onScriptDone?: (scriptId: string) => void;
  /** 沙箱启动后要一份上下文镜像 */
  onContextRequest?: () => PluginContextSnapshot | null;
  /** 脚本要求持久化 extension_settings */
  onExtensionSettings?: (data: Record<string, unknown>) => void;
  /** 流式 RPC（目前只有 net.generate）：宿主把上游片段一点点喂回去 */
  onStreamRpc?: (
    method: string,
    args: unknown[],
    sink: { push: (text: string) => void; end: () => void; fail: (error: string) => void }
  ) => void;
}

interface PendingFetch {
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  resolve: (res: Response) => void;
  reject: (err: Error) => void;
  resolved: boolean;
  closed: boolean;
  status: number;
  headers: Array<[string, string]>;
  /** 响应头还没到时先攒着，避免丢首包 */
  early: string[];
}

export class ScriptSandbox {
  private iframe: HTMLIFrameElement | null = null;
  private container: HTMLElement | null = null;
  private state: SandboxState = 'idle';
  private readyPromise: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private currentScript: string = '';
  private readonly onMessage: (ev: MessageEvent) => void;
  /** 正在进行的「插件 fetch」，按 streamId 索引 */
  private fetches = new Map<string, PendingFetch>();
  private fetchSeq = 0;

  constructor(private readonly cb: SandboxCallbacks = {}) {
    this.onMessage = (ev: MessageEvent) => this.handleMessage(ev);
  }

  getState(): SandboxState {
    return this.state;
  }

  private setState(next: SandboxState) {
    if (this.state === next) return;
    this.state = next;
    this.cb.onStateChange?.(next);
  }

  /** 创建 iframe 并等垫片就绪 */
  async mount(): Promise<void> {
    if (this.iframe && this.state !== 'disposed') {
      await this.readyPromise;
      return;
    }

    this.setState('booting');

    const host = document.createElement('div');
    host.setAttribute('data-huanjie-script-host', '1');
    // 放在屏幕外而不是 display:none —— 后者在某些环境里会暂停 iframe 的脚本执行
    host.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    document.body.appendChild(host);
    this.container = host;

    const iframe = document.createElement('iframe');
    // allow-same-origin 是必需的：酒馆脚本会往宿主 window 挂全局、往宿主 DOM 插按钮/样式，
    // 缺这一项时这类写法一律 SecurityError，插件初始化直接中断（详见文件头注释）。
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'width:1px;height:1px;border:0;';
    iframe.srcdoc = buildSandboxDocument(SHIM_SOURCE);
    this.iframe = iframe;

    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });

    window.addEventListener('message', this.onMessage);
    host.appendChild(iframe);

    // 5s 内没收到 ready 就判定失败，避免面板一直转圈
    const timer = window.setTimeout(() => {
      if (this.state === 'booting') {
        this.cb.onError?.('沙箱启动超时（5s 内未就绪）', '', '');
        this.setState('error');
        this.resolveReady?.();
      }
    }, 5000);

    await this.readyPromise;
    window.clearTimeout(timer);
  }

  /** 依次执行脚本；单个脚本出错不影响后面的 */
  async runScripts(scripts: HostedScript[]): Promise<void> {
    await this.mount();
    this.setState('running');

    for (const script of scripts) {
      if (!script.enabled || !script.content.trim()) continue;
      this.currentScript = script.name;
      this.postToSandbox({ kind: 'run', id: script.id, code: script.content });
      // 不等待脚本内部所有异步完成（脚本可能常驻监听），只等它同步段跑完
      await this.waitForDone(script.id, 8000);
      this.cb.onScriptDone?.(script.id);
    }
    this.currentScript = '';
  }

  /* 等待某个脚本返回 done；超时不计为失败（可能注册了常驻监听） */
  private waitForDone(scriptId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const key = `__done_${scriptId}`;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        delete (this as unknown as Record<string, unknown>)[key];
        resolve();
      };
      (this as unknown as Record<string, unknown>)[key] = finish;
      window.setTimeout(finish, timeoutMs);
    });
  }

  /** 宿主 → 沙箱广播事件 */
  emitEvent(name: string, payload: unknown): void {
    if (!this.iframe || this.state === 'disposed' || this.state === 'error') return;
    this.postToSandbox({ kind: 'event', name, payload });
  }

  /** 推送上下文镜像（脚本的 getContext / getRequestHeaders 读它） */
  syncContext(snapshot: PluginContextSnapshot): void {
    if (!this.iframe || this.state === 'disposed' || this.state === 'error') return;
    this.postToSandbox({ kind: 'context', payload: snapshot });
  }

  get isRunning(): boolean {
    return this.state === 'running' && !!this.iframe;
  }

  /**
   * 用「插件 patch 过的 fetch」发一次请求，把结果包装成标准 Response 返回。
   *
   * 关键点：上游是边到边灌的。沙箱里插件处理完的每个分片都通过 postMessage 回来，
   * 这里立刻写进 ReadableStream，所以 aiService 那边拿到的仍是真流式。
   */
  runPluginFetch(url: string, init: Record<string, unknown>, timeoutMs = 180_000): Promise<Response> {
    if (!this.isRunning) return Promise.reject(new Error('脚本沙箱未运行'));

    const streamId = `f${++this.fetchSeq}`;
    return new Promise<Response>((resolve, reject) => {
      const entry: PendingFetch = {
        controller: null,
        resolve,
        reject,
        resolved: false,
        closed: false,
        status: 200,
        headers: [],
        early: []
      };
      this.fetches.set(streamId, entry);

      const timer = window.setTimeout(() => {
        const cur = this.fetches.get(streamId);
        if (!cur) return;
        this.fetches.delete(streamId);
        if (!cur.resolved) cur.reject(new Error('插件处理请求超时（插件可能卡在某个 await 上）'));
        else {
          try {
            cur.controller?.error(new Error('插件处理请求超时'));
          } catch {
            /* 流已关闭 */
          }
        }
      }, timeoutMs);

      // 把 timer 挂在 entry 上，结束时要清掉
      (entry as PendingFetch & { timer?: number }).timer = timer;

      this.postToSandbox({ kind: 'pluginFetchRun', streamId, url, init });
    });
  }

  private finishFetch(streamId: string): void {
    const entry = this.fetches.get(streamId);
    if (!entry) return;
    this.fetches.delete(streamId);
    const timer = (entry as PendingFetch & { timer?: number }).timer;
    if (timer) window.clearTimeout(timer);
  }

  private settleFetch(entry: PendingFetch, streamId: string): void {
    if (entry.resolved) return;
    entry.resolved = true;
    const headers = new Headers();
    for (const [k, v] of entry.headers) {
      try {
        headers.set(k, v);
      } catch {
        /* 非法头名直接忽略 */
      }
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        entry.controller = controller;
        // 头还没到就先到的分片，等流挂上后补发
        for (const text of entry.early) {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            break;
          }
        }
        entry.early = [];
        if (entry.closed) {
          try {
            controller.close();
          } catch {
            /* 已关闭 */
          }
        }
      }
    });
    void streamId;
    entry.resolve(new Response(stream, { status: entry.status || 200, headers }));
  }

  private pushFetchChunk(entry: PendingFetch, text: string): void {
    if (!text) return;
    if (!entry.controller) {
      entry.early.push(text);
      return;
    }
    try {
      entry.controller.enqueue(new TextEncoder().encode(text));
    } catch {
      entry.closed = true;
    }
  }

  dispose(): void {
    if (this.state === 'disposed') return;
    this.postToSandbox({ kind: 'dispose' });
    window.removeEventListener('message', this.onMessage);
    try {
      this.iframe?.remove();
      this.container?.remove();
    } catch {
      /* 已经不在 DOM 里了 */
    }
    this.iframe = null;
    this.container = null;
    this.setState('disposed');
  }

  private postToSandbox(msg: Record<string, unknown>): void {
    try {
      this.iframe?.contentWindow?.postMessage({ __mark: MARK, ...msg }, '*');
    } catch (err) {
      console.warn('[脚本沙箱] postMessage 失败：', err);
    }
  }

  private handleMessage(ev: MessageEvent): void {
    // 只认自己这个 iframe 的消息，别的窗口发什么都不理
    if (!this.iframe || ev.source !== this.iframe.contentWindow) return;
    const data = ev.data as (SandboxToHost & { __mark?: string }) | null;
    if (!data || data.__mark !== MARK) return;

    switch (data.kind) {
      case 'ready':
        this.resolveReady?.();
        return;

      case 'contextRequest': {
        const snapshot = this.cb.onContextRequest?.();
        if (snapshot) this.syncContext(snapshot);
        return;
      }

      case 'extensionSettings':
        this.cb.onExtensionSettings?.(data.data || {});
        return;

      case 'rpc':
        void this.handleRpc(data.id, data.method, data.args);
        return;

      case 'rpcStream': {
        const id = data.id;
        this.cb.onStreamRpc?.(data.method, data.args, {
          push: (text) => this.postToSandbox({ kind: 'rpcChunk', id, text }),
          end: () => this.postToSandbox({ kind: 'rpcEnd', id }),
          fail: (error) => this.postToSandbox({ kind: 'rpcFail', id, error })
        });
        return;
      }

      case 'pluginFetchHeaders': {
        const entry = this.fetches.get(data.streamId);
        if (!entry) return;
        entry.status = data.status || 200;
        entry.headers = data.headers || [];
        this.settleFetch(entry, data.streamId);
        return;
      }

      case 'pluginFetchChunk': {
        const entry = this.fetches.get(data.streamId);
        if (!entry) return;
        this.pushFetchChunk(entry, data.text);
        return;
      }

      case 'pluginFetchEnd': {
        const entry = this.fetches.get(data.streamId);
        if (!entry) return;
        if (!entry.resolved) this.settleFetch(entry, data.streamId);
        entry.closed = true;
        try {
          entry.controller?.close();
        } catch {
          /* 流已经关过了 */
        }
        this.finishFetch(data.streamId);
        return;
      }

      case 'pluginFetchError': {
        const entry = this.fetches.get(data.streamId);
        if (!entry) return;
        const err = new Error(data.error || '插件处理请求失败');
        if (!entry.resolved) entry.reject(err);
        else {
          try {
            entry.controller?.error(err);
          } catch {
            /* 流已关闭 */
          }
        }
        this.finishFetch(data.streamId);
        return;
      }

      case 'log':
        this.cb.onLog?.(data.level, data.args, this.currentScript);
        return;

      case 'toast':
        hostToast(data.level, data.text, this.currentScript);
        this.cb.onToast?.(data.level, data.text, this.currentScript);
        return;

      case 'error':
        this.cb.onError?.(data.message, data.stack || '', this.currentScript);
        return;

      case 'done': {
        const key = `__done_${data.id}`;
        const finish = (this as unknown as Record<string, unknown>)[key];
        if (typeof finish === 'function') (finish as () => void)();
        return;
      }

      default:
        return;
    }
  }

  private async handleRpc(id: number, method: string, args: unknown[]): Promise<void> {
    try {
      const result = await callHostApi(method, args, {
        sandboxId: 'main',
        scriptName: this.currentScript,
      });
      this.postToSandbox({ kind: 'rpcResult', id, ok: true, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.cb.onError?.(`API ${method} 失败：${message}`, '', this.currentScript);
      this.postToSandbox({ kind: 'rpcResult', id, ok: false, error: message });
    }
  }
}
