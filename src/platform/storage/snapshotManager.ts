/**
 * 回合快照：每回合动笔前记一档，可回退到其中任意一档。
 *
 * 和上一版的三个区别（这三点是这次重做的主因）：
 *
 * 1. **记全，不再白名单**
 *    上一版只挑 11 个顶层键（角色/社交/世界/元数据/宗门…）。背包在 `角色.背包` 里没漏，
 *    但 `系统.缓存.掌握技能`、`元数据.存档ID` 这类散键与后来新增的域不在名单上 ——
 *    回退后「人物回到过去、背包却还是未来」，这类半截快照比没有更危险。
 *    现在整份存档照收：`toSaveData()` 交出来的就是完整 V3 结构，不再由这里二次挑选。
 *
 * 2. **落盘，不只活在内存**
 *    上一版关掉程序就没了（按钮提示里也写着「只在本次运行内有效」）。现在每档同时写进
 *    IndexedDB（`turnSnapshotDb`），重开之后仍能回退。IndexedDB 不可用时自动退化为内存。
 *
 * 3. **能选，不只撤最近一档**
 *    列表带回合号、时间与上一句正文摘要，回退到第几档都行；回退后比它更新的档一起作废。
 *
 * 成本：叙事历史是存档里最大的一块，但 `toSaveData()` 已经让每条消息的 content 共享引用，
 * 所以内存里多一档只是多一组小对象，不复制正文。落盘时按「条数 + 估算字节」双限裁剪。
 */
import { ref } from 'vue';
import type { SaveData } from '@/schema/game';
import { getSnapshotAdapter, type StoredSnapshotRecord } from '@/platform/storage/turnSnapshotDb';

export interface TurnSnapshot {
  id: string;
  charId: string;
  slot: string;
  /** 录制时的回合序号：优先取存档里的显式回合数，取不到用叙事条数兜底 */
  turn: number;
  createdAt: number;
  label: string;
  /** 上一句正文的摘要，让玩家认出「回到哪一句之前」 */
  preview: string;
  /** 估算体积（字节），只用于裁剪决策 */
  bytes: number;
  data: SaveData;
}

/** 内存里留几档：够翻最近十回合，再多就该去翻存档了 */
const MAX_MEMORY = 10;
/** 落盘留几档：叙事历史每档都带一份，磁盘上不宜贪多 */
const MAX_PERSISTED = 6;
/** 单个存档槽的快照总预算，超了从最老的开始丢 */
const PERSISTED_BYTE_BUDGET = 24 * 1024 * 1024;
/** 除叙事之外的状态（背包/世界/NPC 等）按这个量级估，用于字节预算 */
const STATE_OVERHEAD_BYTES = 256 * 1024;
const MESSAGE_OVERHEAD_BYTES = 512;

const memory = new Map<string, TurnSnapshot[]>();

/** 列表变化时递增，让界面上的回退入口跟着更新 */
export const snapshotVersion = ref(0);

function slotKeyOf(charId: string, slot: string): string {
  return `${charId}::${slot}`;
}

function touch(): void {
  snapshotVersion.value += 1;
}

function deepCopy<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      /* 含函数或代理时退到 JSON，快照里不该出现这两种，但不能因此写不进去 */
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 只复制结构、不复制字符串：
 * 正文字符串本来就是不可变的，共享引用不会互相污染；而按节点重建对象/数组，
 * 才能让快照与实时状态在“改字段”这一层彻底脱钩。整份 JSON 往返在这里是纯浪费 ——
 * 几百回合的存档，正文占了 99% 的体积。
 */
function cloneSharingStrings<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneSharingStrings(item)) as unknown as T;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  const source = value as unknown as Record<string, unknown>;
  const target: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    target[key] = cloneSharingStrings(source[key]);
  }
  return target as unknown as T;
}

function readNarrative(data: Record<string, unknown>): Array<Record<string, unknown>> {
  const fromSystem = (data as any)?.系统?.历史?.叙事;
  if (Array.isArray(fromSystem)) return fromSystem;
  const legacy = (data as any)?.叙事历史;
  return Array.isArray(legacy) ? legacy : [];
}

function messageText(message: Record<string, unknown>): string {
  const raw = (message as any)?.content ?? (message as any)?.正文 ?? (message as any)?.text;
  return typeof raw === 'string' ? raw : '';
}

/** 摘要：去掉正文里的排版符号与括号旁白，只留开头一小截 */
function previewOf(messages: Array<Record<string, unknown>>): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const text = messageText(messages[i])
      .replace(/[*_#>`]/g, '')
      .replace(/（[^）]*）/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) return text.slice(0, 26);
  }
  return '尚无正文';
}

/** 回合号：显式回合数优先，其次叙事条数（开局首条 = 第 1 回合） */
export function resolveTurn(data: Record<string, unknown>, narrativeCount: number): number {
  const raw =
    (data as any)?.元数据?.回合 ??
    (data as any)?.回合 ??
    (data as any)?.回合数 ??
    (data as any)?.turn;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  return Math.max(1, narrativeCount);
}

function estimateBytes(narrative: Array<Record<string, unknown>>): number {
  let total = STATE_OVERHEAD_BYTES;
  for (const message of narrative) {
    total += MESSAGE_OVERHEAD_BYTES + messageText(message).length * 2;
  }
  return total;
}

function formatTime(timestamp: number): string {
  const time = new Date(timestamp);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${time.getMonth() + 1}/${time.getDate()} ${pad(time.getHours())}:${pad(time.getMinutes())}`;
}

function toStored(snapshot: TurnSnapshot): StoredSnapshotRecord {
  return {
    id: snapshot.id,
    slotKey: slotKeyOf(snapshot.charId, snapshot.slot),
    charId: snapshot.charId,
    slot: snapshot.slot,
    turn: snapshot.turn,
    createdAt: snapshot.createdAt,
    label: snapshot.label,
    preview: snapshot.preview,
    bytes: snapshot.bytes,
    data: snapshot.data as unknown as Record<string, unknown>,
  };
}

function fromStored(record: StoredSnapshotRecord): TurnSnapshot {
  return {
    id: record.id,
    charId: record.charId,
    slot: record.slot,
    turn: record.turn,
    createdAt: record.createdAt,
    label: record.label,
    preview: record.preview,
    bytes: record.bytes,
    data: record.data as unknown as SaveData,
  };
}

/**
 * 录一档。调用点应当在**玩家行动生效之前**（此刻 saveData 还是回合开始时的状态）。
 * 传进来的 saveData 必须是已经与实时状态脱钩的副本（`toSaveData()` 就是），
 * 否则后续改动会连快照一起改掉。
 */
export async function recordTurnSnapshot(input: {
  charId: string;
  slot: string;
  saveData: SaveData;
  /** 覆盖默认标签，用于「重写前」「手动标记」这类场景 */
  label?: string;
}): Promise<TurnSnapshot> {
  const { charId, slot, saveData } = input;
  const raw = saveData as unknown as Record<string, unknown>;
  const narrative = readNarrative(raw);
  const key = slotKeyOf(charId, slot);
  // createdAt 同时是「这一档及更新档」的删除水位（deleteFrom 用 >= 比较），
  // 两档落在同一毫秒就会连带删掉更早的那一档 —— 这里强制递增，保证水位唯一。
  const lastAt = (memory.get(key) || []).slice(-1)[0]?.createdAt || 0;
  const createdAt = Math.max(Date.now(), lastAt + 1);
  const turn = resolveTurn(raw, narrative.length);

  const snapshot: TurnSnapshot = {
    id: `snap_${createdAt}_${Math.random().toString(36).slice(2, 8)}`,
    charId,
    slot,
    turn,
    createdAt,
    label: input.label || `第 ${turn} 回合 · ${formatTime(createdAt)}`,
    preview: previewOf(narrative),
    bytes: estimateBytes(narrative),
    // 传进来的 saveData 在生产里是 toSaveData() 的副本，但接口不能假设调用方守规矩：
    // 这里再按结构脱一层，之后谁就地改实时状态都伤不到这一档。
    data: cloneSharingStrings(saveData),
  };

  const list = memory.get(key) || [];
  list.push(snapshot);
  while (list.length > MAX_MEMORY) list.shift();
  memory.set(key, list);
  touch();

  // 落盘失败不影响本次回退（内存里还有），只留一条日志
  try {
    const adapter = await getSnapshotAdapter();
    await adapter.put(toStored(snapshot));
    await prunePersisted(adapter, key);
  } catch (error) {
    console.warn('[回合快照] 写入失败，本档仅在本次运行内可用:', error);
  }

  return snapshot;
}

async function prunePersisted(
  adapter: Awaited<ReturnType<typeof getSnapshotAdapter>>,
  key: string,
): Promise<void> {
  const rows = await adapter.listBySlot(key);
  let total = rows.reduce((sum, row) => sum + (row.bytes || 0), 0);
  const overflow: string[] = [];

  // 从最老的开始算，直到条数与预算都满足
  for (let i = 0; i < rows.length; i += 1) {
    const tooMany = rows.length - overflow.length > MAX_PERSISTED;
    const tooHeavy = total > PERSISTED_BYTE_BUDGET;
    if (!tooMany && !tooHeavy) break;
    overflow.push(rows[i].id);
    total -= rows[i].bytes || 0;
  }

  for (const id of overflow) await adapter.deleteOne(id);
}

/** 同步读内存里的档（界面 computed 用）。落盘的档要先 await loadSnapshots */
export function getSnapshots(charId: string, slot: string): TurnSnapshot[] {
  return [...(memory.get(slotKeyOf(charId, slot)) || [])];
}

/**
 * 从持久层补齐内存。打开历史面板、或界面重启后第一次回退时调一次即可；
 * 已经在内存里的档不会被覆盖（内存里的更新）。
 */
export async function loadSnapshots(charId: string, slot: string): Promise<TurnSnapshot[]> {
  const key = slotKeyOf(charId, slot);
  const inMemory = memory.get(key) || [];

  try {
    const adapter = await getSnapshotAdapter();
    const rows = await adapter.listBySlot(key);
    if (rows.length === 0) return [...inMemory];

    const known = new Set(inMemory.map((s) => s.id));
    const merged = [...rows.filter((row) => !known.has(row.id)).map(fromStored), ...inMemory]
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-MAX_MEMORY);
    memory.set(key, merged);
    touch();
    return [...merged];
  } catch (error) {
    console.warn('[回合快照] 读取历史失败，仅使用本次运行内的记录:', error);
    return [...inMemory];
  }
}

export async function getSnapshotById(
  charId: string,
  slot: string,
  id: string,
): Promise<TurnSnapshot | null> {
  const inMemory = (memory.get(slotKeyOf(charId, slot)) || []).find((s) => s.id === id);
  if (inMemory) return inMemory;

  try {
    const adapter = await getSnapshotAdapter();
    const rows = await adapter.listBySlot(slotKeyOf(charId, slot));
    const hit = rows.find((row) => row.id === id);
    return hit ? fromStored(hit) : null;
  } catch {
    return null;
  }
}

/**
 * 恢复：整份替换，再深拷贝一份交出去。
 * 不直接把 snapshot.data 塞进 store —— 那份对象是历史存档，一旦被后续回合就地改掉，
 * 这一档就再也回不去了。
 */
export function restoreSnapshot(snapshot: TurnSnapshot): SaveData {
  const restored = deepCopy(snapshot.data);
  const narrative = readNarrative(restored as unknown as Record<string, unknown>);
  // 旧版快照可能把叙事放在顶层 叙事历史 下，统一挪回 V3 位置
  if (narrative.length === 0) {
    const legacy = (restored as any)?.叙事历史;
    if (Array.isArray(legacy)) {
      (restored as any).系统 = {
        ...((restored as any).系统 || {}),
        历史: { ...((restored as any).系统?.历史 || {}), 叙事: deepCopy(legacy) },
      };
    }
  }
  return restored;
}

/** 丢掉这一档以及比它新的档：这一档被消费掉了，玩家此后就处在它之前的位置 */
export async function deleteSnapshotsFrom(
  charId: string,
  slot: string,
  snapshotId: string,
): Promise<void> {
  const key = slotKeyOf(charId, slot);
  const list = memory.get(key) || [];
  const index = list.findIndex((s) => s.id === snapshotId);
  if (index === -1) return;

  const from = list[index].createdAt;
  memory.set(key, list.slice(0, index));
  touch();

  try {
    const adapter = await getSnapshotAdapter();
    await adapter.deleteFrom(key, from);
  } catch (error) {
    console.warn('[回合快照] 清理更新档失败（不影响本次回退）:', error);
  }
}

export async function clearSnapshots(charId: string, slot: string): Promise<void> {
  const key = slotKeyOf(charId, slot);
  memory.delete(key);
  touch();
  try {
    const adapter = await getSnapshotAdapter();
    await adapter.clearSlot(key);
  } catch (error) {
    console.warn('[回合快照] 清空失败:', error);
  }
}

/**
 * 只放掉内存里的档，磁盘上的留着。
 * 换存档、退角色时用得上：内存里屯着上一份存档的整段叙事没有意义，
 * 下次再进这个槽位时 `loadSnapshots` 会从索引重建。
 */
export function releaseSnapshots(charId: string, slot: string): void {
  if (memory.delete(slotKeyOf(charId, slot))) touch();
}
