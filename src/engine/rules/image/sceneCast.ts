/**
 * 正文出场角色（「同脸」的选角层）
 *
 * 为什么要有这一层：
 *   正文插图以前只锚定主角一个人，画面上出现谁全靠模型自己编脸。
 *   要「同脸」就得先知道这一回合画面上该有谁，再把这些角色的肖像当作参考图
 *   发给渠道（NAI 的 Character Reference），模型才有脸可照。
 *
 * 这里只做纯匹配，不读存档：调用方把角色名录（名字 + 肖像 id + 外貌锚点）丢进来，
 * 这里按名字在正文里找出场，主角固定保留（正文是主角视角，即使没写名字也在画面里）。
 */

/** 正文插图最多带几张参考图：NAI 官方上限 4 张，多了会挤掉画质 */
export const SCENE_CAST_MAX = 4

export interface SceneCastCandidate {
  /** 角色名（用于在正文里找） */
  name: string
  /** 图像库里的肖像 id */
  portraitId: string
  /** 该角色的外貌锚点文字，用于提示词层兜底 */
  anchorText?: string
}

/**
 * 按名字在正文里找人。
 *
 * 规则：
 *   - 单字名不参与匹配（「雪」「云」这种字在正文里出现太频繁，会把无关的人拉进来）；
 *   - 长名字优先（「沈砚师兄」与「沈砚」同时存在时先认长的，避免重复占位）；
 *   - 结果按「先说到的」排，方便提示词里对得上画面主次。
 */
export function matchCastNames(narrative: string, names: string[], max = SCENE_CAST_MAX): string[] {
  const text = String(narrative || '')
  if (!text) return []
  const seen = new Set<string>()
  const candidates: string[] = []
  for (const raw of names) {
    const name = String(raw || '').trim()
    if (name.length < 2 || seen.has(name)) continue
    seen.add(name)
    candidates.push(name)
  }
  candidates.sort((a, b) => b.length - a.length)

  const hits: Array<{ name: string; at: number }> = []
  // 已经被长名字占掉的位置记号：短名字落在里面就不算独立出场，
  // 否则「沈砚师兄」会同时把「沈砚」也拉进来，白占一个参考图名额。
  const taken: Array<[number, number]> = []
  for (const name of candidates) {
    let from = 0
    let at = -1
    while (from <= text.length) {
      const found = text.indexOf(name, from)
      if (found < 0) break
      const end = found + name.length
      const overlaps = taken.some(([start, stop]) => found < stop && end > start)
      if (!overlaps) {
        at = found
        break
      }
      from = found + 1
    }
    if (at >= 0) {
      taken.push([at, at + name.length])
      hits.push({ name, at })
    }
  }
  return hits
    .sort((a, b) => a.at - b.at || b.name.length - a.name.length)
    .slice(0, Math.max(0, max))
    .map((hit) => hit.name)
}

/**
 * 选出这一回合要带参考图的角色。
 *
 * @param always 主角名：不论正文有没有提到都放第一个（没有肖像时调用方不会传进来）
 */
export function pickSceneCast(
  narrative: string,
  candidates: SceneCastCandidate[],
  options: { max?: number; always?: string } = {},
): SceneCastCandidate[] {
  const max = Math.max(1, Math.min(SCENE_CAST_MAX, options.max || SCENE_CAST_MAX))
  const usable = candidates.filter((c) => c && c.name && c.portraitId)
  const out: SceneCastCandidate[] = []

  const alwaysName = String(options.always || '').trim()
  if (alwaysName) {
    const lead = usable.find((c) => c.name === alwaysName)
    if (lead) out.push(lead)
  }
  if (out.length >= max) return out

  const rest = usable.filter((c) => !out.some((kept) => kept.portraitId === c.portraitId && kept.name === c.name))
  const names = matchCastNames(narrative, rest.map((c) => c.name), max - out.length)
  for (const name of names) {
    const hit = rest.find((c) => c.name === name)
    if (hit && !out.some((kept) => kept.portraitId === hit.portraitId)) out.push(hit)
    if (out.length >= max) break
  }
  return out
}

/** 面板与日志用：一句话说清这张图带了谁的脸 */
export function describeSceneCast(cast: SceneCastCandidate[]): string {
  if (!cast.length) return '无参考肖像'
  return `参考肖像：${cast.map((c) => c.name).join('、')}`
}
