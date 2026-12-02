/**
 * 世界运行时：把「LLM 提议 → 宿主裁决 → 事实入账 → 授予知识 → 投影出视图」串成一条线。
 *
 * 和现有链路的关系：
 *   - 不替换 `commandValidator` / `commandValueValidator` / 已故 NPC 冻结 —— 那些是**裁决规则**，
 *     继续由 AIBidirectionalSystem 跑；这里只负责给每条提案留一张**回执**（准/驳/重复）。
 *   - 不改存档结构，只在 `系统.扩展.运行时` 下挂一份账本。这样回合快照回退时，
 *     事实、授予、回执、投影会一起退回，不需要第二套回滚机制。
 *   - 投影（世界纪要 / 新闻 / 未读）是可丢弃的派生视图：删了能从账本重算。
 */
import type { SaveData } from '@/types/game';
import {
  LIMITS,
  RUNTIME_SCHEMA_VERSION,
  emptyRuntime,
  fingerprint,
  inferFactType,
  inferScope,
  makeCommandId,
  makeFactId,
  stableStringify,
  type CommandReceipt,
  type OutboxItem,
  type PublicScope,
  type SubjectRef,
  type TurnDigest,
  type WorldFact,
  type WorldRuntimeState,
} from './types';
import { canKnowNarrative, grantForFact, mergeGrants, visibleFacts } from './knowledge';

const RUNTIME_KEY = '运行时';
const READONLY_WARN = '存档里的世界运行时来自更新版本，已进入只读恢复：本回合不写账本，请升级客户端后再玩。';

/**
 * 账本挂在哪：`系统.扩展.运行时`。
 * 挂在「扩展」下面有两个原因：一是 `toSaveData()` 只重建它认识的顶层子键，
 * 随手加的 `系统.运行时` 会在下一次落盘时被丢掉；二是 store 里 `systemExtension`
 * 是原样进出的，读回来不用整份深拷贝。
 */
function runtimeBucket(saveData: any): Record<string, unknown> | null {
  if (!saveData || typeof saveData !== 'object') return null;
  if (!saveData.系统 || typeof saveData.系统 !== 'object') saveData.系统 = {};
  const system = saveData.系统;
  if (!system.扩展 || typeof system.扩展 !== 'object' || Array.isArray(system.扩展)) {
    system.扩展 = {};
  }
  const ext = system.扩展;
  if (!ext[RUNTIME_KEY] || typeof ext[RUNTIME_KEY] !== 'object' || Array.isArray(ext[RUNTIME_KEY])) {
    if (ext[RUNTIME_KEY] !== undefined && !readRuntime(saveData)) {
      // 占位符（true/'' 之类）先清掉，否则后面读不到也写不进
      delete ext[RUNTIME_KEY];
    }
    return ext;
  }
  return ext;
}

export function readRuntime(saveData: any): WorldRuntimeState | null {
  const raw = saveData?.系统?.扩展?.[RUNTIME_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const runtime = raw as WorldRuntimeState;
  if (!Array.isArray(runtime.facts) || !runtime.projections) return null;
  return runtime;
}

function sourceFingerprint(saveData: any): string {
  const keys = ['元数据', '角色', '社交', '世界', '系统'].filter((key) => saveData?.[key] !== undefined);
  return fingerprint(keys);
}

/**
 * 取运行时；没有就按当前存档造一份，并把迁移状态写清楚。
 * 返回 `{ runtime, readOnly }`：只读时调用方不得写入（版本比本客户端新）。
 */
export function ensureRuntime(saveData: any): { runtime: WorldRuntimeState; readOnly: boolean } {
  const bucket = runtimeBucket(saveData);
  if (!bucket) {
    const fallback = emptyRuntime();
    fallback.migration = { status: 'failed', warnings: ['存档结构异常，无法挂载世界运行时'] };
    return { runtime: fallback, readOnly: true };
  }

  const existing = readRuntime(saveData);
  if (existing) {
    if (existing.schemaVersion > RUNTIME_SCHEMA_VERSION) {
      if (existing.migration?.status !== 'read_only_recovery') {
        existing.migration = {
          ...(existing.migration || { warnings: [] }),
          status: 'read_only_recovery',
          warnings: [...(existing.migration?.warnings || []), READONLY_WARN],
        };
      }
      return { runtime: existing, readOnly: true };
    }
    reconcileRuntime(existing);
    return { runtime: existing, readOnly: false };
  }

  // 首次挂载：老存档升级到运行时。状态记 migrated，并留下来源指纹便于排查
  const created = emptyRuntime();
  created.migration = {
    status: 'migrated',
    sourceVersion: (saveData as any)?.元数据?.版本号,
    sourceFingerprint: sourceFingerprint(saveData),
    migrationId: `mig_${fingerprint(sourceFingerprint(saveData)).slice(0, 12)}`,
    warnings: [],
  };
  bucket[RUNTIME_KEY] = created;
  return { runtime: created, readOnly: false };
}

/** 投影与账本的 revision 对不齐时（例如手动改档），丢掉未来投影，保留账本 */
export function reconcileRuntime(runtime: WorldRuntimeState): void {
  const rev = runtime.revision;
  runtime.projections.digests = (runtime.projections.digests || []).filter((d) => d.revision <= rev);
  runtime.projections.news = (runtime.projections.news || []).filter((n) => n.revision <= rev);
  runtime.outbox = (runtime.outbox || []).filter((o) => o.revision <= rev);
}

/** 迁移状态：给界面/日志用的一句话 */
export function migrationStatusLabel(saveData: any): string {
  const runtime = readRuntime(saveData);
  if (!runtime) return '未挂载';
  const status = runtime.migration?.status || 'none';
  if (status === 'read_only_recovery') return '只读恢复（存档来自更新版本）';
  if (status === 'pending_confirmation') return '待确认迁移';
  if (status === 'migrated') return '已迁移到世界运行时';
  if (status === 'failed') return '迁移失败';
  return '尚未迁移';
}

// ---------------------------------------------------------------- 裁决与回执

export interface AdjudicationInput {
  turnId: string;
  command: { action?: string; key?: string; value?: unknown };
  /** 由裁决规则（校验/冻结/只读保护）给出的结论，宿主不重复判定 */
  code?: string;
}

export interface AdjudicationResult {
  commandId: string;
  fingerprint: string;
  verdict: 'applied' | 'rejected' | 'duplicate';
  code: string;
}

/**
 * 幂等闸门：在真正执行一条命令**之前**调用。
 * - 同一回合重放同一份提案 → duplicate，调用方应跳过执行；
 * - 否则返回 applied 的预登记（执行完再补回执，失败则改判 rejected）。
 */
export function beginCommand(saveData: any, input: AdjudicationInput): AdjudicationResult {
  const { runtime, readOnly } = ensureRuntime(saveData);
  const normalized = {
    action: String(input.command?.action || ''),
    key: String(input.command?.key || ''),
    value: input.command?.value ?? null,
  };
  const commandId = makeCommandId(input.turnId, normalized);
  const print = fingerprint(normalized);

  if (readOnly) {
    return { commandId, fingerprint: print, verdict: 'rejected', code: 'runtime_read_only' };
  }

  const hit = runtime.commandIndex[commandId];
  if (hit) {
    return { commandId, fingerprint: print, verdict: 'duplicate', code: `duplicate:${hit.verdict}` };
  }
  return { commandId, fingerprint: print, verdict: 'applied', code: input.code || 'ok' };
}

/**
 * 落回执。执行成功、执行异常、被裁决规则驳回都要落，
 * 否则「这条提案为什么没生效」在事后完全查不到。
 */
export function finishCommand(
  saveData: any,
  input: {
    turnId: string;
    commandId: string;
    fingerprint: string;
    verdict: 'applied' | 'rejected' | 'duplicate';
    code: string;
    key?: string;
    action?: string;
  },
): CommandReceipt | null {
  const { runtime, readOnly } = ensureRuntime(saveData);
  if (readOnly) return null;

  const receipt: CommandReceipt = {
    receiptId: `rcpt_${input.commandId.replace(/^cmd_/, '')}_${input.verdict}`,
    commandId: input.commandId,
    fingerprint: input.fingerprint,
    turnId: input.turnId,
    verdict: input.verdict,
    code: input.code,
    key: input.key,
    action: input.action,
    revision: runtime.revision,
    at: Date.now(),
  };

  // 同一条命令的回执只留最后一次结论（失败后重试成功时不保留两条）
  runtime.receipts = runtime.receipts.filter((r) => r.commandId !== receipt.commandId);
  runtime.receipts.push(receipt);
  if (runtime.receipts.length > LIMITS.receipts) {
    runtime.receipts.splice(0, runtime.receipts.length - LIMITS.receipts);
  }
  runtime.commandIndex[input.commandId] = {
    receiptId: receipt.receiptId,
    verdict: input.verdict,
    revision: runtime.revision,
  };
  const indexKeys = Object.keys(runtime.commandIndex);
  if (indexKeys.length > LIMITS.commandIndex) {
    for (const key of indexKeys.slice(0, indexKeys.length - LIMITS.commandIndex)) {
      delete runtime.commandIndex[key];
    }
  }
  return receipt;
}

// ---------------------------------------------------------------- 提交一回合

export interface AppliedChange {
  key: string;
  action: string;
  oldValue?: unknown;
  newValue?: unknown;
  /** 这条变更对应的回执：有了它，事实的证据链在正文之外还有一道凭据 */
  receiptId?: string;
}

export interface CommitTurnInput {
  turnId: string;
  /** 本回合正文将落在叙事历史的第几条；认知隔离靠它把「事实」和「哪段正文」对上 */
  narrativeIndex?: number;
  applied: AppliedChange[];
  rejected?: Array<{ key?: string; action?: string; reason?: string }>;
  /** 正文片段：给了就记成证据（起止偏移 + 文本指纹） */
  narrativeSpan?: { startOffset: number; endOffset: number; text: string };
  /** 额外的主体：本回合在场的人（local 范围据此展开） */
  presentSubjects?: SubjectRef[];
}

export interface CommitTurnResult {
  revision: number;
  factsAdded: number;
  grantsAdded: number;
  digest: TurnDigest | null;
}

/**
 * 回合收束：把本回合「已经生效的变更」记成事实，派生授予与投影。
 * 只记**结算后的结果**（key + 新值），不记模型原话 —— 审计要的是世界变成了什么。
 */
export function commitTurn(saveData: any, input: CommitTurnInput): CommitTurnResult {
  const { runtime, readOnly } = ensureRuntime(saveData);
  if (readOnly) return { revision: runtime.revision, factsAdded: 0, grantsAdded: 0, digest: null };

  const revision = runtime.revision + 1;
  runtime.revision = revision;
  runtime.turnCount += 1;
  runtime.lastTurnId = input.turnId;

  const baseEvidence = [] as WorldFact['evidence'];
  if (input.narrativeSpan) {
    baseEvidence.push({
      kind: 'narrative_span',
      narrativeIndex: input.narrativeIndex ?? -1,
      startOffset: input.narrativeSpan.startOffset,
      endOffset: input.narrativeSpan.endOffset,
      textFingerprint: fingerprint(input.narrativeSpan.text),
    });
  }

  const addedFacts: WorldFact[] = [];
  for (const change of input.applied) {
    if (!change?.key) continue;
    const factId = makeFactId(input.turnId, change.key, revision);
    if (runtime.facts.some((f) => f.factId === factId)) continue; // 同回合重复提交不重复入账
    const evidence = [...baseEvidence];
    if (change.receiptId) evidence.push({ kind: 'receipt', receiptId: change.receiptId });
    const fact: WorldFact = {
      factId,
      turnId: input.turnId,
      revision,
      type: inferFactType(change.key),
      payload: {
        key: change.key,
        action: change.action,
        value: change.newValue === undefined ? null : change.newValue,
      },
      publicScope: inferScope(change.key),
      evidence: evidence.slice(0, LIMITS.evidencePerFact),
      narrativeIndex: input.narrativeIndex,
      status: 'active',
      at: Date.now(),
    };
    addedFacts.push(fact);
    runtime.facts.push(fact);
  }

  // 授予：public/broadcast 直接展开为 all；local 只给「在场的人」；
  // private 永远只挂玩家 —— 在场不等于有资格知道你身上的暗伤。
  const incomingGrants = addedFacts.map((fact) => {
    let subjects: SubjectRef[] = [];
    if (fact.publicScope.kind === 'local') {
      subjects = (input.presentSubjects || []).slice();
      if (subjects.length === 0) subjects.push({ type: 'player' });
    } else if (fact.publicScope.kind === 'private' || fact.publicScope.kind === 'faction') {
      subjects = [{ type: 'player' }];
    }
    return grantForFact(fact, revision, subjects);
  });
  const beforeGrants = runtime.grants.length;
  runtime.grants = mergeGrants(runtime.grants, incomingGrants);
  const grantsAdded = Math.max(0, runtime.grants.length - beforeGrants);

  // 段级目击者：这段正文当时谁在场，就谁能检索到它。
  // 刻意**不**因为「本回合有公开事实」就把整段升级成世人皆知 —— 公开的是事实，
  // 不是这段叙述；叙述里仍可能写着只有玩家自己知道的事。
  if (typeof input.narrativeIndex === 'number') {
    mergeSegmentWitness(runtime, input.narrativeIndex, input.presentSubjects, revision);
  }

  if (runtime.facts.length > LIMITS.facts) {
    runtime.facts.splice(0, runtime.facts.length - LIMITS.facts);
  }
  if (runtime.grants.length > LIMITS.grants) {
    runtime.grants.splice(0, runtime.grants.length - LIMITS.grants);
  }

  // 投影：先入 outbox，再 flush 成可读视图（投递失败的留在队列里等下次）
  const headline = buildHeadline(addedFacts, input.rejected || []);
  const digest: TurnDigest = {
    turnId: input.turnId,
    revision,
    at: Date.now(),
    headline,
    factIds: addedFacts.map((f) => f.factId),
    rejected: input.rejected?.length || 0,
  };
  enqueue(saveData, {
    id: `out_${digest.turnId}_${revision}`,
    kind: 'digest',
    revision,
    payload: digest as unknown as Record<string, unknown>,
    status: 'pending',
  });
  flushOutbox(saveData);

  return { revision, factsAdded: addedFacts.length, grantsAdded, digest };
}

function buildHeadline(facts: WorldFact[], rejected: Array<{ reason?: string }>): string {
  if (facts.length === 0) {
    return rejected.length ? `本回合 ${rejected.length} 条提案被驳回，世界未变` : '本回合世界未变';
  }
  const byType = new Map<string, number>();
  for (const fact of facts) byType.set(fact.type, (byType.get(fact.type) || 0) + 1);
  const parts = [...byType.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([type, count]) => `${type}×${count}`);
  return `${parts.join('，')}（共 ${facts.length} 条事实）`;
}

// ---------------------------------------------------------------- 投影与 outbox

export function enqueue(saveData: any, item: OutboxItem): void {
  const { runtime, readOnly } = ensureRuntime(saveData);
  if (readOnly) return;
  runtime.outbox.push(item);
  if (runtime.outbox.length > LIMITS.outbox) {
    runtime.outbox.splice(0, runtime.outbox.length - LIMITS.outbox);
  }
}

/**
 * 投递 outbox：digest → 世界纪要；news → 新闻投影。
 * 投递是幂等的（按 id 去重），所以可以每回合都 flush 一次。
 */
export function flushOutbox(saveData: any): number {
  const { runtime, readOnly } = ensureRuntime(saveData);
  if (readOnly) return 0;

  let delivered = 0;
  for (const item of runtime.outbox) {
    if (item.status === 'delivered') continue;
    if (item.kind === 'digest') {
      const digest = item.payload as unknown as TurnDigest;
      if (!runtime.projections.digests.some((d) => d.turnId === digest.turnId)) {
        runtime.projections.digests.push(digest);
      }
      runtime.projections.revisions.digests = Math.max(
        runtime.projections.revisions.digests || 0,
        item.revision,
      );
    } else if (item.kind === 'news') {
      const text = String((item.payload as any)?.text || '').trim();
      if (text && !runtime.projections.news.some((n) => n.id === item.id)) {
        runtime.projections.news.push({
          id: item.id,
          revision: item.revision,
          at: Date.now(),
          text,
          factIds: Array.isArray((item.payload as any)?.factIds) ? (item.payload as any).factIds : [],
        });
      }
      runtime.projections.revisions.news = Math.max(runtime.projections.revisions.news || 0, item.revision);
    }
    item.status = 'delivered';
    delivered += 1;
  }

  runtime.outbox = runtime.outbox.filter((o) => o.status !== 'delivered');
  runtime.projections.digests = runtime.projections.digests.slice(-LIMITS.digests);
  runtime.projections.news = runtime.projections.news.slice(-LIMITS.news);
  return delivered;
}

// ---------------------------------------------------------------- 认知隔离入口

export interface NarrativeHit {
  entry: { narrativeIndex?: number };
}

/**
 * 过滤叙事检索结果：命中段如果登记了「该视角不该知道」的事实，就拦掉。
 * 默认视角是玩家；NPC 侧调用时传 `{type:'npc', id}`。
 */
export function filterNarrativeHits<T extends NarrativeHit>(
  saveData: any,
  hits: T[],
  subject: SubjectRef = { type: 'player' },
): T[] {
  const runtime = readRuntime(saveData);
  if (!runtime) return hits;
  return hits.filter((hit) => {
    const index = Number(hit.entry?.narrativeIndex);
    if (!Number.isFinite(index) || index < 0) return true;
    return canKnowNarrative(runtime, index, subject);
  });
}

/**
 * 提示词视角：给某个角色装配提示词前，先用它换一份「他能看到的世界」。
 *
 * 做两件事：
 *   1. 摘掉 `系统.扩展.运行时` —— 账本里有全部事实（含别人的私事）和回执指纹，
 *      它属于宿主，不该出现在任何角色（尤其是 NPC）的上下文里；
 *   2. 单列一份「已知事实」，只取该视角 `visibleFacts` 的最近若干条 ——
 *      这样「知识授予」不只是检索层过滤器，也真的进了 NPC 的认知。
 *
 * 返回的是深拷贝，调用方可以随意再裁剪，不影响真实存档。
 */
export function subjectViewForPrompt(saveData: any, subject: SubjectRef = { type: 'player' }, limit = 12): any {
  const view = JSON.parse(JSON.stringify(saveData ?? {}));
  if (view?.系统?.扩展 && typeof view.系统.扩展 === 'object') {
    delete view.系统.扩展.运行时;
    if (Object.keys(view.系统.扩展).length === 0) delete view.系统.扩展;
  }
  const runtime = readRuntime(saveData);
  if (runtime) {
    const known = visibleFacts(runtime, subject, limit).map((fact) => {
      const raw = stableStringify(fact.payload?.value ?? null);
      const value = raw.length > 60 ? `${raw.slice(0, 60)}…` : raw;
      return `${fact.payload?.key || fact.type}=${value}`;
    });
    view.系统 = view.系统 && typeof view.系统 === 'object' ? view.系统 : {};
    view.系统.已知事实 = known;
  }
  return view;
}

// ---------------------------------------------------------------- 回合锚点

/**
 * 回合锚点：这一批变更属于哪一段正文、该用哪个 turnId 做幂等。
 *
 * 两条口径，都是踩过的坑：
 *   - **正文索引取 `length - 1`**。调用方是在正文已经 push 之后才执行指令的，
 *     传 `length` 会把事实挂到「还不存在的下一段」上 —— 真实段落一条事实都没有，
 *     认知隔离于是全部放行，等于没做。
 *   - **没挂正文的调用（宗门结算、世界事件等后台）不能用正文长度当 turnId**。
 *     它们不新增段落，连续两次就会共用同一个 id，后一次的指令会被判成重复而静默丢弃。
 *     这类调用改用账本里的回合数推一个 `bg*` id：同一存档状态下稳定（重放仍幂等），
 *     提交后 turnCount 前进，下一次就换新 id。
 */
export function turnAnchor(
  saveData: any,
  options: { attachedToNarrative: boolean },
): { turnId: string; narrativeIndex?: number } {
  const list = saveData?.系统?.历史?.叙事;
  const length = Array.isArray(list) ? list.length : 0;
  if (options.attachedToNarrative && length > 0) {
    return { turnId: `t${length - 1}`, narrativeIndex: length - 1 };
  }
  const runtime = readRuntime(saveData);
  return { turnId: `bg${(runtime?.turnCount || 0) + 1}` };
}

/** 段级目击者的合并：同一段被多次提交时取并集，玩家永远在列 */
function mergeSegmentWitness(
  runtime: WorldRuntimeState,
  narrativeIndex: number,
  presentSubjects: SubjectRef[] | undefined,
  revision: number,
): void {
  if (!Number.isFinite(narrativeIndex) || narrativeIndex < 0) return;
  const witnesses: SubjectRef[] = [];
  const permit = (s: SubjectRef) => {
    const dup = witnesses.some(
      (w) => w.type === s.type && (w.type !== 'npc' || (s.type === 'npc' && w.id === s.id)),
    );
    if (!dup) witnesses.push(s);
  };
  (presentSubjects || []).forEach(permit);
  permit({ type: 'player' });

  runtime.segmentWitnesses = runtime.segmentWitnesses || [];
  const existed = runtime.segmentWitnesses.find((s) => s.narrativeIndex === narrativeIndex);
  if (existed) {
    for (const w of witnesses) {
      const dup = existed.witnesses.some(
        (x) => x.type === w.type && (x.type !== 'npc' || (w.type === 'npc' && x.id === w.id)),
      );
      if (!dup) existed.witnesses.push(w);
    }
    existed.revision = revision;
  } else {
    runtime.segmentWitnesses.push({ narrativeIndex, revision, witnesses });
  }
  if (runtime.segmentWitnesses.length > LIMITS.segments) {
    runtime.segmentWitnesses.splice(0, runtime.segmentWitnesses.length - LIMITS.segments);
  }
}

/**
 * 只记「这一段正文谁在场」，不推进 revision、不写投影。
 *
 * 用在「本回合没有任何状态变更」的提前返回路径上：那一回合没有事实可入账，
 * 但正文照样写了，读者照样在场 —— 不记的话这段正文对任何 NPC 都是默认可见的。
 */
export function recordSegmentWitness(
  saveData: any,
  input: { narrativeIndex: number; presentSubjects?: SubjectRef[] },
): void {
  const { runtime, readOnly } = ensureRuntime(saveData);
  if (readOnly) return;
  mergeSegmentWitness(runtime, input.narrativeIndex, input.presentSubjects, runtime.revision);
}

/** 诊断用：一屏能看懂的账本状态 */
export function runtimeStats(saveData: any): {
  revision: number;
  turns: number;
  facts: number;
  grants: number;
  receipts: number;
  settled: boolean;
  migration: string;
} {
  const runtime = readRuntime(saveData);
  if (!runtime) {
    return { revision: 0, turns: 0, facts: 0, grants: 0, receipts: 0, settled: false, migration: '未挂载' };
  }
  return {
    revision: runtime.revision,
    turns: runtime.turnCount,
    facts: runtime.facts.length,
    grants: runtime.grants.length,
    receipts: runtime.receipts.length,
    settled: runtime.outbox.length === 0,
    migration: runtime.migration?.status || 'none',
  };
}

/** 生成稳定键：给外部（测试、诊断面板）核对同一份输入是否得到同一指纹 */
export function debugFingerprint(value: unknown): string {
  return fingerprint(value);
}

export { stableStringify };
export type { PublicScope };
