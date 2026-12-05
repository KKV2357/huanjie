/**
 * 内置世界地图（默认地图库）
 *
 * 与「默认初始世界」同一套思路：写进项目、开箱即在，
 * 不依赖用户事先导入。`raw` 保持世界生成器的坐标画布原格式
 * （width/height/main_regions/sub_regions/points_of_interest，城市图另带 roads/terrains），
 * 由 `services/worldMapLibrary` 在灌库时统一走 normalizeWorldInfo 转换，
 * 这里只负责「有哪些内置图、叫什么、id 是什么、排序」。
 *
 * 加新图：把 json 放进 `src/assets/maps/`，在下面追加一条即可；
 * id 必须以 `map_builtin_` 开头，才吃「内置不可改名/不可删」的保护。
 */
import xuanzhouRaw from '@/ui/assets/maps/xuanzhou.json'
import realityRaw from '@/ui/assets/maps/reality.json'
import jiangchengRaw from '@/ui/assets/maps/jiangcheng.json'
import wuxiaRaw from '@/ui/assets/maps/wuxia.json'

export interface DefaultWorldMapSeed {
  id: string
  name: string
  /** 坐标画布原格式的原始地图 JSON */
  raw: any
  /** 库里（以及创角第 2 步）的排序权重，小的在前 */
  order: number
}

export const DEFAULT_WORLD_MAPS: DefaultWorldMapSeed[] = [
  {
    id: 'map_builtin_xuanzhou',
    name: '玄洲世界',
    raw: xuanzhouRaw,
    order: 0,
  },
  {
    id: 'map_builtin_reality',
    name: '现实世界',
    raw: realityRaw,
    order: 1,
  },
  {
    id: 'map_builtin_jiangcheng',
    name: '江城市',
    raw: jiangchengRaw,
    order: 2,
  },
  {
    id: 'map_builtin_wuxia',
    name: '武侠世界',
    raw: wuxiaRaw,
    order: 3,
  },
]

export const BUILTIN_MAP_ID_PREFIX = 'map_builtin_'

export function isBuiltinMapId(id: string): boolean {
  return String(id || '').startsWith(BUILTIN_MAP_ID_PREFIX)
}
