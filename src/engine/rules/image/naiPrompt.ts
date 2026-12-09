/**
 * NAI（NovelAI Diffusion）生图提示词
 *
 * 为什么要单独一套：
 *   `imageTemplates.ts` 那套是给 GPT-Image 用的中文长句——靠语义理解驱动画面。
 *   直接搬给 NAI 等于噪声：NAI 只认英文（danbooru 标签 + 短句），中文基本被忽略，
 *   而且正面提示词有 **512 个 T5 token 的硬上限**，超了由服务端截断，
 *   表现是「后半段完全没生效」却没有任何报错。
 *
 * 所以这里做三件事：
 *   1. **标签化**：中文角色资料按词表映射成英文标签；没命中的中文一律丢弃，不占 token；
 *   2. **预算化**：基础段（画质 / 画风 / 构图）+ 角色段（外貌 / 服装 / 气质）逐段累加，
 *      合计不越过 512；超了按优先级从末段截断，而不是让服务端随便砍；
 *   3. **自动选择**：调用方按渠道 provider 选这套或 imageTemplates 那套，玩家无需设置。
 *
 * 负面提示词（uc）不计入 512，但同样要英文，见 NAI_DEFAULT_NEGATIVE。
 */

import type { PortraitStyleKey } from '@/engine/rules/image/imageTemplates'

/** NAI 正面提示词的 T5 token 硬上限 */
export const NAI_T5_TOKEN_LIMIT = 512

/**
 * 估算时的安全系数。
 * 真实的 T5 sentencepiece 分词在浏览器里跑不了，这里按字符长度近似；
 * 乘 1.08 是宁可少写两个标签，也不踩线被服务端截断——截断丢掉的是最后那段，
 * 恰好是角色特征，损失比少写两个通用词大得多。
 */
const NAI_SAFETY_RATIO = 1.08

/**
 * 估算一段英文提示词的 T5 token 数（偏保守）。
 * 依据：sentencepiece 对 ≤4 字符的常见英文词基本是 1 个 token，长词按 4 字符一段切；
 * 逗号括号这类标点常与前词合并，偶尔自成 token，按 3 个 +1 计。
 */
export function estimateT5Tokens(text: string): number {
  const raw = String(text || '').trim()
  if (!raw) return 0
  let tokens = 0
  for (const word of raw.split(/\s+/)) {
    if (!word) continue
    tokens += Math.max(1, Math.ceil(word.length / 4))
  }
  const punct = (raw.match(/[,;:!?()[\]{}]/g) || []).length
  tokens += Math.ceil(punct / 3)
  return Math.ceil(tokens * NAI_SAFETY_RATIO)
}

export interface NaiFittedPrompt {
  prompt: string
  /** 估算占用的 token 数 */
  tokens: number
  limit: number
  /** 是否因为超出预算而裁剪过（面板与日志用） */
  truncated: boolean
}

/**
 * 按顺序把标签段塞进预算。
 * 顺序即优先级：调用方把最不能少的（画质、画风、构图）放前面，把可选的（额外描述）放最后。
 * 越界时截断当前段并停止，后面的段整段丢弃——比让服务端随机砍掉尾部更可控。
 *
 * 跨段去重是必需的：画风段与角色段都会出现 `long hair`、场景段与画风段都会出现
 * `stone stairs`，重复标签不仅白占 token，NAI 里还会加权，导致某个元素被过度强调。
 */
export function fitNaiBudget(
  groups: Array<{ label: string; tags: string[] }>,
  limit: number = NAI_T5_TOKEN_LIMIT,
): NaiFittedPrompt {
  const kept: string[] = []
  const seen = new Set<string>()
  let used = 0
  let truncated = false

  for (const group of groups) {
    for (const raw of group.tags) {
      const tag = String(raw || '').trim()
      if (!tag) continue
      const key = tag.toLowerCase()
      if (seen.has(key)) continue
      const candidate = kept.concat(tag).join(', ')
      const cost = estimateT5Tokens(candidate)
      if (cost > limit) {
        truncated = true
        break
      }
      seen.add(key)
      kept.push(tag)
      used = cost
    }
    if (truncated) break
  }

  const prompt = kept.join(', ')
  return { prompt, tokens: used || estimateT5Tokens(prompt), limit, truncated }
}

// ---------- 画质与渲染域 ----------
/** 通用画质前缀：NAI 上这几条最稳，且能明显拉高完成度 */
const NAI_QUALITY_TAGS = [
  'masterpiece',
  'best quality',
  'very aesthetic',
  'absurdres',
  'highly detailed',
]

/**
 * 漫画风渲染域。
 *
 * 旧版用 `anime style + semi-realistic + subsurface scattering + rim light + DOF + soft focus`，
 * 这串其实是「写实摄影」词：一个古风/油画方向的 artist: 标签顺着 semi-realistic 就把画面
 * 带成厚涂油画，连 `1girl` 都盖不住。实拍反馈里同一角色只换画师串就变成古风男性油画。
 *
 * 现在锁死二次元漫画：clean lineart / cel shading 是硬锚点，
 * 去掉所有「真实皮肤、影视布光、大光圈景深」这类会把画往写实拉的摄影词。
 */
const NAI_RENDER_TAGS = [
  'anime style',
  'manga style',
  'clean lineart',
  'cel shading',
  'vibrant colors',
  'bright lighting',
  'detailed eyes',
  'expressive eyes',
  'sharp focus',
]

/** 竖构图半身像：对应 GPT 版的「发髻顶端至腰部以上、面部为视觉中心」 */
const NAI_PORTRAIT_FRAME_TAGS = [
  'solo',
  'upper body',
  'portrait',
  'looking at viewer',
  'headroom',
]

/** 正文插图：横构图场景，人物在环境中活动 */
const NAI_SCENE_FRAME_TAGS = [
  'scenery',
  'wide shot',
  'cinematic composition',
  'environment',
]

/**
 * 三套子画风的英文标签，与 imageTemplates 的中文子画风一一对应。
 *
 * 刻意拆成两组：
 *   core    —— 服饰体系、气韵、色调。无论角色在哪都必须保留，这是画风锚点；
 *   scenery —— 该画风的「默认舞台」。只在角色没有记录地点、或地点抽不出标签时才补，
 *              否则角色坐在现代公寓里，画风却硬塞「竹林瀑布」，画面直接跑偏。
 */
const NAI_STYLE_TAGS: Record<PortraitStyleKey, { core: string[]; scenery: string[] }> = {
  xianxia: {
    core: [
      'xianxia',
      'chinese fantasy',
      'hanfu',
      'wide sleeves',
      'sash',
      'hair ornament',
      'ethereal',
      'cool color palette',
    ],
    scenery: ['floating clouds', 'mountain', 'bamboo forest', 'waterfall', 'chinese temple', 'stone stairs'],
  },
  ancient: {
    core: [
      'historical china',
      'hanfu',
      'long sleeves',
      'hair bun',
      'hair stick',
      'warm lighting',
      'earthy color palette',
    ],
    scenery: ['courtyard', 'wooden building', 'paper lantern', 'market street'],
  },
  // 去掉 realistic / natural lighting：这两个会把漫画风往写实生活照拉，
  // 和上面的 clean lineart + cel shading 自相矛盾
  modern: {
    core: ['modern', 'contemporary', 'modern clothing', 'casual', 'everyday scene'],
    scenery: ['city street', 'glass wall', 'indoor', 'window light'],
  },
}

/**
 * 漫画风防跑偏词：不想要写实厚涂 / 油画 / 真人摄影感。
 * 这些和画师串是同一层级的对抗——画师串往古风写实拉时，uc 要从反方向拽住。
 */
const NAI_STYLE_GUARD = [
  'oil painting',
  'watercolor painting',
  'photorealistic',
  '3d render',
  'dark lighting',
  'low contrast',
]

/**
 * 默认负面提示词（uc）。uc 不计入 512 的正面预算，但仍要是英文。
 */
export const NAI_DEFAULT_NEGATIVE = [
  'lowres',
  'bad anatomy',
  'bad hands',
  'missing finger',
  'extra digits',
  'fewer digits',
  'extra limbs',
  'deformed',
  'mutated',
  'ugly',
  'duplicate',
  'long body',
  'bad proportions',
  'worst quality',
  'low quality',
  'low score',
  'blurry',
  'text',
  'watermark',
  'signature',
  'username',
  'multiple views',
].join(', ')

// ---------- 中文 → 英文标签词表 ----------
/**
 * 角色资料是中文，NAI 读不懂，只能按词表映射。
 * 只收「画面里看得见」的词（发色、发型、瞳色、体型、气质、服饰、器物、场景），
 * 不收「性格温柔」这类抽象描述——抽象词映射出来只会污染画面。
 *
 * 顺序有讲究：长的写在前面，避免「长发」被更短的词抢先命中。
 */
const CN_EN_TAGS: Array<[string, string[]]> = [
  // 发色
  ['银白', ['silver hair']],
  ['银发', ['silver hair']],
  ['白发', ['white hair']],
  ['乌黑', ['black hair']],
  ['乌发', ['black hair']],
  ['黑发', ['black hair']],
  ['金发', ['blonde hair']],
  ['红发', ['red hair']],
  ['棕发', ['brown hair']],
  ['褐发', ['brown hair']],
  ['紫发', ['purple hair']],
  ['蓝发', ['blue hair']],
  ['绿发', ['green hair']],
  ['粉发', ['pink hair']],
  ['灰发', ['grey hair']],
  ['青丝', ['black hair']],
  // 发型
  ['双马尾', ['twintails']],
  ['马尾', ['ponytail']],
  ['丸子头', ['hair bun']],
  ['发髻', ['hair bun']],
  ['盘发', ['updo']],
  ['束发', ['tied hair']],
  ['编发', ['braid']],
  ['长卷发', ['long hair', 'curly hair']],
  ['卷发', ['curly hair']],
  ['直发', ['straight hair']],
  ['长发', ['long hair']],
  ['短发', ['short hair']],
  ['披肩发', ['hair down']],
  ['刘海', ['bangs']],
  ['齐刘海', ['blunt bangs']],
  // 瞳色
  ['异色瞳', ['heterochromia']],
  ['金瞳', ['golden eyes']],
  ['红瞳', ['red eyes']],
  ['黑瞳', ['black eyes']],
  ['蓝瞳', ['blue eyes']],
  ['紫瞳', ['purple eyes']],
  ['绿瞳', ['green eyes']],
  ['琥珀色眼', ['amber eyes']],
  ['灰瞳', ['grey eyes']],
  ['银瞳', ['silver eyes']],
  // 体型
  ['娇小', ['petite']],
  ['纤细', ['slender']],
  ['高挑', ['tall']],
  ['丰满', ['curvy']],
  ['健壮', ['muscular']],
  ['魁梧', ['muscular']],
  ['匀称', ['athletic']],
  ['瘦削', ['thin']],
  ['圆润', ['plump']],
  // 肤色
  ['雪白', ['pale skin']],
  ['白皙', ['pale skin']],
  ['苍白', ['pale skin']],
  ['小麦色', ['tan skin']],
  ['古铜', ['dark skin']],
  ['黝黑', ['dark skin']],
  // 气质 / 表情
  ['清冷', ['expressionless', 'cold expression']],
  ['冷漠', ['expressionless', 'cold expression']],
  ['孤傲', ['expressionless', 'arrogant']],
  ['高傲', ['arrogant']],
  ['温婉', ['gentle expression', 'soft smile']],
  ['温柔', ['gentle expression', 'soft smile']],
  ['妩媚', ['seductive smile']],
  ['妖异', ['mysterious', 'seductive smile']],
  ['神秘', ['mysterious']],
  ['英气', ['sharp eyes']],
  ['凌厉', ['sharp eyes']],
  ['可爱', ['cute']],
  ['忧郁', ['melancholy']],
  ['慵懒', ['lazy', 'half-closed eyes']],
  ['知性', ['mature female']],
  ['端庄', ['dignified']],
  ['微笑', ['smile']],
  ['浅笑', ['light smile']],
  ['笑', ['smile']],
  // 年龄感
  ['少女', ['teenage girl']],
  ['少年', ['teenage boy']],
  ['青年', ['young adult']],
  ['中年', ['mature']],
  ['老者', ['old man']],
  ['老妇', ['old woman']],
  // 种族
  ['人族', ['human']],
  ['妖族', ['youkai']],
  ['妖', ['youkai']],
  ['魔族', ['demon']],
  ['魔', ['demon']],
  ['仙', ['immortal']],
  ['精灵', ['elf']],
  ['龙族', ['dragon']],
  ['兽人', ['kemonomimi']],
  // 特征 / 器物
  ['兽耳', ['animal ears']],
  ['猫耳', ['cat ears']],
  ['狐耳', ['fox ears']],
  ['犄角', ['horns']],
  ['尾巴', ['tail']],
  ['泪痣', ['mole under eye']],
  ['疤痕', ['scar']],
  ['面纱', ['veil']],
  ['眼镜', ['glasses']],
  ['面具', ['mask']],
  ['纹身', ['tattoo']],
  ['耳环', ['earrings']],
  ['耳坠', ['earrings']],
  ['项链', ['necklace']],
  ['玉佩', ['jade pendant']],
  ['发簪', ['hair stick']],
  ['发冠', ['hair ornament']],
  ['披帛', ['silk shawl']],
  ['道袍', ['taoist robe']],
  ['长袍', ['long robe']],
  ['广袖', ['wide sleeves']],
  ['汉服', ['hanfu']],
  ['深衣', ['hanfu']],
  ['襦裙', ['hanfu']],
  ['劲装', ['tight clothes']],
  ['铠甲', ['armor']],
  ['披风', ['cape']],
  ['斗篷', ['cloak']],
  ['风衣', ['coat']],
  ['衬衫', ['shirt']],
  ['针织', ['knitwear']],
  ['T恤', ['t-shirt']],
  ['长裙', ['long dress']],
  ['短裙', ['skirt']],
  // 场景
  ['云海', ['sea of clouds', 'mountain']],
  ['山巅', ['mountain peak']],
  ['远山', ['distant mountains']],
  ['竹林', ['bamboo forest']],
  ['瀑布', ['waterfall']],
  ['山洞', ['cave']],
  ['洞天', ['cave']],
  ['道观', ['chinese temple']],
  ['山门', ['chinese temple', 'stone stairs']],
  ['仙宫', ['palace', 'chinese architecture']],
  ['宫殿', ['palace']],
  ['庭院', ['courtyard']],
  ['回廊', ['corridor']],
  ['客栈', ['inn']],
  ['酒楼', ['tavern']],
  ['茶肆', ['tea house']],
  ['街市', ['street', 'market']],
  ['城池', ['city wall']],
  ['码头', ['dock']],
  ['书房', ['study room']],
  ['卧室', ['bedroom']],
  ['客厅', ['living room']],
  ['公寓', ['apartment']],
  ['落地窗', ['floor to ceiling window']],
  ['咖啡馆', ['cafe']],
  ['公园', ['park']],
  ['街道', ['city street']],
  ['教室', ['classroom']],
  ['雪原', ['snow field']],
  ['沙漠', ['desert']],
  ['海边', ['beach']],
  ['湖边', ['lake']],
  ['林间', ['forest']],
  // 动作
  ['站立', ['standing']],
  ['端坐', ['sitting']],
  ['坐着', ['sitting']],
  ['回眸', ['looking back']],
  ['侧脸', ['profile']],
  ['正面', ['facing viewer']],
  ['低头', ['looking down']],
  ['抬头', ['looking up']],
  ['双手背后', ['arms behind back']],
  ['抱臂', ['crossed arms']],
  ['持剑', ['holding sword']],
  ['佩剑', ['holding sword']],
  ['拔剑', ['holding sword']],
  ['长剑', ['holding sword']],
  ['握刀', ['holding weapon']],
  ['持扇', ['holding fan']],
  ['撑伞', ['holding umbrella']],
]

const ENGLISH_RATIO = 0.6

/** 判断一段文本是否已经是英文（用于放行玩家自己写的英文描述） */
function isMostlyEnglish(text: string): boolean {
  const raw = String(text || '')
  const letters = (raw.match(/[a-zA-Z]/g) || []).length
  if (!letters) return false
  return letters / raw.replace(/\s/g, '').length >= ENGLISH_RATIO
}

const dedupe = (tags: string[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of tags) {
    const key = tag.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(tag.trim())
  }
  return out
}

/**
 * 组装最终 uc：玩家自定义 + 默认画质词 + 漫画风防跑偏词 + 性别反向锚点。
 *
 * 以前玩家在渠道里填了 `low quality, blurry` 就把默认词整段替换掉，
 * 防跑偏词根本没机会生效。现在改成「追加」而不是「覆盖」。
 * 性别反向锚点按角色性别取反：女角色禁 1boy，男角色禁 1girl。
 */
export function naiNegativePrompt(custom: string, gender: string): string {
  const parts = String(custom || '')
    .split(/[,;，；\n]+/)
    .map((piece) => piece.trim())
    .filter(Boolean)
  const isMale = /男|boy|male/.test(String(gender || ''))
  const genderGuard = isMale ? ['1girl', 'female'] : ['1boy', 'male']
  return dedupe([
    ...parts,
    ...NAI_DEFAULT_NEGATIVE.split(', '),
    ...NAI_STYLE_GUARD,
    ...genderGuard,
  ]).join(', ')
}

/**
 * 把一段中英混排的描述转成英文标签。
 * - 已经是英文：按逗号 / 分号 / 换行切开原样保留（玩家自己写的英文提示词优先级最高）；
 * - 是中文：只按词表命中，没命中的部分丢弃——中文留在 NAI 提示词里既占 token 又不起作用。
 */
export function extractTags(text: string): string[] {
  const raw = String(text || '').trim()
  if (!raw) return []

  if (isMostlyEnglish(raw)) {
    return dedupe(
      raw
        .split(/[,;，；\n]+/)
        .map((piece) => piece.replace(/^[\s.。]+|[\s.。]+$/g, '').trim())
        .filter(Boolean),
    )
  }

  const hits: string[] = []
  for (const [cn, tags] of CN_EN_TAGS) {
    if (raw.includes(cn)) hits.push(...tags)
  }
  return dedupe(hits)
}

/** 性别 → 人数标签。NAI 里 `1girl` / `1boy` 是最强的主体锚点，必须显式给 */
function genderTags(gender: string): string[] {
  const text = String(gender || '').trim()
  if (!text) return ['1girl']
  if (text.includes('扶他') || text.includes('伪娘')) return ['1girl', 'futanari']
  if (text.includes('女')) return ['1girl']
  if (text.includes('男')) return ['1boy']
  return ['1girl']
}

/** 辨识度标签：性别 / 种族 / 发色 / 发型 / 瞳色，必须站到画师串前面 */
const CORE_IDENTITY_RE = /^(1girl|1boy|human|youkai|elf|demon|immortal|futanari)$|hair|bangs|eyes|twintails|ponytail|updo|braid/

/**
 * 把身份标签拆成「核心锚点」与「其余特征」。
 *
 * NAI 的 artist: 标签权重极高，实测能把 `1girl` 直接盖成古风男性。
 * 所以性别、发色、瞳色这类一眼可辨的信息必须在画师串之前出现，
 * 气质、器物、服饰这类次要特征仍留在角色段。
 */
function splitIdentityAnchor(tags: string[]): { anchor: string[]; rest: string[] } {
  const anchor: string[] = []
  const rest: string[] = []
  for (const tag of tags) {
    if (CORE_IDENTITY_RE.test(tag)) anchor.push(tag)
    else rest.push(tag)
  }
  return { anchor, rest }
}

// ---------- 三类生图的组装 ----------

export interface NaiPortraitInput {
  styleKey: PortraitStyleKey
  gender?: string
  race?: string
  /** 外貌描述（中文或英文都行，英文会被原样采用） */
  appearance?: string
  /** 图像锚点文本 */
  anchorText?: string
  /** 当前外貌状态（受伤、换装等） */
  currentLook?: string
  /** 当前所在地点 */
  location?: string
  /** 玩家在面板里填的额外描述，优先级最高、最后进预算 */
  extra?: string
  /** 渠道里配置的画师串（artist:xxx, artist:yyy），拼在画质词之后 */
  artist?: string
}

/**
 * 场景标签：角色地点能抽出标签就用它，抽不出来才回落到画风的默认舞台。
 * 两者不能叠加——角色坐在现代公寓里时再补「竹林瀑布」只会把画面拉回仙侠。
 */
function sceneryTags(styleKey: PortraitStyleKey, location: string): string[] {
  const style = NAI_STYLE_TAGS[styleKey] || NAI_STYLE_TAGS.xianxia
  const fromLocation = extractTags(location)
  return fromLocation.length ? fromLocation : style.scenery
}

/**
 * 画师串：玩家自己填的 `artist:xxx` 标签。
 * 单独抽一个解析函数，是因为它和普通描述不同——玩家粘进来的可能是
 * 「artist:a, artist:b」也可能是裸的「a, b」，还可能带换行，都要能认。
 * 已经带 `artist:` 前缀的原样保留，没带的按 NAI 习惯补上前缀。
 */
export function parseArtistTags(text: string): string[] {
  const raw = String(text || '').trim()
  if (!raw) return []
  const pieces = raw
    .split(/[,;，；\n]+/)
    .map((piece) => piece.trim())
    .filter(Boolean)
  const out: string[] = []
  for (const piece of pieces) {
    // 已经写了前缀（artist: / artist :）就原样用，避免出现 artist:artist:xxx；
    // 冒号两侧的空白要吃掉，`artist : wd` 归一成 `artist:wd`，否则标签名对不上 NAI 的词表
    out.push(/^artist\s*:/i.test(piece)
      ? `artist:${piece.replace(/^artist\s*:/i, '').trim()}`
      : `artist:${piece}`)
  }
  return dedupe(out)
}

/**
 * 肖像提示词。
 * 顺序 = 优先级：画质 → 身份锚点 → 画师串 → 漫画渲染 → 画风 → 构图 → 角色特征 → 场景 → 额外描述。
 *
 * 身份锚点必须在画师串之前：artist: 标签在 NAI 里权重极高，
 * 放它后面会被盖掉（实测同一角色换画师串能变成古风男性）。
 * 画师串仍排在内置渲染词之前，让玩家的画风选择压过默认漫画风。
 */
export function buildNaiPortraitPrompt(input: NaiPortraitInput): NaiFittedPrompt {
  const styleKey: PortraitStyleKey = input.styleKey || 'xianxia'
  const style = NAI_STYLE_TAGS[styleKey] || NAI_STYLE_TAGS.xianxia

  const { anchor, rest: identityRest } = splitIdentityAnchor(dedupe([
    ...genderTags(String(input.gender || '')),
    ...extractTags(String(input.race || '')),
    ...extractTags(String(input.anchorText || '')),
    ...extractTags(String(input.appearance || '')),
  ]))

  // 当前状态只取「换了什么」这类可见变化，避免把剧情里的临时伤势反复写进去
  const stateTags = extractTags(String(input.currentLook || ''))
  const sceneTags = sceneryTags(styleKey, String(input.location || ''))
  const extraTags = extractTags(String(input.extra || ''))

  return fitNaiBudget([
    { label: '画质', tags: NAI_QUALITY_TAGS },
    { label: '身份锚点', tags: anchor },
    { label: '画师串', tags: parseArtistTags(String(input.artist || '')) },
    { label: '渲染', tags: NAI_RENDER_TAGS },
    { label: '画风', tags: style.core },
    { label: '构图', tags: NAI_PORTRAIT_FRAME_TAGS },
    { label: '角色', tags: identityRest },
    { label: '当前状态', tags: stateTags },
    { label: '场景', tags: sceneTags },
    { label: '额外描述', tags: extraTags },
  ])
}

export interface NaiSceneInput {
  styleKey: PortraitStyleKey
  /** 本回合正文（中文）。只用来抽可见元素，正文本身不进提示词 */
  narrative?: string
  anchorText?: string
  location?: string
  gender?: string
  characterName?: string
  extra?: string
  /** 渠道里配置的画师串 */
  artist?: string
}

/**
 * 正文插图提示词。
 *
 * 与肖像的区别：构图换成场景（`scenery` + `wide shot`），
 * 并且从正文里抽动作 / 场景 / 人物特征标签——中文长句对 NAI 无效，抽成标签才有用。
 */
export function buildNaiScenePrompt(input: NaiSceneInput): NaiFittedPrompt {
  const styleKey: PortraitStyleKey = input.styleKey || 'xianxia'
  const style = NAI_STYLE_TAGS[styleKey] || NAI_STYLE_TAGS.xianxia

  const { anchor, rest: identityRest } = splitIdentityAnchor(dedupe([
    ...genderTags(String(input.gender || '')),
    ...extractTags(String(input.anchorText || '')),
  ]))

  const narrativeTags = extractTags(String(input.narrative || ''))
  // 正文里常常已经写了场景（山门、街市、客栈），优先用正文与地点，没有才回落到画风默认舞台
  const sceneTags = sceneryTags(styleKey, [String(input.location || ''), String(input.narrative || '')].join(' '))
  const extraTags = extractTags(String(input.extra || ''))

  return fitNaiBudget([
    { label: '画质', tags: NAI_QUALITY_TAGS },
    { label: '身份锚点', tags: anchor },
    { label: '画师串', tags: parseArtistTags(String(input.artist || '')) },
    { label: '渲染', tags: NAI_RENDER_TAGS },
    { label: '画风', tags: style.core },
    { label: '构图', tags: NAI_SCENE_FRAME_TAGS },
    { label: '角色', tags: identityRest },
    { label: '场景', tags: sceneTags },
    { label: '正文要素', tags: narrativeTags },
    { label: '额外描述', tags: extraTags },
  ])
}

/** 部位特写的英文标签 */
const NAI_PART_TAGS: Record<string, { frame: string[]; organ: string[] }> = {
  胸部: {
    frame: ['close-up', 'breasts', 'cleavage', 'no head', 'upper body'],
    organ: ['large breasts', 'nipples', 'areolae', 'nude'],
  },
  小穴: {
    frame: ['close-up', 'lower body', 'pussy', 'no head', 'spread legs'],
    organ: ['pussy', 'labia', 'clitoris', 'wet'],
  },
  肉棒: {
    frame: ['close-up', 'lower body', 'penis', 'no head'],
    organ: ['penis', 'glans', 'testicles', 'erection'],
  },
  菊花: {
    frame: ['close-up', 'from behind', 'ass', 'no head'],
    organ: ['anus', 'anal', 'ass', 'spread ass'],
  },
}

export interface NaiPartInput {
  part: string
  gender?: string
  styleKey: PortraitStyleKey
  appearance?: string
  anchorText?: string
  description?: string
  /** 渠道里配置的画师串 */
  artist?: string
}

/**
 * 部位特写提示词。
 * 成人向内容在 NAI 上靠标签最稳；中文描述同样只做词表抽取。
 */
export function buildNaiPartPrompt(input: NaiPartInput): NaiFittedPrompt {
  const styleKey: PortraitStyleKey = input.styleKey || 'xianxia'
  const style = NAI_STYLE_TAGS[styleKey] || NAI_STYLE_TAGS.xianxia
  const part = NAI_PART_TAGS[String(input.part || '')] || NAI_PART_TAGS['胸部']

  const { anchor, rest: identityRest } = splitIdentityAnchor(dedupe([
    ...genderTags(String(input.gender || '')),
    ...extractTags(String(input.anchorText || '')),
    ...extractTags(String(input.appearance || '')),
  ]))
  const detailTags = extractTags(String(input.description || ''))

  return fitNaiBudget([
    { label: '画质', tags: NAI_QUALITY_TAGS },
    { label: '身份锚点', tags: anchor },
    { label: '画师串', tags: parseArtistTags(String(input.artist || '')) },
    { label: '渲染', tags: NAI_RENDER_TAGS },
    { label: '画风', tags: style.core },
    { label: '构图', tags: part.frame },
    { label: '部位', tags: part.organ },
    { label: '角色', tags: identityRest },
    { label: '细节', tags: detailTags },
  ])
}

/** 面板与日志用：一句话说明这套提示词的预算占用 */
export function describeNaiBudget(fitted: NaiFittedPrompt): string {
  const tail = fitted.truncated ? '，已按优先级裁剪' : ''
  return `NAI 英文标签 · ${fitted.tokens}/${fitted.limit} T5 token${tail}`
}

/**
 * 固定开销基线：完全没有角色 / 场景描述时，画质 + 渲染 + 画风 + 默认场景 + 构图占用的 token。
 * 设置面板用它告诉玩家「512 里还剩多少额度留给角色描述」。
 *
 * 直接复用 portrait builder，而不是在面板里另抄一份标签字符串——两份字符串一定会漂移，
 * 到时候面板显示 60、实际占 90，玩家算出来的额度就是错的。
 */
export function estimateNaiBaseline(styleKey: PortraitStyleKey = 'xianxia'): number {
  return buildNaiPortraitPrompt({ styleKey }).tokens
}
