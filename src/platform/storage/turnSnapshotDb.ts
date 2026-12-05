/**
 * 回合快照的持久化落点（IndexedDB）。
 *
 * 为什么要单开一个库：
 *   存档库（gameDatabase / indexedDBManager）已经有自己的版本号和迁移，往里加表就得动
 *   别人的 upgrade 回调 —— 一条快照写失败不该连带存档库升级失败。这里独立成库，
 *   打不开就退化成内存，主流程完全不受影响。
 *
 * 为什么按 slotKey 存：
 *   快照是「某个角色的某个存档槽」的私有历史。角色级共享槽位（上次对话）已经证明过
 *   跨档串味的代价，这里从键上就隔绝，不靠调用方自觉。
 *
 * 为什么要预算：
 *   快照里含整段叙事历史。玩到后期一份可能就是几 MB，十份叠起来会把用户的磁盘吃掉。
 *   这里按「条数 + 估算字节」双限裁剪，最老的先走。
 */

/** 一条快照的持久化形状：只放可结构化克隆的纯数据 */
export interface StoredSnapshotRecord {
  id: string;
  slotKey: string;
  charId: string;
  slot: string;
  /** 录制时的回合序号（用作展示与排序，不保证唯一） */
  turn: number;
  /** 毫秒时间戳，裁剪与「丢更晚的档」都按它排序 */
  createdAt: number;
  label: string;
  preview: string;
  bytes: number;
  /** 完整存档快照（含叙事历史），恢复时整份替换 */
  data: Record<string, unknown>;
}

export interface SnapshotStorageAdapter {
  put(record: StoredSnapshotRecord): Promise<void>;
  listBySlot(slotKey: string): Promise<StoredSnapshotRecord[]>;
  deleteFrom(slotKey: string, createdAt: number): Promise<void>;
  deleteOne(id: string): Promise<void>;
  clearSlot(slotKey: string): Promise<void>;
}

const DB_NAME = 'huanjie-turn-snapshots';
const DB_VERSION = 1;
const STORE = 'snapshots';
const SLOT_INDEX = 'slotKey';

/** 内存实现：既做 IndexedDB 不可用时的兜底，也做测试替身 */
export class MemorySnapshotAdapter implements SnapshotStorageAdapter {
  private records = new Map<string, StoredSnapshotRecord>();

  async put(record: StoredSnapshotRecord): Promise<void> {
    this.records.set(record.id, JSON.parse(JSON.stringify(record)));
  }

  async listBySlot(slotKey: string): Promise<StoredSnapshotRecord[]> {
    return [...this.records.values()]
      .filter((r) => r.slotKey === slotKey)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((r) => JSON.parse(JSON.stringify(r)) as StoredSnapshotRecord);
  }

  async deleteFrom(slotKey: string, createdAt: number): Promise<void> {
    for (const [id, record] of this.records) {
      if (record.slotKey === slotKey && record.createdAt >= createdAt) this.records.delete(id);
    }
  }

  async deleteOne(id: string): Promise<void> {
    this.records.delete(id);
  }

  async clearSlot(slotKey: string): Promise<void> {
    for (const [id, record] of this.records) {
      if (record.slotKey === slotKey) this.records.delete(id);
    }
  }
}

let adapter: SnapshotStorageAdapter | null = null;
/** 真实的 IndexedDB 打开失败过就别再试，避免每回合卡在同一个异常上 */
let idbBroken = false;

function createIdbAdapter(db: any): SnapshotStorageAdapter {
  return {
    async put(record) {
      await db.put(STORE, record);
    },
    async listBySlot(slotKey) {
      const rows = await db.getAllFromIndex(STORE, SLOT_INDEX, slotKey);
      return (rows as StoredSnapshotRecord[]).sort((a, b) => a.createdAt - b.createdAt);
    },
    async deleteFrom(slotKey, createdAt) {
      const tx = db.transaction(STORE, 'readwrite');
      const index = tx.store.index(SLOT_INDEX);
      for await (const cursor of index.iterate(slotKey)) {
        if (cursor.value.createdAt >= createdAt) await cursor.delete();
      }
      await tx.done;
    },
    async deleteOne(id) {
      await db.delete(STORE, id);
    },
    async clearSlot(slotKey) {
      const tx = db.transaction(STORE, 'readwrite');
      const index = tx.store.index(SLOT_INDEX);
      for await (const cursor of index.iterate(slotKey)) {
        await cursor.delete();
      }
      await tx.done;
    },
  };
}

/**
 * 取当前适配器。顺序：显式注入 > IndexedDB > 内存。
 * 动态 import('idb')：桌面端与浏览器都装了，测试环境不装也不会在模块加载期炸。
 */
export async function getSnapshotAdapter(): Promise<SnapshotStorageAdapter> {
  if (adapter) return adapter;

  if (typeof indexedDB === 'undefined' || idbBroken) {
    adapter = new MemorySnapshotAdapter();
    return adapter;
  }

  try {
    const { openDB } = await import('idb');
    const db = await openDB(DB_NAME, DB_VERSION, {
      upgrade(database: any) {
        const store = database.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex(SLOT_INDEX, SLOT_INDEX);
      },
    });
    adapter = createIdbAdapter(db);
  } catch (error) {
    idbBroken = true;
    console.warn('[回合快照] IndexedDB 不可用，改为仅本次运行内保留:', error);
    adapter = new MemorySnapshotAdapter();
  }

  return adapter;
}

/** 测试与特殊宿主用：换成自己的实现 */
export function setSnapshotAdapter(next: SnapshotStorageAdapter | null): void {
  adapter = next;
}

/** 只做连接探测，供启动时预热（失败也不抛） */
export async function warmSnapshotStorage(): Promise<boolean> {
  const store = await getSnapshotAdapter();
  return !(store instanceof MemorySnapshotAdapter);
}
