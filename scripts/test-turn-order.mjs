/**
 * 「主面板消息顺序」回归测试（用户 2026-11-21 反馈）
 *
 * 反馈原话：「本来应该是首幕正文、第二回合输入、第二回合正文，
 *           现在变成了第二回合输入、首幕正文这样了。」
 *
 * 成因：正文区只渲染「叙事历史最后一条」，但没区分这条是本回合的还是上一回合的。
 * 第二回合生成失败 / 正文为空（上游静默拦截、请求被取消、JSON 解析不出来）时，
 * 叙事历史不会新增条目，最后一条仍是首幕正文，而输入气泡照旧渲染，
 * 于是「第二回合输入」压在了「首幕正文」上面。
 *
 * 这里用纯函数锁住口径，避免以后再退回去：
 *   1. 本回合没产出正文（条数没变多）且不在生成中 → 不显示输入气泡
 *   2. 这种情况下最后一条要留在历史区，正文区给占位，而不是把旧正文顶上来
 *   3. 「正文区显示最后一条」与「历史区保留最后一条」互斥，避免同一条正文出现两遍
 *
 * 直接 `node scripts/test-turn-order.mjs`。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-turn')
const tscBin = path.join(root, 'node_modules/typescript/bin/tsc')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

try {
  execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-turn.json'], {
    cwd: root,
    stdio: 'pipe',
  })
} catch (e) {
  const msg = String((e && (e.stdout || e.stderr)) || '')
  if (!fs.existsSync(resolveTmp(outDir, 'turnBoundary.js'))) {
    console.error('编译失败，产物没有生成：\n' + msg)
    process.exit(1)
  }
}

const M = await import(pathToFileURL(resolveTmp(outDir, 'turnBoundary.js')).href)
const {
  isRoundNarrativeProduced,
  isRoundAwaitingNarrative,
  isIntentBubbleVisible,
  isBodyShowingLastNarrative,
  doesHistoryKeepLast,
} = M

let pass = 0
const fails = []
const check = (name, cond, extra = '') => {
  if (cond) {
    pass += 1
  } else {
    fails.push(`${name}${extra ? `　→ ${extra}` : ''}`)
  }
}
const eq = (name, actual, expect) =>
  check(name, actual === expect, `实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expect)}`)

/** 造一个回合状态：intent 为空表示「没有进行中的回合」 */
const turn = (over = {}) => ({
  intent: '',
  processing: false,
  streaming: false,
  narrativeCount: 0,
  roundStartCount: 0,
  ...over,
})

/** 一次性算出四个判定，方便整组对比 */
const judge = (b) => ({
  produced: isRoundNarrativeProduced(b),
  awaiting: isRoundAwaitingNarrative(b),
  bubble: isIntentBubbleVisible(b),
  body: isBodyShowingLastNarrative(b),
  keepLast: doesHistoryKeepLast(b),
})

/* ---------- 1. 用户报的那一幕 ---------- */
{
  // 首幕已落库（1 条），玩家发了第二回合输入，但生成失败、正文为空
  const j = judge(turn({ intent: '我推门进去', narrativeCount: 1, roundStartCount: 1 }))
  eq('第二回合失败 · 本回合没有新正文', j.produced, false)
  eq('第二回合失败 · 正文区给占位', j.awaiting, true)
  eq('第二回合失败 · 仍显示输入气泡（玩家要看得见自己说了什么）', j.bubble, true)
  eq('第二回合失败 · 正文区不再沿用首幕正文（这就是错乱本身）', j.body, false)
  eq('第二回合失败 · 首幕正文留在历史区，排在输入上方', j.keepLast, true)
}

/* ---------- 2. 第二回合成功：首幕 / 输入 / 新正文 ---------- */
{
  const j = judge(turn({ intent: '我推门进去', narrativeCount: 2, roundStartCount: 1 }))
  eq('第二回合成功 · 已产出新正文', j.produced, true)
  eq('第二回合成功 · 不需要占位', j.awaiting, false)
  eq('第二回合成功 · 显示输入气泡', j.bubble, true)
  eq('第二回合成功 · 正文区显示新正文', j.body, true)
  eq('第二回合成功 · 历史区不再重复这一条', j.keepLast, false)
}

/* ---------- 3. 生成中：输入在最下、正文尚未落笔 ---------- */
{
  const waiting = judge(turn({ intent: '我推门进去', processing: true, narrativeCount: 1, roundStartCount: 1 }))
  eq('生成中（还没出字）· 显示输入气泡', waiting.bubble, true)
  eq('生成中（还没出字）· 正文区给占位而不是首幕', waiting.body, false)
  eq('生成中（还没出字）· 首幕留在历史区', waiting.keepLast, true)

  const streaming = judge(turn({ intent: '我推门进去', processing: true, streaming: true, narrativeCount: 1, roundStartCount: 1 }))
  eq('流式中 · 正文区是实时流', streaming.body, false)
  eq('流式中 · 上一回合留在历史区，不会凭空消失', streaming.keepLast, true)

  // 流式还没结束、正文已经落库：最后一条就是正在流的那段，留在历史里会重复
  const streamed = judge(turn({ intent: '我推门进去', processing: true, streaming: true, narrativeCount: 2, roundStartCount: 1 }))
  eq('流式中且已落库 · 不在历史区重复', streamed.keepLast, false)
  eq('流式中且已落库 · 正文区仍是流', streamed.body, false)
}

/* ---------- 4. 没有进行中的回合（读档 / 首幕刚生成） ---------- */
{
  const idle = judge(turn({ narrativeCount: 3, roundStartCount: 0 }))
  eq('无进行中回合 · 不显示输入气泡', idle.bubble, false)
  eq('无进行中回合 · 正文区显示最后一条', idle.body, true)
  eq('无进行中回合 · 历史区去掉最后一条', idle.keepLast, false)

  const blank = judge(turn({ intent: '   ', narrativeCount: 3, roundStartCount: 3 }))
  eq('空白输入不算一个回合', blank.bubble, false)
  eq('空白输入 · 正文区照常显示最后一条', blank.body, true)

  // 开局：没有叙事历史，正文区也在流式
  const opening = judge(turn({ processing: true, streaming: true, narrativeCount: 0, roundStartCount: 0 }))
  eq('开局流式 · 不显示输入气泡', opening.bubble, false)
  eq('开局流式 · 正文区是流', opening.body, false)
}

/* ---------- 5. 不变量：正文与历史不能同时占着同一条 ---------- */
{
  const states = []
  for (const intent of ['', '我推门进去'])
    for (const processing of [false, true])
      for (const streaming of [false, true])
        for (const [narrativeCount, roundStartCount] of [[0, 0], [1, 0], [1, 1], [2, 1], [3, 3]])
          states.push({ intent, processing, streaming, narrativeCount, roundStartCount })

  const dup = states.filter((b) => {
    const j = judge(b)
    return j.body && j.keepLast
  })
  eq('任何状态下，同一条正文都不会既在正文区又在历史区（除流式外）', dup.length, 0)

  // 有历史、正文区没显示、历史区也不保留 → 最后一条会凭空消失
  const lost = states.filter((b) => {
    const j = judge(b)
    return b.narrativeCount > 0 && !j.body && !j.keepLast && !(b.processing && b.streaming)
  })
  eq('任何状态下，最后一条正文都不会凭空消失', lost.length, 0)

  // 最容易复发的那条：本回合没产出正文时，正文区绝不能显示上一回合的正文
  const stale = states.filter((b) => {
    const j = judge(b)
    const waitingRound = String(b.intent).trim() && !j.produced
    return waitingRound && j.body
  })
  eq('本回合没有正文时，上一回合的正文绝不会顶到输入气泡下面', stale.length, 0)

  // 气泡可见时，下面必须有东西陪着：本回合正文或占位，不能空着
  const alone = states.filter((b) => {
    const j = judge(b)
    const streamingNow = b.processing && b.streaming
    return j.bubble && !j.body && !j.awaiting && !streamingNow
  })
  eq('输入气泡下方一定有正文或占位', alone.length, 0)
}

console.log(`\n消息顺序回归：${pass} 通过 / ${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.error('  ✗ ' + f)
  process.exit(1)
}
