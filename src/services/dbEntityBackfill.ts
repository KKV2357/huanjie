/**
 * AI 补录（窄版「填表」）
 *
 * 背景：本项目的数据表是**从状态 JSON 抽**出来的（见 `gameDatabase.buildDatabase`），
 * 所以模型只要漏写一个字段，表里就跟着漏 —— 叙事里明明捡到一柄断水剑，背包里没有，
 * 面板也查不到。酒馆那边的「龙血玄黄·数据库」用第二个模型（填表AI）专门读正文来补这个洞，
 * 代价是每 N 层多一次 API 调用。
 *
 * 这里只取它最有价值的那一小块，不引入第二次调用：
 *   - 主调用本来就输出一份 JSON（正文 + 指令 + 摘要），顺带多一个 `new_entities` 字段；
 *   - 只接受 NPC / 物品 / 势力 三类，每回合最多 5 条；
 *   - 只登记**正文里明确点名**的东西，路人与泛指一律不要；
 *   - 合并进表时标 `来源 = AI补录`，面板里逐条可删，删过的进墓碑、不再复活。
 *
 * 明确不做（避免变成第二个幻觉源）：
 *   - 不做大总结、不做纪要、不做召回 —— 那是插件的记忆层，本项目靠全量状态 × 逐回合差量
 *   - 不覆盖状态 JSON 里的同名实体（以存档为准）
 *   - 不单独占一个 API 槽位：没有 `database` 槽位，也不新增请求
 */

/** 允许补录的三类。字符串同时就是 `gameDatabase` 里的表名，省一层映射 */
export type BackfillKind = 'NPC' | '物品' | '势力';

export interface BackfillEntity {
  /** `${kind}::${name}`，天然去重键 */
  id: string;
  kind: BackfillKind;
  name: string;
  /** 一句话说明：谁 / 在哪 / 是什么 */
  note: string;
  /** 记录时间（ISO） */
  at: string;
  source: 'ai';
}

interface BackfillStore {
  items: BackfillEntity[];
  /** 被玩家删掉的 id。留着是为了「删了就别再回来」 */
  tombstones: string[];
}

const STORAGE_KEY = 'huanjie_db_backfill_v1';

/** 每回合最多收几条。超过就按顺序截断 —— 报得越多越像在编 */
export const MAX_BACKFILL_PER_TURN = 5;
/** 总条数上限。补录是补漏，不该无限膨胀 */
export const MAX_BACKFILL_TOTAL = 200;

const KINDS: BackfillKind[] = ['NPC', '物品', '势力'];

/** 类型别名归一：模型很爱写「人物」「道具」「宗门」 */
const KIND_ALIASES: Record<string, BackfillKind> = {
  npc: 'NPC',
  人物: 'NPC',
  角色: 'NPC',
  npc角色: 'NPC',
  物品: '物品',
  道具: '物品',
  法宝: '物品',
  装备: '物品',
  物件: '物品',
  势力: '势力',
  宗门: '势力',
  门派: '势力',
  组织: '势力',
};

function emptyStore(): BackfillStore {
  return { items: [], tombstones: [] };
}

function read(): BackfillStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<BackfillStore>;
    return {
      items: Array.isArray(parsed.items) ? (parsed.items as BackfillEntity[]) : [],
      tombstones: Array.isArray(parsed.tombstones) ? (parsed.tombstones as string[]) : [],
    };
  } catch {
    return emptyStore();
  }
}

function write(store: BackfillStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 配额满不该影响游戏：先砍一半再试一次，还不行就放弃这次落盘
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ items: store.items.slice(-Math.floor(MAX_BACKFILL_TOTAL / 2)), tombstones: store.tombstones.slice(-50) })
      );
    } catch {
      /* 放弃 */
    }
  }
}

export function loadBackfill(): BackfillEntity[] {
  return read().items;
}

function normalizeKind(raw: unknown): BackfillKind | null {
  const key = String(raw ?? '').trim().toLowerCase();
  if (!key) return null;
  if ((KINDS as string[]).includes(key)) return key as BackfillKind;
  return KIND_ALIASES[key] ?? null;
}

/** 名称清洗：去掉书名号/引号/数量词，限 2–16 字 */
function normalizeName(raw: unknown): string | null {
  const name = String(raw ?? '')
    .trim()
    .replace(/^[《「『"'\s]+|[》」』"'\s]+$/g, '')
    .replace(/^[一二三四五六七八九十几数]+[把柄枚件本卷颗株块面张件]\s*/, '')
    .trim();
  if (name.length < 2 || name.length > 16) return null;
  if (/^\d+$/.test(name)) return null;
  return name;
}

function normalizeNote(raw: unknown): string {
  const note = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return note.length > 40 ? `${note.slice(0, 39)}…` : note;
}

/**
 * 把模型上报的 `new_entities` 收进补录表。
 *
 * @param raw 模型输出里的原始数组（不可信，逐项校验）
 * @param known 存档里已有的实体名（`gameDatabase.knownEntityNames`），命中的直接丢弃，
 *              免得「已经写在存档里的东西」也进补录表
 * @returns 本次真正新增的条目
 */
export function recordBackfillEntities(
  raw: unknown,
  known?: Partial<Record<BackfillKind, Set<string>>>
): BackfillEntity[] {
  if (!Array.isArray(raw) || !raw.length) return [];

  const store = read();
  const existing = new Set(store.items.map((e) => e.id));
  const tombstones = new Set(store.tombstones);
  const added: BackfillEntity[] = [];
  const at = new Date().toISOString();

  for (const row of raw) {
    if (added.length >= MAX_BACKFILL_PER_TURN) break;
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;

    const kind = normalizeKind(item.类型 ?? item.kind ?? item.type);
    if (!kind) continue;
    const name = normalizeName(item.名称 ?? item.name ?? item.名字);
    if (!name) continue;

    const id = `${kind}::${name}`;
    if (existing.has(id) || tombstones.has(id)) continue;
    if (known?.[kind]?.has(name)) continue;

    const entity: BackfillEntity = { id, kind, name, note: normalizeNote(item.说明 ?? item.note ?? item.备注), at, source: 'ai' };
    existing.add(id);
    added.push(entity);
    store.items.push(entity);
  }

  if (added.length) {
    // 总量封顶：只留最近的
    if (store.items.length > MAX_BACKFILL_TOTAL) {
      store.items = store.items.slice(-MAX_BACKFILL_TOTAL);
    }
    write(store);
  }
  return added;
}

/** 删一条：进墓碑，之后同一个名字不会再被补回来 */
export function removeBackfillEntity(id: string): void {
  const store = read();
  const before = store.items.length;
  store.items = store.items.filter((e) => e.id !== id);
  if (store.items.length === before) return;
  if (!store.tombstones.includes(id)) store.tombstones = [...store.tombstones, id].slice(-200);
  write(store);
}

/** 清空全部（墓碑保留：玩家删过的东西不该被 AI 再塞回来） */
export function clearBackfill(): void {
  const store = read();
  store.items = [];
  write(store);
}
