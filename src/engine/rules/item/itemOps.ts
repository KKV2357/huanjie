/**
 * 高层物品操作：give / equip / unequip。
 *
 * 为什么要有这一层：
 *   底层只有 set/add/push，写一件衣服要「先造物品对象 → 占背包格 → 占装备槽」三步，
 *   模型只会做前两步（甚至只做第 0 步：写在正文里）。参考的万象 App 用的是
 *   `OpRegistry` + `giveNpcItem / equip` 这类**语义级操作**，由程序负责 ID、背包、槽位，
 *   模型只需要说「谁拿到了什么」。
 *
 * 这里做同样的事，但**不改动执行层**：在指令预处理阶段把高层操作展开成现有的底层 set，
 * 好处是老逻辑（校验、排序、回溯、修复、日志）全部原样复用，旧指令写法也照旧能跑。
 *
 * 三个操作（中英文都收，大小写不敏感）：
 *
 *   { "action": "give",     "key": "社交.关系.林晚", "value": { "名称": "黑色风衣", "装备部位": "外套" } }
 *   { "action": "give",     "key": "角色", "value": { "类型": "装备", "品质": "精良", "部位": "左手", "意向": "护腕" } }
 *   { "action": "equip",    "key": "社交.关系.林晚", "value": "黑色风衣" }
 *   { "action": "unequip",  "key": "角色",           "value": "上身外" }
 *
 * - 第二条是「只给意图」的写法：没有 `名称` 时交给 utils/itemGenerator 按表补全，
 *   增幅数值一律由程序取，模型不再自己编。这类物品不会顺手穿上（穿脱归玩家）。
 *
 * - key 认 `角色` / `社交.关系.X`，也容忍 `角色.背包` `角色.装备.上身外` 这类带后缀的写法；
 * - give 的 value 可以是单件、数组、`{物品ID: 物品}` 整包、或者干脆一个物品名；
 * - 一件物品只要写了 `装备部位`（或 `槽位` / `装备`：槽名），give 就顺手占上槽位；
 * - equip 找不到那件东西时**顺手把它造进背包**并标好部位，不会让槽位指向空气；
 * - unequip 的 value 可以给物品ID、物品名，也可以直接给槽名。
 */

import {
  canPlaceAt,
  equipSlotMeta,
  normalizeSlotKey,
  pickSlotFor,
  slotItemIdOf,
  slotOfItem,
} from '@/shared/constants/equipmentSlots';
import { repairItemValue } from '@/engine/rules/item/itemCommands';
import { generateItemFromSpec, isItemSpec, itemGenSummary } from '@/engine/rules/item/itemGenerator';

export interface ItemOpCommand {
  action: string;
  key: string;
  value?: unknown;
}

/** 同一批指令里的上下文：saveData 用来解析已有的东西，pending 记住刚 give 出去还没落库的 */
export interface ItemOpContext {
  saveData?: unknown;
  pending: Map<string, Array<{ id: string; name: string; item: Record<string, any> }>>;
  /** 本批里由装备生成器补出来的东西（一行一件），给本回合回执用 */
  generated: string[];
}

export function createItemOpContext(saveData?: unknown): ItemOpContext {
  return { saveData: saveData ?? null, pending: new Map(), generated: [] };
}

const GIVE_ACTIONS = new Set(['give', '获得', '给', '给予', '赐予', '交给']);
const EQUIP_ACTIONS = new Set(['equip', '装备', '装备上', '穿上', '戴上', '披上', '穿戴']);
const UNEQUIP_ACTIONS = new Set(['unequip', '卸下', '脱下', '除下', '摘掉']);

export interface ItemOwnerRef {
  /** 写指令用的前缀：'角色' 或 '社交.关系.林晚' */
  base: string;
  /** 给人看的名字 */
  label: string;
  isPlayer: boolean;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

/** `角色` / `角色.背包.物品` / `社交.关系.X.装备` → 拥有者 */
export function resolveItemOwner(key: unknown): ItemOwnerRef | null {
  const raw = str(key);
  if (!raw) return null;
  let clean = raw;
  // 反复剥后缀：背包 / 背包.物品 / 装备 / 物品
  for (let i = 0; i < 3; i += 1) {
    const next = clean.replace(/\.(背包|装备|物品|物品栏)$/, '');
    if (next === clean) break;
    clean = next;
  }
  if (clean === '角色' || clean === '我' || clean === '玩家' || clean === '自己') {
    return { base: '角色', label: '角色', isPlayer: true };
  }
  const npc = /^社交\.关系\.([^.]+)$/.exec(clean);
  if (npc) return { base: clean, label: npc[1], isPlayer: false };
  const short = /^(?:NPC|npc)[.:：](.+)$/.exec(clean);
  if (short) return { base: `社交.关系.${short[1].trim()}`, label: short[1].trim(), isPlayer: false };
  return null;
}

/** key 里若已经带了槽名（`角色.装备.上身外`），当成玩家点的那一格 */
function slotHintOf(key: unknown): string {
  const raw = str(key);
  const m = /\.装备\.([^.]+)$/.exec(raw);
  if (!m) return '';
  const norm = normalizeSlotKey(m[1]);
  return equipSlotMeta(norm) ? norm : '';
}

/** value 里声明的槽位：`装备部位` / `部位` / `槽位` / `装备`: 槽名 或 true */
function declaredSlotOf(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const o = raw as Record<string, unknown>;
  for (const field of ['装备部位', '部位', '槽位', '装备栏', 'slot']) {
    const v = o[field];
    if (typeof v === 'string' && v.trim()) {
      const norm = normalizeSlotKey(v);
      if (equipSlotMeta(norm)) return norm;
    }
    if (Array.isArray(v)) {
      for (const k of v) {
        const norm = normalizeSlotKey(k);
        if (equipSlotMeta(norm)) return norm;
      }
    }
  }
  // 「装备: true」这种只表态不指位的写法，交给 slotOfItem 去推
  return '';
}

function bagOf(saveData: unknown, ownerBase: string): Record<string, any> | null {
  const save = saveData as Record<string, any> | null;
  if (!save || typeof save !== 'object') return null;
  const holder = ownerBase === '角色'
    ? save.角色
    : (save.社交?.关系 ?? {})[ownerBase.slice('社交.关系.'.length)];
  const bag = holder?.背包?.物品;
  return bag && typeof bag === 'object' && !Array.isArray(bag) ? (bag as Record<string, any>) : null;
}

function equipmentOf(saveData: unknown, ownerBase: string): Record<string, any> {
  const save = saveData as Record<string, any> | null;
  if (!save || typeof save !== 'object') return {};
  const holder = ownerBase === '角色'
    ? save.角色
    : (save.社交?.关系 ?? {})[ownerBase.slice('社交.关系.'.length)];
  const eq = holder?.装备;
  return eq && typeof eq === 'object' && !Array.isArray(eq) ? (eq as Record<string, any>) : {};
}

/** 把 value 摊成一件件待补全的物品 */
function itemListOf(value: unknown): unknown[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object') return [];
  const o = value as Record<string, unknown>;
  for (const key of ['名称', 'name', '物品名', '物品ID', 'id']) {
    if (str(o[key])) return [value];
  }
  if (Array.isArray(o.物品)) return o.物品;
  if (o.物品 != null) return [o.物品];
  const values = Object.values(o);
  if (values.length && values.every((v) => v && typeof v === 'object' && !Array.isArray(v))) return values;
  return [value];
}

function pendingOf(ctx: ItemOpContext, ownerBase: string) {
  let list = ctx.pending.get(ownerBase);
  if (!list) {
    list = [];
    ctx.pending.set(ownerBase, list);
  }
  return list;
}

/** 在（本批刚给出去的 + 存档里的）行囊里，按 ID 或名字找一件东西 */
function findItem(
  ctx: ItemOpContext,
  ownerBase: string,
  ref: unknown,
): { id: string; item: Record<string, any> } | null {
  const refObj = ref && typeof ref === 'object' && !Array.isArray(ref) ? (ref as Record<string, any>) : {};
  const id = str(refObj.物品ID) || str(refObj.id);
  const name = typeof ref === 'string' ? str(ref) : str(refObj.名称) || str(refObj.name) || str(refObj.物品名);

  for (const entry of ctx.pending.get(ownerBase) ?? []) {
    if (id && entry.id === id) return { id: entry.id, item: entry.item };
    if (name && entry.name === name) return { id: entry.id, item: entry.item };
  }

  const bag = bagOf(ctx.saveData, ownerBase);
  if (!bag) return null;
  if (id && bag[id] && typeof bag[id] === 'object') return { id, item: bag[id] as Record<string, any> };
  for (const [key, item] of Object.entries(bag)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, any>;
    if (id && str(rec.物品ID) === id) return { id: str(rec.物品ID) || key, item: rec };
    if (name && str(rec.名称) === name) return { id: str(rec.物品ID) || key, item: rec };
  }
  return null;
}

function newItemId(): string {
  return `item_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * 把一条高层物品操作展开成底层 set。
 * 返回 null 表示「这条不归我管」（action 不认识 / key 不是某个人的行囊）。
 */
export function expandHighLevelItemOp(cmd: unknown, ctx: ItemOpContext): ItemOpCommand[] | null {
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return null;
  const raw = cmd as Record<string, unknown>;
  const action = str(raw.action).toLowerCase();
  if (!GIVE_ACTIONS.has(action) && !EQUIP_ACTIONS.has(action) && !UNEQUIP_ACTIONS.has(action)) return null;

  const owner = resolveItemOwner(raw.key);
  if (!owner) return null;
  const hintSlot = slotHintOf(raw.key);

  // ─── 给东西 ───
  if (GIVE_ACTIONS.has(action)) {
    const out: ItemOpCommand[] = [];
    for (const rawItem of itemListOf(raw.value)) {
      // 只给了意图（类型 / 品质 / 部位 / 意向）没有名字的，先由生成器补成一件完整物品。
      // 数值一律从表里取，模型不再自编增幅 —— 这是同名不同强度那个老问题的闸门。
      const specOnly = isItemSpec(rawItem);
      let source: unknown = rawItem;
      if (specOnly) {
        const spec = rawItem as Record<string, unknown>;
        const gen = generateItemFromSpec({
          ...spec,
          // 世界基调取存档里的那一份，材质词池才不会串味（现代世界别出寒玉）
          世界基调: (ctx.saveData as Record<string, any> | null)?.世界 ?? spec.世界基调,
        });
        if (!gen) continue;
        source = gen.item;
        ctx.generated.push(itemGenSummary(gen));
      }
      const fixed = repairItemValue(source, null);
      if (!fixed) continue;
      const item = fixed.value as Record<string, any>;
      // spec 里的「部位」说的是「这是件戴手上的东西」，不是「现在就穿上」：
      // 穿戴仍由玩家手动点（或者另给一条 equip），生成器不该替玩家做这个决定。
      const wanted = specOnly ? hintSlot : declaredSlotOf(rawItem) || hintSlot;
      const slot = wanted && canPlaceAt(item, wanted) ? wanted : '';
      if (slot) {
        item.装备部位 = slot;
        item.已装备 = true;
      } else {
        // 没说要穿，也把推出来的部位记上：以后想穿不用再猜一遍
        const guess = slotOfItem(item);
        if (guess && !item.装备部位) item.装备部位 = guess;
      }
      const id = str(item.物品ID) || newItemId();
      item.物品ID = id;
      out.push({ action: 'set', key: `${owner.base}.背包.物品.${id}`, value: item });
      if (slot) out.push({ action: 'set', key: `${owner.base}.装备.${slot}`, value: id });
      pendingOf(ctx, owner.base).push({ id, name: str(item.名称), item });
    }
    return out.length ? out : null;
  }

  // ─── 穿上 ───
  if (EQUIP_ACTIONS.has(action)) {
    const refObj = raw.value && typeof raw.value === 'object' && !Array.isArray(raw.value)
      ? (raw.value as Record<string, any>)
      : {};
    const found = findItem(ctx, owner.base, raw.value);
    // 槽位优先序：key 里点的格 → value 里写的部位 → 物品自己的部位 → 空位推断
    let slot = hintSlot || declaredSlotOf(raw.value);
    const probeItem = found?.item ?? (typeof raw.value === 'string' ? { 名称: raw.value } : refObj);
    if (!slot) slot = slotOfItem(probeItem);
    if (!slot && probeItem && typeof probeItem === 'object') {
      const picked = pickSlotFor(probeItem, equipmentOf(ctx.saveData, owner.base));
      slot = picked.slot ?? '';
    }
    if (!slot) return null;

    const out: ItemOpCommand[] = [];
    if (found) {
      if (str(found.item.装备部位) !== slot) {
        out.push({ action: 'set', key: `${owner.base}.背包.物品.${found.id}.装备部位`, value: slot });
      }
      out.push({ action: 'set', key: `${owner.base}.背包.物品.${found.id}.已装备`, value: true });
      out.push({ action: 'set', key: `${owner.base}.装备.${slot}`, value: found.id });
      return out;
    }

    // 行囊里没有：连东西一起补上，别让槽位指向一个不存在的 ID
    const fixed = repairItemValue(probeItem, null);
    if (!fixed) return null;
    const item = fixed.value as Record<string, any>;
    item.装备部位 = slot;
    item.已装备 = true;
    const id = str(item.物品ID) || newItemId();
    item.物品ID = id;
    pendingOf(ctx, owner.base).push({ id, name: str(item.名称), item });
    out.push({ action: 'set', key: `${owner.base}.背包.物品.${id}`, value: item });
    out.push({ action: 'set', key: `${owner.base}.装备.${slot}`, value: id });
    return out;
  }

  // ─── 脱下 ───
  const ref = raw.value;
  const refObj = ref && typeof ref === 'object' && !Array.isArray(ref) ? (ref as Record<string, any>) : {};
  const slots = equipmentOf(ctx.saveData, owner.base);
  const bag = bagOf(ctx.saveData, owner.base) ?? {};
  const refId = str(refObj.物品ID) || str(refObj.id);
  const refName = typeof ref === 'string' ? str(ref) : str(refObj.名称) || str(refObj.name);

  let slot = hintSlot || declaredSlotOf(ref);
  if (!slot && typeof ref === 'string') {
    const direct = normalizeSlotKey(ref);
    if (equipSlotMeta(direct)) slot = direct;
  }
  if (!slot && refId) {
    slot = Object.keys(slots).find((k) => slotItemIdOf(slots[k]) === refId) ?? '';
  }
  if (!slot && refName) {
    slot = Object.keys(slots).find((k) => {
      const id = slotItemIdOf(slots[k]);
      return !!id && str(bag[id]?.名称) === refName;
    }) ?? '';
  }
  if (!slot) return null;

  const out: ItemOpCommand[] = [{ action: 'set', key: `${owner.base}.装备.${slot}`, value: null }];
  const wornId = slotItemIdOf(slots[slot]);
  if (wornId && bag[wornId]) {
    out.push({ action: 'set', key: `${owner.base}.背包.物品.${wornId}.已装备`, value: false });
  }
  return out;
}
