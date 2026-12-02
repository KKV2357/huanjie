/**
 * 境界成长公式，九项数值的唯一数据源。
 *
 * 大境界晋升是乘量（×C），小境界晋升是增量（+A / +B），天赋只决定起点。
 *   凡人 ×2 → 练气初 → +A → 中 → +B → 后 ×C → 筑基初 …
 *   甲气血 10：10 → 20 → 22 → 25 → 45；乙气血 8：8 → 16 → 18 → 21 → 37。
 *
 * 两条硬规则：
 *   1. 乘量逐境抬高，筑基后气血 1.78→2.10、精神 1.22→1.33；练气那一跳 ×2 另算；
 *   2. 全链 16 个增量，后一个必须比前一个大，同境内「中→后」也要大于「初→中」。
 *
 * 表按「天赋 10 到渡劫后期」反推，定稿后锁死：
 *   气血 10000｜体魄 1000（防御 2000，减伤 70.0%）｜灵性 10000｜精神 500（神识 5000）｜身法 1000
 *
 * 换算：
 *   血量 = 气血×10｜防御值 = 体魄×2｜法力 = 灵性×10｜神识 = 精神×10｜移速 = 身法×2
 *   减伤% = 100×7×体魄/(7×体魄+3000)｜实际速度 = 移速÷4（10 身法 = 5 m/s）
 *   这是持续奔跑与御空的速度，不是短跑爆发。三条恢复 = 上限×5%×恢复倍率。
 *   精神另有年龄线：修士每满 5 岁 +1，乘算做完之后才加（凡人不加）。
 *   寿命见 constants/lifespan。
 */

export type RealmStageName = '初期' | '中期' | '后期';

/** 九境顺序（索引即境界层级，凡人 = 0） */
export const REALM_ORDER = ['凡人', '练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '渡劫'] as const;
export type RealmName = (typeof REALM_ORDER)[number];

/** 小阶段顺序（凡人没有阶段，一律按这一行的唯一档处理） */
export const REALM_STAGE_ORDER: RealmStageName[] = ['初期', '中期', '后期'];

/** 凡人标准天赋（八项各 10）——表里的乘量增量给出来的终点就是以它为基准 */
export const MORTAL_BASELINE = 10;

/**
 * 三条恢复的基准：100% 恢复倍率 = 每天恢复「上限」的 5%。
 * 凡人 100 血 / 100% → 5 点/日，20 天回满；
 * 渡劫 100000 血 / 500% → 50000 点/日，2 天回满。
 */
export const RECOVERY_BASE_RATIO = 0.05;

/** 减伤公式的常数：减伤% = 100 × 7 × 体魄 ÷ (7 × 体魄 + 3000)，硬顶 90% */
export const DAMAGE_REDUCTION_K = 3000 / 7;

/**
 * 精神的年龄线：每满 **5 岁 +1**（在所有乘算之后加上，不参与倍率）。
 *
 * 这条线**只对修士**生效：凡人的精神天生固定，就是基准 10 点，长到八十岁也不涨。
 * 修士按实际年龄吃，不封顶 —— 40 岁的练气初期 = 10×2 + 40÷5 = 28 点，
 * 2000 岁的渡劫后期 = 500 + 400 = 900 点。见 spiritAgeBonusOf。
 */
export const SPIRIT_YEARS_PER_POINT = 5;

/**
 * 移速点 → 实际速度的换算：**4 移速点 = 1 m/s**。
 * 凡人 10 身法 = 20 移速点 = 5 m/s（全速奔跑，长跑级）；渡劫后期 1000 身法 = 2000 移速点 = 500 m/s（御空全速）。
 */
export const MOVE_POINT_PER_MPS = 4;

/** 移速点折成实际速度（m/s），保留一位小数；界面、提示词、判定都读这个 */
export function moveSpeedMpsOf(move: unknown): number {
  const v = Math.max(0, Number(move) || 0);
  return Math.round((v / MOVE_POINT_PER_MPS) * 10) / 10;
}

// ─── 魅力：大境界乘算（第 49 轮，用户口径）─────────────────────

/**
 * 魅力的凡俗尺度：**普通人（凡人）长相平均值 10 点，凡俗上限 20 点**。
 * 天赋基数照旧取先天八司的 1-20（10 = 大众脸正中间，20 = 顶格）。
 */
export const CHARM_BASE_AVERAGE = 10;
export const CHARM_MAX = 20;

/**
 * 修仙者每跨过**一次大境界**，魅力按这个比例乘一次（8% → 7% → … → 1%，逐境递减）：
 *   凡人 10 → 练气初期 10.8 → 筑基 11.556 → 金丹 12.24936 → 元婴 12.8618 →
 *   化神 13.3763 → 炼虚 13.7776 → 合体 14.0531 → 渡劫 14.1937
 * **小境界（初→中→后）不涨魅力**，只有「凡人→练气、练气→筑基 … 合体→渡劫」这八跳才乘。
 */
export const CHARM_REALM_GAINS = [0.08, 0.07, 0.06, 0.05, 0.04, 0.03, 0.02, 0.01] as const;

/** 已经跨过几次大境界（凡人 0 … 渡劫 8） */
export function charmRealmSteps(realm: unknown): number {
  const idx = realmIndexOf(realm);
  return Math.max(0, Math.min(CHARM_REALM_GAINS.length, idx));
}

/**
 * 天赋魅力走完大境界链之后的值（**保留小数，不取整**）。
 * 界面上按「截断取整」显示（fateDisplayInt），内部留着小数继续往后乘。
 *
 * **不封顶**：`CHARM_MAX = 20` 是「凡人长相的上限」，不是修士的上限 ——
 * 跟气血同理（凡人 10 点，渡劫 10000 点）。天赋 20 的人到渡劫是
 * 20 × 1.4194 ≈ 28.39，越过 20 是对的（倾国倾城 → 天人之姿）。
 */
export function charmAtRealm(base: unknown, realm: unknown): number {
  const start = Math.max(0, Number(base) || 0);
  if (!start) return 0;
  const steps = charmRealmSteps(realm);
  let v = start;
  for (let i = 0; i < steps; i += 1) v *= 1 + CHARM_REALM_GAINS[i];
  return v;
}

/** 走到某境界时魅力的累计倍率（凡人 1、练气 1.08、筑基 1.1556 …），提示词用 */
export function charmMultiplierOf(realm: unknown): number {
  const steps = charmRealmSteps(realm);
  let m = 1;
  for (let i = 0; i < steps; i += 1) m *= 1 + CHARM_REALM_GAINS[i];
  return m;
}

/**
 * 魅力逐境轨迹（天赋 10），提示词里直接引用的一行：
 * `凡人10→练气10.8→筑基11.556→…→渡劫14.194`
 * 保留三位小数只为看得清递推，实际展示一律截断取整。
 */
export function charmProgressionText(): string {
  const parts = ['凡人10'];
  let v = CHARM_BASE_AVERAGE;
  for (let i = 0; i < CHARM_REALM_GAINS.length; i += 1) {
    v *= 1 + CHARM_REALM_GAINS[i];
    parts.push(`${REALM_ORDER[i + 1]}${Math.round(v * 1000) / 1000}`);
  }
  return parts.join('→');
}

/** 八司五项的名字（顺序固定，表与提示词都按这个顺序写） */
export const TIER_KEYS = ['气血', '体魄', '灵性', '精神', '身法'] as const;
export type TierKey = (typeof TIER_KEYS)[number];

type Keys = Record<TierKey, number>;

/** 一个境界的完整成长参数 */
export interface RealmStep {
  境界: RealmName;
  /** 从上一境后期跨进来时乘多少（凡人→练气 = 2，五维一致） */
  乘量: Keys;
  /** 本境 初期 → 中期 的增量 */
  初至中: Keys;
  /** 本境 中期 → 后期 的增量 */
  中至后: Keys;
  /** 本境寿元上限（三阶段同值） */
  寿命: number;
  /** 本境恢复倍率（100 = 常规 = 上限的 5%/日） */
  恢复: number;
}

/**
 * 成长表（定稿，天赋 10 的人走完整条链落在 10000 / 1000 / 1000 / 10000 / 500）。
 * 乘量逐境抬高（气血 1.78 → 2.10、体魄/身法 1.28 → 1.51、精神 1.22 → 1.33），
 * 增量也逐级抬高（气血 2,3 → 5,6 → 11,13 → … → 702,810），两条都体现「境界越高涨得越快」。
 *
 * 【寿命这一列怎么来的（第 57 轮重定：阶梯 + 增量双读法）】
 *   玩家给的阶梯是**「理论上限」**，且每一跳的增量都在翻倍：
 *     凡人 150 ─(+50)→ 练气 200 ─(+100)→ 筑基 300 ─(+200)→ 金丹 500 ─(+400)→ 元婴 900
 *        ─(+800)→ 化神 1700 ─(+1600)→ 炼虚 3300 ─(+3200)→ 合体 6500 ─(+6400)→ 渡劫 12900
 *   关键在**读法**：这 +50 / +100 / … 是加在「**这个人自己的凡人寿元**」上的，
 *   不是把人替换成一个统一数字。所以凡人实际活 102 岁的人，进了练气就是 102+50=152，
 *   而不是 200（见 constants/lifespan.ts 的 lifespanGainOf / lifespanAfterBreakthrough）。
 *   表里这一列因此只对「理论上限的人（凡人 150）」成立，它是**天花板**，不是赋值。
 *
 *   另一条：这版阶梯比第 51 轮宽松得多，原先「寿元是被修炼时间倒逼出来的」那条推导
 *   已经不必再当约束（天灵根门槛到渡劫要 3965 年，合体 6500 给得下）。
 *   真正的门槛现在落在**低天赋的人**身上：现代人（0.46/日）到渡劫要 15500 年，
 *   连渡劫 12900 都摸不到 —— 这才是这一版要表达的东西。
 */
const REALM_STEPS: RealmStep[] = [
  {
    境界: '练气',
    乘量: { 气血: 2, 体魄: 2, 身法: 2, 灵性: 2, 精神: 2 },
    初至中: { 气血: 2, 体魄: 2, 身法: 4, 灵性: 2, 精神: 2 },
    中至后: { 气血: 3, 体魄: 3, 身法: 5, 灵性: 3, 精神: 3 },
    寿命: 200,
    恢复: 150,
  },
  {
    境界: '筑基',
    乘量: { 气血: 1.78, 体魄: 1.28, 身法: 1.28, 灵性: 1.78, 精神: 1.22 },
    初至中: { 气血: 5, 体魄: 4, 身法: 6, 灵性: 5, 精神: 4 },
    中至后: { 气血: 6, 体魄: 5, 身法: 7, 灵性: 6, 精神: 5 },
    寿命: 300,
    恢复: 200,
  },
  {
    境界: '金丹',
    乘量: { 气血: 1.84, 体魄: 1.32, 身法: 1.32, 灵性: 1.84, 精神: 1.24 },
    初至中: { 气血: 11, 体魄: 6, 身法: 8, 灵性: 11, 精神: 6 },
    中至后: { 气血: 13, 体魄: 7, 身法: 9, 灵性: 13, 精神: 7 },
    寿命: 500,
    恢复: 250,
  },
  {
    境界: '元婴',
    乘量: { 气血: 1.89, 体魄: 1.36, 身法: 1.36, 灵性: 1.89, 精神: 1.25 },
    初至中: { 气血: 25, 体魄: 9, 身法: 11, 灵性: 25, 精神: 8 },
    中至后: { 气血: 29, 体魄: 10, 身法: 13, 灵性: 29, 精神: 9 },
    寿命: 900,
    恢复: 300,
  },
  {
    境界: '化神',
    乘量: { 气血: 1.94, 体魄: 1.40, 身法: 1.40, 灵性: 1.94, 精神: 1.27 },
    初至中: { 气血: 57, 体魄: 15, 身法: 15, 灵性: 57, 精神: 10 },
    中至后: { 气血: 66, 体魄: 17, 身法: 17, 灵性: 66, 精神: 11 },
    寿命: 1700,
    恢复: 350,
  },
  {
    境界: '炼虚',
    乘量: { 气血: 1.99, 体魄: 1.44, 身法: 1.44, 灵性: 1.99, 精神: 1.29 },
    初至中: { 气血: 131, 体魄: 25, 身法: 21, 灵性: 131, 精神: 14 },
    中至后: { 气血: 151, 体魄: 29, 身法: 24, 灵性: 151, 精神: 16 },
    寿命: 3300,
    恢复: 400,
  },
  {
    境界: '合体',
    乘量: { 气血: 2.04, 体魄: 1.47, 身法: 1.47, 灵性: 2.04, 精神: 1.31 },
    初至中: { 气血: 304, 体魄: 42, 身法: 29, 灵性: 304, 精神: 21 },
    中至后: { 气血: 350, 体魄: 48, 身法: 33, 灵性: 350, 精神: 24 },
    寿命: 6500,
    恢复: 450,
  },
  {
    境界: '渡劫',
    乘量: { 气血: 2.10, 体魄: 1.51, 身法: 1.51, 灵性: 2.10, 精神: 1.33 },
    初至中: { 气血: 702, 体魄: 69, 身法: 41, 灵性: 702, 精神: 31 },
    中至后: { 气血: 810, 体魄: 81, 身法: 48, 灵性: 810, 精神: 37 },
    寿命: 12900,
    恢复: 500,
  },
];

/** 一组最终刻度（走完整条成长链之后的绝对值） */
export interface RealmTier extends Keys {
  境界: string;
  阶段: RealmStageName;
  /** 该境界的寿元上限 */
  寿命: number;
  /** 恢复倍率，100 = 常规 */
  恢复: number;
}

/** 「炼气」是常见写法，统一映射到局内的「练气」 */
const REALM_ALIAS: Record<string, string> = {
  炼气: '练气',
  练气期: '练气',
  炼气期: '练气',
  筑基期: '筑基',
  金丹期: '金丹',
  元婴期: '元婴',
  化神期: '化神',
  炼虚期: '炼虚',
  合体期: '合体',
  渡劫期: '渡劫',
  凡尘: '凡人',
  世俗: '凡人',
  平民: '凡人',
  未入道: '凡人',
  凡人境: '凡人',
};

/** 阶段归一：圆满 / 极境 沿用后期 */
export function normalizeStage(stage: unknown): RealmStageName {
  const s = String(stage ?? '').trim();
  if (s.includes('圆满') || s.includes('极境')) return '后期';
  if (s.includes('中')) return '中期';
  if (s.includes('后')) return '后期';
  return '初期';
}

/** 从任意「境界」入参里取境界名（支持对象 / 字符串） */
export function realmNameOf(realm: unknown): string {
  if (realm === null || realm === undefined) return '';
  if (typeof realm === 'string') return realm.trim();
  if (typeof realm === 'object') {
    const obj = realm as Record<string, any>;
    return String(obj.名称 ?? obj.境界?.名称 ?? '').trim();
  }
  return '';
}

/** 阶段也可能藏在境界对象里 */
export function realmStageOf(realm: unknown, stage?: unknown): unknown {
  if (stage !== undefined && stage !== null && stage !== '') return stage;
  if (realm && typeof realm === 'object') return (realm as Record<string, any>).阶段;
  return '';
}

/** 把各种写法收敛到 REALM_ORDER 里的名字；认不出返回空串 */
export function normalizeRealmName(name: string): string {
  const raw = String(name || '').replace(/[·・\s]/g, '');
  if (!raw) return '';
  if (REALM_ALIAS[raw]) return REALM_ALIAS[raw];
  for (const key of REALM_ORDER) {
    if (raw === key) return key;
  }
  // 「练气中期」这类连写：取前缀里能认出的境界
  for (const key of REALM_ORDER) {
    if (raw.startsWith(key)) return key;
  }
  for (const [from, to] of Object.entries(REALM_ALIAS)) {
    if (raw.startsWith(from)) return to;
  }
  return '';
}

/** 境界层级（凡人 0 … 渡劫 8）；认不出的按凡人 */
function realmIndexOf(realm: unknown): number {
  const name = normalizeRealmName(realmNameOf(realm));
  const idx = REALM_ORDER.indexOf(name as RealmName);
  return idx < 0 ? 0 : idx;
}

/**
 * 是否已引气入体（境界高于凡人）。
 * 「只有修士才吃」的规则统一问这一句：精神的年龄线、法力槽、神识外放。
 */
export function isCultivatorRealm(realm: unknown): boolean {
  return realmIndexOf(realm) > 0;
}

/** 认不出的境界一律按凡人，宁可低估也不要让 AI 随手写个「五千年」 */
const MORTAL_META = { 境界: '凡人', 阶段: '初期' as RealmStageName, 寿命: 150, 恢复: 100 };

/** 取某个境界的寿元与恢复倍率（不需要天赋） */
export function realmMetaOf(realm: unknown, stage?: unknown) {
  const idx = realmIndexOf(realm);
  if (idx === 0) return { ...MORTAL_META, 阶段: normalizeStage(realmStageOf(realm, stage)) };
  const step = REALM_STEPS[idx - 1];
  return {
    境界: step.境界 as string,
    阶段: normalizeStage(realmStageOf(realm, stage)),
    寿命: step.寿命,
    恢复: step.恢复,
  };
}

/** 该境界的寿元上限 */
export function tierLifespanOf(realm: unknown, stage?: unknown): number {
  return realmMetaOf(realm, stage).寿命;
}

/** 该境界的恢复倍率（100 = 常规） */
export function tierRecoveryOf(realm: unknown, stage?: unknown): number {
  return realmMetaOf(realm, stage).恢复;
}

/** 取某个境界的成长参数（乘量与两个增量）；凡人返回 null */
export function realmStepOf(realm: unknown): RealmStep | null {
  const idx = realmIndexOf(realm);
  return idx === 0 ? null : REALM_STEPS[idx - 1];
}

/**
 * 从天赋起点一路走到目标境界 / 阶段，得到最终刻度。
 *
 * 走法：每跨一境先乘量，再按需要加本境的增量（只加到你所在的那个小阶段为止）。
 * 天赋缺失 / 为 0 就按 0 走（「没填」就是没有，需要兜底的调用方自己传 MORTAL_BASELINE）。
 */
export function finalTierOf(
  base: Partial<Record<TierKey, unknown>> | null | undefined,
  realm: unknown,
  stage?: unknown,
): RealmTier {
  const meta = realmMetaOf(realm, stage);
  const out: RealmTier = {
    境界: meta.境界,
    阶段: meta.阶段,
    寿命: meta.寿命,
    恢复: meta.恢复,
    气血: 0, 体魄: 0, 身法: 0, 灵性: 0, 精神: 0,
  };
  for (const key of TIER_KEYS) {
    const raw = Math.round(Number((base || {})[key]) || 0);
    out[key] = Math.max(0, Number.isFinite(raw) ? raw : 0);
  }

  const target = realmIndexOf(realm);
  if (target === 0) return out;

  const stageRank = REALM_STAGE_ORDER.indexOf(meta.阶段);
  for (let i = 0; i < target; i += 1) {
    const step = REALM_STEPS[i];
    for (const key of TIER_KEYS) {
      out[key] = Math.max(0, Math.round(out[key] * step.乘量[key]));
    }
    const last = i === target - 1;
    // 进入本境「初期」后，只有落在中/后期才加第一个增量
    if (!last || stageRank >= 1) {
      for (const key of TIER_KEYS) out[key] += step.初至中[key];
    }
    if (!last || stageRank >= 2) {
      for (const key of TIER_KEYS) out[key] += step.中至后[key];
    }
  }
  return out;
}

/**
 * 体魄 → 减伤百分比。
 * 100 × 7B ÷ (7B + 3000)：体魄 10 → 2.28%，体魄 1000 → 70.0%，渐近 100%，硬顶 90%。
 */
export function damageReductionOf(体魄: number): number {
  const b = Math.max(0, Number(体魄) || 0);
  if (b <= 0) return 0;
  const raw = (100 * 7 * b) / (7 * b + DAMAGE_REDUCTION_K * 7);
  return Math.min(90, Math.round(raw * 10) / 10);
}

/** 精神的年龄增量：每满 5 岁 +1（全部乘算之后才加，不封顶） */
export function spiritAgeBonus(age: unknown): number {
  const years = Math.max(0, Math.floor(Number(age) || 0));
  return Math.floor(years / SPIRIT_YEARS_PER_POINT);
}

/**
 * 精神的年龄线，按境界判一次：**只有修士才涨，凡人恒不加**。
 *
 * 凡人精神天生固定 = 基准 10 点（无论 6 岁还是 80 岁）；引气入体之后，
 * 年龄才成为精神的一条来源：40 岁练气初期 10×2 + 40÷5 = 28。
 * 用的始终是**实际年龄**，不是「修炼了多少年」—— 6 岁入道和 20 岁入道，
 * 到 40 岁时都是 +8。
 */
export function spiritAgeBonusOf(age: unknown, realm: unknown): number {
  return realmIndexOf(realm) > 0 ? spiritAgeBonus(age) : 0;
}

/** 天赋 10 的「标准刻度」在某境界的值，供提示词与对照用 */
export function standardTierOf(realm: unknown, stage?: unknown): RealmTier {
  return finalTierOf(
    { 气血: MORTAL_BASELINE, 体魄: MORTAL_BASELINE, 身法: MORTAL_BASELINE, 灵性: MORTAL_BASELINE, 精神: MORTAL_BASELINE },
    realm,
    stage,
  );
}

/**
 * 供提示词直接引用的整表：
 * 每境一行写「进境乘量 / 本境两个增量 / 天赋 10 的标准轨迹 / 寿命 / 恢复」。
 */
export function progressionTableText(): string {
  const lines: string[] = ['凡人:起点=天赋本身｜寿命150(理论上限)｜恢复100%'];
  const cur: Keys = { 气血: 10, 体魄: 10, 身法: 10, 灵性: 10, 精神: 10 };
  for (const step of REALM_STEPS) {
    for (const key of TIER_KEYS) {
      const at初 = Math.round(cur[key] * step.乘量[key]);
      const at中 = at初 + step.初至中[key];
      const at后 = at中 + step.中至后[key];
      cur[key] = at后;
      if (key === '气血') {
        lines.push(
          `${step.境界}:进境×${step.乘量[key]}｜初→中+${step.初至中[key]} 中→后+${step.中至后[key]}` +
          `｜气血轨迹 ${at初}→${at中}→${at后}｜理论寿元${step.寿命}(底子+累计，不是赋值)｜恢复${step.恢复}%`,
        );
      }
    }
  }
  const top = REALM_STEPS[REALM_STEPS.length - 1];
  lines.push(
    `其余四维乘量:体魄×${REALM_STEPS.map(s => s.乘量.体魄).join('/')}` +
    `;精神×${REALM_STEPS.map(s => s.乘量.精神).join('/')}` +
    `;身法×${REALM_STEPS.map(s => s.乘量.身法).join('/')}` +
    `(灵性与气血同)`,
  );
  lines.push(
    `天赋10到${top.境界}后期:气血${cur.气血} 体魄${cur.体魄} 身法${cur.身法} 灵性${cur.灵性} 精神${cur.精神}` +
    ` → 血${cur.气血 * 10} 防御${cur.体魄 * 2}(减伤${damageReductionOf(cur.体魄)}%)` +
    ` 移速${cur.身法 * 2}(${moveSpeedMpsOf(cur.身法 * 2)}m/s)` +
    ` 法力${cur.灵性 * 10} 神识${cur.精神 * 10}`,
  );
  lines.push(
    `魅力(不走上表):只在大境界跃升时按下表比例乘算,小境界不涨(凡俗上限20只管凡人,修士可越过)` +
    `｜凡人→练气×1.08 练气→筑基×1.07 筑基→金丹×1.06 金丹→元婴×1.05` +
    ` 元婴→化神×1.04 化神→炼虚×1.03 炼虚→合体×1.02 合体→渡劫×1.01` +
    `｜天赋10轨迹 ${charmProgressionText()}`,
  );
  return lines.join('\n');
}
