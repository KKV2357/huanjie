/**
 * 体征字段更名：`属性.气血 → 属性.血量`、`属性.灵气 → 属性.法力`。
 *
 * 为什么要更名：`先天八司` 里也有一个「气血」（代表先天肉身体质），
 * 和代表当前生命值的「气血」重名，玩家与模型都会混。现在：
 *   · 生命值 / 法力 = 血量 / 法力（`角色.属性`、`NPC.属性`）
 *   · 先天八司的「气血」保留原样（见 constants/fateAttributes）
 *
 * 这里是**读档统一入口**的兜底：老存档只有 气血/灵气，读进来时换名，
 * 并且只在新名缺失时才搬值，避免把已经写对的新字段覆盖掉。
 */

import { MORTAL_BASELINE, finalTierOf, spiritAgeBonusOf } from '@/shared/constants/realmProgression';
import { currentAgeOf } from '@/engine/rules/character/lifespanCalculator';

/** 归一/取整共用的年龄口径：调用方算好的优先，其次按生辰现算，最后才退回存档旧值 */
function resolveAge(
  owner: Record<string, any> | null | undefined,
  attributes: Record<string, any> | null | undefined,
  options?: { 年龄?: unknown; 时间?: unknown },
): number {
  const fromCaller = Number(options?.年龄);
  if (Number.isFinite(fromCaller) && fromCaller > 0) return fromCaller;
  const computed = currentAgeOf(owner, options?.时间);
  if (computed !== null) return computed;
  const stored = toNum(attributes?.寿命?.当前);
  return Number.isFinite(stored) ? stored : 0;
}

/** 把一对 `{当前,上限}` 换个键名（就地改，返回同一对象便于链式使用） */
export function normalizeVitalFields<T extends Record<string, any>>(attributes: T | null | undefined): T | null | undefined {
  if (!attributes || typeof attributes !== 'object') return attributes;

  const obj = attributes as Record<string, any>;
  if (obj.血量 === undefined && obj.气血 !== undefined) obj.血量 = obj.气血;
  if (obj.法力 === undefined && obj.灵气 !== undefined) obj.法力 = obj.灵气;
  if (obj.气血 !== undefined) delete obj.气血;
  if (obj.灵气 !== undefined) delete obj.灵气;
  return attributes;
}

/** 批量修 NPC：只动 `NPC.属性`，先天八司里的「气血」不碰 */
export function normalizeNpcVitalFields(
  relationships: Record<string, any> | null | undefined,
  now?: unknown,
): void {
  if (!relationships || typeof relationships !== 'object') return;
  for (const npc of Object.values(relationships)) {
    if (!npc || typeof npc !== 'object') continue;
    normalizeVitalFields((npc as any).属性);
    normalizeFateAndSpirit(npc as Record<string, any>, (npc as any).属性, { 时间: now });
  }
}

// ─── 第 41d 轮迁移：心性 → 精神，凡人神识不再是 0 ─────────────────

const EIGHT_SI_FIELDS = ['先天八司', '后天八司'] as const;

const toNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * 读档兜底（幂等）：
 * 1. 八司第 8 项由「心性」改名「精神」，旧对象里的键就地搬迁，保留旧值；
 * 2. 凡人也有神识了 —— 旧档里 `神识.上限` 为 0/缺失时按 精神 × 10 补齐
 *    （例：凡人 精神 10 → 神识 100）。已经是正数的一律不碰，
 *    否则会把「神识被打空、正在昏迷」的角色凭空补满。
 *
 * @param owner      挂 `先天八司 / 后天八司` 的对象（角色.身份 或 NPC 本体）
 * @param attributes 挂 `神识:{当前,上限}` 的对象（角色.属性 或 NPC.属性）
 * @param options.时间 游戏时间：传了就按「生辰 + 时间」现算年龄，不传才退回 `寿命.当前`
 */
export function normalizeFateAndSpirit(
  owner: Record<string, any> | null | undefined,
  attributes: Record<string, any> | null | undefined,
  options?: { 年龄?: unknown; 时间?: unknown },
): void {
  if (owner && typeof owner === 'object') {
    for (const field of EIGHT_SI_FIELDS) {
      const eightSi = owner[field];
      if (!eightSi || typeof eightSi !== 'object') continue;
      if (eightSi.精神 === undefined && eightSi.心性 !== undefined) eightSi.精神 = eightSi.心性;
      if (eightSi.心性 !== undefined) delete eightSi.心性;
    }
  }
  if (!attributes || typeof attributes !== 'object') return;

  const 精神 = toNum(owner?.['先天八司']?.精神);
  const cap = toNum(attributes.神识?.上限);
  if (!Number.isFinite(cap) || cap <= 0) {
    // 神识 = 最终精神刻度 × 10，最终刻度 = 天赋基数走完成长链 + 年龄线（只对修士）。
    // 不能只按「精神 × 10」补，否则渡劫修士会被补成凡人量级。
    const base = Number.isFinite(精神) ? 精神 : MORTAL_BASELINE;
    const tier = finalTierOf({ 精神: base }, attributes.境界);
    const age = resolveAge(owner, attributes, options);
    const 刻度 = tier.精神 + spiritAgeBonusOf(Number.isFinite(age) ? age : 0, attributes.境界);
    const next = Math.max(0, Math.round(刻度 * 10));
    attributes.神识 = { 当前: next, 上限: next };
    return;
  }
  // 旧档只写了上限、没写当前值
  if (!Number.isFinite(toNum(attributes.神识?.当前))) {
    attributes.神识.当前 = cap;
  }
}

/**
 * 读档兜底（幂等）：血 / 法 / 神识上限低于「五维刻度 × 10」时，按刻度修上去。
 *
 * 上限的唯一来源是五维刻度：气血 × 10 → 血量、灵性 × 10 → 法力（凡人 0）、
 * 精神 × 10 → 神识（精神的刻度还要加年龄线，只对修士）。
 * 功法、丹药、装备加的那些都在刻度**之上**，运行期的临时减益（丹田受损、重伤未愈）
 * 走状态效果，不该被这里抹掉 —— 所以只升不降，只在「低于公式」这种明显对不上的情况下动手。
 *
 * 要修的是三类旧数据：
 *   1. 旧版开局把 AI 随手写的数字直接当上限（五维 11×2+2 = 24，血却写着 220）；
 *   2. 更早的版本按凡人口径算过上限，角色进境之后没跟着涨；
 *   3. 精神的年龄线由「每满 10 年 +1」改成「每满 5 岁 +1」之后，存量神识上限还是旧口径。
 * 不修的话属性页会是「五维 24 / 血量 220」这种自相矛盾的两套数。
 */
export function raiseVitalCapsToTier(
  owner: Record<string, any> | null | undefined,
  attributes: Record<string, any> | null | undefined,
  options?: { 年龄?: unknown; 时间?: unknown },
): void {
  if (!attributes || typeof attributes !== 'object') return;
  const innate = owner?.['先天八司'];
  if (!innate || typeof innate !== 'object') return;

  const read = (key: string): number => {
    const n = toNum((innate as Record<string, unknown>)[key]);
    return Number.isFinite(n) ? n : 0;
  };
  const tier = finalTierOf(
    { 气血: read('气血'), 灵性: read('灵性'), 精神: read('精神') },
    attributes.境界,
  );
  const 修士 = tier.境界 !== '凡人';
  // 神识的刻度要含年龄线；年龄按生辰现算，`寿命.当前` 只在创角时写过一次
  const 精神刻度 = tier.精神 + spiritAgeBonusOf(resolveAge(owner, attributes, options), attributes.境界);

  const raise = (label: '血量' | '法力' | '神识', 刻度: number) => {
    if (!刻度) return;
    const 期望 = Math.round(刻度 * 10);
    const 存上限 = toNum(attributes[label]?.上限);
    // 已经不低于刻度：是功法/丹药加上去的，或者是 AI 给的高值，一律保留
    if (Number.isFinite(存上限) && 存上限 >= 期望) return;
    const 存当前 = toNum(attributes[label]?.当前);
    const 当前 = Number.isFinite(存当前) ? Math.min(Math.round(存当前), 期望) : 期望;
    attributes[label] = { 当前: Math.max(0, 当前), 上限: 期望 };
  };
  raise('血量', tier.气血);
  if (修士) raise('法力', tier.灵性);
  raise('神识', 精神刻度);
}
