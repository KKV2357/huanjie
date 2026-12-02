/**
 * 开局响应分级校验的回归测试
 *
 * 直接 `node scripts/test-opening-validator.mjs`
 *
 * 锁的是 2026-11-21 玩家报的现象：
 *   「生成了 2 次正文，然后又开始重新生成第 3 次」
 * 根因是这道校验原本「全或无」：正文写得再好，只要指令是空数组、或 位置的 x/y 不是数字，
 * 整条响应就判不合格 → 整篇重写。现在改成：
 *   · 正文不可用（缺失 / 太短 / 占位符）→ ok=false，确实该重写
 *   · 指令缺失、位置字段坏 → 只记 warning，流程继续（后面有兜底）
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-opening-validator')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.copyFileSync(
  path.join(root, 'src/services/initialization/openingValidator.ts'),
  path.join(outDir, 'openingValidator.ts'),
)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'openingValidator.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const { validateOpeningResponse, MIN_OPENING_TEXT_LENGTH } = await import(
  pathToFileURL(path.join(outDir, 'openingValidator.js')).href
)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}
const ok = (name, cond) => check(name, Boolean(cond), true)

const goodText = '雨从漏瓦里滴下来，落在青石台阶上，一声一声。'.repeat(40) // ≈ 880 字
const cmd = (key, value) => ({ action: 'set', key, value })
const goodLocation = cmd('角色.位置', { 描述: '东荒大陆·青石村', x: 3200, y: 4100, 灵气浓度: 25 })

const base = {
  text: goodText,
  mid_term_memory: '开局摘要',
  tavern_commands: [
    cmd('元数据.时间', { 年: 1050, 月: 3, 日: 12, 小时: 8, 分钟: 0 }),
    goodLocation,
  ],
  action_options: ['a', 'b', 'c', 'd', 'e'],
}

// ---- 正常 ----
check('正常响应通过', validateOpeningResponse(base, { log: false }).ok, true)
check('正常响应没有 warning', validateOpeningResponse(base, { log: false }).warnings, [])
check('指令条数统计', validateOpeningResponse(base, { log: false }).commandCount, 2)

// ---- 硬失败：正文本身不可用 ----
check('缺 text', validateOpeningResponse({ ...base, text: undefined }, { log: false }).ok, false)
check('text 非字符串', validateOpeningResponse({ ...base, text: 123 }, { log: false }).ok, false)
check('空 text', validateOpeningResponse({ ...base, text: '   ' }, { log: false }).ok, false)
check(
  `正文短于 ${MIN_OPENING_TEXT_LENGTH}`,
  validateOpeningResponse({ ...base, text: '才写了两句。' }, { log: false }).ok,
  false,
)
check('正文含占位符', validateOpeningResponse({ ...base, text: goodText + 'TODO' }, { log: false }).ok, false)
check('响应不是对象', validateOpeningResponse(null, { log: false }).ok, false)

// ---- 软问题：正文好就不该重来 ----
const emptyCmds = validateOpeningResponse({ ...base, tavern_commands: [] }, { log: false })
check('指令为空数组仍然通过', emptyCmds.ok, true)
ok('指令为空数组有 warning', emptyCmds.warnings.some((w) => w.includes('没有拿到初始指令')))

const notArray = validateOpeningResponse({ ...base, tavern_commands: 'oops' }, { log: false })
check('指令不是数组仍然通过', notArray.ok, true)
ok('指令不是数组有 warning', notArray.warnings.some((w) => w.includes('不是数组')))

const noLoc = validateOpeningResponse(
  { ...base, tavern_commands: [cmd('元数据.时间', { 年: 1050, 月: 3, 日: 12, 小时: 8, 分钟: 0 })] },
  { log: false },
)
check('缺位置命令仍然通过', noLoc.ok, true)
ok('缺位置命令有 warning', noLoc.warnings.some((w) => w.includes('未提供位置命令')))

const badXY = validateOpeningResponse(
  { ...base, tavern_commands: [cmd('角色.位置', { 描述: '青石村', x: '左', y: null })] },
  { log: false },
)
check('位置坐标不是数字仍然通过', badXY.ok, true)
ok('坐标问题有 warning', badXY.warnings.some((w) => w.includes('坐标不是数字')))

const nullDesc = validateOpeningResponse(
  { ...base, tavern_commands: [cmd('角色.位置', { 描述: 'undefined', x: 1, y: 2 })] },
  { log: false },
)
check('位置描述含 undefined 仍然通过', nullDesc.ok, true)
ok('描述问题有 warning', nullDesc.warnings.some((w) => w.includes('无效内容')))

// ---- 边界：刚好卡在阈值上 ----
const exact = 'a'.repeat(MIN_OPENING_TEXT_LENGTH)
check('正好等于阈值通过', validateOpeningResponse({ ...base, text: exact }, { log: false }).ok, true)
check(
  '差一个字不通过',
  validateOpeningResponse({ ...base, text: 'a'.repeat(MIN_OPENING_TEXT_LENGTH - 1) }, { log: false }).ok,
  false,
)

if (fails.length) {
  console.error('\n开局校验：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n开局校验测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

// =====================================================================
// 接线检查：正文确认这条链路是不是还连着
// ---------------------------------------------------------------------
// 行为部分已经在 .preview/_shot-r114-review.mjs 里真机点过按钮（13 项），
// 这里只防「有人删了一行，面板就再也不会弹」这种静默失效。
// =====================================================================
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const ai = read('src/utils/AIBidirectionalSystem.ts')
const init = read('src/services/initialization/characterInitialization.ts')
const ui = read('src/stores/uiStore.ts')
const overlay = read('src/components/common/GlobalLoadingOverlay.vue')

ok('ProcessOptions 声明了 onReviewOpening', /onReviewOpening\?:\s*\(/.test(ai))
ok(
  '分步开工第1步之后会问玩家',
  ai.indexOf('onReviewOpening(step1Text') > 0 && ai.indexOf('onReviewOpening(step1Text') < ai.indexOf('buildInitialSplitSystemPrompt(2)'),
)
ok('一次性生成也会问玩家', ai.includes('onReviewOpening(gmResponse.text'))
ok('退回时只重跑第1步（上限 3 次）', ai.includes('MAX_STORY_REDO'))
ok('初始化流程按开关决定要不要弹', init.includes('useCharacterCreationStore().reviewOpeningText') && init.includes('requestOpeningReview'))
ok('uiStore 有 requestOpeningReview / resolveOpeningReview', ui.includes('function requestOpeningReview') && ui.includes('function resolveOpeningReview'))
ok('遮罩里有确认面板与两个按钮', overlay.includes('review-layer') && overlay.includes("resolveOpeningReview('retry')") && overlay.includes("resolveOpeningReview('accept')"))
ok('重置遮罩会放行在等的 promise', ui.includes("resolver('retry')"))

if (fails.length) {
  console.error('\n开局生成链路：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n开局生成链路测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`开局校验 + 接线测试：${pass} 通过，0 失败`)
