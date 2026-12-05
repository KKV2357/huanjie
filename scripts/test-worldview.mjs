/**
 * [世界地图省 token] 叙事视图回归
 *
 * 背景：世界分支里塞着整张地图的几何（大洲边界 / 区域边界 / 每个地点的 coordinates），
 * 当初实测单回合 84,126 字符、占系统提示词 72%。叙事视图把这些剥掉，只留名字与描述。
 *
 * 这里用一份**结构真实**的合成世界量一遍：
 *   · 20 个大洲 × 60 个边界点
 *   · 105 个区域 × 40 个边界点
 *   · 105 个地点（各带 coordinates）
 *   · 40 个势力
 *   · 外加 3 张「境界地图集」（每张都是完整世界）
 * 断言「该删的真删了、该留的没丢、图集只取当前那张」。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-worldview')
fs.rmSync(outDir, { recursive: true, force: true })

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(process.execPath, [tscBin, '-p', path.join(root, 'scripts/tsconfig.test-worldview.json')], {
  cwd: root,
  stdio: 'inherit'
})

const { buildNarrativeWorldView } = await import(
  pathToFileURL(resolveTmp(outDir, 'narrativeWorldView.js')).href
)

let pass = 0
let fail = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}\n       实际=${JSON.stringify(got)}\n       期望=${JSON.stringify(want)}`)
  }
}
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name} ${extra}`)
  }
}

/* ---------- 造一份结构真实的世界 ---------- */

const poly = (n, seed) => Array.from({ length: n }, (_, i) => ({ x: (seed * 13 + i * 7) % 10000, y: (seed * 29 + i * 11) % 10000 }))

const REGION_NAMES = Array.from({ length: 105 }, (_, i) => `落霞州${i + 1}`)

function makeMap(tag, regionCount = 105, locCount = 105) {
  const continents = Array.from({ length: 20 }, (_, i) => ({
    名称: `${tag}大洲${i + 1}`,
    描述: `${tag}的第 ${i + 1} 片大陆，地形以丘陵与河谷为主，灵气中等偏上，凡人聚落沿水系分布。`,
    颜色: '#88aacc',
    地理特征: ['丘陵', '河谷', '灵脉'],
    修真环境: '中上',
    气候: '温带',
    天然屏障: ['断魂山脉'],
    大洲边界: poly(60, i + 1)
  }))
  const regions = Array.from({ length: regionCount }, (_, i) => ({
    名称: REGION_NAMES[i % REGION_NAMES.length],
    类型: '州',
    所在大陆: `${tag}大洲${(i % 20) + 1}`,
    描述: `${REGION_NAMES[i % REGION_NAMES.length]}，境内多山，产灵草。`,
    颜色: '#aabbcc',
    区域边界: poly(40, i + 101)
  }))
  const locations = Array.from({ length: locCount }, (_, i) => ({
    名称: `${tag}地点${i + 1}`,
    类型: i % 5 === 0 ? '城池' : i % 5 === 1 ? '宗门' : i % 5 === 2 ? '秘境' : i % 5 === 3 ? '坊市' : '险地',
    // 每个区域摊到多个地点，才能验证「本区域地点最多 12 条」的截断
    位置: REGION_NAMES[i % 6],
    coordinates: { x: (i * 97) % 10000, y: (i * 53) % 10000 },
    描述: `这里是一处${i % 2 ? '热闹' : '偏僻'}的所在，来往修士络绎不绝，街上有卖灵符的摊子与几家客栈。`,
    特色: '灵草、法器',
    安全等级: i % 4 === 0 ? '安全' : i % 4 === 1 ? '较安全' : i % 4 === 2 ? '危险' : '极危险',
    开放状态: '开放'
  }))
  const factions = Array.from({ length: 40 }, (_, i) => ({
    名称: `${tag}宗门${i + 1}`,
    类型: i % 3 === 0 ? '修仙宗门' : i % 3 === 1 ? '修仙世家' : '商会组织',
    等级: '二流',
    所在大洲: `${tag}大洲${(i % 20) + 1}`,
    描述: `一个${i % 2 ? '低调' : '张扬'}的门派。`,
    特色: '剑法',
    势力范围: poly(20, i + 7),
    位置: { x: i * 100, y: i * 61 }
  }))
  return { 世界名称: `${tag}界`, 世界纪元: '天元', 世界背景: '长'.repeat(600), 大陆信息: continents, 区域信息: regions, 地点信息: locations, 势力信息: factions }
}

console.log('\n[世界叙事视图] 地图几何必须被剥掉')
{
  const info = makeMap('青云')
  const world = { 信息: info }
  const rawLen = JSON.stringify(world).length
  const view = buildNarrativeWorldView(world, { 描述: '青云大洲1·落霞州1·青云地点1', x: 100, y: 200 })
  const viewLen = JSON.stringify(view).length
  const infoLen = JSON.stringify(view.信息).length

  const ratio = infoLen / rawLen
  console.log(`       原始 ${rawLen} 字 → 投影 ${infoLen} 字（${(ratio * 100).toFixed(1)}%）`)
  ok('投影后不到原始体量的 5%', ratio < 0.05, `实际 ${(ratio * 100).toFixed(1)}%`)
  ok('整体 JSON 也压到 5% 以内', viewLen / rawLen < 0.05, `实际 ${(viewLen / rawLen * 100).toFixed(1)}%`)

  const text = JSON.stringify(view)
  ok('不含「大洲边界」', !text.includes('大洲边界'))
  ok('不含「区域边界」', !text.includes('区域边界'))
  ok('不含任何 coordinates', !text.includes('coordinates'))
  ok('不含势力范围坐标串', !text.includes('势力范围'))

  const slim = view.信息
  eq('当前所在解析正确', slim.当前所在, { 大陆: '青云大洲1', 区域: '落霞州1', 地点: '青云地点1' })
  ok('本区域地点最多 12 条', slim.本区域地点.length === 12, `实际 ${slim.本区域地点.length}`)
  ok('本区域地点带截断描述', typeof slim.本区域地点[0].描述 === 'string' && slim.本区域地点[0].描述.length <= 61)
  ok('附近地点最多 8 条且只有名字', slim.附近地点.length === 8 && typeof slim.附近地点[0] === 'string')
  ok('势力最多 40 条且只留名与类型', slim.势力.length === 40 && Object.keys(slim.势力[0]).every((k) => ['名称', '类型'].includes(k)))
  ok('大陆只留名与截断描述', slim.大陆.length === 20 && Object.keys(slim.大陆[0]).every((k) => ['名称', '描述'].includes(k)))
  ok('区域名录只留名字', slim.区域名录['青云大洲1'].length > 0 && typeof slim.区域名录['青云大洲1'][0] === 'string')
  ok('世界名 / 纪元保留', slim.世界名称 === '青云界' && slim.世界纪元 === '天元')
  ok('世界背景截到 400 字', slim.世界背景.length === 401, `实际 ${slim.世界背景.length}`)
  ok('世界.状态 等其它字段原样保留', (() => {
    const w2 = buildNarrativeWorldView({ 信息: info, 状态: { 灵气潮汐: '涨' } }, { 描述: '' })
    return w2.状态 && w2.状态.灵气潮汐 === '涨'
  })())
}

console.log('\n[世界叙事视图] 境界地图集只取当前那张')
{
  const empty = { 世界名称: '旧壳', 世界纪元: '旧元' }
  const atlas = {
    练气期: { 信息: makeMap('练气', 12, 12) },
    筑基期: { 信息: makeMap('筑基', 12, 12) },
    金丹期: { 信息: makeMap('金丹', 12, 12) }
  }
  const world = { 信息: empty, 地图集: atlas }
  const rawLen = JSON.stringify(world).length

  const view = buildNarrativeWorldView(world, { 描述: '练气大洲1·落霞州1·练气地点1' })
  const text = JSON.stringify(view)
  console.log(`       原始（3 张图）${rawLen} 字 → 投影 ${text.length} 字（${(text.length / rawLen * 100).toFixed(1)}%）`)

  ok('整本地图集已丢弃', !text.includes('地图集'))
  eq('按当前位置命中了练气期那张', view.信息.当前所在, { 大陆: '练气大洲1', 区域: '落霞州1', 地点: '练气地点1' })
  ok('拿到的是练气期的地点表', view.信息.本区域地点.some((l) => String(l.名称).startsWith('练气地点')))
  ok('其它境界的地名不会漏进来', !text.includes('筑基地点') && !text.includes('金丹地点'))
  ok('世界名取当前那张图而非旧壳', view.信息.世界名称 === '练气界', `实际 ${view.信息.世界名称}`)
  ok('图集模式下体积也压到 5% 以内', text.length / rawLen < 0.05, `实际 ${(text.length / rawLen * 100).toFixed(1)}%`)
}

console.log('\n[世界叙事视图] 边界情况')
{
  eq('空世界原样返回', buildNarrativeWorldView(null, null), null)
  const bare = buildNarrativeWorldView({ 信息: {} }, { 描述: '' })
  ok('没有地点时不塞空数组', !('本区域地点' in bare.信息) && !('附近地点' in bare.信息))
  const noCoord = buildNarrativeWorldView(makeMap('无边'), { 描述: '无边大洲1·落霞州1·无边地点1' })
  ok('玩家没有坐标时不算附近地点', noCoord.信息.附近地点 === undefined)
}

console.log(`\n世界叙事视图回归：${pass} 通过 / ${fail} 失败`)
fs.rmSync(outDir, { recursive: true, force: true })
process.exit(fail ? 1 : 0)
