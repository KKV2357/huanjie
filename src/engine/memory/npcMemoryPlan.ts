/**
 * NPC 记忆治理的纯决策部分，不碰 store、不调模型、不发请求。
 *
 * 两级策略来自玩家口径，数字可在记忆中心调整。总条数超过 mergeThreshold
 * （默认 15）时先做相邻近似合并，纯字符串运算零成本；合并后仍超过
 * compressThreshold（默认 10）时，把最老的 batch（默认 10）条交给 AI 压成
 * 一条总结。
 *
 * 先合并后压缩，是因为本地运算不花钱也不动模型，往往已经把体积降下来；降到
 * 目标线以下才值得付一次模型调用。
 *
 * 本文件不 import 任何东西，是为了让阈值、批量、保底条数这些边界可以直接进
 * 冒烟测试，不必把整条链路跑起来。
 */

export interface NpcMemoryLike {
  名字?: string;
  记忆?: unknown[];
}

/** 相邻合并的候选（第一级） */
export interface NpcMergeCandidate {
  key: string;
  name: string;
  total: number;
}

/** AI 压缩的候选（第二级） */
export interface NpcCompressCandidate {
  key: string;
  name: string;
  total: number;
  /** 本次要压掉的条数（压完保留 total - count 条） */
  count: number;
}

/** 一次总结最少的条数，与 `npcService.summarizeMemories` 的下限保持一致 */
export const NPC_MIN_BATCH = 3;
/** 压缩后至少保留多少条原始记忆：全压成总结会让 NPC 最近的言行失去细节 */
export const NPC_MIN_KEEP = 5;

function nameOf(key: string, npc: NpcMemoryLike | undefined): string {
  return String(npc?.名字 || key);
}

/**
 * 第一级：挑出需要做相邻合并的 NPC（`记忆` 条数严格大于 threshold）。
 *
 * 合并本身零成本，但仍然给个门槛 —— 十几条以内的重复对上下文影响很小，
 * 没必要每回合都去写一遍存档。
 */
export function pickMergeCandidates(
  relations: Record<string, NpcMemoryLike> | null | undefined,
  options: { mergeThreshold: number; skip?: (name: string, key?: string) => boolean }
): NpcMergeCandidate[] {
  if (!relations) return [];
  const threshold = Math.floor(options.mergeThreshold);
  if (!Number.isFinite(threshold) || threshold < 2) return [];

  const out: NpcMergeCandidate[] = [];
  for (const [key, npc] of Object.entries(relations)) {
    const mem = npc?.记忆;
    if (!Array.isArray(mem)) continue;
    if (mem.length <= threshold) continue;
    const name = nameOf(key, npc);
    if (options.skip?.(name, key)) continue;
    out.push({ key, name, total: mem.length });
  }
  return out.sort((a, b) => b.total - a.total);
}

/**
 * 第二级：挑出合并后仍超标、需要 AI 压缩的 NPC。
 *
 * `count` 的算法：压掉「最老的 batch 条」，但保证
 *   · 至少压 NPC_MIN_BATCH 条（少于这个数不值得一次模型调用）；
 *   · 压完至少留 NPC_MIN_KEEP 条（保住最近言行的细节）。
 */
export function pickCompressCandidates(
  relations: Record<string, NpcMemoryLike> | null | undefined,
  options: {
    /** 合并后仍超过该值就压缩（严格大于） */
    compressThreshold: number;
    /** 一次压掉最老多少条 */
    batch: number;
    /** 一次最多处理几个 NPC（避免批量打 API） */
    maxNpc: number;
    /** 压完至少保留多少条，默认 NPC_MIN_KEEP */
    minKeep?: number;
    /** 返回 true 表示本轮跳过（冷却中） */
    skip?: (name: string) => boolean;
  }
): NpcCompressCandidate[] {
  if (!relations) return [];
  const threshold = Math.floor(options.compressThreshold);
  if (!Number.isFinite(threshold) || threshold <= NPC_MIN_BATCH) return [];

  const batch = Math.max(NPC_MIN_BATCH, Math.floor(options.batch));
  const minKeep = Math.max(NPC_MIN_BATCH, Math.floor(options.minKeep ?? NPC_MIN_KEEP));
  const maxNpc = Math.max(1, Math.floor(options.maxNpc));

  const out: NpcCompressCandidate[] = [];
  for (const [key, npc] of Object.entries(relations)) {
    const mem = npc?.记忆;
    if (!Array.isArray(mem)) continue;
    const total = mem.length;
    if (total <= threshold) continue;
    const name = nameOf(key, npc);
    if (options.skip?.(name)) continue;

    const count = Math.max(NPC_MIN_BATCH, Math.min(batch, total - minKeep));
    out.push({ key, name, total, count });
  }

  // 越胀的先处理，这样即便每轮限量，几回合内整体规模也会迅速回落
  return out.sort((a, b) => b.total - a.total).slice(0, maxNpc);
}
