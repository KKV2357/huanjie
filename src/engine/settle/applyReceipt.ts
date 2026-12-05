/**
 * 「本回合哪些指令没生效」的一行总账。
 *
 * 为什么要单独算：被拒的指令原来只有一行 `console.error`，界面上散成几条红色卡片，
 * 玩家读完也说不清「到底是我写错了、还是存档坏了、还是这一整批都被撤销了」。
 * 这里把三件事分开数：格式被拒、执行抛错、整批回滚。
 *
 * 不 import `@/schema/game`：那个类型文件会牵出 apiProviders 与一堆 png 资源，
 * 纯逻辑模块被拖进半张资源图，冒烟测试也编不过。这里用结构化的最小形状。
 */

/** 只认这三件事，别的一律不看 */
interface ReceiptChangeLike {
  action?: string;
  key?: string;
  newValue?: unknown;
}

interface ReceiptLogLike {
  changes?: ReceiptChangeLike[];
}

export interface ApplyReceipt {
  /** 未应用的总条数 */
  unapplied: number;
  /** 格式/路径/权限校验没过的 */
  rejected: number;
  /** 过了校验、执行时抛错的 */
  failed: number;
  /** 整批是否已回滚 */
  rolledBack: boolean;
  /** 一句话结论，直接上屏 */
  headline: string;
  /** 可展开的细项 */
  lines: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const reasonLinesOf = (raw: unknown, limit = 3): string[] => {
  const data = isRecord(raw) ? raw : {};
  const list: string[] = [];
  if (Array.isArray(data.errors)) list.push(...data.errors.map((e) => String(e)));
  if (Array.isArray(data.validationErrors)) list.push(...data.validationErrors.map((e) => String(e)));
  if (typeof data.error === 'string' && data.error) list.push(data.error);
  return list.filter(Boolean).slice(0, limit);
};

/** 没有未应用项时返回 null（界面据此不显示这一块） */
export function applyReceiptOf(log: ReceiptLogLike | undefined | null): ApplyReceipt | null {
  if (!log || !Array.isArray(log.changes)) return null;

  let rejected = 0;
  let failed = 0;
  let rolledBack = false;
  const lines: string[] = [];

  for (const change of log.changes) {
    if (!change || typeof change !== 'object') continue;
    if (change.action === 'validation_error') {
      rejected += 1;
      const detail = reasonLinesOf(change.newValue, 2);
      if (detail.length) lines.push(`被拒：${detail.join('；')}`);
    } else if (change.action === 'execution_error') {
      failed += 1;
      const detail = reasonLinesOf(change.newValue, 2);
      if (detail.length) lines.push(`执行失败：${detail.join('；')}`);
    } else if (change.action === 'rollback') {
      rolledBack = true;
    }
  }

  const unapplied = rejected + failed;
  if (unapplied === 0 && !rolledBack) return null;

  const parts: string[] = [];
  if (rejected) parts.push(`${rejected} 条格式未通过`);
  if (failed) parts.push(`${failed} 条执行报错`);

  const headline = rolledBack
    ? `本回合 ${unapplied} 条指令未生效，整批已回滚（存档保持回合开始前的样子）`
    : `本回合 ${unapplied} 条指令未应用（已拦截，存档未被这几条改动）`;

  return {
    unapplied,
    rejected,
    failed,
    rolledBack,
    headline,
    lines: [...(parts.length ? [parts.join('，')] : []), ...lines].slice(0, 8),
  };
}
