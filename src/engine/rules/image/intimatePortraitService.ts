/**
 * 私密部位额外生图
 *
 * 与肖像分开的原因：
 * - 肖像模板是「半身像 + 衣着 + 场景」，套到部位特写上会把画面拉回全身；
 * - 部位描述来自角色身体档案（NPC 的私密信息.身体部位 / 主角的胸部、私处、生殖器描述），
 *   不是外貌描述，必须单独抽取。
 *
 * 数据落点：
 *   图片本体 → 全局图像库
 *   主角 → 角色.身体.部位生图
 *   NPC  → 社交.关系.{key}.部位生图
 */

import { cloneDeep } from 'lodash'
import type { APIConfig } from '@/app/stores/apiManagementStore'
import { useGameStateStore } from '@/app/stores/gameStateStore'
import { useCharacterStore } from '@/app/stores/characterStore'
import type {
  IntimatePartKey,
  IntimatePartPortrait,
  IntimatePortraitMap,
} from '@/schema/game'
import { generateImage } from '@/engine/rules/image/imageGenerationService'
import { pickImageApi } from '@/platform/native/imageChannel'
import { addLibraryImage, getLibraryImage, newImageId, type LibraryImage } from '@/engine/rules/image/imageLibrary'
import { imageStylePrompt, loadPortraitTemplates, type PortraitStyleKey } from '@/engine/rules/image/imageTemplates'
import { buildNaiPartPrompt, naiNegativePrompt } from '@/engine/rules/image/naiPrompt'
import { buildCharacterAnchor } from '@/engine/rules/npc/imageAnchor'
import { resolveAnchorForPrompt } from '@/engine/rules/npc/imageAnchorRecord'
import { resolveHolder, type PortraitHolder, type PortraitTarget } from '@/engine/rules/image/portraitService'

export type IntimateGender = '男' | '女' | '扶他' | '伪娘' | '其他'

export interface IntimatePartMeta {
  key: IntimatePartKey
  label: string
  hint: string
  /** 档案里可能出现的同义部位名 */
  aliases: string[]
}

export const INTIMATE_PART_ORDER: IntimatePartKey[] = ['胸部', '小穴', '肉棒', '菊花']

export const INTIMATE_PART_META: Record<IntimatePartKey, IntimatePartMeta> = {
  胸部: {
    key: '胸部',
    label: '胸部',
    hint: '双乳 / 乳首特写',
    aliases: ['胸部', '乳房', '双乳', '胸', '乳'],
  },
  小穴: {
    key: '小穴',
    label: '小穴',
    hint: '女性外阴特写',
    aliases: ['小穴', '阴道', '蜜穴', '私处', '花穴', '女阴', '阴部', '外阴'],
  },
  肉棒: {
    key: '肉棒',
    label: '肉棒',
    hint: '阴茎 / 阴囊特写',
    aliases: ['肉棒', '阴茎', '阳具', '生殖器', '龟头', '男根', '鸡巴'],
  },
  菊花: {
    key: '菊花',
    label: '菊花',
    hint: '臀部 / 后穴特写',
    aliases: ['菊花', '菊穴', '后穴', '肛门', '后庭', '肛'],
  },
}

/** 旧存档里的「双性」按扶他处理 */
export function normalizeIntimateGender(value: unknown): IntimateGender {
  const raw = String(value ?? '').trim()
  if (!raw) return '其他'
  if (raw === '扶他' || raw === '双性' || /futa/i.test(raw)) return '扶他'
  if (raw === '伪娘' || raw === '男娘' || /trap|otokonoko/i.test(raw)) return '伪娘'
  if (raw === '女' || raw === '女性') return '女'
  if (raw === '男' || raw === '男性') return '男'
  return '其他'
}

/** 按性别决定展示哪些部位；性别未标记时全部列出，避免挡住用户 */
export function intimatePartsForGender(value: unknown): IntimatePartKey[] {
  switch (normalizeIntimateGender(value)) {
    case '女':
      return ['胸部', '小穴', '菊花']
    case '男':
      return ['肉棒']
    case '伪娘':
      return ['胸部', '肉棒', '菊花']
    case '扶他':
    case '其他':
    default:
      return [...INTIMATE_PART_ORDER]
  }
}

function isObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function textOf(value: unknown): string {
  return String(value ?? '').trim()
}

function pushLine(lines: string[], value: unknown): void {
  const text = textOf(value)
  if (text && !lines.includes(text)) lines.push(text)
}

function joinLines(lines: string[]): string {
  return lines.filter(Boolean).join('；')
}

function matchesAlias(name: unknown, aliases: string[]): boolean {
  const value = textOf(name)
  if (!value) return false
  return aliases.some((alias) => value.includes(alias) || alias.includes(value))
}

/** 主角的身体对象（角色.身体），没有就返回空对象 */
function playerBody(): Record<string, any> {
  const gs = useGameStateStore()
  return isObject(gs.body) ? (gs.body as Record<string, any>) : {}
}

/** 取角色对象；主角额外把「角色.身体」并进去，锚点/体型/肤色才读得到 */
export function resolveIntimateHolder(target: PortraitTarget): PortraitHolder | null {
  const base = resolveHolder(target)
  if (target.kind !== 'player') return base
  const body = playerBody()
  const baseBody = isObject(base?.身体) ? (base?.身体 as Record<string, any>) : {}
  return {
    ...(base || {}),
    身体: { ...baseBody, ...body },
    仪容: base?.仪容 || body.仪容,
  } as PortraitHolder
}

/** 读取某个角色的部位生图记录 */
export function readPartPortraitMap(target: PortraitTarget): IntimatePortraitMap {
  const gs = useGameStateStore()
  const host = target.kind === 'player' ? gs.body : resolveHolder(target)
  const map = isObject(host) ? (host as Record<string, any>).部位生图 : undefined
  return isObject(map) ? (map as IntimatePortraitMap) : {}
}

function findNpcBodyPart(holder: PortraitHolder | null, aliases: string[]): Record<string, any> | null {
  const list = (holder as any)?.私密信息?.身体部位
  if (!Array.isArray(list)) return null
  const hit = list.find((item) => item && typeof item === 'object' && matchesAlias(item.部位名称, aliases))
  return hit ? (hit as Record<string, any>) : null
}

/** 主角的身体部位数据可能写在 部位 / 部位开发 / 顶层，逐个翻 */
function findPlayerBodyPart(body: Record<string, any>, aliases: string[]): Record<string, any> | null {
  const sources = [body.部位, body.部位开发]
  for (const source of sources) {
    if (Array.isArray(source)) {
      const hit = source.find((item) => isObject(item) && matchesAlias(item.部位名称, aliases))
      if (hit) return hit as Record<string, any>
      continue
    }
    if (!isObject(source)) continue
    for (const [key, value] of Object.entries(source)) {
      if (!matchesAlias(key, aliases)) continue
      if (isObject(value)) return value as Record<string, any>
    }
  }
  return null
}


/** 从角色档案里抽一条部位描述；没有就返回空字符串（界面留空，不编造） */
export function derivePartDescription(target: PortraitTarget, part: IntimatePartKey): string {
  const holder = resolveIntimateHolder(target)
  const body = isObject(holder?.身体) ? (holder!.身体 as Record<string, any>) : {}
  const splendor = isObject(holder?.仪容) ? (holder!.仪容 as Record<string, any>) : (body.仪容 || {})
  const aliases = INTIMATE_PART_META[part].aliases
  const lines: string[] = []

  const cup = textOf(splendor.罩杯 || body.罩杯)
  const bust = Number(splendor.三围?.胸围 ?? body.三围?.胸围)

  if (target.kind === 'npc') {
    const record = findNpcBodyPart(holder, aliases)
    if (record) {
      pushLine(lines, record.特征描述)
      pushLine(lines, record.特殊印记)
    }
  } else {
    const record = findPlayerBodyPart(body, aliases)
    if (record) {
      pushLine(lines, record.特征描述)
      pushLine(lines, record.特殊印记)
    }
  }

  if (part === '胸部') {
    pushLine(lines, target.kind === 'player' ? body.胸部描述 : '')
    if (cup) pushLine(lines, /^罩杯/.test(cup) ? cup : `罩杯${cup}`)
    if (Number.isFinite(bust) && bust > 0) pushLine(lines, `胸围${bust}cm`)
  }
  if (part === '小穴') {
    pushLine(lines, target.kind === 'player' ? body.私处描述 : '')
  }
  if (part === '肉棒') {
    pushLine(lines, target.kind === 'player' ? body.生殖器描述 : '')
  }

  return joinLines(lines)
}

/** 四个部位各自的正文预填，供面板初始化与「按正文补全」 */
export function derivePartDescriptions(target: PortraitTarget): Record<IntimatePartKey, string> {
  return INTIMATE_PART_ORDER.reduce((out, part) => {
    out[part] = derivePartDescription(target, part)
    return out
  }, {} as Record<IntimatePartKey, string>)
}

function findNpcEntry(target: PortraitTarget): { rel: Record<string, any>; key: string } | null {
  const gs = useGameStateStore()
  const rel = (gs.relationships || {}) as Record<string, any>
  if (target.kind !== 'npc') return null
  if (rel[target.name]) return { rel, key: target.name }
  const key = Object.keys(rel).find((k) => textOf(rel[k]?.名字) === target.name)
  return key ? { rel, key } : null
}

async function persistPartPortraitMap(target: PortraitTarget, map: IntimatePortraitMap): Promise<boolean> {
  const gs = useGameStateStore()
  if (target.kind === 'player') {
    const next = cloneDeep(playerBody())
    if (Object.keys(map).length) next.部位生图 = map
    else delete next.部位生图
    gs.updateState('body', next)
  } else {
    const found = findNpcEntry(target)
    if (!found) throw new Error(`找不到人物「${target.name}」`)
    const next = cloneDeep(found.rel)
    if (Object.keys(map).length) next[found.key].部位生图 = map
    else delete next[found.key].部位生图
    gs.updateState('relationships', next)
  }
  try {
    return await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false })
  } catch (error) {
    console.warn('[部位生图] 保存失败', error)
    return false
  }
}

export interface IntimatePartTexts {
  /** 常规形态：稳定的尺寸、形状、颜色、质地 */
  常规描述: string
  /** 当前状态：会随场景变化的反应 */
  当前状态: string
}

/** 读取某个部位的两层文字；旧版单层「描述」自动并入常规形态 */
export function readPartTexts(target: PortraitTarget, part: IntimatePartKey): IntimatePartTexts {
  const entry = readPartPortraitMap(target)[part]
  return {
    常规描述: textOf(entry?.常规描述) || textOf(entry?.描述),
    当前状态: textOf(entry?.当前状态),
  }
}

/** 保存两层文字（空字符串也是有效值，用来覆盖正文预填） */
export async function savePartTexts(
  target: PortraitTarget,
  part: IntimatePartKey,
  normal: string,
  current: string,
): Promise<void> {
  const map = cloneDeep(readPartPortraitMap(target))
  const entry: IntimatePartPortrait = { ...(map[part] || {}) }
  entry.常规描述 = String(normal ?? '')
  entry.当前状态 = String(current ?? '')
  delete entry.描述
  map[part] = entry
  await persistPartPortraitMap(target, map)
}

/** 任务完成后把图片编号回绑到角色；角色不在了返回 false，由任务中心记 attachPending */
export async function attachPartImage(
  target: PortraitTarget,
  part: IntimatePartKey,
  imageId: string,
  extra?: { styleKey?: PortraitStyleKey },
): Promise<boolean> {
  if (!imageId) return false
  if (!resolveHolder(target)) return false
  try {
    const map = cloneDeep(readPartPortraitMap(target))
    const entry: IntimatePartPortrait = { ...(map[part] || {}) }
    entry.图像ID = imageId
    entry.生成时间 = Date.now()
    if (extra?.styleKey) entry.画风 = extra.styleKey
    map[part] = entry
    // 落盘失败就当没挂上，任务会保持「待补绑」，下次进面板再试
    return await persistPartPortraitMap(target, map)
  } catch (error) {
    console.warn('[部位生图] 回绑角色失败', error)
    return false
  }
}

/** 解除某个部位的图（两层文字保留） */
export async function clearPartImage(target: PortraitTarget, part: IntimatePartKey): Promise<void> {
  const map = cloneDeep(readPartPortraitMap(target))
  if (!map[part]) return
  delete map[part].图像ID
  delete map[part].生成时间
  if (!map[part].常规描述 && !map[part].当前状态 && !map[part].描述 && !map[part].画风) delete map[part]
  await persistPartPortraitMap(target, map)
}

export function getPartImageId(target: PortraitTarget, part: IntimatePartKey): string {
  return textOf(readPartPortraitMap(target)[part]?.图像ID)
}

export async function resolvePartImageUrl(target: PortraitTarget, part: IntimatePartKey): Promise<string> {
  const id = getPartImageId(target, part)
  if (!id) return ''
  const image = await getLibraryImage(id)
  return image?.dataUrl || ''
}

const PART_FRAME: Record<IntimatePartKey, string> = {
  胸部: '锁骨以下至下乳弧线，双乳完整入画；可带到腰腹与手臂内侧，不出现面部',
  小穴: '下腹、胯部至大腿根，女性外阴完整入画；不出现面部与胸部',
  肉棒: '下腹、胯部至大腿根，阴茎与阴囊完整入画；不出现面部与胸部',
  菊花: '后腰、臀部至大腿根，双臀与后穴完整入画；不出现面部、胸部与正面的性器官',
}

const PART_ORGAN: Record<IntimatePartKey, string> = {
  胸部: '成年女性的双乳，乳房裸露，乳晕与乳头清晰可见，形态自然',
  小穴: '成年女性外阴；本图只画女性外阴（阴阜、大阴唇、小阴唇、阴蒂、尿道口、阴道口），不出现阴茎或睾丸',
  肉棒: '成年男性的阴茎与阴囊；本图只画阴茎、龟头、冠状沟与睾丸，不出现女性外阴或阴道',
  菊花: '成年人的臀部与肛门；本图只画双臀、臀缝、肛门褶皱与后穴，不出现阴茎、阴囊或女性外阴',
}

/** 同一种器官在不同性别设定下的画法差异 */
function organFor(part: IntimatePartKey, gender: IntimateGender): string {
  if (part === '胸部' && gender === '伪娘') {
    return '成年伪娘的胸部：以男性胸膛为基础，胸肌线条自然；若角色描写明确写到乳房发育，则按描写呈现，不额外夸张'
  }
  if (part === '肉棒' && gender === '伪娘') {
    return '成年伪娘的阴茎与阴囊，身体可偏纤细柔美；本图只画阴茎、龟头、冠状沟与睾丸，不出现女性外阴或阴道'
  }
  if (part === '小穴' && gender === '扶他') {
    return '成年扶他的女性外阴；角色同时具有阴茎，但本图只拍外阴（阴阜、大阴唇、小阴唇、阴蒂、尿道口、阴道口），画面里不出现阴茎或睾丸'
  }
  return PART_ORGAN[part]
}

const PART_DEFAULT: Record<IntimatePartKey, string> = {
  胸部: '柔软饱满的双乳，乳晕与乳头颜色自然，皮肤细腻，随呼吸有轻微起伏',
  小穴: '阴阜柔软，大阴唇饱满闭合，小阴唇粉嫩，阴蒂与尿道口、阴道口结构清晰，表面湿润有光泽',
  肉棒: '阴茎勃起，龟头饱满，冠状沟清晰，阴茎体有自然青筋，阴囊与睾丸沉甸甸地垂着',
  菊花: '双臀圆润，臀缝深处是收紧的后穴，肛门褶皱细密，周围皮肤光滑',
}

const PART_CAMERA: Record<IntimatePartKey, string> = {
  胸部: '正面或四分之三侧近景，胸部充满画面，平视或略俯视，浅景深',
  小穴: '正面平视近景，双腿自然微张，镜头贴近下腹，浅景深',
  肉棒: '正面或侧面近景，镜头与胯部平齐，浅景深',
  菊花: '背面近景，双臀微微分开，镜头贴近臀缝，浅景深',
}

function buildPartPrompt(input: {
  part: IntimatePartKey
  gender: IntimateGender
  characterName: string
  description: string
  styleKey: PortraitStyleKey
  /** 三类生图共用的子画风文字，由 imageStylePrompt 提供 */
  styleText: string
  anchorText: string
  appearance: string
}): string {
  const { part, gender, characterName, description, styleText, anchorText, appearance } = input
  const detail = textOf(description) || PART_DEFAULT[part]
  const name = textOf(characterName) || '这个角色'
  // 有些模型不认识「扶他 / 伪娘」，把身体结构直接写清楚，避免画错器官
  const genderLabel = gender === '扶他'
    ? '扶他（女性身体，同时具有阴茎）'
    : gender === '伪娘'
      ? '伪娘（男性，女性化外观）'
      : gender
  const identity = [`性别：${genderLabel}`, `成年`, anchorText, appearance ? `外貌：${appearance}` : '']
    .filter(Boolean)
    .join('；')

  return [
    `【请生成一张成人向的角色身体局部特写，画面主体是「${name}」的${part}】`,
    `【画面范围】只拍${PART_FRAME[part]}；不出现完整人物，不出现面部、眼睛或头发。`,
    `【角色一致性】${identity}；肤色、肤质、体型必须与角色资料一致，画面里只能有一个人。`,
    `【性别与器官】${organFor(part, gender)}。`,
    `【部位特征】${detail}。`,
    `【构图与镜头】${PART_CAMERA[part]}；局部占满画面，边缘自然裁切，不摆拍、不加入玩具或道具。`,
    `【画风】${styleText}`,
    '【光影与材质】电影级柔光主光 + 细腻轮廓光；皮肤有真实的次表面散射、柔和高光与湿润感，阴影干净通透。',
    '【画面要求】高细节、高完成度、解剖结构自然；私密部位是唯一视觉中心，背景虚化或极简，不抢主体。',
    '【禁止】低清晰度、模糊、噪点、过度锐化、解剖结构错误、多余肢体、多余手指、双阴道、双阴茎、器官错位、文字、水印、签名、拼图、多人、全身像、服装堆积、猎奇、血腥、排泄。',
  ].join('\n')
}

export interface PartPreparedRequest {
  target: PortraitTarget
  part: IntimatePartKey
  api: APIConfig
  prompt: string
  size: string
  styleKey: PortraitStyleKey
  characterName: string
  description: string
  /** NAI 渠道补的英文负面词；其它渠道为 undefined，沿用渠道配置 */
  negative?: string
  promptKind: 'nai' | 'gpt'
}

/**
 * 校验渠道并拼好部位提示词；提示词只依赖传入的快照，不再回头读 store。
 * 与肖像 / 正文插图同一条规则：NAI 走英文标签 + 512 T5 预算，GPT-Image 走中文长句。
 */
export function preparePartPortraitRequest(
  target: PortraitTarget,
  part: IntimatePartKey,
  options?: { style?: PortraitStyleKey; detail?: string; size?: string },
): PartPreparedRequest {
  const api = pickImageApi('image_private')
  if (!api) throw new Error('尚未启用生图渠道，请到「生图管理 → 生图 API」配置并启用一条渠道')

  const holder = resolveIntimateHolder(target)
  const styleKey: PortraitStyleKey = options?.style || loadPortraitTemplates().active
  const resolved = resolveAnchorForPrompt(holder)
  const anchorText = resolved.hasData ? resolved.text : buildCharacterAnchor(holder).text
  const appearance = textOf(holder?.外貌描述 || holder?.外貌 || holder?.描述)
  const description = textOf(options?.detail)
  const gender = normalizeIntimateGender(holder?.性别)
  const characterName = textOf(holder?.名字)
  const isNai = api.provider === 'nai'

  const prompt = isNai
    ? buildNaiPartPrompt({
        part,
        gender,
        styleKey,
        appearance,
        anchorText,
        description,
        artist: String(api.artistPrompt || ''),
      }).prompt
    : buildPartPrompt({
        part,
        gender,
        characterName,
        description,
        styleKey,
        // 和肖像 / 正文生图取同一份画风文字，避免三处画风漂移
        styleText: imageStylePrompt(styleKey),
        anchorText,
        appearance,
      })

  return {
    target,
    part,
    api,
    prompt,
    size: options?.size || '1024x1024',
    styleKey,
    characterName,
    description,
    negative: isNai ? naiNegativePrompt(String(api.negativePrompt || ''), String(gender || '')) : undefined,
    promptKind: isNai ? 'nai' : 'gpt',
  }
}

/** 调接口 + 写入图像库，不绑定角色 */
export async function renderPartImage(request: PartPreparedRequest): Promise<LibraryImage> {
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
    characterName: [request.characterName, request.part].filter(Boolean).join(' · '),
    source: 'generated',
    adopted: true,
    kind: 'private',
  }
  await addLibraryImage(record)
  return record
}

/** 一次性生成（不进后台任务中心时也可用） */
export async function generatePartImage(
  target: PortraitTarget,
  part: IntimatePartKey,
  options?: { style?: PortraitStyleKey; detail?: string; size?: string },
): Promise<LibraryImage> {
  const prepared = preparePartPortraitRequest(target, part, options)
  const record = await renderPartImage(prepared)
  await attachPartImage(target, part, record.id, {
    styleKey: prepared.styleKey,
  })
  return record
}
