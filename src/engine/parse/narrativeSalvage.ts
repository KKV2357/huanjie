/**
 * 正文抢救（narrative salvage）
 *
 * 背景（用户 2026-11-21 反馈）：
 * 「我刚刚明明看到正文已经流式生成了，为什么又被吞了？」
 *
 * 现场是这么丢的：正文一块一块流到屏幕上 → 收尾时上游断流 / 取消 / 整包解析不出 JSON
 * → 上层判定本回合失败 → 清空流式缓冲、把界面上的正文一起抹掉 → 玩家白等一场。
 * 而那段文字其实**已经完整地存在于前端缓冲里**，只是没人去取。
 *
 * 这里只做一件事：从「手上任何可得的原文」里挑出一段可以当正文提交的文字。
 * 优先级刻意与界面一致 —— 玩家看到的是什么，收下来的就是什么：
 *   1. 结构化响应里的 text（最干净，但可能被 JSON 外壳包住）
 *   2. 前端流式原始缓冲（含被截断的 JSON 外壳，剥壳后取正文）
 *
 * 宁可交一段结尾略断的正文，也不交空白：正文是玩家等了几分钟的东西，
 * 状态数值可以下回合补，正文丢了就找不回来。
 */

/**
 * 注意：正文提取**不复用** textSanitizer 的实现。
 * 那个模块为了流式渲染拉进了整个 API 供应商表与图标资源，做纯函数测试代价太大；
 * 这里只针对「从 JSON / 半截 JSON 里取正文」这一件事写最小实现，
 * 策略与界面保持一致：完整 JSON → 逐字段手工扫描（截断也能取）→ 整段当正文。
 */
const NARRATIVE_KEYS = ['text', '叙事文本', 'narrative', 'narrative_text', '正文', 'story']

function unescapeJsonString(value: string): string {
  return value
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/)
  const body = (fenced?.[1] ?? trimmed).trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  const candidates = [body, start >= 0 && end > start ? body.slice(start, end + 1) : '']
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
    } catch {
      /* 解析不了就走下面的手工扫描 */
    }
  }
  return null
}

/** 从原文里取正文：完整 JSON → 半截 JSON 手工扫描 → 整段当正文 */
function extractNarrative(raw: string): string {
  if (!raw) return ''
  const text = String(raw)
  const parsed = parseJsonLoose(text)
  if (parsed) {
    for (const key of NARRATIVE_KEYS) {
      const value = parsed[key]
      if (typeof value === 'string' && value.trim()) return value
    }
  }

  // 半截 JSON（流式被掐断）：字段值可能已经写完整，只是一直没等到闭合引号
  for (const key of NARRATIVE_KEYS) {
    const match = new RegExp(`"${key}"\\s*:\\s*"`).exec(text)
    if (!match) continue
    let i = match.index + match[0].length
    let collected = ''
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\\') {
        collected += text.slice(i, i + 2)
        i += 2
        continue
      }
      if (ch === '"') break
      collected += ch
      i += 1
    }
    const unescaped = unescapeJsonString(collected).trim()
    if (unescaped) return unescaped
  }

  // 不是 JSON 外壳 → 整段就是正文
  const trimmed = text.trim()
  if (!trimmed || /^[{\[]/.test(trimmed) || trimmed.startsWith('```')) return ''
  return trimmed
}

/** 值得抢救的最短正文：再短多半是残句、拒答或半截 JSON */
export const SALVAGE_MIN_CHARS = 60

export type SalvageSource = 'response' | 'stream' | 'none'

export interface SalvageResult {
  text: string
  source: SalvageSource
  /** 结尾不像句末（被截断），仍可提交，只是要告知玩家 */
  truncated: boolean
  /** 一句话说明，进日志用 */
  reason: string
}

/** 失败占位符，别把「（AI生成失败）」当正文收下 */
const FAILURE_PLACEHOLDERS = ['（AI生成失败）', '(AI生成失败)', '（AI 生成失败）']

/** 模型拒答 / 免责声明的典型开头，收下来会让后续回合顺着拒答往下编 */
const REFUSAL_PATTERNS = [
  /^(?:抱歉|对不起|很抱歉)[，,]/,
  /^(?:我|作为(?:一个)?(?:AI|人工智能|语言模型))/,
  /(?:无法|不能|不便)(?:为你|为您)?(?:生成|提供|创作|继续)/,
  /(?:违反|不符合)(?:了)?(?:相关|有关)?(?:政策|规定|准则|使用条款)/,
]

/** 句末标点：结尾是这些之一就认为正文写完了 */
const SENTENCE_END = /[。！？…」』"'）)】》〉~～—]$/

/** 去掉代码围栏、thinking 标签等外壳，只留文本 */
function peelShell(raw: string): string {
  return String(raw || '')
    .replace(/<think[^>]*>[\s\S]*?<\/think[^>]*>/gi, '')
    .replace(/<\/?think[^>]*>/gi, '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim()
}

/** 看起来是 JSON / 半截 JSON 外壳，不是纯叙事 */
export function looksLikeJsonShell(text: string): boolean {
  const t = peelShell(text)
  if (!t) return false
  if (/^\{\s*"/.test(t)) return true
  if (/^\[\s*[\{"]/.test(t)) return true
  return /^\{\s*"(?:text|叙事文本|narrative|正文)"/i.test(t)
}

/** 是不是一句拒答 */
export function looksLikeRefusalText(text: string): boolean {
  const t = peelShell(text)
  if (!t) return false
  return REFUSAL_PATTERNS.some((re) => re.test(t))
}

/**
 * 这段文字能不能当正文提交。
 * 返回空串表示可以；返回非空表示拒绝理由。
 */
export function rejectReasonOf(text: string, minChars: number = SALVAGE_MIN_CHARS): string {
  const t = peelShell(text)
  if (!t) return '正文为空'
  if (FAILURE_PLACEHOLDERS.some((p) => t === p || t.startsWith(p))) return '正文是失败占位符'
  if (looksLikeRefusalText(t)) return '正文看起来是拒答 / 免责声明'
  if (looksLikeJsonShell(t)) return '正文看起来是半截 JSON，不是叙事'
  if (t.length < minChars) return `正文只有 ${t.length} 字（<${minChars}），像残片`
  return ''
}

/** 从单个来源提取正文候选 */
function pickFrom(raw: string | undefined): string {
  if (!raw) return ''
  return extractNarrative(String(raw)).trim()
}

/**
 * 挑一段可提交的正文。
 * 两个来源都试，先看结构化 text，再退回流式缓冲；都不可用时返回 `source: 'none'`。
 */
export function salvageNarrative(input: {
  fromResponse?: string
  fromStream?: string
  minChars?: number
}): SalvageResult {
  const minChars = Number.isFinite(input.minChars as number) ? Number(input.minChars) : SALVAGE_MIN_CHARS
  const candidates: Array<{ source: Exclude<SalvageSource, 'none'>; raw?: string }> = [
    { source: 'response', raw: input.fromResponse },
    { source: 'stream', raw: input.fromStream },
  ]

  const rejected: string[] = []
  for (const candidate of candidates) {
    const text = peelShell(pickFrom(candidate.raw))
    if (!text) continue
    const reason = rejectReasonOf(text, minChars)
    if (reason) {
      rejected.push(`${candidate.source}: ${reason}`)
      continue
    }
    const stripped = text.replace(/^【.*?】\s*/, '').trim()
    const finalText = stripped || text
    return {
      text: finalText,
      source: candidate.source,
      truncated: !SENTENCE_END.test(finalText),
      reason: `取自${candidate.source === 'response' ? '结构化响应' : '流式缓冲'}，${finalText.length} 字`,
    }
  }

  return {
    text: '',
    source: 'none',
    truncated: false,
    reason: rejected.length ? rejected.join('；') : '两个来源都没有正文',
  }
}
