/**
 * 「这本书算不算学会了」的唯一口径。
 *
 * 为什么要单独一个模块：
 *   背包里的功法物品有两种身份 —— **正在修的书**，和**只是随身带着的书**。
 *   法术栏只应该登记前者的附带法术。但存档里「学会了」有四种等价写法，散落各处：
 *     · `角色.功法.当前功法ID`（当前修炼）
 *     · `角色.功法.功法套装.主修` / `辅修[]`
 *     · `角色.功法.功法进度.{功法ID}`（AI 最常写的权威字段）
 *     · 物品自身的 `修炼进度 > 0` / `已装备` / `修炼中`（镜像字段）
 *   这些判断同时被「掌握技能计算」和「数据修复」用到，各写一套必然出现
 *   「法术栏认这本书、功法页不认」的撕裂。所以集中在这里，只做纯计算。
 */

/** 存档里所有「指向某本功法」的指针，先摘出来再逐条比对，避免循环里反复穿透对象 */
export interface TechniquePointers {
  /** 当前修炼中的功法ID */
  mainId: string;
  /** 主修（与 mainId 通常是同一个） */
  primaryId: string;
  /** 辅修列表 */
  minorIds: string[];
  /** 功法进度表里出现过的功法ID */
  progressIds: string[];
}

const asId = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 从存档（或任意含 `角色.功法` 的对象）里摘出所有功法指针 */
export function techniquePointersOf(save: any): TechniquePointers {
  const tech = save?.角色?.功法 ?? save ?? {};
  const progress = tech?.功法进度 && typeof tech.功法进度 === 'object' ? tech.功法进度 : {};
  const minors = Array.isArray(tech?.功法套装?.辅修) ? tech.功法套装.辅修 : [];
  return {
    mainId: asId(tech?.当前功法ID),
    primaryId: asId(tech?.功法套装?.主修),
    minorIds: minors.map(asId).filter(Boolean),
    progressIds: Object.keys(progress).map(asId).filter(Boolean),
  };
}

/** 存档里有没有任何一处「正在修某本书」的痕迹 */
export function hasTechniquePointer(pointers: TechniquePointers): boolean {
  return Boolean(pointers.mainId || pointers.primaryId || pointers.minorIds.length);
}

/**
 * 这本书算不算「学会了」。
 * @param id 物品ID
 * @param book 背包里的功法物品
 * @param pointers 见 techniquePointersOf
 */
export function isTechniqueLearned(
  id: string,
  book: any,
  pointers: TechniquePointers,
): boolean {
  const key = asId(id);
  if (!key) return false;
  if (key === pointers.mainId || key === pointers.primaryId) return true;
  if (pointers.minorIds.includes(key)) return true;
  if (pointers.progressIds.includes(key)) return true;
  // 镜像字段：AI 常常只更新物品上的这几个布尔/数值，没写上面的指针
  if (Number(book?.修炼进度) > 0) return true;
  if (book?.已装备 === true || book?.修炼中 === true) return true;
  return false;
}

/**
 * 从背包里筛出「已学会」的功法。
 *
 * 兜底口子：整档找不到任何已学痕迹时（旧存档、模型漏写指针），退回「背包里的功法都算学过」。
 * 宁可多登记几招，也不让老档的法术凭空消失 —— 这是刻意的降级，不是遗漏。
 */
export function learnedTechniqueIds(
  items: Record<string, any> | null | undefined,
  save: any,
): { ids: Set<string>; treatAllLearned: boolean } {
  const pointers = techniquePointersOf(save);
  const ids = new Set<string>();
  if (items && typeof items === 'object') {
    for (const [id, item] of Object.entries(items)) {
      if (!item || typeof item !== 'object') continue;
      if ((item as any).类型 !== '功法') continue;
      if (isTechniqueLearned(id, item, pointers)) ids.add(id);
    }
  }
  return { ids, treatAllLearned: ids.size === 0 };
}
