/**
 * 引擎端口（Ports）
 *
 * 引擎层只依赖这里的接口，不直接碰 DOM、Electron、Capacitor 或任何 UI 框架。
 * 具体实现由 platform/ 层注入，测试时可替换为固定桩。
 */

/** 骰子来源。正式运行用加密随机，测试可固定结果。 */
export interface Rng {
  /** 返回 1 到 sides 之间的整数 */
  roll(sides: number): number;
}

/** 时间来源。 */
export interface Clock {
  now(): number;
}

/** 键值存储端口（存档、设置、快照）。 */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface HttpRequestInit {
  readonly url: string;
  readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs?: number;
}

export interface HttpResponseData {
  readonly ok: boolean;
  readonly status: number;
  readonly text: string;
  readonly error?: string;
}

/** HTTP 端口。渲染进程直连第三方接口会被 CORS 拦，实现层要负责绕开。 */
export interface HttpClient {
  request(init: HttpRequestInit): Promise<HttpResponseData>;
}

/** 生成取消端口。 */
export interface Cancellation {
  readonly cancelled: boolean;
  onCancel(fn: () => void): void;
}
