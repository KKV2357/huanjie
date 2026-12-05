/**
 * NPC 的装备栏。
 *
 * 玩家能替好感度 ≥ 90 的人整装，改动落在 NPC 自己的 背包.物品 与 装备 上，
 * 槽位规则与玩家完全同一套（constants/equipmentSlots）。
 *
 * 与玩家不同的一点：这里不写 NPC 的后天八司。NPC 的九项数据是 npcStatsOf 现算的，
 * 装备的防御值、修炼速度、饰品魅力都由 equipmentAggregate 读出来，
 * 再往 后天八司 里加一遍就成了双份。
 */

import { EQUIP_SLOT_KEYS, normalizeEquipmentSlots, pickSlotFor } from '@/shared/constants/equipmentSlots';

/** 能替人整装的好感度门槛 */
export const NPC_EQUIP_FAVOR = 90;

export interface NpcEquipTarget {
  /** 社交.关系 里的键 */
  id: string;
  name: string;
  favor: number;
}

/** 列出能整装的人：好感度够、又确实存了档的，按好感从高到低 */
export function npcEquipTargets(relationships: unknown): NpcEquipTarget[] {
  const rel = (relationships ?? {}) as Record<string, any>;
  const out: NpcEquipTarget[] = [];
  for (const [id, npc] of Object.entries(rel)) {
    if (!npc || typeof npc !== 'object') continue;
    const favor = Number((npc as any).好感度);
    if (!Number.isFinite(favor) || favor < NPC_EQUIP_FAVOR) continue;
    out.push({ id, name: String((npc as any).名字 || id), favor });
  }
  return out.sort((a, b) => b.favor - a.favor);
}

/** 这个 NPC 的装备栏（收敛成具名槽，读的时候不改存档） */
export function npcEquipSlots(npc: unknown): Record<string, string | null> {
  const n = (npc ?? {}) as Record<string, any>;
  return normalizeEquipmentSlots(n.装备, n.背包).slots;
}

export interface NpcEquipResult {
  ok: boolean;
  message: string;
  slot?: string;
  /** 被换下来的那件（用于提示） */
  replacedName?: string;
}

/**
 * 把一件东西装到 NPC 身上。
 * prefer 是人点的那一格；放不下就往该部位的备用格找，全满就换掉第一个候选格。
 */
export function npcEquip(npc: unknown, item: any, prefer?: string): NpcEquipResult {
  const n = (npc ?? {}) as Record<string, any>;
  const name = String(n.名字 || '此人');
  const bag = n.背包?.物品;
  if (!bag || typeof bag !== 'object') return { ok: false, message: `${name}身上没带东西` };

  const id = String(item?.物品ID ?? '').trim();
  if (!id) return { ok: false, message: '这件东西没有物品ID，装不上' };
  const live = bag[id];
  if (!live || typeof live !== 'object') return { ok: false, message: `${name}身上没有《${item.名称 || id}》` };

  const slots = npcEquipSlots(n);
  // 穿没穿在身上看槽位。背包那个 已装备 会被正文改写、换装、AI 直接改槽弄脏，
  // 拿它挡一道，明明还空着的格也说「已经穿了」
  if (EQUIP_SLOT_KEYS.some((k) => slots[k] === id)) {
    return { ok: false, message: `《${live.名称 || id}》已经穿在${name}身上了` };
  }

  const { slot, replacedId } = pickSlotFor(live, slots, prefer);
  if (!slot) return { ok: false, message: `没有能放《${live.名称 || id}》的格子` };

  let replacedName = '';
  if (replacedId && bag[replacedId]) {
    replacedName = String(bag[replacedId].名称 || replacedId);
    if (bag[replacedId].默认填充 === true) {
      // 默认行头是系统给他穿的，被顶掉就消失，不进背包
      delete bag[replacedId];
      replacedName = '';
    } else {
      bag[replacedId] = { ...bag[replacedId], 已装备: false };
    }
  }
  slots[slot] = id;
  bag[id] = { ...live, 已装备: true };
  n.装备 = slots;
  return { ok: true, message: '已装备', slot, replacedName };
}

/** 从 NPC 身上卸下一件 */
export function npcUnequip(npc: unknown, itemId: string): NpcEquipResult {
  const n = (npc ?? {}) as Record<string, any>;
  const name = String(n.名字 || '此人');
  const bag = n.背包?.物品;
  if (!bag || typeof bag !== 'object') return { ok: false, message: `${name}身上没带东西` };

  const slots = npcEquipSlots(n);
  const slot = EQUIP_SLOT_KEYS.find((k) => slots[k] === itemId);
  if (!slot) return { ok: false, message: '这件东西没穿在身上' };

  slots[slot] = null;
  if (bag[itemId]) bag[itemId] = { ...bag[itemId], 已装备: false };
  n.装备 = slots;
  return { ok: true, message: '已卸下', slot };
}
