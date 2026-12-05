/**
 * 「正文抢救」回归测试（用户 2026-11-21 反馈）
 *
 * 反馈原话：「我刚刚明明看到正文已经流式生成了，为什么又被吞了？」
 *
 * 现场成因：正文已经流到屏幕上，收尾时上游断流 / 取消 / 整包解析不出 JSON，
 * 上层判定本回合失败 → 清空缓冲 → 屏幕上那段正文一起消失。
 * 而那段文字其实还在前端流式缓冲里，只是没人去取。
 *
 * 这里锁住抢救口径：
 *   1. 结构化响应没有正文时，必须能从流式缓冲里捞回来
 *   2. JSON 外壳（含被截断的外壳）要剥干净，不能把 `{"text":…` 当正文
 *   3. 失败占位符 / 拒答 / 残片（<60 字）不抢救，否则存档会烂
 *   4. 结尾不像句末时标 truncated，正文仍然提交
 *
 * 直接 `node scripts/test-narrative-salvage.mjs`。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-salvage')
const tscBin = path.join(root, 'node_modules/typescript/bin/tsc')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

try {
  execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-salvage.json'], {
    cwd: root,
    stdio: 'pipe',
  })
} catch (e) {
  const msg = String((e && (e.stdout || e.stderr)) || '')
  if (!fs.existsSync(resolveTmp(outDir, 'narrativeSalvage.js'))) {
    console.error('编译失败，产物没有生成：\n' + msg)
    process.exit(1)
  }
}

/** tsc 产物里 import 没带 .js 后缀，补上才能被 node ESM 解析 */
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  )
for (const file of walk(outDir)) {
  if (!file.endsWith('.js')) continue
  const src = fs.readFileSync(file, 'utf8')
  const patched = src
    .replace(/from '(\.{1,2}\/[^']+?)'/g, (m, spec) => (spec.endsWith('.js') ? m : `from '${spec}.js'`))
    .replace(/from '@\/([^']+?)'/g, (m, spec) => {
      const target = path.join(outDir, spec.endsWith('.js') ? spec : `${spec}.js`)
      const rel = path.relative(path.dirname(file), target).split(path.sep).join('/')
      return `from '${rel.startsWith('.') ? rel : `./${rel}`}'`
    })
  if (patched !== src) fs.writeFileSync(file, patched)
}

const M = await import(pathToFileURL(resolveTmp(outDir, 'narrativeSalvage.js')).href)
const { salvageNarrative, rejectReasonOf, looksLikeJsonShell, SALVAGE_MIN_CHARS } = M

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

const BODY =
  '溪水从石缝里渗出来，凉气顺着脚踝往上爬。你把湿透的外衫拧了一把，水珠落在青苔上，' +
  '溅起几点细碎的光。远处有人在唤谁的名字，声音被雾气吃掉了一半。'

/* ---------- 1. 用户报的那一幕：正文在流里，结构化响应是空的 ---------- */
{
  const r = salvageNarrative({ fromResponse: '', fromStream: BODY })
  eq('结构化响应为空 · 从流式缓冲救回正文', r.source, 'stream')
  eq('救回的正文与屏幕上看到的一字不差', r.text, BODY)
  eq('结尾是句号 · 不标截断', r.truncated, false)
}

/* ---------- 2. JSON 外壳要剥干净 ---------- */
{
  const wrapped = JSON.stringify({ text: BODY, mid_term_memory: '桥下歇脚', tavern_commands: [] })
  const r1 = salvageNarrative({ fromStream: wrapped })
  eq('完整 JSON 外壳 · 只取 text', r1.text, BODY)

  // 流式被掐断：JSON 没闭合，text 字符串本身也停在半句上
  const cutBody = BODY.slice(0, BODY.length - 1)
  const cut = `{"text":"${cutBody}`
  const r2 = salvageNarrative({ fromStream: cut })
  check('半截 JSON 外壳 · 能取出已写出的正文', r2.text.length > 40 && !r2.text.startsWith('{'), r2.text.slice(0, 40))
  eq('半截 JSON · 正文停在半句，标记为截断', r2.truncated, true)
}

/* ---------- 3. 结构化响应优先 ---------- */
{
  const r = salvageNarrative({ fromResponse: `${BODY}（结构化）`, fromStream: `${BODY}（流式）` })
  eq('两个来源都有 · 优先用结构化响应', r.source, 'response')
  check('结构化响应内容被采纳', r.text.endsWith('（结构化）'), r.text.slice(-10))
}

/* ---------- 4. 不该抢救的东西 ---------- */
{
  eq('失败占位符不抢救', salvageNarrative({ fromResponse: '（AI生成失败）', fromStream: '' }).source, 'none')
  eq(
    '拒答不抢救',
    salvageNarrative({ fromStream: '很抱歉，我无法为你生成这段内容，因为它违反了相关规定。' }).source,
    'none',
  )
  eq('短残片不抢救', salvageNarrative({ fromStream: '溪水很凉。' }).source, 'none')
  eq('两个来源都空', salvageNarrative({}).source, 'none')
  eq(
    `阈值按 ${SALVAGE_MIN_CHARS} 字算`,
    rejectReasonOf('一'.repeat(SALVAGE_MIN_CHARS - 1)).includes('残片'),
    true,
  )
  eq('刚好达到阈值可以提交', rejectReasonOf('一'.repeat(SALVAGE_MIN_CHARS)), '')
}

/* ---------- 5. thinking 与代码围栏 ---------- */
{
  const withThink = `<thinking>先想想天气</thinking>${BODY}`
  eq('剥掉 thinking 标签', salvageNarrative({ fromStream: withThink }).text, BODY)

  const fenced = '```json\n' + JSON.stringify({ text: BODY }) + '\n```'
  eq('剥掉代码围栏', salvageNarrative({ fromStream: fenced }).text, BODY)
}

/* ---------- 6. 工具函数口径 ---------- */
{
  eq('{"text": 开头认作外壳', looksLikeJsonShell('{"text":"…"}'), true)
  eq('正常正文不是外壳', looksLikeJsonShell(BODY), false)
  // 以【时间】开头的前缀要去掉，落库时会自己再加
  const prefixed = salvageNarrative({ fromStream: `【未时 · 溪畔】${BODY}` })
  check('落库前去掉时间前缀', !prefixed.text.startsWith('【'), prefixed.text.slice(0, 12))
}

console.log(`\n正文抢救回归：${pass} 通过 / ${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.error('  ✗ ' + f)
  process.exit(1)
}
