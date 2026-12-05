/**
 * 默认地图回归（不依赖浏览器）
 * 用法：npm run test:defaultmaps
 *
 * 校验三件事：
 *   1. 内置图清单本身（三张、id 前缀、名字、顺序、不重复）
 *   2. 三份 JSON 素材都在且是可转换的坐标画布结构（世界/城市两种都算）
 *   3. 地图库接线：读库时补内置图、内置图不可改名/不可删
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

const seedsSrc = read('src/shared/data/defaultWorldMaps.ts')
const libSrc = read('src/engine/rules/world/worldMapLibrary.ts')

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`) }
}
const eq = (name, actual, expected) => ok(name, actual === expected, `实际 ${JSON.stringify(actual)}`)

// 从源码抽条目：{ id: 'map_builtin_x', name: '...', raw: yyyRaw, order: N }
const seedRe = /\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)',\s*raw:\s*(\w+),\s*order:\s*(-?\d+),?\s*\}/g
const seeds = [...seedsSrc.matchAll(seedRe)].map((m) => ({
  id: m[1], name: m[2], rawVar: m[3], order: Number(m[4]),
}))

console.log('\n[默认地图] 清单')
eq('内置地图 4 张', seeds.length, 4)
ok('四张是 玄洲世界 / 现实世界 / 江城市 / 武侠世界',
  ['玄洲世界', '现实世界', '江城市', '武侠世界'].every((n) => seeds.some((s) => s.name === n)),
  `实际 ${seeds.map((s) => s.name).join('、')}`)
eq('id 不重复', new Set(seeds.map((s) => s.id)).size, seeds.length)
ok('id 全部带 map_builtin_ 前缀', seeds.every((s) => s.id.startsWith('map_builtin_')))
eq('order 唯一', new Set(seeds.map((s) => s.order)).size, seeds.length)
eq('按 order 升序排列', seeds.map((s) => s.order).join(','), [...seeds].sort((a, b) => a.order - b.order).map((s) => s.order).join(','))

// raw 变量 → 素材文件：从 import 语句里取映射
const importRe = /import\s+(\w+)\s+from\s+'@\/ui\/assets\/maps\/([\w.-]+)'/g
const rawFiles = new Map([...seedsSrc.matchAll(importRe)].map((m) => [m[1], m[2]]))

console.log('\n[默认地图] 素材与结构')
for (const seed of seeds) {
  const file = rawFiles.get(seed.rawVar)
  ok(`${seed.name} 素材已接上 import`, !!file, `raw 变量 ${seed.rawVar} 没有对应 import`)
  if (!file) continue
  const abs = path.join(root, 'src/ui/assets/maps', file)
  ok(`${seed.name} 素材文件存在（${file}）`, fs.existsSync(abs))
  if (!fs.existsSync(abs)) continue
  let raw = null
  try { raw = JSON.parse(fs.readFileSync(abs, 'utf8')) } catch (e) { ok(`${seed.name} JSON 可解析`, false, String(e)) }
  if (!raw) continue
  ok(`${seed.name} 有画布尺寸`, Number(raw.width) > 0 && Number(raw.height) > 0)
  ok(`${seed.name} 有大陆/区域/地点`,
    Array.isArray(raw.main_regions) && raw.main_regions.length > 0 &&
    Array.isArray(raw.sub_regions) && Array.isArray(raw.points_of_interest) && raw.points_of_interest.length > 0)
  ok(`${seed.name} 大陆都有名字与边界`,
    raw.main_regions.every((r) => String(r.name || '').trim() && Array.isArray(r.points) && r.points.length >= 3))
  ok(`${seed.name} 地点都有坐标`,
    raw.points_of_interest.every((p) => Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))))
}

console.log('\n[默认地图] 地图库接线')
ok('读库时会补内置图', /function loadLibrary[\s\S]*ensureDefaultMaps\(lib\)/.test(libSrc))
ok('解析失败不静默（console.warn）', /ensureDefaultMaps[\s\S]*console\.warn/.test(libSrc))
ok('灌库时把名字写成清单里的名字', /info\.世界名称\s*=\s*seed\.name/.test(libSrc))
ok('内置图来源标记为「内置」', /source:\s*'内置'/.test(libSrc))
ok('删除接口拒绝内置图', /export function deleteMap[\s\S]*isBuiltinMap\(id\)[\s\S]*return false/.test(libSrc))
ok('改名接口拒绝内置图', /export function renameMap[\s\S]*isBuiltinMap\(id\)[\s\S]*return false/.test(libSrc))

console.log(`\n通过 ${pass}，失败 ${fail}\n`)
process.exit(fail ? 1 : 0)
