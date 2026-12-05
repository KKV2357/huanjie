/**
 * 八司字段名迁移（第 47 轮）
 *
 * 用户把「先天六司 / 后天六司」正式改名为「先天八司 / 后天八司」，
 * 八项的顺序也定为：气血 · 体魄 · 灵性 · 精神 · 身法 │ 悟性 · 气运 · 魅力
 * （前五 = 五维，后三 = 三命）。
 *
 * 存档里的键名跟着改，但**老存档、老存档模板、AI 偶尔写错的名字**都得继续认，
 * 否则一进游戏属性全是 0。所以载入 / 修复存档时先跑一遍本文件：
 *
 *   { 角色: { 身份: { 先天六司: {...} } } }  →  { 角色: { 身份: { 先天八司: {...} } } }
 *
 * 只改「键名与那几个固定字符串」，不碰任何数值与其它字段。
 */

/** 旧键 → 新键（同一个对象里若已存在新键，则以新键为准，旧键直接丢掉） */
const KEY_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ['先天六司', '先天八司'],
  ['后天六司', '后天八司'],
  // 「八命」是提示词早期的叫法，AI 有时会照着写出来
  ['先天八命', '先天八司'],
  ['后天八命', '后天八司'],
];

/** 值本身是字段名/类型标签的，也一起改（例：词条 类型: '后天六司'） */
const VALUE_RENAMES: Readonly<Record<string, string>> = {
  先天六司: '先天八司',
  后天六司: '后天八司',
  先天八命: '先天八司',
  后天八命: '后天八司',
};

/** 递归深度上限：存档嵌套不深，超过就不再看（防脏数据死循环） */
const MAX_DEPTH = 16;

/**
 * 就地把旧字段名改成新字段名，返回同一个对象（便于链式调用）。
 * 数组、嵌套对象都会走到；遇到循环引用直接跳过。
 */
export function migrateEightSiFields<T>(input: T): T {
  const seen = new WeakSet<object>();

  const walk = (node: unknown, depth: number): unknown => {
    if (!node || typeof node !== 'object') return node;
    if (seen.has(node as object)) return node;
    seen.add(node as object);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) node[i] = walk(node[i], depth + 1);
      return node;
    }
    if (depth > MAX_DEPTH) return node;

    const obj = node as Record<string, unknown>;

    for (const [from, to] of KEY_RENAMES) {
      if (!Object.prototype.hasOwnProperty.call(obj, from)) continue;
      const oldValue = obj[from];
      const hasNew = obj[to] !== undefined && obj[to] !== null;
      if (!hasNew) obj[to] = oldValue;
      delete obj[from];
    }

    for (const key of Object.keys(obj)) {
      const value = obj[key];
      if (typeof value === 'string') {
        const renamed = VALUE_RENAMES[value.trim()];
        if (renamed) obj[key] = value.replace(value.trim(), renamed);
      } else if (value && typeof value === 'object') {
        obj[key] = walk(value, depth + 1);
      }
    }
    return node;
  };

  return walk(input, 0) as T;
}

/** 该存档里是否还残留旧字段名（诊断用，正常应为 false） */
export function hasLegacyEightSiKeys(input: unknown, depth = 0): boolean {
  if (!input || typeof input !== 'object' || depth > MAX_DEPTH) return false;
  if (Array.isArray(input)) return input.some((v) => hasLegacyEightSiKeys(v, depth + 1));
  const obj = input as Record<string, unknown>;
  for (const [from] of KEY_RENAMES) {
    if (Object.prototype.hasOwnProperty.call(obj, from)) return true;
  }
  return Object.values(obj).some((v) => (v && typeof v === 'object' ? hasLegacyEightSiKeys(v, depth + 1) : false));
}
