/**
 * 境界与寿元。
 *
 * 阶梯（理论上限）：凡人 150，练气 200，筑基 300，金丹 500，元婴 900，
 * 化神 1700，炼虚 3300，合体 6500，渡劫 12900。
 * 相邻差值是突破时的增量：练气 +50，筑基 +100，金丹 +200，元婴 +400，
 * 化神 +800，炼虚 +1600，合体 +3200，渡劫 +6400。
 *
 * 增量加在本人身上，不是把上限换成一个统一数。凡人底子 102 的人进练气是 152，
 * 底子 150 的人才是 200。阶梯只对底子 150 成立，当硬顶用。
 *
 * 寿元只看大境界，气血不影响。显示取存档值与理论上限的较小者：
 * 存档值留着禁术折寿和丹药加出来的年头，理论上限挡住「随手写个五千年」。
 */
import { REALM_ORDER, normalizeRealmName, realmMetaOf } from '@/shared/constants/realmProgression';

export type RealmStageKey = '初期' | '中期' | '后期';

export interface RealmLifespan {
  初期: number;
  中期: number;
  后期: number;
}

/** 凡人理论上限。底子正好 150 的人就是这个数。 */
export const MORTAL_LIFESPAN = 150;

/**
 * 每个人的初始寿元在 80~150 之间随机一个，这个数叫「凡人基准」，
 * 确定后终身不变，之后每突破一境都在它上面加。
 * 同样走到金丹，底子 80 的是 430，底子 150 的是 500。
 */
export const MORTAL_LIFESPAN_MIN = 80;
export const MORTAL_LIFESPAN_MAX = 150;

/** 创角用，真随机 80~150 */
export function randomMortalLifespan(): number {
  const span = MORTAL_LIFESPAN_MAX - MORTAL_LIFESPAN_MIN + 1;
  return MORTAL_LIFESPAN_MIN + Math.floor(Math.random() * span);
}

/**
 * 旧档迁移用，同样落在 80~150，但由种子决定，同一个人永远得同一个数。
 * 种子里放姓名、出生日期这类不变的东西，不要用当前时间。
 */
export function stableMortalLifespan(seed: unknown): number {
  const text = String(seed ?? '');
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const span = MORTAL_LIFESPAN_MAX - MORTAL_LIFESPAN_MIN + 1;
  return MORTAL_LIFESPAN_MIN + (Math.abs(h) % span);
}

/** 九境的理论上限。三阶段同值，结构留着以便以后细分。 */
export const REALM_LIFESPAN: Record<string, RealmLifespan> = (() => {
  const out: Record<string, RealmLifespan> = {};
  for (const name of REALM_ORDER) {
    const value = realmMetaOf(name).寿命;
    out[name] = { 初期: value, 中期: value, 后期: value };
  }
  return out;
})();

/** 突破到该境时加多少年（凡人→练气 +50，练气→筑基 +100 …） */
export const REALM_LIFESPAN_GAIN: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  REALM_ORDER.forEach((name, i) => {
    if (i === 0) {
      out[name] = 0;
      return;
    }
    out[name] = realmMetaOf(name).寿命 - realmMetaOf(REALM_ORDER[i - 1]).寿命;
  });
  return out;
})();

/** 该境界相对凡人累计加了多少（练气 50、筑基 150 … 渡劫 12750） */
export function lifespanBonusOf(realm: unknown): number {
  return Math.max(0, lifespanOf(realm) - MORTAL_LIFESPAN);
}

/**
 * 该境界的理论上限，即底子 150 的人走到这里是多少。
 * 认不出的境界按凡人算，宁可低估，也别让 AI 写飞。
 */
export function lifespanOf(realm: unknown, stage?: unknown): number {
  return realmMetaOf(realm, stage).寿命;
}

/**
 * 突破时该加多少年。跨多境照算（凡人直接到筑基 = 150），掉境返回负数，
 * 要不要削由调用方决定。
 */
export function lifespanGainOf(fromRealm: unknown, toRealm: unknown): number {
  return lifespanOf(toRealm) - lifespanOf(fromRealm);
}

/**
 * 突破落地：旧上限 + 增量。「凡人活 102 岁，进练气变 152」就是这一行。
 */
export function lifespanAfterBreakthrough(
  currentCap: unknown,
  fromRealm: unknown,
  toRealm: unknown,
): number {
  const cap = Number(currentCap);
  const base = Number.isFinite(cap) && cap > 0 ? Math.round(cap) : lifespanOf(fromRealm);
  return Math.max(1, base + lifespanGainOf(fromRealm, toRealm));
}

/** 取本人的凡人基准，没有就按理论上限算 */
export function mortalBaseLifespanOf(source: unknown): number {
  const holder = (source ?? {}) as Record<string, any>;
  const life = holder.寿命 ?? holder.life ?? holder;
  const explicit = Number((life as any)?.凡人基准);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);
  return MORTAL_LIFESPAN;
}

/**
 * 角色当前的寿元上限 = min(理论上限, 存档上限)。
 *
 * 三个数要分开看：
 *   凡人基准（80~150，创角定死） 这个人本来能活多久
 *   自然上限 = 基准 + 累计加成    什么都不吃时活到这儿
 *   理论上限 = 150 + 累计加成     丹药宝物往上顶，最多顶到这儿
 * 存档里的 寿命.上限 记的是「自然上限 + 外物加成 - 折寿」，这里只封一次顶。
 */
export function lifespanCapOf(source: unknown): number {
  const holder = (source ?? {}) as Record<string, any>;
  const bonus = lifespanBonusOf(holder.境界);
  const ceiling = MORTAL_LIFESPAN + bonus;
  const natural = mortalBaseLifespanOf(holder) + bonus;
  const save = Number(holder.寿命?.上限);
  return Math.min(ceiling, Number.isFinite(save) && save > 0 ? Math.round(save) : natural);
}

/**
 * 存档上限与理论上限取小。
 *
 * 天花板挡两件事：AI 写个五千年、无限吃延寿丹。
 * 存档值保留两件事：禁术折寿、丹药宝物真实加出来的年份。
 *
 * @param saveCap 存档上限
 * @param realm   当前境界
 * @param stage   阶段，三档同值，参数留着备用
 */
export function effectiveLifespan(saveCap: unknown, realm: unknown, stage?: unknown): number {
  const ceiling = lifespanOf(realm, stage);
  const cap = Number(saveCap);
  if (!Number.isFinite(cap) || cap <= 0) return ceiling;
  return Math.min(ceiling, Math.round(cap));
}

export { normalizeRealmName };

/** NPC 底子的种子：姓名和出生日期都不变，所以每次读档都是同一个数 */
function npcSeedOf(npc: any): string {
  const name = npc?.本名 ?? npc?.名字 ?? npc?.姓名 ?? '';
  const birth = npc?.出生日期 ?? '';
  return `${name}|${typeof birth === 'string' ? birth : JSON.stringify(birth)}`;
}

/**
 * NPC 的凡人底子（80~150），与玩家同一套规则。
 * 玩家把底子存在 寿命.凡人基准，NPC 存在 属性.寿元基准，两个都认。
 * 都没有就按姓名与出生日期稳定摇一个，同一个人永远同一个数。
 */
export function npcMortalBaseOf(npc: any): number {
  const attrs = (npc?.属性 ?? {}) as Record<string, any>;
  const explicit = Number(attrs.寿元基准 ?? attrs.寿命?.凡人基准 ?? npc?.寿元基准);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);
  return stableMortalLifespan(npcSeedOf(npc));
}

/**
 * NPC 寿元上限 = min(理论上限, 存档上限 ?? 底子 + 加成)。
 * 与 lifespanCapOf 同一条算式，只是 NPC 的上限存在 属性.寿元上限 这个扁平字段。
 */
export function npcLifespanCapOf(npc: any): number {
  const attrs = (npc?.属性 ?? {}) as Record<string, any>;
  const bonus = lifespanBonusOf(npc?.境界);
  const ceiling = MORTAL_LIFESPAN + bonus;
  const natural = npcMortalBaseOf(npc) + bonus;
  const save = Number(attrs.寿元上限 ?? attrs.寿命?.上限);
  return Math.min(ceiling, Number.isFinite(save) && save > 0 ? Math.round(save) : natural);
}

/** 提示词用的整表：凡人150｜练气200｜…｜渡劫12900 */
export function lifespanTableText(): string {
  return REALM_ORDER.map((name) => `${name}${REALM_LIFESPAN[name].初期}`).join('｜');
}

/** 提示词用的增量表：练气+50｜筑基+100｜…｜渡劫+6400 */
export function lifespanGainText(): string {
  return REALM_ORDER.slice(1).map((name) => `${name}+${REALM_LIFESPAN_GAIN[name]}`).join('｜');
}

/**
 * 第 42 / 51 轮那张旧表，绝对赋值，只给迁移用。
 * 迁移时拿它和新算式求差，把禁术折寿的年头带过来，
 * 否则一换表所有人的折寿记录都会被抹平。
 */
export const LEGACY_REALM_LIFESPAN: Record<string, number> = {
  凡人: 80,
  练气: 96,
  筑基: 126,
  金丹: 180,
  元婴: 480,
  化神: 1000,
  炼虚: 2050,
  合体: 4200,
  渡劫: 6000,
};

/** 旧表里该境界的寿元，认不出按凡人 80 */
export function legacyLifespanOf(realm: unknown): number {
  const name = normalizeRealmName(String((realm as any)?.名称 ?? realm ?? '')) || '凡人';
  return LEGACY_REALM_LIFESPAN[name] ?? LEGACY_REALM_LIFESPAN.凡人;
}
