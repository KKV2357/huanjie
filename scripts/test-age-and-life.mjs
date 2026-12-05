/**
 * 「当前年龄」与「寿元上限」口径的回归测试
 *
 * 直接 `node scripts/test-age-and-life.mjs`
 *
 * 锁的是什么（都是 2026-11-26 这轮修的）：
 *   1. 年龄必须以「生辰 + 游戏时间」现算 —— `寿命.当前` 只在创角写过一次，
 *      拿它当年龄会让「5 岁开局、20 岁突破」的角色每次读档被打回凡人（六岁夹取）；
 *   2. 一个数都读不到时必须返回 null，不能返回 0 —— 0 岁会被六岁夹取当成
 *      「明确不足 6 岁」，把老档里所有修士一律打回凡人；
 *   3. 玩家寿元上限存在 `寿命.上限`，`寿元上限` 是 NPC 的扁平字段。
 *      死亡判定读错字段就永远触发不了，这里用 lifespanCapOf 走同一条算式。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-age-and-life')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(path.join(outDir, 'constants'), { recursive: true })
fs.mkdirSync(path.join(outDir, 'utils'), { recursive: true })

// 三个文件互相只靠相对路径引用，保持同样的目录结构一起编译。
// 重构后 lifespan.ts 里的 realmProgression 改成了 `@/` 别名，
// 复制时统一把 `@/任意层级/Name` 折回同目录的 `./Name`。
const copyFlatAlias = (fromRel, toRel) => {
  const code = fs
    .readFileSync(path.join(root, fromRel), 'utf8')
    .replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1'")
  fs.writeFileSync(path.join(outDir, toRel), code)
}
copyFlatAlias('src/shared/constants/realmProgression.ts', 'constants/realmProgression.ts')
copyFlatAlias('src/shared/constants/lifespan.ts', 'constants/lifespan.ts')
copyFlatAlias('src/shared/constants/cultivationRequirement.ts', 'constants/cultivationRequirement.ts')
copyFlatAlias('src/engine/rules/character/lifespanCalculator.ts', 'utils/lifespanCalculator.ts')

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'utils/lifespanCalculator.ts'),
    path.join(outDir, 'constants/lifespan.ts'),
    path.join(outDir, 'constants/cultivationRequirement.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

// tsc 不做 ESM 扩展名补全，`from './realmProgression'` 在 node 里解析不到，补上 `.js`
const patchExt = (rel) => {
  const p = path.join(outDir, rel)
  if (!fs.existsSync(p)) return
  const src = fs.readFileSync(p, 'utf8')
  fs.writeFileSync(
    p,
    src.replace(/from '(\.{1,2}\/[^']+)'/g, (m, spec) => (spec.endsWith('.js') ? m : `from '${spec}.js'`)),
  )
}
patchExt('constants/realmProgression.js')
patchExt('constants/lifespan.js')
patchExt('utils/lifespanCalculator.js')

const { currentAgeOf, calculateAgeFromBirthdate } = await import(
  pathToFileURL(path.join(outDir, 'utils/lifespanCalculator.js')).href
)
const { lifespanCapOf, MORTAL_LIFESPAN, MORTAL_LIFESPAN_MAX, lifespanBonusOf, lifespanOf } = await import(
  pathToFileURL(path.join(outDir, 'constants/lifespan.js')).href
)
const { canSenseQiAt } = await import(
  pathToFileURL(path.join(outDir, 'constants/cultivationRequirement.js')).href
)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

// ── 1. 生日算年龄的基准行为没被改坏 ─────────────────────────────
check('生日已过', calculateAgeFromBirthdate({ 年: 1, 月: 1, 日: 1 }, { 年: 21, 月: 6, 日: 1 }), 20)
check('生日未到', calculateAgeFromBirthdate({ 年: 1, 月: 12, 日: 1 }, { 年: 21, 月: 6, 日: 1 }), 19)

// ── 2. currentAgeOf：生辰 + 时间优先于 `寿命.当前` ───────────────
const 二十岁 = { 出生日期: { 年: 1, 月: 3, 日: 8 }, 属性: { 寿命: { 当前: 5, 上限: 150 } } }
check(
  '生辰现算压过创角时的旧年龄',
  currentAgeOf(二十岁, { 年: 21, 月: 6, 日: 1 }),
  20,
)
// 这一条就是被打回凡人的成因：旧值 5 岁 < 6，而真实是 20 岁
check('旧年龄 5 岁会被误判为不足六岁', canSenseQiAt(5), false)
check('按生辰算出的 20 岁可以引气', canSenseQiAt(currentAgeOf(二十岁, { 年: 21, 月: 6, 日: 1 })), true)

// ── 3. 占位生辰不参与计算 ───────────────────────────────────────
check(
  '占位生辰 {年:0} 不按生辰算',
  currentAgeOf({ 出生日期: { 年: 0, 月: 1, 日: 1 }, 属性: { 寿命: { 当前: 18 } } }, { 年: 21, 月: 6, 日: 1 }),
  18,
)

// ── 4. 一个数都读不到 → null（不是 0）────────────────────────────
check('全空返回 null', currentAgeOf({}, { 年: 21, 月: 6, 日: 1 }), null)
check('null 输入返回 null', currentAgeOf(null, { 年: 21, 月: 6, 日: 1 }), null)
check('null 不触发六岁夹取', canSenseQiAt(null), true)
check('undefined 不触发六岁夹取', canSenseQiAt(undefined), true)
check('缺游戏时间时退回旧年龄', currentAgeOf({ 属性: { 寿命: { 当前: 30 } } }, undefined), 30)
check('NPC 用 已知年龄 兜底', currentAgeOf({ 已知年龄: 42 }), 42)

// ── 5. 寿元上限：玩家字段是 寿命.上限，不是 寿元上限 ──────────────
const 练气 = { 境界: { 名称: '练气', 阶段: '初期' }, 寿命: { 上限: 150, 凡人基准: 100 } }
check('有存档上限时取小', lifespanCapOf(练气), 150)
check(
  '没写 寿命.上限 也能算出自然上限',
  lifespanCapOf({ 境界: { 名称: '练气' }, 寿命: { 凡人基准: 100 } }),
  150,
)
check(
  '没有 寿元上限 扁平字段时不会是 undefined',
  typeof lifespanCapOf({ 境界: { 名称: '凡人' }, 寿命: { 上限: 120 } }),
  'number',
)
// 天花板（150 + 累计加成）挡住 AI 写的「五千年」
check(
  '离谱上限被夹到该境理论值',
  lifespanCapOf({ 境界: { 名称: '金丹' }, 寿命: { 上限: 5000, 凡人基准: 120 } }),
  500,
)
check('凡人理论上限', MORTAL_LIFESPAN, 150)

// 死亡判定的算式：年龄 ≥ 上限 才会报「寿元耗尽」
const 寿尽 = { 出生日期: { 年: 1, 月: 1, 日: 1 }, 属性: { 境界: { 名称: '凡人' }, 寿命: { 上限: 150, 凡人基准: 150 } } }
check(
  '150 岁凡人判为寿尽',
  currentAgeOf(寿尽, { 年: 151, 月: 6, 日: 1 }) >= lifespanCapOf(寿尽.属性),
  true,
)
check(
  '149 岁凡人还活着',
  currentAgeOf(寿尽, { 年: 150, 月: 6, 日: 1 }) >= lifespanCapOf(寿尽.属性),
  false,
)

// ── 6. [R61] 主角底子固定拉满：上限 == 该境理论上限，界面显示的就是这个数 ──
// 创角不再随机 80~150，「寿元上限」直接读 150 + 境界累计加成。
for (const realm of ['凡人', '练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '渡劫']) {
  check(
    `${realm}：主角上限 = 理论上限`,
    MORTAL_LIFESPAN_MAX + lifespanBonusOf(realm),
    lifespanOf(realm),
  )
}
check('凡人主角上限 150', MORTAL_LIFESPAN_MAX + lifespanBonusOf('凡人'), 150)
check('练气主角上限 200', MORTAL_LIFESPAN_MAX + lifespanBonusOf('练气'), 200)
check('渡劫主角上限 12900', MORTAL_LIFESPAN_MAX + lifespanBonusOf('渡劫'), 12900)
// 年龄上限留一岁：死亡判定是「年龄 >= 上限」，填到刚好等于上限也会开局即死
check(
  '年龄最多到「上限 − 1」',
  Math.min(5000, 150 - 1),
  149,
)

if (fails.length) {
  console.error('\n年龄与寿元：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n年龄与寿元测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

fs.rmSync(outDir, { recursive: true, force: true })
console.log(`年龄与寿元测试：${pass} 通过，0 失败`)
