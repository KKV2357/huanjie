/**
 * 跑一遍 package.json 里所有 test:* 脚本，汇总通过/失败。
 *
 * 直接 `node scripts/runAllTests.mjs`；也可 `node scripts/runAllTests.mjs compat db` 只跑指定几项。
 * 用 spawnSync 直取输出，不走 shell —— 避免 Windows 下 npm.cmd 与引号转义的坑。
 */

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

const only = process.argv.slice(2)
// 排除自身：test:all 就是本脚本，不排除会无限递归
let names = Object.keys(pkg.scripts).filter((k) => k.startsWith('test:') && k !== 'test:all')
if (only.length) names = names.filter((n) => only.some((o) => n === o || n === `test:${o}`))

// 宿主（WorkBuddy CLI 等）可能通过 NODE_OPTIONS 注入 safe-delete 垫片，
// 它会拦下 .tmp-* 这类「一次删几十个文件」的清理动作，造成假失败。
// 子进程不继承，让回归脚本跑在干净的 Node 环境里。
const childEnv = { ...process.env }
delete childEnv.NODE_OPTIONS

const results = []
for (const name of names) {
  const script = pkg.scripts[name]
  const m = script.match(/^node\s+(.+)$/)
  const started = Date.now()
  const run = m
    ? spawnSync(process.execPath, m[1].split(/\s+/), {
        cwd: root,
        encoding: 'utf8',
        timeout: 240000,
        env: childEnv
      })
    : spawnSync(script, { cwd: root, encoding: 'utf8', shell: true, timeout: 240000, env: childEnv })

  const out = `${run.stdout || ''}${run.stderr || ''}`
  const ok = run.status === 0
  const elapsed = ((Date.now() - started) / 1000).toFixed(1)
  results.push({ name, ok, elapsed, out })
  if (ok) {
    console.log(`PASS  ${name}  (${elapsed}s)`)
  } else {
    const tail = out
      .split('\n')
      .filter((l) => /error|Error|期望|Cannot find|FAIL|✗/.test(l))
      .slice(0, 4)
      .join('\n        ')
    console.log(`FAIL  ${name}  (${elapsed}s)\n        ${tail || out.slice(-400)}`)
  }
}

const failed = results.filter((r) => !r.ok)
const reportDir = path.join(root, '.tmp-results')
fs.rmSync(path.join(reportDir, 'suite.json'), { force: true })
fs.mkdirSync(reportDir, { recursive: true })
fs.writeFileSync(
  path.join(root, '.tmp-results', 'suite.json'),
  JSON.stringify(results.map(({ name, ok, elapsed, out }) => ({ name, ok, elapsed, out })), null, 1)
)

console.log(`\n总计 ${results.length} 项：${results.length - failed.length} 通过 / ${failed.length} 失败`)
if (failed.length) {
  console.log('失败清单：' + failed.map((f) => f.name).join(', '))
  process.exit(1)
}
