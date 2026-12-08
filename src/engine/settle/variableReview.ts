/**
 * 回合后变量一致性审查
 *
 * 借鉴点：MoRanJiangHu 把「正文说了什么」和「存档改了什么」当两件事分开对账，
 * 并且规定审查只能产出**受限的指令**（只动指定字段、只能先腾空再落位）。
 * 幻界原先没有这一步：AI 写了「解下腰间玉佩递给对方」，但装备槽没动、
 * 背包也没加，只能等玩家自己发现，或者由「物品审计」在正文层猜。
 *
 * 这个模块只做**代码能确定**的那一半（不花 API）：
 *   1. 槽里指向的物品在背包里不存在（悬空引用）
 *   2. 同一件物品同时占两个槽（重复占用）
 *   3. 物品与槽位不兼容（把玉冠塞进左手）
 *   4. 背包「已装备」标记与槽位脱节
 *   5. 数量异常（负数 / 非数字 / 为 0 却标着已装备）
 *   6. 旧版 6 个匿名槽还有残留（该走迁移）
 *
 * 模型能看出来的那一半（正文写了得失、状态没落地）交给 variableReviewAI.ts，
 * 走 variableReview 链路提示词，产出同样格式的建议，同样要过这里的校验才能落库。
 *
 * 落库前一律经过 validateReviewCommands：只允许 set、只允许动装备槽与「已装备」标记、
 * 落位前必须腾空、引用的物品必须真在背包里。AI 建议和代码建议走同一道闸。
 */

import {
  EQUIP_SLOT_KEYS,
  LEGACY_SLOT_KEYS,
  canPlaceAt,
  candidateSlotsFor,
  equipSlotMeta,
  normalizeSlotKey,
  slotItemIdOf,
  slotOfItem,
} from '@/shared/constants/equipmentSlots';

export type ReviewSeverity = 'error' | 'warn' | 'info';

/** 只支持 set —— 审查不负责新增、删除、重命名 */
export interface ReviewCommand {
  action: 'set';
  key: string;
  value: string | number | boolean | null;
}

export interface ReviewIssue {
  id: string;
  severity: ReviewSeverity;
  code: string;
  /** 归属：主角 或 某个 NPC */
  subjectKind: 'player' | 'npc';
  subject: string;
  slot?: string;
  title: string;
  detail: string;
  /** 正文依据（AI 链路才有） */
  evidence?: string;
  /** 能不能一键修（命令齐全且已通过校验） */
  autoFix: boolean;
  /** 需要人工确认（知道不对，但不知道该改成什么） */
  needsConfirm: boolean;
  commands: ReviewCommand[];
  /** 建议的落地路径，面板直接展示 */
  keyPath?: string;
}

export interface ReviewCounts {
  error: number;
  warn: number;
  info: number;
}

export interface ReviewReport {
  scannedAt: string;
  issues: ReviewIssue[];
  counts: ReviewCounts;
  autoFixable: number;
  needsConfirm: number;
  subjects: number;
  slots: number;
  items: number;
  /** 状态不像一份可用存档时的提示 */
  warnings: string[];
}

export interface ReviewSubjectView {
  kind: 'player' | 'npc';
  name: string;
  equipment: Record<string, unknown>;
  inventory: Record<string, unknown>;
  /** 该归属在状态里的键前缀，生成指令时用 */
  keyPrefix: string;
}

const SEVERITY_ORDER: Record<ReviewSeverity, number> = { error: 0, warn: 1, info: 2 };

function isNamedSlot(key: string): boolean {
  return (EQUIP_SLOT_KEYS as readonly string[]).includes(key);
}

function bagOf(inventory: unknown): Record<string, any> {
  const inv = (inventory ?? {}) as Record<string, any>;
  const items = inv.物品;
  return items && typeof items === 'object' ? (items as Record<string, any>) : {};
}

function itemsOfSub(equipment: unknown): Array<{ slot: string; id: string }> {
  const out: Array<{ slot: string; id: string }> = [];
  if (!equipment || typeof equipment !== 'object') return out;
  for (const [slot, value] of Object.entries(equipment as Record<string, unknown>)) {
    if (!isNamedSlot(slot)) continue;
    const id = slotItemIdOf(value);
    if (id) out.push({ slot, id });
  }
  return out;
}

/** 把「角色 + 社交.关系」摊平成审查用的归属列表 */
export function collectReviewSubjects(state: unknown): ReviewSubjectView[] {
  const root = (state ?? {}) as Record<string, any>;
  const subjects: ReviewSubjectView[] = [];
  const player = root.角色;
  if (player && typeof player === 'object') {
    subjects.push({
      kind: 'player',
      name: String(player.名字 ?? player.姓名 ?? '主角'),
      equipment: (player.装备 ?? {}) as Record<string, unknown>,
      inventory: (player.背包 ?? {}) as Record<string, unknown>,
      keyPrefix: '角色',
    });
  }
  const rel = root.社交?.关系;
  if (rel && typeof rel === 'object') {
    for (const [key, raw] of Object.entries(rel as Record<string, unknown>)) {
      const npc = (raw ?? {}) as Record<string, any>;
      if (!npc || typeof npc !== 'object') continue;
      const name = String(npc.名字 || key);
      // 名字里带点号会让「社交.关系.{名}.装备.X」这类路径歧义，这种人物只审不修
      subjects.push({
        kind: 'npc',
        name,
        equipment: (npc.装备 ?? {}) as Record<string, unknown>,
        inventory: (npc.背包 ?? {}) as Record<string, unknown>,
        keyPrefix: `社交.关系.${key}`,
      });
    }
  }
  return subjects;
}

function makeIssueId(code: string, subject: ReviewSubjectView, extra = ''): string {
  return `${subject.kind}:${subject.name}:${code}${extra ? `:${extra}` : ''}`;
}

/** 单条归属的确定性检查 */
function reviewSubject(subject: ReviewSubjectView): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const bag = bagOf(subject.inventory);
  const slots = itemsOfSub(subject.equipment);
  const occupied = new Set(slots.map((s) => s.slot));
  const pathable = !subject.name.includes('.');

  // 1. 悬空引用：槽里的 ID 在背包里没有
  for (const { slot, id } of slots) {
    if (bag[id]) continue;
    issues.push({
      id: makeIssueId('dangling', subject, slot),
      severity: 'error',
      code: 'dangling',
      subjectKind: subject.kind,
      subject: subject.name,
      slot,
      title: `${slot}槽指向了背包里没有的东西`,
      detail: `槽里存的是「${id}」，但${subject.name}的背包里没有这件物品。这件装备的增幅还在照算，等于凭空多了一身属性。`,
      autoFix: pathable,
      needsConfirm: !pathable,
      keyPath: `${subject.keyPrefix}.装备.${slot}`,
      commands: pathable ? [{ action: 'set', key: `${subject.keyPrefix}.装备.${slot}`, value: null }] : [],
    });
  }

  // 2. 重复占用：同一件物品占了两格以上
  const byId = new Map<string, string[]>();
  for (const { slot, id } of slots) {
    byId.set(id, [...(byId.get(id) || []), slot]);
  }
  for (const [id, list] of byId) {
    if (list.length < 2) continue;
    // 保留槽位表里靠前的那格，其余腾空
    const ordered = [...list].sort(
      (a, b) => (EQUIP_SLOT_KEYS as readonly string[]).indexOf(a) - (EQUIP_SLOT_KEYS as readonly string[]).indexOf(b),
    );
    const keep = ordered[0];
    const drop = ordered.slice(1);
    issues.push({
      id: makeIssueId('duplicate', subject, id),
      severity: 'error',
      code: 'duplicate',
      subjectKind: subject.kind,
      subject: subject.name,
      slot: keep,
      title: `同一件物品占了 ${list.length} 个槽`,
      detail: `「${bag[id]?.名称 || id}」同时挂在 ${list.join(' / ')}，属性会被重复结算。建议保留 ${keep}，其余清空。`,
      autoFix: pathable,
      needsConfirm: !pathable,
      commands: pathable
        ? drop.map((slot) => ({ action: 'set' as const, key: `${subject.keyPrefix}.装备.${slot}`, value: null }))
        : [],
    });
  }

  // 3. 槽位不兼容：物品标签与槽不符
  for (const { slot, id } of slots) {
    const item = bag[id];
    if (!item) continue;
    if (canPlaceAt(item, slot)) continue;
    const own = slotOfItem(item);
    const candidates = candidateSlotsFor(item).filter((c) => !occupied.has(c));
    const target = candidates[0];
    const commands: ReviewCommand[] = [];
    if (pathable && target) {
      commands.push({ action: 'set', key: `${subject.keyPrefix}.装备.${target}`, value: id });
      commands.push({ action: 'set', key: `${subject.keyPrefix}.装备.${slot}`, value: null });
    }
    issues.push({
      id: makeIssueId('slot-mismatch', subject, slot),
      severity: 'warn',
      code: 'slot-mismatch',
      subjectKind: subject.kind,
      subject: subject.name,
      slot,
      title: `「${item.名称 || id}」不该放在 ${slot}`,
      detail: own
        ? `这件物品的穿戴部位是 ${own}，放 ${slot} 加成会算错。${target ? `建议移到 ${target}。` : '没有空着的合适槽位，需要先腾一格。'}`
        : `这件物品看不出该穿哪里，放在 ${slot} 只在槽位表里占位，不产生正确加成。${target ? `可先移到 ${target}。` : ''}`,
      autoFix: commands.length > 0,
      needsConfirm: commands.length === 0,
      keyPath: `${subject.keyPrefix}.装备.${slot}`,
      commands,
    });
  }

  // 4/5. 背包标记与数量
  const equippedIds = new Set(slots.map((s) => s.id));
  for (const [id, raw] of Object.entries(bag)) {
    const item = (raw ?? {}) as Record<string, any>;
    if (!item || typeof item !== 'object') continue;
    const qty = Number(item.数量);
    const flag = item.已装备 === true;

    if (!Number.isFinite(qty) || qty < 0) {
      issues.push({
        id: makeIssueId('bad-qty', subject, id),
        severity: 'warn',
        code: 'bad-qty',
        subjectKind: subject.kind,
        subject: subject.name,
        title: `「${item.名称 || id}」数量异常`,
        detail: `数量是 ${JSON.stringify(item.数量)}。数量不是合法数字时，装备结算与交易都会出怪数。`,
        autoFix: false,
        needsConfirm: true,
        keyPath: `${subject.keyPrefix}.背包.物品.${id}.数量`,
        commands: [],
      });
    } else if (qty === 0 && flag) {
      issues.push({
        id: makeIssueId('zero-equipped', subject, id),
        severity: 'info',
        code: 'zero-equipped',
        subjectKind: subject.kind,
        subject: subject.name,
        title: `「${item.名称 || id}」数量为 0 却标着已装备`,
        detail: '数量为 0 的物品不应留在装备状态里。可以清掉标记，或补回数量。',
        autoFix: pathable,
        needsConfirm: false,
        keyPath: `${subject.keyPrefix}.背包.物品.${id}.已装备`,
        commands: pathable
          ? [{ action: 'set', key: `${subject.keyPrefix}.背包.物品.${id}.已装备`, value: false }]
          : [],
      });
    }

    if (flag && !equippedIds.has(id)) {
      issues.push({
        id: makeIssueId('flag-stale', subject, id),
        severity: 'warn',
        code: 'flag-stale',
        subjectKind: subject.kind,
        subject: subject.name,
        title: `「${item.名称 || id}」标着已装备，但没在槽里`,
        detail: '脱下时只改了槽位、没清标记。标记本身不加属性，但会让装备面板显示错、也会干扰「这件东西在哪」的判断。',
        autoFix: pathable,
        needsConfirm: false,
        keyPath: `${subject.keyPrefix}.背包.物品.${id}.已装备`,
        commands: pathable ? [{ action: 'set', key: `${subject.keyPrefix}.背包.物品.${id}.已装备`, value: false }] : [],
      });
    } else if (!flag && equippedIds.has(id) && item.类型 === '装备') {
      issues.push({
        id: makeIssueId('flag-missing', subject, id),
        severity: 'info',
        code: 'flag-missing',
        subjectKind: subject.kind,
        subject: subject.name,
        title: `「${item.名称 || id}」在槽里，但没标已装备`,
        detail: '装上时只写了槽位、没补标记。只是显示不一致，不影响加成。',
        autoFix: pathable,
        needsConfirm: false,
        keyPath: `${subject.keyPrefix}.背包.物品.${id}.已装备`,
        commands: pathable ? [{ action: 'set', key: `${subject.keyPrefix}.背包.物品.${id}.已装备`, value: true }] : [],
      });
    }
  }

  // 6. 旧版匿名槽残留
  const legacyFilled = LEGACY_SLOT_KEYS.filter((k) => slotItemIdOf((subject.equipment as Record<string, unknown>)[k]));
  if (legacyFilled.length) {
    issues.push({
      id: makeIssueId('legacy-slot', subject),
      severity: 'info',
      code: 'legacy-slot',
      subjectKind: subject.kind,
      subject: subject.name,
      title: `还在用旧版匿名槽（${legacyFilled.join('、')}）`,
      detail: '旧存档的 6 个匿名槽不再参与加成。载入存档时会自动迁到具名槽，若一直没迁，说明这份数据是从别处直接写进来的。',
      autoFix: false,
      needsConfirm: true,
      commands: [],
    });
  }

  return issues;
}

/** 审查整份状态。不花 API，纯本地计算。 */
export function reviewGameState(state: unknown): ReviewReport {
  const subjects = collectReviewSubjects(state);
  const warnings: string[] = [];

  if (!subjects.length) {
    warnings.push('当前没有可审查的存档（未进入游戏，或状态还没加载）。');
  }
  const player = subjects.find((s) => s.kind === 'player');
  if (player && !Object.keys(player.equipment).length) {
    warnings.push('主角的装备栏是空的 —— 如果正文里确实换了装，说明指令没写进 角色.装备。');
  }

  const raw = subjects.flatMap((s) => reviewSubject(s));
  // 同名同码去重（NPC 改过名会留下两份 key）
  const seen = new Set<string>();
  const issues: ReviewIssue[] = [];
  for (const issue of raw) {
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    issues.push(issue);
  }
  issues.sort((a, b) => {
    const bySev = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (bySev) return bySev;
    if (a.subject !== b.subject) return a.subject.localeCompare(b.subject, 'zh-Hans-CN');
    return a.code.localeCompare(b.code);
  });

  const counts: ReviewCounts = { error: 0, warn: 0, info: 0 };
  let autoFixable = 0;
  let needsConfirm = 0;
  for (const issue of issues) {
    counts[issue.severity] += 1;
    if (issue.autoFix) autoFixable += 1;
    if (issue.needsConfirm) needsConfirm += 1;
  }

  let slots = 0;
  let items = 0;
  for (const s of subjects) {
    slots += itemsOfSub(s.equipment).length;
    items += Object.keys(bagOf(s.inventory)).length;
  }

  return {
    scannedAt: new Date().toISOString(),
    issues: issues.slice(0, 60),
    counts,
    autoFixable,
    needsConfirm,
    subjects: subjects.length,
    slots,
    items,
    warnings,
  };
}

// ───────────────────────── 指令校验与落地 ─────────────────────────

const PLAYER_EQUIP_RE = /^角色\.装备\.([^.]+)$/;
const NPC_EQUIP_RE = /^社交\.关系\.([^.]+)\.装备\.([^.]+)$/;
const PLAYER_FLAG_RE = /^角色\.背包\.物品\.([^.]+)\.已装备$/;
const NPC_FLAG_RE = /^社交\.关系\.([^.]+)\.背包\.物品\.([^.]+)\.已装备$/;

interface ParsedCommand {
  kind: 'equip' | 'flag';
  subjectKind: 'player' | 'npc';
  npcKey?: string;
  slot?: string;
  itemId?: string;
}

function parseCommandKey(key: string): ParsedCommand | null {
  let m = PLAYER_EQUIP_RE.exec(key);
  if (m) return { kind: 'equip', subjectKind: 'player', slot: normalizeSlotKey(m[1]) };
  m = NPC_EQUIP_RE.exec(key);
  if (m) return { kind: 'equip', subjectKind: 'npc', npcKey: m[1], slot: normalizeSlotKey(m[2]) };
  m = PLAYER_FLAG_RE.exec(key);
  if (m) return { kind: 'flag', subjectKind: 'player', itemId: m[1] };
  m = NPC_FLAG_RE.exec(key);
  if (m) return { kind: 'flag', subjectKind: 'npc', npcKey: m[1], itemId: m[2] };
  return null;
}

function equipOf(state: Record<string, any>, cmd: ParsedCommand): Record<string, any> | null {
  if (cmd.subjectKind === 'player') {
    const p = state.角色;
    if (!p || typeof p !== 'object') return null;
    if (!p.装备 || typeof p.装备 !== 'object') p.装备 = {};
    return p.装备 as Record<string, any>;
  }
  const npc = state.社交?.关系?.[cmd.npcKey as string];
  if (!npc || typeof npc !== 'object') return null;
  if (!npc.装备 || typeof npc.装备 !== 'object') npc.装备 = {};
  return npc.装备 as Record<string, any>;
}

function bagOfState(state: Record<string, any>, cmd: ParsedCommand): Record<string, any> {
  if (cmd.subjectKind === 'player') return bagOf(state.角色?.背包);
  return bagOf(state.社交?.关系?.[cmd.npcKey as string]?.背包);
}

export interface CommandValidation {
  ok: boolean;
  errors: string[];
  /** 规整后的指令（槽名已归一，值已裁剪） */
  commands: ReviewCommand[];
}

/**
 * 校验一组指令能不能安全落地。
 *
 * 规则（比 AI 指令生成那边的 set 宽松度更严，因为这是「事后修数据」，不是写新剧情）：
 * - 只允许 set；只允许动 装备槽 与 背包物品的「已装备」
 * - 槽位值只能是 null 或「背包里真实存在的物品ID」
 * - 物品必须能放进这个槽（canPlaceAt）
 * - 落位前目标槽必须是空的（或本来就是这件物品）；先腾空再落位
 * - 同一组内不许两个 key 撞车；整组跑完后每个归属不许出现重复占用
 * - 不许出现空字符串（清空槽一律写 null）
 */
export function validateReviewCommands(commands: ReviewCommand[], state: unknown): CommandValidation {
  const errors: string[] = [];
  const root = (state ?? {}) as Record<string, any>;
  const clone = structuredCloneish(root);
  const normalized: ReviewCommand[] = [];
  const seenKeys = new Set<string>();

  for (const raw of commands ?? []) {
    if (!raw || raw.action !== 'set' || typeof raw.key !== 'string') {
      errors.push(`只支持 set 指令：${JSON.stringify(raw)}`);
      continue;
    }
    const parsed = parseCommandKey(raw.key);
    if (!parsed) {
      errors.push(`不允许改这个路径：${raw.key}（只能动 装备槽 与 背包.已装备）`);
      continue;
    }
    if (seenKeys.has(raw.key)) {
      errors.push(`同一组里重复改同一个字段：${raw.key}`);
      continue;
    }
    seenKeys.add(raw.key);

    const equip = equipOf(clone, parsed);
    if (!equip) {
      errors.push(`找不到这条指令指向的人物：${raw.key}`);
      continue;
    }

    if (parsed.kind === 'flag') {
      if (typeof raw.value !== 'boolean') {
        errors.push(`「已装备」只能是 true / false：${raw.key}`);
        continue;
      }
      const bag = bagOfState(clone, parsed);
      if (!bag[parsed.itemId as string]) {
        errors.push(`背包里没有这件物品，不能改它的标记：${raw.key}`);
        continue;
      }
      normalized.push({ action: 'set', key: raw.key, value: raw.value });
      continue;
    }

    const slot = parsed.slot as string;
    const meta = equipSlotMeta(slot);
    if (!meta) {
      errors.push(`认不出的槽位：${raw.key}`);
      continue;
    }

    if (raw.value === null) {
      // 腾空：随时允许
      if (parsed.subjectKind === 'player') {
        clone.角色.装备[meta.key] = null;
      } else {
        clone.社交.关系[parsed.npcKey as string].装备[meta.key] = null;
      }
      normalized.push({ action: 'set', key: raw.key, value: null });
      continue;
    }

    if (typeof raw.value !== 'string' || !raw.value.trim()) {
      errors.push(`槽位值必须是物品ID或 null：${raw.key}`);
      continue;
    }
    const itemId = raw.value.trim();
    const bag = bagOfState(clone, parsed);
    const item = bag[itemId];
    if (!item) {
      errors.push(`「${itemId}」不在背包里，不能放进槽位：${raw.key}`);
      continue;
    }
    if (!canPlaceAt(item, meta.key)) {
      errors.push(`「${item.名称 || itemId}」放不进 ${meta.key}：${raw.key}`);
      continue;
    }
    const current = slotItemIdOf(equip[meta.key]);
    if (current && current !== itemId) {
      errors.push(`${meta.key} 当前还有「${current}」，要先腾空再落位：${raw.key}`);
      continue;
    }
    equip[meta.key] = itemId;
    normalized.push({ action: 'set', key: raw.key, value: itemId });
  }

  // 整组跑完后不许出现同一物品占多槽
  for (const subject of collectReviewSubjects(clone)) {
    const seen = new Map<string, string[]>();
    for (const { slot, id } of itemsOfSub(subject.equipment)) {
      seen.set(id, [...(seen.get(id) || []), slot]);
    }
    for (const [id, list] of seen) {
      if (list.length > 1) errors.push(`${subject.name} 的「${id}」在改完之后仍占着 ${list.join(' / ')}`);
    }
  }

  return { ok: errors.length === 0, errors, commands: normalized };
}

function structuredCloneish<T>(value: T): T {
  const g = globalThis as { structuredClone?: <U>(v: U) => U };
  if (typeof g.structuredClone === 'function') {
    try {
      return g.structuredClone(value);
    } catch {
      // Vue 的响应式对象是 Proxy，structuredClone 碰不得（DataCloneError）。
      // 审查链路允许传入 store 里的活对象，这里退回 JSON 深拷贝——
      // 存档数据本来就是纯 JSON，走这条路不丢东西。
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 按路径 set：只用于已经过校验的路径 */
function setByPath(target: Record<string, any>, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur: Record<string, any> = target;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (!cur[keys[i]] || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
}

export interface CommandApplyResult {
  /** 应用后的新状态（原状态不动） */
  state: Record<string, any>;
  /** 真正变了的路径 */
  changed: string[];
}

/**
 * 把（已校验的）指令应用到状态副本上，返回新状态。
 * 不做校验之外的事：不移动物品、不改数量、不改名字。
 */
export function applyReviewCommands(state: unknown, commands: ReviewCommand[]): CommandApplyResult {
  const next = structuredCloneish((state ?? {}) as Record<string, any>);
  const changed: string[] = [];
  for (const cmd of commands) {
    const parsed = parseCommandKey(cmd.key);
    if (!parsed) continue;
    const before = readByPath(next, cmd.key);
    if (before === cmd.value) continue;
    setByPath(next, cmd.key, cmd.value);
    changed.push(cmd.key);
  }
  return { state: next, changed };
}

function readByPath(source: Record<string, any>, path: string): unknown {
  const keys = path.split('.');
  let cur: any = source;
  for (const key of keys) {
    if (cur == null) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** 合并多条问题的修复命令，并整体过一遍闸 */
export function planReviewFix(
  report: ReviewReport,
  issueIds: string[],
  state: unknown,
): CommandValidation & { issues: ReviewIssue[] } {
  const picked = report.issues.filter((i) => issueIds.includes(i.id) && i.autoFix);
  const commands = picked.flatMap((i) => i.commands);
  const validation = validateReviewCommands(commands, state);
  return { ...validation, issues: picked };
}

/** 面板用：把命令翻成人话 */
export function describeCommand(cmd: ReviewCommand): string {
  const parsed = parseCommandKey(cmd.key);
  if (!parsed) return `${cmd.key} = ${String(cmd.value)}`;
  const who =
    parsed.subjectKind === 'player' ? '主角' : `「${parsed.npcKey}」`;
  if (parsed.kind === 'flag') {
    return `${who} 的「${parsed.itemId}」已装备 → ${cmd.value ? '是' : '否'}`;
  }
  return `${who} 的 ${parsed.slot} 槽 → ${cmd.value === null ? '清空' : String(cmd.value)}`;
}

// ───────────────────────── 上一次扫描的留档 ─────────────────────────

const LAST_REPORT_KEY = 'huanjie_variable_review_last';
/** 留档只放摘要与条目，不放整份状态（存档可能有几 MB） */
const MAX_KEPT_ISSUES = 40;

export interface StoredReviewReport {
  report: ReviewReport;
  source: 'auto' | 'manual';
  savedAt: string;
}

/**
 * 回合结束后由主流程调用：把这次扫描的结论留在本地，面板一打开就能看到
 * 「上一回合有没有问题」。只写 localStorage，不写存档、不动数据。
 */
export function saveLastReviewReport(report: ReviewReport, source: 'auto' | 'manual'): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: StoredReviewReport = {
      report: { ...report, issues: report.issues.slice(0, MAX_KEPT_ISSUES) },
      source,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(LAST_REPORT_KEY, JSON.stringify(payload));
  } catch {
    /* 存不下就算了：这是提示，不是数据 */
  }
}

export function loadLastReviewReport(): StoredReviewReport | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_REPORT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredReviewReport;
    if (!parsed?.report || !Array.isArray(parsed.report.issues)) return null;
    return parsed;
  } catch {
    return null;
  }
}
