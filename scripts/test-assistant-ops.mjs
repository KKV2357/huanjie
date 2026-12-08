/**
 * 数据助手操作层的冒烟测试
 *
 * 直接 `node scripts/test-assistant-ops.mjs`：用 tsc（commonjs）把 assistantOps.ts 编到
 * .tmp-assistant，再 require 进来跑断言。和 test-variable-review.mjs 同一套路。
 *
 * 这一层是「模型给的改动能不能落库」的唯一闸门，坏了就是存档被写烂，
 * 所以覆盖重点是**该拦的能不能拦住**，而不是应用得对不对（后者一眼就能看出来）。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { rewriteAliasSpecifiers } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workDir = path.join(root, '.tmp-assistant')
const outDir = path.join(workDir, 'out')

fs.rmSync(workDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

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
      files: ['../src/engine/assistant/assistantOps.ts']
    },
    null,
    2
  )
)

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(process.execPath, [tscBin, '-p', '.tmp-assistant/tsconfig.json'], { cwd: root, stdio: 'inherit' })
rewriteAliasSpecifiers(outDir, { jsExtension: false })
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }))

const require = createRequire(import.meta.url)
const ops = require(path.join(outDir, 'engine', 'assistant', 'assistantOps.js'))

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
  console.log(`  ✓ ${label}`)
}

function section(title) {
  console.log(`\n${title}`)
}

// ───────────── 造一份存档 ─────────────
function makeSave() {
  return {
    元数据: { 存档ID: 'save-1', 版本: 3 },
    角色: {
      身份: { 姓名: '沈砚', 性别: '男', 年龄: 17 },
      属性: {
        气血: { 当前值: 60, 最大值: 100 },
        灵力: { 当前值: 30, 最大值: 50 }
      },
      位置: { 描述: '青云门后山' },
      背包: {
        物品: {
          玉佩: { 物品ID: '玉佩', 名称: '羊脂玉佩', 数量: 1 },
          丹药: { 物品ID: '丹药', 名称: '回气丹', 数量: 2 }
        }
      },
      装备: { 头部: null, 左手: '玉佩' },
      功法: {
        长春功: { 名称: '长春功', 层数: 2, 经验: 120 }
      },
      修炼: { 境界: '练气三层', 修为: 300 }
    },
    社交: {
      关系: {
        王心语: { 名字: '王心语', 好感度: 40, 身份: '同门' }
      },
      记忆: {
        短期记忆: ['上山挑水', '遇见王心语', '夜里打坐'],
        中期记忆: ['拜入青云门'],
        长期记忆: []
      }
    },
    世界: { 信息: { 世界名: '青云界' }, 状态: {} },
    系统: { 配置: {}, 设置: { 主题: 'xianxia' }, 历史: { 叙事: [] }, 联机: {} }
  }
}

// ───────────── 1. 白名单与只读区 ─────────────
section('1. 路径白名单')
{
  const save = makeSave()

  const good = ops.validateAssistantOps(
    [{ op: 'set', path: '角色.属性.气血.当前值', value: 100 }],
    save
  )
  assert(good.ok && good.ops.length === 1, '角色属性可改')

  const meta = ops.validateAssistantOps([{ op: 'set', path: '元数据.存档ID', value: 'x' }], save)
  assert(!meta.ok, '元数据只读')

  const settings = ops.validateAssistantOps([{ op: 'set', path: '系统.设置.主题', value: 'dark' }], save)
  assert(!settings.ok, '系统设置只读')

  const history = ops.validateAssistantOps([{ op: 'del', path: '系统.历史.叙事' }], save)
  assert(!history.ok, '叙事历史只读')

  const outside = ops.validateAssistantOps([{ op: 'set', path: '别的.东西', value: 1 }], save)
  assert(!outside.ok, '白名单外的路径被拒')

  const proto = ops.validateAssistantOps([{ op: 'set', path: '角色.身份.__proto__.污染', value: 1 }], save)
  assert(!proto.ok, '__proto__ 被拦（防原型污染）')

  const badKind = ops.validateAssistantOps([{ op: 'merge', path: '角色.身份', value: {} }], save)
  assert(!badKind.ok, '不认识的操作被拒')

  ok('白名单 / 只读区 / 原型污染')
}

// ───────────── 2. 语义校验 ─────────────
section('2. 操作语义')
{
  const save = makeSave()

  const delMissing = ops.validateAssistantOps([{ op: 'del', path: '角色.装备.右手' }], save)
  assert(!delMissing.ok, '删不存在的键被拒')

  const pushArr = ops.validateAssistantOps([{ op: 'push', path: '社交.记忆.短期记忆', value: '新的一条' }], save)
  assert(pushArr.ok, '往记忆数组追加放行')

  const pushNonArr = ops.validateAssistantOps([{ op: 'push', path: '角色.身份', value: 'x' }], save)
  assert(!pushNonArr.ok, '对非数组 push 被拒')

  const delRoot = ops.validateAssistantOps([{ op: 'del', path: '角色.属性' }], save)
  assert(!delRoot.ok, '不能整块删属性')

  const dup = ops.validateAssistantOps(
    [
      { op: 'set', path: '角色.身份.姓名', value: '甲' },
      { op: 'set', path: '角色.身份.姓名', value: '乙' }
    ],
    save
  )
  assert(!dup.ok, '同一消息重复改同一路径被拒')

  const fn = ops.validateAssistantOps([{ op: 'set', path: '角色.身份.姓名', value: undefined }], save)
  assert(!fn.ok, '拿不到值（undefined）被拒')

  ok('删除 / 追加 / 重复 / 非法值')
}

// ───────────── 3. 应用 ─────────────
section('3. 应用到副本')
{
  const save = makeSave()
  const before = JSON.stringify(save)

  const validation = ops.validateAssistantOps(
    [
      { op: 'set', path: '角色.属性.气血.当前值', value: 100 },
      { op: 'del', path: '社交.记忆.短期记忆.2' },
      { op: 'push', path: '社交.记忆.短期记忆', value: '回山复命' },
      { op: 'set', path: '角色.功法.长春功.层数', value: 3 },
      { op: 'set', path: '角色.背包.物品.新剑', value: { 物品ID: '新剑', 名称: '青锋', 数量: 1 } }
    ],
    save
  )
  assert(validation.ok, '一组改动整体过闸')

  const { state, changes } = ops.applyAssistantOps(save, validation.ops)
  assert(changes.length === 5, '五条都记进 changes')
  assert(state.角色.属性.气血.当前值 === 100, '属性被改到 100')
  assert(state.社交.记忆.短期记忆[2] === '回山复命', '删掉第 3 条后追加落在末尾')
  assert(state.社交.记忆.短期记忆.length === 3, '删一条加一条，长度不变')
  assert(state.角色.功法.长春功.层数 === 3, '功法层数被改')
  assert(state.角色.背包.物品.新剑.名称 === '青锋', '新增背包物品')
  assert(state.元数据.存档ID === 'save-1', '元数据一个字没动')
  assert(JSON.stringify(save) === before, '原存档不被修改（纯函数）')
  ok('改动落地且不脏原档')
}

// ───────────── 4. 人话与解析 ─────────────
section('4. 描述与回包解析')
{
  const change = {
    op: 'set',
    path: '角色.属性.气血.当前值',
    before: 60,
    after: 100
  }
  assert(ops.describeAssistantOp(change).includes('属性'), '描述里带中文分类')
  assert(ops.previewValue({ a: 1 }).includes('a'), '对象预览压成一行')
  assert(ops.previewValue('很长的一段话'.repeat(20)).endsWith('…'), '超长预览被截断')

  const parsed = ops.parseAssistantReply(
    '好的，我来改：\n```json\n{"reply":"已回满气血","ops":[{"op":"set","path":"角色.属性.气血.当前值","value":100}]}\n```'
  )
  assert(parsed && parsed.reply === '已回满气血', '代码块包裹的 JSON 能解析')
  assert(parsed && parsed.ops.length === 1, 'ops 取得到')

  assert(ops.parseAssistantReply('抱歉我不太明白') === null, '纯文本回包判为不合法')
  ok('描述与解析')
}

// ───────────── 结果 ─────────────
console.log(`\n${failed === 0 ? '全部通过' : '有失败'}：${passed} 通过 / ${failed} 失败`)
process.exit(failed === 0 ? 0 : 1)
