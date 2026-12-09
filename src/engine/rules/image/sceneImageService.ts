/**
 * 正文插图服务：每回合正文落库后，在后台生成一张场景插画并挂回那一条正文。
 *
 * 与肖像生图的关系：
 *   - 渠道独立（image_scene），可以指派到和肖像不同的 NAI / GPT 渠道；
 *   - 画风共用 imageTemplates 里的模板风格段；
 *   - 「同脸」靠两层：文字层的图像锚点 + 图像层的角色参考图。
 *
 * 同脸怎么落：
 *   1. 先从角色名录里按名字在正文里找这一回合出场了谁（sceneCast.pickSceneCast，主角固定在场）；
 *   2. 把这些角色的肖像从图像库取成 base64；
 *   3. NAI 渠道把它们放进 reference_image_multiple（Character Reference），模型照着图保脸；
 *      其它渠道不支持参考图，只保留文字锚点，并在提示词里写明每个人的长相。
 */
import type { APIConfig } from '@/app/stores/apiManagementStore'
import { useGameStateStore } from '@/app/stores/gameStateStore'
import { useCharacterStore } from '@/app/stores/characterStore'
import type { GameMessage } from '@/schema/game'
import { generateImage } from '@/engine/rules/image/imageGenerationService'
import {
  addLibraryImage,
  getLibraryImage,
  newImageId,
  type LibraryImage,
} from '@/engine/rules/image/imageLibrary'
import { imageStylePrompt, loadPortraitTemplates, templateOf, type PortraitStyleKey } from '@/engine/rules/image/imageTemplates'
import { PLAYER_TARGET, resolveHolder, type PortraitHolder } from '@/engine/rules/image/portraitService'
import { resolveAnchorForPrompt } from '@/engine/rules/npc/imageAnchorRecord'
import { pickImageApi } from '@/platform/native/imageChannel'
import { buildScenePrompt, sceneSize } from '@/engine/rules/image/sceneImagePrompt'
import { buildNaiScenePrompt, naiNegativePrompt } from '@/engine/rules/image/naiPrompt'
import {
  SCENE_CAST_MAX,
  pickSceneCast,
  type SceneCastCandidate,
} from '@/engine/rules/image/sceneCast'

/** 正文插图参考角色肖像的开关（默认开）；关掉就回到纯文字锚点 */
export const SCENE_REF_PORTRAIT_KEY = 'huanjie_scene_ref_portrait'

export function isSceneRefPortraitEnabled(): boolean {
  try {
    return localStorage.getItem(SCENE_REF_PORTRAIT_KEY) !== '0'
  } catch {
    return true
  }
}

export function setSceneRefPortraitEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SCENE_REF_PORTRAIT_KEY, enabled ? '1' : '0')
  } catch {
    // localStorage 不可用时保持默认开，不影响出图
  }
}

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
  /** 本回合出场的角色（已带上各自的肖像 id） */
  cast: SceneCastCandidate[]
  /** 实际取到参考图的角色名，用于提示词与日志 */
  referenceNames: string[]
  /** 参考图 base64；只有 NAI 会真的发出去 */
  referenceImages: string[]
}

function anchorOf(holder: PortraitHolder | null | undefined): string {
  const resolved = resolveAnchorForPrompt(holder)
  return resolved.hasData ? resolved.text : ''
}

/**
 * 从角色名录里找出这一回合可能出场的角色。
 *
 * 主角固定放第一个：正文是主角视角，即使没写名字，画面里也该是他。
 */
export function collectSceneCandidates(narrative: string): SceneCastCandidate[] {
  const gs = useGameStateStore()
  const candidates: SceneCastCandidate[] = []
  const player = (gs.character as PortraitHolder | null) || null
  const playerName = String(player?.名字 || '').trim()
  if (player && player.肖像) {
    candidates.push({ name: playerName || '主角', portraitId: String(player.肖像), anchorText: anchorOf(player) })
  }

  const rel = (gs.relationships || {}) as Record<string, PortraitHolder>
  for (const [key, holder] of Object.entries(rel)) {
    const name = String(holder?.名字 || key || '').trim()
    const portraitId = String(holder?.肖像 || '').trim()
    if (!name || !portraitId) continue
    candidates.push({ name, portraitId, anchorText: anchorOf(holder) })
  }

  return pickSceneCast(narrative, candidates, {
    max: SCENE_CAST_MAX,
    always: playerName,
  })
}

/** 把 dataUrl 剥成接口要的纯 base64 */
function toBase64(dataUrl: string): string {
  return String(dataUrl || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
}

/**
 * 取出场角色的肖像图。
 * 取不到的（图被删了 / 从没生成过）单独记下来，提示词里就不再声称带了它的参考图。
 */
export async function loadCastReferences(
  cast: SceneCastCandidate[],
): Promise<{ cast: SceneCastCandidate[]; names: string[]; images: string[] }> {
  const loaded = await Promise.all(
    cast.map(async (member) => {
      const row = await getLibraryImage(member.portraitId)
      const base64 = row ? toBase64(row.dataUrl) : ''
      return { member, base64 }
    }),
  )
  const usable = loaded.filter((item) => item.base64)
  return {
    cast: usable.map((item) => item.member),
    names: usable.map((item) => item.member.name),
    images: usable.map((item) => item.base64),
  }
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
  styleKey?: string
  /** 出场角色（已解析肖像）；不传则只按主角锚点画 */
  cast?: SceneCastCandidate[]
  /** 实际取到参考图的角色名 */
  referenceNames?: string[]
  referenceImages?: string[]
}): ScenePreparedRequest {
  const api = pickImageApi('image_scene')
  if (!api) throw new Error('尚未配置正文生图渠道，请到「API 管理 → 功能分配 → 正文生图」指定')

  const templates = loadPortraitTemplates()
  const tpl = templateOf(options.styleKey, templates)
  const styleKey: PortraitStyleKey = tpl.genre
  const holder = resolveHolder(PLAYER_TARGET)
  const resolved = resolveAnchorForPrompt(holder)
  const anchorText = resolved.hasData ? resolved.text : ''
  const location = String(holder?.当前位置?.描述 || '').trim()
  const characterName = String(holder?.名字 || '').trim()
  const isNai = api.provider === 'nai'
  const cast = options.cast || []
  const referenceNames = options.referenceNames || []
  const referenceImages = isNai ? options.referenceImages || [] : []
  // 主角之外的出场者：文字层写进提示词，NAI 那边只能靠参考图，这里至少把名字与锚点带上
  const others = cast.filter((member) => String(member.name) !== characterName)

  const prompt = isNai
    ? buildNaiScenePrompt({
        styleKey,
        narrative: options.narrative,
        anchorText,
        location,
        gender: String(holder?.性别 || ''),
        characterName,
        extra: others
          .map((member) => [member.name, member.anchorText].filter(Boolean).join(' '))
          .filter(Boolean)
          .join(' '),
        artist: String(api.artistPrompt || ''),
      }).prompt
    : buildScenePrompt({
        narrative: options.narrative,
        anchorText,
        styleKey,
        styleText: imageStylePrompt(tpl.id),
        location,
        characterName,
        cast: others,
        referenceNames,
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
    cast,
    referenceNames,
    referenceImages,
  }
}

/** 调接口并写图像库；不在这里改存档，免得生成失败还留下半截标记 */
export async function renderSceneImage(request: ScenePreparedRequest): Promise<LibraryImage> {
  const generated = await generateImage(request.api, request.prompt, request.size, newImageId(), {
    negative: request.negative,
    referenceImages: request.referenceImages,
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
