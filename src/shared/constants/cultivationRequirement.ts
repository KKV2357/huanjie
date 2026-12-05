/**
 * 修为需求表，每一小步要攒多少修为。
 *
 * 按「理论最快的活人」反推：悟性 20、单灵根 100、最好功法 +20%、灵气 30、每日 6 时辰，
 * 即 1.0 × 2.0 × 1.9 × 1.2 = 4.56 修为/日。他的实际耗时是：
 *   练气 初→中 1 年｜中→后 1.5 年｜后→筑基 2 年
 *   筑基→金丹 10 年｜金丹→元婴 50 年｜元婴→化神 100 年
 *   化神→炼虚 200 年｜炼虚→合体 400 年｜合体→渡劫 800 年
 * 每段需求 = 4.56 × 365 × 年数，取整到便于叙述的数，误差在 1% 以内。
 *
 * 每境三步固定 2:3:4：初期到中期最轻，后期到下一境最重。
 *
 * 慢的人：灵根 90、悟性 10、无功法 = 1.80 修为/日，只有上面的 39.5%，
 * 到渡劫要 3965 年，合体理论上限 6500 年还够得到，再慢就卡死了。
 *
 * 改这张表等于改全世界的修炼节奏，必须同时跑 test:compat 的 [R51] 段。
 */


/** 九境名（与 realmProgression 的 REALM_ORDER 同值；这里是本地联合类型，不 import 那个文件） */
type QiRealmName = '练气' | '筑基' | '金丹' | '元婴' | '化神' | '炼虚' | '合体' | '渡劫';

/** 小步拆分：初期→中期 : 中期→后期 : 后期→下一境 = 2 : 3 : 4 */
export const PROGRESS_SPLIT = [2, 3, 4] as const;

type ThreeStep = readonly [number, number, number];

/**
 * 每境三小步的修为需求（初期→中期、中期→后期、后期→下一大境界）。
 *
 * 校验（A 的 4.56/天）：
 *   练气 1660+2490+3320 = 7470 → 1638 天 = 4.49 年（1 + 1.5 + 2）
 *   筑基 16650 → 3651 天 = 10.00 年｜金丹 83250 → 50.02 年｜元婴 166500 → 100.04 年
 *   化神 333000 → 200.07 年｜炼虚 666000 → 400.14 年｜合体 1332000 → 800.29 年
 */
export const REALM_PROGRESS_COST: Record<QiRealmName, ThreeStep> = {
  练气: [1660, 2490, 3320],
  筑基: [3700, 5550, 7400],
  金丹: [18500, 27750, 37000],
  元婴: [37000, 55500, 74000],
  化神: [74000, 111000, 148000],
  炼虚: [148000, 222000, 296000],
  合体: [296000, 444000, 592000],
  // 渡劫之后没有下一境了：这三步只用于「初期→中期→后期→圆满」的推进，按合体翻倍给
  渡劫: [592000, 888000, 1184000],
};

/** 凡人引气入体（→练气初期）的门槛。不是修炼攒出来的，给个小数好让界面有进度 */
export const MORTAL_PROGRESS_COST = 100;

/**
 * 【R55 玩家定稿】最小引气入体年龄：**6 岁**。
 *
 * 这是「身体门槛」，不是修为门槛 —— 修为门槛是上面那 100 点。
 * 六岁前肉窍未固、经脉未开，灵气灌进去只会伤身，所以：
 * **6 岁以下无论灵根多好，境界只能是凡人。**
 *
 * 全项目只认这一个数：创角界面、角色初始化、存档修复、提示词都从这里取，
 * 不要在别处再写一个 6。
 */
export const MIN_QI_SENSE_AGE = 6;

/**
 * 这个年龄够不够引气入体。
 * 年龄读不到（老档/字段缺失）时按「够」处理 —— 宁可不动老角色，也不要凭空把他打回凡人。
 */
export function canSenseQiAt(age: unknown): boolean {
  if (age === null || age === undefined || age === '') return true;
  const n = Number(age);
  if (!Number.isFinite(n)) return true;
  return n >= MIN_QI_SENSE_AGE;
}

/** 年龄不够时的说明文案（界面与 AI 共用） */
export function tooYoungHint(age: unknown): string {
  const n = Number(age);
  const shown = Number.isFinite(n) ? Math.floor(n) : 0;
  return `六岁前肉窍未固、经脉未开，引气入体会伤了根基。${shown} 岁还不能引气入体，只能以凡人之身活着。`;
}

/** 阶段 → 三小步下标。圆满/极境沿用「后期」那一档（它们是后期的延伸，不再单开一张表） */
const STAGE_INDEX: Record<string, 0 | 1 | 2> = {
  初期: 0,
  中期: 1,
  后期: 2,
  圆满: 2,
  极境: 2,
};

/** 兼容 AI 常写的别名 */
const REALM_ALIAS: Record<string, QiRealmName> = {
  练气: '练气',
  炼气: '练气',
  筑基: '筑基',
  金丹: '金丹',
  元婴: '元婴',
  化神: '化神',
  炼虚: '炼虚',
  合体: '合体',
  渡劫: '渡劫',
};

/** 境界名归一（去「期」、认「炼气」） */
export function normalizeRealmKey(realm: unknown): QiRealmName | null {
  const raw = String(realm ?? '').trim().replace(/期$/, '');
  return REALM_ALIAS[raw] ?? null;
}

/** 阶段是不是本表认识的那几个（初期/中期/后期/圆满/极境） */
export function isKnownStage(stage: unknown): boolean {
  return Object.prototype.hasOwnProperty.call(STAGE_INDEX, String(stage ?? '').trim());
}

/**
 * 这套「境界名 + 阶段」能不能按本表算出可靠的修为需求。
 *
 * 认不出就别拿 100 当上限 —— 早期版本按 100 兜底，把「引气」「大乘」这类
 * 非标准写法的进度一路砍到 100（2026-12-04 筛查报告 P0-1）。
 */
export function isKnownRealmStage(realm: unknown, stage: unknown): boolean {
  return normalizeRealmKey(realm) !== null && isKnownStage(stage);
}

/**
 * 某境某阶段「攒满这一小步」所需的修为。
 * 凡人一律 100（引气入体）；认不出的境界按练气初期给，避免返回 0 让进度永远不满。
 */
export function requiredProgressFor(realm: unknown, stage: unknown): number {
  const key = normalizeRealmKey(realm);
  if (!key) return MORTAL_PROGRESS_COST;
  const idx = STAGE_INDEX[String(stage ?? '').trim()] ?? 0;
  return REALM_PROGRESS_COST[key][idx];
}

/** 某境一整段（初→中→后→下一境）的修为总额 */
export function totalProgressOfRealm(realm: unknown): number {
  const key = normalizeRealmKey(realm);
  if (!key) return MORTAL_PROGRESS_COST;
  return REALM_PROGRESS_COST[key].reduce((a, b) => a + b, 0);
}

/**
 * 从练气初期走到**渡劫初期**要攒的修为总额（= 练气+筑基+…+合体 八段之和，2604870）。
 * 不含渡劫本境的三段 —— 那三段发生在「已经到渡劫」之后，不该算进寿元账。
 */
export const TOTAL_PROGRESS_TO_TOP = (
  ['练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体'] as const
).reduce((sum, r) => sum + totalProgressOfRealm(r), 0);

// ============================================================================
// 参照时间（提示词与用例共用，省得各处各算一遍）
// ============================================================================

/** 修士 A 的每日修为（悟性 20、灵根 100、功法 1.2、灵气 30、6 时辰）= 4.56 */
export const REFERENCE_GAIN_PER_DAY = 4.56;

/** 天灵根最低档的每日修为（悟性 10、灵根 90、无功法、灵气 30、6 时辰）= 1.80 */
export const BASELINE_ROOT_GAIN_PER_DAY = 1.8;

/** 按「每天多少修为」折算某一段要修多少年（保留一位小数） */
export function yearsToClear(progress: number, gainPerDay: number): number {
  if (!(gainPerDay > 0)) return Number.POSITIVE_INFINITY;
  return Math.round((progress / gainPerDay / 365) * 10) / 10;
}

/** 修士 A 走完某境要几年（三段合计） */
export function referenceYearsOfRealm(realm: unknown): number {
  return yearsToClear(totalProgressOfRealm(realm), REFERENCE_GAIN_PER_DAY);
}

/** 天灵根最低档走完某境要几年（三段合计） */
export function baselineRootYearsOfRealm(realm: unknown): number {
  return yearsToClear(totalProgressOfRealm(realm), BASELINE_ROOT_GAIN_PER_DAY);
}

// ============================================================================
// 提示词文本
// ============================================================================

/**
 * 给 AI 看的表：每境三段的需求、A 的年数、天灵根最低档的年数。
 * 年数一律按「灵气 30、每日 6 时辰、无丹药无道具」算。
 */
export function progressTableText(): string {
  const realms = ['练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '渡劫'] as const;
  const lines = realms.map((r) => {
    const [a, b, c] = REALM_PROGRESS_COST[r];
    const total = a + b + c;
    return `${r}: 初→中 ${a}｜中→后 ${b}｜后→下一境 ${c}（本境合计 ${total}，最快修士 ${referenceYearsOfRealm(r)} 年 / 天灵根门槛 ${baselineRootYearsOfRealm(r)} 年）`;
  });
  return [
    `凡人引气入体 ${MORTAL_PROGRESS_COST}（不吃修炼速度，走机缘/丹药/高人引气）`,
    ...lines,
    `合计（练气初→渡劫后期）${TOTAL_PROGRESS_TO_TOP} 修为`,
  ].join('\n');
}

/** 一行「最快修士要几年到渡劫」的锚点，提示词里用来堵住「三天一境」 */
export function breakthroughYearsText(): string {
  return [
    `最快修士（悟性20+单灵根100+功法+20%+灵气30+每日6时辰）: 练气 4.5 年、筑基 10 年、金丹 50 年、元婴 100 年、化神 200 年、炼虚 400 年、合体 800 年 → 到渡劫共 1565 年`,
    `天灵根最低档（悟性10+灵根90+无功法+灵气30+每日6时辰）: 筑基 11.4 年、金丹 36.7 年（累计）、元婴 163.4、化神 416.8、炼虚 923.7、合体 1937.4、渡劫 3964.8 年`,
    `寿元线: 合体 4200 年 —— 天灵根门槛刚好在寿元将尽前踏入渡劫，再慢一点就老死合体期`,
  ].join('\n');
}
