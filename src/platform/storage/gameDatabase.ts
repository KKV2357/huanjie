/**
 * 剧情数据库（原生实现，替代 AlbusKen/shujuku「龙血玄黄·数据库」）
 *
 * 定位：把当前存档里散落在各处的实体压成**可查询的扁平表**，并按回合留快照，
 * 让「上一个时辰谁受了伤」「青云宗现在有几名弟子」这类问题能直接翻表回答，
 * 不必把整份状态 JSON 灌进提示词。
 *
 * 为什么不直接缝 `AlbusKen/shujuku`（龙血玄黄·数据库）：
 *   那是挂在酒馆助手（TavernHelper）上的脚本，靠宿主 DOM/事件、IndexedDB 向量镜像
 *   与「伪装楼层」注入工作；本项目没有酒馆宿主，也不保留酒馆助手。
 *   但它内部真正有价值的三件事——**表化、回合快照、变化集**——与宿主无关，
 *   所以这里按同一个思路原生重写，接口更窄、可测、可导出。
 *
 * 接线现状（别把它当成「模型已经在查表」）：
 *   - 已接入：表抽取、查询、回合快照（每回合自动）、变化集、导出、设置页的「剧情数据库」面板
 *   - 已接入提示词：`lastChangeSummary()` 算出的「上一回合实体级变化」由
 *     `AIBidirectionalSystem.buildChangeSummaryInject()` 注入到两条生成路径
 *     （分步第 1 步与一次性生成），约 100–200 字，无变化时不注入。
 *   - **未接入**：把表结构或**任意查表结果**自动塞进某一次 AI 调用。
 *     本项目没有 database 槽位（见 apiManagementStore 的 APIUsageType），
 *     玩家手写的查询结果目前只能在面板里复制出去。
 *   - 纯本地模块：不联网、不需要单独的 API 配置。
 *   - AI 补录（`dbEntityBackfill`）：主调用顺带上报的 `new_entities` 会并入 NPC / 物品 / 势力 三表，
 *     行上标 `来源 = AI补录`，用于补「模型漏写状态」的洞；不新增请求，也不进提示词。
 *
 * 能力边界（写清楚，避免误以为这是完整 SQL 引擎）：
 *   - 支持：表抽取、字段级扁平化、where 等值/包含过滤、排序、分页、变化集、快照回放元信息
 *   - 不支持：JOIN、聚合函数、任意 SQL 文本解析
 *   - 检索：本模块只做**结构化**查询；语义检索仍走 vectorMemoryService
 */

import { loadBackfill } from '@/platform/storage/dbEntityBackfill';

export type TableName =
  | '角色'
  | 'NPC'
  | '势力'
  | '物品'
  | '功法技能'
  | '地点'
  | '事件'
  | '变量';

export type Row = Record<string, string | number | boolean | null>;

export interface Table {
  name: TableName;
  /** 主键字段名，缺省用「ID」 */
  keyField: string;
  rows: Row[];
}

export interface Database {
  /** 抽取时的回合号 */
  turn: number;
  at: string;
  tables: Table[];
  /** 抽取过程中的告警（字段过多、类型不支持等） */
  warnings: string[];
}

export interface QueryOptions {
  /** 等值匹配；值为数组时按「任一命中」处理 */
  where?: Record<string, string | number | boolean | Array<string | number | boolean>>;
  /** 子串包含匹配（只对字符串字段生效） */
  contains?: Record<string, string>;
  orderBy?: string;
  desc?: boolean;
  limit?: number;
  offset?: number;
  /** 只取这些列 */
  columns?: string[];
}

/** 一回合的差量快照：只存「变了什么」，不存整份库 */
export interface Snapshot {
  turn: number;
  at: string;
  counts: Partial<Record<TableName, number>>;
  /** 表名 → 主键 → 该行 */
  rows: Partial<Record<TableName, Record<string, Row>>>;
}

export interface ChangeSet {
  turn: number;
  added: Array<{ table: TableName; key: string; row: Row }>;
  removed: Array<{ table: TableName; key: string }>;
  changed: Array<{ table: TableName; key: string; before: Row; after: Row; fields: string[] }>;
}

// ───────────────────────── 扁平化 ─────────────────────────

/** 能直接进表的标量；对象/数组压成 JSON 串并截断，便于 where 做包含匹配 */
function flatten(value: unknown, depth = 0): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  const t = typeof value;
  if (t === 'string') return value as string;
  if (t === 'number') return Number.isFinite(value as number) ? (value as number) : null;
  if (t === 'boolean') return value as boolean;
  if (depth >= 1) {
    try {
      const text = JSON.stringify(value);
      return text.length > 600 ? `${text.slice(0, 600)}…` : text;
    } catch {
      return null;
    }
  }
  return null;
}

/** 把任意对象/对象字典拍平成一行；嵌套一层以内保留为 JSON 串 */function toRow(source: unknown, key: string): Row | null {
  if (!source || typeof source !== 'object') return null;
  const row: Row = {};
  for (const [k, v] of Object.entries(source as Record<string, unknown>)) {
    if (k.startsWith('__')) continue;
    const flat = flatten(v, 0);
    row[k] = flat;
  }
  if (!Object.keys(row).length) return null;
  row['ID'] = key;
  return row;
}

/** 对象字典（{id: entity}）或数组（[entity]）统一成行数组 */
function collectRows(input: unknown, keyField?: string): Row[] {
  if (!input) return [];
  const out: Row[] = [];
  if (Array.isArray(input)) {
    input.forEach((item, i) => {
      const key = String(
        (item && typeof item === 'object' && (item as Record<string, unknown>)[keyField ?? 'ID']) ?? (item as Record<string, unknown>)?.名称 ?? i
      );
      const row = toRow(item, key);
      if (row) out.push(row);
    });
    return out;
  }
  if (typeof input === 'object') {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const row = toRow(v, k);
      if (row) out.push(row);
    }
  }
  return out;
}

// ───────────────────────── 从存档抽取 ─────────────────────────

/**
 * 存档 → 数据库。
 *
 * 这里刻意用宽松类型：存档字段会随版本增加，写死接口只会让「新增一个字段就抽不到」。
 * 字段名来自 gameStateStore 的实际结构（character / relationships / inventory / worldState …），
 * 同时兼容中文键的旧存档：两套都试，取先有的那一份。
 */
/** 读补录表；localStorage 被禁或数据损坏时返回空，不影响建表 */
function safeLoadBackfill(): ReturnType<typeof loadBackfill> {
  try {
    return loadBackfill();
  } catch {
    return [];
  }
}

/**
 * 存档里**已经存在**的实体名，供补录去重。
 *
 * 为什么不复用 `buildDatabase`：那会把 8 张表连同扁平化全跑一遍，
 * 而这里每回合都要在生成前调一次，只需要「名字」这一层。
 */
export function knownEntityNames(state: unknown): { NPC: Set<string>; 物品: Set<string>; 势力: Set<string> } {
  const root = (state ?? {}) as Record<string, any>;
  const out = { NPC: new Set<string>(), 物品: new Set<string>(), 势力: new Set<string>() };

  const addDict = (set: Set<string>, dict: unknown) => {
    if (!dict || typeof dict !== 'object' || Array.isArray(dict)) return;
    for (const [key, value] of Object.entries(dict as Record<string, any>)) {
      if (!key || key.startsWith('__')) continue;
      set.add(key);
      if (value && typeof value === 'object') {
        const label = (value as any).名称 ?? (value as any).姓名 ?? (value as any).名字;
        if (label) set.add(String(label));
      }
    }
  };

  addDict(out.NPC, root.relationships ?? root.社交?.关系);
  const inventory = root.inventory ?? root.角色?.背包;
  addDict(out.物品, inventory?.物品 ?? inventory);
  addDict(out.势力, root.worldState?.势力 ?? root.世界?.状态?.势力 ?? root.势力);

  return out;
}

export function buildDatabase(state: unknown, turn = 0): Database {
  const warnings: string[] = [];
  const root = (state ?? {}) as Record<string, any>;
  const tables: Table[] = [];

  const push = (name: TableName, rows: Row[], keyField = 'ID') => {
    if (!rows.length) return;
    if (rows.length > 5000) {
      warnings.push(`表「${name}」有 ${rows.length} 行，已截断到 5000 行`);
    }
    tables.push({ name, keyField, rows: rows.slice(0, 5000) });
  };

  /** 多个候选路径取第一个有值的 */
  const pick = (...paths: unknown[]) => paths.find((p) => p !== null && p !== undefined && (typeof p !== 'object' || Object.keys(p as object).length));

  // 角色：store.character 是**单个对象**，整体压成一行。
  // 不能交给 collectRows —— 它把对象当「字典」，会把 身份 的每个字段当成一行实体，
  // 结果只剩 出生日期 这种嵌套对象，名字与属性全丢。
  const character = pick(root.character, root.角色, root.player);
  if (character && typeof character === 'object' && !Array.isArray(character)) {
    const info = character as Record<string, any>;
    const name = String(info.名字 ?? info.姓名 ?? '主角');
    const row: Row = toRow(info, name) ?? { ID: name };
    row['ID'] = name;
    // 属性与伤势常被追问（「谁受了伤」「还剩多少灵力」），但都是嵌套对象，
    // 直接拍平只会得到 null；这里只取每项的代表值（名称 / 当前）。
    const attrs = (pick(root.attributes, info.属性) ?? {}) as Record<string, any>;
    for (const [k, v] of Object.entries(attrs)) {
      if (v && typeof v === 'object') {
        const inner = v as Record<string, any>;
        const lead = inner.名称 ?? inner.当前;
        if (lead !== undefined) row[k] = flatten(lead);
      } else if (v !== undefined) {
        row[k] = flatten(v);
      }
    }
    const body = pick(root.body, info.身体) as Record<string, any> | undefined;
    if (body?.总体状况) row['伤势'] = flatten(body.总体状况);
    // 空值列不进表：身份里一堆嵌套对象拍平后是 null，留着只会把有意义的列挤出显示区
    for (const k of Object.keys(row)) if (row[k] === null) delete row[k];
    tables.push({ name: '角色', keyField: 'ID', rows: [row] });
  }

  // NPC：关系表就是 NPC 名录
  push('NPC', collectRows(pick(root.relationships, root.NPC, root.npcs, root.NPC列表)));

  // 势力
  push('势力', collectRows(pick(root.worldState?.势力, root.worldInfo?.势力, root.势力, root.势力列表)));

  // 物品：inventory 可能是 {物品: {...}} 或直接是物品字典
  const inventory = root.inventory as Record<string, any> | undefined;
  push('物品', collectRows(pick(inventory?.物品, inventory, root.物品, root.背包)));

  // 功法技能：锁定法术（功法已学会但还没修到解锁层）不算「会」，不进角色库
  const characterAny = character as Record<string, any> | undefined;
  const masteredAll = Array.isArray(root.masteredSkills) ? root.masteredSkills : null;
  push(
    '功法技能',
    collectRows(
      pick(
        masteredAll ? masteredAll.filter((s: any) => !s?.锁定) : undefined,
        characterAny?.技能,
        characterAny?.功法,
        root.技能,
      ),
    ),
  );

  // 地点：当前位置 + 已探索地点
  const locations: Row[] = [];
  const here = toRow(root.location, '当前');
  if (here) locations.push(here);
  collectRows(pick(root.worldInfo?.地点, root.地图?.地点, root.地点)).forEach((r) => locations.push(r));
  push('地点', locations);

  // 事件：事件系统记录 / 记忆里的事件
  push('事件', collectRows(pick(root.eventSystem?.事件记录, root.memory?.事件, root.事件, root.事件记录)));

  // 变量：顶层标量配置项，抽成两列（名/值），供「这个世界设定了什么」这类查询
  const varRows: Row[] = [];
  for (const [k, v] of Object.entries(root)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'object') continue;
    if (k === 'isGameLoaded' || k === 'timeBasedSaveEnabled' || k === 'conversationAutoSaveEnabled') continue;
    varRows.push({ 变量名: k, 值: flatten(v) });
  }
  if (varRows.length) tables.push({ name: '变量', keyField: '变量名', rows: varRows });

  // [AI 补录] 模型每回合顺带上报的「正文里明确出现、但状态 JSON 没写」的实体。
  // 只并 NPC / 物品 / 势力 三张表；已存在的同名实体一律以状态为准，跳过。
  // 行上带 `来源 = AI补录`，面板据此标色，也据此逐条删除。
  const backfill = safeLoadBackfill();
  if (backfill.length) {
    for (const entity of backfill) {
      const tableName = entity.kind as TableName;
      let table = tables.find((t) => t.name === tableName);
      if (!table) {
        table = { name: tableName, keyField: 'ID', rows: [] };
        tables.push(table);
      }
      if (table.rows.some((r) => String(r[table!.keyField]) === entity.name)) continue;
      table.rows.push({
        ID: entity.name,
        名称: entity.name,
        来源: 'AI补录',
        补录说明: entity.note || '',
        补录时间: String(entity.at || '').slice(0, 10),
      });
    }
  }

  if (!tables.length) warnings.push('当前存档没有可抽取的实体（可能还没开始游戏）');

  return {
    turn,
    at: new Date().toISOString(),
    tables,
    warnings,
  };
}

// ───────────────────────── 查询 ─────────────────────────

function matchRow(row: Row, opts: QueryOptions): boolean {
  if (opts.where) {
    for (const [field, expected] of Object.entries(opts.where)) {
      const actual = row[field];
      if (Array.isArray(expected)) {
        if (!expected.some((e) => String(e) === String(actual))) return false;
      } else if (String(actual) !== String(expected)) {
        return false;
      }
    }
  }
  if (opts.contains) {
    for (const [field, needle] of Object.entries(opts.contains)) {
      const actual = row[field];
      if (typeof actual !== 'string' || !actual.includes(needle)) return false;
    }
  }
  return true;
}

export function query(db: Database, table: TableName, opts: QueryOptions = {}): Row[] {
  const target = db.tables.find((t) => t.name === table);
  if (!target) return [];
  let rows = target.rows.filter((r) => matchRow(r, opts));
  if (opts.orderBy) {
    const field = opts.orderBy;
    rows = [...rows].sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      const an = typeof av === 'number' ? av : Number(av);
      const bn = typeof bv === 'number' ? bv : Number(bv);
      const bothNumeric = Number.isFinite(an) && Number.isFinite(bn);
      const cmp = bothNumeric ? an - bn : String(av ?? '').localeCompare(String(bv ?? ''), 'zh');
      return opts.desc ? -cmp : cmp;
    });
  }
  const start = opts.offset ?? 0;
  const end = opts.limit ? start + opts.limit : undefined;
  rows = rows.slice(start, end);
  if (opts.columns?.length) {
    rows = rows.map((r) => {
      const picked: Row = {};
      for (const c of opts.columns!) if (c in r) picked[c] = r[c];
      return picked;
    });
  }
  return rows;
}

/** 表结构摘要：只列表名、行数与字段名，不含数据（供复制进提示词） */
export function describeSchema(db: Database, maxFields = 12): string {
  if (!db.tables.length) return '（当前没有可查询的数据表）';
  return db.tables
    .map((t) => {
      const fields = Object.keys(t.rows[0] ?? {}).filter((f) => f !== 'ID').slice(0, maxFields);
      return `- ${t.name}（${t.rows.length} 行）：${fields.join('、')}`;
    })
    .join('\n');
}

// ───────────────────────── 快照与变化集 ─────────────────────────

export function toSnapshot(db: Database): Snapshot {
  const rows: Snapshot['rows'] = {};
  const counts: Snapshot['counts'] = {};
  for (const table of db.tables) {
    const bucket: Record<string, Row> = {};
    for (const row of table.rows) {
      const key = String(row[table.keyField] ?? row['ID'] ?? '');
      if (!key) continue;
      bucket[key] = row;
    }
    rows[table.name] = bucket;
    counts[table.name] = table.rows.length;
  }
  return { turn: db.turn, at: db.at, counts, rows };
}

/** 比两回合快照，得到新增 / 删除 / 字段变化 */
export function diffSnapshots(before: Snapshot | null, after: Snapshot): ChangeSet {
  const changes: ChangeSet = { turn: after.turn, added: [], removed: [], changed: [] };
  if (!before) return changes;

  const tableNames = new Set<TableName>([
    ...(Object.keys(before.rows ?? {}) as TableName[]),
    ...(Object.keys(after.rows ?? {}) as TableName[]),
  ]);

  for (const table of tableNames) {
    const prev = before.rows?.[table] ?? {};
    const next = after.rows?.[table] ?? {};
    for (const [key, row] of Object.entries(next)) {
      const old = prev[key];
      if (!old) {
        changes.added.push({ table, key, row });
        continue;
      }
      const fields: string[] = [];
      for (const field of Object.keys(row)) {
        if (String(old[field] ?? '') !== String(row[field] ?? '')) fields.push(field);
      }
      if (fields.length) changes.changed.push({ table, key, before: old, after: row, fields });
    }
    for (const key of Object.keys(prev)) {
      if (!next[key]) changes.removed.push({ table, key });
    }
  }
  return changes;
}

/** 变化集转成一句给模型看的自然语言，比丢 JSON 省 token */
export function summarizeChanges(cs: ChangeSet, limit = 12): string {
  const parts: string[] = [];
  cs.added.slice(0, limit).forEach((a) => parts.push(`新增 ${a.table}「${a.key}」`));
  cs.removed.slice(0, limit).forEach((r) => parts.push(`${r.table}「${r.key}」消失`));
  cs.changed.slice(0, limit).forEach((c) => {
    const detail = c.fields
      .slice(0, 4)
      .map((f) => `${f} ${String(c.before[f] ?? '空')} → ${String(c.after[f] ?? '空')}`)
      .join('，');
    parts.push(`${c.table}「${c.key}」${detail}`);
  });
  if (!parts.length) return '本回合没有实体级变化';
  return parts.join('；');
}

// ───────────────────────── 持久化 ─────────────────────────

const SNAPSHOT_KEY = 'huanjie_db_snapshots_v1';

/**
 * 保留多少份快照。
 *
 * 从 30 降到 12：这个面板的用途是「看这一回合发生了什么变化」，回看十几回合足够；
 * 而每份快照包含 8 张表的全部行，30 份叠起来是几百 KB 到数 MB，全都要塞进 localStorage。
 */
const MAX_SNAPSHOTS = 12;

/**
 * 内存镜像。
 *
 * localStorage 是**同步** API，`getItem` + `JSON.parse` 会直接占住主线程。
 * 早期实现是每回合 `loadSnapshots()` 两次（自动快照一次、saveSnapshot 内部再读一次）
 * 外加一次全量 `JSON.stringify` 写回 —— 玩久了每次落盘都在主线程卡一下。
 * 现在读走内存镜像，写走「先更新内存、让出主线程再落盘」。
 */
let cache: Snapshot[] | null = null;

/**
 * 这批快照属于哪个存档（存档ID）。
 *
 * 快照键是全局的：做完 A 档第 40 回合、读 B 档，如果不区分归属，
 * B 档第 41 回合就会和 A 档的第 41 回合撞号（`autoSnapshotIfNewTurn` 按回合号判重会直接跳过），
 * 面板里也会混着两份存档的行。
 * 但**不能**在读档时无条件清空：`loadFromSaveData` 同时也是各处「改完状态回写」的落地口
 * （变量补丁、门派内容、初始化），每回合都被调一次，无条件清就等于永远只剩最后一份快照。
 * 所以记下归属，只在归属变了（真换档）时丢弃。
 */
let scope: string = '';

type SnapshotStore = { scope: string; items: Snapshot[] };

function readFromStorage(): SnapshotStore {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return { scope: '', items: [] };
    const parsed = JSON.parse(raw);
    // 旧格式是裸数组（无归属信息）：原样收下，归属待第一次读档时认领
    if (Array.isArray(parsed)) return { scope: '', items: parsed as Snapshot[] };
    if (parsed && Array.isArray(parsed.items)) {
      return { scope: String(parsed.scope ?? ''), items: parsed.items as Snapshot[] };
    }
    return { scope: '', items: [] };
  } catch {
    return { scope: '', items: [] };
  }
}

function hydrate(): void {
  if (cache !== null) return;
  const store = readFromStorage();
  cache = store.items;
  scope = store.scope;
}

/** 读快照（返回副本，避免调用方就地排序/裁剪把内存镜像改坏） */
export function loadSnapshots(): Snapshot[] {
  hydrate();
  return [...(cache ?? [])];
}

/**
 * 认领快照归属：存档ID 变了就丢弃旧快照。
 *
 * 由 `gameStateStore.loadFromSaveData` 调用。返回 true 表示这次确实清过。
 */
export function adoptSnapshotScope(saveKey: string): boolean {
  hydrate();
  const next = saveKey || '';
  if (!next) return false;
  const prev = scope;
  scope = next;
  // prev 为空 = 旧格式或本会话首次读档，认领但保留历史
  if (!prev) {
    scheduleFlush();
    return false;
  }
  if (prev === next) return false;
  cache = [];
  scheduleFlush();
  return true;
}

let flushTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 把内存镜像落盘：合并多次写入，并让出当前帧。
 *
 * 用 setTimeout(0) 而不是同步写，是因为这一步只影响「剧情数据库」面板的历史记录，
 * 不该挤在本回合的正文渲染与存档写入之间。
 */
function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    let data = cache ?? [];
    try {
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ scope, items: data }));
    } catch (e) {
      // 配额满：砍掉一半再试一次。快照只是辅助记录，绝不能因为写不下就影响游戏。
      data = data.slice(-Math.max(1, Math.floor(data.length / 2)));
      cache = data;
      try {
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ scope, items: data }));
      } catch {
        /* 还是写不进就放弃本次落盘，内存里仍然有 */
      }
      console.warn('[剧情数据库] 快照超出存储配额，已丢弃较旧的记录', e);
    }
  }, 0);
}

export function saveSnapshot(snapshot: Snapshot): Snapshot[] {
  const all = loadSnapshots().filter((s) => s.turn !== snapshot.turn);
  all.push(snapshot);
  all.sort((a, b) => a.turn - b.turn);
  const trimmed = all.slice(-MAX_SNAPSHOTS);
  cache = trimmed;
  scheduleFlush();
  return trimmed;
}

export function getSnapshot(turn: number): Snapshot | null {
  return loadSnapshots().find((s) => s.turn === turn) ?? null;
}

export function clearSnapshots(): void {
  cache = [];
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  localStorage.removeItem(SNAPSHOT_KEY);
}

/**
 * 每回合自动留一份快照（同一回合只留一次）。
 *
 * 由主界面在新叙事落盘后调用。返回 null 表示「这一回合已经记过」，
 * 调用方不必自己判重。
 */
export function autoSnapshotIfNewTurn(
  state: unknown,
  turn: number
): { snapshot: Snapshot; changes: ChangeSet } | null {
  const existing = loadSnapshots();
  if (existing.some((s) => s.turn === turn)) return null;
  const db = buildDatabase(state, turn);
  if (!db.tables.length) return null;
  const snap = toSnapshot(db);
  const prev = existing.filter((s) => s.turn === turn - 1)[0] ?? null;
  saveSnapshot(snap);
  return { snapshot: snap, changes: diffSnapshots(prev, snap) };
}

/**
 * 最近两回合之间的实体变化，一句话。
 *
 * 给提示词用：模型看得到「当前状态」，看不到「上一回合变了什么」——
 * 「谁受了伤、灵石少了几枚、哪个势力没了」正是变化集的答案。
 * 没有快照或没有变化时返回空串，调用方据此决定不注入。
 */
export function lastChangeSummary(limit = 8): string {
  const all = loadSnapshots();
  if (all.length < 2) return '';
  const prev = all[all.length - 2];
  const last = all[all.length - 1];
  const cs = diffSnapshots(prev, last);
  if (!cs.added.length && !cs.removed.length && !cs.changed.length) return '';
  return summarizeChanges(cs, limit);
}

/** 导出整库（给玩家备份或外部工具读） */export function exportDatabase(db: Database): string {
  return JSON.stringify(
    {
      turn: db.turn,
      at: db.at,
      tables: db.tables.map((t) => ({ name: t.name, keyField: t.keyField, rows: t.rows })),
      warnings: db.warnings,
    },
    null,
    2
  );
}
