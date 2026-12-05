/**
 * 「境界角色的五维 / 精神 / 魅力」回归测试（用户 2026-11-21 反馈）
 *
 * 直接 `node scripts/test-realm-attributes.mjs`：
 * 按 scripts/tsconfig.test-attrs.json 把 attributeCalculation / charmClothing /
 * realmProgression 连同依赖一起编译到 .tmp-attrs，再 import 真函数断言。
 *
 * 锁住的口径：
 *   1. 先天八司存的是**凡俗天赋起点**，属性页「最终」必须先按境界走完成长链
 *      （凡人 → 练气初期 ×2 → 中期 +2 …），不能只做「先天 + 后天」
 *   2. 后天（装备/天赋/功法）是扁平加成，加在走完链之后，不参与倍率
 *   3. 精神的年龄线（每满 10 年 +1）在所有乘算之后才加，且只加一次
 *   4. 悟性 / 气运 不随境界走五维那条链
 *   5. 魅力走「大境界 ×8%…1%」另一条链，由 charmFinalOf 单独算（练气 = ×1.08）
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-attrs')
const tscBin = path.join(root, 'node_modules/typescript/bin/tsc')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// strict 关掉了，数据文件里的类型噪声不该拦住这次编译；产物在就继续
try {
  execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-attrs.json'], {
    cwd: root,
    stdio: 'pipe',
  })
} catch (e) {
  const msg = String((e && (e.stdout || e.stderr)) || '')
  if (!fs.existsSync(path.join(outDir, 'utils/attributeCalculation.js'))) {
    console.error('编译失败，产物没有生成：\n' + msg)
    process.exit(1)
  }
}

/**
 * tsc 不补后缀、也不改写别名：遍历产物，把 './x' 补成 './x.js'，
 * 把 '@/utils/x' 换成指向产物根的真实相对路径。
 */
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

const A = await import(pathToFileURL(resolveTmp(outDir, 'attributeCalculation.js')).href)
const R = await import(pathToFileURL(resolveTmp(outDir, 'realmProgression.js')).href)
const C = await import(pathToFileURL(resolveTmp(outDir, 'charmClothing.js')).href)

const { calculateFinalAttributes } = A
const { finalTierOf, spiritAgeBonus } = R
const { charmFinalOf } = C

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
  check(name, Object.is(actual, expect) || actual === expect, `实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expect)}`)

/** 造一份最小存档：身份里有先天/后天八司与年龄，境界挂在 角色.属性.境界 上 */
const saveWith = (realm, { age = 30, acquired = {} } = {}) => ({
  角色: {
    身份: { 先天八司: null, 后天八司: acquired, 年龄: age },
    属性: realm ? { 境界: realm } : {},
  },
})

const INNATE = { 气血: 11, 体魄: 11, 灵性: 11, 精神: 11, 身法: 11, 悟性: 11, 气运: 11, 魅力: 11 }
const MID_QI = { 名称: '练气', 阶段: '中期' }
const EARLY_QI = { 名称: '练气', 阶段: '初期' }

// ── 1. 练气中期：五维必须走完成长链，不能等于凡人值 ─────────────────────
{
  const r = calculateFinalAttributes({ ...INNATE }, saveWith(MID_QI))
  const tier = finalTierOf(INNATE, '练气', '中期')

  eq('练气中期 · 气血 = 11×2+2 = 24', r.最终八司.气血, 24)
  check('练气中期 · 气血 不等于先天原值 11（防退化）', r.最终八司.气血 !== 11, `实际 ${r.最终八司.气血}`)
  eq('练气中期 · 体魄与气血同口径', r.最终八司.体魄, tier.体魄)
  eq('练气中期 · 灵性走链', r.最终八司.灵性, tier.灵性)
  eq('练气中期 · 身法走链', r.最终八司.身法, tier.身法)
  check('练气中期 · 五维整体大于先天', r.最终八司.气血 > INNATE.气血
    && r.最终八司.体魄 > INNATE.体魄
    && r.最终八司.灵性 > INNATE.灵性
    && r.最终八司.身法 > INNATE.身法, JSON.stringify(r.最终八司))

  // 与「作用」栏（deriveFate / characterStats）同一口径：精神 = 走链 + 年龄线
  eq('练气中期 · 精神 = 走链 + 年龄线(30 岁 +6，每 5 岁 +1)', r.最终八司.精神, tier.精神 + spiritAgeBonus(30))
  eq('练气中期 · 精神与 deriveFate 刻度一致', r.最终八司.精神, 24 + 6)
}

// ── 2. 练气初期：只吃了「凡人 → 练气」那一次 ×2 ───────────────────────
{
  const r = calculateFinalAttributes({ ...INNATE }, saveWith(EARLY_QI))
  eq('练气初期 · 气血 = 11×2 = 22', r.最终八司.气血, 22)
  eq('练气初期 · 精神 = 22 + 6（30 岁）', r.最终八司.精神, 28)
}

// ── 3. 凡人：链路一步没走，最终就是先天本身 ──────────────────────────
{
  const r = calculateFinalAttributes({ ...INNATE }, saveWith({ 名称: '凡人', 阶段: '初期' }, { age: 30 }))
  eq('凡人 · 气血保持 11', r.最终八司.气血, 11)
  eq('凡人 · 精神恒为天赋值 11（不吃年龄线）', r.最终八司.精神, 11)
}

// ── 4. 后天是扁平加成：加在链之后，不参与倍率 ────────────────────────
{
  const r = calculateFinalAttributes({ ...INNATE }, saveWith(MID_QI, { acquired: { 气血: 3 } }))
  eq('练气中期 · 后天 +3 是扁平加 → 24+3', r.最终八司.气血, 27)
  check('练气中期 · 后天不会被 ×2 放大（不是 30）', r.最终八司.气血 !== 30, `实际 ${r.最终八司.气血}`)
  eq('后天八司仍然单独回报', r.后天八司.气血, 3)
}

// ── 5. 悟性 / 气运 不走五维链；魅力交给 charmFinalOf ──────────────────
{
  const r = calculateFinalAttributes({ ...INNATE }, saveWith(MID_QI))
  eq('悟性不随境界走链', r.最终八司.悟性, 11)
  eq('气运不随境界走链', r.最终八司.气运, 11)
  eq('最终八司里的魅力保持先天值（由 charmFinalOf 覆盖）', r.最终八司.魅力, 11)

  const charm = charmFinalOf({ 先天: 11, 境界: MID_QI, 后天: 0 })
  check('练气魅力 = 11×1.08（大境界链）', Math.abs(charm - 11.88) < 1e-9, `实际 ${charm}`)
  check('练气魅力确实高于先天', charm > 11, `实际 ${charm}`)
  eq('凡人魅力不打折也不加', charmFinalOf({ 先天: 11, 境界: { 名称: '凡人', 阶段: '初期' }, 后天: 0 }), 11)
}

// ── 6. 年龄线只加一次（30 岁 +3，不是 +6）────────────────────────────
{
  const r = calculateFinalAttributes({ ...INNATE }, saveWith(EARLY_QI, { age: 30 }))
  const tier = finalTierOf(INNATE, '练气', '初期')
  eq('年龄线不重复叠加：精神 = 22 + 6 = 28', r.最终八司.精神, tier.精神 + 6)
  check('年龄线没有被加两次', r.最终八司.精神 !== tier.精神 + 12, `实际 ${r.最终八司.精神}`)
}

// ── 7. 境界缺失 / 认不出：不许崩，退回凡人口径 ───────────────────────
{
  const noRealm = calculateFinalAttributes({ ...INNATE }, saveWith(null))
  eq('无境界时退回先天值', noRealm.最终八司.气血, 11)
  const junk = calculateFinalAttributes({ ...INNATE }, saveWith({ 名称: '不存在的境界' }))
  check('境界认不出时仍有可用输出', Number.isFinite(junk.最终八司.气血) && junk.最终八司.气血 >= 0,
    `实际 ${junk.最终八司.气血}`)
}

// ── 8. 高境界同样走链（筑基 ≠ 练气）─────────────────────────────────
{
  const qi = calculateFinalAttributes({ ...INNATE }, saveWith(MID_QI))
  const zj = calculateFinalAttributes({ ...INNATE }, saveWith({ 名称: '筑基', 阶段: '初期' }))
  check('筑基初期五维高于练气中期', zj.最终八司.气血 > qi.最终八司.气血,
    `筑基 ${zj.最终八司.气血} vs 练气 ${qi.最终八司.气血}`)
  eq('筑基初期与成长表一致', zj.最终八司.气血, finalTierOf(INNATE, '筑基', '初期').气血)
}

// ── 9. 旧存档读回时按刻度对齐（只升不降）────────────────────────────
{
  const V = await import(pathToFileURL(resolveTmp(outDir, 'vitalFields.js')).href)
  const { raiseVitalCapsToTier } = V

  const owner = { 先天八司: { ...INNATE } }
  // 旧版开局把 AI 写的 220 当上限：五维 24 却说血量 220
  const stale = { 境界: MID_QI, 血量: { 当前: 180, 上限: 220 }, 法力: { 当前: 200, 上限: 200 } }
  raiseVitalCapsToTier(owner, stale)
  eq('旧档 · 血量上限按刻度修正为 240', stale.血量.上限, 240)
  eq('旧档 · 当前血量保留（开局带伤的语境不丢）', stale.血量.当前, 180)
  eq('旧档 · 法力上限按 灵性×10 修正', stale.法力.上限, 240)

  // 功法/丹药加到刻度之上的，一律不动
  const buffed = { 境界: MID_QI, 血量: { 当前: 400, 上限: 400 }, 法力: { 当前: 100, 上限: 100 } }
  raiseVitalCapsToTier(owner, buffed)
  eq('功法加上去的血量上限不被压回', buffed.血量.上限, 400)
  eq('低于刻度的法力上限仍会被修', buffed.法力.上限, 240)

  // 当前值高于上限时夹到上限，但不凭空补血
  const hurt = { 境界: MID_QI, 血量: { 当前: 0, 上限: 220 }, 法力: { 当前: 0, 上限: 0 } }
  raiseVitalCapsToTier(owner, hurt)
  eq('当前为 0（濒死）不会被补满', hurt.血量.当前, 0)
  eq('凡人留下的法力 0/0 在修士身上补到刻度', hurt.法力.上限, 240)
  eq('法力当前值仍按 0 保留', hurt.法力.当前, 0)

  // 凡人：法力保持 0，血上限按凡人口径
  const mortal = { 境界: { 名称: '凡人', 阶段: '初期' }, 血量: { 当前: 50, 上限: 60 }, 法力: { 当前: 0, 上限: 0 } }
  raiseVitalCapsToTier(owner, mortal)
  eq('凡人 · 血量上限 = 11×10', mortal.血量.上限, 110)
  eq('凡人 · 法力保持 0', mortal.法力.上限, 0)

  // 旧口径（每 10 年 +1）留下来的神识上限也要跟着新年龄线校正
  const oldSpirit = {
    境界: MID_QI,
    寿命: { 当前: 30, 上限: 120 },
    血量: { 当前: 200, 上限: 240 },
    法力: { 当前: 200, 上限: 240 },
    神识: { 当前: 230, 上限: 230 },
  }
  raiseVitalCapsToTier(owner, oldSpirit)
  eq('旧档 · 神识上限按「精神刻度 + 年龄线」修正为 300', oldSpirit.神识.上限, 300)
  eq('旧档 · 当前神识保留（不凭空回蓝）', oldSpirit.神识.当前, 230)

  const buffedSpirit = { ...oldSpirit, 神识: { 当前: 500, 上限: 900 } }
  raiseVitalCapsToTier(owner, buffedSpirit)
  eq('神魂淬炼加上去的神识上限不被压回', buffedSpirit.神识.上限, 900)

  // 幂等：连修两次结果一样
  const once = JSON.parse(JSON.stringify(stale))
  raiseVitalCapsToTier(owner, stale)
  eq('重复读取不会把数字越修越小', JSON.stringify(stale), JSON.stringify(once))
}

// ── 10. 精神的年龄线（用户 2026-11-21 定稿口径）─────────────────────
// 修士：每满 5 岁 +1，不封顶，从实际年龄算（不是「修炼了多少年」）
// 凡人：恒为天赋值，天生 10 永远是 10，天生 13 永远是 13
{
  const 天赋10 = { ...INNATE, 精神: 10 }
  const r40 = calculateFinalAttributes({ ...天赋10 }, saveWith(EARLY_QI, { age: 40 }))
  eq('40 岁练气初期 · 精神 = 10×2 + 40÷5 = 28', r40.最终八司.精神, 28)

  const r6 = calculateFinalAttributes({ ...天赋10 }, saveWith(EARLY_QI, { age: 6 }))
  eq('6 岁刚入道 · 精神 = 20 + 1', r6.最终八司.精神, 21)

  const rMortal = calculateFinalAttributes({ ...天赋10 }, saveWith({ 名称: '凡人', 阶段: '初期' }, { age: 40 }))
  eq('40 岁凡人 · 精神仍是 10（不吃年龄线）', rMortal.最终八司.精神, 10)

  const rMortal13 = calculateFinalAttributes({ ...天赋10, 精神: 13 }, saveWith({ 名称: '凡人', 阶段: '初期' }, { age: 40 }))
  eq('天生 13 的凡人 · 一辈子都是 13', rMortal13.最终八司.精神, 13)

  // 2000 岁的渡劫后期：链上 500 + 400，不封顶
  const top = calculateFinalAttributes({ ...天赋10 }, saveWith({ 名称: '渡劫', 阶段: '后期' }, { age: 2000 }))
  eq('2000 岁渡劫后期 · 精神 = 500 + 400', top.最终八司.精神, 500 + 400)

  check('年龄线按 5 年一档', spiritAgeBonus(4) === 0 && spiritAgeBonus(5) === 1 && spiritAgeBonus(9) === 1
    && spiritAgeBonus(10) === 2, `${spiritAgeBonus(4)}/${spiritAgeBonus(5)}/${spiritAgeBonus(9)}/${spiritAgeBonus(10)}`)
  check('修士 2000 岁不封顶（400 点）', spiritAgeBonus(2000) === 400, String(spiritAgeBonus(2000)))
}

console.log(`\n练气中期属性回归：${pass} 通过 / ${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.error('  ✗ ' + f)
  process.exit(1)
}
