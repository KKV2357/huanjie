/**
 * @fileoverview NPC「玩家已知度」显示工具
 *
 * AI 在档案里写 本名 / 姓名已公开 / 已知称呼 / 已知身份 / 已知年龄，
 * 界面上只展示玩家已经探明的那部分，其余一律「未知」。
 * 老存档没有这些字段时保持原来的显示方式，不会突然全变「未知」。
 */
import type { NpcProfile } from '@/schema/game';
import { isUnknownRoot } from '@/shared/constants/spiritRootCollapse';

export const UNKNOWN = '未知';

type AnyNpc = Partial<NpcProfile> & Record<string, any>;

const text = (v: unknown): string => {
  const s = String(v ?? '').trim();
  if (!s || s === 'null' || s === 'undefined' || s === '未知') return '';
  return s;
};

/** 是否已经知道这个人的姓名 */
export function isNameRevealed(npc: AnyNpc | null | undefined): boolean {
  return npc?.姓名已公开 === true;
}

/** 是否启用了「认知渐进」（老存档没有这些字段时走宽松显示） */
export function hasCognition(npc: AnyNpc | null | undefined): boolean {
  if (!npc) return false;
  return (
    npc.姓名已公开 === true ||
    npc.姓名已公开 === false ||
    !!text(npc.本名) ||
    !!text(npc.已知称呼) ||
    !!text(npc.已知身份)
  );
}

/** 名录/详情里显示的姓名：未公开 → 「未知」 */
export function npcDisplayName(npc: AnyNpc | null | undefined, fallback = ''): string {
  if (!npc) return UNKNOWN;
  if (npc.姓名已公开 === false) return UNKNOWN;
  if (npc.姓名已公开 === true) return text(npc.本名) || text(npc.名字) || text(fallback) || UNKNOWN;
  return text(npc.名字) || text(fallback) || UNKNOWN;
}

/** 头像占位的首字：未知时用问号 */
export function npcInitial(npc: AnyNpc | null | undefined, fallback = ''): string {
  const name = npcDisplayName(npc, fallback);
  return name === UNKNOWN ? '？' : name.charAt(0);
}

/** 玩家对他的指代（门外的老人 / 女学生），用于「未知」姓名下方的小字 */
export function npcKnownLabel(npc: AnyNpc | null | undefined): string {
  if (!npc) return '';
  return text(npc.已知称呼) || text(npc.已知身份);
}

/** 逐级丰富的身份认知 */
export function npcKnownIdentity(npc: AnyNpc | null | undefined): string {
  if (!npc) return '';
  return text(npc.已知身份) || text(npc.已知称呼);
}

/** 年龄：只显示玩家已经知道的那个数字 */
export function npcAgeText(
  npc: AnyNpc | null | undefined,
  computedAge?: number | null,
): string {
  const known = Number(npc?.已知年龄);
  if (Number.isFinite(known) && known > 0) return `${Math.round(known)} 岁`;
  // 姓名都没探明的陌生人，年龄自然也不知道
  if (npc?.姓名已公开 === false) return UNKNOWN;
  if (!computedAge || computedAge <= 0) return UNKNOWN;
  return `${Math.round(computedAge)} 岁`;
}

/** 通用兜底：空值一律「未知」 */
export function knownOr(v: unknown, fallback = UNKNOWN): string {
  return text(v) || fallback;
}

/**
 * 灵根是否还没探明。
 *
 * 用户定的规则：未明确的 NPC 灵根一律显示「未知」，这是**混沌态**，不是「无灵根」——
 * 「不知道」和「确认没有」是两件事。只有玩家在对话里明确说出（没灵根的凡人 / 某属性某档），
 * 才由 constants/spiritRootCollapse 坍缩成具体点数。
 *
 * 判「已探明」的口径：有任一五行点数 > 0，或写了具体名称/评级。
 * 老存档里被 dataValidation 补成「五行杂灵根」的会显示正常灵根——
 * 那是历史数据的既定结论，不再回退成未知。
 */
export function isSpiritRootUnknown(npc: AnyNpc | null | undefined): boolean {
  return isUnknownRoot(npc?.灵根);
}
