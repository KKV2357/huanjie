/**
 * 全局Console补丁
 *
 * 功能:
 * - 根据调试模式控制console输出
 * - 非调试模式下隐藏log/warn/info等输出
 * - error级别始终显示
 *
 * 被以下文件引用:
 * - src/main.ts (全局初始化)
 */

import { debugLogger } from '@/shared/utils/debug';

type ConsoleMethod = (...args: any[]) => void;

const original = {
  log: console.log.bind(console) as ConsoleMethod,
  warn: console.warn.bind(console) as ConsoleMethod,
  info: console.info.bind(console) as ConsoleMethod,
  debug: (console as any).debug ? (console as any).debug.bind(console) as ConsoleMethod : undefined,
  table: console.table ? console.table.bind(console) as ConsoleMethod : undefined,
  group: console.group ? console.group.bind(console) as ConsoleMethod : undefined,
  groupCollapsed: (console as any).groupCollapsed ? (console as any).groupCollapsed.bind(console) as ConsoleMethod : undefined,
  groupEnd: console.groupEnd ? console.groupEnd.bind(console) as ConsoleMethod : undefined,
  error: console.error.bind(console) as ConsoleMethod,
};

// Helper guards
const canConsoleDebug = () => debugLogger.isConsoleDebugEnabled();
const isDebugMode = () => debugLogger.isDebugMode();

// Patch non-error outputs
console.log = ((...args: any[]) => {
  if (canConsoleDebug()) original.log(...args);
}) as ConsoleMethod;

console.warn = ((...args: any[]) => {
  if (canConsoleDebug()) original.warn(...args);
}) as ConsoleMethod;

console.info = ((...args: any[]) => {
  if (isDebugMode()) original.info(...args);
}) as ConsoleMethod;

if (original.debug) {
  (console as any).debug = ((...args: any[]) => {
    if (canConsoleDebug()) (original.debug as ConsoleMethod)(...args);
  }) as ConsoleMethod;
}

if (original.table) {
  console.table = ((...args: any[]) => {
    if (canConsoleDebug()) (original.table as ConsoleMethod)(...args);
  }) as ConsoleMethod;
}

if (original.group) {
  console.group = ((...args: any[]) => {
    if (canConsoleDebug()) (original.group as ConsoleMethod)(...args);
  }) as ConsoleMethod;
}

if (original.groupCollapsed) {
  (console as any).groupCollapsed = ((...args: any[]) => {
    if (canConsoleDebug()) (original.groupCollapsed as ConsoleMethod)(...args);
  }) as ConsoleMethod;
}

if (original.groupEnd) {
  console.groupEnd = ((...args: any[]) => {
    if (canConsoleDebug()) (original.groupEnd as ConsoleMethod)(...args);
  }) as ConsoleMethod;
}

// Keep console.error always visible to avoid hiding real errors.
// Do NOT patch console.error.

/**
 * [诊断通道] 无视调试开关，一定输出的日志。
 *
 * 本文件在非调试模式下把 `console.log/warn/info` 整个吞掉了 —— 但回合审计、Token 诊断、
 * 流水线结算这些排查信息写的正是 `console.warn`，于是它们**永远进不了日志文件**。
 * 2026-11-23 排查「正文消失 / 人物没生成」时才发现这一点：日志里只有 error 级，
 * 所有 warn 级诊断全部丢失，只能靠用户截图反推。
 *
 * 需要落盘的诊断请走这里。它仍然走带时间戳与脱敏的日志桥，行为与 warn 一致，
 * 只是不经过上面那层开关。
 */
export const diagLog = (...args: unknown[]): void => {
  try {
    original.warn(...args);
  } catch {
    /* 诊断失败绝不能影响主流程 */
  }
};

