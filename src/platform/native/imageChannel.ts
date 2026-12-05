/**
 * 生图渠道选择：从 API 管理里挑一条可用的 NAI / GPT 图片渠道。
 * 只有肖像生图会用到生图渠道，正文不再出图。
 */
import { useAPIManagementStore, type APIConfig } from '@/app/stores/apiManagementStore'
import { isImageProvider } from '@/shared/data/apiProviders'

/** 所有「已启用且是生图类型」的渠道 */
export function listEnabledImageApis(): APIConfig[] {
  const store = useAPIManagementStore()
  return store.apiConfigs.filter((item) => item.enabled && isImageProvider(item.provider))
}

/**
 * 按「API 管理 → 图片用途指派」解析出当前生图渠道。
 * 没指派时：只有一个渠道就直接用，多个渠道则返回 null（让调用方提示去选）。
 */
export function resolveImageApi(): APIConfig | null {
  const store = useAPIManagementStore()
  const imageApis = listEnabledImageApis()
  if (!imageApis.length) return null
  const assignment = store.apiAssignments.find((item) => item.type === 'image')
  if (assignment && assignment.apiId !== 'default') {
    const picked = imageApis.find((item) => item.id === assignment.apiId)
    if (picked) return picked
  }
  return imageApis.length === 1 ? imageApis[0] : null
}

/**
 * 肖像生图用的渠道：优先跟随指派，否则退回第一条已启用的生图渠道。
 * 肖像生成是用户主动点击的行为，不跟随「功能开关」，避免开关没开就点不动。
 */
export function pickImageApi(): APIConfig | null {
  return resolveImageApi() || listEnabledImageApis()[0] || null
}

/** 打开生图（沿用 API 管理里的功能开关），并尽量把渠道定下来 */
export function enableImageChannel(preferredApiId?: string): { ok: boolean; message: string; api: APIConfig | null } {
  const store = useAPIManagementStore()
  const imageApis = listEnabledImageApis()
  if (!imageApis.length) {
    store.setFunctionEnabled('image', false)
    return { ok: false, message: '请先新增并启用一个 NAI 或 GPT 生图渠道', api: null }
  }
  const preferred = preferredApiId ? imageApis.find((item) => item.id === preferredApiId) : undefined
  const assignedId = store.apiAssignments.find((item) => item.type === 'image')?.apiId
  const current = assignedId && assignedId !== 'default' ? imageApis.find((item) => item.id === assignedId) : undefined
  const api = preferred || current || (imageApis.length === 1 ? imageApis[0] : null)
  if (!api) {
    store.setFunctionEnabled('image', true)
    return { ok: false, message: '已打开开关，请再选择要用哪个生图渠道', api: null }
  }
  store.assignAPI('image', api.id)
  store.setFunctionEnabled('image', true)
  return { ok: true, message: `肖像生图已开启，使用 ${api.name}`, api }
}
