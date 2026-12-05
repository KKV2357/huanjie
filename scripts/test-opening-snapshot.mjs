/**
 * 开局方案（utils/openingSnapshot）回归测试
 *
 * 直接 `node scripts/test-opening-snapshot.mjs`：
 * 把 openingSnapshot.ts 编译到 .tmp-snapshot，喂一个内存版 localStorage 再断言。
 *
 * 锁住玩家 2026-11-20 提的场景：
 *   「对开局首幕不满意 → 快速再开一次，不用重复输入」
 *   —— 存的东西必须真能回填（payload/extras/地图/出生点/开局开关五样齐全），
 *      并且反复微调文案不要把抽屉堆满。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-snapshot')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// 三个 import type 都在编译期消失，这里换成同名类型别名，省得为了测试去装 pinia
let code = fs.readFileSync(path.join(root, 'src/platform/storage/openingSnapshot.ts'), 'utf8')
code = code
  .replace(/import type \{ BirthPlaceSelection \} from '@\/schema';?/, 'type BirthPlaceSelection = any;')
  .replace(/import type \{ CharacterCreationPayload \} from '@\/app\/stores\/characterCreationStore';?/, 'type CharacterCreationPayload = any;')
  .replace(/import type \{ CreationExtras \} from '@\/shared\/data\/creationExtras';?/, 'type CreationExtras = any;')
fs.writeFileSync(path.join(outDir, 'openingSnapshot.ts'), code)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'openingSnapshot.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' }
)

// localStorage 替身：只实现这套代码用到的方法
class MemoryStorage {
  constructor() { this.map = new Map() }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null }
  setItem(k, v) { this.map.set(k, String(v)) }
  removeItem(k) { this.map.delete(k) }
  clear() { this.map.clear() }
}
globalThis.localStorage = new MemoryStorage()

const S = await import(pathToFileURL(path.join(outDir, 'openingSnapshot.js')).href)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}
const ok = (name, cond) => check(name, Boolean(cond), true)

/** 造一份「命格 + 文案」的数据；over 里改哪个就覆盖哪个 */
const makeData = (over = {}) => ({
  payload: {
    character_name: '沈砚',
    gender: '男',
    race: '人族',
    world_id: 1,
    talent_tier_id: 1,
    current_age: 16,
    vitality: 6, physique: 5, spirituality: 7, temperament: 6,
    agility: 4, comprehension: 8, fortune: 3, charm: 5,
    五行点数: { 金: 10, 木: 10, 水: 10, 火: 40, 土: 10 },
    selected_talent_ids: [],
    realm: '凡人',
    appearance: '清瘦少年',
    personality: '话少',
    openingScene: '清晨的渡口',
    ...(over.payload ?? {}),
  },
  extras: {
    identity_id: 'identity_001',
    trait_ids: ['trait_001', 'trait_010'],
    companion_id: null,
    custom_companion: { name: '', identity: '', realm: '', background: '' },
    custom_identities: [],
    ...(over.extras ?? {}),
  },
  worldMapId: over.worldMapId ?? 'map_qingyun',
  birthPlace: over.birthPlace ?? { kind: 'location', name: '渡口镇', x: 12, y: 34 },
  useStreamingStart: over.useStreamingStart ?? true,
  splitResponseGeneration: over.splitResponseGeneration ?? true,
  names: {
    world: '青云界',
    talentTier: '凡人',
    origin: '山野猎户之子',
    spiritRoot: '中灵根·火',
    talents: [],
    ...(over.names ?? {}),
  },
})

const save = (over = {}, title = '沈砚 · 青云界 · 中灵根·火', subtitle = '山野猎户之子 · 凡人') =>
  S.saveOpeningSnapshot({ data: makeData(over), title, subtitle })

// —— 1. 空抽屉 ——
check('初始为空', S.loadOpeningSnapshots(), [])

// —— 2. 存一条 ——
const first = save()
check('存完只有一条', S.loadOpeningSnapshots().length, 1)
check('新增不是覆盖', first.replaced, false)
check('标题保留', S.loadOpeningSnapshots()[0].title, '沈砚 · 青云界 · 中灵根·火')
check('副标题保留', S.loadOpeningSnapshots()[0].subtitle, '山野猎户之子 · 凡人')
ok('存了时间戳', typeof first.snapshot.savedAt === 'number' && first.snapshot.savedAt > 0)

// —— 3. 五样回填信息缺一不可 ——
const loaded = S.loadOpeningSnapshots()[0]
check('payload 被完整存下', loaded.data.payload.openingScene, '清晨的渡口')
check('extras 被完整存下', loaded.data.extras.trait_ids, ['trait_001', 'trait_010'])
check('地图 id 被存下', loaded.data.worldMapId, 'map_qingyun')
check('出生点被存下', loaded.data.birthPlace.name, '渡口镇')
check('开局开关被存下', [loaded.data.useStreamingStart, loaded.data.splitResponseGeneration], [true, true])
check('名字兜底被存下', loaded.data.names.spiritRoot, '中灵根·火')

// —— 4. 只改文案：同一套命格 → 覆盖不新增 ——
await new Promise((r) => setTimeout(r, 5))
const edited = save({
  payload: { character_name: '沈砚之', appearance: '改为高个', openingScene: '雨夜的破庙' },
})
check('改文案后仍是一条', S.loadOpeningSnapshots().length, 1)
check('识别为覆盖', edited.replaced, true)
check('id 不变', S.loadOpeningSnapshots()[0].id, first.snapshot.id)
check('新文案生效', S.loadOpeningSnapshots()[0].data.payload.openingScene, '雨夜的破庙')
ok('时间戳被刷新', S.loadOpeningSnapshots()[0].savedAt >= first.snapshot.savedAt)

// —— 5. 改命格 → 新增一条 ——
save({ names: { world: '大靖江湖', spiritRoot: '无灵根' } }, '沈砚 · 大靖江湖 · 无灵根')
check('换世界算另一套', S.loadOpeningSnapshots().length, 2)
check('最新排最前', S.loadOpeningSnapshots()[0].title, '沈砚 · 大靖江湖 · 无灵根')

// 词条、五行点数、八司任一变化都要算新的一套
save({ extras: { trait_ids: ['trait_001'] } })
check('换词条算另一套', S.loadOpeningSnapshots().length, 3)
save({ payload: { vitality: 9 } })
check('换八司算另一套', S.loadOpeningSnapshots().length, 4)
save({ payload: { 五行点数: { 金: 20, 木: 10, 水: 10, 火: 30, 土: 10 } } })
check('换灵根点数算另一套', S.loadOpeningSnapshots().length, 5)
save({ worldMapId: 'map_other' })
check('换地图算另一套', S.loadOpeningSnapshots().length, 6)

// —— 6. 上限：只留最新的 MAX 条 ——
for (let i = 0; i < S.MAX_OPENING_SNAPSHOTS + 4; i += 1) {
  save({ extras: { identity_id: `identity_${100 + i}` } }, `方案 ${i}`)
}
check('抽屉不会无限增长', S.loadOpeningSnapshots().length, S.MAX_OPENING_SNAPSHOTS)
check('留下的是最新的', S.loadOpeningSnapshots()[0].title.startsWith('方案 '), true)

// —— 7. 删除 ——
const beforeDelete = S.loadOpeningSnapshots()
const keepId = beforeDelete[1].id
const afterDelete = S.deleteOpeningSnapshot(beforeDelete[0].id)
check('删除后少一条', afterDelete.length, beforeDelete.length - 1)
ok('删的是指定那条', !afterDelete.some((s) => s.id === beforeDelete[0].id))
ok('其余保留', afterDelete.some((s) => s.id === keepId))

// —— 8. 坏数据不能炸 ——
localStorage.setItem(S.OPENING_SNAPSHOT_KEY, '{这不是 JSON')
check('坏 JSON 按空抽屉处理', S.loadOpeningSnapshots(), [])
localStorage.setItem(S.OPENING_SNAPSHOT_KEY, '{"a":1}')
check('非数组按空抽屉处理', S.loadOpeningSnapshots(), [])
localStorage.setItem(S.OPENING_SNAPSHOT_KEY, JSON.stringify([{ id: 'x' }, { id: 'ok', data: {}, savedAt: 1 }]))
check('坏条目被过滤，好的留下', S.loadOpeningSnapshots().map((s) => s.id), ['ok'])

// —— 9. 摘要 ——
localStorage.clear()
const one = save({}, '沈砚 · 青云界 · 中灵根·火', '山野猎户之子 · 凡人')
check('摘要含灵根与身份修为', S.snapshotSummary(one.snapshot), '中灵根·火 · 山野猎户之子 · 凡人')
ok('时间文本可读', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(S.snapshotTimeText(one.snapshot)))

fs.rmSync(outDir, { recursive: true, force: true })

console.log(`\n开局方案测试：${pass} 通过，${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.error(`  ✗ ${f}`)
  process.exit(1)
}
