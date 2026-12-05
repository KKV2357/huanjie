/**
 * 脚本运行时 · 单例
 *
 * 全局只有一个沙箱实例。主循环通过 emitScriptEvent 往沙箱广播事件；
 * 脚本库面板通过 start / reload / stop 控制它的生死。
 *
 * 设计约束：本模块不能 import store（会被 stores 反向引用），
 * 所以沙箱回调里的提示一律走 hostApi 的 hostToast。
 */

import type { HostedScript, PluginContextSnapshot, SandboxState } from '@/platform/native/types';
import { ScriptSandbox } from '@/platform/native/scriptSandbox';
import { loadScripts, updateScript } from '@/platform/native/scriptStore';
import { registerPluginFetch } from '@/platform/native/pluginIntercept';
import { hasGenerationBridge, runBridgedGeneration } from '@/platform/native/networkBridge';

/** 项目真实会广播的事件名（与垫片里的 tavern_events 对齐） */
export type ScriptEventName =
  | 'MESSAGE_SENT'
  | 'MESSAGE_RECEIVED'
  | 'GENERATION_STARTED'
  | 'GENERATION_ENDED'
  | 'CHAT_CHANGED';

export interface RuntimeLogEntry {
  at: string;
  level: 'log' | 'warn' | 'error' | 'toast' | 'system';
  script: string;
  text: string;
}

type Listener = (state: SandboxState) => void;

let sandbox: ScriptSandbox | null = null;
let state: SandboxState = 'idle';
let logs: RuntimeLogEntry[] = [];
const stateListeners = new Set<Listener>();
const logListeners = new Set<(entry: RuntimeLogEntry) => void>();

/**
 * [B-10] 本轮运行里报过错的脚本 id。
 * shim 的执行顺序是「先 post error、再 post done」，而 onScriptDone 会把 lastError 清空，
 * 于是脚本明明炸了，面板里却显示成功。靠这个集合把「报过错的」和「干净跑完的」分开。
 */
const errorScriptIds = new Set<string>();

const LOG_MAX = 200;

/**
 * 上下文镜像的提供者。
 *
 * 由 `pluginHostSetup.ts`（可以放心 import store 的启动模块）注册进来，
 * 运行时本身不碰 store —— 否则 scriptHost → stores → aiService → scriptHost 会绕成环。
 */
let contextProvider: (() => PluginContextSnapshot | null) | null = null;

export function setPluginContextProvider(fn: (() => PluginContextSnapshot | null) | null): void {
  contextProvider = fn;
}

// ── extension_settings 持久化 ──
// 插件把配置写在 context.extensionSettings 里，调 saveSettingsDebounced 落盘回来。
// 存 localStorage 而不是存档里：它是「插件配置」，跟角色/存档无关。
const EXT_SETTINGS_KEY = 'huanjie_plugin_extension_settings_v1';

export function readExtensionSettings(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(EXT_SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeExtensionSettings(data: Record<string, unknown>): void {
  try {
    localStorage.setItem(EXT_SETTINGS_KEY, JSON.stringify(data || {}));
  } catch {
    /* 隐私模式写不进去，本次会话内仍可用 */
  }
}

/** 主动刷新一次上下文镜像（对话推进、切换角色、请求头变化后调用） */
export function syncPluginContext(): void {
  if (!sandbox || state !== 'running' || !contextProvider) return;
  try {
    const snapshot = contextProvider();
    if (snapshot) sandbox.syncContext(snapshot);
  } catch (err) {
    pushLog('warn', '', `上下文镜像同步失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function pushLog(level: RuntimeLogEntry['level'], script: string, text: string) {
  const entry: RuntimeLogEntry = { at: new Date().toISOString(), level, script, text };
  logs = [...logs.slice(-(LOG_MAX - 1)), entry];
  logListeners.forEach((fn) => {
    try {
      fn(entry);
    } catch {
      /* 监听器自己炸了不该影响宿主 */
    }
  });
}

export function getRuntimeState(): SandboxState {
  return state;
}

export function getRuntimeLogs(): RuntimeLogEntry[] {
  return logs;
}

export function clearRuntimeLogs(): void {
  logs = [];
}

export function onRuntimeState(fn: Listener): () => void {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

export function onRuntimeLog(fn: (entry: RuntimeLogEntry) => void): () => void {
  logListeners.add(fn);
  return () => logListeners.delete(fn);
}

/** 启动：载入所有已启用脚本 */
export async function startScriptRuntime(): Promise<void> {
  if (state === 'booting' || state === 'running') return;

  const scripts = loadScripts().filter((s) => s.enabled);
  if (!scripts.length) {
    pushLog('system', '', '没有启用的脚本，运行时保持空闲。');
    return;
  }

  const instance = new ScriptSandbox({
    onStateChange: (next) => {
      state = next;
      stateListeners.forEach((fn) => {
        try {
          fn(next);
        } catch {
          /* ignore */
        }
      });
    },
    onLog: (level, args, scriptName) => {
      pushLog(level, scriptName, args.join(' '));
    },
    onToast: (level, text, scriptName) => {
      pushLog('toast', scriptName, `[${level}] ${text}`);
    },
    onError: (message, stack, scriptName) => {
      pushLog('error', scriptName, stack ? `${message}\n${stack}` : message);
      // 把错误回写到脚本条目上，面板里能直接看到哪条坏了
      const target = loadScripts().find((s) => s.name === scriptName);
      if (target) {
        // [B-10] 记下「这一轮报过错」：shim 是先发 error 再发 done，
        // 如果 onScriptDone 无条件把 lastError 清成空串，面板里就永远是「正常」。
        errorScriptIds.add(target.id);
        updateScript(target.id, { lastError: message, lastRunAt: new Date().toISOString() });
      }
    },
    onScriptDone: (id) => {
      if (errorScriptIds.has(id)) {
        // 保留 lastError，只更新运行时间
        errorScriptIds.delete(id);
        updateScript(id, { lastRunAt: new Date().toISOString() });
        return;
      }
      updateScript(id, { lastError: '', lastRunAt: new Date().toISOString() });
    },
    onContextRequest: () => {
      if (!contextProvider) return null;
      try {
        return contextProvider();
      } catch (err) {
        pushLog('warn', '', `上下文镜像构建失败：${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    },
    onExtensionSettings: (data) => {
      writeExtensionSettings(data);
    },
    onStreamRpc: (method, args, sink) => {
      if (method !== 'net.generate') {
        sink.fail(`不支持的流式 RPC：${method}`);
        return;
      }
      if (!hasGenerationBridge()) {
        sink.fail('宿主没有登记真实请求通道，无法完成生成');
        return;
      }
      const stBody = String(args[0] ?? '');
      void (async () => {
        try {
          for await (const chunk of runBridgedGeneration(stBody)) {
            sink.push(chunk);
          }
          sink.end();
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          pushLog('error', '', `插件通道请求失败：${message}`);
          sink.fail(message);
        }
      })();
    },
  });

  sandbox = instance;
  try {
    await instance.mount();
    // 挂上「插件接管生成」的入口：aiService 会问这里有没有人接
    registerPluginFetch((url, init) => instance.runPluginFetch(url, init as Record<string, unknown>));
    await instance.runScripts(scripts as HostedScript[]);
    syncPluginContext();
    pushLog('system', '', `已启动 ${scripts.length} 个脚本。`);
  } catch (err) {
    registerPluginFetch(null);
    pushLog('error', '', `运行时启动失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

/** 重载：销毁再启动（脚本改动后调用） */
export async function reloadScriptRuntime(): Promise<void> {
  stopScriptRuntime();
  await startScriptRuntime();
}

export function stopScriptRuntime(): void {
  if (sandbox) {
    sandbox.dispose();
    sandbox = null;
  }
  // 撤销拦截入口：否则 aiService 会一直以为有插件接管，请求都往空沙箱里发
  registerPluginFetch(null);
  state = 'idle';
  stateListeners.forEach((fn) => {
    try {
      fn('idle');
    } catch {
      /* ignore */
    }
  });
}

/**
 * 往沙箱广播事件。
 * 运行时没启动时直接返回 —— 调用方（主循环）不需要判断状态，避免每回合多一次判空。
 */
export function emitScriptEvent(name: ScriptEventName, payload: unknown): void {
  if (!sandbox || state !== 'running') return;
  try {
    sandbox.emitEvent(name, payload);
    // 对话推进后脚本的 getContext().chat 应该跟上，否则读到的是上一回合
    if (name === 'MESSAGE_RECEIVED' || name === 'CHAT_CHANGED') syncPluginContext();
  } catch (err) {
    pushLog('error', '', `广播事件 ${name} 失败：${err instanceof Error ? err.message : String(err)}`);
  }
}
