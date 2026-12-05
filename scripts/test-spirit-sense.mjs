/**
 * 神识规则（constants/spiritSense）的回归测试
 *
 * 直接 `node scripts/test-spirit-sense.mjs`：
 * 把 spiritSense.ts 连同它唯一依赖 fateAttributes.ts 一起编译到 .tmp-spirit 再断言。
 *
 * 锁住用户 2026-11-20 定下的口径：
 *   1. 神识上限 = 精神 × 10（凡人也一样）
 *   2. 外放半径 = 精神（米），仅修士；凡人恒 0
 *   3. 外放消耗 = 半径每米每秒 1 点
 *   4. 分档：≤60% 疲惫 → ≤50% 困倦 → ≤40% 站着能睡着 → ≤30% 倒头就睡（意志可强撑）→ ≤10% 强制关机 → 归零死
 *   5. 恢复：休息一小时回「5% + (精神−10)×0.1%」的神识总量；精神10 睡 8 小时回 40%
 *   6. 凡人日常一天耗上限 40%（与 8 小时睡眠正好闭环）
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-spirit')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// 重构后 spiritSense.ts 用 `@/shared/constants/fateAttributes` 引用同目录依赖，
// 扁平复制后把别名折成 `./fateAttributes`
for (const f of ['spiritSense.ts', 'fateAttributes.ts']) {
  const code = fs
    .readFileSync(path.join(root, 'src/shared/constants', f), 'utf8')
    .replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1'")
  fs.writeFileSync(path.join(outDir, f), code)
}
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'spiritSense.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck'
  ],
  { cwd: root, stdio: 'inherit' }
)

// tsc 编出来的 import 不带扩展名，Node 的 ESM 解析器不认，这里补成 .js
const emitted = path.join(outDir, 'spiritSense.js')
fs.writeFileSync(
  emitted,
  fs.readFileSync(emitted, 'utf8').replace(/from '\.\/fateAttributes'/g, "from './fateAttributes.js'")
)

const S = await import(pathToFileURL(emitted).href)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (actual === expected) {
    pass += 1
  } else {
    fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
  }
}
const near = (a, b) => Math.abs(a - b) < 1e-9

// —— 1. 上限 = 精神 × 10 ——
check('凡人基准 精神10 → 神识100', S.spiritCapOf(10), 100)
check('精神3 → 30', S.spiritCapOf(3), 30)
check('渡劫后期 精神500 → 5000', S.spiritCapOf(500), 5000)
check('精神0 → 0', S.spiritCapOf(0), 0)

// —— 2. 外放半径 = 精神（米），仅修士 ——
check('练气 精神10 → 10 米', S.spiritRangeOf(10, true), 10)
check('渡劫后期 精神500 → 500 米', S.spiritRangeOf(500, true), 500)
check('凡人 精神10 → 0 米（不能外放）', S.spiritRangeOf(10, false), 0)
check('凡人 精神100 → 仍然 0 米', S.spiritRangeOf(100, false), 0)
check('半径 = 上限 ÷ 10 恒成立', S.spiritRangeOf(37, true) === Math.trunc(S.spiritCapOf(37) / 10), true)

// —— 3. 外放消耗：每米每秒 1 点 ——
check('外放 10 米 = 10 点/秒', S.scanDrainPerSecond(10), 10)
check('外放 500 米 = 500 点/秒', S.scanDrainPerSecond(500), 500)
check('不外放不消耗', S.scanDrainPerSecond(0), 0)
check('精神10修士一直全开 10 米，满格只够 10 秒', S.scanSecondsLeft(100, 10), 10)
check('只剩 25 点时只够 2 秒', S.scanSecondsLeft(25, 10), 2)

// —— 4. 分档（60 / 50 / 40 / 30 四条线，再加 10 的关机线） ——
check('满格 = 清醒', S.spiritConditionOf(100, 100), '清醒')
check('61% = 清醒', S.spiritConditionOf(61, 100), '清醒')
check('60% = 疲惫', S.spiritConditionOf(60, 100), '疲惫')
check('51% = 疲惫', S.spiritConditionOf(51, 100), '疲惫')
check('50% = 困倦', S.spiritConditionOf(50, 100), '困倦')
check('41% = 困倦', S.spiritConditionOf(41, 100), '困倦')
check('40% = 站着能睡着', S.spiritConditionOf(40, 100), '站着能睡着')
check('31% = 站着能睡着', S.spiritConditionOf(31, 100), '站着能睡着')
check('30% = 倒头就睡', S.spiritConditionOf(30, 100), '倒头就睡')
check('11% = 倒头就睡', S.spiritConditionOf(11, 100), '倒头就睡')
check('10% = 强制关机（大脑自动关机，意志挡不住）', S.spiritConditionOf(10, 100), '强制关机')
check('1 = 强制关机（还没死）', S.spiritConditionOf(1, 100), '强制关机')
check('0 = 死亡（凡修一律）', S.spiritConditionOf(0, 100), '死亡')
check('负数也判死亡', S.spiritConditionOf(-5, 100), '死亡')

// —— 5. 恢复：休息一小时回「5% + (精神−10)×0.1%」 ——
check('精神10 → 5%/小时', near(S.restRecoverRatioPerHour(10), 0.05), true)
check('精神20 → 6%/小时', near(S.restRecoverRatioPerHour(20), 0.06), true)
check('精神5 → 4.5%/小时', near(S.restRecoverRatioPerHour(5), 0.045), true)
check('精神1 → 4.1%/小时', near(S.restRecoverRatioPerHour(1), 0.041), true)
check('精神10 神识100 一小时回 5 点', S.restRecoverPointsPerHour(100, 10), 5)
check('精神20 神识200 一小时回 12 点', S.restRecoverPointsPerHour(200, 20), 12)
// 8 小时 × 5% = 40%：正好抵掉一天的正常疲惫
check('精神10 睡8小时回 40 点（= 上限 40%）', S.sleepRecoverPoints(60, 100, 10, 8), 40)
check('睡再久也不超过上限', S.sleepRecoverPoints(90, 100, 10, 8), 10)
check('已满格不会倒扣', S.sleepRecoverPoints(100, 100, 10, 8), 0)
check('精神20 睡8小时回 96 点（200×6%×8）', S.sleepRecoverPoints(40, 200, 20, 8), 96)
check('从 60 起 精神10 睡满要 8 小时', S.restHoursToFull(60, 100, 10), 8)
check('从 90 起 精神10 睡满要 2 小时', S.restHoursToFull(90, 100, 10), 2)
check('已满格返回 0 小时', S.restHoursToFull(100, 100, 10), 0)

// —— 6. 外放半径可收窄：消耗按"实际盯住的距离"算，不按上限算 ——
const MAX_RANGE_10 = S.spiritRangeOf(10, true) // 精神10的修士，外放上限 10 米
check('收到 3 米后每秒只烧 3 点', S.scanDrainPerSecond(3), 3)
check('满格 100 点只盯 3 米能撑 33 秒', S.scanSecondsLeft(100, 3), 33)
// 两段式：全开扫 1 秒定位 → 认出 3 米外有动静 → 收到 3 米盯住
const afterWideSweep = 100 - S.scanDrainPerSecond(MAX_RANGE_10) * 1
check('全开扫 1 秒后剩 90 点', afterWideSweep, 90)
check('剩 90 点收到 3 米能盯 30 秒', S.scanSecondsLeft(afterWideSweep, 3), 30)
check('收窄后比一直全开耐用 3 倍以上', S.scanSecondsLeft(afterWideSweep, 3) >= S.scanSecondsLeft(90, 10) * 3, true)

// —— 7. 日常消耗与睡眠闭环 ——
check('凡人一天耗上限 40%（神识100 → 40）', S.dailySpiritDrain(100), 40)
check('消耗 40% + 睡 8 小时回 40% 正好打平', S.dailySpiritDrain(100), S.sleepRecoverPoints(60, 100, 10, 8))

// —— 提示词串必须把关键口径都写出来，且数字随常量走 ——
const text = S.SPIRIT_SENSE_RULE_TEXT
check('提示词含外放半径「上限」口径', /外放半径\*\*上限\*\*\(米\) = 精神值/.test(text), true)
check('提示词写明半径能收窄、扣的是实际盯住的距离', /半径能收窄/.test(text) && /实际盯住的距离/.test(text), true)
check('提示词含先广后窄的探查示例', /先广后窄/.test(text) && /收到3米/.test(text), true)
check('提示词含每米每秒 1 点的消耗', /半径每1米、每秒1点/.test(text), true)
check(
  '提示词含四条分档线',
  /≤60% → 疲惫/.test(text) && /≤50% → 困倦/.test(text) && /≤40% → 站着都能睡着/.test(text) && /≤30% → 倒头就睡/.test(text),
  true
)
check('提示词含 10% 强制关机且写明意志挡不住', /≤10% → 大脑强制关机/.test(text) && /再强的意志力也挡不住/.test(text), true)
check('30% 那档写明「一放松就睡着、但还能靠意志强撑」', /只要一放松就会立刻睡着/.test(text) && /还能靠意志力强撑/.test(text), true)
check('提示词写明归零即死且不分凡修', /归零 → \*\*死\*\*/.test(text) && /不管凡人和修士/.test(text), true)
check('提示词含恢复公式 5% + 每点 0.1%', /5% \+\(精神−10\)×0\.1%/.test(text), true)
check('提示词写明 8 小时回 40%', /睡足8小时回40%/.test(text), true)
check('提示词写明不足一觉要按小时折算', /睡不满8小时按小时折算/.test(text), true)
check('提示词写明神识攻击打到 0 即死', /≤0当场死亡/.test(text), true)

fs.rmSync(outDir, { recursive: true, force: true })

if (fails.length) {
  console.log(`\n失败 ${fails.length} 条：`)
  for (const f of fails) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log(`test-spirit-sense: ${pass} 项断言全部通过`)
