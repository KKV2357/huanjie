/**
 * 记忆条目的「时间 + 地点」口径。
 *
 * 为什么要带上地点：
 *   以前短期/中期记忆只有时间前缀（【仙道19年1月1日 09:47】），做记忆合并时
 *   只能按「文字像不像」判断，于是同一天、同一个屋子里发生的几件事各占一条，
 *   而跨越很远、时隔数日的两件事反而因为都出现「他」「剑」被判成重复。
 *   带上地点后，合并的第一优先级就是「同一天 + 同一地点」——这正是玩家自己
 *   记忆一段经历的方式。
 *
 * 存的是字符串（`社交.记忆.*` 一直是 string[]），约定格式：
 *   【仙道19年1月1日 09:47 · 木曾山居】正文……
 * 解析时对旧格式（没有 `· 地点`）保持兼容，缺失就返回空地点。
 */

export interface MemoryMeta {
  /** 完整的时间文本，例如「19年1月1日 09:47」（旧档可能还带「仙道」前缀） */
  time: string;
  /** 日期键，用于「同一天」判断：19-1-1 */
  dateKey: string;
  /** 地点名（取位置描述的最后一段），缺失为空串 */
  place: string;
  /** 去掉前缀后的正文 */
  text: string;
}

const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/** 位置描述取最后一段作为地点名：「日本·长野县·木曾山居」→「木曾山居」 */
export function placeNameOf(locationDesc: unknown): string {
  const raw = String(locationDesc ?? '').trim();
  if (!raw) return '';
  const parts = raw.split(/[·・>＞/／]/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : raw;
}

/** 由游戏时间构造「X年X月X日 HH:MM」时间文本（保留给调用方拼记忆前缀时使用；纪年不带前缀） */
export function formatGameTime(t: { 年?: number; 月?: number; 日?: number; 小时?: number; 分钟?: number } | null | undefined): string {
  if (!t) return '未知时间';
  // 月 / 日缺失时按 1 起算：与 gameDisplay 的口径保持一致，避免记忆里出现「0 月 0 日」
  const y = num(t.年);
  const m = num(t.月, 1);
  const d = num(t.日, 1);
  const hh = String(num(t.小时)).padStart(2, '0');
  const mm = String(num(t.分钟)).padStart(2, '0');
  return `${y}年${m}月${d}日 ${hh}:${mm}`;
}

/** 构造一条带时间与地点的记忆字符串 */
export function formatMemoryEntry(opts: {
  time: string;
  place?: string;
  text: string;
}): string {
  const time = opts.time.trim() || '未知时间';
  const place = (opts.place || '').trim();
  const head = place ? `${time} · ${place}` : time;
  return `【${head}】${opts.text.trim()}`;
}

/**
 * 解析记忆条目的前缀。
 * 兼容三种写法：
 *   【仙道19年1月1日 09:47 · 木曾山居】…
 *   【仙道19年1月1日 09:47】…
 *   【第一天·清晨】…（NPC 记忆里常见的自由时间）
 */
export function parseMemoryEntry(entry: unknown): MemoryMeta {
  const raw = typeof entry === 'string' ? entry : String((entry as any)?.事件 ?? (entry as any)?.内容 ?? '');
  const hit = /^【([^】]{1,80})】\s*/.exec(raw || '');
  if (!hit) {
    return { time: '', dateKey: '', place: '', text: (raw || '').trim() };
  }
  const head = hit[1];
  const body = raw.slice(hit[0].length).trim();
  const [timePart, ...rest] = head.split(/\s*[·・|]\s*/);
  // 旧档的记忆前缀还带纪年字样（【仙道19年1月1日 09:47…】/【仙历…】），显示时剥掉，日期键照旧算
  const time = (timePart || '').trim().replace(/^(?:仙道|仙历)\s*/, '');
  const place = rest.join(' · ').trim();
  const dateHit = /(\d{1,4})年\s*(\d{1,2})月\s*(\d{1,2})日/.exec(time);
  const dateKey = dateHit
    ? `${Number(dateHit[1])}-${Number(dateHit[2])}-${Number(dateHit[3])}`
    : time.replace(/\s*\d{1,2}:\d{2}\s*$/, '').trim(); // 没有年月日时退化成「去掉时刻的时间文本」
  return { time, dateKey, place, text: body };
}

/** 记忆是否带地点（用于判断能否按地点合并） */
export function hasPlace(meta: MemoryMeta): boolean {
  return !!meta.place;
}
