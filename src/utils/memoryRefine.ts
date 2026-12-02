/**
 * 召回结果二次精炼
 *
 * [本地改造] 向量召回会把「语义相近」的段落都拎回来，其中相当一部分是
 * 刚刚发生过、已经在短期记忆里的内容。原样注入有两个害处：
 *   1. 浪费 token —— 重复内容在 prompt 里占的位置最贵（靠近输入区）；
 *   2. 误导模型 —— 同一件事出现两遍，模型容易以为它很重要，反复回写。
 * 这里做纯本地的二次处理：剔重、限长、保留最不重复的部分。
 * 不调用任何模型，纯字符串运算，开销可以忽略。
 */

/** 判定两段文字是否高度重复：取字符二元组重合度，避免要求逐字一致 */
export function textSimilarity(a: string, b: string): number {
  const norm = (s: string) => s.replace(/[\s，。、；：！？「」『』（）()【】\-—…·"'']/g, '');
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const shorter = x.length <= y.length ? x : y;
  const longer = x.length <= y.length ? y : x;
  // 短的那段有八成以上出现在长段落里，就认为重复
  if (longer.includes(shorter) && shorter.length > 20) return 0.9;
  const grams = (s: string) => {
    const set = new Set<string>();
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  };
  const gx = grams(x);
  const gy = grams(y);
  let hit = 0;
  for (const g of gx) if (gy.has(g)) hit++;
  return hit / Math.max(gx.size, 1);
}

/** 把召回段落按空行/标题切块 */
function splitBlocks(section: string): string[] {
  return String(section || '')
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface RefineOptions {
  /** 最多保留多少字符，超出按顺序截断 */
  maxChars?: number;
  /** 与短期记忆相似度超过该阈值就丢弃，默认 0.72 */
  dupThreshold?: number;
}

export interface RefineResult {
  text: string;
  droppedDuplicates: number;
  droppedByLength: number;
  beforeChars: number;
  afterChars: number;
}

/**
 * 精炼召回结果。
 * @param section 原始召回段落（buildSectionForPrompt 的返回值）
 * @param recentTexts 最近几回合的正文（短期记忆），用于判重
 */
export function refineRecalledSection(
  section: string,
  recentTexts: readonly string[],
  options: RefineOptions = {}
): RefineResult {
  const maxChars = options.maxChars ?? 3200;
  const dupThreshold = options.dupThreshold ?? 0.72;
  const beforeChars = String(section || '').length;

  if (!section || beforeChars === 0) {
    return { text: '', droppedDuplicates: 0, droppedByLength: 0, beforeChars: 0, afterChars: 0 };
  }

  const recent = (recentTexts || []).filter((t) => typeof t === 'string' && t.trim().length > 10);
  const blocks = splitBlocks(section);

  const kept: string[] = [];
  const keptSignatures: string[] = [];
  let droppedDuplicates = 0;
  let droppedByLength = 0;
  let used = 0;

  for (const block of blocks) {
    // 与短期记忆重复
    if (recent.some((r) => textSimilarity(block, r) >= dupThreshold)) {
      droppedDuplicates++;
      continue;
    }
    // 与已保留的召回块重复
    if (keptSignatures.some((k) => textSimilarity(block, k) >= dupThreshold)) {
      droppedDuplicates++;
      continue;
    }
    // 超长保护
    if (used + block.length > maxChars) {
      droppedByLength++;
      continue;
    }
    kept.push(block);
    keptSignatures.push(block);
    used += block.length;
  }

  return {
    text: kept.join('\n\n'),
    droppedDuplicates,
    droppedByLength,
    beforeChars,
    afterChars: used,
  };
}

/**
 * 从存档里挑出「当前场景最可能被提到的几个 NPC」。
 * 只取关系里好感或最近互动靠前的几个名字，用于增强召回的查询词。
 */
export function pickNearbyNpcNames(saveData: unknown, limit = 4): string {
  try {
    const rel = (saveData as { 社交?: { 关系?: Record<string, unknown> } })?.社交?.关系;
    if (!rel || typeof rel !== 'object') return '';
    const scored = Object.entries(rel)
      .map(([name, value]) => {
        const v = value as { 好感?: number; 最近互动?: string } | null;
        const affection = typeof v?.好感 === 'number' ? v.好感 : 0;
        return { name, affection };
      })
      .sort((a, b) => b.affection - a.affection)
      .slice(0, limit)
      .map((x) => x.name);
    return scored.join('、');
  } catch {
    return '';
  }
}
