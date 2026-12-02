/**
 * 酒馆脚本宿主 · 类型定义
 *
 * 目标：让酒馆助手（JS-Slash-Runner）生态里的脚本能在本项目里加载运行，
 * 而不是把整个酒馆宿主搬进来。
 *
 * 做法：脚本跑在「无 same-origin 的 sandbox iframe」里，只能通过 RPC 调一组白名单 API。
 * 好处是脚本崩溃/死循环/改全局都不会污染主应用；代价是它看不到本项目的 DOM，
 * 所以「操作酒馆界面」那一类脚本天然不可用 —— 这不是没做，是项目里没有对应的 DOM。
 */

/** 脚本来源：用户导入的 JSON / 手动粘贴 */
export type ScriptOrigin = 'tavern-script' | 'pasted';

/** 一条脚本 */
export interface HostedScript {
  id: string;
  name: string;
  /** 作用说明，导入酒馆脚本时取 info 字段 */
  info: string;
  content: string;
  origin: ScriptOrigin;
  enabled: boolean;
  importedAt: string;
  /** 导入时的原始 JSON，导出时原样写回 */
  raw?: unknown;
  /** 最近一次运行的错误（成功则清空） */
  lastError?: string;
  /** 最近一次运行时间 */
  lastRunAt?: string;
}

/** API 支持等级 */
export type ApiSupport = 'full' | 'partial' | 'stub' | 'missing';

/** 一条 API 的说明 */
export interface ApiSpec {
  /** TavernHelper 上的方法名，或全局对象名（如 toastr） */
  name: string;
  support: ApiSupport;
  /** 一句话说明它在本项目里对应什么 */
  note: string;
  /** 归类，便于面板分组展示 */
  group: '读取' | '写入' | '变量' | '宏' | '事件' | '界面' | '工具';
}

/** 兼容性预检结果 */
export interface CompatReport {
  /** 0~100，按「被调用 API 的权重」加权 */
  score: number;
  /** 完全可用的 API */
  ok: string[];
  /** 部分可用：能调通但语义有差异 */
  partial: string[];
  /** 空实现：调用不报错，但什么都不做 */
  stub: string[];
  /** 不可用：调用会抛错 */
  missing: string[];
  /** 脚本里检测到的、明确无法工作的模式（如操作酒馆 DOM） */
  blockers: string[];
  /** 不致命、但会在某些分支上落空的写法（例如按酒馆 DOM id 定位界面元素） */
  warnings: string[];
  /** 一句人话结论 */
  verdict: string;
}

/** 沙箱运行状态 */
export type SandboxState = 'idle' | 'booting' | 'running' | 'error' | 'disposed';

/** 推给沙箱的「酒馆上下文镜像」—— getContext() 必须同步返回，只能靠宿主推送快照 */
export interface PluginContextSnapshot {
  /** 酒馆 message 形态的对话历史 */
  chat: Array<Record<string, unknown>>;
  /** 角色卡数组（本项目只有当前角色） */
  characters: Array<Record<string, unknown>>;
  characterId: number;
  /** 玩家名 / 角色名，酒馆的 name1 / name2 */
  name1: string;
  name2: string;
  chatMetadata: Record<string, unknown>;
  /** extension_settings 的镜像，脚本常把配置塞这里 */
  extensionSettings: Record<string, unknown>;
  /** 最近一次请求的真实请求头，供 getRequestHeaders() 同步返回 */
  requestHeaders: Record<string, string>;
  /** 生成参数镜像，脚本会读 model / max_tokens 之类 */
  preset: Record<string, unknown>;
}

/** 宿主 → 沙箱的消息 */
export type HostToSandbox =
  | { kind: 'boot'; apiBase: string }
  | { kind: 'run'; id: string; code: string }
  | { kind: 'event'; name: string; payload: unknown }
  /** 上下文镜像（脚本调 getContext / getRequestHeaders 时读它） */
  | { kind: 'context'; payload: PluginContextSnapshot }
  /** 让沙箱用「插件已打过补丁的 fetch」发一次请求 */
  | { kind: 'pluginFetchRun'; streamId: string; url: string; init: Record<string, unknown> }
  /** 流式 RPC：把上游 SSE 片段喂给沙箱里的 net.generate */
  | { kind: 'rpcChunk'; id: number; text: string }
  | { kind: 'rpcEnd'; id: number }
  | { kind: 'rpcFail'; id: number; error: string }
  | { kind: 'dispose' };

/** 沙箱 → 宿主的消息 */
export type SandboxToHost =
  | { kind: 'ready' }
  | { kind: 'rpc'; id: number; method: string; args: unknown[]; scope?: string }
  /** 需要流式返回的 RPC（目前只有 net.generate） */
  | { kind: 'rpcStream'; id: number; method: string; args: unknown[] }
  | { kind: 'rpcResult'; id: number; ok: boolean; result?: unknown; error?: string }
  /** 沙箱启动后主动要一次上下文 */
  | { kind: 'contextRequest' }
  /** 脚本调 saveSettingsDebounced 后把 extension_settings 回传，宿主负责持久化 */
  | { kind: 'extensionSettings'; data: Record<string, unknown> }
  /** 插件 fetch 的三段式回报：响应头 → 分片 → 结束/错误 */
  | { kind: 'pluginFetchHeaders'; streamId: string; status: number; headers: Array<[string, string]> }
  | { kind: 'pluginFetchChunk'; streamId: string; text: string }
  | { kind: 'pluginFetchEnd'; streamId: string }
  | { kind: 'pluginFetchError'; streamId: string; error: string }
  | { kind: 'log'; level: 'log' | 'warn' | 'error'; args: string[] }
  | { kind: 'toast'; level: 'info' | 'success' | 'warning' | 'error'; text: string }
  | { kind: 'error'; message: string; stack?: string }
  | { kind: 'done'; id: string };
