/**
 * 默认初始世界回归（不依赖浏览器，只读源码里的数据）
 * 用法：npm run test:defaultworlds
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

const creation = read('src/shared/data/creationData.ts')
const genres = read('src/shared/data/worldGenres.ts')
const store = read('src/app/stores/characterCreationStore.ts')
const step1 = read('src/ui/components/character-creation/Step1_WorldSelection.vue')

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`) }
}
const eq = (name, actual, expected) => ok(name, actual === expected, `实际 ${JSON.stringify(actual)}`)

console.log('\n[默认初始世界] 名单与数量')

// 从源码里抽出内置世界行：id / name / era / description
const rowRe = /\{\s*id:\s*(\d+),\s*name:\s*'([^']+)',\s*era:\s*'([^']+)',\s*description:\s*'((?:[^'\\]|\\.)*)',\s*\}/g
const rows = [...creation.matchAll(rowRe)].map((m) => ({
  id: Number(m[1]),
  name: m[2],
  era: m[3],
  description: m[4],
}))

eq('内置世界共 9 个', rows.length, 9)

const names = rows.map((r) => r.name)
const expected = ['乾元界', '乱神废墟', '御魂天海', '隐世都市', '灵能异界', '废土修仙', '幽冥塞外', '隐市暗流', '绝境剑域']
ok('九个世界名齐全', expected.every((n) => names.includes(n)), `实际 ${names.join('、')}`)
eq('名字不重复', new Set(names).size, names.length)
eq('id 不重复', new Set(rows.map((r) => r.id)).size, rows.length)

ok('每个世界都有纪元', rows.every((r) => r.era.trim().length > 0))
ok('每个世界都有简介', rows.every((r) => r.description.trim().length >= 60))
ok('简介不留换行（列表里一行读完）', rows.every((r) => !r.description.includes('\\n')))

console.log('\n[默认初始世界] 分类各三个')
const genreMap = new Map()
for (const m of creation.matchAll(/(\d+):\s*'(修仙|现代|古代)'/g)) genreMap.set(Number(m[1]), m[2])
eq('分类映射覆盖九个 id', genreMap.size, 9)
const byGenre = (g) => rows.filter((r) => genreMap.get(r.id) === g)
eq('修仙 3 个', byGenre('修仙').length, 3)
eq('现代 3 个', byGenre('现代').length, 3)
eq('古代 3 个', byGenre('古代').length, 3)
ok('修仙三个是乾元界/乱神废墟/御魂天海',
  ['乾元界', '乱神废墟', '御魂天海'].every((n) => byGenre('修仙').some((r) => r.name === n)))
ok('现代三个是隐世都市/灵能异界/废土修仙',
  ['隐世都市', '灵能异界', '废土修仙'].every((n) => byGenre('现代').some((r) => r.name === n)))
ok('古代三个是幽冥塞外/隐市暗流/绝境剑域',
  ['幽冥塞外', '隐市暗流', '绝境剑域'].every((n) => byGenre('古代').some((r) => r.name === n)))

console.log('\n[默认初始世界] 排序与保护')
ok('导出 DEFAULT_WORLDS（默认展示顺序）', /export const DEFAULT_WORLDS/.test(creation))
ok('导出 LOCAL_WORLD_IDS 固定名单', /export const LOCAL_WORLD_IDS[^=]*=\s*\[1,\s*5,\s*6,\s*2,\s*3,\s*4,\s*7,\s*9,\s*10\]/.test(creation))
ok('分类权重集中定义在 worldGenres', /export const WORLD_GENRE_RANK/.test(genres))
ok('store 用 DEFAULT_WORLDS 初始化（不再直接用 LOCAL_WORLDS）',
  /creationData\.value\.worlds = DEFAULT_WORLDS\.map/.test(store) && !/creationData\.value\.worlds = LOCAL_WORLDS\.map/.test(store))
ok('自建世界不能覆盖内置默认世界', /protectLocal/.test(store) && /merge\(localWorlds, savedCustomWorlds, true\)/.test(store))
ok('创角页先列默认世界、再按分类分组', /WORLD_GENRE_RANK\[resolveWorldGenre/.test(step1))

console.log('\n[默认初始世界] 旧世界已清理')
for (const old of ['朝天大陆', '洪荒末世', '星海修仙', '灵潮九州', '山海遗墟', '九渊浮生', '大靖江湖', '烟雨江南', '赛博修真', '凡人修仙传', '一念永恒', '百炼成仙']) {
  ok(`不再内置「${old}」`, !creation.includes(old))
}

console.log(`\n默认初始世界回归：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
