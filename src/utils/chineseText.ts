/**
 * 记忆字数的唯一口径：只数中文字，不数标点。
 *
 * 为什么单独抽一个模块：
 *   三级记忆都有字数上限（短期 ≤100 / 中期 ≤200 / 长期 ≤300），而「字数」在这
 *   个项目里有三种可能的算法 —— `String.length`（把标点、空格、数字、英文全算进去）、
 *   `[...text].length`（只解决代理对），以及玩家真正想要的「中文字数」。
 *   玩家说的是「不超过100字（中文字，不包含标点符号）」，所以：
 *     · 「【仙道19年1月1日 09:47 · 木曾山居】」这种元信息前缀不计入（先剥掉再数）；
 *     · 中文标点、空格、阿拉伯数字、英文单词都不计入；
 *     · 汉字（含扩展 A/B 区与兼容区）才 +1。
 *
 * 这样「我走进【酒馆】，要了一壶酒。」的正文是 8 字，而不是 15 字。
 * 截断也必须按同一口径走，否则会出现「写入时超了、校验时没超」的错位。
 */

/** 汉字：基本区 + 扩展 A + 兼容区 + 扩展 B 起的高位平面（用码点判断） */
function isHan(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK 统一表意文字
    (cp >= 0x3400 && cp <= 0x4dbf) || // 扩展 A
    (cp >= 0xf900 && cp <= 0xfaff) || // 兼容表意文字
    (cp >= 0x20000 && cp <= 0x2ebef) // 扩展 B~F
  );
}

/** 记忆条目前的「【时间 · 地点】」元信息前缀 */
const MEMORY_PREFIX = /^【[^】]{1,80}】\s*/;

/** 剥掉记忆条目的时间地点前缀，只留正文（不改变原文，只是为了计数与截断） */
export function stripMemoryPrefix(text: unknown): string {
  const raw = typeof text === 'string' ? text : String(text ?? '');
  return raw.replace(MEMORY_PREFIX, '').trim();
}

/**
 * 数中文字数（不含标点、空白、数字、英文）。
 * 前缀记得先用 `stripMemoryPrefix` 剥掉，否则「仙道」「年月日」会被算进正文。
 */
export function countChinese(text: unknown): number {
  const raw = typeof text === 'string' ? text : String(text ?? '');
  let n = 0;
  for (const ch of raw) if (isHan(ch)) n += 1;
  return n;
}

/** 末尾可以直接去掉的悬挂标点（截断后不该留下半个句子符号） */
const TRAILING_PUNCT = /[，、；：,;:\-—…·\s]+$/;

/**
 * 截断到最多 `max` 个中文字。
 * - 未超额时原样返回（不做任何 trim 以外的加工）；
 * - 超额时在「第 max 个汉字」处断开，并去掉末尾悬挂的逗号/顿号，补「…」表示未完。
 */
export function limitChinese(text: unknown, max: number): string {
  const raw = (typeof text === 'string' ? text : String(text ?? '')).trim();
  const cap = Math.max(1, Math.floor(Number(max) || 1));
  if (countChinese(raw) <= cap) return raw;

  let out = '';
  let n = 0;
  for (const ch of raw) {
    if (isHan(ch)) {
      if (n >= cap) break;
      n += 1;
    }
    out += ch;
  }
  out = out.replace(TRAILING_PUNCT, '');
  return `${out}…`;
}

/**
 * 记忆条目专用：先剥前缀 → 按中文字数截断 → 重新贴回前缀。
 * 前缀本身不计入配额，所以「带地点」不会挤掉正文。
 */
export function limitMemoryEntry(entry: unknown, max: number): string {
  const raw = (typeof entry === 'string' ? entry : String(entry ?? '')).trim();
  if (!raw) return '';
  const hit = MEMORY_PREFIX.exec(raw);
  if (!hit) return limitChinese(raw, max);
  const prefix = hit[0].trimEnd();
  const body = limitChinese(raw.slice(hit[0].length), max);
  return body ? `${prefix}${body}` : prefix;
}

/** 给界面用的「x / y 字」文案 */
export function chineseCountLabel(text: unknown, max: number): string {
  return `${countChinese(stripMemoryPrefix(text))} / ${max} 字`;
}
