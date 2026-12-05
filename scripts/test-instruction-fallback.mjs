/**
 * 「第 3 步兜底模型」回归测试（用户 2026-11-21 反馈）
 *
 * 用户的问法是：「如果走分步生成，（1）正文成功，（2）JSON 失败了，
 * 能不能在第（3）步用副 API 来完成（2）的动作？」
 *
 * 这里锁住选择口径：
 *   1. 显式指定了兜底模型 → 就用它
 *   2. 没指定 → 自动挑一个「与第 2 步不同 + 已启用 + 对话类」，优先支持 JSON 模式的
 *   3. 只有一个模型（就是第 2 步在用的那个）→ 不兜底，别拿同一个模型原地重试
 *   4. 指定的模型被停用 / 被删 / 不是对话类 → 自动兜底并把理由写清楚
 *   5. 向量 / 生图模型永远不当兜底
 *
 * 直接 `node scripts/test-instruction-fallback.mjs`。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-fallback')
const tscBin = path.join(root, 'node_modules/typescript/bin/tsc')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

try {
  execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-fallback.json'], {
    cwd: root,
    stdio: 'pipe',
  })
} catch (e) {
  const msg = String((e && (e.stdout || e.stderr)) || '')
  if (!fs.existsSync(resolveTmp(outDir, 'instructionFallback.js'))) {
    console.error('编译失败，产物没有生成：\n' + msg)
    process.exit(1)
  }
}

const M = await import(pathToFileURL(resolveTmp(outDir, 'instructionFallback.js')).href)
const { pickInstructionFallback } = M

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

const api = (id, over = {}) => ({ id, name: id.toUpperCase(), enabled: true, chat: true, ...over })

const MAIN = api('main-api', { jsonCapable: false })
const JSON_API = api('json-api', { jsonCapable: true })
const OFF = api('off-api', { enabled: false })
const EMB = api('embed-api', { chat: false })

/* ---------- 1. 自动挑：避开第 2 步，优先会 JSON 的 ---------- */
{
  const r = pickInstructionFallback({ candidates: [MAIN, JSON_API], step2ApiId: 'main-api' })
  eq('自动 · 跳过第 2 步在用的模型，选中 JSON 能力更强的那个', r.apiId, 'json-api')
  check('自动 · 理由里带上模型名', /JSON/.test(r.reason), r.reason)
}

{
  // 第 2 步用的就是唯一那个会 JSON 的模型 → 只能退而选另一个
  const r = pickInstructionFallback({ candidates: [MAIN, JSON_API], step2ApiId: 'json-api' })
  eq('自动 · 第 2 步已占用 JSON 模型时改挑另一个', r.apiId, 'main-api')
}

/* ---------- 2. 只有一个模型：不兜底 ---------- */
{
  const r = pickInstructionFallback({ candidates: [MAIN], step2ApiId: 'main-api' })
  eq('只有一个模型 · 不兜底', r.apiId, null)
  check('只有一个模型 · 说明「换它等于原地重试」', /原地重试/.test(r.reason), r.reason)
}

/* ---------- 3. 向量 / 生图 / 停用都不算候选 ---------- */
{
  const r = pickInstructionFallback({ candidates: [MAIN, EMB, OFF], step2ApiId: 'main-api' })
  eq('向量模型与停用模型都不当兜底', r.apiId, null)

  const r2 = pickInstructionFallback({ candidates: [MAIN, EMB, JSON_API], step2ApiId: 'main-api' })
  eq('有可用对话模型时不会被向量模型抢走', r2.apiId, 'json-api')
}

/* ---------- 4. 显式指定优先 ---------- */
{
  const r = pickInstructionFallback({ candidates: [MAIN, JSON_API], step2ApiId: 'main-api', explicitApiId: 'main-api' })
  eq('显式指定就用它（哪怕等于第 2 步）', r.apiId, 'main-api')

  const r2 = pickInstructionFallback({ candidates: [MAIN, JSON_API], step2ApiId: 'json-api', explicitApiId: 'main-api' })
  eq('显式指定的模型可用 · 不被自动逻辑覆盖', r2.apiId, 'main-api')
}

/* ---------- 5. 显式指定不可用：自动兜底 + 说清理由 ---------- */
{
  const r = pickInstructionFallback({ candidates: [MAIN, JSON_API, OFF], step2ApiId: 'main-api', explicitApiId: 'off-api' })
  eq('指定的模型被停用 · 自动改用别的', r.apiId, 'json-api')
  check('指定的模型被停用 · 理由里说明原因', /不可用/.test(r.reason), r.reason)

  const r2 = pickInstructionFallback({ candidates: [MAIN], step2ApiId: 'main-api', explicitApiId: 'deleted-api' })
  eq('指定的模型已被删除 · 又没有别的可用 → 不兜底', r2.apiId, null)
}

/* ---------- 6. 空输入不炸 ---------- */
{
  eq('没有候选 · 返回 null', pickInstructionFallback({ candidates: [], step2ApiId: 'main-api' }).apiId, null)
  eq('candidates 不是数组也不炸', pickInstructionFallback({ candidates: null, step2ApiId: 'main-api' }).apiId, null)
  eq("'default' 等同于自动", pickInstructionFallback({ candidates: [MAIN, JSON_API], step2ApiId: 'main-api', explicitApiId: 'default' }).apiId, 'json-api')
}

console.log(`\n第3步兜底模型回归：${pass} 通过 / ${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.error('  ✗ ' + f)
  process.exit(1)
}
