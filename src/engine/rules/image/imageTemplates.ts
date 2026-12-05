/**
 * 肖像生图模板
 *
 * 结构分两层：
 *   1. 主模板：通用画风与画质规范，含 ${变量} 占位，生成时按角色资料填充
 *   2. 子画风：仙侠 / 古代 / 现代 三选一，各自给出服装、发型、背景、气质的差异
 *
 * 「模板名称 + 提示词」都由用户在「生图管理 → 生图模板」里自行填写，
 * 存 localStorage：体积小，跨存档共享，随便携目录迁移。
 */

export type PortraitStyleKey = 'xianxia' | 'ancient' | 'modern'

export interface ImageTemplate {
  /** 模板名称，仅用于面板辨认 */
  name: string
  /** 提示词正文 */
  prompt: string
}

export interface PortraitStyleTemplate extends ImageTemplate {
  key: PortraitStyleKey
}

export interface PortraitTemplateSet {
  /** 主模板（含 ${变量}） */
  template: ImageTemplate
  /** 三种子画风 */
  styles: Record<PortraitStyleKey, PortraitStyleTemplate>
  /** 默认画风 */
  active: PortraitStyleKey
}

export const PORTRAIT_STYLE_OPTIONS: Array<{ key: PortraitStyleKey; label: string; hint: string }> = [
  { key: 'xianxia', label: '仙侠', hint: '修真古风：长袍披帛、云雾仙宫' },
  { key: 'ancient', label: '古代', hint: '写实古装：交领深衣、庭院檐灯' },
  { key: 'modern', label: '现代', hint: '都市日常：T恤风衣、落地窗街景' },
]

// v7：主模板新增【背景与场景】段（与所在地点联动、冲突时以子画风为准）、构图补头顶留白防裁切，旧缓存自动作废
const STORAGE_KEY = 'huanjie_portrait_templates_v7'

/** 主模板：通用规范（渲染 / 面容 / 材质 / 构图 / 光影 / 防伪），世界观与服饰交给子画风 */
const DEFAULT_TEMPLATE_PROMPT = `【请生成一张单人半身角色肖像，画面主体是\${subject_type}，性别为\${gender}】
【渲染域锁定】
顶级3D动画电影剧照（Top-tier 3D Animation Screencap / UE5 影视级CG）。
兼具二次元的干净纯粹与次世代3D的物理光影。
真实人体比例与自然面部骨骼 + 动画电影角色设计 + 高完成度3D渲染。
非真人摄影，非2.5D厚涂插画，非西方3A混血冷硬风。
【面容原则】
严格还原\${appearance}与\${appearance_details}设定的原有五官、眼型与比例，
严禁擅自放大眼睛、改变妆容或削弱辨识度。
仅以最高级别3D建模材质呈现，保留独特气质。
角色间必须存在明显差异：脸型结构、眉眼比例、眼神、鼻型唇形、气质、年龄阶段感各不相同，
不得只换发型服装。可为清冷孤傲／成熟知性／温婉柔和／英气凌厉／妖异神秘／端庄贵气／慵懒随性／危险魅惑等不同方向，
即使非标准美女也须具备高级角色设计感。
禁止：统一AI美女模板脸、同脸、偶像脸公式（小脸+大眼+高鼻梁）。
【材质】
皮肤：顶级次表面散射（SSS），如羊脂玉般白皙通透、柔和平滑无瑕。
禁止真人毛孔、粗糙感、锐化噪点、摄影瑕疵、手机照片感、塑料脸、网红美颜感。
眼眸：高质量3D水晶材质球，清澈水润，强环境高光，明亮有情绪有神采。
头发：顶级3D毛发系统，发束结构自然、根根分明、层次清晰、发根方向合理，丝绸般3D高光，自然重量感与轻微动态。禁止黑色硬块、低质贴图、油亮塑料感、杂乱线团。发型以\${hair_style}为准。
服装：以\${attire}为准，细腻PBR物理渲染，层次分明，材质可辨（布料／皮革／金属／玉石／薄纱／特殊纤维），形制与美学遵循开头子画风的世界观设定，精致、内敛，有质感，遵循“少即是多”原则，避免堆砌金属、宝石、流苏和复杂纹饰，突出真实服装结构。
薄纱具真实透光度，金属玉石精细锐利。细节精致但不堆砌。
【人物设定】
体态参考\${figure}，姿态参考\${action}。
\${portrait_prompt}
【背景与场景】
背景须交代角色所处的世界与生活气息，与人物融为一体，不得留白成影棚照。
取景依据：主景一律取开头子画风的场景体系（建筑形制、招牌、器物、光线都由子画风决定）；角色当前所在地点 \${location} 只用来确定空间关系与视角（如门前、街边、室内、水畔、高处、窗边），不得照搬地点原文中的建筑物；地点未记录时仅按子画风取景。
空间分层：前景（少量虚化的遮挡物或空气感）／中景（人物与环境的交接）／远景（能说明时代与身份的标志物），纵深清晰。
背景亮度低于人物一档，细节做减法，只保留必要的环境符号；禁止杂乱堆砌与喧宾夺主。
人物头部上方须留出干净空间，发髻、发冠、头顶轮廓完整可见，背景景物不得贴死或穿过头部边缘。
禁止：纯白／纯灰／纯色的摄影棚幕布、无环境信息的空白背景、大块招牌文字正对镜头、与子画风世界观冲突的杂糅元素。
【构图】
竖构图半身肖像（画面比例约 2:3）：从发髻顶端至腰部以上完整入画，面部为视觉中心。
头顶上方须留出一掌宽的空隙，发髻、发冠与头顶轮廓不得被画框裁切。
须清晰表现眉眼、鼻梁、唇线、发型、颈部、衣领、肩部与服装材质。
姿态自然从容，具角色故事感。禁止证件照感、真人写真摆拍感。
【光影】
影视级3D布光（Cinematic Lighting）+ 柔和全局光照（GI）。
人物边缘（发梢、肩部）必须有强烈唯美的轮廓光／逆光（Rim Light / Backlight）以强化三维体积感与画面氛围。
主光柔和自然，面部受光真实；阴影干净、温暖、有层次，通透不脏。
物理相机大光圈景深（DOF）柔化背景，不抢主体，保留环境氛围可辨识度。
整体清透明亮、纤尘不染、空间层次分明。
【防伪】
细节须来自高精度3D材质贴图与柔和GI，严禁粗暴过度锐化。
皮肤与纯色布料处绝不出现鳞片状、结晶状、马赛克网格纹理或假细节假纹理。`

/**
 * 三种子画风：只负责「世界观 + 服饰体系 + 场景 + 气韵」，
 * 主模板里的修仙/仙气/古典等字样已全部抽到这里，切到古代或现代时不会互相打架。
 */
const DEFAULT_STYLE_PROMPTS: Record<PortraitStyleKey, string> = {
  xianxia: `【子画风 · 仙侠】东方仙侠修真世界，飘逸仙气，冷调通透。
服饰：中国古典仙侠体系——交领长袍或广袖道袍，配披帛、束腰玉带、玉佩、发冠与流苏，材质以丝绸、薄纱、云锦为主，纹样克制，只取云纹、暗纹或灵纹。
发式：古风束发、半披或高马尾，可用玉簪、银冠、发带。
环境：以仙家地界为舞台——道观、山门石阶、云海、远山叠嶂、竹林、飞瀑、洞天石室、仙宫飞檐、松庭月色；室外开阔，云雾与天光拉开纵深；轮廓光带仙气灵韵，清冷出尘。
改写条款：角色资料里的服饰、器物、场景措辞如属现代设定，一律改写为本画风的仙侠装束（外套→广袖长袍，衬衫→中衣，配饰→玉佩玉簪）；地点属现代场景时同步改写（城市／公寓／街道→山门、道观、竹林石阶、云海山巅），只保留五官、发型、体型与气质。
禁止：现代都市元素、室内书房、市井暖光、世俗生活场景。`,
  ancient: `【子画风 · 古代】中国古代世俗朝代，写实向古装，整体偏暖调写实。
服饰：中国古典服饰体系——交领右衽深衣、襦裙或圆领袍，配束带、革带、香囊、发簪，材质以麻、棉、绢为主，配色沉稳，取黛青、赭石、月白或暗红。
发式：束发冠、双环髻或垂髻。
环境：以世俗人间为舞台——青山流水、城池城门、街市客栈、酒楼茶肆、庭院回廊、屏风窗棂、檐角灯笼、驿道码头；室内近景可用烛火与窗纸透光；暖调写实，不带仙灵光效。
改写条款：角色资料里的服饰、器物、场景措辞如属仙侠或现代设定，一律改写为本画风的朝代写实装束（道袍→交领深衣，法器→玉佩或木牌），去掉法术与灵光；地点属仙侠或现代场景时同步改写（仙宫云海、山门石阶→城池、街市、客栈、庭院；现代都市→街市客栈民居），只保留五官、发型、体型与气质。
禁止：云海、仙宫、雪山冰原、灵气粒子、法术特效、仙侠飘逸感。`,
  modern: `【子画风 · 现代｜当代都市，严禁古装】现代都市日常，写实向生活质感，干净的现代光感。
服饰：现代日常与机能感叠穿——T恤、针织长袖内搭，外搭风衣、夹克或衬衫，可搭配帽子、耳环（仅女性）、项链、皮质或帆布包带；按季节调整厚薄（1-3月春、4-6月夏、7-9月秋、10-12月冬），材质需有区分度：棉质哑光柔软、风衣斜纹或尼龙挺括、针织微弹肌理、金属配饰自然光泽。
发式：现代自然发型，可扎可散，整洁有生活感。
环境：以当代都市与生活空间为舞台——城市街道、高楼玻璃幕墙、公园草地、咖啡馆、公寓客厅、落地窗与窗帘、沙发、书桌、床铺；室内以窗光与灯光为源，室外以天光与街灯为源；克制不炫。
改写条款：角色资料里的服饰、器物、场景措辞如属古装或仙侠设定，一律改写为对应的现代都市装束——白衣长袍→白衬衫或白色针织，道袍宽袖→风衣或夹克，腰带→皮带，长剑等法器→长柄伞或直接不出现，发冠玉簪→现代发饰或去掉；地点属古装或仙侠场景时同步改写（仙宫云海、道观山门、石阶牌坊→城市街道、地铁口、公园、公寓室内；客栈城池→咖啡馆、商厦、住宅），只保留五官、发型、体型与气质。
禁止：古装、汉服、仙侠法器、法术特效、仙气灵光、粒子风暴、霓虹赛博风。`,
}

/** 出厂默认模板 */
export const DEFAULT_PORTRAIT_TEMPLATES: PortraitTemplateSet = {
  template: { name: '半身肖像 · 干净拟真动画CG风', prompt: DEFAULT_TEMPLATE_PROMPT },
  styles: {
    xianxia: { key: 'xianxia', name: '仙侠 · 修真古风', prompt: DEFAULT_STYLE_PROMPTS.xianxia },
    ancient: { key: 'ancient', name: '古代 · 写实古装', prompt: DEFAULT_STYLE_PROMPTS.ancient },
    modern: { key: 'modern', name: '现代 · 都市日常', prompt: DEFAULT_STYLE_PROMPTS.modern },
  },
  active: 'xianxia',
}

const asText = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim() ? value : fallback

const normalizeStyle = (
  raw: any,
  key: PortraitStyleKey,
): PortraitStyleTemplate => ({
  key,
  name: asText(raw?.name, DEFAULT_PORTRAIT_TEMPLATES.styles[key].name),
  prompt: asText(raw?.prompt, DEFAULT_PORTRAIT_TEMPLATES.styles[key].prompt),
})

/** 读取模板（缺字段用默认值补齐，坏数据不抛错） */
export function loadPortraitTemplates(): PortraitTemplateSet {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return structuredClone(DEFAULT_PORTRAIT_TEMPLATES)
    const parsed = JSON.parse(raw)
    const active: PortraitStyleKey =
      parsed?.active === 'ancient' || parsed?.active === 'modern' || parsed?.active === 'xianxia'
        ? parsed.active
        : DEFAULT_PORTRAIT_TEMPLATES.active
    return {
      template: {
        name: asText(parsed?.template?.name, DEFAULT_PORTRAIT_TEMPLATES.template.name),
        prompt: asText(parsed?.template?.prompt, DEFAULT_PORTRAIT_TEMPLATES.template.prompt),
      },
      styles: {
        xianxia: normalizeStyle(parsed?.styles?.xianxia, 'xianxia'),
        ancient: normalizeStyle(parsed?.styles?.ancient, 'ancient'),
        modern: normalizeStyle(parsed?.styles?.modern, 'modern'),
      },
      active,
    }
  } catch {
    return structuredClone(DEFAULT_PORTRAIT_TEMPLATES)
  }
}

/**
 * 三类生图共用的画风提示词。
 *
 * 肖像主模板、正文插图、隐私特写都从这里取同一份子画风文字，
 * 玩家在「生图管理 → 生图模板」里改一次，三处一起变，画风才不会打架。
 */
export function imageStylePrompt(styleKey: PortraitStyleKey): string {
  const templates = loadPortraitTemplates()
  const style = templates.styles[styleKey] || templates.styles[templates.active] || templates.styles.xianxia
  return String(style?.prompt || '').trim()
}

export function savePortraitTemplates(set: PortraitTemplateSet): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(set))
  } catch (err) {
    console.warn('[生图模板] 保存失败', err)
  }
}

/** 恢复某一类为出厂默认（用于面板上的「恢复默认」按钮） */
export function defaultPortraitTemplate(): ImageTemplate {
  return structuredClone(DEFAULT_PORTRAIT_TEMPLATES.template)
}

export function defaultPortraitStyle(key: PortraitStyleKey): PortraitStyleTemplate {
  return structuredClone(DEFAULT_PORTRAIT_TEMPLATES.styles[key])
}

/** 主模板里可用的变量，用于面板上的说明 */
export const PORTRAIT_VARIABLES: Array<{ key: string; desc: string }> = [
  { key: '${subject_type}', desc: '主体身份（如：人族修士 / 妖族少女）' },
  { key: '${gender}', desc: '性别' },
  { key: '${figure}', desc: '体态' },
  { key: '${appearance}', desc: '面容轮廓、表情与气质' },
  { key: '${appearance_details}', desc: '五官细节与角色辨识点' },
  { key: '${hair_style}', desc: '发型' },
  { key: '${attire}', desc: '服装' },
  { key: '${action}', desc: '姿态动作' },
  { key: '${location}', desc: '当前所在地点（决定背景环境取景）' },
  { key: '${portrait_prompt}', desc: '本次生成填写的额外画像提示（最高优先级）' },
]

export interface PortraitVariables {
  subject_type?: string
  gender?: string
  figure?: string
  appearance?: string
  appearance_details?: string
  hair_style?: string
  attire?: string
  action?: string
  location?: string
  portrait_prompt?: string
}

/** 把 ${变量} 替换成实际内容；未提供的变量替换为空串，不会把占位符发给接口 */
export function fillPortraitTemplate(text: string, vars: PortraitVariables): string {
  const filled = String(text || '').replace(/\$\{\s*([a-zA-Z_]+)\s*\}/g, (_match, key: string) => {
    const value = (vars as Record<string, unknown>)[key]
    return value === undefined || value === null ? '' : String(value).trim()
  })
  return filled
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 组合最终提示词：子画风 + 主模板（填变量）。
 * 子画风放在最前面，模型对开头的风格锚点更敏感，三种画风区分度更高。
 */
export function composePortraitPrompt(
  vars: PortraitVariables,
  styleKey: PortraitStyleKey,
  templates: PortraitTemplateSet = loadPortraitTemplates(),
): string {
  const style = templates.styles[styleKey] || templates.styles[templates.active] || templates.styles.xianxia
  const body = fillPortraitTemplate(templates.template.prompt, vars)
  const styleClause = String(style?.prompt || '').trim()
  return [styleClause, body].filter(Boolean).join('\n\n')
}
