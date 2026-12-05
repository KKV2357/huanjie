/**
 * 游戏时间的「进位 / 显示 / 正文前缀 / 加减」唯一口径。
 *
 * 为什么单独有一层：
 *   1) 进位：原先散在 `utils/time.ts` 的 `normalizeGameTime`，但那个文件为了拿类型
 *      引了 `@/types/game`，纯逻辑一进冒烟测试的 tsc 就把半张图片资源图拖进来；
 *      实现搬到这里后 `time.ts` 只做转发，全项目仍只有一份算法；
 *   2) 显示：顶栏与回合印记各拼过一遍「X年X月X日 HH:MM」，格式还不完全一样（纪年不再带「仙道」前缀）；
 *   3) 正文前缀：`【X年X月X日 HH:MM】`，写进叙事历史、跟着导出小说，必须单一来源；
 *   4) 改时间时的连带修改：正文前缀、短期记忆前缀（记忆写法是 `【时间 · 地点】正文`）。
 *
 * 历法口径提醒：本项目每月按 30 天算（仙道历，12 个月），
 * 不要在这里改成公历的 28/29/31 —— 两套月历一混，读档修复就会把日期搬来搬去。
 */

/**
 * 只描述这五个字段，不 import `@/schema/game`。
 *
 * 那个类型文件会牵出 apiProviders 与一堆 png 资源，纯逻辑模块被拖进半张资源图，
 * 冒烟测试的 tsc 直接编不过。这里用结构类型，与 `GameTime` 完全兼容。
 */
export interface GameClock {
  年: number;
  月: number;
  日: number;
  小时: number;
  分钟: number;
}

/** 本项目历法：每月 30 天。改这个数要连 dataRepair 的 `日` 上限一起改 */
const DAYS_IN_MONTH = 30;
const MONTHS_IN_YEAR = 12;
const HOURS_IN_DAY = 24;
const MINUTES_IN_HOUR = 60;

/**
 * 标准化时间：越界一律进位/借位，不夹断。
 *
 *  22:90 → 次日 0:30｜日 31 → 次月 1 日｜月 13 → 次年 1 月｜分钟 -30 → 前一日 23:30
 *
 * 早先这套逻辑在 `utils/time.ts`，而它的入参类型来自 `@/types/game`，
 * 纯逻辑一进测试编译就把整张资源图拖进来。现在实现搬到这里，`time.ts` 只做转发，
 * 全项目仍然只有一份进位算法。
 */
export function settleGameTime(raw: unknown): GameClock {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const int = (v: unknown, fallback: number) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) ? n : fallback;
  };

  let 年 = int(src.年, 1);
  let 月 = int(src.月, 1);
  let 日 = int(src.日, 1);
  let 小时 = int(src.小时, 0);
  let 分钟 = int(src.分钟, 0);

  // 分钟 → 小时（负数也走同一条：floor 会把借位算对）
  if (分钟 < 0 || 分钟 >= MINUTES_IN_HOUR) {
    const carry = Math.floor(分钟 / MINUTES_IN_HOUR);
    分钟 -= carry * MINUTES_IN_HOUR;
    小时 += carry;
  }
  // 小时 → 日
  if (小时 < 0 || 小时 >= HOURS_IN_DAY) {
    const carry = Math.floor(小时 / HOURS_IN_DAY);
    小时 -= carry * HOURS_IN_DAY;
    日 += carry;
  }
  // 月 → 年
  if (月 < 1 || 月 > MONTHS_IN_YEAR) {
    const carry = Math.floor((月 - 1) / MONTHS_IN_YEAR);
    月 -= carry * MONTHS_IN_YEAR;
    年 += carry;
  }
  // 日 → 月（整月整月地搬，30 天月历不需要看闰年）
  let guard = 0;
  while (guard++ < 4800) {
    if (日 > DAYS_IN_MONTH) {
      日 -= DAYS_IN_MONTH;
      月 += 1;
      if (月 > MONTHS_IN_YEAR) {
        月 = 1;
        年 += 1;
      }
      continue;
    }
    if (日 < 1) {
      月 -= 1;
      if (月 < 1) {
        月 = MONTHS_IN_YEAR;
        年 -= 1;
      }
      if (年 < 1) {
        // 已经退到纪年之前：停在 1 年 1 月 1 日，别继续倒
        年 = 1;
        月 = 1;
        日 = 1;
        break;
      }
      日 += DAYS_IN_MONTH;
      continue;
    }
    break;
  }

  if (年 < 1) 年 = 1;
  if (月 < 1) 月 = 1;
  if (月 > MONTHS_IN_YEAR) 月 = MONTHS_IN_YEAR;

  return { 年, 月, 日, 小时, 分钟 };
}

/** 在合法时间上加减分钟（负数为回溯），走统一的进位口径 */
export function addGameTime(raw: unknown, minutes: number): GameClock {
  const base = settleGameTime(raw);
  const delta = Math.trunc(Number(minutes));
  if (!Number.isFinite(delta) || delta === 0) return base;
  return settleGameTime({ ...base, 分钟: base.分钟 + delta });
}

// -----------------------------------------------------------------------
// 显示
// -----------------------------------------------------------------------

export interface GameTimeLabels {
  前缀?: string;
  年?: string;
  月?: string;
  日?: string;
}

/**
 * `2020年2月9日 22:33`
 *
 * 时间缺失时返回空串，由调用方给各自的兜底文案，免得把 i18n 的兜底搬进纯函数。
 */
export function formatGameTimeLabel(raw: unknown, labels: GameTimeLabels = {}): string {
  if (!raw || typeof raw !== 'object') return '';
  const time = settleGameTime(raw);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${labels.前缀 ?? ''}${time.年}${labels.年 ?? '年'}${time.月}${labels.月 ?? '月'}${time.日}${labels.日 ?? '日'} ${pad(time.小时)}:${pad(time.分钟)}`;
}

/**
 * 正文条目的时间前缀：`【2020年2月9日 22:33】`
 *
 * 刻意不带 i18n：这个前缀会写进叙事历史、跟着导出成小说，历史上一直是中文，
 * 换显示语言时不该让旧正文里的前缀忽然变形。
 */
export function gameTimePrefix(raw: unknown): string {
  const label = formatGameTimeLabel(raw);
  return label ? `【${label}】` : '';
}

/** 时间前缀是否像本项目的口径（`【2020年2月9日 22:33】`；旧档的 `【仙道…】` / `【仙历…】` 也认） */
const TIME_PREFIX_RE = /^【(?:(?:仙道|仙历)\s*)?\d{1,6}年[^】]*】/;

/**
 * 把正文开头的时间前缀换成新的。
 *
 * 只认 `【X年X月X日…】`（旧档 `【仙道…】`/`【仙历…】` 也认），认不出就原样前置 ——
 * 正文里还会有【环境…】这类段落前缀，不能见着【】就替换。
 */
export function withTimePrefix(content: string, prefix: string): string {
  const text = String(content ?? '');
  if (!prefix) return text;
  if (TIME_PREFIX_RE.test(text)) return text.replace(TIME_PREFIX_RE, prefix);
  return `${prefix}${text}`;
}

/**
 * 短期记忆条目的时间前缀同步。
 *
 * 记忆写法是 `【时间 · 地点】正文`（见 `memoryPrefix`），所以只换到 `·` 之前那一截。
 * 前缀对不上的条目原样返回 —— 那是别的回合的记忆，不该被这一次改时间牵连。
 */
export function retimeMemoryEntry(text: string, oldPrefix: string, newPrefix: string): string {
  const src = String(text ?? '');
  const oldLabel = String(oldPrefix ?? '').replace(/^【|】$/g, '');
  const newLabel = String(newPrefix ?? '').replace(/^【|】$/g, '');
  if (!src.startsWith('【') || !oldLabel || !newLabel) return src;
  if (!src.startsWith(`【${oldLabel}`)) return src;
  return `【${newLabel}${src.slice(1 + oldLabel.length)}`;
}
