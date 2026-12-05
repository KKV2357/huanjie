/**
 * 指令流水线
 *
 * 把「模型给的指令」到「真正写进存档」之间隔一道闸门：
 *
 *   模型指令 ──▶ 领域预检（本文件）──▶ 执行器（原有 executeCommand）──▶ 存档
 *
 * 预检做三件事：
 *   1. 逐条校验：路径归属、操作是否允许、值类型、数值夹取
 *   2. 在副本上模拟整批，得到「如果真执行会变成什么样」
 *   3. 比对模拟前后的领域不变量，只拦**新引入**的问题（老问题不重复报，避免坏档永久卡死）
 *
 * 为什么只拦「新引入」：一个已经有问题的老存档，不应该因为某个无关回合而被全盘拒绝。
 */

import { huanjieRegistry } from '@/engine/kernel';
import type { InvariantFailure } from '@/engine/kernel/registry';
import {
  commitCommands,
  fingerprintState,
  type CommandLike,
  type CommitResult,
} from '@/engine/kernel/transaction';

export interface RejectedCommand {
  readonly command: CommandLike;
  readonly reason: string;
  readonly domain?: string;
}

export interface GateReport {
  /** 通过预检、可以交给执行器落地的指令（保持原顺序） */
  readonly allowed: readonly CommandLike[];
  readonly rejected: readonly RejectedCommand[];
  /** 这批指令会新引入的不变量问题；非空时 allowed 为空 */
  readonly introducedViolations: readonly InvariantFailure[];
  /** 一句话摘要，直接写进变更日志 */
  readonly summary: string;
}

function asState(state: unknown): Record<string, unknown> {
  return (state ?? {}) as Record<string, unknown>;
}

/**
 * 预检一批指令。
 *
 * 不会修改传入的 state —— 模拟跑在深拷贝上。
 */
export function gateCommands(
  state: unknown,
  commands: readonly CommandLike[]
): GateReport {
  if (commands.length === 0) {
    return { allowed: [], rejected: [], introducedViolations: [], summary: '' };
  }

  const base = asState(state);
  const before = huanjieRegistry.checkInvariants(base);
  const beforeIds = new Set(before.map((v) => v.id));

  const simulated = commitCommands(base, commands, huanjieRegistry, { skipInvariants: true });
  const introduced = huanjieRegistry
    .checkInvariants(simulated.state)
    .filter((v) => !beforeIds.has(v.id));

  const appliedSet = new Set(
    simulated.verdicts.filter((v) => v.status === 'applied').map((v) => v.index)
  );

  const rejected: RejectedCommand[] = simulated.verdicts
    .filter((v) => v.status === 'rejected')
    .map((v) => {
      const command = commands[v.index] ?? { action: v.action, key: v.key };
      return {
        command,
        reason: v.reason ?? '未通过指令校验',
        ...(v.domain ? { domain: v.domain } : {}),
      };
    });

  if (simulated.truncated) {
    const dropped = commands.slice(simulated.verdicts.length);
    for (const command of dropped) {
      rejected.push({ command, reason: '本回合指令条数超限，超出部分未结算' });
    }
  }

  // 引入新的不变量问题 => 整批不落地，避免留下「一半对一半错」的存档
  if (introduced.length > 0) {
    return {
      allowed: [],
      rejected,
      introducedViolations: introduced,
      summary: `本回合指令会导致存档结构异常，已整体拦下：${introduced
        .map((v) => v.problem)
        .join('；')}`,
    };
  }

  const allowed = commands.filter((_, i) => appliedSet.has(i));

  const parts: string[] = [];
  if (rejected.length > 0) {
    const head = rejected
      .slice(0, 3)
      .map((r) => `${r.command.action} ${r.command.key}：${r.reason}`)
      .join('；');
    parts.push(`拦截 ${rejected.length} 条（${head}${rejected.length > 3 ? '…' : ''}）`);
  }
  if (simulated.patches.length > 0) {
    parts.push(`预计变更 ${simulated.patches.length} 处`);
  }

  return {
    allowed,
    rejected,
    introducedViolations: [],
    summary: parts.join('，'),
  };
}

/**
 * 整批原子提交：只返回新状态，由调用方决定是否写入。
 *
 * 目前主流程仍走原有执行器（保留其语义修复能力），这个入口留给
 * 「界面上的预览 / 后台结算 / 新功能」使用，也是后续把执行器整体替换掉的落点。
 */
export function commitState(
  state: unknown,
  commands: readonly CommandLike[]
): CommitResult {
  return commitCommands(asState(state), commands, huanjieRegistry);
}

export { fingerprintState as stateFingerprint };
export type { CommandLike, CommitResult };
