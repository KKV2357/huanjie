/**
 * 同款物品并成一堆的规则。
 *
 * 编号认的是「型」，不是「那一瓶」：丙的练气散和丁的练气散都是 F0004，
 * 但那是两瓶各自独立的东西，各有自己的 物品ID。丙把丁的药捡过来之后，
 * 两瓶同款同品质的丹药该并成一堆（数量 2），而不是在背包里占两格。
 *
 * 能并的条件只有三条：型编号一样（没有编号就按 类型 + 名称 + 品质 认）、
 * 品质一样、而且这件东西本身没有「唯一」的意思（唯一实例、绑定、任务物品、穿着中）。
 * 装备一律不并：每件都能各自有磨损、镶嵌、认主，并了就分不清哪个是哪个。
 */
import { normalizeItemCode } from '@/engine/rules/item/itemCodes';

/** 能并堆的四类：吃了就没了的东西、材料、符篆、杂项 */
export const STACKABLE_TYPES: readonly string[] = ['丹药', '材料', '符篆', '其他'];

/* 写入这些标记的，即便同款也不合并，其价值在于那一条独立记录 */
const UNIQUE_FLAGS = ['唯一实例', '绑定', '不可堆叠', '任务物品', '已淬炼', '已开光'];

/** 这件东西能不能跟同款并堆 */
export function isStackable(item: unknown): boolean {
  const it = (item ?? {}) as Record<string, any>;
  if (!it || typeof it !== 'object') return false;
  if (!STACKABLE_TYPES.includes(String(it.类型 ?? ''))) return false;
  if (it.已装备 === true) return false;
  if (UNIQUE_FLAGS.some((key) => it[key] === true)) return false;
  const n = Number(it.数量);
  return Number.isFinite(n) && n > 0;
}

/** 并堆的根据：型编号 + 品质；没编号就退到「类型 + 名称 + 品质」 */
export function stackKeyOf(item: unknown): string {
  const it = (item ?? {}) as Record<string, any>;
  const quality = it.品质 && typeof it.品质 === 'object'
    ? String(it.品质.quality ?? '')
    : String(it.品质 ?? '');
  const code = normalizeItemCode(it.原型编号 ?? it.编号);
  if (code) return `${code}|${quality}`;
  return `${String(it.类型 ?? '')}@${String(it.名称 ?? '').trim()}|${quality}`;
}

/**
 * 把背包里能并的并掉：同一个 key 只留一条，数量相加，其余删掉。
 * 原地改传入的 物品 表，返回并掉了几条。
 */
export function mergeStackableItems(bag: unknown): number {
  const pool = (bag ?? {}) as Record<string, any>;
  const kept = new Map<string, string>();
  let merged = 0;

  for (const id of Object.keys(pool)) {
    const item = pool[id];
    if (!isStackable(item)) continue;
    const key = stackKeyOf(item);
    const keepId = kept.get(key);
    if (!keepId) {
      kept.set(key, id);
      continue;
    }
    const target = pool[keepId];
    if (!target || typeof target !== 'object') {
      kept.set(key, id);
      continue;
    }
    const add = Math.max(0, Math.floor(Number(item.数量) || 0));
    target.数量 = Math.max(1, Math.floor(Number(target.数量) || 0)) + add;
    delete pool[id];
    merged += 1;
  }

  return merged;
}
