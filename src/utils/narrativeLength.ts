/**
 * 正文字数（篇幅）设置 —— 2026-12-04
 *
 * 背景：项目本体一直没有「每回合写多长」的硬规则，实际长度要么靠预设自带的
 * 「字数要求」条目（导入的 ST 预设里常见 1200-2000 字），要么靠模型自己估。
 * 玩家想自己定，于是把这一项做成设置项，并且**优先于预设里的字数要求** ——
 * 否则预设一覆盖，设置就又成了摆设。
 *
 * 存进 `dad_game_settings.narrativeLength`，与其它游戏设置同一份存储；
 * 纯函数层的提示词拼装拿不到 Vue 上下文，所以额外留一份内存快照（写设置时刷新）。
 */

const STORAGE_KEY = 'dad_game_settings';

export type NarrativeLengthMode = 'preset' | 'short' | 'standard' | 'detailed' | 'custom';

export interface NarrativeLengthSetting {
  mode: NarrativeLengthMode;
  /** mode = custom 时生效；其余档位用预设值 */
  min: number;
  max: number;
}

export interface NarrativeLengthPreset {
  mode: Exclude<NarrativeLengthMode, 'preset' | 'custom'>;
  label: string;
  desc: string;
  min: number;
  max: number;
}

export const NARRATIVE_LENGTH_PRESETS: NarrativeLengthPreset[] = [
  { mode: 'short', label: '精简', desc: '每回合 400–700 字，节奏快', min: 400, max: 700 },
  { mode: 'standard', label: '标准', desc: '每回合 800–1200 字', min: 800, max: 1200 },
  { mode: 'detailed', label: '详尽', desc: '每回合 1200–2000 字，细节足', min: 1200, max: 2000 },
];

export const NARRATIVE_LENGTH_MIN = 100;
export const NARRATIVE_LENGTH_MAX = 6000;

/** 默认跟随预设：不动预设自己的字数条目，也不额外加限制 */
export const DEFAULT_NARRATIVE_LENGTH: NarrativeLengthSetting = {
  mode: 'preset',
  min: 1200,
  max: 2000,
};

const clampInt = (v: unknown, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(NARRATIVE_LENGTH_MIN, Math.min(NARRATIVE_LENGTH_MAX, Math.round(n)));
};

const isMode = (v: unknown): v is NarrativeLengthMode =>
  v === 'preset' || v === 'short' || v === 'standard' || v === 'detailed' || v === 'custom';

/** 归一化：未知档位回落「跟随预设」，自定义时保证 min ≤ max */
export function normalizeNarrativeLength(raw: unknown): NarrativeLengthSetting {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const mode = isMode(src.mode) ? src.mode : DEFAULT_NARRATIVE_LENGTH.mode;
  const min = clampInt(src.min, DEFAULT_NARRATIVE_LENGTH.min);
  const max = clampInt(src.max, DEFAULT_NARRATIVE_LENGTH.max);
  return { mode, min: Math.min(min, max), max: Math.max(min, max) };
}

/** 内存快照：设置页改动立刻生效，不用等 400ms 的落盘 */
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

/** 当前档位实际生效的字数区间；「跟随预设」返回 null */
export function effectiveNarrativeLength(
  setting: NarrativeLengthSetting = readNarrativeLength(),
): { min: number; max: number } | null {
  if (setting.mode === 'preset') return null;
  if (setting.mode === 'custom') return { min: setting.min, max: setting.max };
  const preset = NARRATIVE_LENGTH_PRESETS.find((p) => p.mode === setting.mode);
  return preset ? { min: preset.min, max: preset.max } : null;
}

/**
 * 拼进提示词的字数规则；「跟随预设」时返回空串（整段不发）。
 *
 * 措辞上要把优先级写死：预设正文是后注入的，模型按最近读到的内容办事，
 * 只写「建议 1200 字」会被预设的「字数要求」压掉。
 */
export function narrativeLengthRule(setting: NarrativeLengthSetting = readNarrativeLength()): string {
  const range = effectiveNarrativeLength(setting);
  if (!range) return '';
  return [
    '【本局正文篇幅 · 设定项】',
    `每回合 text 正文控制在 ${range.min}–${range.max} 个中文字（只数汉字，不含标点、空白与任何指令、JSON、选项）。`,
    `这一条优先于预设、文风、世界观段落里的任何字数规定；两者不一致时以本段为准。`,
    `按情节需要分配：该细写的细写，不注水凑字；接近 ${range.max} 字就收束，别把一句对白拆成十段。`,
    '只有玩家当回合明确要求（如「写短一点」「这段写长些」）时才可偏离，且只偏这一回合。',
  ].join('\n');
}
