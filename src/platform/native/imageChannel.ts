/**
 * 生图渠道选择：从 API 管理里挑一条可用的 NAI / GPT 图片渠道。
 *
 * 三类生图（肖像 / 正文 / 隐私）各自有独立指派，但共用同一批生图渠道：
 *   - 肖像：玩家点按钮才出图，未指派时用第一条可用渠道；
 *   - 正文：每回合后台出图，必须走自己的指派，避免和肖像互相抢渠道；
 *   - 隐私：同样只在玩家点按钮时出图，但可单独指定渠道。
 */
import { useAPIManagementStore, type APIConfig, type APIUsageType } from '@/app/stores/apiManagementStore'
import { isImageProvider } from '@/shared/data/apiProviders'

export type ImageUsageType = Extract<APIUsageType, 'image_portrait' | 'image_scene' | 'image_private'>

/** 所有「已启用且是生图类型」的渠道 */
export function listEnabledImageApis(): APIConfig[] {
  const store = useAPIManagementStore()
  return store.apiConfigs.filter((item) => item.enabled && isImageProvider(item.provider))
}

/**
 * 按「API 管理 → 对应生图用途」解析出渠道。
 * 只认自己的指派；没有指派时交给调用方决定要不要退回肖像渠道。
 */
export function resolveImageApi(type: ImageUsageType = 'image_portrait'): APIConfig | null {
  const store = useAPIManagementStore()
  const imageApis = listEnabledImageApis()
  if (!imageApis.length) return null
  const assignment = store.apiAssignments.find((item) => item.type === type)
  if (assignment && assignment.apiId !== 'default') {
    const picked = imageApis.find((item) => item.id === assignment.apiId)
    if (picked) return picked
  }
  return null
}

/**
 * 实际出图用的渠道：先看自己的指派，再退回肖像渠道，最后取第一条可用渠道。
 * 肖像 / 隐私是用户主动点击的行为，不跟随「功能开关」，避免开关没开就点不动。
 */
export function pickImageApi(type: ImageUsageType = 'image_portrait'): APIConfig | null {
  return resolveImageApi(type)
    || (type !== 'image_portrait' ? resolveImageApi('image_portrait') : null)
    || listEnabledImageApis()[0]
    || null
}

/** 打开某一类生图（沿用 API 管理里的功能开关），并尽量把渠道定下来 */
export function enableImageChannel(type: ImageUsageType, preferredApiId?: string): { ok: boolean; message: string; api: APIConfig | null } {
  const store = useAPIManagementStore()
  const imageApis = listEnabledImageApis()
  const label = type === 'image_scene' ? '正文生图' : type === 'image_private' ? '隐私生图' : '肖像生图'
  if (!imageApis.length) {
    store.setFunctionEnabled(type, false)
    return { ok: false, message: '请先新增并启用一个生图渠道（NAI / GPT 生图 / ComfyUI）', api: null }
  }
  const preferred = preferredApiId ? imageApis.find((item) => item.id === preferredApiId) : undefined
  const assignedId = store.apiAssignments.find((item) => item.type === type)?.apiId
  const current = assignedId && assignedId !== 'default' ? imageApis.find((item) => item.id === assignedId) : undefined
  const api = preferred || current || (imageApis.length === 1 ? imageApis[0] : null)
  if (!api) {
    store.setFunctionEnabled(type, true)
    return { ok: false, message: '已打开开关，请再选择要用哪个生图渠道', api: null }
  }
  store.assignAPI(type, api.id)
  store.setFunctionEnabled(type, true)
  return { ok: true, message: `${label}已开启，使用 ${api.name}`, api }
}
