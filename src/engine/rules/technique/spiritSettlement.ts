/**
 * 神识时间结算：把「时间过去了多久」折成神识的加减，并按分档维护 debuff。
 *
 * 为什么要有这个文件：
 *   之前 `constants/spiritSense.ts` 里只有常量与文案，**没有任何一处真的拿时间结算过**——
 *   神识值只会在 AI 主动写 `add 角色.属性.神识.当前 -N` 时才变。于是玩家熬一整天，
 *   N 值纹丝不动；AI 忘了写就一直不扣，「精力」这套规则等于没生效。
 *
 * 口径（2026-11-26 用户定）：
 *   · 醒着：**每小时 −2.5 点**（16 小时醒着的白天 ≈ −40 点）。这是**绝对点数**，
 *     不随上限走：上限越高的人越耐熬，24 小时不睡也只掉 60 点（290 → 230，仍有 79%）。
 *   · 睡眠/休息：**每小时按上限比例回**，沿用 `restRecoverRatioPerHour`
 *     （精神 10 = 5%/时，睡满 8 小时 ≈ 40%）。恢复按比例而不是固定 40 点，
 *     是为了让高位修士被神识冲击打掉几百点后，几觉之内能补回来，不至于永远残血。
 *   · 分档阈值与文案仍以 `constants/spiritSense.ts` 为唯一数据源。
 *
 * 什么时候算「在休息」（三条都来自现有数据，不新增字段）：
 *   1. 神识已被打到 ≤10%（强制关机）→ 当场断片，按睡眠算；
 *   2. 状态效果（`角色.效果`）里出现睡眠/昏睡/昏迷/打坐/休息/疗养一类字样 → 按休息算；
 *   3. 夜间 23:00–07:00 默认算睡眠，**除非**状态效果里写着熬夜/未眠/战斗/赶路一类字样。
 *   以及：不在以上任何一条里 → 按醒着扣。
 */

import {
  restRecoverRatioPerHour,
  spiritCapOf,
  spiritConditionOf,
  type SpiritCondition,
} from '@/shared/constants/spiritSense';

/** 醒着每小时消耗的神识点数（绝对点数，不随上限走） */
export const SPIRIT_AWAKE_DRAIN_PER_HOUR = 2.5;

/** 正文没明说睡/醒、但时间跨到了新的一天时，默认按睡这么久 */
export const SPIRIT_DEFAULT_REST_HOURS = 8;

/** 结算出来的 debuff 用这个「来源」打标，同步时只动自己人写的条目 */
export const SPIRIT_DEBUFF_SOURCE = '神识结算';

/** 休息类状态的字样（命中即按休息结算） */
const REST_PATTERN = /睡眠|睡着|熟睡|沉睡|昏睡|昏迷|小憩|打盹|歇息|休息|午休|打坐|入定|疗养|养神|静养|闭关/;
/** 清醒类状态的字样（命中就不按「夜里默认睡着」算） */
const AWAKE_PATTERN = /熬夜|未眠|失眠|清醒|赶路|行军|战斗|激战|厮杀|追杀|逃命|值班|守夜|警戒/;

/** 分档 → 落进 `角色.效果` 的那条 debuff（名称带前缀，方便同步时精确摘除） */
export const SPIRIT_DEBUFF_TABLE: Record<
  Exclude<SpiritCondition, '清醒' | '死亡'>,
  { 状态名称: string; 状态描述: string }
> = {
  疲惫: {
    状态名称: '神识·疲惫',
    状态描述: '精力跌破六成：乏力、易怒、反应变慢、记忆发涩，判定要打折。',
  },
  困倦: {
    状态名称: '神识·困倦',
    状态描述: '精力跌破一半：呵欠连天、注意力涣散，看不破幻术。',
  },
  站着能睡着: {
    状态名称: '神识·站着能睡着',
    状态描述: '精力跌破四成：靠着墙就迷糊，腿一软就想栽下去，眼皮抬不起来。',
  },
  倒头就睡: {
    状态名称: '神识·倒头就睡',
    状态描述: '精力跌破三成：只要一放松就会立刻睡着；还能靠意志强撑，但撑住时晃神、记岔、动作走形。',
  },
  强制关机: {
    状态名称: '神识·强制关机',
    状态描述: '精力跌破一成：大脑断电，意志再强也挡不住，当场断片昏睡，失去行动能力。',
  },
};

/** 当前落在哪一档（供调用方判断「现在还能不能行动」） */
export function worstSpiritTierOf(current: number, cap: number): SpiritCondition {
  return spiritConditionOf(current, cap);
}

const DAYS_IN_MONTH = 30;
const MONTHS_IN_YEAR = 12;
const HOURS_IN_DAY = 24;

interface GameTimeLike {
  年: number;
  月: number;
  日: number;
  小时: number;
  分钟: number;
}

/** 游戏时间 → 绝对分钟（与 utils/time.ts 的 30 日 / 12 月口径一致） */
function toAbsoluteMinutes(time: unknown): number | null {
  const t = time as Partial<GameTimeLike> | undefined;
  if (!t || typeof t !== 'object') return null;
  const 年 = Number(t.年);
  const 月 = Number(t.月);
  const 日 = Number(t.日);
  const 小时 = Number(t.小时 ?? 0);
  const 分钟 = Number(t.分钟 ?? 0);
  if (![年, 月, 日, 小时, 分钟].every(Number.isFinite)) return null;
  return (((年 * MONTHS_IN_YEAR + (月 - 1)) * DAYS_IN_MONTH + (日 - 1)) * HOURS_IN_DAY + 小时) * 60 + 分钟;
}

/** 从状态效果里读出「现在是在休息还是在硬撑」（跳过本文件自己挂的神识分档 debuff） */
function effectsTextOf(holder: Record<string, any> | null | undefined): string {
  const list = holder?.效果 ?? holder?.状态效果;
  if (!Array.isArray(list)) return '';
  return list
    .filter((e: any) => String(e?.来源 ?? '') !== SPIRIT_DEBUFF_SOURCE)
    .map((e: any) => `${e?.状态名称 ?? ''} ${e?.状态描述 ?? ''}`)
    .join(' ');
}

/**
 * 这个回合开始时，正文是不是写着这人正睡着。
 *
 * 判据全部来自**正文**写进存档的东西，不猜钟点：
 *   · AI 在正文写「她睡着了/倒头就睡」时 push 一条 来源='睡眠状态' 的状态效果；
 *   · 正文写「醒来/被惊醒/被叫醒」时把那条 remove 掉。
 * 所以「12 点睡了、没说何时醒」这一回合时间没往前走 → 什么都不结算；
 * 下一回合正文写「3 点被刺杀惊醒」→ 时间跳到 3 点，这 3 小时按睡眠回，
 * 醒后的那一段再按醒着扣。
 */
export function isSleepingNow(holder: Record<string, any> | null | undefined): boolean {
  const list = holder?.效果 ?? holder?.状态效果;
  if (!Array.isArray(list)) return false;
  return list.some((e: any) => {
    if (String(e?.来源 ?? '') === SPIRIT_DEBUFF_SOURCE) return false;
    if (String(e?.来源 ?? '') === '睡眠状态') return true;
    return /睡眠|睡着|熟睡|沉睡|昏睡|昏迷/.test(String(e?.状态名称 ?? ''));
  });
}

/**
 * 这一小时算不算在休息。**不看钟点**——睡没睡全由正文认定（见 isSleepingNow）。
 * @param sleeping  本回合开始时正文是否写着这人睡着
 * @param condition 当前神识分档（强制关机 = 当场断片，按睡着算）
 */
export function restingAtHour(
  holder: Record<string, any> | null | undefined,
  condition: SpiritCondition,
  sleeping = false,
): boolean {
  // 强制关机是身体自己关机，意志和「熬夜」都拦不住
  if (condition === '强制关机') return true;
  const mode = restModeOf(holder);
  if (mode === 'awake') return false;
  if (sleeping) return true;
  return mode === 'rest';
}

/** 状态里对「睡/醒」的态度：明说在休息、明说在硬撑、还是没说 */
type RestMode = 'rest' | 'awake' | 'unknown';
function restModeOf(holder: Record<string, any> | null | undefined): RestMode {
  const text = effectsTextOf(holder);
  if (REST_PATTERN.test(text)) return 'rest';
  if (AWAKE_PATTERN.test(text)) return 'awake';
  return 'unknown';
}

/** 这段时间有没有跨到另一个「日」（跨天才会启用默认 8 小时休息） */
function crossesDayBoundary(fromTime: unknown, toTime: unknown): boolean {
  const a = fromTime as Partial<GameTimeLike> | undefined;
  const b = toTime as Partial<GameTimeLike> | undefined;
  if (!a || !b) return false;
  return Number(a.年) !== Number(b.年) || Number(a.月) !== Number(b.月) || Number(a.日) !== Number(b.日);
}

/** 神识上限 + 精神（上限 ÷ 10，缺上限时按先天八司反推） */
function spiritProfileOf(
  holder: Record<string, any> | null | undefined,
  attributes: Record<string, any> | null | undefined,
): { cap: number; spirit: number } {
  const cap = Number(attributes?.神识?.上限);
  if (Number.isFinite(cap) && cap > 0) {
    return { cap, spirit: Math.max(1, Math.round(cap / 10)) };
  }
  const 精神 = Number(holder?.先天八司?.精神 ?? holder?.身份?.先天八司?.精神);
  const derived = spiritCapOf(Number.isFinite(精神) ? 精神 : 10);
  return { cap: derived, spirit: Number.isFinite(精神) ? 精神 : 10 };
}

/**
 * 结算一个人这一段时间的神识变化。**直接改 attributes.神识.当前**。
 *
 * @returns 实际发生的变化量（正数=回复，负数=消耗）；时间没往前走就返回 0
 */
export function settleSpiritFor(
  holder: Record<string, any> | null | undefined,
  attributes: Record<string, any> | null | undefined,
  fromTime: unknown,
  toTime: unknown,
): number {
  const from = toAbsoluteMinutes(fromTime);
  const to = toAbsoluteMinutes(toTime);
  if (from === null || to === null) return 0;
  const totalMinutes = to - from;
  // 时间倒退（读档/改错时间）不结算，避免凭空回蓝
  if (totalMinutes <= 0) return 0;

  const { cap, spirit } = spiritProfileOf(holder, attributes);
  if (!Number.isFinite(cap) || cap <= 0) return 0;

  const rawCurrent = Number(attributes?.神识?.当前);
  // 神识≤0 = 已经身死道消，结算不该把死人复活，也不该继续扣
  if (!Number.isFinite(rawCurrent) || rawCurrent <= 0) return 0;
  let current = Math.min(cap, rawCurrent);
  const startCurrent = current;

  const recoverPerHour = cap * restRecoverRatioPerHour(spirit);
  // 本回合开始时是不是睡着：由上一回合正文写的睡眠状态决定（见 isSleepingNow）
  const sleepingAtStart = isSleepingNow(holder);
  const mode = restModeOf(holder);

  // [跨天默认休息] 正文没明说睡也没明说熬（比如「今天就到这里」→ 下一回合直接写「次日」），
  // 但时间确实跨到了新的一天：按默认睡 8 小时算，落在这一段**最后**的 8 小时
  // （人总是睡到新一天的起点才醒），前面的零碎小时仍按醒着扣。
  const crossesDay = crossesDayBoundary(fromTime, toTime);
  const defaultSleepMinutes =
    !sleepingAtStart && mode === 'unknown' && crossesDay
      ? Math.min(totalMinutes, SPIRIT_DEFAULT_REST_HOURS * 60)
      : 0;
  const defaultSleepFrom = totalMinutes - defaultSleepMinutes;

  // 逐小时走：跨夜的一次长睡要按「哪几个小时在睡」分档，不能整段按一个状态算
  let remaining = totalMinutes;
  let elapsed = 0;
  while (remaining > 0) {
    const step = Math.min(60, remaining);
    const condition = spiritConditionOf(current, cap);
    // 兜底睡眠窗口内、且这段并没有明写「熬了一夜」→ 按睡着
    const inDefaultSleep = defaultSleepMinutes > 0 && mode !== 'awake' && elapsed >= defaultSleepFrom;
    const resting = inDefaultSleep || restingAtHour(holder, condition, sleepingAtStart);
    const delta = resting
      ? (recoverPerHour * step) / 60
      : -(SPIRIT_AWAKE_DRAIN_PER_HOUR * step) / 60;
    current += delta;
    remaining -= step;
    elapsed += step;
  }

  // 上限封顶；下限留 1 —— 时间流逝不该把人「熬死」，归零身死只留给神识冲击
  current = Math.max(1, Math.min(cap, Math.round(current)));

  if (!attributes) return 0;
  if (!attributes.神识 || typeof attributes.神识 !== 'object') attributes.神识 = { 当前: current, 上限: cap };
  attributes.神识.当前 = current;

  return current - startCurrent;
}

/**
 * 按当前分档同步 `角色.效果` 里的神识 debuff：
 * 命中哪一档就挂哪一条，其余几档通通摘掉 —— 神识回复上去，debuff 必须跟着消失。
 *
 * @returns { added, removed } 两个名称数组，供日志
 */
export function syncSpiritDebuffs(
  saveData: Record<string, any>,
  now: unknown,
): { added: string[]; removed: string[] } {
  const 角色 = saveData?.角色;
  const attributes = 角色?.属性;
  const cur = Number(attributes?.神识?.当前);
  const cap = Number(attributes?.神识?.上限);
  if (!Number.isFinite(cur) || !Number.isFinite(cap) || cap <= 0) return { added: [], removed: [] };

  const condition = spiritConditionOf(cur, cap);
  const wanted = condition !== '清醒' && condition !== '死亡' ? SPIRIT_DEBUFF_TABLE[condition] : null;

  if (!Array.isArray(角色.效果)) 角色.效果 = [];
  const 效果: any[] = 角色.效果;

  const isSpiritDebuff = (e: any) =>
    String(e?.来源 ?? '') === SPIRIT_DEBUFF_SOURCE || String(e?.状态名称 ?? '').startsWith('神识·');

  const removed: string[] = [];
  for (let i = 效果.length - 1; i >= 0; i -= 1) {
    const e = 效果[i];
    if (!isSpiritDebuff(e)) continue;
    // 只保留「当前分档」那一条，其余档位与本档的重复条目都摘掉
    if (wanted && String(e?.状态名称 ?? '') === wanted.状态名称) continue;
    效果.splice(i, 1);
    removed.push(String(e?.状态名称 ?? '未知'));
  }

  const added: string[] = [];
  if (wanted && !效果.some((e) => String(e?.状态名称 ?? '') === wanted.状态名称)) {
    const t = (now ?? {}) as Partial<GameTimeLike>;
    效果.push({
      状态名称: wanted.状态名称,
      类型: 'debuff',
      生成时间: {
        年: Number(t.年 ?? 1),
        月: Number(t.月 ?? 1),
        日: Number(t.日 ?? 1),
        小时: Number(t.小时 ?? 0),
        分钟: Number(t.分钟 ?? 0),
      },
      // 时长只是兜底：正常由本文件每回合同步增删；给足 14 天，避免半路被过期清理摘掉又反复加回
      持续时间分钟: 14 * 24 * 60,
      状态描述: wanted.状态描述,
      强度: Math.max(1, Math.round((1 - cur / cap) * 10)),
      来源: SPIRIT_DEBUFF_SOURCE,
    });
    added.push(wanted.状态名称);
  }

  return { added, removed };
}

/** NPC 只结算数值，不挂 debuff（NPC 档案里没有状态效果栏） */
function settleNpc(
  npc: any,
  fromTime: unknown,
  toTime: unknown,
): number {
  if (!npc || typeof npc !== 'object') return 0;
  // 老档 NPC 的神识可能还是 0/0（等 normalizeFateAndSpirit 补），这种不结算，
  // 否则会拿「先天八司反推的上限」把 0 值写成 1，凭空给 NPC 续命
  const cap = Number(npc.属性?.神识?.上限);
  if (!Number.isFinite(cap) || cap <= 0) return 0;
  return settleSpiritFor(npc, npc.属性, fromTime, toTime);
}

/**
 * 玩家 + 全部 NPC 一起结算（口径相同：醒着 −2.5/时、睡眠按上限比例回）。
 * 只跳过「已故」和神识上限还没长出来的（0/0 老档），其余一个不落。
 */
export function settleSpiritSense(
  saveData: Record<string, any>,
  fromTime: unknown,
  toTime: unknown,
): { playerDelta: number; npcCount: number; npcDelta: number; added: string[]; removed: string[] } {
  const 角色 = saveData?.角色;
  // holder 传「角色」本体：睡眠状态/休息状态都记在 角色.效果 上，只传 身份 是看不到的
  const playerDelta = settleSpiritFor(角色, 角色?.属性, fromTime, toTime);
  const debuffs = syncSpiritDebuffs(saveData, toTime);

  let npcCount = 0;
  let npcDelta = 0;
  const 关系 = saveData?.社交?.关系;
  if (关系 && typeof 关系 === 'object') {
    for (const npc of Object.values<any>(关系)) {
      if (!npc || typeof npc !== 'object') continue;
      if (npc.在场状态 === '已故') continue;
      const delta = settleNpc(npc, fromTime, toTime);
      if (delta !== 0) npcCount += 1;
      npcDelta += delta;
    }
  }

  return { playerDelta, npcCount, npcDelta, added: debuffs.added, removed: debuffs.removed };
}

/** 给提示词/面板用的一句话口径（避免几处说法不一致） */
export const SPIRIT_SETTLEMENT_RULE_TEXT = `结算:醒着每小时−${SPIRIT_AWAKE_DRAIN_PER_HOUR}点(绝对点数,不随上限变);睡眠/休息每小时按上限比例回(精神10=5%/时,睡满8小时≈40%)。睡眠以正文为准:正文写「睡着/昏睡/昏迷」时push一条 来源="睡眠状态" 的效果(生成时间=当下),写「醒来/被惊醒/被叫醒」时把它remove;时间从入睡跳到醒来那一段按睡眠回,醒后按醒着扣。正文既没说睡也没说醒、但时间跨到了新的一天(如直接写"次日"),默认按睡${SPIRIT_DEFAULT_REST_HOURS}小时结算。跌破60/50/40/30/10%自动挂「神识·疲惫/困倦/站着能睡着/倒头就睡/强制关机」,回上去自动摘掉`;
