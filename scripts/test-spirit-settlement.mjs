/**
 * 神识时间结算的回归测试
 *
 * 直接 `node scripts/test-spirit-settlement.mjs`
 *
 * 锁的是 2026-11-26 定的口径：
 *   1. 醒着每小时 −2.5 点，是**绝对点数**：神识 290 的修士连熬 24 小时只掉 60 → 230（79%）；
 *   2. 睡眠每小时按上限比例回（精神 10 = 5%/时），上限 100 睡 8 小时≈+40；
 *   3. 睡眠由**正文**认定：正文说睡着（存一条 来源="睡眠状态" 的效果）→ 整段按睡算；
 *      正文说醒来（那条被 remove）→ 之后按醒着扣；时间没往前走 → 不结算；
 *   4. 正文既没说睡也没说醒、但时间跨到了新的一天 → 默认睡 8 小时（落在这一段末尾）；
 *      正文明写「熬夜」→ 一分钟都不算睡；
 *   5. 跌破 60/50/40/30/10% 挂对应 debuff，回上去摘掉，且只挂最重的那一档；
 *   6. 时间倒退、神识已归零（已身死）都不结算；NPC 与主角同一套口径，只跳过已故。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-spirit-settlement')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(path.join(outDir, 'constants'), { recursive: true })
fs.mkdirSync(path.join(outDir, 'utils'), { recursive: true })

// 只拷结算这条链路，保持相对目录结构；`@/shared/constants/...` 换成相对路径才编得过
const copy = (from, to) => {
  const src = fs.readFileSync(path.join(root, from), 'utf8')
  fs.writeFileSync(path.join(outDir, to), src.replace(/from '@\/shared\/constants\//g, "from '../constants/"))
}
copy('src/shared/constants/fateAttributes.ts', 'constants/fateAttributes.ts')
copy('src/shared/constants/spiritSense.ts', 'constants/spiritSense.ts')
copy('src/engine/rules/technique/spiritSettlement.ts', 'utils/spiritSettlement.ts')

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'utils/spiritSettlement.ts'),
    path.join(outDir, 'constants/spiritSense.ts'),
    path.join(outDir, 'constants/fateAttributes.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

// tsc 不做 ESM 扩展名补全，补上 .js
for (const rel of ['constants/fateAttributes.js', 'constants/spiritSense.js', 'utils/spiritSettlement.js']) {
  const p = path.join(outDir, rel)
  if (!fs.existsSync(p)) continue
  fs.writeFileSync(
    p,
    fs.readFileSync(p, 'utf8').replace(/from '(\.{1,2}\/[^']+)'/g, (m, s) => (s.endsWith('.js') ? m : `from '${s}.js'`)),
  )
}

const { settleSpiritFor, settleSpiritSense, isSleepingNow, syncSpiritDebuffs } = await import(
  pathToFileURL(path.join(outDir, 'utils/spiritSettlement.js')).href
)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

/** 造一个只带结算需要的存档 */
const makeSave = (opts = {}) => ({
  元数据: { 时间: opts.时间 ?? { 年: 2020, 月: 2, 日: 3, 小时: 8, 分钟: 0 } },
  角色: {
    身份: { 先天八司: { 精神: 29 } },
    属性: {
      神识: { 当前: opts.当前 ?? 290, 上限: opts.上限 ?? 290 },
      境界: { 名称: '练气', 阶段: '初期' },
    },
    效果: opts.效果 ?? [],
  },
})

const 早8 = { 年: 2020, 月: 2, 日: 3, 小时: 8, 分钟: 0 }
const 次日早8 = { 年: 2020, 月: 2, 日: 4, 小时: 8, 分钟: 0 }

// ── 1. 用户的原例：290 上限、连熬 24 小时（正文写明「没睡」）─────
const 熬一天 = makeSave({ 效果: [{ 状态名称: '熬夜', 类型: 'debuff', 来源: '正文' }] })
const delta24 = settleSpiritFor(熬一天.角色, 熬一天.角色.属性, 早8, 次日早8)
check('连熬 24 小时掉 60 点', delta24, -60)
check('290 → 230', 熬一天.角色.属性.神识.当前, 230)
check('230/290 = 79%，仍未到疲惫线', Math.round((熬一天.角色.属性.神识.当前 / 290) * 100), 79)

// ── 2. 醒着 16 小时 ≈ −40 点（绝对点数，不随上限变） ──────────
const 醒来一天 = makeSave({})
settleSpiritFor(醒来一天.角色, 醒来一天.角色.属性, 早8, { ...早8, 小时: 24 })
check('醒 16 小时 ≈ −40', 醒来一天.角色.属性.神识.当前, 250)

// 同一个 16 小时，给一个上限 100 的凡人：也是 −40（所以凡人占比 40%）
const 凡人 = makeSave({ 当前: 100, 上限: 100 })
settleSpiritFor(凡人.角色, 凡人.角色.属性, 早8, { ...早8, 小时: 24 })
check('凡人也掉同样的 40 点', 凡人.角色.属性.神识.当前, 60)

// ── 3. 睡一夜：精神 10、上限 100，8 小时 ≈ +40，回满封顶 ─────
const 睡一夜 = makeSave({ 当前: 60, 上限: 100, 效果: [{ 状态名称: '睡眠', 类型: 'buff', 来源: '睡眠状态' }] })
const 午夜0 = { 年: 2020, 月: 2, 日: 3, 小时: 0, 分钟: 0 }
settleSpiritFor(睡一夜.角色, 睡一夜.角色.属性, 午夜0, { ...午夜0, 小时: 8 })
check('8 小时睡眠回 40，正好回满', 睡一夜.角色.属性.神识.当前, 100)

// 同样 8 小时醒着：−20
const 熬夜8小时 = makeSave({ 当前: 60, 上限: 100 })
settleSpiritFor(熬夜8小时.角色, 熬夜8小时.角色.属性, 午夜0, { ...午夜0, 小时: 8 })
check('同样 8 小时醒着是 −20', 熬夜8小时.角色.属性.神识.当前, 40)

// ── 4. 正文认睡：23 点睡、次日 2 点被惊醒 → 3 小时按睡眠回 ─────
const 惊醒例 = makeSave({ 当前: 60, 上限: 100, 效果: [{ 状态名称: '睡眠', 类型: 'buff', 来源: '睡眠状态' }] })
const 早23 = { 年: 2020, 月: 2, 日: 3, 小时: 23, 分钟: 0 }
const 凌晨2 = { 年: 2020, 月: 2, 日: 4, 小时: 2, 分钟: 0 }
settleSpiritFor(惊醒例.角色, 惊醒例.角色.属性, 早23, 凌晨2)
check('睡 3 小时回 15（100×5%/时×3）', 惊醒例.角色.属性.神识.当前, 75)

// 醒来之后那条睡眠效果被 remove，再走 3 小时 → 按醒着扣 7.5
惊醒例.角色.效果 = []
settleSpiritFor(惊醒例.角色, 惊醒例.角色.属性, 凌晨2, { ...凌晨2, 小时: 5 })
check('醒后 3 小时扣 7.5（取整 68）', 惊醒例.角色.属性.神识.当前, 68)

// ── 4.5 正文没明说、但跨了天 → 默认睡 8 小时 ───────────────────
// 「晚上 10 点这一回合就到这」→ 下一回合直接写「次日 8 点」：
// 10 小时里默认睡末尾 8 小时，前面 22:00–24:00 那 2 小时仍按醒着扣 → 60 − 5 + 40 = 95
const 跨天 = makeSave({ 当前: 60, 上限: 100 })
const 晚10 = { 年: 2020, 月: 2, 日: 3, 小时: 22, 分钟: 0 }
settleSpiritFor(跨天.角色, 跨天.角色.属性, 晚10, 次日早8)
check('跨天默认睡 8 小时：−5+40 = 95', 跨天.角色.属性.神识.当前, 95)

// 同样跨天，但正文明写「熬夜」→ 一分钟都不算睡
const 跨天熬夜 = makeSave({ 当前: 60, 上限: 100, 效果: [{ 状态名称: '熬夜', 类型: 'debuff', 来源: '正文' }] })
settleSpiritFor(跨天熬夜.角色, 跨天熬夜.角色.属性, 晚10, 次日早8)
check('明写熬夜则整天按醒着扣 → 35', 跨天熬夜.角色.属性.神识.当前, 35)

// 不跨天、也没有任何说明（22:00 → 23:00）→ 只扣醒着的 1 小时
const 同天 = makeSave({ 当前: 60, 上限: 100 })
settleSpiritFor(同天.角色, 同天.角色.属性, 晚10, { ...晚10, 小时: 23 })
check('同一天没说明只扣 1 小时（取整 58）', 同天.角色.属性.神识.当前, 58)

// 跨天但间隔不到 8 小时（23:00 → 次日 2:00）→ 整段按睡
const 短跨天 = makeSave({ 当前: 60, 上限: 100 })
settleSpiritFor(短跨天.角色, 短跨天.角色.属性, 早23, 凌晨2)
check('间隔 3 小时跨天：全按睡，回 15', 短跨天.角色.属性.神识.当前, 75)

// ── 5. 时间没动 / 时间倒退 → 一点不结算 ─────────────────────
const 不动 = makeSave({})
check('时间没动 = 0', settleSpiritFor(不动.角色, 不动.角色.属性, 早8, 早8), 0)
check('值也没动', 不动.角色.属性.神识.当前, 290)

const 倒退 = makeSave({})
check('时间倒退 = 0', settleSpiritFor(倒退.角色, 倒退.角色.属性, 次日早8, 早8), 0)

// ── 6. 已经归零（身死道消）不能被结算复活 ─────────────────────
const 已死 = makeSave({ 当前: 0 })
check('神识 0 不结算', settleSpiritFor(已死.角色, 已死.角色.属性, 早8, 次日早8), 0)
check('神识仍是 0', 已死.角色.属性.神识.当前, 0)

// ── 7. 上下限 ────────────────────────────────────────────────
const 满的 = makeSave({})
settleSpiritFor(满的.角色, 满的.角色.属性, 早8, { ...早8, 小时: 9 })
check('已满、醒着 1 小时还是扣（290→288）', 满的.角色.属性.神识.当前, 288)

// 强制关机（≤10%）是身体自己断片：哪怕正文写着熬夜，这一小时也按睡着回
const 断电 = makeSave({ 当前: 5, 上限: 100 })
settleSpiritFor(断电.角色, 断电.角色.属性, 早8, { ...早8, 小时: 9 })
check('强制关机按睡着算，1 小时回 5', 断电.角色.属性.神识.当前, 10)

// 上限封顶：超上限的值先夹回去
const 超上限 = makeSave({ 当前: 999, 上限: 290 })
settleSpiritFor(超上限.角色, 超上限.角色.属性, 早8, { ...早8, 小时: 9 })
check('超上限先夹回 290 再扣 1 小时', 超上限.角色.属性.神识.当前, 288)

// ── 8. debuff 分档：挂最重的一档，回上去摘掉 ─────────────────
// 分档看的是**剩多少**（当前/上限），不是耗掉多少：
// 100 点扣掉 40 只剩 60% → 疲惫（不是站着都能睡着）；要剩 40% 得扣掉 60 点。
const tier = (cur, cap = 100) => {
  const s = makeSave({ 当前: cur, 上限: cap })
  return syncSpiritDebuffs(s, s.元数据.时间)
}
check('扣 40 后剩 60% → 疲惫', tier(60).added, ['神识·疲惫'])
check('剩 40% → 站着能睡着（要扣掉 60 才到）', tier(40).added, ['神识·站着能睡着'])
check('65% 不挂', tier(65).added, [])
check('50% 挂困倦', tier(50).added, ['神识·困倦'])
check('30% 挂倒头就睡', tier(30).added, ['神识·倒头就睡'])
check('10% 挂强制关机', tier(10).added, ['神识·强制关机'])

// 边界：刚好 60% 算疲惫（≤ 不是 <），61% 不算
check('60% 是疲惫的下边界', tier(60).added, ['神识·疲惫'])
check('61% 还没到疲惫', tier(61).added, [])

// 凡人 100 上限熬 16 小时（6:00 → 22:00，同一天不触发默认睡眠）：掉 40、剩 60%
const 凡人熬一天 = makeSave({ 当前: 100, 上限: 100 })
const 早6 = { 年: 2020, 月: 2, 日: 3, 小时: 6, 分钟: 0 }
settleSpiritFor(凡人熬一天.角色, 凡人熬一天.角色.属性, 早6, { ...早6, 小时: 22 })
check('凡人熬 16 小时剩 60', 凡人熬一天.角色.属性.神识.当前, 60)
check(
  '剩 60% 只挂疲惫，不挂站着能睡着',
  syncSpiritDebuffs(凡人熬一天, 凡人熬一天.元数据.时间).added,
  ['神识·疲惫'],
)

// 从「倒头就睡」(30%) 回到 45%(困倦)：旧档要摘掉、新档要挂上
const 分级存档 = makeSave({ 当前: 30, 上限: 100 })
syncSpiritDebuffs(分级存档, 分级存档.元数据.时间)
分级存档.角色.属性.神识.当前 = 45
const 变化 = syncSpiritDebuffs(分级存档, 分级存档.元数据.时间)
check('降级时摘掉倒头就睡', 变化.removed, ['神识·倒头就睡'])
check('降级时挂上困倦', 变化.added, ['神识·困倦'])
check('只留一条神识 debuff', 分级存档.角色.效果.length, 1)

// 完全回满 → 全摘掉
分级存档.角色.属性.神识.当前 = 95
check('回满后摘掉全部', syncSpiritDebuffs(分级存档, 分级存档.元数据.时间).removed, ['神识·困倦'])
check('回满后不留 debuff', 分级存档.角色.效果.length, 0)

// 幂等：连续同步两次不该重复挂
const 幂等 = makeSave({ 当前: 45, 上限: 100 })
syncSpiritDebuffs(幂等, 幂等.元数据.时间)
check('第二次同步不再新增', syncSpiritDebuffs(幂等, 幂等.元数据.时间).added, [])
check('仍然只有一条', 幂等.角色.效果.length, 1)

// ── 9. 睡眠状态识别（正文认定）──────────────────────────────
check('来源=睡眠状态即算睡着', isSleepingNow({ 效果: [{ 状态名称: '睡眠', 来源: '睡眠状态' }] }), true)
check('「神识·站着能睡着」不算睡着', isSleepingNow({ 效果: [{ 状态名称: '神识·站着能睡着', 来源: '神识结算' }] }), false)
check('没有效果 = 没睡', isSleepingNow({ 效果: [] }), false)
check('undefined 不炸', isSleepingNow(undefined), false)
check('正文写昏迷也算睡', isSleepingNow({ 效果: [{ 状态名称: '昏迷', 来源: '战斗' }] }), true)

// ── 10. NPC 与主角同一套口径：全员结算，只跳过已故 ───────────
const npcSave = makeSave({ 当前: 290 })
npcSave.社交 = {
  关系: {
    王心语: { 实时关注: true, 在场状态: '在场', 属性: { 神识: { 当前: 60, 上限: 100 }, 境界: { 名称: '凡人' } } },
    路人甲: { 实时关注: false, 在场状态: '离场', 属性: { 神识: { 当前: 60, 上限: 100 }, 境界: { 名称: '凡人' } } },
    已故者: { 在场状态: '已故', 属性: { 神识: { 当前: 60, 上限: 100 }, 境界: { 名称: '凡人' } } },
  },
}
// 同一天走 8 小时（不跨天，避免触发默认睡眠）：每人 −20
const 汇总 = settleSpiritSense(npcSave, 早8, { ...早8, 小时: 16 })
check('玩家 8 小时掉 20', 汇总.playerDelta, -20)
check('关注中的 NPC 掉 20', npcSave.社交.关系.王心语.属性.神识.当前, 40)
check('离场 NPC 一样掉 20（不再只结算关注的）', npcSave.社交.关系.路人甲.属性.神识.当前, 40)
check('已故 NPC 不动', npcSave.社交.关系.已故者.属性.神识.当前, 60)
check('结算了 2 个 NPC', 汇总.npcCount, 2)
check('NPC 合计 -40', 汇总.npcDelta, -40)

// 老档 NPC 神识还是 0/0（上限没长出来）→ 不结算，避免把 0 写成 1 续命
const 老档npc = makeSave({})
老档npc.社交 = { 关系: { 空壳: { 属性: { 神识: { 当前: 0, 上限: 0 }, 境界: { 名称: '凡人' } } } } }
settleSpiritSense(老档npc, 早8, { ...早8, 小时: 16 })
check('0/0 的 NPC 不动', 老档npc.社交.关系.空壳.属性.神识.当前, 0)

if (fails.length) {
  console.error('\n神识结算失败项：')
  for (const f of fails) console.error('  -', f)
  console.error(`\n神识结算测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

fs.rmSync(outDir, { recursive: true, force: true })
console.log(`神识结算测试：${pass} 通过，0 失败`)
