/**
 * 把 NPC 装备槽里「对不上背包」的值落成真正的物品。
 *
 * 为什么需要这一层：
 *   提示词按 [NPC衣着与行囊] 让模型写 `装备:{上身外:"黑皮衣"}` ——
 *   槽里存的是名字，而 `背包.物品` 常常是空的。可格位图与结算都按
 *   「槽里的 ID → 背包里那件东西」走，对不上就有两个后果：
 *     1. 正文里明明穿着，人物名录与背包页的格架一格都看不见；
 *     2. 防御、后天后司、魅力全都算不到，等于没穿。
 *
 * 做法（幂等）：
 *   槽里的值先在背包里按 ID / 名称找一遍，找得到就把槽改成真正的 ID；
 *   找不到就照这个名字造一件占位装备（部位=所在槽、零增幅），ID 用
 *   `npc_slot_<槽>`，同一个 NPC 的同一个槽永远指向同一件，不会越读越多。
 *
 * 不碰系统补的默认行头：那是 fillNpcDefaultOutfit 造的，本来就在背包里。
 *
 * 【2026-11-30 补】第二个断点：成人类要求让模型把衣着写进 `仪容.衣着:[str]`，
 * 那只是展示字段，装备栏与格架都不认。这里顺带把 仪容.衣着 里的每一件按部位
 * 落成真实物品（`materializeNpcOutfitFromSplendor`），否则「风华页一身衣裳、
 * 装备栏永远三件粗布」会一直存在。
 */

import {
  EQUIP_SLOT_KEYS,
  equipSlotMeta,
  slotItemIdOf,
  slotOfItem,
} from '@/shared/constants/equipmentSlots';

type BagRoot = { 物品?: Record<string, any>; [key: string]: any };
type AnyRecord = Record<string, any>;

function ensureBag(npc: AnyRecord): Record<string, any> | null {
  if (!npc.背包 || typeof npc.背包 !== 'object') npc.背包 = { 物品: {} } as BagRoot;
  const bagRoot = npc.背包 as BagRoot;
  if (!bagRoot.物品 || typeof bagRoot.物品 !== 'object') bagRoot.物品 = {};
  return bagRoot.物品 as Record<string, any>;
}

/** 背包里找一件「ID 或名字」对得上的东西 */
function findBagKeyByValue(bag: Record<string, any>, value: string): string {
  for (const [key, item] of Object.entries(bag)) {
    if (!item || typeof item !== 'object') continue;
    const id = String((item as AnyRecord).物品ID || key).trim();
    if (id === value) return key;
    if (String((item as AnyRecord).名称 || '').trim() === value) return key;
  }
  return '';
}

function placeholderItem(slot: string, name: string, ownerName: string): AnyRecord {
  const meta = equipSlotMeta(slot);
  return {
    物品ID: `npc_slot_${slot}`,
    名称: name,
    类型: '装备',
    品质: { quality: '常见', grade: 1 },
    数量: 1,
    描述: `正文里提到、收在${ownerName}行囊里的${name}。`,
    类别标签: meta?.group === 'treasure' ? ['法宝'] : ['装饰'],
    装备部位: slot,
    已装备: true,
  };
}

/**
 * 收拾一个 NPC 的装备槽。返回是否改动过（调用方据此决定要不要回写存档）。
 */
export function materializeNpcEquipItems(npc: unknown): boolean {
  const n = npc as AnyRecord | null;
  if (!n || typeof n !== 'object') return false;
  const raw = n.装备;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;

  // 先扫一遍：哪些格子的值在背包里找不到
  const dangling: Array<{ slot: string; value: string }> = [];
  for (const slot of EQUIP_SLOT_KEYS) {
    const value = slotItemIdOf((raw as AnyRecord)[slot]);
    if (!value) continue;
    const bag = (n.背包 as BagRoot | undefined)?.物品;
    if (bag && typeof bag === 'object' && (bag as AnyRecord)[value]) continue;
    dangling.push({ slot, value });
  }
  if (!dangling.length) return false;

  const bag = ensureBag(n);
  if (!bag) return false;
  const ownerName = String(n.名字 || '此人');
  let changed = false;

  for (const { slot, value } of dangling) {
    const hitKey = findBagKeyByValue(bag, value);
    if (hitKey) {
      // 背包里其实有这件（只是 AI 写了名字而不是 ID）：槽改成真 ID 就行
      const realId = String(bag[hitKey]?.物品ID || hitKey);
      (raw as AnyRecord)[slot] = realId;
      changed = true;
      continue;
    }
    // 背包里确实没有：按这个名字补一件占位装备，别让身上的衣裳凭空消失
    const id = `npc_slot_${slot}`;
    const existing = bag[id];
    if (!existing || typeof existing !== 'object' || String(existing.名称 || '') !== value) {
      bag[id] = placeholderItem(slot, value, ownerName);
    }
    (raw as AnyRecord)[slot] = id;
    changed = true;
  }

  return changed;
}

// ───────────────── 仪容.衣着 → 装备栏 ─────────────────

/** 由本模块从「仪容.衣着」造出来的衣物，带这个标记；判断能不能被覆盖时只认它 */
const WARDROBE_SOURCE = '仪容衣着';

/** 一件衣着的可读名：字符串直接用，对象取 名称 / 描述 */
function clothingNameOf(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as AnyRecord;
    return String(o.名称 ?? o.name ?? o.描述 ?? '').trim();
  }
  return '';
}

function clothingDescOf(raw: unknown, fallback: string): string {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as AnyRecord;
    const d = String(o.描述 ?? o.desc ?? '').trim();
    if (d) return d;
  }
  return fallback;
}

/**
 * NPC 身上「叙述里已经写着」的衣着清单（仪容.衣着 优先，其次顶层 衣着）。
 * 模型偶尔把 衣着 写成对象或逗号串，这里一并收成数组。
 */
function outfitListOf(npc: AnyRecord): unknown[] {
  const splendor = npc.仪容;
  const candidates = [
    splendor && typeof splendor === 'object' ? (splendor as AnyRecord).衣着 : null,
    npc.衣着,
  ];
  for (const raw of candidates) {
    if (Array.isArray(raw) && raw.length) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      return raw.split(/[,，、;；/／]+/).map((s) => s.trim()).filter(Boolean);
    }
    if (raw && typeof raw === 'object') {
      const values = Object.values(raw as AnyRecord).filter((v) => v != null);
      if (values.length) return values;
    }
  }
  return [];
}

/**
 * 把「仪容.衣着」里列着的衣服落成真正的装备与背包物品。
 *
 * 为什么需要：
 *   成人类要求（ADULT_DATA_REQUIREMENTS）让模型把衣着写在 `仪容.衣着:[str]`，
 *   而装备栏与格架读的是 `装备.{槽} → 背包.物品.{ID}`。两边从来没接上，
 *   表现就是「风华页写着一身衣服，装备栏永远只有系统补的三件粗布」。
 *
 * 覆盖规则（保守）：
 *   - 槽是空的、或是系统默认行头 → 放进来，并删掉那件默认件；
 *   - 槽里是我们自己上次按仪容造的 → 名字变了就更新（换装能跟上）；
 *   - 槽里是正文/玩家明确写下的装备 → **一律不动**，以显式数据为准。
 * ID 按槽固定（`npc_wear_slot_N`），同一格永远只有一件，不会越读越多。
 *
 * 返回是否改动过。
 */
export function materializeNpcOutfitFromSplendor(npc: unknown): boolean {
  const n = npc as AnyRecord | null;
  if (!n || typeof n !== 'object') return false;
  const list = outfitListOf(n);
  if (!list.length) return false;

  const bag = ensureBag(n);
  if (!bag) return false;
  const slots = n.装备 && typeof n.装备 === 'object' && !Array.isArray(n.装备)
    ? { ...(n.装备 as AnyRecord) }
    : {};
  const ownerName = String(n.名字 || '此人');
  const usedSlots = new Set<string>();
  let changed = false;

  for (const raw of list) {
    const name = clothingNameOf(raw);
    if (!name) continue;
    const slot = slotOfItem({ 名称: name });
    // 推不出部位的（首饰以外的杂物、抽象词）不硬塞，也不碰法宝栏
    if (!slot || slot.startsWith('法宝')) continue;
    if (usedSlots.has(slot)) continue;
    usedSlots.add(slot);

    const curId = slotItemIdOf(slots[slot]);
    const cur = curId ? (bag[curId] as AnyRecord | undefined) : undefined;
    const isDefault = cur?.默认填充 === true;
    const isOurs = cur?.来源 === WARDROBE_SOURCE;
    if (cur && !isDefault && !isOurs) continue;

    const id = `npc_wear_slot_${EQUIP_SLOT_KEYS.indexOf(slot) + 1}`;
    const desc = clothingDescOf(raw, `从${ownerName}的仪容里记下的衣着：${name}。`);
    const prev = bag[id] as AnyRecord | undefined;
    if (!prev || prev.名称 !== name || prev.描述 !== desc) {
      bag[id] = {
        物品ID: id,
        名称: name,
        类型: '装备',
        品质: { quality: '常见', grade: 1 },
        数量: 1,
        描述: desc,
        类别标签: ['装饰'],
        装备部位: slot,
        已装备: true,
        来源: WARDROBE_SOURCE,
      };
      changed = true;
    }
    if (slots[slot] !== id) {
      slots[slot] = id;
      changed = true;
    }
    // 默认行头被真衣服顶掉：它只占格，不进背包，直接删
    if (isDefault && curId && curId !== id) delete bag[curId];
  }

  if (changed) n.装备 = slots;
  return changed;
}

/** 整档扫一遍：每回合指令应用完之后调一次，覆盖 AI 中途直接改槽的情况 */
export function materializeAllNpcEquip(saveData: unknown): number {
  const rel = (saveData as AnyRecord | null)?.社交?.关系;
  if (!rel || typeof rel !== 'object') return 0;
  let touched = 0;
  for (const npc of Object.values(rel as Record<string, unknown>)) {
    const a = materializeNpcEquipItems(npc);
    const b = materializeNpcOutfitFromSplendor(npc);
    if (a || b) touched += 1;
  }
  return touched;
}
