/**
 * 物品履历。
 *
 * 参考的万象 App 有一张 `ItemHistorySheet`：每件东西身上带一串「什么时候、从谁手里、
 * 怎么来的、被谁穿走」。这边原先只有「当前状态」，出了问题（东西没了、数量对不上、
 * 明明在正文里送人了还在包里）只能靠翻控制台的指令日志。
 *
 * 这里给每件物品挂 `履历: [{时间, 事件, 说明, 数量, 持有者}]`，只记六类事件：
 *   获得 / 消耗 / 装备 / 卸下 / 转手 / 补录
 * 写入点是**回合结束时的确定性 diff**（before / after 两份存档对比），
 * 不靠模型自觉，所以漏写指令也能看出「这一回合这件东西到底动没动」。
 *
 * 容量：每件最多 24 条，超出丢最老的 —— 存档体积不能跟着回合数线性涨。
 */

import { normalizeSlotKey, slotItemIdOf } from '@/shared/constants/equipmentSlots';

export type ItemHistoryEvent = '获得' | '消耗' | '装备' | '卸下' | '转手' | '补录';

export interface ItemHistoryEntry {
  /** 游戏时间文本（如「第三年 二月初三 辰时」），没有就留空 */
  时间?: string;
  事件: ItemHistoryEvent;
  说明?: string;
  数量?: number;
  持有者?: string;
}

export const ITEM_HISTORY_CAP = 24;

type AnyRecord = Record<string, any>;

function historyArrayOf(item: AnyRecord): ItemHistoryEntry[] {
  const raw = item.履历;
  if (!Array.isArray(raw)) {
    item.履历 = [];
    return item.履历 as ItemHistoryEntry[];
  }
  return raw as ItemHistoryEntry[];
}

/** 读一件物品的履历（永远返回数组，不改数据） */
export function itemHistoryOf(item: unknown): ItemHistoryEntry[] {
  if (!item || typeof item !== 'object') return [];
  const raw = (item as AnyRecord).履历;
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is ItemHistoryEntry => !!e && typeof e === 'object' && typeof (e as any).事件 === 'string');
}

/** 追加一条；同一条（事件+说明+时间）重复写会被跳过，避免每回合 diff 刷屏 */
export function recordItemHistory(item: unknown, entry: ItemHistoryEntry): boolean {
  if (!item || typeof item !== 'object') return false;
  if (!entry || !entry.事件) return false;
  const rec = item as AnyRecord;
  const list = historyArrayOf(rec);
  const last = list[list.length - 1];
  if (last && last.事件 === entry.事件 && (last.说明 ?? '') === (entry.说明 ?? '') && (last.时间 ?? '') === (entry.时间 ?? '')) {
    return false;
  }
  list.push({
    时间: entry.时间 || undefined,
    事件: entry.事件,
    说明: entry.说明 || undefined,
    数量: typeof entry.数量 === 'number' && Number.isFinite(entry.数量) ? entry.数量 : undefined,
    持有者: entry.持有者 || undefined,
  });
  while (list.length > ITEM_HISTORY_CAP) list.shift();
  return true;
}

/** 履历写成一行行文案，详情页直接渲染 */
export function itemHistoryLines(item: unknown): string[] {
  return itemHistoryOf(item).map((e) => {
    const head = [e.时间, e.事件].filter(Boolean).join(' · ');
    const tail = [e.持有者 ? `持有者 ${e.持有者}` : '', e.数量 && e.数量 !== 1 ? `×${e.数量}` : '', e.说明 || '']
      .filter(Boolean)
      .join('｜');
    return tail ? `${head}：${tail}` : head;
  });
}

export interface TurnItemHistoryResult {
  获得: number;
  消耗: number;
  装备: number;
  卸下: number;
  转手: number;
}

interface BagSnapshot {
  [owner: string]: { bag: Record<string, AnyRecord>; slots: Record<string, string> };
}

function snapshot(saveData: unknown): BagSnapshot {
  const out: BagSnapshot = {};
  const save = saveData as AnyRecord | null;
  if (!save || typeof save !== 'object') return out;

  const collect = (owner: string, holder: AnyRecord | null | undefined) => {
    if (!holder || typeof holder !== 'object') return;
    const bag = holder.背包?.物品;
    const slots = holder.装备;
    const bagRec: Record<string, AnyRecord> = {};
    if (bag && typeof bag === 'object' && !Array.isArray(bag)) {
      for (const [k, v] of Object.entries(bag as Record<string, unknown>)) {
        if (v && typeof v === 'object') bagRec[k] = v as AnyRecord;
      }
    }
    const slotRec: Record<string, string> = {};
    if (slots && typeof slots === 'object' && !Array.isArray(slots)) {
      for (const [k, v] of Object.entries(slots as Record<string, unknown>)) {
        const id = slotItemIdOf(v);
        if (id) slotRec[normalizeSlotKey(k)] = id;
      }
    }
    out[owner] = { bag: bagRec, slots: slotRec };
  };

  collect('角色', save.角色);
  const rel = save.社交?.关系;
  if (rel && typeof rel === 'object') {
    for (const [name, npc] of Object.entries(rel as Record<string, unknown>)) {
      collect(String((npc as AnyRecord)?.名字 || name), npc as AnyRecord);
    }
  }
  return out;
}

function qtyOf(item: AnyRecord): number {
  const n = Number(item?.数量);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * 回合结算后对比前后两份存档，把变化写进物品履历。
 *
 * 只写「确实变了」的东西，跳开系统默认行头（那是每回合都在的占位，不该刷履历）。
 */
export function recordTurnItemHistory(
  beforeSave: unknown,
  afterSave: unknown,
  timeText = '',
): TurnItemHistoryResult {
  const result: TurnItemHistoryResult = { 获得: 0, 消耗: 0, 装备: 0, 卸下: 0, 转手: 0 };
  const before = snapshot(beforeSave);
  const after = snapshot(afterSave);

  // 全局 ID → 持有者，用来认「转手」
  const ownerOf = new Map<string, string>();
  for (const [owner, snap] of Object.entries(before)) {
    for (const id of Object.keys(snap.bag)) if (!ownerOf.has(id)) ownerOf.set(id, owner);
  }

  for (const [owner, snap] of Object.entries(after)) {
    const prev = before[owner];
    for (const [id, item] of Object.entries(snap.bag)) {
      if (item.默认填充 === true) continue;
      const prevItem = prev?.bag?.[id];
      const nowQty = qtyOf(item);
      const ownerLabel = owner === '角色' ? '' : owner;

      if (!prevItem) {
        // 从别人手里拿过来的：算转手，不算凭空获得
        const from = ownerOf.get(id);
        if (from && from !== owner) {
          if (recordItemHistory(item, { 时间: timeText, 事件: '转手', 持有者: ownerLabel, 说明: `原在${from}处` })) result.转手 += 1;
        } else {
          const origin = String(item.来源 || '');
          const isBackfill = origin === '仪容衣着' || origin === '正文补录' || origin === '装备指令补录';
          const wrote = recordItemHistory(item, {
            时间: timeText,
            事件: isBackfill ? '补录' : '获得',
            数量: nowQty,
            持有者: ownerLabel,
            说明: isBackfill ? `系统按${origin}补记` : undefined,
          });
          if (wrote) result.获得 += 1;
        }
        continue;
      }

      const prevQty = qtyOf(prevItem);
      if (prevQty === nowQty) continue;
      const diff = nowQty - prevQty;
      const wrote = recordItemHistory(item, {
        时间: timeText,
        事件: diff > 0 ? '获得' : '消耗',
        数量: Math.abs(diff),
        持有者: ownerLabel,
        说明: `${prevQty} → ${nowQty}`,
      });
      if (wrote) result[diff > 0 ? '获得' : '消耗'] += 1;
    }

    // 槽位变化 → 装备 / 卸下
    for (const [slot, id] of Object.entries(snap.slots)) {
      if (prev?.slots?.[slot] === id) continue;
      const item = snap.bag[id];
      if (!item || item.默认填充 === true) continue;
      if (recordItemHistory(item, { 时间: timeText, 事件: '装备', 说明: `占用 ${slot}`, 持有者: owner === '角色' ? '' : owner })) {
        result.装备 += 1;
      }
    }
    for (const [slot, id] of Object.entries(prev?.slots ?? {})) {
      if (snap.slots[slot] === id) continue;
      const item = snap.bag[id] ?? prev?.bag?.[id];
      if (!item || item.默认填充 === true) continue;
      if (recordItemHistory(item, { 时间: timeText, 事件: '卸下', 说明: `离开 ${slot}`, 持有者: owner === '角色' ? '' : owner })) {
        result.卸下 += 1;
      }
    }
  }

  return result;
}
