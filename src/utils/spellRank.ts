/**
 * 法术的四个大阶。
 *
 *   低阶 —— 炼气、筑基
 *   中阶 —— 金丹、元婴
 *   高阶 —— 化神、炼虚
 *   上阶 —— 合体、渡劫
 *
 * 阶不是「同一门术练到第几层」，而是两门不同的术：低阶火球术与中阶火球术同名，
 * 前者炼气弟子捏一团火球砸人，后者一记能烧穿半条街，耗的法力也差着量级。
 *
 * 阶不再由功法层数决定。旧口径是「1-2 层只出低阶、7 层以上才上阶」，可现在法术默认
 * 第一层就全解锁，再按层卡阶就会把镇派绝学在解锁那一刻压成低阶火球。阶的上限改由
 * **功法品级**定（品级自带境界天花板）：常见/普通 低阶、精良/优秀 中阶、稀世/史诗 高阶、
 * 传说/神话 上阶。这套映射在 utils/techniqueSpellPolicy，本文件只管阶本身的结构与读法。
 */

export type SpellRank = '低阶' | '中阶' | '高阶' | '上阶';

export const SPELL_RANKS: SpellRank[] = ['低阶', '中阶', '高阶', '上阶'];

/** 各大阶对应的境界 */
export const RANK_REALMS: Record<SpellRank, string[]> = {
  低阶: ['炼气', '筑基'],
  中阶: ['金丹', '元婴'],
  高阶: ['化神', '炼虚'],
  上阶: ['合体', '渡劫'],
};

/** 每点原价法力换多少伤害：阶越高压得越狠 */
export const RANK_DAMAGE_FACTOR: Record<SpellRank, number> = {
  低阶: 6,
  中阶: 9,
  高阶: 13,
  上阶: 18,
};

/** 一大阶的耗法区间（点数），提示词按这个建议，别让上阶法术写成 30 点 */
export const RANK_COST_RANGE: Record<SpellRank, { min: number; max: number }> = {
  低阶: { min: 10, max: 30 },
  中阶: { min: 40, max: 90 },
  高阶: { min: 120, max: 250 },
  上阶: { min: 300, max: 600 },
};

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

export function isSpellRank(v: unknown): v is SpellRank {
  return SPELL_RANKS.includes(String(v ?? '').trim() as SpellRank);
}

/** 阶的序号：低阶 0、中阶 1、高阶 2、上阶 3 */
export function rankIndexOf(rank: unknown): number {
  const i = SPELL_RANKS.indexOf(String(rank ?? '').trim() as SpellRank);
  return i < 0 ? 0 : i;
}

/** 境界 → 该境界能学的法术阶；凡人算低阶 */
export function rankForRealm(realm: unknown): SpellRank {
  const r = String(realm ?? '').trim();
  if (r.includes('炼虚') || r.includes('化神')) return '高阶';
  if (r.includes('合体') || r.includes('渡劫')) return '上阶';
  if (r.includes('金丹') || r.includes('元婴')) return '中阶';
  return '低阶';
}

/** 越了品级上限的阶就压回来：具体上限见 techniqueSpellPolicy（品级定阶，不再按层） */
export function clampRank(rank: unknown, cap: SpellRank): SpellRank {
  const r = isSpellRank(rank) ? rank : '低阶';
  return rankIndexOf(r) > rankIndexOf(cap) ? cap : r;
}

/**
 * 读一条法术的阶。
 *
 * 明写在 `阶`（或 `法术阶`）上的为准；老存档没写就按熟练度要求推：
 *   0-30 低阶、31-60 中阶、61-85 高阶、再往上上阶。
 * 这条兜底只为了让旧档显示得出来，新生成的法术一律要明写。
 */
export function rankOf(spell: unknown): SpellRank {
  const s = (spell && typeof spell === 'object' ? spell : {}) as Record<string, any>;
  const box = s.效果 && typeof s.效果 === 'object' ? (s.效果 as Record<string, any>) : {};
  const raw = String(s.阶 ?? s.法术阶 ?? s.阶级 ?? box.阶 ?? '').trim();
  if (isSpellRank(raw)) return raw;
  const req = Math.max(0, Math.min(100, num(s.熟练度要求)));
  if (req <= 30) return '低阶';
  if (req <= 60) return '中阶';
  if (req <= 85) return '高阶';
  return '上阶';
}

/** 一行小字：阶 + 该阶对应的境界，用在法术详情里 */
export function rankHintOf(rank: SpellRank): string {
  return `${rank}（${RANK_REALMS[rank].join('、')}）`;
}
