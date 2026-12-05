/**
 * NPC 的默认行头。
 *
 * 正文没写某人穿什么的，上身、下装、足部各塞一件「默认填充」的粗布衣物。
 * 这类物品只占个位置：不进物品栏列表、不参与任何结算（增幅、防御、魅力都不算），
 * 「格子里有东西」与「他穿着衣裳」两件事同时成立，又不会凭空给他加属性。
 *
 * 其它格（内衣、内裤、头面、法宝栏）不补：留空表示此处不展开，不代表没穿。
 * 想给他换装直接往槽里放别的衣物即可，默认件留在背包里但不再显示。
 */
import { normalizeEquipmentSlots } from '@/shared/constants/equipmentSlots';

export interface NpcDefaultPiece {
  slot: string;
  id: string;
  名称: string;
  描述: string;
}

/** 三件一套，ID 固定在 NPC 各自的背包里，互不冲突 */
export const NPC_DEFAULT_PIECES: readonly NpcDefaultPiece[] = [
  { slot: '上身外', id: 'npc_default_top', 名称: '灰布短褐', 描述: '洗得发灰的短褐，袖口磨毛了。' },
  { slot: '下身外', id: 'npc_default_bottom', 名称: '灰布长裤', 描述: '粗布长裤，膝盖处打过补丁。' },
  { slot: '足部', id: 'npc_default_shoes', 名称: '布鞋', 描述: '黑面白底的布鞋，鞋帮已经软塌。' },
];

/** 这一件是不是系统补的默认行头 */
export function isDefaultOutfit(item: unknown): boolean {
  return !!(item && typeof item === 'object' && (item as Record<string, any>).默认填充 === true);
}

/** 造出默认件本身：零增幅、已装备、带标记。形状与 types/game.d.ts 的 EquipmentItem 一致 */
export function defaultPieceItem(piece: NpcDefaultPiece): Record<string, any> {
  return {
    物品ID: piece.id,
    名称: piece.名称,
    类型: '装备',
    品质: { quality: '常见', grade: 1 },
    数量: 1,
    描述: piece.描述,
    类别标签: ['装饰'],
    装备部位: piece.slot,
    已装备: true,
    默认填充: true,
  };
}

/**
 * 给一个 NPC 补上默认行头。
 *
 * 只补空槽，已有东西的一律不动（正文提到衣着时模型写下的就算数）。
 * 返回是否改动过，调用方据此决定要不要回写存档。
 */
export function fillNpcDefaultOutfit(npc: unknown): boolean {
  const n = (npc ?? {}) as Record<string, any>;
  const bag = n.背包;
  if (!bag || typeof bag !== 'object') return false;
  if (!bag.物品 || typeof bag.物品 !== 'object') bag.物品 = {};

  const { slots, changed } = normalizeEquipmentSlots(n.装备, bag);
  let touched = changed;

  for (const piece of NPC_DEFAULT_PIECES) {
    if (slots[piece.slot]) continue;
    if (!bag.物品[piece.id]) bag.物品[piece.id] = defaultPieceItem(piece);
    slots[piece.slot] = piece.id;
    touched = true;
  }

  if (touched) n.装备 = slots;
  return touched;
}
