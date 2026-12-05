/**
 * 正文插图提示词（纯函数，便于回归）
 *
 * 设计目标只有两个：
 *   1. 画风和肖像共用同一份子画风文字（imageStylePrompt），玩家改模板时三处一起变；
 *   2. 人物一致性沿用肖像的「图像锚点」，画面内容取自本回合正文，不另起一套设定。
 *
 * 这里不调 AI、不读存档，输入什么就拼什么；真正的请求在 sceneImageService.ts。
 */
import { imageStylePrompt, type PortraitStyleKey } from '@/engine/rules/image/imageTemplates'
import { stripNarrativePrefix } from '@/engine/prompt/narrativePrefix'

/** 正文再长也只取前一段做画面依据，避免把整章塞进生图接口 */
export const SCENE_NARRATIVE_MAX = 600

export function sceneNarrativeExcerpt(raw: unknown, max = SCENE_NARRATIVE_MAX): string {
  const text = stripNarrativePrefix(raw)
  if (!text) return ''
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

export interface ScenePromptInput {
  narrative: string
  anchorText?: string
  styleKey?: PortraitStyleKey
  /** 测试可显式传入画风文字；正常调用留空，从生图模板读取 */
  styleText?: string
  location?: string
  characterName?: string
}

/**
 * 子画风放在最前面：模型对开头的风格锚点最敏感，
 * 和肖像主模板 `composePortraitPrompt` 的顺序保持一致。
 */
export function buildScenePrompt(input: ScenePromptInput): string {
  const styleKey: PortraitStyleKey = input.styleKey || 'xianxia'
  const styleText = (input.styleText ?? imageStylePrompt(styleKey)).trim()
  const excerpt = sceneNarrativeExcerpt(input.narrative)
  const anchor = String(input.anchorText || '').trim()
  const location = String(input.location || '').trim()
  const name = String(input.characterName || '').trim()

  return [
    styleText,
    '【画面类型】为本回合剧情绘制一张电影感场景插画，不是证件照、不是人物半身肖像；人物在画面中自然活动，环境与情节优先。',
    ['【本回合正文】', excerpt].filter(Boolean).join('\n'),
    anchor ? `【人物一致性】${anchor}；五官、发型与体型严格沿用角色肖像的图像锚点，只换动作与场景。` : '',
    name ? `【画面主体】${name}。` : '',
    location ? `【空间位置】${location}；只用来确定人物所处空间，建筑形制与器物仍以上面子画风为准。` : '',
    '【画风一致】严格沿用最前面的子画风：渲染域、材质、光影、服饰体系与场景体系都和人物肖像保持一致，不得改成真人摄影、厚涂插画或另一种世界观。',
    '【构图】景别服从正文情节；人物与背景层次分明，留出呼吸空间，不堆砌文字与水印。',
    '【禁止】文字、水印、签名、拼图、多人重复、多余肢体、低清晰度、与子画风冲突的现代或仙侠元素混用。',
  ].filter(Boolean).join('\n\n')
}

/** 正文插图尺寸：横构图更适合场景，gpt-image 会映射到 1536x1024 */
export function sceneSize(api: { imageWidth?: number; imageHeight?: number }): string {
  const width = Number(api?.imageWidth) || 0
  const height = Number(api?.imageHeight) || 0
  if (width > 0 && height > 0 && width >= height) return `${width}x${height}`
  return '1216x832'
}
