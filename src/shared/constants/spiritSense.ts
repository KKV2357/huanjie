/**
 * 神识规则：全项目唯一数据源。
 *
 * 用户 2026-11-20 定稿（三轮补充后的最终口径）：
 *   1. 凡人也有神识 —— 它就是凡人的「精力」；修士的神识是精神力，也是「第二条命」。
 *   2. 凡人一天的工作、学习、奔波都会消耗神识；修士外放探查额外快速消耗。
 *   3. 分档：<60% 疲惫 → <50% 困倦 → <40% 站着能睡着 → <30% 倒头就睡（尚可靠意志强撑）
 *      → <10% 大脑强制关机（意志挡不住）→ 归零即死。
 *   4. 恢复靠休息：**不管修士还是凡人，10 点精神 ≈ 休息一小时回 5% 神识总量**；
 *      精神每 +1 恢复速度 +0.1%，每 −1 则 −0.1%。所以 8 小时睡眠回 40% 的总量。
 *   5. 分档看的是**剩下多少**，不是耗掉多少：剩 ≤60% 才开始疲惫，剩 ≤10% 才强制关机。
 *      （「耗掉 40%」≠「剩 40%」：100 点扣掉 40 只剩 60%，那是疲惫；要剩 40% 得扣掉 60 点。）
 *   6. 凡人的神识只能用在脑内思考上，**不能外放**。
 *   7. 修士神识可外放，像一件无形无质的探头：人在屋里，能"看"到门外的事。
 *   8. 外放半径（米）= 精神值（精神 10 → 10 米），修为越高看得越远。
 *   9. 外放消耗极快：**半径每 1 米、每秒 1 点**（外放 10 米 = 10 点/秒）。
 *   10. 神识归零即死 —— 凡人与修士一律身死，没有例外。
 *
 * 两条换算必须同时成立，缺一条就会自相矛盾：
 *   神识上限 = 精神 × 10
 *   外放半径 = 精神 × 1（米，仅修士；凡人为 0）
 * 也就是说：神识上限 ÷ 10 = 外放半径。精神 500 的渡劫后期 → 神识 5000、外放 500 米。
 *
 * 提示词（worldStandards 的 [神识] 段）、面板「作用」列、派生数值都从这里取数，
 * 改阈值只改这一个文件，避免几处各写一套数字。
 */

import { fateDisplayInt } from '@/shared/constants/fateAttributes';

/** 神识上限 = 精神 × 10（凡人也照样有这个上限，只是只能内用） */
export const SPIRIT_CAP_PER_POINT = 10;

/** 外放半径（米）= 精神 × 1，仅修士；凡人不外放 */
export const SPIRIT_RANGE_PER_POINT = 1;

// ─── 分档（从高到低，单调递减） ──────────────────────────────
/** ≤60% → 疲惫 */
export const SPIRIT_TIRED_RATIO = 0.6;
/** ≤50% → 困倦 */
export const SPIRIT_DROWSY_RATIO = 0.5;
/** ≤40% → 站着都能睡着 */
export const SPIRIT_STANDING_SLEEP_RATIO = 0.4;
/**
 * ≤30% → 倒头就睡：**一放松就会立刻睡着**（不必躺下，坐着靠一会儿也算），
 * 但还能靠意志力强撑不睡 —— 撑住时人会晃神、记岔、动作走形，判定大幅打折。
 */
export const SPIRIT_DROP_SLEEP_RATIO = 0.3;
/**
 * ≤10% → 大脑强制关机：**再强的意志力也挡不住**，当场断片昏睡，任人宰割。
 * 与 30% 那档的差别就在「意志力还顶不顶得住」：30% 顶得住，10% 顶不住。
 */
export const SPIRIT_SHUTDOWN_RATIO = 0.1;

// ─── 消耗 ──────────────────────────────────────────────────
/**
 * 【旧口径，已不用于结算】曾经的「一天耗掉上限的 40%」。
 *
 * 现在消耗是**绝对点数**（醒着 −2.5 点/时，见 utils/spiritSettlement），不提按比例了：
 * 40% 只是「上限 100 的凡人熬满 16 小时正好掉 40 点」这一个特例，不是通用比例。
 * 留着这个常量只为兼容老代码/老文案，别再拿它算新角色的消耗。
 */
export const SPIRIT_DAILY_DRAIN_RATIO = 0.4;

/**
 * 外放探查的消耗：**半径每 1 米、每秒 1 点**。
 * 所以每秒消耗 = 外放半径（米）× 1。精神 10 的练气（神识 100、外放 10 米）
 * 全开只能撑 10 秒 —— 这就是"快速消耗"，探查必须点着看，不能一直开着。
 */
export const SPIRIT_SCAN_DRAIN_PER_METRE_PER_SECOND = 1;

// ─── 恢复 ──────────────────────────────────────────────────
/** 基准：精神 10 的人，休息一小时回神识总量的 5% */
export const SPIRIT_REST_BASE_RATIO_PER_HOUR = 0.05;
/** 基准精神值：10 点对应上面那个 5% */
export const SPIRIT_REST_BASE_SPIRIT = 10;
/** 精神每比基准高 1 点，恢复速度 +0.1%；低 1 点则 −0.1% */
export const SPIRIT_REST_PER_SPIRIT_STEP = 0.001;
/** 「睡一觉」的长度（小时）。8 小时 × 5% = 回 40% 总量（说的是恢复量，不是还剩 40%） */
export const SPIRIT_FULL_SLEEP_HOURS = 8;

export type SpiritCondition =
  | '清醒'
  | '疲惫'
  | '困倦'
  | '站着能睡着'
  | '倒头就睡'
  | '强制关机'
  | '死亡';

/** 精神 → 神识上限 */
export function spiritCapOf(spirit: number): number {
  const v = Number(spirit);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * SPIRIT_CAP_PER_POINT);
}

/**
 * 精神 → 神识**最大**外放半径（米）。这是上限，不是固定值：
 * 修士可以把神识压到 3 米、5 米，消耗按实际盯住的距离走（见 scanDrainPerSecond）。
 * 已入道 = false（凡人）时恒为 0：凡人神识只能内用，出不了体。
 */
export function spiritRangeOf(spirit: number, 已入道: boolean): number {
  if (!已入道) return 0;
  const v = Number(spirit);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return fateDisplayInt(v * SPIRIT_RANGE_PER_POINT);
}

/** 当前神识落在哪一档 */
export function spiritConditionOf(current: number, cap: number): SpiritCondition {
  const c = Number(cap);
  const cur = Number(current);
  if (!Number.isFinite(c) || c <= 0) return '清醒';
  // 归零即死，不分凡人与修士。这是「神识是第二条命」最硬的那条：
  // 血条见底只是重伤，神识见底是身死道消。
  if (!Number.isFinite(cur) || cur <= 0) return '死亡';
  const ratio = cur / c;
  if (ratio <= SPIRIT_SHUTDOWN_RATIO) return '强制关机';
  if (ratio <= SPIRIT_DROP_SLEEP_RATIO) return '倒头就睡';
  if (ratio <= SPIRIT_STANDING_SLEEP_RATIO) return '站着能睡着';
  if (ratio <= SPIRIT_DROWSY_RATIO) return '困倦';
  if (ratio <= SPIRIT_TIRED_RATIO) return '疲惫';
  return '清醒';
}

/** 一天的日常消耗点数（凡人劳作 / 学习 / 赶路） */
export function dailySpiritDrain(cap: number): number {
  const c = Number(cap);
  if (!Number.isFinite(c) || c <= 0) return 0;
  return Math.round(c * SPIRIT_DAILY_DRAIN_RATIO);
}

/**
 * 休息一小时的恢复率（占神识总量的比例）。
 * 精神 10 → 5%/h；精神 20 → 6%/h；精神 5 → 4.5%/h。
 * 打坐、小憩、睡觉都是这个速率，区别只在能休息多久。
 */
export function restRecoverRatioPerHour(spirit: number): number {
  const s = Number(spirit);
  if (!Number.isFinite(s)) return SPIRIT_REST_BASE_RATIO_PER_HOUR;
  const ratio = SPIRIT_REST_BASE_RATIO_PER_HOUR + (s - SPIRIT_REST_BASE_SPIRIT) * SPIRIT_REST_PER_SPIRIT_STEP;
  return Math.max(0, ratio);
}

/** 休息一小时恢复的点数 */
export function restRecoverPointsPerHour(cap: number, spirit: number): number {
  const c = Number(cap);
  if (!Number.isFinite(c) || c <= 0) return 0;
  return Math.round(c * restRecoverRatioPerHour(spirit));
}

/** 睡满一觉（默认 8 小时）实际能回多少点（不会超过上限） */
export function sleepRecoverPoints(
  current: number,
  cap: number,
  spirit: number,
  hours = SPIRIT_FULL_SLEEP_HOURS
): number {
  const c = Number(cap);
  if (!Number.isFinite(c) || c <= 0) return 0;
  const gain = c * restRecoverRatioPerHour(spirit) * (Number(hours) || 0);
  const cur = Number(current);
  const base = Number.isFinite(cur) && cur > 0 ? cur : 0;
  return Math.max(0, Math.min(c, base + gain) - base);
}

/** 从现在起要休息多少小时才能回满（已满则为 0） */
export function restHoursToFull(current: number, cap: number, spirit: number): number {
  const c = Number(cap);
  const cur = Number(current);
  const rate = restRecoverRatioPerHour(spirit);
  if (!Number.isFinite(c) || c <= 0 || rate <= 0) return 0;
  const lack = c - (Number.isFinite(cur) ? Math.max(0, cur) : 0);
  if (lack <= 0) return 0;
  return Math.ceil(lack / (c * rate));
}

/**
 * 外放探查每秒消耗（= 实际盯住的距离米数 × 1 点）。
 * 传入的是**本次探查用了多少米**，不是精神值上限——半径可收窄：
 * 精神 10（上限 10 米）的修士，全开扫 1 秒花 10 点定位，再把外放收到 3 米，
 * 之后每秒只烧 3 点。所以「全开只够撑 10 秒」只在一直全开时成立，不是常态。
 */
export function scanDrainPerSecond(rangeMetres: number): number {
  const r = Number(rangeMetres);
  if (!Number.isFinite(r) || r <= 0) return 0;
  return Math.round(r * SPIRIT_SCAN_DRAIN_PER_METRE_PER_SECOND);
}

/** 当前神识若只盯着某个距离，还能撑多少秒（换距离要重新算） */
export function scanSecondsLeft(current: number, rangeMetres: number): number {
  const cost = scanDrainPerSecond(rangeMetres);
  const cur = Number(current);
  if (cost <= 0 || !Number.isFinite(cur) || cur <= 0) return 0;
  return Math.floor(cur / cost);
}

/**
 * 给提示词用的口径串。故意写在一处，避免提示词与面板说法不一致。
 * 数值随常量变，改阈值不需要再回来改提示词。
 */
const pct = (r: number) => Math.round(r * 100);
const num1 = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const REST_10 = pct(restRecoverRatioPerHour(10));
const REST_20 = pct(restRecoverRatioPerHour(20));
const REST_5 = num1(restRecoverRatioPerHour(5) * 100);
const SLEEP_8_10 = num1(restRecoverRatioPerHour(10) * SPIRIT_FULL_SLEEP_HOURS * 100);

export const SPIRIT_SENSE_RULE_TEXT = `[神识]
神识就是"精力"。凡人也有,只是**只能内用**(脑内思考、记性、专注),出不了体;修士能把神识外放出体,像一件无形无质的探头——人坐在屋里,也能"看"清门外的动静。
换算:神识上限 = 精神×10;外放半径**上限**(米) = 精神值(仅修士,凡人恒为0)。精神10的凡人 = 神识100、外放0米;精神10的练气 = 神识100、外放上限10米;精神500的渡劫后期 = 神识5000、外放上限500米。修为越高精神越高,看得越远,不需要另设系数。
日常消耗:醒着**每小时−2.5点**,这是**绝对点数、不随上限涨**——16小时的一天约−40点;上限高的人天然更耐熬(神识290的修士连熬24小时也只掉60点,还剩230即79%,连疲惫线都没到;凡人神识100熬16小时掉40只剩60%,刚踩疲惫线,再熬8小时还剩40%,才站着都能睡着)。熬夜赶路、久病、连日高强度用脑在此基础上再加约20%。**日常流逝由系统按游戏时间自动结算,AI不必再写add去扣这一份**;只有额外消耗(外放探查、维持法术、神识冲击)才由AI扣。
注意分档看的是**还剩多少**,不是耗掉多少:剩≤60%才疲惫,剩≤40%才站着都能睡着——"耗掉40%"与"剩40%"差着整整一档。
睡眠与清醒的判定:**以正文为准**。正文写角色睡着/昏睡/昏迷时,push一条 来源="睡眠状态" 的状态效果(生成时间=当下);正文写醒来/被惊醒/被叫醒时把它remove。时间从入睡跳到醒来那一段按睡眠结算;正文既没说睡也没说醒的那一回合,时间没往前走,不结算。
外放探查的消耗:**半径每1米、每秒1点**,扣的是**实际盯住的距离**,不是上限——半径能收窄,不必一直全开。例:精神10的练气(神识100、外放上限10米),先用10米全开扫1秒定位(花10点,剩90),认出3米外有动静,就把外放收到3米,之后3点/秒,剩下的90点能盯30秒。所以探查是"先广后窄":广扫烧得快、只够定位,窄盯烧得慢、能长久。想看得远就得多烧;神识不够,既看不远也算不清。
分档(按当前值占上限的比例,从高到低):
· ≤${pct(SPIRIT_TIRED_RATIO)}% → 疲惫:乏力、易怒、反应变慢、记忆发涩,判定要打折。
· ≤${pct(SPIRIT_DROWSY_RATIO)}% → 困倦:呵欠连天、注意力涣散、看不破幻术。
· ≤${pct(SPIRIT_STANDING_SLEEP_RATIO)}% → 站着都能睡着:靠着墙就迷糊,腿一软就想栽下去,眼皮抬不起来。
· ≤${pct(SPIRIT_DROP_SLEEP_RATIO)}% → 倒头就睡:**只要一放松就会立刻睡着**(不必躺下,坐着靠一会儿也算);但**还能靠意志力强撑**不睡——咬牙撑着时人会晃神、记岔、动作走形,判定大幅打折。
· ≤${pct(SPIRIT_SHUTDOWN_RATIO)}% → 大脑强制关机:**再强的意志力也挡不住**,当场断片昏睡,叫不醒、扶不起来,彻底失去行动能力,任人宰割。
· 归零 → **死**。不管凡人和修士,精神值归零一律身死道消,没有例外。血条见底只是重伤,神识见底是命没了。
恢复:不管修士还是凡人,**休息一小时回「${REST_10}% +(精神−10)×0.1%」的神识总量**——精神10就是${REST_10}%/小时,精神20是${REST_20}%/小时,精神5约${REST_5}%/小时。所以睡足8小时回${SLEEP_8_10}%(精神10),正好抵掉一天的正常疲惫;想回满就得多睡几觉,或分几天补。打坐、小憩、睡觉都是这个速率,区别只在能休息多久;睡不满8小时按小时折算,不要写成"一觉睡醒就全满"。
战斗里神识就是**第二条命**:神识冲击/摄魂/幻术这类法术直接扣目标神识值,不扣血量,神识被打到≤0当场死亡——凡人与修士一视同仁。凡人神识薄(约100点),一记100点直接归零即死;修士神识厚(数千点),同样的100点只是神魂受损、头痛耳鸣、短暂失神,但只要继续被扣到0,一样死。`;
