/**
 * 指令内核（engine/kernel）的回归测试
 *
 * 直接 `node scripts/test-command-kernel.mjs`：
 * 内核零外部依赖，用 tsc 单独编译后跑断言。
 *
 * 锁住的语义：
 *   - 对象/数组不能被整体覆盖成 null 或标量（「宗门被清空」的根因）
 *   - 程序维护的字段（存档ID / 版本号 / 联机状态）AI 不可写
 *   - 数值越界夹取而不是写坏（月份 13 → 12，血量 −50 → 0）
 *   - 数字写成字符串（"50"）要按目标类型转换，不能当类型错误拒掉
 *   - 中间层缺失时按规则决定能否补齐；不允许补齐的路径必须拒绝
 *   - 玩家本人不得写进社交关系、宗门存在时必须有名称（领域不变量）
 *   - 不变量被破坏时整批回滚，其余指令不受影响
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-kernel')

fs.rmSync(outDir, { recursive: true, force: true })
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    path.join(root, 'scripts/tsconfig.test-kernel.json')
  ],
  { cwd: root, stdio: 'inherit' }
)

// tsc 保留无扩展名的相对引用，Node 的 ESM 解析要求显式 .js
function addJsExtensions(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      addJsExtensions(full)
      continue
    }
    if (!entry.name.endsWith('.js')) continue
    const src = fs.readFileSync(full, 'utf8')
    const next = src.replace(/(from\s+['"])(\.\.?\/[^'"]+?)(['"])/g, (whole, a, spec, b) =>
      /\.(js|json)$/.test(spec) ? whole : `${a}${spec}.js${b}`
    )
    if (next !== src) fs.writeFileSync(full, next, 'utf8')
  }
}
addJsExtensions(outDir)

const kernel = await import(pathToFileURL(path.join(outDir, 'engine/kernel/index.js')).href)
const { huanjieRegistry, commitCommands, createRegistry, HUANJIE_DOMAINS, fingerprintState } = kernel

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (actual === expected) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

/** 一份接近真实存档的基线 */
const makeBase = () => ({
  元数据: {
    版本号: 3,
    存档ID: 'save-1',
    存档名: '测试档',
    创建时间: '2026-01-01T00:00:00.000Z',
    更新时间: '2026-01-01T00:00:00.000Z',
    游戏时长秒: 3600,
    时间: { 年: 1, 月: 6, 日: 15, 小时: 8, 分钟: 0 }
  },
  角色: {
    身份: { 名字: '林越', 年龄: 20, 性别: '男' },
    属性: {
      血量: { 当前: 100, 上限: 100 },
      法力: { 当前: 50, 上限: 50 },
      神识: { 当前: 10, 上限: 10 },
      寿命: { 当前: 100, 上限: 100 },
      声望: 0
    },
    位置: { x: 0, y: 0, 灵气浓度: 50 },
    效果: [],
    背包: { 物品: {} },
    装备: {},
    功法: {},
    技能: {},
    修炼: {}
  },
  社交: {
    关系: {},
    宗门: { 名称: '青云宗', 职位: '外门弟子' },
    事件: {},
    记忆: { 短期记忆: [], 中期记忆: [], 长期记忆: [], 隐式中期记忆: [] }
  },
  世界: { 信息: {} },
  系统: {
    配置: {},
    设置: {},
    缓存: {},
    行动队列: {},
    历史: { 叙事: [] },
    扩展: {},
    联机: { 模式: '单机', 只读路径: [] }
  }
})

const run = (commands, base = makeBase()) =>
  commitCommands(base, commands, huanjieRegistry)

const set = (key, value) => ({ action: 'set', key, value })

// ── 1. 结构不能被整体覆盖成标量 ───────────────────────────────
const nullSect = run([set('社交.宗门', null)])
check('宗门置 null 被拒', nullSect.verdicts[0].status, 'rejected')
check('宗门保持原样', nullSect.state.社交.宗门.名称, '青云宗')

const strSect = run([set('社交.宗门', '青云宗')])
check('宗门整体写成字符串被拒', strSect.verdicts[0].status, 'rejected')

const arrayBag = run([set('角色.背包', [])])
check('背包写成数组被拒', arrayBag.verdicts[0].status, 'rejected')

const nullEffects = run([set('角色.效果', null)])
check('状态效果置 null 被拒', nullEffects.verdicts[0].status, 'rejected')

// 正常的整对象替换仍然允许（AI 更新 NPC 卡片就是这条路）
const replaceSect = run([set('社交.宗门', { 名称: '天剑门', 职位: '内门弟子' })])
check('宗门整对象替换允许', replaceSect.verdicts[0].status, 'applied')
check('宗门已更新', replaceSect.state.社交.宗门.名称, '天剑门')

// ── 2. 程序维护字段不可写 ─────────────────────────────────────
check('存档ID不可写', run([set('元数据.存档ID', 'hack')]).verdicts[0].status, 'rejected')
check('版本号不可写', run([set('元数据.版本号', 9)]).verdicts[0].status, 'rejected')
check('联机状态不可写', run([set('系统.联机.模式', '联机')]).verdicts[0].status, 'rejected')

// ── 3. 数值夹取与类型转换 ─────────────────────────────────────
const month13 = run([set('元数据.时间.月', 13)])
check('月份 13 夹到 12', month13.state.元数据.时间.月, 12)
check('月份夹取仍算应用', month13.verdicts[0].status, 'applied')

const negHp = run([set('角色.属性.血量.当前', -50)])
check('血量 −50 夹到 0', negHp.state.角色.属性.血量.当前, 0)

const strNum = run([set('角色.属性.法力.当前', '30')])
check('字符串数字被转换', strNum.state.角色.属性.法力.当前, 30)
check('字符串数字不算类型错', strNum.verdicts[0].status, 'applied')

const badNum = run([set('角色.属性.血量.当前', 'abc')])
check('非数字字符串被拒', badNum.verdicts[0].status, 'rejected')

const addRep = run([{ action: 'add', key: '角色.属性.声望', value: 5 }])
check('声望累加生效', addRep.state.角色.属性.声望, 5)

const addOnText = run([{ action: 'add', key: '角色.身份.名字', value: 5 }])
check('对文本累加被拒', addOnText.verdicts[0].status, 'rejected')

// ── 4. 中间层与新建 ──────────────────────────────────────────
const newNpc = run([set('社交.关系.张三.名字', '张三')])
check('新建 NPC 子字段允许', newNpc.verdicts[0].status, 'applied')
check('NPC 对象已建出', newNpc.state.社交.关系.张三.名字, '张三')

const newItem = run([set('角色.背包.物品.灵草', { 数量: 1 })])
check('背包新物品允许', newItem.verdicts[0].status, 'applied')
check('物品已入包', newItem.state.角色.背包.物品.灵草.数量, 1)

const unknownMeta = run([set('元数据.乱写字段', 1)])
check('元数据不允许长新字段', unknownMeta.verdicts[0].status, 'rejected')

const missingMid = run([set('角色.属性.不存在.深处', 1)])
check('属性下不允许长新分支', missingMid.verdicts[0].status, 'rejected')

const pushNonArray = run([{ action: 'push', key: '角色.位置', value: 1 }])
check('对非数组 push 被拒', pushNonArray.verdicts[0].status, 'rejected')

const pushEffect = run([{ action: 'push', key: '角色.效果', value: { 名称: '中毒' } }])
check('push 状态效果生效', pushEffect.state.角色.效果.length, 1)

// ── 5. 领域不变量 ────────────────────────────────────────────
const playerInRelation = run([set('社交.关系.林越.好感', 10)])
check('玩家本人不得进关系', playerInRelation.ok, false)
check('整批被回滚', playerInRelation.state.社交.关系.林越, undefined)
check('回滚原因有说明', playerInRelation.blockedBy?.[0]?.id, 'social.no-player-in-relations')

const brokenSect = run([set('社交.宗门.名称', '')])
check('宗门空名称被拒', brokenSect.ok, false)
check('宗门名称保持原值', brokenSect.state.社交.宗门.名称, '青云宗')

const badMemory = run([set('社交.记忆.短期记忆', '不是数组')])
check('记忆段写成标量被拒', badMemory.verdicts[0].status, 'rejected')

// ── 6. 坏指令不影响同批其他指令 ───────────────────────────────
const mixed = run([
  set('角色.属性.血量.当前', 80),
  set('社交.宗门', null),
  set('角色.属性.法力.当前', 20)
])
check('混合批次-合法指令仍生效', mixed.state.角色.属性.血量.当前, 80)
check('混合批次-第二条合法指令生效', mixed.state.角色.属性.法力.当前, 20)
check('混合批次-非法指令被拒', mixed.verdicts[1].status, 'rejected')
check('混合批次-未全部通过', mixed.ok, false)

// ── 7. 安全边界 ──────────────────────────────────────────────
check('__proto__ 路径被拒', run([set('角色.__proto__.polluted', 1)]).verdicts[0].status, 'rejected')
check('空 key 被拒', run([{ action: 'set', key: '', value: 1 }]).verdicts[0].status, 'rejected')
check('未知 action 被拒', run([{ action: 'rename', key: '角色.身份.名字', value: 'x' }]).verdicts[0].status, 'rejected')
check('不存在的根被拒', run([set('随便一个根.字段', 1)]).verdicts[0].status, 'rejected')

// ── 8. 指纹与注册表启动校验 ───────────────────────────────────
const base = makeBase()
check('未改动时指纹相同', fingerprintState(base), fingerprintState(makeBase()))
check('改动后指纹不同', fingerprintState(base) !== run([set('角色.属性.声望', 1)]).fingerprint, true)

let dupThrew = false
try {
  createRegistry([{ id: 'a', label: 'a', root: ['角色'], rules: [{ pattern: '**' }] }, { id: 'a', label: 'b', root: ['世界'], rules: [{ pattern: '**' }] }])
} catch { dupThrew = true }
check('重复领域 id 启动即抛错', dupThrew, true)

let overlapThrew = false
try {
  createRegistry([
    { id: 'a', label: 'a', root: ['角色'], rules: [{ pattern: '**' }] },
    { id: 'b', label: 'b', root: ['角色', '属性'], rules: [{ pattern: '**' }] }
  ])
} catch { overlapThrew = true }
check('根路径重叠启动即抛错', overlapThrew, true)

let patternThrew = false
try {
  createRegistry([{ id: 'a', label: 'a', root: ['角色'], rules: [{ pattern: '**.末尾' }] }])
} catch { patternThrew = true }
check('非法模式启动即抛错', patternThrew, true)

check('内置领域数量', HUANJIE_DOMAINS.length, 5)

fs.rmSync(outDir, { recursive: true, force: true })

if (fails.length) {
  console.log(`\n失败 ${fails.length} 条：`)
  for (const f of fails) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log(`test-command-kernel: ${pass} 项断言全部通过`)
