/**
 * 路径规则
 *
 * 模型给出的指令是一条「点状路径 + 值」。允许写哪些路径、写成什么样，
 * 由领域注册表里的规则决定，而不是由通用 setter 决定。
 *
 * 通配符：
 *   *   匹配恰好一段
 *   **  匹配零到多段，只能出现在末尾
 */

export type CommandOp = 'set' | 'add' | 'push' | 'pull' | 'delete';

export const ALL_OPS: readonly CommandOp[] = ['set', 'add', 'push', 'pull', 'delete'];

export type ValueKind =
  | 'number'
  | 'string'
  | 'boolean'
  | 'object'
  | 'array'
  | 'null'
  | 'any';

export interface PathRule {
  /** 相对领域根的路径模式 */
  readonly pattern: string;
  /** 允许的操作；省略表示全部允许 */
  readonly ops?: readonly CommandOp[];
  /** 允许的值类型；省略表示不限 */
  readonly kind?: ValueKind | readonly ValueKind[];
  /** 数值范围，超界会被夹取而不是拒绝 */
  readonly clamp?: readonly [number, number];
  /** 叶子不存在时是否允许新建；默认 false，必须显式放开 */
  readonly create?: boolean;
  /** 命中即拒绝 */
  readonly deny?: boolean;
  /** 拒绝或夹取时给玩家/日志看的说明 */
  readonly reason?: string;
}

/** 把点状路径切成段，过滤空段 */
export function splitPath(raw: string): string[] {
  return raw
    .split('.')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 路径模式是否合法（`**` 只能在末尾） */
export function isValidPattern(pattern: string): boolean {
  const segs = splitPath(pattern);
  if (segs.length === 0) return false;
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i];
    if (seg === '**') return i === segs.length - 1;
    if (seg.includes('*') && seg !== '*') return false;
  }
  return true;
}

/**
 * 匹配路径模式。
 * 命中返回捕获到的通配段（`*` 各占一项），未命中返回 undefined。
 */
export function matchPattern(
  pattern: string,
  segments: readonly string[]
): string[] | undefined {
  const p = splitPath(pattern);
  return matchSegments(p, 0, segments, 0, []);
}

function matchSegments(
  pattern: readonly string[],
  pi: number,
  segments: readonly string[],
  si: number,
  captures: string[]
): string[] | undefined {
  if (pi === pattern.length) {
    return si === segments.length ? captures : undefined;
  }

  const head = pattern[pi];

  if (head === '**') {
    // `**` 只能出现在末尾：吃掉剩余全部段
    return captures.concat(segments.slice(si));
  }

  if (si >= segments.length) return undefined;

  if (head === '*') {
    return matchSegments(pattern, pi + 1, segments, si + 1, captures.concat(segments[si]));
  }

  if (head !== segments[si]) return undefined;
  return matchSegments(pattern, pi + 1, segments, si + 1, captures);
}

/** 值的粗分类，用于「已有结构不被整体替换成标量」的检查 */
export function kindOf(value: unknown): ValueKind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  switch (typeof value) {
    case 'number':
      return 'number';
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'object':
      return 'object';
    default:
      return 'any';
  }
}

export function ruleAllowsKind(rule: PathRule, value: unknown): boolean {
  if (!rule.kind) return true;
  const kinds = Array.isArray(rule.kind) ? rule.kind : [rule.kind];
  if (kinds.includes('any')) return true;
  const actual = kindOf(value);
  if (kinds.includes(actual)) return true;
  // 模型经常把数字写成字符串（"50"），把字符串写成数字；按目标类型容忍并交给 coerceValue 转换
  if (kinds.includes('number') && typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return true;
  }
  if (kinds.includes('string') && (typeof value === 'number' || typeof value === 'boolean')) {
    return true;
  }
  return false;
}

/** 按规则声明的类型把值转成目标形态；转不了返回原值 */
export function coerceValue(rule: PathRule, value: unknown): unknown {
  if (!rule.kind) return value;
  const kinds = Array.isArray(rule.kind) ? rule.kind : [rule.kind];

  if (kinds.includes('number') && typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  if (kinds.includes('string') && (typeof value === 'number' || typeof value === 'boolean')) {
    return String(value);
  }
  return value;
}

export function ruleAllowsOp(rule: PathRule, op: CommandOp): boolean {
  if (!rule.ops) return true;
  return rule.ops.includes(op);
}

export function clampNumber(value: unknown, range: readonly [number, number]): number | null {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(range[1], Math.max(range[0], n));
}
