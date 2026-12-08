/**
 * 数据助手 —— 操作层（纯逻辑，零依赖，能在 node 里直接测）
 *
 * 助手是「用自然语言改存档」：玩家说一句话，模型给出若干条改动，代码逐条校验后再落地。
 * 这一层只做三件事：认操作、验路径、改副本。不碰 store、不碰网络 ——
 * 和 variableReview 同一套路数，好处是能脱开浏览器跑测试，坏处是多一层搬运工。
 *
 * 安全边界（比变量审查放得宽，但仍然有墙）：
 *   · 只允许改存档里「玩家自己的数据」—— 角色、社交、世界信息、系统配置
 *   · 元数据 / 系统设置 / 叙事历史 / 联机 一律只读：这些是存档骨架，写坏了整档打不开
 *   · 路径里不许出现 __proto__ / constructor / prototype，防原型污染
 *   · 单次最多 40 条、单值最多 2 万字符，挡住「模型想一次重写整份存档」的冲动
 */

export type AssistantOpKind = 'set' | 'del' | 'push';

export interface AssistantOp {
  op: AssistantOpKind;
  /** 存档路径，用点号分段，例如 角色.属性.气血.当前值 */
  path: string;
  value?: unknown;
  /** 模型附的一句人话，界面上直接显示，省得玩家对着路径猜 */
  note?: string;
}

export interface AssistantChange {
  op: AssistantOpKind;
  path: string;
  /** 改动前（路径不存在时为 undefined） */
  before: unknown;
  /** 改动后（del 为 undefined） */
  after: unknown;
  note?: string;
}

export interface AssistantValidation {
  ok: boolean;
  errors: string[];
  /** 规整后的操作（去掉了多余字段） */
  ops: AssistantOp[];
}

/** 允许改的存档根。标签是给界面用的，模型也拿得到，好让它输出规范的路径 */
export const ASSISTANT_ROOTS: Array<{ prefix: string; label: string }> = [
  { prefix: '角色.身份', label: '角色身份（姓名、出身、天赋等）' },
  { prefix: '角色.属性', label: '属性（气血、灵力、六司等数值）' },
  { prefix: '角色.位置', label: '位置' },
  { prefix: '角色.背包', label: '背包（物品、货币）' },
  { prefix: '角色.装备', label: '装备槽' },
  { prefix: '角色.功法', label: '功法（修炼进度、层数）' },
  { prefix: '角色.修炼', label: '修炼（境界、经验）' },
  { prefix: '角色.技能', label: '技能（掌握、冷却）' },
  { prefix: '角色.效果', label: '状态效果（buff / debuff）' },
  { prefix: '角色.身体', label: '身体（部位、开发度）' },
  { prefix: '社交.关系', label: '人物关系（NPC 档案）' },
  { prefix: '社交.记忆', label: '记忆（短期 / 中期 / 长期）' },
  { prefix: '社交.事件', label: '世界事件' },
  { prefix: '社交.宗门', label: '宗门' },
  { prefix: '世界.信息', label: '世界信息' },
  { prefix: '世界.状态', label: '世界状态' },
  { prefix: '系统.配置', label: '系统配置' },
  { prefix: '系统.缓存', label: '系统缓存' },
];

/** 只读区：模型写到这里一律驳回，不做「部分放行」 */
export const ASSISTANT_READONLY_PREFIXES = [
  '元数据',
  '系统.设置',
  '系统.历史',
  '系统.联机',
  '系统.扩展',
];

const BAD_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_OPS = 40;
const MAX_VALUE_CHARS = 20000;
const MAX_DEPTH = 10;
const MAX_PATH_CHARS = 160;

function segmentsOf(path: string): string[] | null {
  const text = String(path ?? '').trim();
  if (!text || text.length > MAX_PATH_CHARS) return null;
  const segments = text.split('.');
  if (segments.length < 1 || segments.length > MAX_DEPTH) return null;
  for (const seg of segments) {
    if (!seg || BAD_SEGMENTS.has(seg)) return null;
  }
  return segments;
}

/** 命中的白名单根（没命中返回 null） */
export function rootOf(path: string): { prefix: string; label: string } | null {
  const text = String(path ?? '').trim();
  // 长的先比：角色.身份 要压在 角色 之类更短的前缀之前
  const sorted = [...ASSISTANT_ROOTS].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const root of sorted) {
    if (text === root.prefix || text.startsWith(`${root.prefix}.`)) return root;
  }
  return null;
}

function isReadonlyPath(path: string): boolean {
  const text = String(path ?? '').trim();
  return ASSISTANT_READONLY_PREFIXES.some((p) => text === p || text.startsWith(`${p}.`));
}

function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value ?? null)?.length ?? 0;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function isPlainJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (value === null) return true;
  const type = typeof value;
  if (type === 'string') return (value as string).length <= MAX_VALUE_CHARS;
  if (type === 'number') return Number.isFinite(value as number);
  if (type === 'boolean') return true;
  if (Array.isArray(value)) return value.every((item) => isPlainJsonValue(item, depth + 1));
  if (type === 'object') {
    return Object.values(value as Record<string, unknown>).every((item) => isPlainJsonValue(item, depth + 1));
  }
  // function / symbol / undefined / bigint 都不能进存档
  return false;
}

/**
 * 校验一批操作。
 * 单条不过就整批不过 —— 和变量审查同一个原则：半套修复比不修更难查。
 */
export function validateAssistantOps(raw: unknown, save: unknown): AssistantValidation {
  const errors: string[] = [];
  const ops: AssistantOp[] = [];

  if (!Array.isArray(raw)) return { ok: false, errors: ['操作清单必须是数组'], ops: [] };
  if (raw.length > MAX_OPS) errors.push(`一次最多 ${MAX_OPS} 条改动，这次给了 ${raw.length} 条`);

  const root = (save ?? {}) as Record<string, any>;
  const seen = new Set<string>();

  raw.slice(0, MAX_OPS).forEach((item, index) => {
    const seq = index + 1;
    const op = (item ?? {}) as Record<string, unknown>;
    const kind = String(op.op ?? '') as AssistantOpKind;
    if (kind !== 'set' && kind !== 'del' && kind !== 'push') {
      errors.push(`第 ${seq} 条：不认识的操作「${String(op.op ?? '')}」（只能是 set / del / push）`);
      return;
    }

    const path = String(op.path ?? '').trim();
    const segments = segmentsOf(path);
    if (!segments) {
      errors.push(`第 ${seq} 条：路径不合法「${path}」`);
      return;
    }
    if (isReadonlyPath(path)) {
      errors.push(`第 ${seq} 条：「${path}」是存档骨架，只读不许改`);
      return;
    }
    const hitRoot = rootOf(path);
    if (!hitRoot) {
      errors.push(`第 ${seq} 条：「${path}」不在可改范围内`);
      return;
    }
    if (segments.length <= hitRoot.prefix.split('.').length && kind === 'del') {
      errors.push(`第 ${seq} 条：不能整块删除「${hitRoot.prefix}」`);
      return;
    }

    // 同一路径在一条消息里改两次，模型自己都没想清楚，直接驳回
    const dedupeKey = `${kind}:${path}`;
    if (seen.has(dedupeKey)) {
      errors.push(`第 ${seq} 条：同一条消息里重复改了「${path}」`);
      return;
    }
    seen.add(dedupeKey);

    if (kind === 'del') {
      if (!pathExists(root, segments)) {
        errors.push(`第 ${seq} 条：要删的「${path}」本来就不存在`);
        return;
      }
      ops.push({ op: 'del', path, note: op.note ? String(op.note).slice(0, 60) : undefined });
      return;
    }

    if (kind === 'push') {
      const current = readBySegments(root, segments);
      if (!Array.isArray(current)) {
        errors.push(`第 ${seq} 条：「${path}」不是数组，不能追加`);
        return;
      }
      if (!isPlainJsonValue(op.value)) {
        errors.push(`第 ${seq} 条：追加的内容不是合法 JSON`);
        return;
      }
      ops.push({ op: 'push', path, value: op.value, note: op.note ? String(op.note).slice(0, 60) : undefined });
      return;
    }

    if (!('value' in op)) {
      errors.push(`第 ${seq} 条：set 必须带 value`);
      return;
    }
    if (!isPlainJsonValue(op.value) || jsonSize(op.value) > MAX_VALUE_CHARS) {
      errors.push(`第 ${seq} 条：要写的值不合法或过大`);
      return;
    }
    ops.push({ op: 'set', path, value: op.value, note: op.note ? String(op.note).slice(0, 60) : undefined });
  });

  return { ok: errors.length === 0, errors, ops };
}

function readBySegments(target: unknown, segments: string[]): unknown {
  let cur: any = target;
  for (const seg of segments) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[seg];
  }
  return cur;
}

function pathExists(target: unknown, segments: string[]): boolean {
  let cur: any = target;
  for (const seg of segments) {
    if (cur == null || typeof cur !== 'object') return false;
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return false;
    } else if (!(seg in cur)) {
      return false;
    }
    cur = cur[seg];
  }
  return true;
}

/** 下一段是数字就建数组，省得模型写 词条.0.名称 时得到 {"0": {...}} */
function containerFor(nextSegment: string): any {
  return /^\d+$/.test(nextSegment) ? [] : {};
}

function writeBySegments(target: Record<string, any>, segments: string[], value: unknown): void {
  let cur: any = target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    const next = segments[i + 1];
    if (cur[seg] == null || typeof cur[seg] !== 'object') cur[seg] = containerFor(next);
    cur = cur[seg];
  }
  cur[segments[segments.length - 1]] = value;
}

function deleteBySegments(target: Record<string, any>, segments: string[]): void {
  let cur: any = target;
  for (let i = 0; i < segments.length - 1; i += 1) cur = cur?.[segments[i]];
  if (cur == null || typeof cur !== 'object') return;
  const last = segments[segments.length - 1];
  if (Array.isArray(cur)) {
    const idx = Number(last);
    if (Number.isInteger(idx) && idx >= 0 && idx < cur.length) cur.splice(idx, 1);
    return;
  }
  delete cur[last];
}

/**
 * 把（已校验的）操作应用到存档副本上。
 * 原存档不动 —— 调用方拿到新对象再决定要不要回灌 store。
 */
export function applyAssistantOps(
  save: unknown,
  ops: AssistantOp[],
): { state: Record<string, any>; changes: AssistantChange[] } {
  const next = JSON.parse(JSON.stringify(save ?? {})) as Record<string, any>;
  const changes: AssistantChange[] = [];

  for (const op of ops) {
    const segments = segmentsOf(op.path);
    if (!segments) continue;
    const before = readBySegments(next, segments);
    if (op.op === 'set') {
      writeBySegments(next, segments, op.value);
      changes.push({ op: 'set', path: op.path, before, after: op.value, note: op.note });
    } else if (op.op === 'del') {
      deleteBySegments(next, segments);
      changes.push({ op: 'del', path: op.path, before, after: undefined, note: op.note });
    } else {
      const arr = readBySegments(next, segments);
      if (!Array.isArray(arr)) continue;
      arr.push(op.value);
      changes.push({ op: 'push', path: op.path, before: arr.length - 1, after: arr.length, note: op.note });
    }
  }

  return { state: next, changes };
}

/** 把值压成一行短文本，界面与日志都用它 */
export function previewValue(value: unknown, limit = 60): string {
  if (value === undefined) return '（空）';
  if (value === null) return 'null';
  let text: string;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  text = text.replace(/\s+/g, ' ');
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/** 操作说成人话，界面上当副标题用 */
export function describeAssistantOp(change: AssistantChange): string {
  const label = rootOf(change.path)?.label || '数据';
  const tail = change.path.split('.').slice(-3).join('.');
  if (change.op === 'del') return `删除 ${label}｜${tail}`;
  if (change.op === 'push') return `追加 ${label}｜${tail}`;
  return `修改 ${label}｜${tail}`;
}

export interface AssistantReply {
  /** 给玩家看的回复正文 */
  reply: string;
  ops: AssistantOp[];
}

/**
 * 解析模型回包。
 * 约定是纯 JSON，但现实里模型爱包代码块、爱前后寒暄一句 —— 所以从第一个 { 切到最后一个 }。
 */
export function parseAssistantReply(raw: string): AssistantReply | null {
  const text = String(raw || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const reply = String(parsed.reply ?? parsed.回复 ?? parsed.message ?? '').trim();
    const rawOps = parsed.ops ?? parsed.操作 ?? parsed.changes;
    const ops = Array.isArray(rawOps) ? (rawOps as AssistantOp[]) : [];
    return { reply, ops };
  } catch {
    return null;
  }
}
