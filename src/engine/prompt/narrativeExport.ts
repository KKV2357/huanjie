/**
 * 正文导出
 *
 * 把叙事历史按发生顺序导成可阅读的文件，两种模式都保留用户输入与 AI 正文：
 *   - txt  ：纯文本小说稿，用户输入写成「我说：「…」」与正文交替，无标题、时间戳
 *   - html ：单文件阅读版，保留每回合用户输入与 AI 正文，样式内嵌、可打印
 *
 * 只导出、不导入：正文是可读成品，不是可回灌的存档结构。
 */
import type { GameMessage } from '@/schema/game'
import { saveBlobToDevice } from '@/platform/storage/backupService'
import { dialogueQuotePair, normalizeDialogueQuotes } from '@/engine/parse/dialogueQuotes'
import { getDialogueQuoteStyle } from '@/engine/prompt/dialogueQuotePref'
import { stripNarrativePrefix } from '@/engine/prompt/narrativePrefix'

export type NarrativeFormat = 'txt' | 'html'

export interface NarrativeExportMeta {
  characterName: string
  worldName: string
}

/** 归一化后的一条记录 */
interface Turn {
  role: 'user' | 'ai'
  text: string
  time: string
}

const pad = (n: number) => String(n).padStart(2, '0')

export function exportStamp(): string {
  const d = new Date()
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
}

function timeLabel(raw: string): string {
  const text = String(raw || '').trim().replace(/^仙道\s*/, '')
  if (!text) return ''
  // 已是「2026-11-11 15:30」这类格式就直接用，避免再套一层
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.replace('T', ' ').slice(0, 16)
  return text
}

/**
 * 只保留「用户的输入」与「AI 的正文」。
 * system / 内部消息不进正文，避免把提示词和状态日志混进成品。
 */
export function collectTurns(history: GameMessage[] | null | undefined): Turn[] {
  const list = Array.isArray(history) ? history : []
  const quoteStyle = getDialogueQuoteStyle()
  const turns: Turn[] = []
  for (const entry of list) {
    const type = String((entry as any)?.type || 'ai')
    const role: 'user' | 'ai' | null =
      type === 'user' || type === 'player' ? 'user' : type === 'system' ? null : 'ai'
    if (!role) continue
    // [对话引号] 成品里的引号也要跟设置一致：老存档可能两种混着写，
    // 导出前统一一次，免得交出去的小说稿一半「」一半 “”。
    // [正文前缀] 叙事条目开头常有【时间 · 地点】【环境…】这类标记，旧档还带「仙道」。
    // 界面向来会剥掉，导出也要剥 —— 否则成品小说每回合都顶着一行元信息。
    const text = stripNarrativePrefix(
      normalizeDialogueQuotes(String((entry as any)?.content || '').trim(), quoteStyle),
    )
    if (!text) continue
    // 叙事历史通常只存 AI 正文，玩家输入挂在同一条的 playerInput 上；
    // 导出时先补一条「你」，再输出正文。已有显式 user 消息时按文本去重。
    const playerInput = normalizeDialogueQuotes(String((entry as any)?.playerInput || '').trim(), quoteStyle)
    if (role === 'ai' && playerInput && turns[turns.length - 1]?.text !== playerInput) {
      turns.push({ role: 'user', text: playerInput, time: '' })
    }
    turns.push({ role, text, time: timeLabel(String((entry as any)?.time || '')) })
  }
  return turns
}

/** 玩家输入那一行：外层引号跟着设置走，别在成品里塞另一种 */
function spokenLine(text: string): string {
  const pair = dialogueQuotePair(getDialogueQuoteStyle())
  return `我说：${pair.open}${text.trim()}${pair.close}`
}

/**
 * 小说稿 TXT：用户输入与 AI 正文按发生顺序交替排布。
 * 输入写成「我说：「…」」（外层引号跟设置里的对话引号口径一致），
 * 不带标题、时间、分隔符，可直接当小说稿复制或导入写作软件；meta 仅为兼容旧调用保留。
 */
export function buildNarrativeTxt(turns: Turn[], _meta?: NarrativeExportMeta): string {
  const body = turns
    .map((t) => (t.role === 'user' ? spokenLine(t.text) : t.text.trim()))
    .filter(Boolean)
    .join('\n\n')
  return body ? `${body}\n` : ''
}

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** 单文件阅读版：样式全内嵌，双击即可打开 */
export function buildNarrativeHtml(turns: Turn[], meta: NarrativeExportMeta): string {
  const userCount = turns.filter((t) => t.role === 'user').length
  const exportedAt = new Date().toLocaleString('zh-CN')
  const body = turns
    .map((turn) => {
      const time = turn.time ? `<span class="time">${escapeHtml(turn.time)}</span>` : ''
      if (turn.role === 'user') {
        return `<section class="turn user">
  <div class="tag">你${time}</div>
  <div class="text">${escapeHtml(turn.text)}</div>
</section>`
      }
      return `<section class="turn ai">
  ${time ? `<div class="tag">${time}</div>` : ''}
  <div class="text">${escapeHtml(turn.text)}</div>
</section>`
    })
    .join('\n')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(meta.characterName)} · 修仙历程</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: max(20px, env(safe-area-inset-top)) 18px max(40px, env(safe-area-inset-bottom));
    background: #f7f4ee;
    color: #2f2a24;
    font-family: "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", serif;
    font-size: 17px;
    line-height: 1.9;
    -webkit-text-size-adjust: 100%;
  }
  .wrap { max-width: 760px; margin: 0 auto; }
  header { text-align: center; padding-bottom: 18px; border-bottom: 1px solid #ded3c2; margin-bottom: 26px; }
  header h1 { margin: 0 0 8px; font-size: 22px; letter-spacing: 0.08em; font-weight: 600; }
  header .meta { font-size: 13px; color: #8a7d6b; letter-spacing: 0.04em; }
  .turn { margin: 0 0 22px; }
  .turn .tag { font-size: 12px; color: #9a8b76; letter-spacing: 0.06em; margin-bottom: 6px; }
  .turn .tag .time { margin-left: 8px; color: #b5a893; }
  .turn .text { white-space: pre-wrap; word-break: break-word; }
  .turn.user { padding: 12px 14px; background: #efe8db; border-left: 3px solid #c9a86a; border-radius: 4px; }
  .turn.user .text { color: #4a4034; }
  .turn.user .tag { color: #a8853f; font-weight: 600; }
  @media (prefers-color-scheme: dark) {
    body { background: #17161a; color: #d8d2c8; }
    header { border-bottom-color: #35323a; }
    header .meta { color: #8c8478; }
    .turn .tag { color: #7d7466; }
    .turn .tag .time { color: #67604f; }
    .turn.user { background: #232026; border-left-color: #a8853f; }
    .turn.user .text { color: #ddd5c6; }
  }
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>${escapeHtml(meta.characterName)} · 修仙历程</h1>
  <div class="meta">${escapeHtml(meta.worldName)}　·　共 ${turns.length} 段（你的输入 ${userCount} 条）　·　导出于 ${escapeHtml(exportedAt)}</div>
</header>
${body}
</div>
</body>
</html>
`
}

export interface NarrativeExportResult {
  fileName: string
  turns: number
  size: number
  saved: import('@/platform/storage/backupService').SaveFileResult
}

/**
 * 导出正文。空历史直接抛错，由调用方提示。
 */
export async function exportNarrative(
  history: GameMessage[] | null | undefined,
  meta: NarrativeExportMeta,
  format: NarrativeFormat,
): Promise<NarrativeExportResult> {
  const turns = collectTurns(history)
  if (!turns.length) throw new Error('还没有正文可以导出')
  const aiTurns = turns.filter((t) => t.role === 'ai')
  if (format === 'txt' && !aiTurns.length) throw new Error('还没有正文可以导出')

  const content = format === 'html' ? buildNarrativeHtml(turns, meta) : buildNarrativeTxt(turns, meta)
  const mime = format === 'html' ? 'text/html' : 'text/plain'
  const ext = format === 'html' ? 'html' : 'txt'
  const fileName = `${meta.characterName}_修仙历程_${exportStamp()}.${ext}`
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const saved = await saveBlobToDevice(blob, fileName)
  return { fileName, turns: turns.length, size: blob.size, saved }
}
