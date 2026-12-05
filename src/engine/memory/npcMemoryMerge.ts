/**
 * NPC 记忆的「相邻近似合并」
 *
 * 为什么要这一步：
 *   模型每回合可能把同一件事反复写进同一个 NPC 的记忆里（尤其是刚发生过、
 *   又被检索召回强调过的事件）。这些条目不仅费 token，还会**误导模型** ——
 *   同一件事出现三遍，模型会以为它很重要，于是继续回写，形成正反馈。
 *   所以合并重复项不只是省体积，更是打断这个反馈。
 *
 * 为什么只比「相邻」：
 *   `记忆` 是追加写入的，数组顺序就是时间顺序，重复通常就发生在相邻几条之间。
 *   全两两比较是 O(n²)：15 条要 105 次，30 个 NPC 每回合三千多次；
 *   相邻窗口（默认 ±2）是 O(n)，效果几乎一样。
 *
 * 为什么保留「较长的那条」而不是拼起来：
 *   近似重复的两条里，长的通常是短的信息超集（模型第二次写往往更详细）。
 *   直接留长的信息不丢；拼接则会造出读起来断裂的长句，还可能让时间前缀重复。
 */

import { textSimilarity } from '@/engine/memory/memoryRefine';
import { stripMemoryPrefix } from '@/engine/parse/chineseText';

export interface MergeAdjacentOptions {
  /** 相似度阈值：达到即视为同一条，默认 0.82 */
  threshold?: number;
  /** 向前/向后各比几条，默认 2 */
  window?: number;
}

export interface MergeAdjacentResult {
  /** 合并后的新数组（未改动时原样返回同一引用，便于调用方判断是否有变化） */
  memories: unknown[];
  /** 合并掉多少条（原长度 - 新长度） */
  removed: number;
}

/** 记忆条目转纯文本：兼容 `{时间,事件}` / `{时间,内容}` / 纯字符串 */
export function memoryTextOf(m: unknown): string {
  if (typeof m === 'string') return m;
  if (m && typeof m === 'object') {
    const o = m as Record<string, unknown>;
    const time = String(o.时间 ?? '').trim();
    const text = String(o.事件 ?? o.内容 ?? '').trim();
    return time ? `【${time}】${text}` : text;
  }
  return '';
}

/**
 * 把相邻的近似重复记忆合成一条。
 *
 * @param memories 原数组（不会被修改）
 */
export function mergeAdjacentMemories(
  memories: unknown[],
  options: MergeAdjacentOptions = {}
): MergeAdjacentResult {
  if (!Array.isArray(memories) || memories.length < 2) {
    return { memories, removed: 0 };
  }

  const threshold = Math.max(0.5, Math.min(1, options.threshold ?? 0.82));
  const window = Math.max(1, Math.floor(options.window ?? 2));

  const out: unknown[] = [];
  /** 只用于比对的正文（剥掉「【时间 · 地点】」前缀） */
  const cmpTexts: string[] = [];
  let removed = 0;

  for (const item of memories) {
    const text = memoryTextOf(item);
    if (!text) {
      // 空条目直接丢掉，但不算「合并」（它本来就不占信息）
      removed += 1;
      continue;
    }
    // [前缀不计入相似度] 同一场景里接连发生的两件事，前缀（时间·地点）往往一字不差，
    // 拿整条去比会把相似度顶到阈值之上，于是两条不同的正事被当成重复合并掉一条。
    const cmp = stripMemoryPrefix(text) || text;

    // 只和最近 window 条比：更早的重复不值得为它多算
    let hitIndex = -1;
    const from = Math.max(0, out.length - window);
    for (let i = out.length - 1; i >= from; i -= 1) {
      if (textSimilarity(cmp, cmpTexts[i]) >= threshold) {
        hitIndex = i;
        break;
      }
    }

    if (hitIndex >= 0) {
      // 保留信息更全的一条（通常就是后写的那条），位置沿用先出现的位置，保持时间顺序
      if (cmp.length > cmpTexts[hitIndex].length) {
        out[hitIndex] = item;
        cmpTexts[hitIndex] = cmp;
      }
      removed += 1;
      continue;
    }

    out.push(item);
    cmpTexts.push(cmp);
  }

  return { memories: removed > 0 ? out : memories, removed };
}
