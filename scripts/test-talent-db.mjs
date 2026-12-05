/**
 * 天赋数据库（constants/talentDb + data/creationExtras 的 AI 条目）回归测试
 *
 * 直接 `node scripts/test-talent-db.mjs`：把 talentDb.ts / creationExtras.ts /
 * worldGenres.ts / fateAttributes.ts 一起编译到 .tmp-talent 再断言。
 *
 * 锁住玩家 2026-11-20 定下的口径：
 *   1. 库是唯一权威：同名天赋只有一套加成，AI 这次写「魅力+1」也得按库里的「魅力+3」算
 *   2. 库里没有的才新造；新造必须压进「单项 ≤±3、合计 ≤5」，并且**真的进库**——
 *      之后任何角色创角时都能选到，按属性净增减扣天道点
 *   3. 每个新 NPC 3 个天赋（提示词与代码共用一个常量）
 *   4. 纯字符串条目（旧存档的 `天赋: ["剑术"]`）不入库：没有加成可补，收进去只是脏数据
 *   5. 名字比对要容忍书名号/引号/空格
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-talent')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const rewrite = (srcName, dstName, rules) => {
  let code = fs.readFileSync(path.join(root, 'src', srcName), 'utf8')
  for (const [from, to] of rules) code = code.split(from).join(to)
  fs.writeFileSync(path.join(outDir, dstName), code)
}

rewrite('shared/constants/talentDb.ts', 'talentDb.ts', [
  ["from '@/shared/data/creationExtras'", "from './creationExtras'"],
  ["from '@/shared/data/worldGenres'", "from './worldGenres'"],
])
rewrite('shared/data/creationExtras.ts', 'creationExtras.ts', [
  ["from '@/shared/data/worldGenres'", "from './worldGenres'"],
  ["from '@/shared/constants/fateAttributes'", "from './fateAttributes'"],
])
rewrite('shared/data/worldGenres.ts', 'worldGenres.ts', [])
rewrite('shared/constants/fateAttributes.ts', 'fateAttributes.ts', [])

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'talentDb.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' }
)

// tsc 编出来的 import 不带扩展名，Node ESM 不认，补成 .js
for (const f of ['talentDb.js', 'creationExtras.js', 'worldGenres.js', 'fateAttributes.js']) {
  const p = path.join(outDir, f)
  if (!fs.existsSync(p)) continue
  fs.writeFileSync(
    p,
    fs.readFileSync(p, 'utf8').replace(/from '\.\/([A-Za-z0-9_]+)'/g, "from './$1.js'")
  )
}

const T = await import(pathToFileURL(path.join(outDir, 'talentDb.js')).href)
const C = await import(pathToFileURL(path.join(outDir, 'creationExtras.js')).href)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}
const ok = (name, cond) => check(name, Boolean(cond), true)

// —— 1. 库底 ——
const builtin = T.listTalentDbEntries()
ok('库底≥150 条', builtin.length >= 150)
ok('库底每条都有名字', builtin.every((t) => typeof t.name === 'string' && t.name.length > 0))
ok(
  '库底每条的 cost = 加成代数和',
  builtin.every((t) => t.cost === t.bonuses.reduce((s, b) => s + Number(String(b).replace(/^[^+-]+/, '')), 0))
)
check('每个新 NPC 的天赋条数', T.TALENTS_PER_NPC, 3)

// —— 2. 加成收口 ——
check('正常加成原样保留', C.clampTraitBonuses(['魅力+3', '灵性+2']), {
  bonuses: ['灵性+2', '魅力+3'],
  cost: 5,
})
check('单项超限夹到 ±3', C.clampTraitBonuses(['悟性+20']).bonuses, ['悟性+3'])
check('负向也夹到 -3', C.clampTraitBonuses(['气运-9']).bonuses, ['气运-3'])
ok('正向合计不超 5', C.clampTraitBonuses(['气血+4', '体魄+4', '身法+4']).cost <= 5)
check('乱写的文本不计点', C.clampTraitBonuses(['乱七八糟']), { bonuses: [], cost: 0 })
check('空数组不计点', C.clampTraitBonuses([]), { bonuses: [], cost: 0 })

// —— 3. 档位推断 ——
check('0 点 → 平庸', C.inferTraitTier(0), '平庸')
check('5 点 → 稀有', C.inferTraitTier(5), '稀有')
check('9 点 → 传说', C.inferTraitTier(9), '传说')

// —— 4. 名字比对 ——
ok('名字精确命中「天籁之声」', Boolean(C.findTraitByName('天籁之声')))
ok('书名号包裹也命中', Boolean(C.findTraitByName('「天籁之声」')))
ok('前后空格也命中', Boolean(C.findTraitByName('  天籁之声  ')))
ok('不存在的名字不命中', !C.findTraitByName('绝对不存在的天赋xyz'))

// —— 5. 已有天赋：按库补全，AI 写错也按库 ——
const tianlai = T.canonicalizeNpcTalent({ 名称: '天籁之声', 描述: 'AI 随便写的', 加成: '魅力+1' })
// 加成标签按先天八司顺序输出（气血/体魄/灵性/精神/身法/悟性/气运/魅力），所以灵性在前
check('同名天赋的加成以库为准', tianlai.talent.加成, '灵性+2,魅力+3')
check('同名天赋的描述以库为准', tianlai.talent.描述.length > 0, true)
check('同名天赋不算新增', tianlai.added, null)

// —— 6. 新天赋：补全后真的进库 ——
const before = T.listTalentDbEntries().length
const made = T.canonicalizeNpcTalents(
  [{ 名称: '踏雪无痕', 描述: '走在薄雪上不留脚印。', 加成: '身法+3,气运-1' }],
  { genre: '修仙' }
)
check('新天赋被收进库', made.added, ['踏雪无痕'])
check('库条数 +1', T.listTalentDbEntries().length, before + 1)
check('新天赋加成已规范化', made.list[0].加成, '身法+3,气运-1')
check('新天赋据加成计价', C.findTraitByName('踏雪无痕').cost, 2)
check('新天赋记在当前世界观名下', C.findTraitByName('踏雪无痕').genre, '修仙')
check('新天赋标为 AI 生成', C.findTraitByName('踏雪无痕').group, 'AI')

// —— 7. 入库之后：创角列表里能选到（这才是「补进开局天赋选项」） ——
const xiuxianPool = C.traitsForGenre('修仙')
ok('创角修仙列表里能找到新天赋', xiuxianPool.some((t) => t.name === '踏雪无痕'))
const modernPool = C.traitsForGenre('现代')
ok('现代列表里看不到修仙天赋', !modernPool.some((t) => t.name === '踏雪无痕'))

// —— 8. 同名重复只留一条，缺名字的丢掉 ——
const dup = T.canonicalizeNpcTalents(
  [{ 名称: '天籁之声', 加成: '魅力+3' }, { 名称: '天籁之声', 加成: '魅力+3' }, { 描述: '没有名字' }],
  {}
)
check('同名去重', dup.list.length, 1)
check('缺名字被丢掉', dup.dropped, 1)

// —— 9. 纯字符串不入库 ——
const stringOnlyBefore = T.listTalentDbEntries().length
const str = T.canonicalizeNpcTalents(['剑术'], {})
check('纯字符串保留在 NPC 身上', str.list[0].名称, '剑术')
check('纯字符串不入库', T.listTalentDbEntries().length, stringOnlyBefore)
check('纯字符串没有编造加成', str.list[0].加成, '')

// —— 10. 整份是字符串时也能拆 ——
const splitted = T.canonicalizeNpcTalents('天籁之声、过目不忘', {})
check('字符串列表拆成两条', splitted.list.map((t) => t.名称), ['天籁之声', '过目不忘'])

// —— 11. 世界观推断 ——
check('修仙世界', T.genreOfSaveWorld({ 世界名称: '青云界', 世界背景: '宗门林立' }), '修仙')
check('现代世界', T.genreOfSaveWorld({ 世界名称: '临海市', 世界背景: '都市霓虹与手机' }), '现代')
check('古代世界', T.genreOfSaveWorld({ 世界名称: '大玄王朝', 世界背景: '江湖门派与镖局' }), '古代')
check('空世界回落修仙', T.genreOfSaveWorld(null), '修仙')

// —— 12. 提示词 ——
ok('规则文本写了 3 个天赋', T.TALENT_DB_RULE_TEXT.includes('3 个天赋'))
ok('规则文本要求先查库', T.TALENT_DB_RULE_TEXT.includes('先查库'))
ok('规则文本写明单项 ±3', T.TALENT_DB_RULE_TEXT.includes('±3'))
const block = T.talentDbPromptBlock('修仙')
ok('名字表有标题', block.includes('# 天赋库'))
ok('名字表含天籁之声', block.includes('天籁之声'))
ok('名字表没有未求值的模板', !block.includes('${'))
ok('名字表按档位分行', block.includes('平庸:') && block.includes('稀有:'))
ok('名字表长度可控（< 4000 字）', block.length < 4000)
const modernBlock = T.talentDbPromptBlock('现代')
ok('现代名单里没有修仙专属词条', !modernBlock.includes('丹道初解'))
ok('现代名单里仍有通用词条', modernBlock.includes('过目不忘'))

// —— 13. 恢复幂等（读完库再读一次不能翻倍） ——
const snapshot = T.snapshotAiTraits()
const afterFirst = T.listTalentDbEntries().length
T.restoreTalentDb(snapshot)
const afterSecond = T.listTalentDbEntries().length
T.restoreTalentDb(snapshot)
check('恢复两次条数不变', [afterSecond, T.listTalentDbEntries().length], [afterFirst, afterFirst])
ok('恢复后 AI 条目 id 保持', snapshot.every((s) => C.findTrait(s.id)?.name === s.name))

// —— 14. 脏标记：入库要能被落盘层看见 ——
C.consumeTraitLibraryDirty()
T.canonicalizeNpcTalents([{ 名称: '闻香识药', 加成: '灵性+2' }], {})
check('新增后脏标记亮起', C.consumeTraitLibraryDirty(), true)
check('取过一次后熄灭', C.consumeTraitLibraryDirty(), false)

fs.rmSync(outDir, { recursive: true, force: true })

console.log(`\n天赋库测试：${pass} 通过，${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.error(`  ✗ ${f}`)
  process.exit(1)
}
