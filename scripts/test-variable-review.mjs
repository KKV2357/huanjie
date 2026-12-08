/**
 * 变量一致性审查 + 生图锚点的冒烟测试
 *
 * 直接 `node scripts/test-variable-review.mjs`：用 tsc（commonjs）把四个纯逻辑文件编到
 * .tmp-review，再 require 进来跑断言。不引测试框架，与 test-game-database.mjs 同一套路。
 *
 * 覆盖的都是「接线正确性」，也就是最容易悄悄坏掉的部分：
 *   1. 四种确定性矛盾能不能被认出来（悬空 / 重复 / 槽位不符 / 标记脱节）
 *   2. 修好的指令能不能过闸（只许动装备槽与已装备标记、落位前必须腾空）
 *   3. 该拦的能不能拦住（改属性、往满槽塞、放不存在的物品）
 *   4. 应用之后物品数量、其它字段一个字都没动
 *   5. 锚点：字段抽取、指纹随档案变化、存档锚点优先与过期判定
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { rewriteAliasSpecifiers } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workDir = path.join(root, '.tmp-review')
const outDir = path.join(workDir, 'out')

fs.rmSync(workDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// 生成的 tsconfig 只编这四个文件；game.d.ts 会顺着类型引用把 apiProviders / aiService
// 一起拉进来，所以补两个垫片（图片模块声明）与 node 类型，否则编不过。
fs.writeFileSync(
  path.join(workDir, 'shims.d.ts'),
  "declare module '*.png';\ndeclare module '*.jpg';\ndeclare module '*.svg';\n"
)

fs.writeFileSync(
  path.join(workDir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'es2022',
        module: 'commonjs',
        moduleResolution: 'node',
        strict: true,
        skipLibCheck: true,
        esModuleInterop: true,
        baseUrl: '..',
        paths: { '@/*': ['src/*'] },
        rootDir: '../src',
        outDir: './out',
        types: ['node']
      },
      files: [
        './shims.d.ts',
        '../src/engine/settle/variableReview.ts',
        '../src/engine/rules/npc/imageAnchorRecord.ts',
        '../src/engine/rules/npc/imageAnchor.ts',
        '../src/shared/constants/equipmentSlots.ts'
      ]
    },
    null,
    2
  )
)

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(process.execPath, [tscBin, '-p', '.tmp-review/tsconfig.json'], { cwd: root, stdio: 'inherit' })

// tsc 不会把 `@/...` 改写成相对路径，这里把产物的 require 说明符就地换算，
// 否则 commonjs 下 require('@/shared/constants/equipmentSlots') 直接找不到模块。
rewriteAliasSpecifiers(outDir, { jsExtension: false })

// 根 package.json 是 "type": "module"，编译产物是 commonjs，就近放一份 package.json 声明作用域
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }))

const require = createRequire(import.meta.url)
const review = require(path.join(outDir, 'engine', 'settle', 'variableReview.js'))
const anchorRecord = require(path.join(outDir, 'engine', 'rules', 'npc', 'imageAnchorRecord.js'))
const slots = require(path.join(outDir, 'shared', 'constants', 'equipmentSlots.js'))

let failed = 0
let passed = 0
function assert(cond, label) {
  if (cond) {
    passed += 1
    return
  }
  failed += 1
  console.error(`  ✗ ${label}`)
}
function ok(label) {
  passed += 1
  console.log(`  ✓ ${label}`)
}
function section(title) {
  console.log(`\n${title}`)
}

// ───────────── 造两份存档 ─────────────
const item = (id, name, extra = {}) => ({
  物品ID: id,
  名称: name,
  类型: '装备',
  品质: '凡品',
  数量: 1,
  描述: '',
  ...extra
})

function makeState(overrides = {}) {
  return {
    角色: {
      名字: '沈砚',
      属性: { 血量: { 当前值: 100, 最大值: 100 } },
      装备: { 头部: null },
      背包: { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} },
      位置: { 描述: '青云门后山' },
      ...overrides.角色
    },
    社交: { 关系: overrides.关系 ?? {} }
  }
}

// ───────────── 1. 确定性检查 ─────────────
section('1. 确定性检查')
assert(slots.EQUIP_SLOT_KEYS.length === 17, '17 个具名槽位')

// 悬空引用
{
  const state = makeState({ 角色: { 装备: { 头部: '玉冠' } } })
  const report = review.reviewGameState(state)
  const hit = report.issues.find((i) => i.code === 'dangling')
  assert(!!hit, '槽里指向背包里没有的物品 → 报 dangling')
  assert(hit && hit.severity === 'error', '悬空引用是 error')
  assert(hit && hit.autoFix && hit.commands.length === 1, '悬空引用可一键清空')
  assert(hit && hit.commands[0].key === '角色.装备.头部' && hit.commands[0].value === null, '清空指令指向头部槽')
  ok('悬空引用')
}

// 重复占用
{
  const state = makeState({
    角色: {
      装备: { 左手: '玉佩', 右手: '玉佩' },
      背包: { 物品: { 玉佩: item('玉佩', '羊脂玉佩', { 装备部位: '左指' }) } }
    }
  })
  const report = review.reviewGameState(state)
  const hit = report.issues.find((i) => i.code === 'duplicate')
  assert(!!hit, '同一件物品占两槽 → 报 duplicate')
  assert(hit && hit.commands.length === 1 && hit.commands[0].key === '角色.装备.右手', '保留靠前的槽，清空靠后的槽')
  ok('重复占用')
}

// 槽位不符
{
  const state = makeState({
    角色: {
      装备: { 左手: '玉冠' },
      背包: { 物品: { 玉冠: item('玉冠', '白玉冠', { 装备部位: '头部' }) } }
    }
  })
  const report = review.reviewGameState(state)
  const hit = report.issues.find((i) => i.code === 'slot-mismatch')
  assert(!!hit, '头冠放在左手 → 报 slot-mismatch')
  const keys = (hit?.commands || []).map((c) => `${c.key}=${c.value}`)
  assert(keys.includes('角色.装备.头部=玉冠'), '先把物品落到头部')
  assert(keys.includes('角色.装备.左手=null'), '再腾空左手')
  ok('槽位不符（顺序：先落位、后腾空）')
}

// 标记脱节
{
  const state = makeState({
    角色: {
      装备: {},
      背包: { 物品: { 玉佩: item('玉佩', '羊脂玉佩', { 已装备: true }) } }
    }
  })
  const report = review.reviewGameState(state)
  const stale = report.issues.find((i) => i.code === 'flag-stale')
  assert(!!stale && stale.commands[0].value === false, '标着已装备却没在槽里 → 清标记')
  ok('标记脱节')
}

// 数量异常
{
  const state = makeState({
    角色: { 装备: {}, 背包: { 物品: { 破布: item('破布', '破布', { 数量: -2 }) } } }
  })
  const report = review.reviewGameState(state)
  const hit = report.issues.find((i) => i.code === 'bad-qty')
  assert(!!hit && hit.needsConfirm && !hit.autoFix, '负数量 → 报错但不代改')
  ok('数量异常只报不改')
}

// 旧匿名槽
{
  const state = makeState({ 角色: { 装备: { 装备1: '旧剑' }, 背包: { 物品: { 旧剑: item('旧剑', '旧剑') } } } })
  const report = review.reviewGameState(state)
  assert(report.issues.some((i) => i.code === 'legacy-slot'), '旧版匿名槽有残留 → 提示')
  ok('旧匿名槽提示')
}

// 排序：error 在前
{
  const state = makeState({
    角色: {
      装备: { 头部: '不存在', 左手: '玉冠' },
      背包: { 物品: { 玉冠: item('玉冠', '白玉冠', { 装备部位: '头部' }), 玉佩: item('玉佩', '玉佩', { 已装备: true }) } }
    }
  })
  const report = review.reviewGameState(state)
  const firstWarn = report.issues.findIndex((i) => i.severity !== 'error')
  const lastError = report.issues.map((i) => i.severity).lastIndexOf('error')
  assert(firstWarn === -1 || firstWarn > lastError, '错误排在警告/提示之前')
  assert(report.counts.error + report.counts.warn + report.counts.info === report.issues.length, '计数与条目数一致')
  ok('严重度排序与计数')
}

// NPC 也审
{
  const state = makeState({
    关系: {
      张三: {
        名字: '张三',
        装备: { 左指: '断戒' },
        背包: { 物品: {} }
      }
    }
  })
  const report = review.reviewGameState(state)
  const hit = report.issues.find((i) => i.subject === '张三')
  assert(!!hit, 'NPC 装备槽同样被审')
  assert(hit && hit.commands[0].key === '社交.关系.张三.装备.左指', 'NPC 的指令路径用键名而非显示名')
  ok('NPC 纳入审查')
}

// ───────────── 2. 指令闸 ─────────────
section('2. 指令校验闸')
{
  const state = makeState({
    角色: {
      装备: { 左手: '玉佩' },
      背包: { 物品: { 玉佩: item('玉佩', '羊脂玉佩'), 玉冠: item('玉冠', '白玉冠', { 装备部位: '头部' }) } }
    }
  })

  const toOther = review.validateReviewCommands(
    [{ action: 'set', key: '角色.装备.右手', value: '玉佩' }],
    state
  )
  assert(!toOther.ok, '只落位不腾空 → 同一件物品占两槽，被拦')

  const proper = review.validateReviewCommands(
    [
      { action: 'set', key: '角色.装备.左手', value: null },
      { action: 'set', key: '角色.装备.右手', value: '玉佩' }
    ],
    state
  )
  assert(proper.ok, '先腾空再落位 → 放行')

  const occupied = review.validateReviewCommands([{ action: 'set', key: '角色.装备.左手', value: '玉冠' }], state)
  assert(!occupied.ok, '往占用中的槽直接塞 → 被拦')

  const wrongSlot = review.validateReviewCommands([{ action: 'set', key: '角色.装备.左手', value: '玉冠' }], makeState({
    角色: { 装备: {}, 背包: { 物品: { 玉冠: item('玉冠', '白玉冠', { 装备部位: '头部' }) } } }
  }))
  assert(!wrongSlot.ok, '放不进这个槽 → 被拦')

  const ghost = review.validateReviewCommands([{ action: 'set', key: '角色.装备.头部', value: '不在背包' }], state)
  assert(!ghost.ok, '背包里没有的物品 → 被拦')

  const forbidden = review.validateReviewCommands([{ action: 'set', key: '角色.属性.血量', value: 9999 }], state)
  assert(!forbidden.ok, '改属性 → 被拦')

  const duplicateKey = review.validateReviewCommands(
    [
      { action: 'set', key: '角色.装备.头部', value: null },
      { action: 'set', key: '角色.装备.头部', value: null }
    ],
    state
  )
  assert(!duplicateKey.ok, '同一组重复改同一字段 → 被拦')

  ok('指令闸规则')
}

// 界面传进来的是 Vue 的响应式代理，不是普通对象：
// structuredClone 克隆 Proxy 会抛 DataCloneError，整组修复会莫名其妙全失败。
{
  const state = makeState({
    角色: { 装备: {}, 背包: { 物品: { 玉佩: item('玉佩', '羊脂玉佩', { 已装备: true }) } } }
  })
  let threw = null
  try {
    const proxied = new Proxy(state, {})
    const v = review.validateReviewCommands(
      [{ action: 'set', key: '角色.背包.物品.玉佩.已装备', value: false }],
      proxied
    )
    const applied = review.applyReviewCommands(proxied, v.commands)
    assert(v.ok && applied.changed.length === 1, '代理对象上的标记修复能过闸并落地')
  } catch (error) {
    threw = error
  }
  assert(!threw, `响应式代理不该炸：${threw && threw.message}`)
  ok('响应式代理（Proxy）不触发 DataCloneError')
}

// ───────────── 3. 应用 ─────────────
section('3. 应用到副本')
{
  const state = makeState({
    角色: {
      装备: { 头部: '玉冠', 左手: '玉冠' },
      背包: {
        物品: {
          玉冠: item('玉冠', '白玉冠', { 装备部位: '头部', 数量: 1, 描述: '白玉所制' }),
          玉佩: item('玉佩', '羊脂玉佩', { 已装备: true })
        }
      }
    }
  })
  const before = JSON.parse(JSON.stringify(state))
  const result = review.applyReviewCommands(state, [
    { action: 'set', key: '角色.装备.左手', value: null },
    { action: 'set', key: '角色.背包.物品.玉佩.已装备', value: false }
  ])
  assert(result.changed.length === 2, '两处都记进 changed')
  assert(result.state.角色.装备.左手 === null, '左手被清空')
  assert(result.state.角色.背包.物品.玉佩.已装备 === false, '标记被清')
  assert(result.state.角色.背包.物品.玉冠.数量 === 1, '物品数量没被碰')
  assert(result.state.角色.背包.物品.玉冠.描述 === '白玉所制', '物品描述没被碰')
  assert(JSON.stringify(state) === JSON.stringify(before), '原状态不被修改（纯函数）')
  ok('应用后只动目标字段')
}

// ───────────── 4. 端到端：报告 → 勾选 → 合并命令 → 过闸 ─────────────
section('4. 报告到修复')
{
  const state = makeState({
    角色: {
      装备: { 头部: '玉冠', 左手: '玉冠' },
      背包: { 物品: { 玉冠: item('玉冠', '白玉冠', { 装备部位: '头部' }) } }
    }
  })
  const report = review.reviewGameState(state)
  const ids = report.issues.filter((i) => i.autoFix).map((i) => i.id)
  assert(ids.length >= 1, '有可一键修的条目')
  const plan = review.planReviewFix(report, ids, state)
  assert(plan.ok, '整份修复计划能过闸')
  const applied = review.applyReviewCommands(state, plan.commands)
  const after = review.reviewGameState(applied.state)
  assert(after.counts.error === 0, '修完不再有 error')
  ok('报告 → 计划 → 应用 → 复扫')
}

// ───────────── 5. 生图锚点 ─────────────
section('5. 生图锚点')
{
  const holder = {
    名字: '沈砚',
    性别: '男',
    种族: '人族',
    年龄: 19,
    外貌描述: '身量修长，眉眼偏冷，左眉有一道浅疤',
    身体: { 身高: '178', 体型: '清瘦', 发色: '墨黑长发', 肤色: '偏白' },
    仪容: { 面容: '下颌线条利落', 发型: '高束马尾' },
    当前外貌状态: '左臂受伤，脸色发白'
  }
  const fields = anchorRecord.fieldsFromHolder(holder)
  assert(fields.gender === '男', '取到性别')
  assert(!!fields.hair, '取到发型发色')
  assert(!!fields.face, '取到面容')
  const sentence = anchorRecord.composeAnchorSentence(fields)
  assert(sentence.includes('男') && sentence.length > 10, '锚点句能拼出来')

  const fp1 = anchorRecord.fingerprintOf(holder)
  const fp2 = anchorRecord.fingerprintOf({ ...holder, 外貌描述: '身量修长，眉眼偏冷' })
  assert(fp1 !== fp2, '档案改了指纹就变')

  // 没有存档锚点 → 走规则版
  const resolvedRule = anchorRecord.resolveAnchorForPrompt(holder)
  assert(resolvedRule.source === 'rule' && resolvedRule.hasData, '没存档锚点时用规则版')

  // 有存档锚点 → 优先用，且指纹不一致时标 stale
  const record = {
    版本: 1,
    锚点句: '性别：男；发型发色：墨黑长发',
    字段: { gender: '男', hair: '墨黑长发' },
    来源: 'AI',
    抽取于: '2026-12-02T00:00:00.000Z',
    指纹: 'fp_olded'
  }
  const resolvedStored = anchorRecord.resolveAnchorForPrompt({ ...holder, 图像锚点: record })
  assert(resolvedStored.source === 'stored', '有存档锚点时优先用存档')
  assert(resolvedStored.stale === true, '指纹对不上 → 标过期，但不覆盖')

  const fresh = anchorRecord.resolveAnchorForPrompt({
    ...holder,
    图像锚点: { ...record, 指纹: fp1 }
  })
  assert(fresh.stale === false, '指纹对得上 → 不过期')

  // 纯字符串锚点（老写法）也能读
  const legacy = anchorRecord.readStoredAnchor({ 图像锚点: '性别：女；肤色：偏白' })
  assert(legacy && legacy.锚点句.includes('肤色'), '纯字符串锚点兼容')

  // 合并：第二个参数覆盖第一个 —— 实际用法是 mergeAnchorFields(模型给出的, 规则抽到的)
  const merged = anchorRecord.mergeAnchorFields(
    { gender: '男', props: '腰悬长剑' },
    { gender: '女', hair: '银发' }
  )
  assert(merged.gender === '女', '规则抽到的真实字段优先于模型')
  assert(merged.props === '腰悬长剑', '规则没有的字段用模型的')
  assert(merged.hair === '银发', '规则补上模型漏掉的字段')
  ok('锚点记录层')
}

// ───────────── 结果 ─────────────
console.log(`\n${failed === 0 ? '全部通过' : '有失败'}：${passed} 通过 / ${failed} 失败`)
process.exit(failed === 0 ? 0 : 1)
