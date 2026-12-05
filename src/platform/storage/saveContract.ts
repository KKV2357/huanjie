/**
 * 存档契约（零依赖）
 *
 * 与 saveValidationV3 的分工：
 *   - saveValidationV3 负责「判断这份存档能不能用」-> 报错
 *   - 本文件负责「把能救的救回来」-> 修正 + 记录修了什么
 *
 * 读档顺序：原始数据 -> repairSaveShape() -> 校验 -> 进 store。
 * 修过的字段会带一份清单，界面上可以提示「本次读档自动修正了 N 处」，
 * 而不是让玩家遇到「角色没了 / 背包空了」再去用 AI 修复。
 *
 * 设计约束：
 *   - **不认识的字段一律原样保留**（passthrough），绝不因为契约没写就丢数据
 *   - 任何字段坏了都退回默认值，不抛异常
 *   - 数值越界夹取而不是丢弃（月份 13 -> 12）
 *   - 与 zod 相比没有依赖、不进 bundle；API 形态保持相似，便于日后替换
 */

import type { SaveData } from '@/schema/game';

export interface RepairNote {
  readonly path: string;
  readonly problem: string;
}

interface ParseCtx {
  path: string[];
  notes: RepairNote[];
}

function note(ctx: ParseCtx, problem: string): void {
  if (ctx.notes.length >= 200) return;
  ctx.notes.push({ path: ctx.path.join('.'), problem });
}

export interface Shape<T> {
  readonly kind: string;
  parse(input: unknown, ctx: ParseCtx): T;
  /** 独立使用时的便捷入口 */
  safeParse(input: unknown): { success: boolean; data: T; notes: RepairNote[] };
}

function makeShape<T>(kind: string, parse: (input: unknown, ctx: ParseCtx) => T): Shape<T> {
  return {
    kind,
    parse,
    safeParse(input) {
      const ctx: ParseCtx = { path: [], notes: [] };
      return { success: true, data: parse(input, ctx), notes: ctx.notes };
    },
  };
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// ── 基础形状 ──────────────────────────────────────────────────
export function str(def = ''): Shape<string> {
  return makeShape('string', (v, ctx) => {
    if (typeof v === 'string') return v;
    if (v === undefined || v === null) {
      note(ctx, `缺失，补默认值「${def}」`);
      return def;
    }
    if (typeof v === 'number' || typeof v === 'boolean') {
      note(ctx, `由 ${typeof v} 转为字符串`);
      return String(v);
    }
    note(ctx, '不是字符串，补默认值');
    return def;
  });
}

export function num(def = 0, min = -Infinity, max = Infinity): Shape<number> {
  return makeShape('number', (v, ctx) => {
    const n =
      typeof v === 'number'
        ? v
        : typeof v === 'string' && v.trim() !== ''
          ? Number(v)
          : NaN;
    if (!Number.isFinite(n)) {
      note(ctx, `不是有限数字，补默认值 ${def}`);
      return def;
    }
    if (n < min || n > max) {
      const clamped = Math.min(max, Math.max(min, n));
      note(ctx, `越界 ${n}，夹取为 ${clamped}`);
      return clamped;
    }
    return n;
  });
}

export function bool(def = false): Shape<boolean> {
  return makeShape('boolean', (v, ctx) => {
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === 1) return true;
    if (v === 'false' || v === 0) return false;
    if (v === undefined || v === null) return def;
    note(ctx, `不是布尔值，补默认值 ${def}`);
    return def;
  });
}

export function arr<T>(item: Shape<T>): Shape<T[]> {
  return makeShape('array', (v, ctx) => {
    if (!Array.isArray(v)) {
      if (v !== undefined && v !== null) note(ctx, `不是数组，已重建为空数组`);
      else note(ctx, '缺失，补空数组');
      return [];
    }
    return v.map((entry, i) => {
      ctx.path.push(String(i));
      const out = item.parse(entry, ctx);
      ctx.path.pop();
      return out;
    });
  });
}

export function dict<T>(item: Shape<T>): Shape<Record<string, T>> {
  return makeShape('record', (v, ctx) => {
    if (!isPlainObject(v)) {
      if (v !== undefined && v !== null) note(ctx, '不是对象，已重建为空对象');
      return {};
    }
    const out: Record<string, T> = {};
    for (const [k, entry] of Object.entries(v)) {
      ctx.path.push(k);
      out[k] = item.parse(entry, ctx);
      ctx.path.pop();
    }
    return out;
  });
}

/** 原样透传，只保证容器类型正确 */
export function pass<T = unknown>(expected: 'object' | 'array' | 'any' = 'any'): Shape<T> {
  return makeShape('pass', (v, ctx) => {
    if (expected === 'object' && !isPlainObject(v)) {
      if (v !== undefined && v !== null) note(ctx, '不是对象，已重建为空对象');
      return {} as T;
    }
    if (expected === 'array' && !Array.isArray(v)) {
      if (v !== undefined && v !== null) note(ctx, '不是数组，已重建为空数组');
      return [] as unknown as T;
    }
    return v as T;
  });
}

export function nullable<T>(inner: Shape<T>): Shape<T | null> {
  return makeShape('nullable', (v, ctx) => {
    if (v === undefined || v === null) return null;
    return inner.parse(v, ctx);
  });
}

type ObjectOutput<S extends Record<string, Shape<any>>> = {
  [K in keyof S]: S[K] extends Shape<infer U> ? U : never;
};

/**
 * 对象形状。
 *
 * 默认保留契约里没写的字段 —— 这是「重构不丢数据」的底线：
 * 玩法字段随时会加，契约不可能每次都跟上。
 */
export function obj<S extends Record<string, Shape<any>>>(
  shape: S,
  options: { passthrough?: boolean } = {}
): Shape<ObjectOutput<S>> {
  const keys = Object.keys(shape);
  const keepExtras = options.passthrough !== false;

  return makeShape('object', (v, ctx) => {
    let source: Record<string, unknown>;
    if (isPlainObject(v)) {
      source = v;
    } else {
      if (v !== undefined && v !== null) note(ctx, '不是对象，已重建');
      else note(ctx, '缺失，已补默认结构');
      source = {};
    }

    const out: Record<string, unknown> = keepExtras ? { ...source } : {};
    for (const key of keys) {
      ctx.path.push(key);
      out[key] = shape[key].parse(source[key], ctx);
      ctx.path.pop();
    }
    return out as ObjectOutput<S>;
  });
}

// ── 幻界存档形状 ──────────────────────────────────────────────

const 时间 = obj({
  年: num(1, 1, 100000),
  月: num(1, 1, 12),
  日: num(1, 1, 31),
  小时: num(0, 0, 23),
  分钟: num(0, 0, 59),
});

const 元数据 = obj({
  版本号: num(3, 3, 3),
  存档ID: str(''),
  存档名: str('未命名存档'),
  创建时间: str(''),
  更新时间: str(''),
  游戏时长秒: num(0, 0, 1e9),
  时间,
});

const 数值对 = obj({
  当前: num(0, 0, 1e9),
  上限: num(1, 1, 1e9),
});

const 属性 = obj({
  血量: 数值对,
  法力: 数值对,
  神识: 数值对,
  寿命: 数值对,
  声望: num(0, -1e6, 1e6),
});

const 位置 = obj({
  x: num(0),
  y: num(0),
  灵气浓度: num(50, 0, 100),
});

const 身份 = obj({
  名字: str('无名'),
  年龄: num(18, 0, 1000000),
  性别: str('未知'),
  描述: str(''),
});

const 记忆 = obj({
  短期记忆: arr(pass()),
  中期记忆: arr(pass()),
  长期记忆: arr(pass()),
  隐式中期记忆: arr(pass()),
});

/** 宗门可以不存在（散修），存在就必须是带名称的对象 */
const 宗门 = nullable(obj({ 名称: str('') }));

const 背包 = obj({
  物品: pass<Record<string, unknown>>('object'),
});

const 角色 = obj({
  身份,
  属性,
  位置,
  效果: arr(pass()),
  背包,
});

const 社交 = obj({
  关系: dict(pass()),
  宗门,
  记忆,
});

const 世界 = obj({
  信息: pass<Record<string, unknown>>('object'),
});

const 系统 = obj({
  联机: obj({
    模式: str('单机'),
    只读路径: arr(pass<string>()),
  }),
});

export const SaveShape = obj({
  元数据,
  角色,
  社交,
  世界,
  系统,
});

export interface RepairResult {
  data: SaveData;
  notes: RepairNote[];
  /** 修了多少处，0 表示存档本来就是好的 */
  repaired: number;
}

/**
 * 修复一份存档。
 *
 * 不会抛异常 —— 哪怕传进来的是 `null`，也会得到一份结构完整的最小存档。
 */
export function repairSaveShape(input: unknown): RepairResult {
  const ctx: ParseCtx = { path: [], notes: [] };
  const parsed = SaveShape.parse(input, ctx);
  return {
    data: parsed as unknown as SaveData,
    notes: ctx.notes,
    repaired: ctx.notes.length,
  };
}

/** 只判断像不像 V3 存档，不做修复 */
export function looksLikeSaveV3(input: unknown): boolean {
  if (!isPlainObject(input)) return false;
  return ['元数据', '角色', '社交', '世界', '系统'].every((k) => isPlainObject(input[k]));
}
