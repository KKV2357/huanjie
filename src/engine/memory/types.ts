/**
 * 世界运行时的契约：事实、证据、知识授予、命令回执、投影、迁移。
 *
 * 这一层只解决一个问题：**「谁在什么时候、凭什么、知道了什么，世界因此变成了什么样」**。
 * 幻界原来的状态是「一份可变的存档 + 一回合变更日志」，能看不能用 ——
 * 回退之后无法判断哪段正文该作废，NPC 检索无法判断他该不该知道，重放也无法保证不二次结算。
 *
 * 这里的取舍：
 *   - 事实与授予**都落在存档里**（`系统.运行时`），因此快照回退天然带走运行时，不需要第二套回滚；
 *   - 所有 id 都从内容指纹推出来（同一份提案重放得到同一个 id），所以幂等不依赖内存；
 *   - 运行时只追加事实、不做就地改写；投影（纪要/新闻/未读）是可丢弃的派生视图。
 */

/** 运行时 schema 版本：只增不改，改结构必须走迁移 */
export const RUNTIME_SCHEMA_VERSION = 1;

/** 公开范围：谁能获知这条事实 */
export type PublicScope =
  | { kind: 'private' }
  | { kind: 'local'; locationIds: string[] }
  | { kind: 'faction'; factionIds: string[] }
  | { kind: 'public'; regionIds?: string[] }
  | { kind: 'broadcast'; networkIds: string[] };

export type SubjectRef = { type: 'player' } | { type: 'npc'; id: string } | { type: 'all' };

/** 证据：这条事实是从哪句话、哪条指令来的 */
export type EvidenceRef =
  | { kind: 'command'; commandId: string; fingerprint: string }
  | { kind: 'narrative_span'; narrativeIndex: number; startOffset: number; endOffset: number; textFingerprint: string }
  | { kind: 'receipt'; receiptId: string }
  | { kind: 'migration'; migrationId: string; sourceFingerprint: string };

export interface WorldFact {
  factId: string;
  turnId: string;
  revision: number;
  type: string;
  /** 结算后的值（不是指令本身）：审计时看的是「世界变成了什么」 */
  payload: Record<string, unknown>;
  publicScope: PublicScope;
  evidence: EvidenceRef[];
  /** 正文里的位置，认知隔离按它过滤检索结果 */
  narrativeIndex?: number;
  supersedes?: string;
  status: 'active' | 'superseded';
  at: number;
}

export interface KnowledgeGrant {
  grantId: string;
  factId: string;
  scope: PublicScope;
  subjects: SubjectRef[];
  effectiveFromRevision: number;
  at: number;
}

export type AdjudicationVerdict = 'applied' | 'rejected' | 'duplicate';

export interface CommandReceipt {
  receiptId: string;
  commandId: string;
  fingerprint: string;
  turnId: string;
  verdict: AdjudicationVerdict;
  code: string;
  key?: string;
  action?: string;
  revision: number;
  at: number;
}

export interface TurnDigest {
  turnId: string;
  revision: number;
  at: number;
  /** 一句话摘要，给世界纪要/新闻投影用 */
  headline: string;
  factIds: string[];
  rejected: number;
}

export interface OutboxItem {
  id: string;
  kind: 'digest' | 'news';
  revision: number;
  payload: Record<string, unknown>;
  status: 'pending' | 'delivered';
}

export interface RuntimeProjections {
  digests: TurnDigest[];
  news: Array<{ id: string; revision: number; at: number; text: string; factIds: string[] }>;
  revisions: Record<string, number>;
}

export interface RuntimeMigrationMeta {
  status: 'none' | 'pending_confirmation' | 'migrated' | 'read_only_recovery' | 'failed';
  sourceVersion?: number | string;
  sourceFingerprint?: string;
  migrationId?: string;
  warnings: string[];
  confirmedAtRevision?: number;
}

/**
 * 正文段的目击者。
 *
 * 为什么不在事实级别判：一段正文里往往同时有「天气变了（public）」和「你左肋旧伤裂开（private）」，
 * 按事实判的两种结果都不对 —— 任一可见就泄露私事，全部可见就把公开事件一起挡掉。
 * 真正决定「这段话该不该被这个角色检索到」的是**当时谁在场**，所以按段记一次目击者。
 */
export interface SegmentWitness {
  narrativeIndex: number;
  revision: number;
  /** 目击者；含 all 表示世人皆知 */
  witnesses: SubjectRef[];
}

export interface WorldRuntimeState {
  schemaVersion: number;
  branchId: string;
  revision: number;
  turnCount: number;
  lastTurnId?: string;
  facts: WorldFact[];
  grants: KnowledgeGrant[];
  receipts: CommandReceipt[];
  /** commandId → 回执，重放同一条命令直接命中，不二次结算 */
  commandIndex: Record<string, { receiptId: string; verdict: AdjudicationVerdict; revision: number }>;
  projections: RuntimeProjections;
  outbox: OutboxItem[];
  migration: RuntimeMigrationMeta;
  /** 按段记的目击者；老存档没有这一层，读取时退回按事实判 */
  segmentWitnesses?: SegmentWitness[];
}

/** 容量上限：账本不能跟着回合数线性涨 */
export const LIMITS = {
  facts: 600,
  grants: 1800,
  receipts: 900,
  commandIndex: 900,
  digests: 60,
  news: 40,
  outbox: 120,
  evidencePerFact: 6,
  segments: 400,
} as const;

// ---------------------------------------------------------------- 指纹与哈希

/** FNV-1a 64 位（BigInt 版）：稳定、够短、不依赖 crypto 与运行环境 */
export function hashString(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

/** 稳定序列化：对象键排序，保证同一份内容在任何插入顺序下得到同一个指纹 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const source = value as Record<string, unknown>;
  const keys = Object.keys(source).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(source[key])}`).join(',')}}`;
}

export function fingerprint(value: unknown): string {
  return hashString(stableStringify(value));
}

/**
 * 命令 id = 回合 + 指纹。
 * 同一回合重放同一份提案 → 同一个 id → 回执命中；跨回合的同一条提案也要能区分，
 * 所以回合号必须进 id。
 */
export function makeCommandId(turnId: string, command: unknown): string {
  return `cmd_${hashString(`${turnId}|${stableStringify(command)}`).slice(0, 20)}`;
}

export function makeFactId(turnId: string, key: string, revision: number): string {
  return `fact_${hashString(`${turnId}|${key}|${revision}`).slice(0, 20)}`;
}

export function makeGrantId(factId: string, scope: PublicScope): string {
  return `grant_${hashString(`${factId}|${stableStringify(scope)}`).slice(0, 20)}`;
}

// ---------------------------------------------------------------- 投影：由 key 推公开范围

/**
 * 从变量路径推「这条变化本该被谁知道」。
 * 规则刻意保守：拿不准就按 private 处理 —— 少给 NPC 知道，比让他未卜先知安全。
 */
export function inferScope(key: string): PublicScope {
  if (!key) return { kind: 'private' };
  if (key.startsWith('世界.') || key.startsWith('世界状态')) {
    return { kind: 'public' };
  }
  if (key.startsWith('社交.宗门') || key.startsWith('社交.关系')) {
    return { kind: 'local', locationIds: [] };
  }
  if (key.startsWith('系统.') || key.startsWith('元数据')) {
    return { kind: 'private' };
  }
  return { kind: 'private' };
}

/** 事实类型：取路径前两段，便于统计与投影筛选 */
export function inferFactType(key: string): string {
  const parts = String(key || '').split('.').filter(Boolean);
  if (parts.length === 0) return 'unknown';
  return parts.slice(0, 2).join('.');
}

export function emptyRuntime(): WorldRuntimeState {
  return {
    schemaVersion: RUNTIME_SCHEMA_VERSION,
    branchId: `branch_${hashString(String(Date.now())).slice(0, 12)}`,
    revision: 0,
    turnCount: 0,
    facts: [],
    grants: [],
    receipts: [],
    commandIndex: {},
    projections: { digests: [], news: [], revisions: {} },
    outbox: [],
    migration: { status: 'none', warnings: [] },
    segmentWitnesses: [],
  };
}
