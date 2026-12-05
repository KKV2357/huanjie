/**
 * 境界进度（唯一来源）
 *
 * 存档里的「下一级所需」是 AI 可写字段：旧档带的是旧表值、AI 有时会写飞、
 * 权威表调整后也不会回写存档。各界面若各自读这个字段，就会出现
 * 「同一角色，右侧栏显示 89%、人物属性页显示 5%」这种自相矛盾（2026-12-05 实测）。
 *
 * 口径与 AIBidirectionalSystem / characterSheet 一致：**以 constants/cultivationRequirement
 * 的表值为准，只有表里认不出该境界（凡人、自定义境界）时才回落到存档值。**
 */

import { MORTAL_PROGRESS_COST, normalizeRealmKey, requiredProgressFor } from '@/shared/constants/cultivationRequirement';

export interface RealmProgress {
  /** 当前进度（修为点数） */
  cur: number;
  /** 该小阶段所需（表值优先，兜底存档值） */
  need: number;
  /** 0–100 的整数百分比 */
  percent: number;
  /** 需求值是否可用；false 时界面应显示「等待仙缘」而不是 0% */
  hasProgress: boolean;
  /** 派生标记：可突破 / 可冲刺 / 空 */
  flag: '' | '可突破' | '可冲刺';
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 计算某境界对象的进度。
 * @param realm 存档里的 `角色.属性.境界`（可为 null / 字符串 / 对象）
 */
export function realmProgressOf(realm: unknown): RealmProgress {
  const r = (realm && typeof realm === 'object' ? realm : {}) as Record<string, unknown>;

  // 注意：requiredProgressFor 对「认不出的境界」返回的是凡人引气门槛 100（不是 0），
  // 直接写 `requiredProgressFor(...) || 存档值` 会永远拿不到存档值，
  // 自定义/未知大境界的进度就会被固定按 100 点算（等于恒 100%）。先判是否认识。
  const known = normalizeRealmKey(r.名称);
  const need = known
    ? requiredProgressFor(r.名称, r.阶段)
    : toNumber(r.下一级所需) || MORTAL_PROGRESS_COST;
  const cur = toNumber(r.当前进度);
  const hasProgress = need > 0;
  const percent = hasProgress ? Math.max(0, Math.min(100, Math.round((cur / need) * 100))) : 0;

  return {
    cur,
    need,
    percent,
    hasProgress,
    flag: !hasProgress ? '' : percent >= 100 ? '可突破' : percent >= 90 ? '可冲刺' : '',
  };
}
