/**
 * 共享内容的「卡片摘要」与「预览行」——纯函数，不碰网络与 store。
 *
 * 列表接口只回 id / 作者 / 大小，卡片要显示标题、一句话简介、标签，
 * 只能从内容本身推；预览弹窗也要把同样的字段摊开给人看。
 * 这两件事都放在这里，页面只负责取数据，口径统一、也方便回归测试。
 */

export type SummaryKind = 'worldPack' | 'originSet' | 'entrySet' | 'companion';

export interface ShareSummary {
  title: string;
  summary: string;
  count: number;
  tags: string[];
}

export interface PreviewRow {
  name: string;
  lines: Array<{ label: string; value: string }>;
}

const clip = (s: unknown, n = 76): string => {
  const text = String(s ?? '').replace(/\s+/g, ' ').trim();
  return text.length > n ? `${text.slice(0, n)}…` : text;
};

const pushTag = (list: string[], v: unknown) => {
  const s = String(v ?? '').trim();
  if (s && !list.includes(s)) list.push(s);
};

const asRows = (data: unknown): Array<Record<string, unknown>> =>
  (Array.isArray(data) ? data : []).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object');

const nameList = (rows: Array<Record<string, unknown>>): string =>
  rows.map((r) => String(r.name ?? '').trim()).filter(Boolean).slice(0, 4).join('、');

/**
 * 从一条共享内容的 data 里推一个卡片能用的摘要。
 * 全部按「数组 + 字段可能缺失」容错 —— 老条目、上传格式变化都不该让列表炸掉。
 */
export function summarizeShare(kind: SummaryKind, data: unknown): ShareSummary {
  const rows = asRows(data);
  const count = rows.length;
  const first = rows[0] ?? {};
  const tags: string[] = [];

  if (!count) return { title: '空内容包', summary: '这个包里没有条目', count: 0, tags: [] };

  if (kind === 'worldPack') {
    for (const r of rows) pushTag(tags, r.genre);
    const n0 = String(first.name ?? '').trim();
    return {
      title: count > 1 ? `${n0} 等 ${count} 个世界` : n0 || '未命名世界',
      summary: clip(first.description) || nameList(rows),
      count,
      tags: tags.slice(0, 4),
    };
  }

  if (kind === 'originSet') {
    for (const r of rows) {
      pushTag(tags, r.genre);
      pushTag(tags, r.category);
    }
    return {
      title: `出身包 · ${count} 条`,
      summary: clip(first.description) || nameList(rows),
      count,
      tags: tags.slice(0, 4),
    };
  }

  if (kind === 'entrySet') {
    for (const r of rows) {
      pushTag(tags, r.genre);
      pushTag(tags, r.tier);
    }
    return {
      title: `词条包 · ${count} 条`,
      summary: clip(first.description) || nameList(rows),
      count,
      tags: tags.slice(0, 4),
    };
  }

  // companion：一条就是一个人物，直接拿姓名当标题
  for (const r of rows) {
    pushTag(tags, r.realm);
    pushTag(tags, r.identity);
  }
  const name = String(first.name ?? '').trim();
  return {
    title: name || '未命名伙伴',
    summary: clip(first.background) || [first.identity, first.realm].map((v) => String(v ?? '').trim()).filter(Boolean).join(' · '),
    count,
    tags: tags.slice(0, 4),
  };
}

/** 一条内容（不管原来在哪张卡里）自己的摘要：标题就是它的名字 */
export function summarizeEntry(kind: SummaryKind, entry: unknown): ShareSummary {
  const row = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
  const base = summarizeShare(kind, [entry])
  const name = String(row.name ?? '').trim()
  return { ...base, title: name || base.title, count: 1 }
}

/** 把一条内容摊成「字段 → 值」的预览行，预览弹窗按这个顺序渲染 */
export function previewRows(kind: SummaryKind, data: unknown): PreviewRow[] {
  return asRows(data).map((r) => {
    const lines: Array<{ label: string; value: string }> = [];
    const pick = (label: string, value: unknown) => {
      const text = typeof value === 'number' ? String(value) : String(value ?? '').trim();
      if (text) lines.push({ label, value: text });
    };
    if (kind === 'worldPack') {
      pick('年代', r.era);
      pick('类型', r.genre);
      pick('简介', r.description);
    } else if (kind === 'originSet') {
      pick('类别', r.category);
      pick('属性点', r.point_adjustment);
      pick('题材', r.genre);
      pick('描述', r.description);
    } else if (kind === 'entrySet') {
      pick('品阶', r.tier);
      pick('消耗', r.cost);
      pick('题材', r.genre);
      pick('描述', r.description);
      pick('加成', Array.isArray(r.bonuses) ? (r.bonuses as unknown[]).map(String).join('、') : r.bonuses);
    } else {
      pick('身份', r.identity);
      pick('境界', r.realm);
      pick('背景', r.background);
    }
    return { name: String(r.name ?? '').trim() || '未命名', lines };
  });
}
