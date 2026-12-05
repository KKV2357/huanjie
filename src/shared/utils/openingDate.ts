/**
 * 开局年月日：输入解析与夹取。
 *
 * 之所以单独抽出来：输入框以前是 `type="number"` + 每次 input 立刻夹取，
 * 清空输入框的瞬间被写回 1，再接一个 3 就变成「13」→ 夹成 12，玩家永远输不进 3~9 的月份。
 * 现在输入过程只过滤非数字（`digitsOnly`），只在失焦时收口（`clampOpeningPart` / `clampOpeningDate`）。
 */

export const OPENING_YEAR_MIN = 1
export const OPENING_YEAR_MAX = 99999
export const OPENING_MONTH_MIN = 1
export const OPENING_MONTH_MAX = 12
export const OPENING_DAY_MIN = 1
export const OPENING_DAY_MAX = 30

export type OpeningPart = 'year' | 'month' | 'day'
export interface OpeningDate {
  年: number
  月: number
  日: number
}

const RANGE: Record<OpeningPart, [number, number]> = {
  year: [OPENING_YEAR_MIN, OPENING_YEAR_MAX],
  month: [OPENING_MONTH_MIN, OPENING_MONTH_MAX],
  day: [OPENING_DAY_MIN, OPENING_DAY_MAX],
}

/** 只保留数字：粘贴「1,000」「1000 年」也能救回来 */
export function digitsOnly(raw: unknown): string {
  return String(raw ?? '').replace(/[^\d]/g, '')
}

/**
 * 边打字边用：只判断「这一段能不能马上写回 store」。
 * 空串、越界（比如刚敲到 1 位还想再敲）一律返回 null，不动 store，也不改输入框。
 */
export function openingPartInRange(part: OpeningPart, raw: unknown): number | null {
  const digits = digitsOnly(raw)
  if (!digits) return null
  const n = Math.floor(Number(digits))
  if (!Number.isFinite(n)) return null
  const [min, max] = RANGE[part]
  return n >= min && n <= max ? n : null
}

/** 失焦收口：空值 / 非数字给 fallback，越界夹回区间 */
export function clampOpeningPart(part: OpeningPart, raw: unknown, fallback: number): number {
  const digits = digitsOnly(raw)
  const n = Math.floor(Number(digits))
  if (!digits || !Number.isFinite(n)) return fallback
  const [min, max] = RANGE[part]
  return Math.min(max, Math.max(min, n))
}

/** 整组夹取：外部（年龄、境界、读档）改动后回填用 */
export function clampOpeningDate(input: Partial<OpeningDate> | null | undefined): OpeningDate {
  const src = input ?? {}
  return {
    年: clampOpeningPart('year', src.年, OPENING_YEAR_MIN),
    月: clampOpeningPart('month', src.月, 1),
    日: clampOpeningPart('day', src.日, 1),
  }
}
