/**
 * 剧情数据库（原生实现）的冒烟测试
 *
 * 直接 `node scripts/test-game-database.mjs`：用 tsc 把 src/services/gameDatabase.ts
 * 单独编译到 .tmp-db（该文件零依赖，不需要别名与 rootDir 处理），
 * 再用假 localStorage 跑断言。不引测试框架，与 test-tavern-compat.mjs 同一套路。
 *
 * 覆盖的三件事都是「接线正确性」而不是内部细节：
 *   1. 快照归属：换档才丢、回写不丢 —— 决定面板里能不能看到历史
 *   2. 同回合判重：同一回合只留一份
 *   3. 变化集与一句话摘要：决定提示词里那句「上回合的变化」是不是真有内容
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-db')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')

// 重构后这两个文件之间改成了 `@/platform/storage/xxx` 别名，命令行 tsc 解析不了，
// 先复制到临时目录并把别名折成同目录相对路径，再就地编译。
for (const name of ['gameDatabase.ts', 'dbEntityBackfill.ts']) {
  const code = fs
    .readFileSync(path.join(root, 'src/platform/storage', name), 'utf8')
    .replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1'")
  fs.writeFileSync(path.join(outDir, name), code)
}

execFileSync(
  process.execPath,
  [
    tscBin,
    path.join(outDir, 'gameDatabase.ts'),
    '--module',
    'esnext',
    '--target',
    'es2022',
    '--moduleResolution',
    'node',
    '--skipLibCheck',
    '--strict'
  ],
  { cwd: root, stdio: 'inherit' }
)

// ESM 需要显式后缀：tsc 产出的 import 不带 .js，这里补上再改名
const dbCompiled = path.join(outDir, 'gameDatabase.js')
fs.writeFileSync(
  path.join(outDir, 'gameDatabase.mjs'),
  fs.readFileSync(dbCompiled, 'utf8').replace(/from '\.\/dbEntityBackfill'/g, "from './dbEntityBackfill.mjs'")
)
fs.renameSync(path.join(outDir, 'dbEntityBackfill.js'), path.join(outDir, 'dbEntityBackfill.mjs'))

// ───────────── 假 localStorage ─────────────
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() {
    return store.size
  }
}

const db = await import(pathToFileURL(path.join(outDir, 'gameDatabase.mjs')).href)
const {
  buildDatabase,
  toSnapshot,
  saveSnapshot,
  loadSnapshots,
  clearSnapshots,
  adoptSnapshotScope,
  autoSnapshotIfNewTurn,
  lastChangeSummary,
  diffSnapshots,
  summarizeChanges,
  knownEntityNames
} = db

const bf = await import(pathToFileURL(path.join(outDir, 'dbEntityBackfill.mjs')).href)
const { recordBackfillEntities, removeBackfillEntity, clearBackfill, loadBackfill, MAX_BACKFILL_PER_TURN } = bf

const SNAPSHOT_KEY = 'huanjie_db_snapshots_v1'
/** 落盘是 setTimeout(0)，断言前要让出一次主线程 */
const flush = () => new Promise((r) => setTimeout(r, 5))

let pass = 0
let fail = 0
function ok(name, cond, extra) {
  if (cond) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`)
  }
}

/** 造一份最小可用的存档状态：角色一行 + 两个 NPC */
function makeState(overrides = {}) {
  return {
    character: {
      名字: '沈砚',
      境界: '炼气七层',
      属性: {
        灵石: { 当前: overrides.stone ?? 120 },
        气血: { 当前: overrides.hp ?? 100 }
      },
      ...(overrides.characterExtra ?? {})
    },
    relationships: {
      苏婉: { 好感: overrides.suFavor ?? 40, 关系: '同门' },
      陆昭: { 好感: 10, 关系: '宿敌' },
      ...(overrides.relationshipsExtra ?? {})
    }
  }
}

console.log('\n[剧情数据库] 表化')
{
  const database = buildDatabase(makeState(), 1)
  const names = database.tables.map((t) => t.name)
  ok('抽出角色表', names.includes('角色'))
  ok('抽出 NPC 表', names.includes('NPC'))
  const role = database.tables.find((t) => t.name === '角色')
  ok('角色表只有一行（整对象压行，不拆成身份字段）', role.rows.length === 1, `实际 ${role.rows.length}`)
  ok('角色行带名字', role.rows[0]['ID'] === '沈砚', JSON.stringify(role.rows[0]))
  ok('属性拍平成列', role.rows[0]['灵石'] === 120, JSON.stringify(role.rows[0]))
  const npc = database.tables.find((t) => t.name === 'NPC')
  ok('NPC 表两行', npc.rows.length === 2, `实际 ${npc.rows.length}`)
}

console.log('\n[剧情数据库] 同回合判重')
{
  clearSnapshots()
  const s1 = makeState()
  const first = autoSnapshotIfNewTurn(s1, 3)
  ok('首次记录成功', !!first)
  const again = autoSnapshotIfNewTurn(s1, 3)
  ok('同回合第二次返回 null', again === null)
  ok('快照只有一份', loadSnapshots().length === 1, `实际 ${loadSnapshots().length}`)
}

console.log('\n[剧情数据库] 变化集与一句话摘要')
{
  clearSnapshots()
  autoSnapshotIfNewTurn(makeState({ stone: 120 }), 1)
  autoSnapshotIfNewTurn(
    makeState({ stone: 80, hp: 62, relationshipsExtra: { 秦九: { 好感: 0, 关系: '路人' } } }),
    2
  )
  const all = loadSnapshots()
  ok('两份快照', all.length === 2, `实际 ${all.length}`)
  const cs = diffSnapshots(all[0], all[1])
  ok('识别到数值变化', cs.changed.some((c) => String(c.fields).includes('灵石')), JSON.stringify(cs.changed))
  ok('识别到新增 NPC', cs.added.some((a) => a.key === '秦九'), JSON.stringify(cs.added))

  const summary = lastChangeSummary(8)
  ok('摘要非空', summary.length > 0)
  ok('摘要含数值前后值', summary.includes('灵石') && summary.includes('120') && summary.includes('80'), summary)
  ok('摘要含新增实体', summary.includes('秦九'), summary)
  ok('摘要是一句话（无换行）', !summary.includes('\n'))
  ok('变化集里也有关键字', summarizeChanges(cs, 5).includes('秦九'))
}

console.log('\n[剧情数据库] 无变化时不注入')
{
  clearSnapshots()
  autoSnapshotIfNewTurn(makeState(), 1)
  autoSnapshotIfNewTurn(makeState(), 2)
  ok('状态未变 → 空串（提示词不追加）', lastChangeSummary(8) === '', JSON.stringify(lastChangeSummary(8)))
  clearSnapshots()
  autoSnapshotIfNewTurn(makeState(), 1)
  ok('只有一份快照 → 空串', lastChangeSummary(8) === '')
}

console.log('\n[剧情数据库] 快照归属：换档才清、回写不清')
{
  clearSnapshots()
  autoSnapshotIfNewTurn(makeState(), 1)
  autoSnapshotIfNewTurn(makeState({ stone: 90 }), 2)
  // 本会话首次认领：保留历史（旧存档上来的快照不能因为换了键名就丢）
  ok('首次认领不清空', adoptSnapshotScope('save_A') === false && loadSnapshots().length === 2)
  // 同一存档被反复 loadFromSaveData 回写（变量补丁 / 门派内容 / 初始化）
  for (let i = 0; i < 5; i++) adoptSnapshotScope('save_A')
  ok('同档回写五次仍保留', loadSnapshots().length === 2, `实际 ${loadSnapshots().length}`)
  autoSnapshotIfNewTurn(makeState({ stone: 60 }), 3)
  ok('回写后还能继续记新回合', loadSnapshots().length === 3, `实际 ${loadSnapshots().length}`)
  // 真换档
  ok('换档返回 true', adoptSnapshotScope('save_B') === true)
  ok('换档后历史清空', loadSnapshots().length === 0)
  autoSnapshotIfNewTurn(makeState(), 41)
  ok('新档第 1 回合不被旧档回合号判重', loadSnapshots().length === 1)
  adoptSnapshotScope('')
  ok('空键不误清（老存档没有存档ID）', loadSnapshots().length === 1)
}

console.log('\n[剧情数据库] 落盘格式与旧格式兼容')
{
  clearSnapshots()
  autoSnapshotIfNewTurn(makeState(), 1)
  adoptSnapshotScope('save_A')
  await flush()
  const raw = JSON.parse(store.get(SNAPSHOT_KEY))
  ok('落盘为 {scope, items}', !!raw && raw.scope === 'save_A' && Array.isArray(raw.items), JSON.stringify(raw)?.slice(0, 60))

  // 模拟老版本存下的裸数组
  store.set(SNAPSHOT_KEY, JSON.stringify([toSnapshot(buildDatabase(makeState(), 7))]))
  // 内存镜像已经存在，reload 模块才能重新 hydrate
  const fresh = await import(pathToFileURL(path.join(outDir, 'gameDatabase.mjs')).href + '?legacy=1')
  ok('旧格式裸数组可读', fresh.loadSnapshots().length === 1)
  ok('旧格式首次认领不清空', fresh.adoptSnapshotScope('save_C') === false && fresh.loadSnapshots().length === 1)
}

console.log('\n[剧情数据库] 快照上限')
{
  clearSnapshots()
  for (let t = 1; t <= 20; t++) autoSnapshotIfNewTurn(makeState({ stone: 200 - t }), t)
  ok('最多保留 12 份', loadSnapshots().length === 12, `实际 ${loadSnapshots().length}`)
  saveSnapshot(toSnapshot(buildDatabase(makeState(), 99)))
  ok('超限后取最近 12 回合', loadSnapshots().at(-1).turn === 99)
}

console.log('\n[AI 补录] 校验与归一')
{
  clearBackfill()
  clearSnapshots()
  const added = recordBackfillEntities([
    { 类型: '人物', 名称: '《秦九》', 说明: '落霞谷遇见的散修' },
    { 类型: '法宝', 名称: '断水剑', 说明: '从血刀门弟子手中夺得' },
    { 类型: '宗门', 名称: '血刀门', 说明: '落霞谷的魔道势力' },
    { 类型: '丹药', 名称: '不该收', 说明: '类型不在白名单' },
    { 类型: '物品', 名称: '剑', 说明: '名字太短' },
    { 类型: '物品', 名称: '一柄长剑', 说明: '泛指，应被规则挡住' },
    { 类型: 'NPC', 名称: '秦九', 说明: '同一批次重复' }
  ])
  ok('类型别名归一（人物→NPC）', added.some((e) => e.kind === 'NPC' && e.name === '秦九'))
  ok('书名号被剥掉', added.some((e) => e.name === '秦九'))
  ok('法宝归到物品', added.some((e) => e.kind === '物品' && e.name === '断水剑'))
  ok('宗门归到势力', added.some((e) => e.kind === '势力' && e.name === '血刀门'))
  ok('白名单外的类型被丢弃', !added.some((e) => e.name === '不该收'))
  ok('过短名称被丢弃', !added.some((e) => e.name === '剑'))
  ok('同批次重复只收一条', added.filter((e) => e.name === '秦九').length === 1)
  ok('每回合上限 5 条', added.length <= MAX_BACKFILL_PER_TURN, `实际 ${added.length}`)

  const more = recordBackfillEntities([{ 类型: 'NPC', 名称: '秦九' }, { 类型: 'NPC', 名称: '陆昭' }])
  ok('跨回合去重（秦九不再进）', more.length === 1 && more[0].name === '陆昭')
}

console.log('\n[AI 补录] 与存档去重、并入表')
{
  clearBackfill()
  const state = makeState()
  // 存档里已有的「苏婉」不该被补录，也不该被标成补录行
  const known = knownEntityNames(state)
  ok('knownEntityNames 读到 NPC', known.NPC.has('苏婉'), [...known.NPC].join(','))
  const added = recordBackfillEntities(
    [
      { 类型: 'NPC', 名称: '苏婉', 说明: '存档已有' },
      { 类型: 'NPC', 名称: '秦九', 说明: '新出现的散修' }
    ],
    known
  )
  ok('存档已有的实体被挡在补录之外', added.length === 1 && added[0].name === '秦九')

  const database = buildDatabase(state, 1)
  const npc = database.tables.find((t) => t.name === 'NPC')
  const qin = npc.rows.find((r) => r.ID === '秦九')
  ok('补录行已并入 NPC 表', !!qin, JSON.stringify(npc.rows.map((r) => r.ID)))
  ok('补录行带「AI补录」标记', qin?.来源 === 'AI补录', JSON.stringify(qin))
  ok('补录说明进表', qin?.补录说明 === '新出现的散修')
  const su = npc.rows.find((r) => r.ID === '苏婉')
  ok('存档原有实体不被标成补录', su && su.来源 === undefined, JSON.stringify(su))
  ok('补录不覆盖原有行（苏婉仍只有一行）', npc.rows.filter((r) => r.ID === '苏婉').length === 1)
}

console.log('\n[AI 补录] 现建缺失的表、删除与墓碑')
{
  clearBackfill()
  // 这份存档没有势力表，补录要能把表建出来
  const bare = { character: { 名字: '沈砚' }, relationships: {} }
  recordBackfillEntities([{ 类型: '势力', 名称: '青云宗', 说明: '正道大宗' }])
  const database = buildDatabase(bare, 1)
  const faction = database.tables.find((t) => t.name === '势力')
  ok('没有势力表时按需新建', !!faction && faction.rows.length === 1, JSON.stringify(database.tables.map((t) => t.name)))

  const id = loadBackfill()[0].id
  removeBackfillEntity(id)
  ok('删除后补录表为空', loadBackfill().length === 0)
  const again = recordBackfillEntities([{ 类型: '势力', 名称: '青云宗', 说明: '又被模型报了一次' }])
  ok('删过的名字不再复活（墓碑生效）', again.length === 0)
  const database2 = buildDatabase(bare, 2)
  ok('删除后表里也不再出现', !database2.tables.some((t) => t.name === '势力'))
  clearBackfill()
  ok('清空补录不清墓碑（仍不复活）', recordBackfillEntities([{ 类型: '势力', 名称: '青云宗' }]).length === 0)
}

console.log('\n[AI 补录] 变动会进变化集')
{
  clearBackfill()
  clearSnapshots()
  autoSnapshotIfNewTurn(makeState(), 1)
  recordBackfillEntities([{ 类型: 'NPC', 名称: '秦九', 说明: '补录进来的' }])
  autoSnapshotIfNewTurn(makeState(), 2)
  const summary = lastChangeSummary(8)
  ok('补录实体在下一回合的变化集里出现', summary.includes('秦九'), summary)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`)
process.exit(fail ? 1 : 0)