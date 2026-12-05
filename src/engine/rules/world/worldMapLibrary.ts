/**
 * 世界地图库 —— 多份地图的持久化管理
 *
 * [本地增强] 参照独立前端的地图工坊形态：
 *   - 导入的世界地图保存到库里（不再直接覆盖存档），下拉选择查看
 *   - 选中地图可预览（SVG 渲染大陆边界 + 地点）、点击地点看详情
 *   - 「应用到存档」把选中地图写入当前存档（沿用原有 worldInfo 管线）
 *
 * [默认地图] 2026-12-03：内置地图（src/data/defaultWorldMaps.ts）在首次读库时
 * 自动灌进来，id 以 `map_builtin_` 开头，不可改名、不可删除；
 * 用户自己导入的图照旧可增删改，排序上内置图始终排在前面。
 */

import { DEFAULT_WORLD_MAPS, BUILTIN_MAP_ID_PREFIX } from '@/shared/data/defaultWorldMaps'
import { normalizeWorldInfo } from '@/engine/rules/world/worldMapImport'

const STORAGE_KEY = 'huanjie_worldmaps_v1'

export interface StoredWorldMap {
  id: string
  name: string
  /** 归一化后的 WorldInfo（含 大陆信息/势力信息/地点信息/地图配置） */
  info: any
  source: string
  addedAt: string
}

interface MapLibrary {
  maps: StoredWorldMap[]
}

const genId = (): string => `map_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

/** 内置图的「入库时间」固定，避免同一张图每次启动日期都不一样 */
const BUILTIN_ADDED_AT = '2026-12-03T00:00:00.000Z'

export const isBuiltinMap = (id: string): boolean => String(id || '').startsWith(BUILTIN_MAP_ID_PREFIX)

/**
 * 把缺失的内置图补进库；返回是否有改动。
 * 已存在同 id 的一律跳过 —— 用户在库里对它的历史选择/预览状态不受影响。
 */
function ensureDefaultMaps(lib: MapLibrary): boolean {
  let changed = false
  const seeds = [...DEFAULT_WORLD_MAPS].sort((a, b) => a.order - b.order)
  for (const seed of seeds) {
    if (lib.maps.some((m) => m.id === seed.id)) continue
    let info: any = null
    try {
      info = normalizeWorldInfo(seed.raw)
    } catch (err) {
      console.warn('[地图库] 内置地图解析失败：', seed.name, err)
    }
    if (!info) continue
    // 文件名/条目名就是这张图在库里的名字，转换器里的兜底名不可信
    info.世界名称 = seed.name
    lib.maps.push({
      id: seed.id,
      name: seed.name,
      info,
      source: '内置',
      addedAt: BUILTIN_ADDED_AT,
    })
    changed = true
  }
  // 排序每次都做（内存里生效即可）：即便这次没有新增内置图，
  // 老库里内置图排在自建图后面的历史顺序也会被纠正过来。由调用方负责落盘。
  const rank = new Map(DEFAULT_WORLD_MAPS.map((s) => [s.id, s.order]))
  lib.maps.sort((a, b) => {
    const ra = rank.get(a.id)
    const rb = rank.get(b.id)
    if (ra != null && rb != null) return ra - rb
    if (ra != null) return -1
    if (rb != null) return 1
    return 0
  })
  return changed
}

function loadLibrary(): MapLibrary {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    const lib: MapLibrary =
      parsed && Array.isArray(parsed.maps)
        ? { maps: parsed.maps.filter((m: any) => m && m.info) }
        : { maps: [] }
    if (ensureDefaultMaps(lib)) saveLibrary(lib)
    return lib
  } catch (err) {
    console.warn('[地图库] 读取失败：', err)
    // 读库炸了也别让内置图消失：内存里兜一份，至少本次会话能选
    const fallback: MapLibrary = { maps: [] }
    ensureDefaultMaps(fallback)
    return fallback
  }
}

function saveLibrary(lib: MapLibrary): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(lib))
}

export function listMaps(): StoredWorldMap[] {
  return loadLibrary().maps
}

export function getMap(id: string): StoredWorldMap | null {
  return loadLibrary().maps.find((m) => m.id === id) || null
}

/** 新增地图（重名自动加后缀），返回实际保存的名字 */
export function addMap(name: string, info: any, source = '导入'): StoredWorldMap {
  const lib = loadLibrary()
  let finalName = (name || info?.世界名称 || '未命名地图').trim()
  let n = 2
  while (lib.maps.some((m) => m.name === finalName)) {
    finalName = `${(name || info?.世界名称 || '未命名地图').trim()}（${n++}）`
  }
  const map: StoredWorldMap = {
    id: genId(),
    name: finalName,
    info,
    source,
    addedAt: new Date().toISOString()
  }
  lib.maps.push(map)
  saveLibrary(lib)
  return map
}

/** 删除地图；内置图不动，返回 false 让调用方给提示 */
export function deleteMap(id: string): boolean {
  if (isBuiltinMap(id)) return false
  const lib = loadLibrary()
  const before = lib.maps.length
  lib.maps = lib.maps.filter((m) => m.id !== id)
  if (lib.maps.length === before) return false
  saveLibrary(lib)
  return true
}

/** 改名；内置图名字是设定的一部分，不允许改 */
export function renameMap(id: string, name: string): boolean {
  if (isBuiltinMap(id)) return false
  const lib = loadLibrary()
  const m = lib.maps.find((x) => x.id === id)
  if (!m || !name.trim()) return false
  m.name = name.trim()
  saveLibrary(lib)
  return true
}

/** 导出地图为 JSON（归一化 WorldInfo 结构） */
export function exportMapJson(map: StoredWorldMap): string {
  return JSON.stringify({ name: map.name, ...map.info }, null, 2)
}

/**
 * 版本名：「XX世界」→「XX世界V1」，「XX世界V1」→「XX世界V2」。
 * 库里已占用的号直接跳过，避免同一版号出现两条（例如存档一直没改名的情况）。
 */
const VERSION_RE = /^(.*?)\s*[Vv](\d+)$/

export function versionedName(base: string, taken: string[] = listMaps().map((m) => m.name)): string {
  const raw = String(base || '').trim() || '未命名地图'
  const hit = raw.match(VERSION_RE)
  const root = (hit ? hit[1] : raw).trim() || '未命名地图'
  let n = hit ? Number(hit[2]) + 1 : 1
  const used = new Set(taken.map((x) => String(x || '').trim()))
  while (used.has(`${root}V${n}`)) n += 1
  return `${root}V${n}`
}

/**
 * 把改动过的地图另存为库里的一张新图（原始条目不动）。
 * 返回新条目，名字已按版本规则定好，且副本的 世界名称 与条目名一致。
 */
export function saveMapVersion(info: any, source = '改动另存'): StoredWorldMap {
  const base = info || {}
  const newName = versionedName(String(base.世界名称 || base.name || '未命名地图'))
  const copy = JSON.parse(JSON.stringify(base))
  copy.世界名称 = newName
  return addMap(newName, copy, source)
}
