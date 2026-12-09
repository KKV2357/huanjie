/**
 * 正文插图服务：每回合正文落库后，在后台生成一张场景插画并挂回那一条正文。
 *
 * 与肖像生图的关系：
 *   - 渠道独立（image_scene），可以指派到和肖像不同的 NAI / GPT 渠道；
 *   - 画风共用 imageTemplates 里的子画风文字，人物一致性共用图像锚点；
 *   - 结果同样进全局图像库，存档的叙事消息里只存图片 id。
 */
import type { APIConfig } from '@/app/stores/apiManagementStore'
import { useGameStateStore } from '@/app/stores/gameStateStore'
import { useCharacterStore } from '@/app/stores/characterStore'
import type { GameMessage } from '@/schema/game'
import { generateImage } from '@/engine/rules/image/imageGenerationService'
import { addLibraryImage, newImageId, type LibraryImage } from '@/engine/rules/image/imageLibrary'
import { imageStylePrompt, loadPortraitTemplates, type PortraitStyleKey } from '@/engine/rules/image/imageTemplates'
import { PLAYER_TARGET, resolveHolder } from '@/engine/rules/image/portraitService'
import { resolveAnchorForPrompt } from '@/engine/rules/npc/imageAnchorRecord'
import { pickImageApi } from '@/platform/native/imageChannel'
import { buildScenePrompt, sceneSize } from '@/engine/rules/image/sceneImagePrompt'
import { buildNaiScenePrompt, naiNegativePrompt } from '@/engine/rules/image/naiPrompt'

export interface ScenePreparedRequest {
  api: APIConfig
  prompt: string
  size: string
  styleKey: PortraitStyleKey
  characterName: string
  narrativeIndex: number
  /** NAI 渠道补的英文负面词；其它渠道为 undefined，沿用渠道配置 */
  negative?: string
  promptKind: 'nai' | 'gpt'
}

/**
 * 拼好提示词与渠道；错误文案可以直接展示给用户。
 *
 * 与肖像同一条规则：NAI 用英文标签 + 512 T5 预算（naiPrompt），
 * GPT-Image 用中文长句模板（sceneImagePrompt）。
 */
export function prepareSceneRequest(options: {
  narrative: string
  narrativeIndex: number
  styleKey?: PortraitStyleKey
}): ScenePreparedRequest {
  const api = pickImageApi('image_scene')
  if (!api) throw new Error('尚未配置正文生图渠道，请到「API 管理 → 功能分配 → 正文生图」指定')

  const templates = loadPortraitTemplates()
  const styleKey: PortraitStyleKey = options.styleKey || templates.active
  const holder = resolveHolder(PLAYER_TARGET)
  const resolved = resolveAnchorForPrompt(holder)
  const anchorText = resolved.hasData ? resolved.text : ''
  const location = String(holder?.当前位置?.描述 || '').trim()
  const characterName = String(holder?.名字 || '').trim()
  const isNai = api.provider === 'nai'

  const prompt = isNai
    ? buildNaiScenePrompt({
        styleKey,
        narrative: options.narrative,
        anchorText,
        location,
        gender: String(holder?.性别 || ''),
        characterName,
        artist: String(api.artistPrompt || ''),
      }).prompt
    : buildScenePrompt({
        narrative: options.narrative,
        anchorText,
        styleKey,
        styleText: imageStylePrompt(styleKey),
        location,
        characterName,
      })

  return {
    api,
    prompt,
    size: sceneSize(api),
    styleKey,
    characterName,
    narrativeIndex: options.narrativeIndex,
    negative: isNai ? naiNegativePrompt(String(api.negativePrompt || ''), String(holder?.性别 || '')) : undefined,
    promptKind: isNai ? 'nai' : 'gpt',
  }
}

/** 调接口并写图像库；不在这里改存档，免得生成失败还留下半截标记 */
export async function renderSceneImage(request: ScenePreparedRequest): Promise<LibraryImage> {
  const generated = await generateImage(request.api, request.prompt, request.size, newImageId(), {
    negative: request.negative,
  })
  const record: LibraryImage = {
    id: newImageId(),
    dataUrl: generated.dataUrl,
    prompt: request.prompt,
    style: request.styleKey,
    size: request.size,
    status: 'done',
    createdAt: Date.now(),
    characterName: request.characterName,
    source: 'generated',
    adopted: true,
    kind: 'scene',
  }
  await addLibraryImage(record)
  return record
}

/**
 * 把图片 id 挂回对应回合的叙事消息。
 * 用下标而不是正文文本定位：正文里的【环境】前缀可能被编辑过，文本比对不可靠。
 */
export async function attachSceneImage(narrativeIndex: number, imageId: string): Promise<boolean> {
  if (!imageId) return false
  const gs = useGameStateStore()
  const history = [...(gs.narrativeHistory || [])]
  if (!history[narrativeIndex]) return false
  history[narrativeIndex] = { ...(history[narrativeIndex] as GameMessage), imageId } as GameMessage
  gs.updateState('narrativeHistory', history)
  try {
    // 落盘失败返回 false：任务保持「待补绑」，别让界面以为已经挂上了
    return await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false })
  } catch (error) {
    console.warn('[正文插图] 保存失败', error)
    return false
  }
}
