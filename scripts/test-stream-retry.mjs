/**
 * 流式重试判定的回归：正文「出现了又消失」的那条链。
 *
 * 现场（用户 2026-11-21 18:52 的中转调用表）：
 *   中转 + 思考型模型，单回合输入 35K token、思考 3600 token、输出耗时 513 秒。
 *   ① 思考阶段静默可能超过 120 秒 → 被判卡死掐断；
 *   ② 掐断后自动重试 → onStreamReset 清屏 → 玩家看到正文消失；
 *   ③ 重试又慢又掐 → 再消失一次（用户原话「连续出现了两次」）。
 *
 * 这里锁两件事：
 *   · 已经流出 >= 240 字，就不再自动重试（宁可截断收下，也不清屏重写）；
 *   · 首包按设置值判死，出过数据后放宽到 3 倍、封顶 10 分钟。
 *
 * 直接 `node scripts/test-stream-retry.mjs`（或 npm run test:streamretry）。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-streamretry')
const tscBin = path.join(root, 'node_modules/typescript/bin/tsc')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

try {
  execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-streamretry.json'], {
    cwd: root,
    stdio: 'pipe',
  })
} catch (e) {
  const msg = String((e && (e.stdout || e.stderr)) || '')
  if (!fs.existsSync(resolveTmp(outDir, 'streamRetryGuard.js'))) {
    console.error('编译失败，产物没有生成：\n' + msg)
    process.exit(1)
  }
}

const { shouldKeepPartial: keep, idleToleranceMs: idle } = await import(
  pathToFileURL(resolveTmp(outDir, 'streamRetryGuard.js')).href
)

let pass = 0
let fail = 0
const eq = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass++
  } else {
    fail++
    console.error(`  ✗ ${name}\n     期望 ${JSON.stringify(expected)}\n     实际 ${JSON.stringify(actual)}`)
  }
}

/* ---------- 一、已流出正文就不再重试 ---------- */
eq('420 字 + 还有重试 → 收下', keep({ partialChars: 420, attemptIndex: 0, maxRetries: 1 }).keep, true)
eq('已经是最后一次 → 不必判（本来就不重试）', keep({ partialChars: 420, attemptIndex: 1, maxRetries: 1 }).keep, false)
eq('239 字（不足阈值）→ 重试更划算', keep({ partialChars: 239, attemptIndex: 0, maxRetries: 1 }).keep, false)
eq('240 字刚好到阈值 → 收下', keep({ partialChars: 240, attemptIndex: 0, maxRetries: 1 }).keep, true)
eq('一个字都没有 → 重试', keep({ partialChars: 0, attemptIndex: 0, maxRetries: 1 }).keep, false)
eq('自定义阈值 50 → 80 字收下', keep({ partialChars: 80, attemptIndex: 0, maxRetries: 2, minChars: 50 }).keep, true)
eq('maxRetries=0（关掉重试）→ 不收，直接抛', keep({ partialChars: 5000, attemptIndex: 0, maxRetries: 0 }).keep, false)
eq('非法输入不炸（NaN）', keep({ partialChars: NaN, attemptIndex: 0, maxRetries: 1 }).keep, false)
eq('理由能直接读（含字数）', keep({ partialChars: 512, attemptIndex: 0, maxRetries: 1 }).reason.includes('512'), true)

/* ---------- 二、出过数据后放宽容忍度 ---------- */
eq('首包（0 字节）用设置值 120s', idle({ baseMs: 120_000, receivedBytes: 0 }), 120_000)
eq('出过数据 → 3 倍 = 360s', idle({ baseMs: 120_000, receivedBytes: 2048 }), 360_000)
eq('3 倍超过封顶 → 600s', idle({ baseMs: 300_000, receivedBytes: 2048 }), 600_000)
eq('设置得很小也照比例放宽（30s → 90s）', idle({ baseMs: 30_000, receivedBytes: 10 }), 90_000)
eq('baseMs 非法 → 回落 120s', idle({ baseMs: 0, receivedBytes: 0 }), 120_000)
eq('自定义倍数 2 → 240s', idle({ baseMs: 120_000, receivedBytes: 1, factor: 2 }), 240_000)

/* ---------- 三、源码级顺序约束：清屏不能抢在抢救之前 ---------- */
//
// 用户 2026-11-23：「流式滚动向上出正文，出完之后就消失，变成本回合没有正文」。
// 根因是 stopCurrentRequest 先 resetStreamingState（清空 streamingContent）再 abort，
// 后端的 catch 去读缓冲区时已经是空串，整条「抓取已生成正文」的链路等于白设计。
// 这里把顺序钉死，改回去就红。
const panel = fs.readFileSync(path.join(root, 'src/ui/components/dashboard/MainGamePanel.vue'), 'utf8')

const stopFn = panel.slice(panel.indexOf('const stopCurrentRequest'), panel.indexOf('const cancelCurrentRequest'))
// 注意：注释里也提到了 resetStreamingState，所以必须匹配真实调用（带 uiStore. 前缀和括号），
// 否则断言会被自己的注释骗过去。
eq('stopCurrentRequest 里清屏前先存抢救池',
  stopFn.indexOf('uiStore.setSalvageBuffer') > -1 &&
    stopFn.indexOf('uiStore.setSalvageBuffer') < stopFn.indexOf('uiStore.resetStreamingState()'), true)
eq('stopCurrentRequest 抢救读的是存档而不是显示缓冲',
  stopFn.includes('salvageSourceText()'), true)
eq('handleStreamChunk 把原始片段记入本回合存档',
  panel.includes('uiStore.appendStreamArchive(chunk)'), true)
eq('回合收尾兜底也读流式存档',
  panel.includes('fromStream: uiStore.streamArchive'), true)

/* ---------- 四、落库必须真的回写 store ---------- */
//
// 2026-11-23 09:10 的根因：processGmResponse 在「没有指令」时提前 return，
// 叙事只写进了函数返回的副本，而主面板从不消费返回值（不传 onStateChange）——
// 于是「正文先行落库」在流水线里每次都空转（它传的正是 tavern_commands: []）。
// 界面上正文流完就消失，占位写「本回合没有正文」，诊断行却是「收到 1276 字」。
// 统一成 LF 再切片：Windows 检出可能是 CRLF，一换行符这里按字符数取的窗口就偏了
const sys = fs
  .readFileSync(path.join(root, 'src/engine/ai/AIBidirectionalSystem.ts'), 'utf8')
  .replace(/\r\n/g, '\n')

const noCmdAt = sys.indexOf('if (!response.tavern_commands?.length) {')
const noCmdBlock = noCmdAt >= 0 ? sys.slice(noCmdAt, noCmdAt + 1200) : ''
eq('无指令的提前返回也必须把正文写回 store',
  noCmdBlock.includes('loadFromSaveData(saveData)'), true)
eq('流水线落库用「叙事条数变化」验证是否真的落地',
  sys.includes('narrativeAfter <= narrativeBefore'), true)

/* ---------- 五、后台结算的中止口径不能被主流程带跑 ---------- */
//
// 2026-11-23 第二个根因：后台结算把调用方的 shouldAbort 传了下去，
// 而它的公式是 `!uiStore.isAIProcessing || aiResetToken !== resetSnapshot`。
// 结算恰恰在回合收尾**之后**才跑 → isAIProcessing 已是 false → 指令循环第一条就 break
// → 本轮所有指令一条都没执行。表现为「正文保住了，人物名录还是 0」。
// 所以结算必须用基于「存档身份」的判断，而不是「这一回合还在不在跑」。
const settleAt = sys.indexOf('private startSettlementInBackground(')
const settleBlock = settleAt >= 0 ? sys.slice(settleAt, settleAt + 3000) : ''
eq('后台结算使用独立的中止判定（不继承 shouldAbort）',
  settleBlock.includes('settlementAbort'), true)
eq('后台结算的中止口径按存档ID 判断',
  settleBlock.includes('.存档ID'), true)
eq('后台结算不再把调用方的 shouldAbort 直接传下去',
  /false,\s*\n\s*settlementAbort,/.test(settleBlock), true)

/* ---------- 六、玩家主动取消 = 所有正在进行的行为全部停手 ---------- */
//
// 2026-11-23 用户报：「主动取消发送后，正文还在跑」。
// AbortController 只掐得断「正在飞的 HTTP 请求」，掐不断
//   ① 已经进缓冲区、随后才回调的 chunk（UI 仍在追加渲染）
//   ② 已经排好队的后续步骤（第 2 步、润色、后台结算、副模型补录）
//   ③ 排队中的「下一句」（等上一回合收尾就自动发出去，取消立刻被顶掉）
// 所以需要一个与 isAIProcessing 分开的「取消世代」：变了就代表玩家叫停。
const panelSrc = fs.readFileSync(path.join(root, 'src/ui/components/dashboard/MainGamePanel.vue'), 'utf8')
const uiStoreSrc = fs.readFileSync(path.join(root, 'src/app/stores/uiStore.ts'), 'utf8')

eq('uiStore 提供取消世代', /const cancelEpoch = ref\(0\)/.test(uiStoreSrc), true)
eq('uiStore 导出取消世代与自增函数',
  uiStoreSrc.includes('cancelEpoch,') && uiStoreSrc.includes('bumpCancelEpoch,'), true)

const chunkAt = panelSrc.indexOf('const handleStreamChunk = ')
const chunkHead = chunkAt >= 0 ? panelSrc.slice(chunkAt, chunkAt + 900) : ''
const firstAppend = chunkHead.indexOf('.appendStream')
const epochGuard = chunkHead.indexOf('cancelEpoch !== streamEpoch')
eq('流式回调先检查取消世代', epochGuard >= 0, true)
eq('取消世代检查必须在任何写入之前',
  epochGuard >= 0 && firstAppend >= 0 && epochGuard < firstAppend, true)

const stopAt = panelSrc.indexOf('const stopCurrentRequest = ')
const stopBlock = stopAt >= 0 ? panelSrc.slice(stopAt, stopAt + 2200) : ''
eq('取消时先抬世代（让后到的 chunk 全部作废）',
  stopBlock.includes('uiStore.bumpCancelEpoch()'), true)
eq('抬世代必须早于清屏',
  stopBlock.indexOf('uiStore.bumpCancelEpoch()') < stopBlock.indexOf('uiStore.resetStreamingState()'), true)
eq('取消判定不再只看 isAIProcessing（结算中也要能停）',
  stopBlock.includes('uiStore.isSettling'), true)

const sendAt = panelSrc.indexOf('const sendMessage = async')
const sendBlock = sendAt >= 0 ? panelSrc.slice(sendAt, sendAt + 1400) : ''
eq('排队发送记下取消世代',
  sendBlock.includes('const queuedAtEpoch = uiStore.cancelEpoch'), true)
eq('排队期间被取消就不再自动发出',
  sendBlock.includes('uiStore.cancelEpoch !== queuedAtEpoch'), true)

eq('界面提供独立停止键（发送键变成「排队发送」后仍有取消入口）',
  panelSrc.includes('showExtraStop') && panelSrc.includes('stop-extra'), true)

eq('后台结算也认取消世代',
  settleBlock.includes('uiStore.cancelEpoch !== cancelEpochAtStart'), true)

console.log(`\n流式重试判定回归：${pass} 通过 / ${fail} 失败`)
fs.rmSync(outDir, { recursive: true, force: true })
process.exit(fail ? 1 : 0)
