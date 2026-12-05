/**
 * 老预设 / 老开局方案缺字段的识别与提示文案。
 *
 * 背景：外貌 / 性格 / 开局场景这些项，是 R113 及之后才陆续补进「保存」那一侧的。
 * 玩家手里早期存的预设与方案，落盘数据里根本没有这些键，
 * 载入后自然是空的——不是载入坏了，是当初就没存。
 *
 * 这跟「玩家故意留空」必须区分开：
 *   · 字段不存在（undefined）→ 老记录，提示补填一次再存一次
 *   · 字段存在但是空串（''）→ 玩家自己选择交给 AI，不要多嘴
 */

/** 保存侧补得比较晚、老记录里可能整键缺失的字段 */
const LATE_FIELDS = [
  { key: 'appearance', label: '外貌' },
  { key: 'personality', label: '性格' },
  { key: 'openingScene', label: '开局场景' },
  { key: 'openingBackground', label: '开局背景' },
] as const;

/**
 * 返回「老记录里没有存」的字段中文名。
 * 传入的应当是**存下来的那份数据**（预设是 presetData，开局方案是 data.payload）。
 */
export function missingLateFields(source: unknown): string[] {
  if (!source || typeof source !== 'object') return LATE_FIELDS.map((f) => f.label);
  const rec = source as Record<string, unknown>;
  return LATE_FIELDS.filter((f) => rec[f.key] === undefined).map((f) => f.label);
}

/** 拼成一句给人看的话；不缺字段时返回空串 */
export function lateFieldsHint(source: unknown, subject = '这份预设'): string {
  const missing = missingLateFields(source);
  if (missing.length === 0) return '';
  return `${subject}是旧版本存的，${missing.join('、')}当初没有一起存下来；补填后重新保存一次，下次就都带上了。`;
}
