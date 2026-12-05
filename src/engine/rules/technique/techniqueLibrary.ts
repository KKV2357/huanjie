/**
 * 世界功法库 / 技能库（跨存档）。
 *
 * 玩家要的：每个存档生成过的功法、法术都在后台留一份；下次在别的存档里要造一部类似
 * （同属性、同阶）的功法时，优先把库里那本取出来用（可以改名），而不是让模型每次从零编。
 *
 * 存储：
 *   · IndexedDB（复用乾坤宝库的通用键值接口），键 `world_technique_library_v1`；
 *   · 内存里保留一份 Map 缓存，因为**提示词拼装是同步的**，不能每次都 await 一次读库；
 *   · 写入合并成一次（400ms 防抖），避免每回合都往 IDB 写一大坨。
 *
 * 与存档的关系：
 *   · 功法/法术属于「世界设定」，跨存档共享；但**库不是存档的一部分**，删档不清库。
 *   · 记录时机：每次 `updateMasteredSkills`（= 每回合结算 / 读档 / 换主修）之后，
 *     通过 fire-and-forget 调用 `recordFromSave`，不阻塞游戏。
 */
import { loadFromIndexedDB, saveData } from '@/platform/storage/indexedDBManager';
import { nextItemCode, normalizeItemCode } from '@/engine/rules/item/itemCodes';
import {
  buildEntryFromTechnique,
  digestLines,
  findBestReusable,
  instantiateFrom,
  rankCandidates,
  type LibEntry,
  type LibQuery,
  type ScoredEntry,
} from '@/engine/rules/technique/techniqueLibraryPlan';
import { normalizeElementTags } from '@/engine/rules/technique/techniqueLayers';

const LIB_KEY = 'world_technique_library_v1';

/** 一条法术记录（技能库） */
export interface LibSpellEntry {
  id: string;
  技能名称: string;
  属性标签: string[];
  来源功法: string;
  品阶: string;
  描述?: string;
  使用次数: number;
  最近记录: string;
}

interface LibraryPayload {
  version: 1;
  功法: LibEntry[];
  法术: LibSpellEntry[];
}

const emptyPayload = (): LibraryPayload => ({ version: 1, 功法: [], 法术: [] });

let payload: LibraryPayload = emptyPayload();
let loaded = false;
let loading: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** 读一次库（幂等；失败不抛，退回空库，游戏照常跑） */
export async function ensureTechniqueLibraryLoaded(): Promise<void> {
  if (loaded) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const raw = await loadFromIndexedDB(LIB_KEY);
      if (raw && Array.isArray(raw.功法)) {
        payload = {
          version: 1,
          功法: raw.功法.filter((e: any) => e && e.名称),
          法术: Array.isArray(raw.法术) ? raw.法术.filter((e: any) => e && e.技能名称) : [],
        };
      }
    } catch (e) {
      console.warn('[世界功法库] 读取失败，本次会话按空库处理:', e instanceof Error ? e.message : e);
    } finally {
      // 老库里的书没有编号：按落盘顺序补发，补过就不再变
      let changed = false;
      for (const book of payload.功法) {
        if (normalizeItemCode(book.编号)) continue;
        const code = nextItemCode('功法', payload.功法.map((e) => e.编号));
        if (!code) continue;
        book.编号 = code;
        changed = true;
      }
      if (changed) schedulePersist();
      loaded = true;
      loading = null;
    }
  })();
  return loading;
}

function schedulePersist(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveData(LIB_KEY, payload).catch((e) => {
      console.warn('[世界功法库] 落盘失败（不影响游戏）:', e instanceof Error ? e.message : e);
    });
  }, 400);
}

/** 同步读缓存（提示词拼装用；未加载完就返回当前已有的） */
export function techniqueLibrarySnapshot(): LibraryPayload {
  return payload;
}

export function listLibTechniques(): LibEntry[] {
  return payload.功法;
}

export function listLibSpells(): LibSpellEntry[] {
  return payload.法术;
}

/**
 * 记录一份存档里的全部功法与法术。
 *
 * 去重口径：同名 + 同属性 + 同品阶 = 同一本书（`libKeyOf`）。
 * 重复命中时只累加使用次数、刷新最近记录时间，并用较新的快照覆盖（模型后来写细了细节的话）。
 */
export function recordFromSave(saveDataIn: any, options?: { 出处?: string }): void {
  const items = saveDataIn?.角色?.背包?.物品;
  if (!items || typeof items !== 'object') return;

  const now = new Date().toISOString();
  let changed = false;

  for (const item of Object.values(items as Record<string, any>)) {
    if (!item || item.类型 !== '功法') continue;
    const entry = buildEntryFromTechnique(item as any, { 出处: options?.出处, now });
    if (!entry.名称) continue;

    const idx = payload.功法.findIndex((e) => e.id === entry.id);
    if (idx >= 0) {
      const prev = payload.功法[idx];
      prev.使用次数 = (prev.使用次数 || 1) + 1;
      prev.最近记录 = now;
      // 快照更新：层数/法术比原来更完整时才覆盖（避免被残缺数据冲掉）
      const prevSpells = prev.附带法术?.length || 0;
      if (entry.附带法术.length >= prevSpells) {
        prev.快照 = entry.快照;
        prev.总层数 = entry.总层数;
        prev.主题 = entry.主题;
        prev.附带法术 = entry.附带法术;
      }
      if (options?.出处 && !prev.出处) prev.出处 = options.出处;
    } else {
      // 新书入库存时发一个型编号，从 5001 起，只增不复用
      const code = nextItemCode('功法', payload.功法.map((e) => e.编号));
      if (code) entry.编号 = code;
      payload.功法.push(entry);
    }
    changed = true;

    // 技能库：法术单独留档，便于以后给别的功法「借招」与去重命名
    for (const skill of Array.isArray(item.功法技能) ? item.功法技能 : []) {
      const name = String(skill?.技能名称 ?? '').trim();
      if (!name) continue;
      const els = normalizeElementTags(skill?.属性标签 ?? item?.属性标签 ?? []);
      const id = `${name}@${[...els].sort().join('')}`;
      const hit = payload.法术.find((s) => s.id === id);
      if (hit) {
        hit.使用次数 += 1;
        hit.最近记录 = now;
        if (!hit.描述 && skill?.技能描述) hit.描述 = String(skill.技能描述);
      } else {
        payload.法术.push({
          id,
          技能名称: name,
          属性标签: els,
          来源功法: String(item.名称 || ''),
          品阶: entry.品阶,
          描述: skill?.技能描述 ? String(skill.技能描述) : '',
          使用次数: 1,
          最近记录: now,
        });
      }
      changed = true;
    }
  }

  if (changed) schedulePersist();
}

/** 找一本能复用的功法（同属性、品阶差 ≤1） */
export function findReusableTechnique(query: LibQuery, minScore = 55): ScoredEntry | null {
  return findBestReusable(payload.功法, query, minScore);
}

/** 排一批候选（界面上给玩家自己挑） */
export function rankReusableTechniques(query: LibQuery): ScoredEntry[] {
  return rankCandidates(payload.功法, query);
}

/**
 * 取用库里的功法 → 一件可直接放进背包的物品。
 * @param recomputeId 是否重新生成物品ID（默认是，避免与原存档撞 key）
 */
export function takeFromLibrary(
  entry: LibEntry,
  options?: { 名称?: string; 属性标签?: string[]; recomputeId?: boolean },
): Record<string, any> {
  const item = instantiateFrom(entry, {
    名称: options?.名称,
    属性标签: options?.属性标签,
    ...(options?.recomputeId === false ? { 物品ID: entry.id } : {}),
  });
  return item;
}

/** 用完记一次（取用也算「有人用过这本书」） */
export function markLibraryEntryUsed(id: string): void {
  const hit = payload.功法.find((e) => e.id === id);
  if (!hit) return;
  hit.使用次数 += 1;
  hit.最近记录 = new Date().toISOString();
  schedulePersist();
}

/**
 * 给提示词的「世界功法库」清单。
 *
 * 只写同属性（或通用）里最常用的几本，行数上限 5 —— 这段每回合都会进上下文，
 * 必须小：约 120-200 字，换来的是「模型不会反复新编结构雷同的功法」。
 * @param elements 本次要生成的功法属性（一般是玩家灵根属性）；留空则取全局最常用
 */
export function techniqueLibraryDigest(elements: string[] = [], limit = 5): string[] {
  const els = normalizeElementTags(elements);
  const pool = els.length
    ? payload.功法.filter((e) => !e.属性标签.length || e.属性标签.some((x) => els.includes(x)))
    : payload.功法;
  const sorted = [...pool].sort((a, b) => (b.使用次数 || 0) - (a.使用次数 || 0));
  return digestLines(sorted, limit);
}

/** 清空（设置里的「重置世界功法库」用） */
export async function clearTechniqueLibrary(): Promise<void> {
  payload = emptyPayload();
  loaded = true;
  await saveData(LIB_KEY, payload);
}

/** 统计（界面显示「库里共 N 本功法 / M 个法术」） */
export function techniqueLibraryStats(): { 功法: number; 法术: number } {
  return { 功法: payload.功法.length, 法术: payload.法术.length };
}
