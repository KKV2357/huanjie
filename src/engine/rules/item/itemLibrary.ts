/**
 * 本地物品库（跨存档）。
 *
 * 玩家要的：一个存档里写过的东西，别的存档要造同类的，直接从这里取，不必让模型重编。
 * 库里有两层：data/itemLibrarySeed 的内置常见物件（随包走的底子），
 * 加上各存档背包里出现过的物件（后台记下，只记「怎么写」，不记数量与是否穿着）。
 *
 * 存储照世界功法库那一套：
 *   · IndexedDB 键 `world_item_library_v1`；
 *   · 内存里留一份数组，因为提示词拼装是同步的，不能每回合 await 一次读库；
 *   · 写入合并成一次（400ms 防抖）。
 *
 * 库不是存档的一部分：删档不清库，换存档也照用。
 */
import { loadFromIndexedDB, saveData } from '@/platform/storage/indexedDBManager';
import {
  buildEntryFromItem,
  digestLines,
  findBestReusableItem,
  instantiateItem,
  itemLibKeyOf,
  rankItemCandidates,
  type ItemLibQuery,
  type ScoredItem,
} from '@/engine/rules/item/itemLibraryPlan';
import { ITEM_LIBRARY_SEED, type LibItemEntry } from '@/shared/data/itemLibrarySeed';
import { nextItemCode, normalizeItemCode } from '@/engine/rules/item/itemCodes';

const LIB_KEY = 'world_item_library_v1';

interface LibraryPayload {
  version: 1;
  物品: LibItemEntry[];
}

const emptyPayload = (): LibraryPayload => ({ version: 1, 物品: [] });

let payload: LibraryPayload = emptyPayload();
let loaded = false;
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const cloneSeed = (): LibItemEntry[] => JSON.parse(JSON.stringify(ITEM_LIBRARY_SEED)) as LibItemEntry[];

/** 内置条目补进库：已在库里的不动（保住使用次数），只补缺的那些 */
function mergeSeed(now: string): boolean {
  let changed = false;
  for (const seed of cloneSeed()) {
    const hit = payload.物品.find((e) => e.id === seed.id);
    if (hit) {
      // 老库里的条目没有编号：按内置那份补上，同一款东西从此有固定号
      if (!hit.编号 && seed.编号) {
        hit.编号 = seed.编号;
        changed = true;
      }
      if (!hit.首次记录) {
        hit.首次记录 = now;
        changed = true;
      }
      if (!hit.最近记录) {
        hit.最近记录 = now;
        changed = true;
      }
      continue;
    }
    seed.首次记录 = now;
    seed.最近记录 = now;
    payload.物品.push(seed);
    changed = true;
  }
  return changed;
}

/**
 * 老库里「存档」那批条目没编号的，按落盘顺序补发一个。
 * 位置一旦写进库就不再变，所以同一款东西下次读出来还是这个号。
 */
function backfillCodes(): boolean {
  let changed = false;
  for (const entry of payload.物品) {
    const norm = normalizeItemCode(entry.编号);
    if (norm) {
      if (entry.编号 !== norm) {
        entry.编号 = norm;
        changed = true;
      }
      continue;
    }
    const code = nextItemCode(entry.类型, payload.物品.map((e) => e.编号));
    if (code) {
      entry.编号 = code;
      changed = true;
    }
  }
  return changed;
}

function schedulePersist(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveData(LIB_KEY, payload).catch((e) => {
      console.warn('[本地物品库] 落盘失败（不影响游戏）:', e instanceof Error ? e.message : e);
    });
  }, 400);
}

/** 读一次库（幂等；失败就按内置底子跑，不抛） */
export async function ensureItemLibraryLoaded(): Promise<void> {
  if (loaded) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const raw = await loadFromIndexedDB(LIB_KEY);
      if (raw && Array.isArray(raw.物品)) {
        payload = {
          version: 1,
          物品: raw.物品.filter((e: any) => e && e.名称 && e.类型),
        };
      }
    } catch (e) {
      console.warn('[本地物品库] 读取失败，本次会话只用内置库:', e instanceof Error ? e.message : e);
    } finally {
      const seeded = mergeSeed(new Date().toISOString());
      if (backfillCodes() || seeded) schedulePersist();
      loaded = true;
      loading = null;
    }
  })();
  return loading;
}

/**
 * 记录一份存档里的全部物品。
 *
 * 去重口径：同类型 + 同名 = 同一件。重复命中只累加使用次数、刷新最近记录，
 * 描述或增幅在原条目里是空的才用新快照补 —— 免得更早写细过的那条被粗糙数据冲掉。
 */
export function recordFromSave(saveDataIn: any): void {
  const items = saveDataIn?.角色?.背包?.物品;
  if (!items || typeof items !== 'object') return;

  const now = new Date().toISOString();
  let changed = false;

  for (const item of Object.values(items as Record<string, any>)) {
    const entry = buildEntryFromItem(item, { 出处: '存档', now });
    if (!entry) continue;
    const key = itemLibKeyOf(entry.类型, entry.名称);
    const hit = payload.物品.find((e) => e.id === key);
    if (hit) {
      hit.使用次数 = (hit.使用次数 || 1) + 1;
      hit.最近记录 = now;
      if (!hit.描述 && entry.描述) hit.描述 = entry.描述;
      if (!hit.装备部位 && entry.装备部位) hit.装备部位 = entry.装备部位;
      if (!hit.类别标签?.length && entry.类别标签?.length) hit.类别标签 = entry.类别标签;
      for (const block of ['装备增幅', '法宝增幅', '装饰增幅'] as const) {
        if (!hit[block] && entry[block]) hit[block] = entry[block];
      }
      if (!hit.特殊效果 && entry.特殊效果) hit.特殊效果 = entry.特殊效果;
      if (!hit.使用效果 && entry.使用效果) hit.使用效果 = entry.使用效果;
    } else {
      // 新东西入库存时发一个型编号，从 5001 起，只增不复用
      const code = entry.编号 || nextItemCode(entry.类型, payload.物品.map((e) => e.编号));
      if (code) entry.编号 = code;
      payload.物品.push(entry);
    }
    changed = true;
  }

  if (changed) schedulePersist();
}

/** 库有没有读进内存（同步补全前先问一句） */
export function isItemLibraryLoaded(): boolean {
  return loaded;
}

/**
 * 把带「原型编号」的物品按库里那一款补全。
 *
 * 模型只要写一句「原型编号 C0012、数量 1」，名称、类型、品质、部位、三块增幅、
 * 使用效果都从库里取。已有的字段一律不动 —— 这一次要做个别改动（改颜色、临时改名）
 * 照样算数，补的只是它没写的那些。
 *
 * @returns 补了几件
 */
export function hydrateItemsByCode(saveDataIn: any): number {
  if (!loaded) return 0;
  const items = saveDataIn?.角色?.背包?.物品;
  if (!items || typeof items !== 'object') return 0;

  let filled = 0;
  for (const item of Object.values(items as Record<string, any>)) {
    if (!item || typeof item !== 'object') continue;
    const code = normalizeItemCode(item.原型编号);
    if (!code) continue;
    const entry = payload.物品.find((e) => normalizeItemCode(e.编号) === code);
    if (!entry) continue;

    item.原型编号 = code;
    let touched = false;
    if (!item.名称) { item.名称 = entry.名称; touched = true; }
    if (!item.类型) { item.类型 = entry.类型; touched = true; }
    if (!item.描述) { item.描述 = entry.描述; touched = true; }
    if (!item.品质) { item.品质 = { ...entry.品质 }; touched = true; }
    if (!item.装备部位 && entry.装备部位) { item.装备部位 = entry.装备部位; touched = true; }
    if ((!Array.isArray(item.类别标签) || !item.类别标签.length) && entry.类别标签?.length) {
      item.类别标签 = [...entry.类别标签];
      touched = true;
    }
    for (const key of ['装备增幅', '法宝增幅', '装饰增幅'] as const) {
      if (!item[key] && entry[key]) {
        item[key] = JSON.parse(JSON.stringify(entry[key]));
        touched = true;
      }
    }
    if (!item.特殊效果 && entry.特殊效果) { item.特殊效果 = entry.特殊效果; touched = true; }
    if (!item.使用效果 && entry.使用效果) { item.使用效果 = entry.使用效果; touched = true; }
    if (!Number.isFinite(Number(item.数量)) || Number(item.数量) < 1) { item.数量 = 1; touched = true; }
    if (touched) filled += 1;
  }
  return filled;
}

/** 按型编号取条目：知道号就能把那一款东西原样取出来，不必再让模型编一遍 */
export function itemLibraryEntryByCode(code: string): LibItemEntry | null {
  const norm = normalizeItemCode(code);
  if (!norm) return null;
  return payload.物品.find((e) => normalizeItemCode(e.编号) === norm) ?? null;
}

export function listLibraryItems(): LibItemEntry[] {
  return payload.物品;
}

/** 找一件能复用的（默认阈值 60；没合适的返回 null） */
export function findReusableItem(query: ItemLibQuery, minScore = 60): ScoredItem | null {
  return findBestReusableItem(payload.物品, query, minScore);
}

/** 排一批候选（抽屉里给玩家自己挑） */
export function rankReusableItems(query: ItemLibQuery): ScoredItem[] {
  return rankItemCandidates(payload.物品, query);
}

/** 取用：库条目 → 一件可直接进背包的物品（换新物品ID） */
export function takeFromLibrary(
  entry: LibItemEntry,
  options?: { 名称?: string; 品质?: string; 数量?: number },
): Record<string, any> {
  markLibraryEntryUsed(entry.id);
  return instantiateItem(entry, options);
}

/** 取用过一次就记一笔，「常用」的条目会更靠前 */
export function markLibraryEntryUsed(id: string): void {
  const hit = payload.物品.find((e) => e.id === id);
  if (!hit) return;
  hit.使用次数 = (hit.使用次数 || 1) + 1;
  hit.最近记录 = new Date().toISOString();
  schedulePersist();
}

/**
 * 给提示词的清单。
 *
 * 这段每回合都进上下文，必须小：8 条上下、约 150 字，换来的是模型不再反复新编
 * 属性写法各异的「铁剑」。只挑用过的与内置里靠前的。
 */
export function itemLibraryDigest(limit = 8): string[] {
  // 预加载还没跑完（或读库失败）时退回内置底子：清单不能空，否则模型又会从零编
  const source = payload.物品.length ? payload.物品 : ITEM_LIBRARY_SEED;
  const sorted = [...source].sort((a, b) => {
    const diff = (b.使用次数 || 0) - (a.使用次数 || 0);
    if (diff !== 0) return diff;
    return a.出处 === b.出处 ? 0 : a.出处 === '内置' ? -1 : 1;
  });
  return digestLines(sorted, limit);
}

/** 重置成内置底子（设置里的「重置本地物品库」用） */
export async function clearItemLibrary(): Promise<void> {
  payload = { version: 1, 物品: cloneSeed() };
  const now = new Date().toISOString();
  for (const e of payload.物品) {
    e.首次记录 = now;
    e.最近记录 = now;
  }
  loaded = true;
  await saveData(LIB_KEY, payload);
}

/** 统计：总数与来源分布（抽屉标题用） */
export function itemLibraryStats(): { 总数: number; 内置: number; 存档: number } {
  const 内置 = payload.物品.filter((e) => e.出处 === '内置').length;
  return { 总数: payload.物品.length, 内置, 存档: payload.物品.length - 内置 };
}
