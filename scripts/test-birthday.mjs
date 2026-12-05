/**
 * 「生辰」识别与兜底逻辑的回归测试
 *
 * 直接 `node scripts/test-birthday.mjs`
 *
 * 锁的是什么：
 *   · 创角传进来的 `{ 年: 0, 月: 1, 日: 1 }` 是**占位值**，不算既有生日 ——
 *     当成既有生日就会绕开随机摇生辰那段，全服主角又回到「人人正月初一」。
 *   · AI 真的给了 `{ 年: 1034, 月: 1, 日: 1 }`（有年份的正月初一）必须照用，不能被改掉。
 *   · 本流程自己摇的半成品（年 0/-1 + 月日已定）要能被 resolveBirthday 挑中。
 *   · 一个真值都没有时，兜底必须摇出生辰，而不是回落 1 月 1 日。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-birthday')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.copyFileSync(
  path.join(root, 'src/engine/rules/character/lifespanCalculator.ts'),
  path.join(outDir, 'lifespanCalculator.ts'),
)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'lifespanCalculator.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const { hasRealBirthday, resolveBirthday, birthdateFromAgeWithBirthday } = await import(
  pathToFileURL(path.join(outDir, 'lifespanCalculator.js')).href
)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

// ---- 占位值识别 ----
check('创角占位 {0,1,1} 不算真生辰', hasRealBirthday({ 年: 0, 月: 1, 日: 1 }), false)
// 1.1.4 起占位判定收紧为「仅 0 年正月初一」，负年份的正月初一是真实生辰
check('负年份正月初一算真生辰', hasRealBirthday({ 年: -1, 月: 1, 日: 1 }), true)
check('undefined 不算', hasRealBirthday(undefined), false)
check('null 不算', hasRealBirthday(null), false)
check('字符串不算', hasRealBirthday('1月1日'), false)
check('空对象不算', hasRealBirthday({}), false)

// ---- 真值识别 ----
check('AI 给的正月初一（有年份）照用', hasRealBirthday({ 年: 1034, 月: 1, 日: 1 }), true)
check('本流程摇的半成品（年 0 + 月日已定）算真值', hasRealBirthday({ 年: 0, 月: 7, 日: 9 }), true)
check('年 -1 但月日已定算真值', hasRealBirthday({ 年: -1, 月: 12, 日: 20 }), true)
check('月份越界不算', hasRealBirthday({ 年: 1034, 月: 13, 日: 1 }), false)
check('日越界不算', hasRealBirthday({ 年: 1034, 月: 3, 日: 32 }), false)
check('AI 写 30 日不否定（交给下游夹到 28）', hasRealBirthday({ 年: 1034, 月: 3, 日: 30 }), true)

// ---- 优先级：存档真值 > 本流程半成品 > 占位值 ----
check('真值优先于半成品', resolveBirthday([
  { 年: 1034, 月: 3, 日: 5 },
  { 年: 0, 月: 7, 日: 9 },
]), { 月: 3, 日: 5 })

check('[核心] 占位值不挡住半成品', resolveBirthday([
  { 年: 0, 月: 1, 日: 1 },
  { 年: 0, 月: 7, 日: 9 },
  { 年: 0, 月: 1, 日: 1 },
]), { 月: 7, 日: 9 })

check('只有占位值时另摇一个', (() => {
  const got = resolveBirthday([{ 年: 0, 月: 1, 日: 1 }])
  return got.月 >= 1 && got.月 <= 12 && got.日 >= 1 && got.日 <= 28
})(), true)

check('没有候选也要有生辰', (() => {
  const got = resolveBirthday([])
  return got.月 >= 1 && got.月 <= 12 && got.日 >= 1 && got.日 <= 28
})(), true)

// ---- 年份反推：生日未到要退一年 ----
check('生日已过：年 = 当前年 - 年龄', birthdateFromAgeWithBirthday(16, { 年: 1050, 月: 8, 日: 10 }, { 月: 3, 日: 5 }), {
  年: 1034, 月: 3, 日: 5, 小时: 0, 分钟: 0,
})
check('生日未到：年份再退一年', birthdateFromAgeWithBirthday(16, { 年: 1050, 月: 3, 日: 10 }, { 月: 12, 日: 20 }), {
  年: 1033, 月: 12, 日: 20, 小时: 0, 分钟: 0,
})
check('日超 28 由下游夹住', birthdateFromAgeWithBirthday(16, { 年: 1050, 月: 8, 日: 10 }, { 月: 3, 日: 31 }), {
  年: 1034, 月: 3, 日: 28, 小时: 0, 分钟: 0,
})

if (fails.length) {
  console.error('\n生辰逻辑：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n生辰逻辑测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`生辰逻辑测试：${pass} 通过，0 失败`)
