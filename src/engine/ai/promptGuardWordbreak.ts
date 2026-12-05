/**
 * 破词装甲 · 引擎（原生移植 4A v4.3.2 的核心机制）
 *
 * 原插件在酒馆里靠劫持 `window.parent.fetch` 工作，依赖
 * `SillyTavern.getContext()` / `getRequestHeaders()` / 酒馆 DOM。本项目没有这些东西，
 * 但它真正起作用的三件事都是**纯字符串变换**，与宿主无关，可以原位搬过来：
 *
 *   1. 出站打断（breakWords）：把外审红线词切成 `迷-奸` / `rap-e`。
 *      用半角连字符而不是零宽字符 —— 很多反代网关转发前会剥离零宽字符，
 *      剥完就还原成明文，反而更显眼；连字符不会被清洗。
 *   2. 入站还原（restoreWords）：把打断形态逐条还原回原词。
 *      与打断表严格对称，且**只匹配自己造出来的形态**，不碰 UTF-8、e-mail、
 *      non-linear 这类文本里本来就有的连字符。
 *   3. 流式还原（WordRestorer）：SSE 是一包一包来的，`肉-` 和 `棒` 常常落在
 *      不同分片里。只做「整包还原」的话，玩家会看着正文里冒出 `肉-棒`，
 *      直到最后一刻才跳回原样。这里在尾部留一小段缓冲，等词补全了再吐给前端。
 *
 * 不做的事（避免与项目里已有的实现重复）：
 *   · 零宽字符清理 → promptGuard.guardResponseText 已在做，这里不再插一手；
 *   · 抗截断 / 心跳 / 字节上限 → streamGuard.ts 已原生实现；
 *   · 注音符号还原 → 4A 净化版里该表已被清空，无内容可搬。
 */

import {
  BREAK_CONTEXTUAL_PAIRS,
  BREAK_CORE_PAIRS,
  CONTEXT_MARKER_RX,
  GATEWAY_RULES,
  UNMASK_RULES
} from '@/engine/settle/guardTables'

// ───────────────────────── 玩家自定义词表 ─────────────────────────

const USER_PAIRS_KEY = 'xian:prompt-guard:breakwords:v1'

/** 一行一个词，行内用 `原词=打断形态` 指定形态；只写原词时自动在第 1、2 字之间插连字符 */
export function readUserPairs(): Array<[string, string]> {
  try {
    const raw = localStorage.getItem(USER_PAIRS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((row): [string, string] | null => {
        if (Array.isArray(row) && typeof row[0] === 'string' && row[0].trim()) {
          const from = row[0].trim()
          const to = typeof row[1] === 'string' && row[1].trim() ? row[1].trim() : defaultBreak(from)
          return [from, to]
        }
        return null
      })
      .filter((x): x is [string, string] => !!x)
      .slice(0, 2000)
  } catch {
    return []
  }
}

export function writeUserPairs(pairs: Array<[string, string]>): Array<[string, string]> {
  const next = (Array.isArray(pairs) ? pairs : [])
    .filter((p): p is [string, string] => Array.isArray(p) && typeof p[0] === 'string' && !!p[0].trim())
    .map((p) => [p[0].trim(), (p[1] || defaultBreak(p[0])).trim()] as [string, string])
    .slice(0, 2000)
  try {
    localStorage.setItem(USER_PAIRS_KEY, JSON.stringify(next))
  } catch {
    /* 隐私模式写不进去，只在本次生效 */
  }
  invalidatePairCache()
  return next
}

/** 默认打断形态：第 1 个字符后插连字符（`肉棒` → `肉-棒`） */
function defaultBreak(word: string): string {
  if (word.length <= 1) return word
  return `${word.slice(0, 1)}-${word.slice(1)}`
}

// ───────────────────────── 正则构建与缓存 ─────────────────────────

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

let breakRx: RegExp | null = null
let restoreRx: RegExp | null = null
let breakMap = new Map<string, string>()
let restoreMap = new Map<string, string>()
let cacheKey = ''

const cacheStamp = (): string => {
  try {
    return `${USER_PAIRS_KEY}:${localStorage.getItem(USER_PAIRS_KEY)?.length ?? 0}`
  } catch {
    // Node / 测试环境没有 localStorage：退回只认内置表
    return USER_PAIRS_KEY
  }
}

/** 词表或自定义项变化后调用；不调用也不会出错，只是下一次重建 */
export function invalidatePairCache(): void {
  breakRx = null
  restoreRx = null
  breakMap = new Map()
  restoreMap = new Map()
  cacheKey = ''
}

function buildPairRegexes(): void {
  const stamp = cacheStamp()
  if (breakRx && restoreRx && stamp === cacheKey) return

  const custom = readUserPairs()
  // 出站只认「常驻词」：语境跨界词由 breakWords 按语境单独处理，
  // 不能混进主表，否则 breakContextual 开关就形同虚设。
  const breakSource: Array<[string, string]> = [...custom, ...BREAK_CORE_PAIRS]
  // 入站要认全部：语境词一旦被打断，回包同样得还原
  const restoreSource: Array<[string, string]> = [...custom, ...BREAK_CORE_PAIRS, ...BREAK_CONTEXTUAL_PAIRS]

  const dedupeBy = (pairs: Array<[string, string]>, keyIndex: 0 | 1): Array<[string, string]> => {
    const seen = new Set<string>()
    return pairs.filter((pair) => {
      const key = pair[keyIndex]
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  const breakPairs = dedupeBy(breakSource, 0) // 自定义优先，同名覆盖内置
  // 打断：长词优先，否则「高潮」会先把「性高潮」拆掉一半
  const breakAlts = [...breakPairs].sort((a, b) => b[0].length - a[0].length).map(([from]) => escapeRx(from))
  breakRx = breakAlts.length ? new RegExp(breakAlts.join('|'), 'g') : null
  breakMap = new Map(breakPairs.map(([from, to]) => [from, to]))

  // 还原：同样长形态优先，否则 `高-潮` 会先把 `性-高-潮` 拆成 `性-高潮`
  const restorePairs = dedupeBy(restoreSource, 1)
  const restoreEntries = restorePairs
    .map(([from, to]) => ({ broken: to, original: from }))
    .sort((a, b) => b.broken.length - a.broken.length)
  restoreMap = new Map(restoreEntries.map((e) => [e.broken, e.original]))
  const restoreAlts = restoreEntries.map((e) => escapeRx(e.broken))
  restoreRx = restoreAlts.length ? new RegExp(restoreAlts.join('|'), 'g') : null

  cacheKey = stamp
}

// ───────────────────────── 出站：打断 ─────────────────────────

export interface BreakOptions {
  /** 是否连带处理「语境跨界词」（吞咽 / 含着 / 湿透 这类日常词），默认 true */
  contextual?: boolean
  /** 只处理标签外的纯文本，默认 true；关掉会误伤 XML 标签名 */
  skipTags?: boolean
}

export interface BreakResult {
  text: string
  /** 被改写的词数（含正则规则命中的段数） */
  hits: number
}

/** 标签外文本才处理：`<konatan_planning>` 这类标签名不能被切开 */
const TAG_SPLIT_RX = /(<[^>]*>)/g

function mapOutsideTags(text: string, fn: (chunk: string) => { text: string; hits: number }): BreakResult {
  const segs = text.split(TAG_SPLIT_RX)
  let hits = 0
  for (let i = 0; i < segs.length; i += 2) {
    const seg = segs[i]
    if (!seg) continue
    const r = fn(seg)
    if (r.text !== seg) {
      segs[i] = r.text
      hits += r.hits
    }
  }
  return { text: segs.join(''), hits }
}

/**
 * 出站打断。纯函数，可反复调用（对已打断的文本再跑一次不会叠加，
 * 因为打断后的形态不再匹配原词）。
 */
export function breakWords(text: string, opts: BreakOptions = {}): BreakResult {
  if (!text || typeof text !== 'string') return { text, hits: 0 }
  buildPairRegexes()
  const useContextual = opts.contextual !== false
  const skipTags = opts.skipTags !== false

  const apply = (chunk: string): BreakResult => {
    let out = chunk
    let hits = 0

    // 1) 外审红线词：正则规则（酒馆原版逐条照搬）
    for (const [pattern, replacement] of GATEWAY_RULES) {
      const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
      const rx = new RegExp(pattern.source, flags)
      const before = out
      out = out.replace(rx, replacement)
      if (out !== before) hits += 1
    }

    // 2) 词表打断：一次扫描，长词优先
    const rx = breakRx
    if (rx && breakMap.size) {
      const before = out
      out = out.replace(rx, (m) => breakMap.get(m) ?? m)
      if (out !== before) hits += 1
    }

    // 3) 语境跨界词：只有整段确实在写 R18 时才处理，避免污染日常文风
    if (useContextual && CONTEXT_MARKER_RX.test(chunk)) {
      // 长词优先，避免短词先切把长词拆散
      const ctxPairs = [...BREAK_CONTEXTUAL_PAIRS].sort((a, b) => b[0].length - a[0].length)
      for (const [from, to] of ctxPairs) {
        if (out.includes(from)) {
          out = out.split(from).join(to)
          hits += 1
        }
      }
    }

    return { text: out, hits }
  }

  return skipTags ? mapOutsideTags(text, apply) : apply(text)
}

// ───────────────────────── 入站：还原 ─────────────────────────

/**
 * 入站还原：只匹配本模块造出来的打断形态，逐条对称还原。
 *
 * 幂等：对已经还原过的文本再跑一次不会有变化。
 */
export function restoreWords(text: string): string {
  if (!text || typeof text !== 'string' || !text.includes('-')) return text
  buildPairRegexes()
  let out = text

  // 1) 词表形态（长形态优先，见 buildPairRegexes 里的排序理由）
  if (restoreRx && restoreMap.size) {
    restoreRx.lastIndex = 0
    out = out.replace(restoreRx, (m) => restoreMap.get(m) ?? m)
  }

  // 2) 红线词正则形态
  for (const [pattern, replacement] of UNMASK_RULES) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
    const rx = new RegExp(pattern.source, flags)
    out = out.replace(rx, replacement)
  }

  return out
}

// ───────────────────────── 流式还原 ─────────────────────────

/** 尾部缓冲最多留这么长（要能覆盖 `sex-ual slavery` 这种长形态） */
const MAX_HOLD = 24
/** 连字符左侧再多留几个字，保证左侧词根也在缓冲里（`前列-腺` 的 `前列`） */
const LEFT_MARGIN = 8

/**
 * 流式还原器。
 *
 * 用法：
 *   const restorer = new WordRestorer()
 *   restorer.feed(chunk)  // 返回可以立刻显示的文本（可能为空串）
 *   restorer.flush()      // 流结束时把缓冲里剩的吐出来
 *
 * 两条留尾规则，缺一不可：
 *   A. 尾部有连字符：右侧不含标点换行且整体不长于 MAX_HOLD → 从连字符左侧
 *      LEFT_MARGIN 处整段暂存。这是「`肉-` 与 `棒` 落在不同分片」的主场景。
 *   B. 尾部是连续词字符：留 LEAVE_TAIL 个字暂存。因为分片可能正好切在
 *      「她低声呻 | -吟」中间 —— 前一片的尾巴是左半词，已经吐出去就再也
 *      配不上后半段，连字符会永久留在正文里。
 *   B 会让最后几个字延迟一包显示（毫秒级），换来的是正文里绝不会闪出连字符。
 */
export class WordRestorer {
  private carry = ''

  feed(chunk: string): string {
    if (!chunk) return ''
    let buf = this.carry + chunk
    this.carry = ''

    let holdFrom = buf.length

    // A. 尾部连字符
    const idx = buf.lastIndexOf('-')
    if (idx >= 0) {
      const tail = buf.slice(idx + 1)
      const tailLooksPartial = buf.length - idx <= MAX_HOLD && !/[\s。，、！？；：""''（）()[\]{}<>|\n\r]/.test(tail)
      if (tailLooksPartial) holdFrom = Math.max(0, idx - LEFT_MARGIN)
    }

    // B. 尾部词字符
    const wordTail = /[0-9A-Za-z\u3400-\u9fff]{1,4}$/.exec(buf)
    if (wordTail) holdFrom = Math.min(holdFrom, buf.length - wordTail[0].length)

    if (holdFrom < buf.length) {
      this.carry = buf.slice(holdFrom)
      buf = buf.slice(0, holdFrom)
    }

    return buf ? restoreWords(buf) : ''
  }

  /** 流结束：把缓冲吐干净（宁可留一个没配对的连字符，也不能丢字） */
  flush(): string {
    if (!this.carry) return ''
    const rest = restoreWords(this.carry)
    this.carry = ''
    return rest
  }

  get pending(): string {
    return this.carry
  }

  reset(): void {
    this.carry = ''
  }
}
