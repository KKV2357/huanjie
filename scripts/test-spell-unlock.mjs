/**
 * [R67] 旧存档法术全解锁迁移的回归测试
 *
 * 直接 `node scripts/test-spell-unlock.mjs`：
 * 用 scripts/tsconfig.test-utils.json 把 spellUnlockMigration + techniqueSpellPolicy 编译到 .tmp-test，
 * 补 ESM 后缀后断言。不引测试框架。
 *
 * 锁住这些行为：
 *   1. 首次跑：把书里所有法术压到第 1 层、补齐已解锁技能、清掉层级.解锁技能、补功法进度镜像、写标记与名单
 *   2. 再跑一次：无改动（幂等，changed=false）
 *   3. 旧书后续被 AI 重写成「压轴在第 3 层」：因为已在名单里，读档会再抹平一次
 *   4. 迁移之后新写的书：不在名单里，压轴照旧保留（R66 口径不被抹掉）
 *   5. 没有功法 / 没有元数据：不动、不报错
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-test')
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-utils.json'], {
  cwd: root,
  stdio: 'inherit',
})

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  )
for (const file of walk(outDir)) {
  if (!file.endsWith('.js')) continue
  const src = fs.readFileSync(file, 'utf8')
  const patched = src
    .replace(/from '(\.{1,2}\/[^']+?)'/g, (m, spec) => (spec.endsWith('.js') ? m : `from '${spec}.js'`))
    .replace(/from '@\/utils\/([^']+?)'/g, (m, spec) => `from './${spec.endsWith('.js') ? spec : `${spec}.js`}'`)
    .replace(/from '@\/shared\/constants\/([^']+?)'/g, (m, spec) => `from '../constants/${spec.endsWith('.js') ? spec : `${spec}.js`}'`)
  if (patched !== src) fs.writeFileSync(file, patched)
}

const { migrateLegacySpellUnlock } = await import(
  pathToFileURL(path.join(outDir, 'utils', 'spellUnlockMigration.js')).href + `?v=${Date.now()}`
)

let pass = 0
const fails = []
const check = (name, cond, extra = '') => {
  if (cond) pass += 1
  else fails.push(`${name}${extra ? ` :: ${extra}` : ''}`)
}

/** 一本书：稀世档（8 层）带 2 道术，其中一道压在第 3 层 */
const makeBook = (overrides = {}) => ({
  名称: '大日金光诀',
  类型: '功法',
  总层数: 8,
  功法技能: [
    { 技能名称: '金乌焚天', 技能描述: '召金乌虚影焚身', 解锁层: 1, 消耗: '法力30点', 阶: '高阶' },
    { 技能名称: '金光护体', 技能描述: '金光成罩', 解锁层: 3, 消耗: '法力50点', 阶: '高阶' },
  ],
  已解锁技能: ['金乌焚天'],
  层级: [
    { 层: 1, 加成: [], 解锁技能: ['金乌焚天'] },
    { 层: 2, 加成: [], 解锁技能: ['金光护体'] },
  ],
  ...overrides,
})

const makeSave = () => ({
  元数据: { 版本号: 3, 存档ID: 's1' },
  角色: {
    背包: { 物品: { '物品-001': makeBook() } },
    功法: { 功法进度: { '物品-001': { 已解锁技能: ['金乌焚天'] } } },
  },
})

// 1) 首次跑
{
  const save = makeSave()
  const r = migrateLegacySpellUnlock(save)
  const book = save.角色.背包.物品['物品-001']
  check('首次：changed=true', r.changed === true)
  check('首次：放行 1 本', r.books === 1, `books=${r.books}`)
  check('首次：放出 1 道', r.released === 1, `released=${r.released}`)
  check('首次：全部压到第 1 层', book.功法技能.every((s) => s.解锁层 === 1))
  check('首次：已解锁技能补齐', book.已解锁技能.length === 2 && book.已解锁技能.includes('金光护体'))
  check('首次：层级不再写解锁技能', book.层级.every((l) => l.解锁技能.length === 0))
  check('首次：功法进度镜像补齐', save.角色.功法.功法进度['物品-001'].已解锁技能.length === 2)
  check('首次：标记写入', save.元数据.迁移?.R67法术全解锁 === true)
  check('首次：名单记下这本书', (save.元数据.迁移?.R67已放行功法 ?? []).includes('物品-001'))
}

// 2) 再跑一次：幂等
{
  const save = makeSave()
  migrateLegacySpellUnlock(save)
  const r2 = migrateLegacySpellUnlock(save)
  check('二次：changed=false', r2.changed === false, `changed=${r2.changed}`)
  check('二次：不再放行', r2.books === 0 && r2.released === 0)
}

// 3) 旧书被 AI 重写回压轴 → 读档再抹
{
  const save = makeSave()
  migrateLegacySpellUnlock(save)
  // 模拟下一回合 AI 又写成「第 3 层解锁金光护体」
  save.角色.背包.物品['物品-001'].功法技能[1].解锁层 = 3
  save.角色.背包.物品['物品-001'].层级[1].解锁技能 = ['金光护体']
  const r = migrateLegacySpellUnlock(save)
  check('重写：changed=true', r.changed === true)
  check('重写：又压回第 1 层', save.角色.背包.物品['物品-001'].功法技能[1].解锁层 === 1)
  check('重写：层级再清空', save.角色.背包.物品['物品-001'].层级[1].解锁技能.length === 0)
}

// 4) 迁移之后的新书保留压轴
{
  const save = makeSave()
  migrateLegacySpellUnlock(save)
  save.角色.背包.物品['物品-002'] = makeBook({ 名称: '玄阴真解' })
  const fresh = save.角色.背包.物品['物品-002']
  fresh.物品ID = '物品-002'
  const r = migrateLegacySpellUnlock(save)
  check('新书：不被动', fresh.功法技能[1].解锁层 === 3, `层=${fresh.功法技能[1].解锁层}`)
  check('新书：不写进名单', !(save.元数据.迁移.R67已放行功法 ?? []).includes('物品-002'))
  check('新书：changed=false（没有要改的）', r.changed === false, `changed=${r.changed}`)
}

// 5) 空档不炸
{
  const save = { 角色: { 背包: { 物品: {} } }, 元数据: {} }
  const r = migrateLegacySpellUnlock(save)
  check('空档：不放行任何书', r.books === 0 && r.released === 0)
  check('空档：仍然写标记（免得每次读档重扫）', save.元数据.迁移?.R67法术全解锁 === true)
  check('空档案：直接返回不改动', migrateLegacySpellUnlock({}).changed === false)
}

// 6) 只有非功法物品：仍会写标记（避免每次读档重复扫）
{
  const save = { 元数据: {}, 角色: { 背包: { 物品: { a: { 名称: '丹药', 类型: '丹药' } } } } }
  const r = migrateLegacySpellUnlock(save)
  check('无功法：写标记', save.元数据.迁移?.R67法术全解锁 === true)
  check('无功法：changed=true（标记算改动）', r.changed === true)
}

console.log(`\n[R67 法术全解锁迁移] 通过 ${pass} / 失败 ${fails.length}`)
if (fails.length) {
  for (const f of fails) console.log(`  ✗ ${f}`)
  process.exitCode = 1
} else {
  console.log('  全部通过')
}
