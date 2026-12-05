/**
 * 记忆合并：先并「同一天 + 同一地点」的条目，再退回按文字相似度合并。
 *
 * 玩家的直觉是那天在那间屋子里的事算一件，合并因此分两路。
 * 主逻辑是同时间同地点：同一天同一地点的若干条按顺序两两合并，合并结果继续
 * 参与下一轮，直到一轮没有任何合并为止。多轮的意义在于一轮只能吃掉相邻的，
 * 第二轮才能把第一轮的两个结果并成一块，越合越像一次完整的经历。
 * 没有地点信息的老记忆走相邻近似那一路，沿用 memoryRefine 的相似度，避免因为
 * 缺字段就完全不合。
 *
 * 合并只压缩写法，不编造内容：正文按顺序拼接、去掉重复分句，时间取最早的一条，
 * 地点保留共同的。
 */
import { textSimilarity } from '@/engine/memory/memoryRefine';
import { parseMemoryEntry } from '@/engine/memory/memoryMeta';

export interface LocalMergeOptions {
  /** 相似度阈值（第二路合并用） */
  threshold?: number;
  /** 单条合并结果的最大字数，超出就停止继续并入（防止压成一大段） */
  maxChars?: number;
  /** 最多几轮「再合并」 */
  maxPasses?: number;
}

export interface LocalMergeResult {
  memories: string[];
  /** 被合并掉的条数 */
  removed: number;
  /** 其中有多少条是靠「同一天同地点」合掉的 */
  mergedByTimePlace: number;
  /** 实际跑了几轮 */
  passes: number;
}

/** 拆分一句话里的分句，用于去重（按中英文分号、句号、换行切） */
const splitClauses = (text: string): string[] =>
  text
    .split(/[。；;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

/** 合并两段正文：保留先后顺序，重复分句只留一次 */
export function mergeMemoryText(a: string, b: string): string {
  const kept: string[] = [];
  const seen: string[] = [];
  for (const sentence of splitClauses(`${a}。${b}`)) {
    // 与已保留的分句高度相似就跳过（同一件事写了两遍）
    if (seen.some((s) => textSimilarity(s, sentence) >= 0.8)) continue;
    seen.push(sentence);
    kept.push(sentence);
  }
  return kept.join('；');
}

/** 两条记忆是否「同一天 + 同一地点」 */
function sameTimeAndPlace(a: string, b: string): boolean {
  const ma = parseMemoryEntry(a);
  const mb = parseMemoryEntry(b);
  if (!ma.place || !mb.place) return false;
  if (ma.place !== mb.place) return false;
  if (!ma.dateKey || !mb.dateKey) return false;
  return ma.dateKey === mb.dateKey;
}

/** 把两条同天同地的记忆合成一条：时间取早的，正文去重拼接 */
function mergePair(a: string, b: string, maxChars: number): string {
  const ma = parseMemoryEntry(a);
  const mb = parseMemoryEntry(b);
  const text = mergeMemoryText(ma.text, mb.text);
  const head = ma.place ? `${ma.time} · ${ma.place}` : ma.time;
  const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
  return `【${head}】${clipped}`;
}

/**
 * 本地合并（零成本，不调模型）。
 *
 * @param memories 原数组（不会被修改）
 */
export function mergeMemoriesLocally(memories: unknown[], options: LocalMergeOptions = {}): LocalMergeResult {
  const threshold = Math.max(0.5, Math.min(1, options.threshold ?? 0.82));
  const maxChars = Math.max(200, options.maxChars ?? 1200);
  const maxPasses = Math.max(1, Math.min(6, options.maxPasses ?? 4));

  let list = (Array.isArray(memories) ? memories : [])
    .map((m) => (typeof m === 'string' ? m : String((m as any)?.事件 ?? (m as any)?.内容 ?? '')))
    .map((s) => s.trim())
    .filter(Boolean);

  const originalLength = list.length;
  let mergedByTimePlace = 0;
  let passes = 0;

  // ── 第一路：同一天同地点，多轮两两合并 ──
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    const next: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      const prev = next[next.length - 1];
      if (prev && sameTimeAndPlace(prev, cur) && prev.length + cur.length < maxChars * 2) {
        next[next.length - 1] = mergePair(prev, cur, maxChars);
        mergedByTimePlace += 1;
        changed = true;
        continue;
      }
      next.push(cur);
    }
    list = next;
    passes = pass + 1;
    if (!changed) break;
  }

  // ── 第二路：相邻近似（没有地点信息的老记忆走这里） ──
  const deduped: string[] = [];
  for (const item of list) {
    const hitIdx = deduped.findIndex((kept) => textSimilarity(kept, item) >= threshold);
    if (hitIdx >= 0) {
      // 留信息更全的那条，位置沿用先出现的，保持时间顺序
      if (item.length > deduped[hitIdx].length) deduped[hitIdx] = item;
      continue;
    }
    deduped.push(item);
  }

  return {
    memories: deduped,
    removed: originalLength - deduped.length,
    mergedByTimePlace,
    passes,
  };
}
