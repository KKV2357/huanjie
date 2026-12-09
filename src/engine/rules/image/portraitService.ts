/**
 * 角色肖像 - 生成 / 导入 / 从图库选择 / 解绑
 *
 * 数据落点：
 *   图片本体 → 全局图像库（IndexedDB `huanjie_image_library`）
 *   角色只存 id → 主角 `character.肖像`，NPC `relationships[名字].肖像`
 *
 * 存档 JSON 因此不会因为肖像图而膨胀，同一张图也能被多个角色复用。
 */

import { cloneDeep } from 'lodash'
import type { APIConfig } from '@/app/stores/apiManagementStore'
import { useGameStateStore } from '@/app/stores/gameStateStore'
import { useCharacterStore } from '@/app/stores/characterStore'
import { generateImage } from '@/engine/rules/image/imageGenerationService'
import { buildCharacterAnchor } from '@/engine/rules/npc/imageAnchor'
import { resolveAnchorForPrompt } from '@/engine/rules/npc/imageAnchorRecord'
import { pickImageApi } from '@/platform/native/imageChannel'
import {
  composePortraitPrompt,
  loadPortraitTemplates,
  templateOf,
  type PortraitStyleKey,
  type PortraitVariables,
} from '@/engine/rules/image/imageTemplates'
import { addLibraryImage, getLibraryImage, newImageId, type LibraryImage } from '@/engine/rules/image/imageLibrary'
import { buildNaiPortraitPrompt, naiNegativePrompt } from '@/engine/rules/image/naiPrompt'

/** 带肖像字段的角色对象（主角 / NPC 通用） */
export interface PortraitHolder {
  名字?: string
  性别?: string
  种族?: string
  年龄?: number | string
  境界?: any
  外貌描述?: string
  外貌?: string
  当前外貌状态?: string
  描述?: string
  当前位置?: { 描述?: string }
  肖像?: string
  [key: string]: any
}

/** 肖像的归属：主角，或某个 NPC（按名字定位） */
export type PortraitTarget = { kind: 'player' } | { kind: 'npc'; name: string }

export const PLAYER_TARGET: PortraitTarget = { kind: 'player' }

export const npcTarget = (name: string): PortraitTarget => ({ kind: 'npc', name })

/** 读取角色当前肖像的图片 id */
export function getPortraitId(holder: PortraitHolder | null | undefined): string {
  return String(holder?.肖像 || '')
}

/**
 * 写入肖像 id（传空字符串表示解绑）—— 仅改内存对象，落盘请用 persistPortrait
 *
 * 解绑时写空串而不是 delete：空串是「明确解绑」的哨兵值，
 * 回合末的 mergeImageIdsFromStore 靠它区分「本回合解绑了」和「本回合还没挂上」。
 * 用 delete 的话两种情况都是 undefined，旧肖像会被快照复活。
 */
export function setPortraitId(holder: PortraitHolder | null | undefined, id: string): void {
  if (!holder) return
  holder.肖像 = id
}

/** 按归属取到真正的 store 对象（NPC 用名字或键名都能匹配） */
export function resolveHolder(target: PortraitTarget): PortraitHolder | null {
  const gs = useGameStateStore()
  if (target.kind === 'player') return (gs.character as PortraitHolder | null) || null
  const rel = (gs.relationships || {}) as Record<string, PortraitHolder>
  if (rel[target.name]) return rel[target.name]
  const key = Object.keys(rel).find((k) => String(rel[k]?.名字 || '') === target.name)
  return key ? rel[key] : null
}

/**
 * 把肖像 id 写回 store 并落盘。
 * @returns 是否真的写进了存档。false 表示内存改了但没落盘（没有激活存档 /
 *          正在切存档 / 存档库失败），调用方要据此把任务标成「待补绑」，
 *          否则切回这个存档时肖像会凭空消失。
 */
export async function persistPortrait(target: PortraitTarget, id: string): Promise<boolean> {
  const gs = useGameStateStore()
  if (target.kind === 'player') {
    if (!gs.character) return false
    const next = { ...(gs.character as PortraitHolder) }
    // 空串 = 明确解绑的哨兵值，不能 delete，理由见 setPortraitId
    next.肖像 = id
    gs.updateState('character', next)
  } else {
    const rel = (gs.relationships || {}) as Record<string, PortraitHolder>
    const key = rel[target.name] ? target.name : Object.keys(rel).find((k) => String(rel[k]?.名字 || '') === target.name)
    if (!key) throw new Error(`找不到人物「${target.name}」`)
    const next = cloneDeep(rel)
    next[key].肖像 = id
    gs.updateState('relationships', next)
  }
  try {
    return await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false })
  } catch (error) {
    console.warn('[肖像] 保存失败', error)
    return false
  }
}

/** 把角色信息整理成一句可用于辨认的描述（用于面板展示与兜底提示词） */
export function describeCharacter(holder: PortraitHolder | null | undefined): string {
  if (!holder) return ''
  const parts: string[] = []
  const push = (label: string, value: unknown) => {
    const text = String(value ?? '').trim()
    if (text) parts.push(`${label}：${text}`)
  }
  push('人物', holder.名字)
  push('性别', holder.性别)
  push('种族', holder.种族)
  push('年龄', holder.年龄)
  const look = String(holder.外貌描述 || holder.外貌 || holder.描述 || '').trim()
  if (look) parts.push(`外貌：${look}`)
  return parts.join('；')
}

/** 把角色资料映射到主模板的 ${变量} */
export function buildPortraitVars(
  holder: PortraitHolder | null | undefined,
  extra?: { detail?: string },
): PortraitVariables {
  const race = String(holder?.种族 || '').trim()
  const realmName = String((holder?.境界 as any)?.名称 ?? holder?.境界 ?? '').trim()
  const subjectType = realmName
    ? `${race && race !== '人族' ? race : '人族'}修士`
    : race
      ? `${race}人物`
      : '人物'
  const look = String(holder?.外貌描述 || holder?.外貌 || holder?.描述 || '').trim()
  const currentLook = String(holder?.当前外貌状态 || '').trim()
  const location = String(holder?.当前位置?.描述 || '').trim()

  // [本地改造·锚点] 出图锚点优先取存档里固化的那份（imageAnchorService 抽取后落在
  // 角色.图像锚点），没有就现算规则版。这样同一角色即使换了场景、剧情里受了伤，
  // 脸与发型也不会跟着变——变的是当前状态，不变的是锚点。
  const resolved = resolveAnchorForPrompt(holder)
  const anchor = resolved.record ? { text: resolved.text, fields: resolved.fields, hasData: resolved.hasData } : buildCharacterAnchor(holder)
  const anchorText = anchor.hasData ? anchor.text : ''

  return {
    subject_type: subjectType,
    gender: String(holder?.性别 || ''),
    figure: anchorText ? '体型特征见下方外貌锚点，务必保持一致' : '匀称、肩颈线条自然，符合角色的年龄与身份',
    appearance: look,
    appearance_details: [anchorText, currentLook || '五官比例自然协调'].filter(Boolean).join('；'),
    hair_style: anchor.fields.includes('发型发色') ? '严格沿用外貌锚点中的发型与发色，不得改动' : '外貌描述中的发型与发色（未注明则取自然束发）',
    attire: '开头子画风规定的服装体系',
    action: '自然站姿，正面或四分之三侧脸看向镜头，双手自然垂放或轻握于身前',
    location: location ? `「${location}」` : '未记录',
    portrait_prompt: String(extra?.detail || '').trim(),
  }
}

/**
 * 肖像出图尺寸：优先竖构图（9:16 太窄，2:3 左右最贴合半身像，能容下发髻与头冠）。
 * 渠道里显式配了竖图就照配；配成方图或未配时请求 832x1216
 * （gpt-image 内部会映射成 1024x1536，NAI 直接支持 832x1216）。
 */
function portraitSize(api: { imageWidth?: number; imageHeight?: number }): string {
  const width = Number(api?.imageWidth) || 0
  const height = Number(api?.imageHeight) || 0
  if (width > 0 && height > 0 && height > width) return `${width}x${height}`
  return '832x1216'
}

/**
 * 一次肖像生成已经准备好的请求：渠道、提示词、尺寸全部定下来。
 * 拆出来是为了让后台任务先把「要画什么」算完，之后即使角色数据被卸载，
 * 请求本身也不受影响（提示词里已经不再依赖 store）。
 */
export interface PortraitPreparedRequest {
  target: PortraitTarget
  api: APIConfig
  prompt: string
  size: string
  styleKey: PortraitStyleKey
  characterName: string
  /** 实际使用的负面提示词（NAI 渠道在玩家没填时会补英文默认词） */
  negative?: string
  /** 提示词用了哪套模板：nai = 英文标签 + 512 T5 预算，gpt = 中文长句 */
  promptKind: 'nai' | 'gpt'
}

/**
 * 校验渠道与角色资料并拼好提示词；错误文案可以直接展示给用户。
 *
 * 提示词按渠道自动二选一，玩家不需要设置：
 *   · NAI 只认英文标签，且有 512 个 T5 token 的硬上限（基础 + 角色合计），走 naiPrompt；
 *   · GPT-Image 走中文长句语义理解，走 imageTemplates 那套模板。
 */
export function preparePortraitRequest(
  target: PortraitTarget,
  options?: { style?: string; detail?: string; size?: string },
): PortraitPreparedRequest {
  const api = pickImageApi('image_portrait')
  if (!api) throw new Error('尚未启用生图渠道，请到「生图管理 → 生图 API」配置并启用一条渠道')

  const holder = resolveHolder(target)
  const templates = loadPortraitTemplates()
  const tpl = templateOf(options?.style, templates)
  const styleKey: PortraitStyleKey = tpl.genre
  const vars = buildPortraitVars(holder, { detail: options?.detail })
  if (!vars.appearance && !vars.portrait_prompt) {
    throw new Error('这个角色还没有外貌描述，先填写「生图描述」再生成')
  }

  const isNai = api.provider === 'nai'
  let prompt: string
  if (isNai) {
    const resolved = resolveAnchorForPrompt(holder)
    prompt = buildNaiPortraitPrompt({
      styleKey,
      gender: String(holder?.性别 || ''),
      race: String(holder?.种族 || ''),
      appearance: String(vars.appearance || ''),
      anchorText: resolved.hasData ? resolved.text : '',
      currentLook: String(holder?.当前外貌状态 || ''),
      location: String(holder?.当前位置?.描述 || ''),
      extra: String(options?.detail || ''),
      artist: String(api.artistPrompt || ''),
    }).prompt
  } else {
    prompt = composePortraitPrompt(vars, tpl.id, templates)
  }

  const size = options?.size || portraitSize(api)
  return {
    target,
    api,
    prompt,
    size,
    styleKey,
    characterName: String(holder?.名字 || ''),
    // NAI 的 uc 也要英文；玩家填的和漫画风防跑偏词合并，不是二选一
    negative: isNai ? naiNegativePrompt(String(api.negativePrompt || ''), String(holder?.性别 || '')) : undefined,
    promptKind: isNai ? 'nai' : 'gpt',
  }
}

/**
 * 真正调接口并写入图像库，但不绑定角色。
 * 生图动辄几十秒，先把图落库，回绑失败也只是「没挂上」，不会白烧一次额度。
 */
export async function renderPortraitImage(request: PortraitPreparedRequest): Promise<LibraryImage> {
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
    kind: 'portrait',
  }
  await addLibraryImage(record)
  return record
}

/**
 * 把图片编号回绑到角色。
 * 角色已经不在了（退出存档、被删掉）返回 false，由调用方安排下次进面板时补绑。
 */
export async function attachPortraitRecord(target: PortraitTarget, imageId: string): Promise<boolean> {
  if (!imageId) return false
  if (!resolveHolder(target)) return false
  try {
    // 只有真的落盘才算挂上；没落盘时返回 false，让任务保持「待补绑」
    return await persistPortrait(target, imageId)
  } catch (error) {
    console.warn('[肖像] 回绑角色失败', error)
    return false
  }
}

/** AI 生成肖像：拼模板 → 调用生图接口 → 存库 → 绑定到角色 */
export async function generatePortraitFor(
  target: PortraitTarget,
  options?: { style?: string; detail?: string; size?: string },
): Promise<LibraryImage> {
  const prepared = preparePortraitRequest(target, options)
  const record = await renderPortraitImage(prepared)
  await persistPortrait(target, record.id)
  return record
}

/** 从图库中选择已有图片作为肖像（复制一条记录，原图保留） */
export async function bindPortraitFromLibrary(target: PortraitTarget, imageId: string): Promise<void> {
  const image = await getLibraryImage(imageId)
  if (!image) throw new Error('图片不存在或已被删除')
  const holder = resolveHolder(target)
  const copy: LibraryImage = {
    ...image,
    id: newImageId(),
    characterName: String(holder?.名字 || image.characterName || ''),
    source: 'library',
    createdAt: Date.now(),
    adopted: true,
    // 从图库复用后这条记录本身就是「肖像」，别继承原图的分类
    kind: 'portrait',
  }
  await addLibraryImage(copy)
  await persistPortrait(target, copy.id)
}

/** 导入本地图片文件作为肖像 */
export async function importPortraitFor(target: PortraitTarget, file: File): Promise<LibraryImage> {
  const dataUrl = await readFileAsDataUrl(file)
  const holder = resolveHolder(target)
  const record: LibraryImage = {
    id: newImageId(),
    dataUrl,
    prompt: `本地上传：${file.name}`,
    size: '',
    status: 'done',
    createdAt: Date.now(),
    characterName: String(holder?.名字 || ''),
    source: 'imported',
    adopted: true,
    kind: 'portrait',
  }
  await addLibraryImage(record)
  await persistPortrait(target, record.id)
  return record
}

/** 解绑肖像（图片仍留在图像库里，可随时重新选回） */
export async function clearPortraitFor(target: PortraitTarget): Promise<void> {
  await persistPortrait(target, '')
}

/**
 * 图片被删除后，清掉角色上指向这些图片的失效肖像编号。
 * 返回被清理的角色数量。
 */
export async function detachPortraitsByIds(ids: string[]): Promise<number> {
  const doomed = new Set(ids.filter(Boolean))
  if (!doomed.size) return 0
  const gs = useGameStateStore()
  let changed = 0

  const me = gs.character as unknown as PortraitHolder | null
  if (me && doomed.has(getPortraitId(me))) {
    const next = { ...me }
    next.肖像 = '' // 哨兵值，见 setPortraitId
    gs.updateState('character', next)
    changed += 1
  }

  const rel = (gs.relationships || {}) as Record<string, PortraitHolder>
  const hits = Object.keys(rel).filter((key) => doomed.has(getPortraitId(rel[key])))
  if (hits.length) {
    const next = cloneDeep(rel)
    for (const key of hits) next[key].肖像 = ''
    gs.updateState('relationships', next)
    changed += hits.length
  }

  if (changed) {
    try {
      await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false })
    } catch (error) {
      console.warn('[肖像] 清理失效肖像后保存失败', error)
    }
  }
  return changed
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

/** 根据角色数据解析出肖像的 dataUrl（供页面展示） */
export async function resolvePortraitDataUrl(holder: PortraitHolder | null | undefined): Promise<string> {
  const id = getPortraitId(holder)
  if (!id) return ''
  const image = await getLibraryImage(id)
  return image?.dataUrl || ''
}

/**
 * 批量解析肖像 dataUrl，返回 `键 → dataUrl` 映射。
 * 主角的键统一用 `PLAYER_KEY`，避免和同名 NPC 冲突。
 */
export const PLAYER_KEY = '__player__'

export async function resolvePortraitMap(
  holders: Array<{ key: string; holder: PortraitHolder | null | undefined }>,
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    holders.map(async ({ key, holder }) => {
      const id = getPortraitId(holder)
      if (!id) return [key, ''] as const
      const image = await getLibraryImage(id)
      return [key, image?.dataUrl || ''] as const
    }),
  )
  const map: Record<string, string> = {}
  for (const [key, url] of entries) if (url) map[key] = url
  return map
}

