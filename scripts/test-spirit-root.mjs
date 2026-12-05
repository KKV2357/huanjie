/**
 * NPC 灵根「未知 → 坍缩」规则（constants/spiritRootCollapse）的回归测试
 *
 * 直接 `node scripts/test-spirit-root.mjs`：
 * 把 spiritRootCollapse.ts 连同它唯一依赖 data/spiritRoots.ts 一起编译到 .tmp-root 再断言。
 *
 * 锁住用户 2026-11-20 定下的口径：
 *   1. 未探明的 NPC 不写灵根 → 界面「未知」，**不等于无灵根**
 *   2. 凡人：「没灵根的凡人」→ 五项各 1~3 点，任一项都不到 10，评级无灵根
 *   3. 指定属性 + 档位：「火属性地灵根」→ 火取该档基准值（70~89 之间），
 *      其余四系均分剩余额度，任何一项都不得超过主属性，五项合计 ≤100
 *   4. 模型写歪的点数（主属性不到档、其它项反超、总额超 100）由系统收回规则内
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-root')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

fs.copyFileSync(path.join(root, 'src/shared/constants/spiritRootCollapse.ts'), path.join(outDir, 'spiritRootCollapse.ts'))
fs.copyFileSync(path.join(root, 'src/shared/data/spiritRoots.ts'), path.join(outDir, 'spiritRoots.ts'))
// 源码用 @/ 别名，单文件编译解析不了，换成同目录相对路径
fs.writeFileSync(
  path.join(outDir, 'spiritRootCollapse.ts'),
  fs
    .readFileSync(path.join(outDir, 'spiritRootCollapse.ts'), 'utf8')
    .replace(/from '@\/shared\/data\/spiritRoots'/g, "from './spiritRoots'")
)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'spiritRootCollapse.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck'
  ],
  { cwd: root, stdio: 'inherit' }
)

// tsc 编出来的 import 不带扩展名，Node ESM 不认，补成 .js
const emitted = path.join(outDir, 'spiritRootCollapse.js')
fs.writeFileSync(
  emitted,
  fs.readFileSync(emitted, 'utf8').replace(/from '\.\/spiritRoots'/g, "from './spiritRoots.js'")
)

const S = await import(pathToFileURL(emitted).href)
const R = await import(pathToFileURL(path.join(outDir, 'spiritRoots.js')).href)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1
  } else {
    fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
  }
}
const total = (p) => R.sumElementPoints(p)
const maxOf = (p) => R.maxElementPoints(p)

// —— 1. 凡人：五项都低到不可能是修士 ——
const mortal = S.collapseMortalRoot()
check('凡人-五项之和 ≤10', total(mortal) <= 10, true)
check('凡人-任一项都 <10', maxOf(mortal) < 10, true)
check('凡人-评级是无灵根', R.spiritRootGrade(mortal), '无灵根')
check('凡人-没有可修行的元素', R.practiceElements(mortal), [])
// 说了偏哪个属性也只是「略偏」，上限 9 点，不能偏出修仙门槛
const mortalFire = S.collapseMortalRoot('火')
check('凡人-偏火给到区间上沿 9 点', mortalFire.火, 9)
check('凡人-偏火仍不可修行', R.spiritRootGrade(mortalFire), '无灵根')
check('凡人-任一项都在 0~9 之间', ['金', '木', '水', '火', '土'].every((e) => mortalFire[e] >= 0 && mortalFire[e] <= 9), true)
// 0 也是合法值：「某系一点没有」说得通
check('凡人-可以有一项为 0', R.spiritRootGrade({ 金: 0, 木: 1, 水: 1, 火: 9, 土: 1 }), '无灵根')

// —— 2. 火·地灵根：主属性落在 70~89，其余均分，谁都不许反超 ——
const fireEarth = S.collapseElementRoot('火', '地灵根')
check('地灵根-火 = 80（>70 且 <90）', fireEarth.火, 80)
check('地灵根-其余四系各 5', [fireEarth.金, fireEarth.木, fireEarth.水, fireEarth.土], [5, 5, 5, 5])
check('地灵根-合计正好 100', total(fireEarth), 100)
check('地灵根-评级是地灵根', R.spiritRootGrade(fireEarth), '地灵根')
check('地灵根-没有一项超过主属性', maxOf(fireEarth), fireEarth.火)

// —— 3. 其它档位都不越档，且「不必用满 100」 ——
const fireHeaven = S.collapseElementRoot('火', '天灵根')
check('天灵根-火 = 95', fireHeaven.火, 95)
check('天灵根-其余各 1（额度被主属性占住）', [fireHeaven.金, fireHeaven.木, fireHeaven.水, fireHeaven.土], [1, 1, 1, 1])
check('天灵根-合计 99，不为凑满硬加', total(fireHeaven), 99)
check('天灵根-评级是天灵根', R.spiritRootGrade(fireHeaven), '天灵根')
const fireMid = S.collapseElementRoot('火', '中灵根')
check('中灵根-火 = 60', fireMid.火, 60)
check('中灵根-其余各 10（刚好可修）', [fireMid.金, fireMid.木, fireMid.水, fireMid.土], [10, 10, 10, 10])
const fireFake = S.collapseElementRoot('火', '伪灵根')
check('伪灵根-火 = 40', fireFake.火, 40)
check('伪灵根-其余各 12（封顶，超过 10 也能修）', [fireFake.金, fireFake.木, fireFake.水, fireFake.土], [12, 12, 12, 12])
check('伪灵根-合计 88，不必用满 100', total(fireFake), 88)
check('伪灵根-其余仍不超过主属性', maxOf(fireFake), fireFake.火)
check('伪灵根-评级是伪灵根', R.spiritRootGrade(fireFake), '伪灵根')
const fireWaste = S.collapseElementRoot('火', '废灵根')
check('废灵根-火 = 25', fireWaste.火, 25)
check('废灵根-其余各 12（不被主属性反超）', [fireWaste.金, fireWaste.木, fireWaste.水, fireWaste.土], [12, 12, 12, 12])
check('废灵根-合计 73', total(fireWaste), 73)
check('废灵根-其余五系都不反超', maxOf(fireWaste), 25)

// —— 3b. 其他四系「都有值、不独大」 ——
for (const g of ['天灵根', '地灵根', '中灵根', '伪灵根', '废灵根']) {
  const p = S.collapseElementRoot('火', g)
  check(`${g}-其余四系没有一项为 0`, ['金', '木', '水', '土'].every((e) => p[e] > 0), true)
  check(`${g}-没有哪一项追平主属性`, ['金', '木', '水', '土'].every((e) => p[e] < p.火), true)
  check(`${g}-合计不超过 100`, total(p) <= 100, true)
}

// —— 4. 校正模型写歪的点数 ——
const badLow = S.normalizeCollapsedRoot({ 金: 5, 木: 5, 水: 5, 火: 65, 土: 5 }, { element: '火', grade: '地灵根' })
check('校正-火 65（中灵根）被提到地灵根下界 70', badLow.火, 70)
const okRange = S.normalizeCollapsedRoot({ 金: 5, 木: 5, 水: 5, 火: 72, 土: 5 }, { element: '火', grade: '地灵根' })
check('校正-火 72 已在地灵根区间内，不动它', okRange.火, 72)
const badHigh = S.normalizeCollapsedRoot({ 金: 0, 木: 0, 水: 0, 火: 95, 土: 0 }, { element: '火', grade: '地灵根' })
check('校正-火 95 压回地灵根上界 89', badHigh.火, 89)
const badOver = S.normalizeCollapsedRoot({ 金: 40, 木: 30, 水: 20, 火: 80, 土: 10 }, { element: '火', grade: '地灵根' })
check('校正-其它项不得超过主属性', maxOf(badOver), badOver.火)
check('校正-总额收到 100', total(badOver) <= 100, true)
check('校正-削的是其他项，主属性不被砍', badOver.火, 80)
const badMortal = S.normalizeCollapsedRoot({ 金: 20, 木: 15, 水: 10, 火: 25, 土: 10 }, {})
check('校正-凡人被写成修士点数 → 每项压回 9 以内', maxOf(badMortal) <= 9, true)
check('校正-凡人某项 20 点压到 9（不能到 10）', S.normalizeCollapsedRoot({ 金: 20, 木: 0, 水: 0, 火: 0, 土: 0 }, {}).金, 9)

// 用户 2026-11-20 给的合格例子：不必用满 100，也不要求各系相等
const userOk = S.normalizeCollapsedRoot({ 金: 4, 木: 14, 水: 11, 火: 51, 土: 1 }, { element: '火', grade: '中灵根' })
check('校正-「火51 木14 土1 金4 水11」原样保留', userOk, { 金: 4, 木: 14, 水: 11, 火: 51, 土: 1 })
check('校正-上述合计只有 81，不到 100 也合法', total(userOk), 81)
const userLow = S.normalizeCollapsedRoot({ 金: 0, 木: 0, 水: 0, 火: 51, 土: 0 }, { element: '火', grade: '中灵根' })
check('校正-火 51 已是中灵根，不会被拔到基准 60', userLow.火, 51)
// 「火51 木49」不违背中灵根评价，只是不好看：校正只管合规，不强行打散
const userUgly = S.normalizeCollapsedRoot({ 金: 0, 木: 49, 水: 0, 火: 51, 土: 0 }, { element: '火', grade: '中灵根' })
check('校正-「火51 木49」合规就放行（审美交给提示词）', userUgly, { 金: 0, 木: 49, 水: 0, 火: 51, 土: 0 })

// —— 5. 未知态判定 ——
check('未知-null', S.isUnknownRoot(null), true)
check('未知-undefined', S.isUnknownRoot(undefined), true)
check('未知-空串', S.isUnknownRoot(''), true)
check('未知-「未知灵根」', S.isUnknownRoot('未知灵根'), true)
check('未知-空对象', S.isUnknownRoot({}), true)
check('未知-全零点数', S.isUnknownRoot({ 五行点数: { 金: 0, 木: 0, 水: 0, 火: 0, 土: 0 } }), true)
check('未知-只有占位名', S.isUnknownRoot({ 名称: '未知' }), true)
check('已探明-有正点数', S.isUnknownRoot({ 五行点数: { 金: 0, 木: 0, 水: 0, 火: 80, 土: 5 } }), false)
check('已探明-写了具体名称', S.isUnknownRoot({ 名称: '火属性地灵根' }), false)
check('已探明-明确是无灵根（凡人结论）', S.isUnknownRoot({ 名称: '无灵根' }), false)

// —— 6. 整条档案校正：名称说地灵根、点数乱写 ——
const fixedRoot = S.normalizeNpcSpiritRoot({
  名称: '火属性地灵根',
  五行点数: { 金: 30, 木: 30, 水: 30, 火: 12, 土: 30 }
})
check('档案校正-火被提到地灵根下界 70', fixedRoot.五行点数.火, 70)
check('档案校正-其余四系按比例缩到 100 点以内', total(fixedRoot.五行点数), 98)
check('档案校正-属性按新点数重算（只剩火可修）', fixedRoot.属性, ['火'])
check('档案校正-评级与点数一致', fixedRoot.评级, '地灵根')
const keptRoot = S.normalizeNpcSpiritRoot({
  名称: '火属性地灵根',
  五行点数: { 金: 5, 木: 5, 水: 5, 火: 80, 土: 5 }
})
check('档案校正-本来就合规的灵根一点不动', keptRoot.五行点数, { 金: 5, 木: 5, 水: 5, 火: 80, 土: 5 })
check('档案校正-合规时属性只标可修的（各 5 点不可修）', keptRoot.属性, ['火'])
const unknownRoot = S.normalizeNpcSpiritRoot(null)
check('档案校正-未探明原样保留', unknownRoot, null)

// —— 7. 档位/属性名解析要能吃下玩家的口语 ——
check('解析档位-「火属性地灵根」', S.parseGrade('火属性地灵根'), '地灵根')
check('解析档位-「地灵根·火」', S.parseGrade('地灵根·火'), '地灵根')
check('解析档位-「天品」', S.parseGrade('天品'), '天灵根')
check('解析档位-「没灵根的凡人」', S.parseGrade('没灵根的凡人'), '无灵根')
check('解析属性-「火属性」', S.parseElement('火属性'), '火')
check('解析属性-「土系」', S.parseElement('土系'), '土')

// —— 8. 提示词必须把两条口径都写清楚 ——
const text = S.SPIRIT_ROOT_COLLAPSE_RULE_TEXT
if (process.env.DUMP) console.log(text)
check('提示词含「没探明不要写灵根字段」', /没探明的 NPC，不要写 灵根 字段/.test(text), true)
check('提示词强调未知不等于无灵根', /不是"无灵根"/.test(text), true)
check('提示词含凡人 ≤10 的口径', /任一项都不要到 10 点/.test(text), true)
check('提示词含各档基准值', /天灵根 95｜地灵根 80｜中灵根 60｜伪灵根 40｜废灵根 25/.test(text), true)
check('提示词含各档区间（允许 51 这种非基准值）', /中灵根 50~69/.test(text), true)
check('提示词写明其余四系不超过主属性', /任何一项都不得超过主属性/.test(text), true)
check('提示词含中灵根示例 火60/各10', /火·中灵根」→ 火 60、其余各 10/.test(text), true)
check('提示词写明不必用满 100', /不必用满 100 点/.test(text), true)
check('提示词要求其余四系尽量不为 0', /尽量都不为 0/.test(text) && /火51 木14 土1 金4 水11/.test(text), true)
check('提示词禁止某一项独吞', /不能有哪一项独吞/.test(text) && /火51 木49/.test(text), true)
// 提示词是模板字符串，运行时会求值成具体数字；源码里看到的 ${...} 不应残留到实际文本
check('提示词里没有未求值的模板占位符', /\$\{/.test(text), false)
check('提示词里没有 TS 类型断言残留', /as CollapsibleGrade/.test(text), false)

fs.rmSync(outDir, { recursive: true, force: true })

if (fails.length) {
  console.log(`\n失败 ${fails.length} 条：`)
  for (const f of fails) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log(`test-spirit-root: ${pass} 项断言全部通过`)
