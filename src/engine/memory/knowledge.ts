/**
 * 认知隔离：把「谁有资格知道哪条事实」变成可计算的过滤器。
 *
 * 幻界原来只有一份全局叙事向量索引：检索不分视角，NPC 完全可能检索到
 * 「他当时不在场」的剧情，然后在对话里说出来。提示词里写「你不知道这件事」
 * 管不住向量检索 —— 只能靠数据层过滤。
 *
 * 这里的口径：
 *   1. 事实（WorldFact）产生时就带上 publicScope，由 `inferScope` 按路径推；
 *   2. 授予（KnowledgeGrant）按 scope 展开成具体主体，登记「从哪个 revision 起可见」；
 *   3. 检索结果带 narrativeIndex，用 `canKnowNarrative` 判断该视角是否可见；
 *   4. **没有记录的事默认可见**（向后兼容）：升级当回合就把所有历史剧情拉黑，
 *      会让老存档的检索直接空掉。
 */
import type { KnowledgeGrant, PublicScope, SubjectRef, WorldFact, WorldRuntimeState } from '@/engine/memory/types';
import { makeGrantId } from '@/engine/memory/types';

/** 空白范围不展开主体：local 没给出地点时按「同一地点才可见」，由调用方补 */
export function subjectsForScope(scope: PublicScope): SubjectRef[] {
  switch (scope.kind) {
    case 'public':
    case 'broadcast':
      return [{ type: 'all' }];
    default:
      return [];
  }
}

export function grantForFact(
  fact: WorldFact,
  revision: number,
  subjects?: SubjectRef[],
): KnowledgeGrant {
  const expanded = subjects && subjects.length ? subjects : subjectsForScope(fact.publicScope);
  return {
    grantId: makeGrantId(fact.factId, fact.publicScope),
    factId: fact.factId,
    scope: fact.publicScope,
    subjects: expanded,
    effectiveFromRevision: revision,
    at: Date.now(),
  };
}

/** 主体是否落在某个「许可」里：all 放行一切，player/npc 各自只认自己 */
export function subjectMatches(subject: SubjectRef, permit: SubjectRef): boolean {
  if (permit.type === 'all') return true;
  if (permit.type === 'player') return subject.type === 'player';
  return subject.type === 'npc' && permit.type === 'npc' && permit.id === subject.id;
}

function grantMatches(grant: KnowledgeGrant, subject: SubjectRef): boolean {
  return grant.subjects.some((s) => subjectMatches(subject, s));
}

/** 这条事实在指定视角、指定 revision 下是否可知 */
export function canKnow(
  runtime: WorldRuntimeState,
  factId: string,
  subject: SubjectRef,
  revision = runtime.revision,
): boolean {
  const grants = runtime.grants.filter(
    (g) => g.factId === factId && g.effectiveFromRevision <= revision && grantMatches(g, subject),
  );
  return grants.length > 0;
}

/**
 * 叙事检索的过滤器：一条检索命中的正文（narrativeIndex）是否属于该视角的见闻。
 *
 * 判定顺序：
 *   - 该段没有登记过任何事实 → 已知信息不足，放行（保守兼容，见文件头第 4 条）；
 *   - 登记过事实 → 只要有一条事实对该视角可见就放行；
 *   - 全部不可见 → 拦掉。
 */
export function canKnowNarrative(
  runtime: WorldRuntimeState,
  narrativeIndex: number,
  subject: SubjectRef,
  revision = runtime.revision,
): boolean {
  // 优先按「当时谁在场」判：一段正文里公开事与私事混在一起时，只有段级目击者说得清。
  const witness = (runtime.segmentWitnesses || []).find((s) => s.narrativeIndex === narrativeIndex);
  if (witness) return witness.witnesses.some((permit) => subjectMatches(subject, permit));

  // 老存档没有目击者记录，退回按事实判
  const facts = runtime.facts.filter((f) => f.narrativeIndex === narrativeIndex && f.status === 'active');
  if (facts.length === 0) return true;
  return facts.some((fact) => canKnow(runtime, fact.factId, subject, revision));
}

/** 给 UI/提示词用：某视角当前可见的事实 */
export function visibleFacts(
  runtime: WorldRuntimeState,
  subject: SubjectRef,
  limit = 20,
): WorldFact[] {
  const seen = new Set<string>();
  const result: WorldFact[] = [];
  for (let i = runtime.facts.length - 1; i >= 0; i -= 1) {
    const fact = runtime.facts[i];
    if (fact.status !== 'active' || seen.has(fact.factId)) continue;
    if (!canKnow(runtime, fact.factId, subject)) continue;
    seen.add(fact.factId);
    result.push(fact);
    if (result.length >= limit) break;
  }
  return result;
}

/** 授予去重：同一 fact 同一 scope 只留一条，避免广播事实每回合重复登记 */
export function mergeGrants(existing: KnowledgeGrant[], incoming: KnowledgeGrant[]): KnowledgeGrant[] {
  const byId = new Map<string, KnowledgeGrant>();
  for (const grant of existing) byId.set(grant.grantId, grant);
  for (const grant of incoming) {
    const prev = byId.get(grant.grantId);
    if (!prev) {
      byId.set(grant.grantId, grant);
      continue;
    }
    // 主体取并集，生效 revision 取更早的那个（先知道就一直知道）
    const merged: KnowledgeGrant = {
      ...prev,
      effectiveFromRevision: Math.min(prev.effectiveFromRevision, grant.effectiveFromRevision),
      subjects: [...prev.subjects, ...grant.subjects].filter(
        (s, idx, arr) =>
          arr.findIndex((x) => x.type === s.type && (x.type !== 'npc' || (s.type === 'npc' && x.id === s.id))) === idx,
      ),
    };
    byId.set(grant.grantId, merged);
  }
  return [...byId.values()];
}
