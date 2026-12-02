/**
 * 法术消耗的口径与显示。
 *
 * 玩家定的规则：
 *   · 消耗必须是**具体点数**（「法力30点」「法力2点/秒」「血量100点」），不写百分比；
 *   · 资源名统一为 法力 / 血量 / 神识（禁术才用 寿元）；
 *   · 法术越强（熟练度要求越高）消耗越高。
 *
 * 但旧存档里写的是百分比（「灵气20%+神识10%」），模型也仍可能写出这种，
 * 所以这里做一层「读时规整」：百分比按当前上限折算成点数，旧资源名换成新名。
 * 只影响显示与提示词，不改存档。
 */

/** 折算百分比需要知道的上限 */
export interface CostVitals {
  法力?: number;
  血量?: number;
  神识?: number;
}

/** 资源改名：灵气 → 法力、气血 → 血量（先天八司的气血不在这里，见 fateAttributes） */
const RESOURCE_ALIAS: Record<string, string> = {
  灵气: '法力',
  气血: '血量',
};

const LEGAL_RESOURCES = ['法力', '血量', '神识', '寿元'] as const;

/** 没有上限数据时的兜底基数，保证仍能显示成点数而不是百分比 */
const FALLBACK_BASE: Record<string, number> = { 法力: 100, 血量: 100, 神识: 50 };

const baseOf = (resource: string, vitals?: CostVitals): number => {
  if (resource === '法力') return Number(vitals?.法力) > 0 ? Number(vitals?.法力) : FALLBACK_BASE.法力;
  if (resource === '血量') return Number(vitals?.血量) > 0 ? Number(vitals?.血量) : FALLBACK_BASE.血量;
  if (resource === '神识') return Number(vitals?.神识) > 0 ? Number(vitals?.神识) : FALLBACK_BASE.神识;
  return 0;
};

const SEGMENT_RE = /^(寿元|法力|血量|神识|灵气|气血)\s*(\d+(?:\.\d+)?)\s*(%|点|年)?\s*(?:\/\s*(秒|回合))?$/;

/** 单段消耗 → 规整后的文案；无法识别时返回 null */
const normalizeSegment = (raw: string, vitals?: CostVitals): string | null => {
  const seg = raw.trim().replace(/[：:]/g, '');
  if (!seg) return null;
  const m = SEGMENT_RE.exec(seg);
  if (!m) return null;

  const resource = RESOURCE_ALIAS[m[1]] ?? m[1];
  const value = Number(m[2]);
  const unit = m[3];
  const per = m[4];

  if (!Number.isFinite(value) || value <= 0) return null;

  // 寿元只按年，不折算百分比
  if (resource === '寿元') {
    return `寿元${Math.round(value)}年`;
  }

  let points: number;
  if (unit === '%' || unit === undefined) {
    // 百分比（或漏写单位）一律按上限折算成点数
    points = unit === '%'
      ? Math.max(1, Math.round((baseOf(resource, vitals) * value) / 100))
      : Math.round(value);
  } else {
    points = Math.round(value);
  }

  return `${resource}${points}点${per ? `/${per}` : ''}`;
};

/**
 * 把任意写法的消耗文案规整为「具体点数」写法。
 * 例：`灵气20%+神识10%` → `法力20点+神识5点`（假设法力上限 100、神识上限 50）
 */
export function concreteCostText(raw: unknown, vitals?: CostVitals): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';

  const parts = text
    .split(/[+＋、,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const part of parts) {
    const normalized = normalizeSegment(part, vitals);
    if (normalized) {
      out.push(normalized);
      continue;
    }
    // 认不出的写法：至少把旧资源名换掉，避免界面里继续出现「灵气」
    const renamed = part.replace(/灵气/g, '法力').replace(/气血/g, '血量');
    out.push(renamed);
  }
  return out.join('+');
}

/** 只改名、不折算（拿不到上限数据时用） */
export function renameCostResources(raw: unknown): string {
  return String(raw ?? '')
    .replace(/灵气/g, '法力')
    .replace(/气血/g, '血量');
}

/** 消耗里是否已含合法资源名（用于提示词/修复层判断） */
export function hasLegalCostResource(raw: unknown): boolean {
  const text = String(raw ?? '');
  return LEGAL_RESOURCES.some((r) => text.includes(r));
}

