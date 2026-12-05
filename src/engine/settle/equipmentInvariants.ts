/**
 * 装备栏不变量检查。
 *
 * 参考的万象 App 有一层 `core/invariants.dart`：每次写操作之后检查「数据还说得通吗」，
 * 不通就修，而不是等到界面空白、防御算不出来再去猜。这边之前没有这一层，
 * 于是出现过的场面是：槽里写着 `上身外: "黑色风衣"`（背包里没有这件）、
 * 同一件衣服占了两个格子、装备被删了槽位还挂着 —— 结算读不到东西，面板也不报错。
 *
 * 这里锁六条不变量（都能修）：
 *   1. 槽位指向的物品必须存在（dangling）
 *   2. 槽位与物品部位必须相容（mismatch）—— 相容性用 constants/equipmentSlots 的 canPlaceAt
 *   3. 同一件东西不能同时占两个格子（duplicate）
 *   4. 存进装备栏的必须是 `类型: 装备`（not-equipment）
 *   5. 数量必须是正整数（quantity）
 *   6. 背包键与 `物品ID` 必须一致（id-key）
 * 两条只报不修（改了会牵动设计数据或结算口径）：
 *   7. 系统默认行头不该带增幅（default-bonus）—— 结算已排除，报出来是为了发现造数据时的错
 *   8. `已装备: true` 但不在任何槽里（stale-flag）—— 这个会修，标记改成 false
 *
 * 全程幂等：修完再跑一遍不该再有可修的项。
 */

import {
  canPlaceAt,
  candidateSlotsFor,
  equipSlotMeta,
  normalizeSlotKey,
  pickSlotFor,
  slotItemIdOf,
} from '@/shared/constants/equipmentSlots';

export type EquipIssueCode =
  | 'dangling'
  | 'mismatch'
  | 'duplicate'
  | 'not-equipment'
  | 'quantity'
  | 'id-key'
  | 'stale-flag'
  | 'default-bonus'
  | 'slot-alias';

export interface EquipInvariantIssue {
  /** '角色' 或 NPC 名字 */
  owner: string;
  code: EquipIssueCode;
  detail: string;
  /** 本项是否已被修好 */
  fixed: boolean;
}

export interface EquipInvariantResult {
  issues: EquipInvariantIssue[];
  repaired: number;
}

type AnyRecord = Record<string, any>;

function numberOk(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function hasBonusBlocks(item: AnyRecord): boolean {
  return ['装备增幅', '法宝增幅', '装饰增幅'].some(
    (k) => item[k] && typeof item[k] === 'object' && Object.keys(item[k] as object).length > 0,
  );
}

function holdersOf(saveData: unknown): Array<{ label: string; holder: AnyRecord }> {
  const save = saveData as AnyRecord | null;
  if (!save || typeof save !== 'object') return [];
  const out: Array<{ label: string; holder: AnyRecord }> = [];
  if (save.角色 && typeof save.角色 === 'object') out.push({ label: '角色', holder: save.角色 as AnyRecord });
  const rel = save.社交?.关系;
  if (rel && typeof rel === 'object') {
    for (const [name, npc] of Object.entries(rel as Record<string, unknown>)) {
      if (npc && typeof npc === 'object') out.push({ label: String((npc as AnyRecord).名字 || name), holder: npc as AnyRecord });
    }
  }
  return out;
}

function inspectOne(
  label: string,
  holder: AnyRecord,
  repair: boolean,
  issues: EquipInvariantIssue[],
): number {
  let fixedCount = 0;
  const note = (code: EquipIssueCode, detail: string, fixed: boolean) => {
    issues.push({ owner: label, code, detail, fixed });
    if (fixed) fixedCount += 1;
  };

  const bag = holder.背包?.物品;
  const hasBag = !!bag && typeof bag === 'object' && !Array.isArray(bag);
  let slots = holder.装备;
  const hasSlots = !!slots && typeof slots === 'object' && !Array.isArray(slots);
  if (!hasSlots && !hasBag) return 0;
  if (!hasBag) {
    // 有槽位却没有背包：整段无解，只报不修
    if (hasSlots && Object.values(slots as AnyRecord).some((v) => slotItemIdOf(v))) {
      note('dangling', '装备栏有内容但背包结构缺失，无法校验槽位指向', false);
    }
    return fixedCount;
  }
  const bagRec = bag as AnyRecord;
  if (!hasSlots) return fixedCount;
  slots = slots as AnyRecord;

  // 0) 槽名归一：老别名（外袍、上衣、下装）收敛到具名槽
  for (const key of Object.keys(slots as AnyRecord)) {
    const norm = normalizeSlotKey(key);
    if (norm === key) continue;
    if (equipSlotMeta(norm)) {
      if (repair) {
        if (!(slots as AnyRecord)[norm]) (slots as AnyRecord)[norm] = (slots as AnyRecord)[key];
        delete (slots as AnyRecord)[key];
      }
      note('slot-alias', `槽名「${key}」不是具名槽，已归一到「${norm}」`, repair);
    }
  }

  // 1) 槽位 → 物品必须存在；2) 部位相容；3) 不重复；4) 类型必须是装备
  const seen = new Set<string>();
  for (const rawKey of Object.keys(slots as AnyRecord)) {
    const slot = normalizeSlotKey(rawKey);
    const meta = equipSlotMeta(slot);
    if (!meta) continue;
    const id = slotItemIdOf((slots as AnyRecord)[rawKey]);
    if (!id) continue;

    const item = bagRec[id];
    if (!item || typeof item !== 'object') {
      if (repair) delete (slots as AnyRecord)[rawKey];
      note('dangling', `${slot} 指向的物品「${id}」不在背包里`, repair);
      continue;
    }
    const rec = item as AnyRecord;

    if (seen.has(id)) {
      if (repair) delete (slots as AnyRecord)[rawKey];
      note('duplicate', `「${rec.名称 || id}」同时占了多个槽，${slot} 这一格已清空`, repair);
      continue;
    }
    seen.add(id);

    if (rec.类型 !== '装备') {
      if (repair) {
        delete (slots as AnyRecord)[rawKey];
        if (rec.已装备 === true) rec.已装备 = false;
      }
      note('not-equipment', `${slot} 里放的是「${rec.名称 || id}」（类型 ${rec.类型 || '未写'}），已退回背包`, repair);
      continue;
    }

    if (!canPlaceAt(rec, meta.key)) {
      if (repair) {
        delete (slots as AnyRecord)[rawKey];
        const candidates = candidateSlotsFor(rec).filter((k) => canPlaceAt(rec, k));
        const empty = candidates.find((k) => !slotItemIdOf((slots as AnyRecord)[k]));
        if (empty) {
          (slots as AnyRecord)[empty] = id;
          rec.已装备 = true;
        } else if (rec.已装备 === true) {
          rec.已装备 = false;
        }
      }
      note('mismatch', `「${rec.名称 || id}」不该放在 ${slot}（物品部位：${rec.装备部位 || '未写'}）`, repair);
    }
  }

  // 5) / 6) / 7) / 8) 背包侧
  const wornIds = new Set(
    Object.values(slots as AnyRecord).map((v) => slotItemIdOf(v)).filter(Boolean),
  );
  // 具名槽里一件都没填、却还有 装备1-6 这类匿名槽装着东西 = 老档。那种档里 `已装备`
  // 是唯一线索，normalizeEquipmentSlots 正要靠它把东西放回身上；这时候把标记清掉，
  // 老档的衣裳就永远回不去了。所以那种情况只报不修。
  const namedFilled = Object.keys(slots as AnyRecord).some(
    (k) => !!equipSlotMeta(normalizeSlotKey(k)) && !!slotItemIdOf((slots as AnyRecord)[k]),
  );
  const legacyFilled = Object.keys(slots as AnyRecord).some(
    (k) => !equipSlotMeta(normalizeSlotKey(k)) && !!slotItemIdOf((slots as AnyRecord)[k]),
  );
  const flagIsOnlySignal = !namedFilled && legacyFilled;
  for (const [key, rawItem] of Object.entries(bagRec)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const rec = rawItem as AnyRecord;

    if (!numberOk(rec.数量)) {
      if (repair) rec.数量 = 1;
      note('quantity', `「${rec.名称 || key}」数量异常（${String(rec.数量)}），已归一为 1`, repair);
    }

    const declaredId = typeof rec.物品ID === 'string' ? rec.物品ID.trim() : '';
    if (declaredId && declaredId !== key) {
      if (repair) rec.物品ID = key;
      note('id-key', `背包键「${key}」与物品ID「${declaredId}」不一致，已以键为准`, repair);
    }

    if (rec.默认填充 === true && hasBonusBlocks(rec)) {
      note('default-bonus', `系统默认行头「${rec.名称 || key}」带了增幅块（不参与结算，但造数据时不该有）`, false);
    }

    if (rec.类型 === '装备' && rec.已装备 === true && !wornIds.has(key)) {
      if (repair && !flagIsOnlySignal) rec.已装备 = false;
      note(
        'stale-flag',
        flagIsOnlySignal
          ? `「${rec.名称 || key}」标着已装备但具名槽是空的（老档：留给存量迁移按标记放回身上）`
          : `「${rec.名称 || key}」标着已装备但不在任何槽里，标记已清`,
        repair && !flagIsOnlySignal,
      );
    }
  }

  return fixedCount;
}

/**
 * 跑一遍不变量。默认修（`repair` 不传即为 true）。
 * 调用点：每回合指令应用之后，紧跟 materializeAllNpcEquip。
 */
export function checkEquipmentInvariants(
  saveData: unknown,
  opts: { repair?: boolean } = {},
): EquipInvariantResult {
  const repair = opts.repair !== false;
  const issues: EquipInvariantIssue[] = [];
  let repaired = 0;
  for (const { label, holder } of holdersOf(saveData)) {
    repaired += inspectOne(label, holder, repair, issues);
  }
  return { issues, repaired };
}

/** 只读一遍，给面板/测试用 */
export function auditEquipmentInvariants(saveData: unknown): EquipInvariantIssue[] {
  return checkEquipmentInvariants(saveData, { repair: false }).issues;
}

/** 挑出「槽位指向空气」的那几格，补录流程按这个名单干活 */
export function danglingSlotsOf(saveData: unknown): Array<{ owner: string; slot: string; value: string }> {
  const out: Array<{ owner: string; slot: string; value: string }> = [];
  for (const { label, holder } of holdersOf(saveData)) {
    const bag = holder.背包?.物品;
    const slots = holder.装备;
    if (!slots || typeof slots !== 'object' || Array.isArray(slots)) continue;
    for (const [key, value] of Object.entries(slots as AnyRecord)) {
      const slot = normalizeSlotKey(key);
      if (!equipSlotMeta(slot)) continue;
      const id = slotItemIdOf(value);
      if (!id) continue;
      const exists = bag && typeof bag === 'object' && (bag as AnyRecord)[id];
      if (!exists) out.push({ owner: label, slot, value: id });
    }
  }
  return out;
}

/** 槽位里实际穿着的那件（ID 与物品），给履历/审计复用 */
export function wornItemsOf(holder: unknown): Array<{ slot: string; id: string; item: AnyRecord | null }> {
  const h = (holder ?? {}) as AnyRecord;
  const bag = h.背包?.物品;
  const slots = h.装备;
  const out: Array<{ slot: string; id: string; item: AnyRecord | null }> = [];
  if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return out;
  for (const [key, value] of Object.entries(slots as AnyRecord)) {
    const slot = normalizeSlotKey(key);
    if (!equipSlotMeta(slot)) continue;
    const id = slotItemIdOf(value);
    if (!id) continue;
    const item = bag && typeof bag === 'object' ? ((bag as AnyRecord)[id] ?? null) : null;
    out.push({ slot, id, item });
  }
  return out;
}

/** 给一件东西找个空位（不写数据，只算），审计补录时用 */
export function freeSlotFor(item: AnyRecord, holder: unknown): string {
  const slots = ((holder ?? {}) as AnyRecord).装备;
  const slotsRec = slots && typeof slots === 'object' && !Array.isArray(slots) ? (slots as AnyRecord) : {};
  const picked = pickSlotFor(item, slotsRec);
  if (!picked.slot) return '';
  if (slotItemIdOf(slotsRec[picked.slot])) return '';
  return picked.slot;
}
