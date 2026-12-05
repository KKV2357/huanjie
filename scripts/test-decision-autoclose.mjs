/**
 * 决策模型（Jev）失效自动关闭的冒烟测试
 *
 * 直接 `node scripts/test-decision-autoclose.mjs`：
 * decisionService.ts 零依赖，用 tsc 单独编译到 .tmp-decision，
 * 再 mock localStorage / fetch 跑断言。
 *
 * 覆盖的语义（对应「常开，只有用户主动关或调用失效才关」）：
 *   1. 鉴权/余额类错误（401/402/403）→ 当场关
 *   2. 非致命错误（5xx/超时/网络）→ 连续 3 次才关
 *   3. 中途成功一次 → 失败计数清零
 *   4. 用户重新打开开关 → 标记清除
 *   5. 未主动关闭且接口正常时，不会自己关
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-decision')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// decisionService 里唯一的项目内依赖是 @/app/stores/aiStepStore（顶栏步骤追踪）。
// 单文件编译解析不了别名，这里换成本地 stub —— 追踪本身对被测逻辑没有影响。
const srcFile = path.join(root, 'src/platform/native/decisionService.ts')
const localSrc = path.join(outDir, 'decisionService.ts')
fs.writeFileSync(
  localSrc,
  fs.readFileSync(srcFile, 'utf8').replace("from '@/app/stores/aiStepStore'", "from './stubAiStep'")
)
fs.writeFileSync(
  path.join(outDir, 'stubAiStep.ts'),
  [
    'type StepStore = { begin: (label: string, api?: string) => number; end: (id: number, failed?: boolean, err?: string) => void }',
    'export function tryUseAiStepStore(): StepStore | null { return null }',
    ''
  ].join('\n')
)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
    'decisionService.ts',
    'stubAiStep.ts',
    '--outDir',
    'build',
    '--module',
    'esnext',
    '--target',
    'es2022',
    '--moduleResolution',
    'node',
    '--skipLibCheck',
    '--strict'
  ],
  { cwd: outDir, stdio: 'inherit' }
)

const buildDir = path.join(outDir, 'build')
fs.writeFileSync(
  path.join(buildDir, 'decisionService.mjs'),
  fs.readFileSync(path.join(buildDir, 'decisionService.js'), 'utf8').replace(/from '\.\/stubAiStep'/g, "from './stubAiStep.mjs'")
)
fs.renameSync(path.join(buildDir, 'stubAiStep.js'), path.join(buildDir, 'stubAiStep.mjs'))

// ───────────── 环境替身 ─────────────
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() {
    return store.size
  }
}
// 没有 bridge → decide() 走 fetch 分支
globalThis.window = {}

// 默认回包带真实 answers：200 + 空 answers 现在按失败处理（坏网关不能装成「一切正常」）
let nextResponse = { ok: true, status: 200, body: '{"answers":{"q":{"type":"noul","noul":0.9}}}' }
globalThis.fetch = async () => {
  const r = nextResponse
  return {
    ok: r.ok,
    status: r.status,
    text: async () => r.body
  }
}

const svc = await import(pathToFileURL(path.join(buildDir, 'decisionService.mjs')).href)
const {
  decide,
  saveDecisionConfig,
  loadDecisionConfig,
  loadAutoDisabledInfo,
  clearAutoDisabledInfo
} = svc

// ───────────── 断言工具 ─────────────
let pass = 0
let fail = 0
const ok = (cond, label) => {
  if (cond) {
    pass += 1
    console.log('  ok   ' + label)
  } else {
    fail += 1
    console.log('  FAIL ' + label)
  }
}

const resetAll = (patch = {}) => {
  store.clear()
  saveDecisionConfig({
    enabled: true,
    apiKey: 'sk-test',
    endpoint: 'https://example.invalid/v1/systemone',
    model: 'jev-1.14.0',
    gateEnabled: true,
    qualityEnabled: false,
    timeoutMs: 5000,
    ...patch
  })
}

const Q = {
  q: {
    type: 'noul',
    instructions: 'test',
    criteria: { true: 'y', false: 'n' }
  }
}

console.log('\n[1] 鉴权失败（HTTP 401）→ 立即关闭')
{
  resetAll()
  nextResponse = { ok: false, status: 401, body: '' }
  const r = await decide('state', Q, 'gate')
  ok(r.ok === false, '调用返回失败')
  ok(loadDecisionConfig().enabled === false, 'enabled 被置为 false')
  const info = loadAutoDisabledInfo()
  ok(!!info, '留下自动关闭标记')
  ok(/401/.test(info?.reason || ''), '标记里记录了 401')
}

console.log('\n[2] 余额/配额类错误 → 同样立即关闭')
{
  resetAll()
  nextResponse = { ok: false, status: 402, body: '{"error":{"message":"余额不足"}}' }
  await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === false, '402 触发关闭')
}

console.log('\n[3] 服务端错误（HTTP 500）→ 三次才关')
{
  resetAll()
  nextResponse = { ok: false, status: 500, body: '' }
  await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === true, '第 1 次失败后仍开启')
  await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === true, '第 2 次失败后仍开启')
  await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === false, '第 3 次失败后关闭')
  ok(/500/.test(loadAutoDisabledInfo()?.reason || ''), '标记记录了最后一次错误')
}

console.log('\n[4] 中途成功一次 → 失败计数清零')
{
  resetAll()
  nextResponse = { ok: false, status: 500, body: '' }
  await decide('state', Q, 'gate')
  await decide('state', Q, 'gate')
  nextResponse = { ok: true, status: 200, body: '{"answers":{"q":{"type":"noul","noul":0.9}}}' }
  const r = await decide('state', Q, 'gate')
  ok(r.ok === true, '成功调用')
  ok(store.get('huanjie_decision_fail_streak_v1') === undefined, '失败计数已清零')
  nextResponse = { ok: false, status: 500, body: '' }
  await decide('state', Q, 'gate')
  await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === true, '清零后连续 2 次失败仍保持开启')
}

console.log('\n[5] 重新打开开关后标记清除')
{
  resetAll()
  nextResponse = { ok: false, status: 401, body: '' }
  await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === false, '先被关掉')
  saveDecisionConfig({ enabled: true })
  clearAutoDisabledInfo()
  ok(loadAutoDisabledInfo() === null, '标记已清除')
  nextResponse = { ok: true, status: 200, body: '{"answers":{"q":{"type":"noul","noul":0.9}}}' }
  const r = await decide('state', Q, 'gate')
  ok(r.ok === true, '恢复后调用正常')
}

console.log('\n[5b] 200 但非 JSON / 空 answers → 按失败处理，不能装正常')
{
  resetAll()
  nextResponse = { ok: true, status: 200, body: '{"answers":{}}' }
  const empty = await decide('state', Q, 'gate')
  ok(empty.ok === false, '空 answers 判失败')
  ok(Number(store.get('huanjie_decision_fail_streak_v1') ?? 0) >= 1, '失败计数 +1（不清零）')

  nextResponse = { ok: true, status: 200, body: '<html>bad gateway</html>' }
  const html = await decide('state', Q, 'gate')
  ok(html.ok === false, '非 JSON 判失败')
}

console.log('\n[6] 接口一直正常 → 永远不自己关')
{
  resetAll()
  nextResponse = { ok: true, status: 200, body: '{"answers":{"q":{"type":"noul","noul":0.5}}}' }
  for (let i = 0; i < 20; i += 1) await decide('state', Q, 'gate')
  ok(loadDecisionConfig().enabled === true, '连跑 20 次仍保持开启')
  ok(loadAutoDisabledInfo() === null, '没有产生自动关闭标记')
}

console.log('\n[7] 用户主动关闭 → 不会留下「自动关闭」标记')
{
  resetAll()
  saveDecisionConfig({ enabled: false })
  ok(loadDecisionConfig().enabled === false, 'enabled 为 false')
  ok(loadAutoDisabledInfo() === null, '没有自动关闭标记（面板不会误报）')
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
