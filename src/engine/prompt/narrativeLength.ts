/**
 * 正文字数（篇幅）设置 —— 2026-12-04
 *
 * 背景：项目本体没有「每回合写多长」的硬规则，实际长度要么靠预设自带的
 * 「字数要求」条目（导入的 ST 预设常见 1200–2000 字），要么靠模型自己估。
 * 玩家要能自己定，于是把这一项做成设置项：只给上限 / 下限两个输入框，
 * 填了就优先于预设里的字数规定，两个都留空就什么都不发。
 *
 * 存进 `dad_game_settings.narrativeLength`；纯函数层拼提示词时拿不到 Vue 上下文，
 * 所以另留一份内存快照（设置改动时刷新）。
 */

const STORAGE_KEY = 'dad_game_settings';

export interface NarrativeLengthSetting {
  /** 下限，0 表示不限 */
  min: number;
  /** 上限，0 表示不限 */
  max: number;
}

export const NARRATIVE_LENGTH_LIMIT = 6000;
/** 两个框都留空：不额外规定字数 */
export const DEFAULT_NARRATIVE_LENGTH: NarrativeLengthSetting = { min: 0, max: 0 };

const clampInt = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(NARRATIVE_LENGTH_LIMIT, Math.round(n));
};

/**
 * 归一化：负数/空值当「不限」，超过 6000 夹住；
 * 两个都填且写反了自动对调，免得一保存就变成空区间。
 * 兼容旧结构（曾经有过 精简/标准/详尽/custom 档位）。
 */
export function normalizeNarrativeLength(raw: unknown): NarrativeLengthSetting {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const legacyMode = typeof src.mode === 'string' ? src.mode : '';
  const legacy: Record<string, NarrativeLengthSetting> = {
    preset: { min: 0, max: 0 },
    short: { min: 400, max: 700 },
    standard: { min: 800, max: 1200 },
    detailed: { min: 1200, max: 2000 },
  };
  let min = clampInt(src.min);
  let max = clampInt(src.max);
  if (legacyMode && legacyMode !== 'custom' && !min && !max && legacy[legacyMode]) {
    ({ min, max } = legacy[legacyMode]);
  }
  if (min && max && min > max) [min, max] = [max, min];
  return { min, max };
}

/** 内存快照：设置页改动立刻生效，不用等 400ms 落盘 */
let runtimeSnapshot: NarrativeLengthSetting | null = null;

export function setNarrativeLength(setting: NarrativeLengthSetting): void {
  runtimeSnapshot = normalizeNarrativeLength(setting);
}

export function readNarrativeLength(): NarrativeLengthSetting {
  if (runtimeSnapshot) return runtimeSnapshot;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return normalizeNarrativeLength(raw?.narrativeLength);
  } catch {
    return { ...DEFAULT_NARRATIVE_LENGTH };
  }
}

/** 当前生效的区间；两个框都空时返回 null（不发规则） */
export function effectiveNarrativeLength(
  setting: NarrativeLengthSetting = readNarrativeLength(),
): { min: number; max: number } | null {
  const { min, max } = normalizeNarrativeLength(setting);
  if (!min && !max) return null;
  return { min, max };
}

/**
 * 拼进提示词的篇幅规则；两个框都空时返回空串。
 *
 * 优先级要在措辞里写死：预设正文是后注入的，模型按最近读到的内容办事，
 * 只说「建议 1200 字」会被预设的「字数要求」压掉。
 */
export function narrativeLengthRule(setting: NarrativeLengthSetting = readNarrativeLength()): string {
  const range = effectiveNarrativeLength(setting);
  if (!range) return '';
  const { min, max } = range;
  const span = min && max ? `${min}–${max} 个中文字` : max ? `不超过 ${max} 个中文字` : `不少于 ${min} 个中文字`;
  return [
    '【本局正文篇幅 · 设定项】',
    `每回合 text 正文控制在${span}（只数汉字，不含标点、空白与任何指令、JSON、选项）。`,
    '这一条优先于预设、文风、世界观段落里的任何字数规定；两者不一致时以本段为准。',
    '按情节需要分配：该细写的细写，不注水凑字；也别把一句对白拆成十段。',
    '只有玩家当回合明确要求（如「写短一点」「这段写长些」）时才可偏离，且只偏这一回合。',
  ].join('\n');
}
