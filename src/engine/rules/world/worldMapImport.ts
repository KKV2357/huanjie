/**
 * 世界地图导入：解析 + 写入存档
 *
 * 原先这段逻辑写在 WorldMapPage.vue 里，现在抽出来，
 * 让首页的「预设导入」面板和游戏内的世界地图页共用同一套解析规则。
 *
 * 势力口径（2026-11 修订）：
 *   坐标画布格式的 `sub_regions` 是**地理分区**（国/省/州/地方），不是势力。
 *   旧实现把它们逐条写成 `类型:'国家'` 的势力，导致势力页里塞进 100 多条
 *   「海南省」「加利福利亚州」。现在 `sub_regions` 一律进 `区域信息`，
 *   只有名字本身带势力特征（宗/门/派/阁/殿/世家…）的才升格成势力。
 *
 * 城市地图格式扩展（jianghai_city_map_v1 等）：
 *   在坐标画布格式基础上增加了 `terrains`（地形底图：城市轮廓、河流）和
 *   `roads`（道路网）。这两个字段被保留到 WorldInfo 里，供地图管理器单独渲染。
 *   POI 和子区域的 `type` 值可能是现代城市类型（campus/hospital/police…），
 *   需要映射到修仙世界类型才能正确显示图标和颜色。
 */

import { useGameStateStore } from '@/app/stores/gameStateStore'
import { isRealFaction, looksLikeFactionName } from '@/engine/rules/sect/factionIdentity'

/**
 * 现代城市地图的 POI / 子区域 type → 修仙世界类型映射。
 * 让校园、医院、警察局等现代设施在地图上也有合理的图标和颜色。
 */
const CITY_TYPE_MAP: Record<string, string> = {
  // 教育
  campus: 'special_other', school: 'special_other', university: 'special_other',
  teaching: 'special_other', lab: 'special_other', gym: 'special_other',
  // 医疗
  hospital: 'blessed_land', pharmacy: 'blessed_land', clinic: 'blessed_land',
  medical: 'blessed_land', surgery: 'blessed_land',
  // 商业
  market: 'city_town', mall: 'city_town', store: 'city_town', shop: 'city_town',
  convenience: 'city_town', supermarket: 'city_town', restaurant: 'city_town',
  canteen: 'city_town', fruit: 'city_town', 'milkTea': 'city_town', photo: 'city_town',
  // 仓储/工业
  warehouse: 'special_other', factory: 'special_other', industrial: 'special_other',
  ammo: 'special_other', hardware: 'city_town', gas: 'special_other',
  // 交通
  station: 'city_town', port: 'city_town', airport: 'city_town', parking: 'special_other',
  bus: 'city_town', border: 'sect_power', expo: 'city_town',
  // 公共设施
  park: 'natural_landmark', plaza: 'city_town', stadium: 'special_other',
  library: 'blessed_land', museum: 'blessed_land', broadcast: 'special_other', shelter: 'special_other',
  // 政府/安全
  police: 'sect_power', government: 'sect_power', gov: 'sect_power', office: 'special_other',
  // 居住
  residential: 'city_town', community: 'city_town', apartment: 'city_town', dormitory: 'city_town',
  // 宗教
  temple: 'blessed_land', church: 'blessed_land', mosque: 'blessed_land',
  // 自然
  farm: 'natural_landmark', forest: 'natural_landmark', garden: 'natural_landmark',
  water: 'natural_landmark', river: 'natural_landmark', lake: 'natural_landmark',
  fish: 'natural_landmark', grain: 'natural_landmark',
  // 危险
  ruin: 'dangerous_area', abandoned: 'dangerous_area',
}

/** 把现代城市 type 映射到修仙世界 type；已经是修仙 type 的原样返回 */
const mapCityType = (rawType: string): string => {
  const t = String(rawType || '').trim()
  if (!t) return 'special_other'
  return CITY_TYPE_MAP[t] || t
}

/** 坐标画布格式 → WorldInfo */
export function convertCanvasMap(raw: any): any | null {
  const mainRegions = Array.isArray(raw?.main_regions) ? raw.main_regions : []
  const subRegions = Array.isArray(raw?.sub_regions) ? raw.sub_regions : []
  const pois = Array.isArray(raw?.points_of_interest) ? raw.points_of_interest : []
  const terrains = Array.isArray(raw?.terrains) ? raw.terrains : []
  const roads = Array.isArray(raw?.roads) ? raw.roads : []
  if (!mainRegions.length && !pois.length && !terrains.length) return null

  const toPoints = (pts: any): { x: number; y: number }[] =>
    Array.isArray(pts)
      ? pts
          .map((p: any) =>
            Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p?.x), y: Number(p?.y) }
          )
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      : []

  /** 把道路的点序列（可能是 [x,y] 数组或 {x,y} 对象）统一转为 {x,y}[] */
  const toRoadPoints = (pts: any): { x: number; y: number }[] => toPoints(pts)

  const guessType = (name: string, desc: string, rawType?: string): string => {
    // 如果原始 type 能映射到修仙类型，优先用映射结果
    if (rawType) {
      const mapped = mapCityType(rawType)
      if (mapped !== rawType) return mapped
    }
    const t = `${name} ${desc}`
    if (/秘境|遗迹|洞天|禁地/.test(t)) return '秘境'
    if (/(宗|门|派|阁|殿|寺|观)$/.test(name) || /宗门|仙门|道统/.test(t)) return '宗门'
    if (/坊市|集市|交易市场/.test(t)) return '坊市'
    if (/商会|商社|财团|集团/.test(t)) return '商会'
    if (/洞府|道场|居所|山门/.test(t)) return '洞府'
    if (/险地|绝地|凶地|荒漠|冰原|深海|禁区/.test(t)) return '险地'
    return '城池'
  }

  const continents = mainRegions.map((r: any, i: number) => ({
    名称: r.name || `大陆${i + 1}`,
    描述: r.description || '',
    大洲边界: toPoints(r.points),
    // 世界生成器给每块大陆都配了底色，丢掉的话地图上所有大陆一个颜色，
    // 大陆与区域分不出层次
    颜色: typeof r.color === 'string' ? r.color : undefined,
    修真环境: r.qiBase != null ? `灵气基数 ${r.qiBase}` : undefined,
    // 只把真正像势力的子区域写进「主要势力」，行政区/地名不算
    主要势力: subRegions
      .filter((s: any) => s.main_region === r.name && looksLikeFactionName(String(s?.name || '').trim()))
      .map((s: any) => s.name)
  }))

  /** 地理分区（国/省/州/地方）：不是势力，单独存放，供地图绘制区域边界 */
  const regions = subRegions.map((r: any, i: number) => ({
    名称: r.name || `区域${i + 1}`,
    类型: '地区',
    所在大陆: r.main_region || '',
    描述: r.description || '',
    // 区域自己也有配色，保留下来，地图上的每个国家/州才有区分度
    颜色: typeof r.color === 'string' ? r.color : undefined,
    区域边界: toPoints(r.points),
    // 保留原始 type 供地图渲染时区分（如 water/hospital/school 等）
    原始类型: r.type || '',
  }))

  /**
   * 真势力：只认名字本身带势力特征的子区域。
   * 常见的世界生成器不会在 sub_regions 里放宗门，所以这里通常为空数组 ——
   * 势力应当由世界书 / 主角所属 / 正文提及提供，而不是地图。
   */
  const factions = subRegions
    .filter((r: any) => looksLikeFactionName(String(r?.name || '').trim()))
    .map((r: any) => ({
      名称: String(r.name).trim(),
      类型: '势力',
      等级: '',
      所在大洲: r.main_region || '',
      描述: r.description || '',
      特色: '',
      与玩家关系: '中立'
    }))

  const locations = pois.map((p: any, i: number) => ({
    名称: p.name || `地点${i + 1}`,
    类型: guessType(p.name || '', p.description || '', p.type),
    位置: p.sub_region || p.main_region || '',
    描述: p.description || '',
    coordinates: { x: Number(p.x) || 0, y: Number(p.y) || 0 },
    特色: '',
    安全等级: '较安全',
    开放状态: '开放',
    // 保留原始 type 和 color，供地图渲染时使用
    原始类型: p.type || '',
    color: typeof p.color === 'string' ? p.color : undefined,
  }))

  /** 地形底图（城市轮廓、河流等）：画在大陆层之下、背景层之上 */
  const terrainFeatures = terrains.map((t: any, i: number) => ({
    名称: t.name || `地形${i + 1}`,
    类型: t.type || 'land',
    颜色: typeof t.color === 'string' ? t.color : undefined,
    边界: toPoints(t.points),
  }))

  /** 道路网：画在地形层之上、大陆层之下 */
  const roadNetwork = roads.map((r: any, i: number) => ({
    名称: r.name || `道路${i + 1}`,
    等级: r.class || r['class'] || 'road',
    宽度: Number(r.width) || 4,
    所在大洲: r.main_region || '',
    路径: toRoadPoints(r.points),
  }))

  return {
    世界名称: raw.name || raw.世界名称 || '玄洲世界',
    大陆信息: continents,
    势力信息: factions,
    区域信息: regions,
    地点信息: locations,
    世界背景: raw.description || '',
    世界纪元: raw.era || '',
    特殊设定: [],
    生成时间: new Date().toISOString(),
    版本: '1.0',
    地图配置: {
      width: Number(raw.width) || 10000,
      height: Number(raw.height) || 10000
    },
    // 城市地图扩展数据：供 GameMapManager 单独渲染
    地形信息: terrainFeatures.length ? terrainFeatures : undefined,
    道路信息: roadNetwork.length ? roadNetwork : undefined,
  }
}

/** 归一化任意地图 JSON → WorldInfo */
export function normalizeWorldInfo(raw: any): any | null {
  if (!raw || typeof raw !== 'object') return null

  const canvas = convertCanvasMap(raw)
  if (canvas) return canvas

  const candidates = [raw.worldInfo, raw.world_info, raw.世界信息, raw.世界地图, raw.地图, raw]
  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue
    const continents = c.大陆信息 || c.continents || []
    const rawFactions: any[] = c.势力信息 || c.factions || []
    const locations = c.地点信息 || c.locations || []
    const rawRegions: any[] = c.区域信息 || c.regions || []
    if (!continents.length && !rawFactions.length && !locations.length) continue

    // 势力信息里混进的国家/行政区/地名一律降级为「区域信息」，不再冒充当势力。
    // 这样既修掉了势力页里的「某某省」「某某州」，也不丢地图上的区域边界。
    const factions = rawFactions.filter((f) => isRealFaction(f))
    const demoted = rawFactions.filter((f) => !isRealFaction(f))
    const regions = [...rawRegions, ...demoted]

    return {
      ...c,
      世界名称: c.世界名称 || c.name || c.worldName || '导入世界',
      大陆信息: continents,
      势力信息: factions,
      区域信息: regions,
      地点信息: locations,
      世界背景: c.世界背景 || c.background || c.description || '',
      世界纪元: c.世界纪元 || c.era || '',
      特殊设定: c.特殊设定 || c.special_settings || [],
      生成时间: c.生成时间 || new Date().toISOString(),
      版本: c.版本 || '1.0',
      // 保留城市地图扩展数据（如果有）
      地形信息: c.地形信息,
      道路信息: c.道路信息,
    }
  }
  return null
}

export interface MapImportResult {
  ok: boolean
  message: string
  worldName?: string
  continents?: number
  factions?: number
  locations?: number
  terrains?: number
  roads?: number
}

/**
 * 解析文件并写入当前存档。
 * 分层地图开启时写当前境界，否则写全局 worldInfo。
 */
export async function importWorldMapFromFile(file: File): Promise<MapImportResult> {
  let parsed: any
  try {
    const text = await file.text()
    parsed = JSON.parse(text)
  } catch (err) {
    return { ok: false, message: 'JSON 解析失败：' + (err instanceof Error ? err.message : '格式不合法') }
  }

  const info = normalizeWorldInfo(parsed)
  if (!info) {
    return { ok: false, message: '没识别到世界地图数据：至少需要 大陆信息 / 势力信息 / 地点信息 其中一项' }
  }

  const gs = useGameStateStore()
  const realmEnabled = !!(gs.userSettings as any)?.境界分层地图

  if (realmEnabled) {
    const collection = (gs.realmMapCollection as any) || {}
    const realm =
      (gs.attributes as any)?.境界?.名称 ||
      (gs.attributes as any)?.境界 ||
      Object.keys(collection)[0] ||
      '练气期'
    const key = typeof realm === 'string' && realm ? realm : '练气期'
    gs.realmMapCollection = { ...collection, [key]: info }
  }
  // 无论哪种模式都同步一份到全局 worldInfo，保证剧情与判定能读到
  gs.updateState('worldInfo', info)

  // 存档失败不再静默：写入提示语，让调用方把"内存已生效但未落盘"传达给用户
  let saveNote = ''
  try {
    await gs.saveGame()
  } catch (err) {
    saveNote = '（注意：地图已写入内存，但存档失败：' + (err instanceof Error ? err.message : '未知错误') + '，请在游戏内手动保存）'
    console.warn('[世界地图导入]', saveNote)
  }

  return {
    ok: true,
    message: `已导入《${info.世界名称}》${saveNote}`,
    worldName: info.世界名称,
    continents: info.大陆信息.length,
    factions: info.势力信息.length,
    locations: info.地点信息.length,
    terrains: info.地形信息?.length || 0,
    roads: info.道路信息?.length || 0,
  }
}
