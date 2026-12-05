/**
 * NPC 记忆自动治理，分两级。
 *
 * 社交.关系 是整张人物表，每个 NPC 带一个没有上限的记忆数组。原先只能手动在
 * 人物名录里逐个点「压缩记忆」，玩几百回合后注入模型的状态越来越大，模型响应
 * 随之变慢变贵。本服务让这件事每回合自动做一遍，数字可在记忆中心的设置里调整。
 *
 * 第一级是相邻近似合并，本地字符串运算，零成本。条数超过 15 开始检查。模型常把
 * 同一件事反复写进同一个 NPC，这些重复项既费字数，又会误导模型把它当成重要的
 * 事继续回写，形成正反馈。合并重复项同时解决体积和这个反馈。
 * 第二级是 AI 压缩，只在必要时付费。合并后仍超过 10，就把最老的 10 条压成一条
 * 总结写进记忆总结，压完至少保留 5 条原始记忆，避免最近的言行失去细节。
 *
 * 几条刻意保留的约束：后台执行，触发端不等待，不阻塞本回合的正文渲染；同一时刻
 * 只跑一轮，避免两轮同时改 relationships 互相覆盖；一轮最多 AI 压缩两个 NPC，
 * 防止开局十个人超标就连打十个请求；某个 NPC 总结失败后十分钟内不再重试；本回合
 * 刚触发过中期到长期的总结时，调用方传 allowAi=false 跳过 AI 压缩那步，纯本地的
 * 合并照做。
 */

import { replaceNpcMemories, summarizeMemories } from '@/engine/rules/npc/npcService';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { DEFAULT_MEMORY_SETTINGS, readMemorySettings } from '@/engine/memory/memorySettings';
import { mergeAdjacentMemories } from '@/engine/memory/npcMemoryMerge';
import { NPC_MIN_BATCH, pickCompressCandidates, pickMergeCandidates } from '@/engine/memory/npcMemoryPlan';

export interface NpcCompressOutcome {
  /** NPC 名字 */
  npc: string;
  /** 本次合并掉的重复条数（第一级） */
  merged: number;
  /** 本次被 AI 压缩掉的原始条数（第二级） */
  summarized: number;
}

/** 每轮最多对几个 NPC 做 AI 压缩 */
const MAX_NPC_PER_RUN = 2;
/** 失败后的冷却时间 */
const RETRY_COOLDOWN_MS = 10 * 60 * 1000;
/** 相似度阈值：达到即视为同一条记忆 */
const MERGE_THRESHOLD = 0.82;

let running = false;
/** 某个 NPC 上次失败的时间戳，用于冷却 */
const failedAt = new Map<string, number>();
/**
 * 上一次做相邻合并时各 NPC 的记忆条数。
 * 条数没变说明没有新记忆写入，没必要重复扫（省掉每回合的无谓遍历）。
 */
const lastMergedLength = new Map<string, number>();

/** 是否正在跑（面板可据此显示状态，测试也用它判断重入） */
export function isAutoCompressRunning(): boolean {
  return running;
}

/** 清空内部状态（手动重试或换存档时调用） */
export function clearCompressCooldown(): void {
  failedAt.clear();
  lastMergedLength.clear();
  // 某一轮卡在上游请求时 running 永远是 true，之后每回合都会直接 return。
  // 这里一并复位，手动重试才真的能重试。
  running = false;
}

function cooldownOk(name: string, now: number): boolean {
  const at = failedAt.get(name);
  return at === undefined || now - at > RETRY_COOLDOWN_MS;
}

function readRelations(): Record<string, { 名字?: string; 记忆?: unknown[] }> {
  const gs = useGameStateStore();
  return (gs.relationships || {}) as Record<string, { 名字?: string; 记忆?: unknown[] }>;
}

/**
 * 第一级：相邻近似合并（本地，不调模型）。
 *
 * @returns 名字 → 合并掉的条数
 */
async function runMergeStage(mergeThreshold: number): Promise<Map<string, number>> {
  const merged = new Map<string, number>();
  const relations = readRelations();

  const candidates = pickMergeCandidates(relations, {
    mergeThreshold,
    // 条数没变过就跳过：没有新写入就不会产生新的重复。
    // 缓存按关系键存，这里也要按 key 取（键与名字不一定相同）。
    skip: (_name, key) => lastMergedLength.get(key ?? '') === (relations[key ?? '']?.记忆?.length ?? -1),
  });
  if (!candidates.length) return merged;

  for (const candidate of candidates) {
    const key = candidate.key;
    const npc = relations[key];
    const before = Array.isArray(npc?.记忆) ? (npc.记忆 as unknown[]) : [];
    const result = mergeAdjacentMemories(before, { threshold: MERGE_THRESHOLD });
    if (result.removed <= 0) {
      // 没合并成功也要记住「这个长度已经查过」，否则每回合都会重新扫一遍
      lastMergedLength.set(key, before.length);
      continue;
    }

    try {
      await replaceNpcMemories(candidate.name, result.memories);
      lastMergedLength.set(key, result.memories.length);
      merged.set(candidate.name, result.removed);
      console.log(
        `[NPC记忆] 「${candidate.name}」相邻合并：${before.length} → ${result.memories.length} 条（去掉 ${result.removed} 条重复）`
      );
    } catch (err) {
      // 合并失败不影响别的 NPC，也不该触发冷却（它不是模型调用失败）
      console.warn(
        `[NPC记忆] 「${candidate.name}」合并写回失败：`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return merged;
}

/**
 * 跑一轮治理。
 *
 * @returns 实际处理过的 NPC 列表；空数组表示这轮没有需要处理的
 */
export async function autoCompressNpcMemories(options?: {
  /** 覆盖第一级门槛 */
  mergeThreshold?: number;
  /** 覆盖第二级门槛 */
  compressThreshold?: number;
  /** 覆盖一次压缩的条数 */
  batch?: number;
  /** 覆盖每轮 AI 压缩的 NPC 上限 */
  maxNpc?: number;
  /** 是否允许 AI 压缩，默认 true */
  allowAi?: boolean;
  /** 忽略开关与冷却，强制尝试（手动触发用） */
  force?: boolean;
}): Promise<NpcCompressOutcome[]> {
  if (running) return [];

  const settings = readMemorySettings();
  if (options?.force !== true && settings.npcMemoryAutoEnabled !== true) return [];

  const mergeThreshold = Math.floor(
    options?.mergeThreshold ?? settings.npcMemoryMergeThreshold ?? DEFAULT_MEMORY_SETTINGS.npcMemoryMergeThreshold
  );
  const compressThreshold = Math.floor(
    options?.compressThreshold ??
      settings.npcMemoryCompressThreshold ??
      DEFAULT_MEMORY_SETTINGS.npcMemoryCompressThreshold
  );
  const batch = Math.floor(options?.batch ?? settings.npcMemoryBatch ?? DEFAULT_MEMORY_SETTINGS.npcMemoryBatch);
  const maxNpc = Math.max(1, Math.floor(options?.maxNpc ?? MAX_NPC_PER_RUN));
  const allowAi = options?.allowAi !== false;

  running = true;
  const outcomes = new Map<string, NpcCompressOutcome>();
  try {
    // 先做本地合并：零成本，往往这一步就把体积压到达标线附近
    const mergedCounts = await runMergeStage(mergeThreshold);
    for (const [name, count] of mergedCounts) {
      outcomes.set(name, { npc: name, merged: count, summarized: 0 });
    }

    // 合并后仍超标才付 AI 调用
    if (!allowAi) return [...outcomes.values()];

    const now = Date.now();
    // 重新读一次：合并刚写过 store，条数以最新为准
    const relations = readRelations();
    const candidates = pickCompressCandidates(relations, {
      compressThreshold,
      batch,
      maxNpc,
      skip: (name) => options?.force !== true && !cooldownOk(name, now),
    });

    for (const candidate of candidates) {
      try {
        const summarized = await summarizeMemories(candidate.name, candidate.count);
        failedAt.delete(candidate.name);
        const prev = outcomes.get(candidate.name);
        outcomes.set(candidate.name, {
          npc: candidate.name,
          merged: prev?.merged ?? 0,
          summarized,
        });
        // 压完条数变了，下一轮允许再做一次合并检查
        lastMergedLength.delete(candidate.key);
        console.log(
          `[NPC记忆] 「${candidate.name}」压缩最旧 ${summarized} 条（${candidate.total} → ${candidate.total - summarized} 条）`
        );
      } catch (err) {
        failedAt.set(candidate.name, Date.now());
        console.warn(
          `[NPC记忆] 压缩「${candidate.name}」失败（10 分钟内不再重试）：`,
          err instanceof Error ? err.message : err
        );
      }
    }
  } finally {
    running = false;
  }

  return [...outcomes.values()];
}

/**
 * 后台触发一轮治理（不等待、不抛错）。
 *
 * 调用点在每回合结束时，与 `triggerMemorySummary` 同一层：
 * 用 `void` 起一个独立任务，任何异常都只记日志，绝不影响本回合的存档与渲染。
 *
 * @param allowAi 本回合已触发过中期总结时传 false，只做本地合并，避免两个后台 AI 请求抢配额
 */
export function scheduleNpcMemoryCompress(allowAi = true): void {
  void autoCompressNpcMemories({ allowAi })
    .then((outcomes) => {
      const touched = outcomes.filter((o) => o.merged > 0 || o.summarized > 0);
      if (!touched.length) return;
      console.log(
        `[NPC记忆] 本轮处理 ${touched.length} 人：` +
          touched
            .map((o) => `${o.npc}${o.merged ? ` 合并${o.merged}` : ''}${o.summarized ? ` 压缩${o.summarized}` : ''}`)
            .join('、')
      );
    })
    .catch((err) => {
      console.warn('[NPC记忆] 自动治理异常（已忽略）:', err instanceof Error ? err.message : err);
    });
}

/** 供测试/诊断：当前参与合并检查的条数缓存 */
export function getMergeMemoSize(): number {
  return lastMergedLength.size;
}

export { NPC_MIN_BATCH };
