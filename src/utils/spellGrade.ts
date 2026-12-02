/**
 * 法术掌握等级与耗法折扣。
 *
 * 四档：初识 → 掌握 → 精通 → 化境，进阶全看**施展次数**：
 *   · 初识：用满 30 次 → 掌握
 *   · 掌握：再用 100 次（累计 130）→ 精通
 *   · 精通：再用 500 次（累计 630）→ 化境
 * 只看次数不看熟练度，是因为「练没练过」比数值更直白：
 * 一门法术背得再熟，没真打出去过就是初识。
 *
 * 消耗随等级往下减：初识全额，每上一级 -10%（掌握九成、精通八成、化境七成）。
 * 持续消耗（「法力10点/秒」）按同一比例折，喷一次火省下的法力也一样。
 * 威力不看等级：练熟了只是更省法力，打出来的点数不变。
 *
 * 单独成文件是为了让法术显示层能只依赖这几十行，
 * 不必把整条功法解析链（层数、品阶、灵根）都拖进冒烟测试的单文件编译。
 */

/** 法术掌握等级：初识 → 掌握 → 精通 → 化境 */
export type SpellGrade = '初识' | '掌握' | '精通' | '化境';

export const SPELL_GRADES: SpellGrade[] = ['初识', '掌握', '精通', '化境'];

/** 各档的累计施展次数门槛：到 30 次入掌握，130 次入精通，630 次入化境 */
export const SPELL_GRADE_USES: Record<SpellGrade, number> = {
  初识: 0,
  掌握: 30,
  精通: 130,
  化境: 630,
};

/** 初识升到掌握要施展的次数 */
export const SPELL_GRADE_USE_GATE = SPELL_GRADE_USES.掌握;

/** 各等级的法力消耗系数：初识全额，每级 -10% */
export const GRADE_COST_FACTOR: Record<SpellGrade, number> = {
  初识: 1,
  掌握: 0.9,
  精通: 0.8,
  化境: 0.7,
};

/** 折扣的白话说明：界面上「初识扣全额法力」这类提示用 */
export const GRADE_COST_TEXT: Record<SpellGrade, string> = {
  初识: '全额',
  掌握: '九成',
  精通: '八成',
  化境: '七成',
};

/** 只需要读这两个字段（熟练度仍用于功法解锁，等级只看次数） */
export interface GradeSkillLike {
  熟练度?: number;
  使用次数?: number;
}

const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};

/** 施展过多少次：老存档没有这个字段时按 0 算 */
export function usesOf(skill: GradeSkillLike | null | undefined): number {
  return Math.max(0, Math.round(num((skill as any)?.使用次数, 0)));
}

/** 累计施展次数落在哪一档：630 化境、130 精通、30 掌握，其余初识 */
export function spellGradeOf(skill: GradeSkillLike | null | undefined): SpellGrade {
  if (!skill) return '初识';
  const used = usesOf(skill);
  if (used >= SPELL_GRADE_USES.化境) return '化境';
  if (used >= SPELL_GRADE_USES.精通) return '精通';
  if (used >= SPELL_GRADE_USES.掌握) return '掌握';
  return '初识';
}

/** 某等级的法力折扣：初识 1、掌握 0.9、精通 0.8、化境 0.7 */
export function gradeCostFactor(grade: SpellGrade): number {
  return GRADE_COST_FACTOR[grade] ?? 1;
}

/** 离下一档还差多少次：初识差 30、掌握差到 130、精通差到 630，化境没有下一步 */
export function nextGradeHint(skill: GradeSkillLike | null | undefined): string {
  const grade = spellGradeOf(skill);
  if (grade === '化境') return '';
  const used = usesOf(skill);
  if (grade === '初识') return `施展 ${used}/${SPELL_GRADE_USES.掌握} 次到「掌握」`;
  if (grade === '掌握') return `施展 ${used}/${SPELL_GRADE_USES.精通} 次到「精通」`;
  return `施展 ${used}/${SPELL_GRADE_USES.化境} 次到「化境」`;
}
