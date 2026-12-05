/**
 * 角色九项数据（玩家与 NPC 共用一套口径）
 *
 *   血量 · 法力 · 神识 · 寿命 · 防御（值 + 百分比减伤）· 移速
 *   · 血量恢复 · 法力恢复 · 神识恢复
 *
 * 推导链：天赋基数（先天八司）走境界成长链（小境界 +增量 · 大境界 ×乘量）+ 额外加成
 *        → deriveFate（fateDerived）；寿命由同一张境界表的寿命列给。
 */
import { normalizeFateAttributes, type FateAttribute } from '@/shared/constants/fateAttributes';
import { MORTAL_BASELINE } from '@/shared/constants/realmProgression';
import { deriveFate, isCultivator, type DeriveOptions } from '@/engine/rules/character/fateDerived';
import { effectiveLifespan, lifespanOf, npcLifespanCapOf } from '@/shared/constants/lifespan';
import { equipmentAggregate, equipmentCapBonuses, equipmentFateBonuses } from '@/shared/constants/equipmentSlots';

export interface CharacterStats {
  血量: number;
  法力: number;
  神识: number;
  寿命: number;
  /** 防御值（体魄 × 2） */
  防御: number;
  /** 百分比减伤（0-90） */
  减伤: number;
  /** 移速点（身法 × 2） */
  移速: number;
  /** 实际速度（m/s），移速 ÷ 4 */
  实际速度: number;
  /** 点/日 */
  血量恢复: number;
  /** 点/日 */
  法力恢复: number;
  /** 点/日 */
  神识恢复: number;
  /** 境界恢复倍率，100 = 常规 */
  恢复倍率: number;
}

/** 界面展示顺序（固定，玩家与 NPC 一致） */
export const CHARACTER_STAT_ORDER = [
  '血量', '法力', '神识', '寿命', '防御', '移速', '血量恢复', '法力恢复', '神识恢复',
] as const;

export type CharacterStatKey = (typeof CHARACTER_STAT_ORDER)[number];

export interface BuildStatsInput {
  /** 天赋基数（先天八司，凡人常见 6/10/12）。不传时把 fate 当基数 */
  基础?: Partial<Record<FateAttribute, number>> | null;
  /** 额外加成（后天八司 + 装备/天赋/功法），直接加在最终刻度上，不参与倍率 */
  fate?: Partial<Record<FateAttribute, number>> | null;
  /** 年龄：精神的年龄线按 floor(年龄 ÷ 5) 加（只对修士） */
  年龄?: number;
  /** 角色实际上限；缺省时按「成长链算出的刻度 × 系数」推算 */
  上限?: { 血量?: number; 法力?: number; 神识?: number; 寿命?: number };
  /** 境界（对象或名字），用来定乘量增量、寿命与恢复倍率 */
  realm?: unknown;
  /** 阶段（境界对象里没带时单独传） */
  stage?: string;
  /** 装备直接给的防御值（装备增幅.防御值 的合计，不进体魄也不动减伤） */
  装备防御?: number;
}

const int = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

/** 把八司 + 上限 + 境界组装成九项数据 */
export function buildCharacterStats(input: BuildStatsInput): CharacterStats {
  const 已入道 = isCultivator(input.realm);
  const options: DeriveOptions = {
    已入道,
    境界: input.realm,
    阶段: input.stage,
    基础: input.基础,
    年龄: input.年龄,
    上限: {
      血量: int(input.上限?.血量) || undefined,
      法力: int(input.上限?.法力) || undefined,
      神识: int(input.上限?.神识) || undefined,
    },
  };
  const d = deriveFate(input.fate, options);

  return {
    血量: d.血量,
    法力: d.法力,
    神识: d.神识,
    寿命: input.上限?.寿命 !== undefined && input.上限?.寿命 !== null
      ? effectiveLifespan(input.上限.寿命, input.realm, input.stage)
      : lifespanOf(input.realm, input.stage),
    防御: Math.max(0, d.防御值 + int(input.装备防御)),
    减伤: d.防御,
    移速: d.移速,
    实际速度: d.实际速度,
    血量恢复: d.血量恢复,
    法力恢复: d.法力恢复,
    神识恢复: d.神识恢复,
    恢复倍率: d.恢复倍率,
  };
}

/** 每一项的中文单位/后缀，界面与提示词共用 */
export function statUnitOf(key: CharacterStatKey | string): string {
  if (key === '寿命') return '岁';
  if (key === '血量恢复' || key === '法力恢复' || key === '神识恢复') return '/日';
  return '';
}

/** 取 NPC 存档对象上的九项数据（NPC 的八司挂在自身，属性在其 属性 字段） */
export function npcStatsOf(
  npc: Record<string, any> | null | undefined,
  options: { 年龄?: unknown } = {},
): CharacterStats {
  const n = npc || {};
  const innate = normalizeFateAttributes(n.先天八司, 0);
  const acquired = normalizeFateAttributes(n.后天八司, 0);

  // 身上穿的装备也吃后天八司（气血/体魄/灵性…）。
  // 玩家侧走 calculateFinalAttributes → equipmentFateBonuses，NPC 这边以前只并了防御值，
  // 于是给 NPC 穿一件 +气血 的甲，血量一点没变 —— 看起来就像装备系统没生效。
  const equipFate = equipmentFateBonuses(n.装备, n.背包) as Record<string, number>;
  const acquiredWithEquip = { ...(acquired as Record<string, number>) };
  let hasEquipFate = false;
  for (const [key, value] of Object.entries(equipFate)) {
    if (!Number(value)) continue;
    acquiredWithEquip[key] = (Number(acquiredWithEquip[key]) || 0) + Number(value);
    hasEquipFate = true;
  }

  // 八司整个缺失（老档 / AI 没写）时按凡人标准 10 兜底，否则会算出 0 血 0 神识
  const anyValue = Object.values(innate).some((v) => Number(v) > 0);
  const base = anyValue ? innate : normalizeFateAttributes(null, MORTAL_BASELINE);

  const a = (n.属性 || {}) as Record<string, any>;
  // 与玩家同一套：上限 = 凡人底子（80~150）+ 境界累计加成，封顶该境理论值。
  // 缺字段时按姓名与出生日期稳定摇一个底子，不再退回「该境理论值」。
  const 寿元上限 = npcLifespanCapOf(n);
  // 年龄优先取存档字段，没有就用调用方按「出生日期 + 游戏时间」推出来的实岁 ——
  // 精神的年龄线（修士每满 5 岁 +1）要它，缺了会把修士算成刚出生的量级。
  const 年龄 = n.年龄 ?? n.已知年龄 ?? options.年龄;

  // 装备给的上限：①增幅里明写的 血量/法力/神识上限 ②气血/灵性/精神 抬起来的那部分。
  // 存档里那份上限是模型写的定值，不跟着涨就等于「穿了 +气血 的甲，血量一点没变」。
  const equipCaps = equipmentCapBonuses(n.装备, n.背包);
  let fateDelta = { 血量: 0, 法力: 0, 神识: 0 };
  if (hasEquipFate) {
    const bare = buildCharacterStats({
      基础: base, fate: anyValue ? acquired : null, 年龄: Number(年龄) || undefined,
      上限: { 寿命: 寿元上限 }, realm: n.境界,
    });
    const full = buildCharacterStats({
      基础: base, fate: acquiredWithEquip as typeof acquired, 年龄: Number(年龄) || undefined,
      上限: { 寿命: 寿元上限 }, realm: n.境界,
    });
    fateDelta = {
      血量: full.血量 - bare.血量,
      法力: full.法力 - bare.法力,
      神识: full.神识 - bare.神识,
    };
  }
  /** 存档里写了上限就以它为底，再把装备那部分加上；没写就交回推导链 */
  const capWithEquip = (stored: unknown, direct: number, delta: number): number | undefined => {
    const value = Number(stored);
    if (!Number.isFinite(value) || value <= 0) return undefined;
    return Math.max(1, Math.round(value + direct + delta));
  };

  return buildCharacterStats({
    基础: base,
    fate: anyValue || hasEquipFate ? (acquiredWithEquip as typeof acquired) : null,
    年龄: Number(年龄) || undefined,
    上限: {
      血量: capWithEquip(a.血量?.上限 ?? a.气血?.上限, equipCaps.血量上限, fateDelta.血量),
      法力: capWithEquip(a.法力?.上限 ?? a.灵气?.上限, equipCaps.法力上限, fateDelta.法力),
      // 神识：旧档凡人写成 0/0 时不要用它，交给刻度推（精神 × 10）
      神识: Number(a.神识?.上限) > 0
        ? capWithEquip(a.神识?.上限, equipCaps.神识上限, fateDelta.神识)
        : undefined,
      寿命: 寿元上限,
    },
    realm: n.境界,
    装备防御: equipmentAggregate(n.装备, n.背包).防御值,
  });
}
