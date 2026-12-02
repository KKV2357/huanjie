/**
 * 世界地图库 —— 多份地图的持久化管理
 *
 * [本地增强] 参照独立前端的地图工坊形态：
 *   - 导入的世界地图保存到库里（不再直接覆盖存档），下拉选择查看
 *   - 选中地图可预览（SVG 渲染大陆边界 + 地点）、点击地点看详情
 *   - 「应用到存档」把选中地图写入当前存档（沿用原有 worldInfo 管线）
 */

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

function loadLibrary(): MapLibrary {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { maps: [] }
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.maps)) return { maps: [] }
    return { maps: parsed.maps.filter((m: any) => m && m.info) }
  } catch (err) {
    console.warn('[地图库] 读取失败：', err)
    return { maps: [] }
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

export function deleteMap(id: string): void {
  const lib = loadLibrary()
  lib.maps = lib.maps.filter((m) => m.id !== id)
  saveLibrary(lib)
}

export function renameMap(id: string, name: string): void {
  const lib = loadLibrary()
  const m = lib.maps.find((x) => x.id === id)
  if (m && name.trim()) {
    m.name = name.trim()
    saveLibrary(lib)
  }
}

/** 导出地图为 JSON（归一化 WorldInfo 结构） */
export function exportMapJson(map: StoredWorldMap): string {
  return JSON.stringify({ name: map.name, ...map.info }, null, 2)
}
