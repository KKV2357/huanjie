/**
 * 事务化指令提交
 *
 * 模型给的指令不再直接改真状态，而是在**副本**上逐条校验、应用，最后一次性产出：
 *   - 新状态（未通过校验的指令不会进入）
 *   - 逐条判定（applied / rejected + 原因）
 *   - 变更清单（before / after），供界面展示与回滚
 *   - 指纹（用于并发提交前的过期检测）
 *
 * 调用方要么整体接受新状态，要么整体丢弃 —— 不会留下改了一半的存档。
 */

import {
  type CommandOp,
  clampNumber,
  coerceValue,
  kindOf,
  ruleAllowsKind,
  ruleAllowsOp,
  splitPath,
} from './pathRule';
import type { InvariantFailure, Registry } from './registry';

/** 与现有 AI 指令协议保持同形，避免上层改协议 */
export interface CommandLike {
  readonly action: string;
  readonly key: string;
  readonly value?: unknown;
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

export const DEFAULT_MAX_COMMANDS = 400;
export const MAX_DIFF_ENTRIES = 500;

export type VerdictStatus = 'applied' | 'rejected';

export interface CommandVerdict {
  readonly index: number;
  readonly key: string;
  readonly action: string;
  readonly status: VerdictStatus;
  /** 拒绝原因，或夹取说明 */
  readonly reason?: string;
  /** 命中的领域 id */
  readonly domain?: string;
}

export interface StatePatch {
  readonly path: readonly string[];
  readonly before: unknown;
  readonly after: unknown;
  readonly existed: boolean;
  readonly removed: boolean;
}

export interface CommitResult {
  readonly ok: boolean;
  readonly state: Record<string, unknown>;
  readonly verdicts: readonly CommandVerdict[];
  readonly patches: readonly StatePatch[];
  readonly applied: number;
  readonly rejected: number;
  readonly fingerprint: string;
  readonly truncated: boolean;
  /** 提交后不变量失败项；非空时整批回滚，state 为原始状态 */
  readonly blockedBy?: readonly InvariantFailure[];
}

export interface CommitOptions {
  readonly maxCommands?: number;
  /** 调用方自己负责持久化；这里只算结果，不动传入的对象 */
  readonly dryRun?: boolean;
  /** 跳过领域不变量校验（调用方要自己比对前后差异时使用） */
  readonly skipInvariants?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 取路径上的值；父级不是对象时返回 undefined */
function getAt(root: unknown, segments: readonly string[]): unknown {
  let cur: unknown = root;
  for (const seg of segments) {
    if (!isPlainObject(cur) && !Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
    if (cur === undefined) return undefined;
  }
  return cur;
}

/**
 * 走到父对象。
 *
 * `create=false` 时，中间层缺失一律失败 —— 这正是「存档里长出一堆空壳」的来源。
 * `create=true` 时允许补齐中间层（例如 AI 直接写 `社交.关系.新角色.灵根`，
 * 需要先把这个 NPC 的对象建出来）；但父级被写成非对象时仍然拒绝。
 */
function getParent(
  root: unknown,
  segments: readonly string[],
  create: boolean
): { parent: Record<string, unknown> | unknown[] } | { error: string } {
  let cur: unknown = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (!isPlainObject(cur) && !Array.isArray(cur)) {
      return { error: `路径「${segments.slice(0, i + 1).join('.')}」不是对象` };
    }
    const container = cur as Record<string, unknown>;
    let next = container[segments[i]];
    if (next === undefined) {
      if (!create) {
        return { error: `中间路径「${segments.slice(0, i + 1).join('.')}」不存在` };
      }
      next = {};
      container[segments[i]] = next;
    }
    cur = next;
  }
  if (!isPlainObject(cur) && !Array.isArray(cur)) {
    return { error: `父路径「${segments.slice(0, -1).join('.')}」不是对象` };
  }
  return { parent: cur as Record<string, unknown> | unknown[] };
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

/** 稳定指纹，用于提交前检测状态是否已被改动 */
export function fingerprintState(state: unknown): string {
  const source = canonicalStringify(state);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}

function buildPatches(before: unknown, after: unknown): StatePatch[] {
  const out: StatePatch[] = [];

  const walk = (a: unknown, b: unknown, path: string[]): void => {
    if (out.length >= MAX_DIFF_ENTRIES) return;
    if (a === b) return;

    if (isPlainObject(a) && isPlainObject(b)) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const key of keys) {
        walk(a[key], b[key], path.concat(key));
        if (out.length >= MAX_DIFF_ENTRIES) return;
      }
      return;
    }

    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      for (let i = 0; i < a.length; i += 1) {
        walk(a[i], b[i], path.concat(String(i)));
        if (out.length >= MAX_DIFF_ENTRIES) return;
      }
      if (a === b) return;
    }

    out.push({
      path,
      before: a,
      after: b,
      existed: a !== undefined,
      removed: b === undefined,
    });
  };

  walk(before, after, []);
  return out;
}

/**
 * 在副本上执行一批指令。
 *
 * 单条失败只丢这一条，不影响同批其他指令 —— 与现有游戏行为一致；
 * 但失败原因会留在 verdicts 里，便于排查「AI 到底想改什么被拦了」。
 */
export function commitCommands(
  base: Record<string, unknown>,
  commands: readonly CommandLike[],
  registry: Registry,
  options: CommitOptions = {}
): CommitResult {
  const maxCommands = options.maxCommands ?? DEFAULT_MAX_COMMANDS;
  const truncated = commands.length > maxCommands;
  const list = truncated ? commands.slice(0, maxCommands) : commands;

  const working = clone(base);
  const verdicts: CommandVerdict[] = [];
  let applied = 0;
  let rejected = 0;

  list.forEach((command, index) => {
    const action = String(command.action ?? '').trim() as CommandOp;
    const rawKey = String(command.key ?? '').trim();
    const segments = splitPath(rawKey);

    const reject = (reason: string, domain?: string): void => {
      rejected += 1;
      verdicts.push({
        index,
        key: rawKey,
        action,
        status: 'rejected',
        reason,
        ...(domain ? { domain } : {}),
      });
    };

    if (!action || !rawKey) {
      reject('指令缺少 action 或 key');
      return;
    }

    if (segments.length === 0) {
      reject('指令路径为空');
      return;
    }

    const bad = segments.find((s) => FORBIDDEN_SEGMENTS.has(s));
    if (bad) {
      reject(`非法路径段：${bad}`);
      return;
    }

    if (action !== 'set' && action !== 'add' && action !== 'push' && action !== 'pull' && action !== 'delete') {
      reject(`不支持的 action：${action}`);
      return;
    }

    const resolved = registry.resolve(segments);
    if (!resolved) {
      reject(`路径「${segments[0]}」不属于任何已注册领域`);
      return;
    }

    const { domain, rule } = resolved;
    if (rule.deny) {
      reject(rule.reason ?? `路径「${rawKey}」禁止写入`, domain.id);
      return;
    }
    if (!ruleAllowsOp(rule, action)) {
      reject(`路径「${rawKey}」不支持 ${action} 操作`, domain.id);
      return;
    }

    // 只有 set 且规则允许新建时才补齐中间层；add/push/pull/delete 的目标必须已存在
    const allowCreate = action === 'set' && rule.create === true;
    const parentResult = getParent(working, segments, allowCreate);
    if ('error' in parentResult) {
      reject(parentResult.error, domain.id);
      return;
    }

    const parent = parentResult.parent;
    const leaf = segments[segments.length - 1];
    const existing = (parent as Record<string, unknown>)[leaf];
    const exists = existing !== undefined;

    const fail = (reason: string): void => reject(reason, domain.id);

    if (action === 'set') {
      let value = coerceValue(rule, command.value);

      if (!ruleAllowsKind(rule, command.value)) {
        fail(`路径「${rawKey}」不接受 ${kindOf(command.value)} 类型的值`);
        return;
      }

      if (rule.clamp && (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))))) {
        const clamped = clampNumber(value, rule.clamp);
        if (clamped !== null) value = clamped;
      }

      if (exists) {
        const beforeKind = kindOf(existing);
        const afterKind = kindOf(value);
        const structural = beforeKind === 'object' || beforeKind === 'array';
        const sameFamily =
          (beforeKind === 'object' && afterKind === 'object') ||
          (beforeKind === 'array' && afterKind === 'array');
        if (structural && !sameFamily) {
          fail(
            `路径「${rawKey}」当前是 ${beforeKind}，不能用 ${afterKind} 整体替换（${rule.reason ?? '防止结构被覆盖'}）`
          );
          return;
        }
      } else if (!rule.create) {
        fail(`路径「${rawKey}」不存在，且该路径不允许新建`);
        return;
      }

      (parent as Record<string, unknown>)[leaf] = value;
      applied += 1;
      verdicts.push({ index, key: rawKey, action, status: 'applied', domain: domain.id });
      return;
    }

    if (action === 'add') {
      const delta = clampNumber(command.value, [-1e9, 1e9]);
      if (delta === null) {
        fail(`add 需要数值，收到 ${kindOf(command.value)}`);
        return;
      }
      const current = typeof existing === 'number' ? existing : Number(existing);
      if (!Number.isFinite(current)) {
        fail(`路径「${rawKey}」当前不是数值，无法累加`);
        return;
      }
      let next = current + delta;
      if (rule.clamp) next = clampNumber(next, rule.clamp) ?? next;
      (parent as Record<string, unknown>)[leaf] = next;
      applied += 1;
      verdicts.push({ index, key: rawKey, action, status: 'applied', domain: domain.id });
      return;
    }

    if (action === 'push' || action === 'pull') {
      if (!Array.isArray(existing)) {
        fail(`路径「${rawKey}」不是数组，无法 ${action}`);
        return;
      }
      const arr = existing as unknown[];
      if (action === 'push') {
        arr.push(command.value);
      } else {
        const target = command.value;
        const at =
          typeof target === 'number'
            ? target
            : arr.findIndex((item) => canonicalStringify(item) === canonicalStringify(target));
        if (at < 0 || at >= arr.length) {
          fail(`pull 找不到目标元素`);
          return;
        }
        arr.splice(at, 1);
      }
      applied += 1;
      verdicts.push({ index, key: rawKey, action, status: 'applied', domain: domain.id });
      return;
    }

    // delete
    if (!exists) {
      fail(`路径「${rawKey}」不存在，无需删除`);
      return;
    }
    if (rule.kind && !ruleAllowsKind(rule, existing)) {
      // 只做提示，不阻止删除
    }
    delete (parent as Record<string, unknown>)[leaf];
    applied += 1;
    verdicts.push({ index, key: rawKey, action, status: 'applied', domain: domain.id });
  });

  const patches = buildPatches(base, working);

  // 整批提交后过一次领域不变量。失败说明这一批合起来产出了非法存档，
  // 与其留下一半正确一半错误的中间态，不如整批回滚、把问题报出来。
  const blockedBy = options.skipInvariants ? [] : registry.checkInvariants(working);
  const blocked = blockedBy.length > 0;

  return {
    ok: rejected === 0 && !blocked,
    state: blocked ? base : working,
    verdicts,
    patches: blocked ? [] : patches,
    applied: blocked ? 0 : applied,
    rejected,
    fingerprint: blocked ? fingerprintState(base) : fingerprintState(working),
    truncated,
    ...(blocked ? { blockedBy } : {}),
  };
}

/** 只做校验，不改状态。用于发送前预检或界面「预览改动」。 */
export function previewCommands(
  base: Record<string, unknown>,
  commands: readonly CommandLike[],
  registry: Registry,
  options: CommitOptions = {}
): CommitResult {
  return commitCommands(base, commands, registry, { ...options, dryRun: true });
}

/** 便捷：从状态里读一个点状路径 */
export function readPath(state: unknown, path: string): unknown {
  return getAt(state, splitPath(path));
}
