/**
 * 区域边界补齐
 *
 * 旧版地图导入只留下区域名，把 `sub_regions` 的多边形顶点丢在了导入那一步，
 * 于是存档的 `区域信息` 里全是没有边界的条目 —— 地图上只剩几块大陆底色，
 * 玩家看到的就是「只有大陆和地点，中间那层区域没了」。
 *
 * 顶点本身补不出来，但地图库里同一张图的导入结果还带着完整边界。
 * 这里按区域名把它们对回去，只补缺的字段，不动任何已有数据。
 */

import { listMaps } from '@/engine/rules/world/worldMapLibrary'

/** 区域多边形顶点：兼容 区域边界 / region_bounds 两种写法 */
const boundsOf = (region: any): any[] => {
  const raw = region?.区域边界 ?? region?.region_bounds ?? region?.boundary
  return Array.isArray(raw) ? raw : []
}

const toPoints = (raw: any[]) =>
  raw
    .map((p: any) => (Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p?.x), y: Number(p?.y) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))

/**
 * 按区域名从地图库找回边界顶点。
 * @returns 补上了多少条区域（0 表示没有可补的）
 */
export function hydrateRegionBounds(worldInfo: any): number {
  const regions: any[] = Array.isArray(worldInfo?.区域信息) ? worldInfo.区域信息 : []
  if (!regions.length) return 0

  const missing = regions.filter((r) => boundsOf(r).length < 3)
  if (!missing.length) return 0

  const maps = listMaps()
  if (!maps.length) return 0

  // 挑一张对得上的图：同名世界优先，其次看能命中多少条区域名
  let best: any = null
  let bestScore = 0
  const wanted = missing.map((r) => String(r?.名称 ?? '').trim())
  for (const m of maps) {
    const pool: any[] = Array.isArray(m?.info?.区域信息) ? m.info.区域信息 : []
    if (!pool.length) continue
    const drawable = new Set(
      pool.filter((r) => boundsOf(r).length >= 3).map((r) => String(r?.名称 ?? '').trim())
    )
    if (!drawable.size) continue
    const hit = wanted.filter((n) => n && drawable.has(n)).length
    const sameName = String(m?.info?.世界名称 ?? '') === String(worldInfo?.世界名称 ?? '')
    const score = hit + (sameName ? 1000 : 0)
    if (score > bestScore) {
      bestScore = score
      best = m
    }
  }
  // 至少要对上三条才敢动手，避免把另一张图的边界套过来
  if (!best || bestScore < 3) return 0

  const pool = new Map<string, any>()
  for (const r of best.info.区域信息) {
    const name = String(r?.名称 ?? '').trim()
    if (name && boundsOf(r).length >= 3 && !pool.has(name)) pool.set(name, r)
  }

  let adopted = 0
  for (const r of missing) {
    const hit = pool.get(String(r?.名称 ?? '').trim())
    if (!hit) continue
    const points = toPoints(boundsOf(hit))
    if (points.length < 3) continue
    r.区域边界 = points
    if (!r.类型) r.类型 = '地区'
    if (!r.颜色 && typeof hit.颜色 === 'string' && hit.颜色) r.颜色 = hit.颜色
    adopted++
  }
  return adopted
}
