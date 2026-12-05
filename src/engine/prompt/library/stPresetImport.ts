/**
 * SillyTavern 预设（OpenAI preset）解析与适配
 *
 * 处理的对象形如 Meowssiah 这类 ST 预设：
 *   { temperature..., prompts: [{identifier,name,content,role,marker,...}],
 *     prompt_order: [{character_id:100000, order:[{identifier,enabled}]}],
 *     extensions: {...} }
 *
 * 幻界的提示词体系是固定键（defaultPrompts），ST 预设是自由条目，
 * 两者不能整体互换。这里做的是「条目级搬运」：
 *   - 把纯自然语言指令（文风 / 行为 / 规则类）挑出来合并进幻界条目
 *   - 把类脑插件标记、ST 注入点、开场引导对话识别出来并说明原因
 */

// 条目顺序与生效表必须与运行时管线共用一份判定，否则「面板显示的样子」
// 与「实际发出去的提示词」会不一致。类脑控制标记的剥离同理，两边共用一份实现。
import { pickPromptOrder, stripCatGodMarkers } from '@/engine/prompt/library/presetPipeline'

export interface StPresetEntry {
  identifier: string
  name: string
  role: string
  content: string
  /** ST 里用户是否启用（prompt_order；缺失时按有内容算启用） */
  enabled: boolean
  /** 是否建议搬进幻界 */
  importable: boolean
  /** 不建议导入的原因（importable=false 时给出） */
  reason?: string
  /** 内容里含未识别的 ST 宏，导入时保留原文 */
  unknownMacros: string[]
  /** 含宏条目在解析时被静态替换掉的宏（无宏条目为空 = 逐字保留） */
  macrosReplaced: string[]
  /**
   * [本地改造] 含宏条目的原文。
   * 静态替换后的 content 只用于「看」，真正注入时优先用 rawContent，
   * 由 presetMacros 在每回合运行时渲染 —— 否则 {{getvar}} 读不到值、
   * {{if}} 会误判成假把整段删掉。
   */
  rawContent?: string
  chars: number
}

export interface StPresetParseResult {
  ok: boolean
  message: string
  entries: StPresetEntry[]
  meta: {
    model?: string
    temperature?: number
    source: 'st_preset'
  }
}

/** 幻界没有 ST 宏引擎，导入时做静态替换，让文本在游戏里读起来通顺。
 *  返回被替换掉的宏清单，UI 上如实标注（用户要求：无宏条目一字不动，含宏条目明示改动）。 */
function sanitizeContent(raw: string): { text: string; unknownMacros: string[]; replacedMacros: string[] } {
  let text = raw
  const replacedMacros: string[] = []

  // {{// 注释}} 与独占一行的 {{// ...}}：整块删除（ST 注释不参与发送）
  if (/\{\{\/\//.test(text)) replacedMacros.push('{{// 注释}}')
  text = text.replace(/\{\{\/\/[\s\S]*?\}\}/g, '')
  // {{trim}} / {{whitespace}} 等无副作用宏
  if (/\{\{\s*(trim|whitespace|noop)\s*\}\}/.test(text)) replacedMacros.push('{{trim}}')
  text = text.replace(/\{\{\s*(trim|whitespace|noop)\s*\}\}/g, '')

  // {{random:a,b,c}} → 取第一项（导入时固定，不再随机）
  if (/\{\{\s*random\s*:/i.test(text)) replacedMacros.push('{{random:…}}')
  text = text.replace(/\{\{\s*random\s*:([^}]*)\}\}/gi, (_m, list: string) => {
    const first = String(list).split(/::|,,|,/).map((s) => s.trim()).filter(Boolean)[0]
    return first ?? ''
  })
  // {{pick:...}} 同上
  if (/\{\{\s*pick\s*:/i.test(text)) replacedMacros.push('{{pick:…}}')
  text = text.replace(/\{\{\s*pick\s*:([^}]*)\}\}/gi, (_m, list: string) => {
    const first = String(list).split(/::|,,|,/).map((s) => s.trim()).filter(Boolean)[0]
    return first ?? ''
  })

  // 人称宏：{{user}} = 玩家角色，{{char}} = 扮演方。幻界没有角色卡概念，
  // 用泛称替换，避免留下未展开的宏文本被模型模仿。
  if (/\{\{\s*user\s*\}\}/i.test(text)) replacedMacros.push('{{user}}→主角')
  if (/\{\{\s*char\s*\}\}/i.test(text)) replacedMacros.push('{{char}}→角色')
  text = text.replace(/\{\{\s*user\s*\}\}/gi, '主角')
  text = text.replace(/\{\{\s*char\s*\}\}/gi, '角色')

  // 剩余宏都属于未识别，原样保留并上报，由用户决定去留
  const unknownMacros = [...new Set(text.match(/\{\{[^}]*\}\}/g) || [])]

  // 清理宏删除后留下的残渣：只含大括号的孤立行（多行 {{// 注释}} 删除后常见）
  text = text.replace(/^[{}\s]+$/gm, '')
  // 清理空行堆叠
  text = text.replace(/\n{3,}/g, '\n\n').trim()
  return { text, unknownMacros, replacedMacros }
}

/** 类脑（CatGodML）等 ST 插件的专有控制标记，幻界没有解析器 */
const PLUGIN_MARKER_PATTERNS: Array<[RegExp, string]> = [
  [/<\|(sep|merge)\|>/, 'ST 分词标记（<|sep|>/<|merge|>），幻界不处理'],
  [/^\s*\{[\s\S]*"ChatSquash"[\s\S]*\}\s*$/, '类脑 SPreset 插件配置（JSON），与提示词无关'],
  [/^\s*\{\s*"version"\s*:\s*"[^"]+"\s*,\s*"id"\s*:\s*\d+\s*\}\s*$/, '预设版本信息（JSON），不是提示词'],
]

/**
 * 剥掉类脑「小猫之神·神域控制台」的控制标记 `<<<|catgodml|…>>>`（实现见 presetPipeline，
 * 面板与运行时共用同一份）。这些标记是控制台的菜单分组 / 步骤注册，没有语义，
 * 预设作者也写明「发送前请在 Stage 1 里剥掉」。
 * 2.1.7 版几乎每条规则前面都挂了一行 `menu:分组:名称`，旧逻辑一见到标记就整条判
 * 「无法解析」——38 条启用条目里 37 条被挡在门外，导入了等于没导。
 */

/**
 * [本地适配] 浪潮等预设的规则条目结构：
 *
 *   {{setvar::wave_rule_independent_regard::<independent_regard>
 *   正文……
 *   </independent_regard>}}
 *   {{setvar::wave_check_independent_regard::检查句……}}
 *
 * 一条里通常并排两三个 setvar（规则正文 + 自检句 + 档位配置），靠 ST 变量引擎
 * 在 `{{getvar::…}}` 处回填。幻界没有变量引擎，直接导入会得到一堆
 * {{setvar::…}} 字面量，模型会把它们当成要模仿的文本。
 *
 * 这里只做「拆壳」：丢掉变量名外壳与 <占位标签>，保留壳里的正文，一字不改。
 * 必须逐条扫描而不是用一条正则整体匹配 —— 一条内容里有多组 setvar，
 * 贪婪正则会把中间的 `}}` 和第二个 `{{setvar` 一起吞进正文。
 */
/**
 * 找 `{{setvar::name::body}}` 的闭合 `}}`，跳过 body 里嵌套的宏。
 *
 * [本地改造] 旧实现直接 `indexOf('}}', bodyStart)`，只要正文里出现 `{{user}}`
 * 这类嵌套宏，就会把宏自己的 `}}` 当成 setvar 的闭合符：
 * body 被截成 `{{user`，剩下的「提及时…」留在正文，末尾再多出一个孤立的 `}}`。
 * 浪潮「日系西幻」那条就是这样被弄坏的（原文是「非设定或{{user}}提及时」）。
 * 这里按嵌套深度扫描，只有深度为 0 的 `}}` 才算外层闭合。
 */
function findSetvarClose(text: string, from: number): number {
  let depth = 0
  for (let i = from; i < text.length - 1; i++) {
    const c = text[i]
    const n = text[i + 1]
    if (c === '{' && n === '{') {
      depth++
      i++
      continue
    }
    if (c === '}' && n === '}') {
      if (depth === 0) return i
      depth--
      i++
    }
  }
  return -1
}

function stripStVarWrappers(raw: string): { text: string; emptyVars: number; totalVars: number } {
  let text = raw
  let emptyVars = 0
  let totalVars = 0
  // 上界只是防死循环；浪潮单条最多几十个 setvar
  for (let guard = 0; guard < 600; guard++) {
    const start = text.search(/\{\{\s*setvar\s*::/i)
    if (start === -1) break
    const firstSep = text.indexOf('::', start)
    if (firstSep === -1) break
    const nameSep = text.indexOf('::', firstSep + 2)
    if (nameSep === -1) break
    const varName = text.slice(firstSep + 2, nameSep).trim()
    const bodyStart = nameSep + 2
    // 跳过嵌套宏自己的 }}，否则正文里的 {{user}} / {{getvar::x}} 会把 body 截断
    const close = findSetvarClose(text, bodyStart)
    const bodyEnd = close === -1 ? text.length : close
    const rawBody = text.slice(bodyStart, bodyEnd)
    totalVars++

    let body: string
    if (!rawBody.trim()) {
      // {{setvar::x::}} = 把变量清空，本身没有正文
      emptyVars++
      body = ''
    } else if (/mode|flag|switch|toggle/i.test(varName) && rawBody.trim().length <= 4) {
      // {{setvar::wave_mode_xxx::关}} = 模式开关，值只是「开/关」，不是给模型的文本
      body = ''
    } else {
      body = unwrapPlaceholderTag(rawBody)
    }
    text = text.slice(0, start) + body + text.slice(close === -1 ? text.length : close + 2)
  }
  return { text, emptyVars, totalVars }
}

/** 去掉 setvar 内容外层的占位标签：<independent_regard>正文</independent_regard> */
function unwrapPlaceholderTag(body: string): string {
  const paired = body.match(/^\s*<([a-z_][a-z0-9_-]*)>\s*([\s\S]*?)\s*<\/\1>\s*$/i)
  if (paired) return paired[2]
  // 少数条目只有开标签（结尾被裁掉），单独去开标签
  return body.replace(/^\s*<[a-z_][a-z0-9_-]*>\s*/i, '')
}

/**
 * 整条被一个 XML 标签包住（<wave_identity>…</wave_identity> / <wave_license>…）。
 * 项目按段落直接拼提示词，不认这类外框，留着只会被模型当成需要模仿的标签。
 * 只处理「成对包裹整条」的情况，正文里的局部标签一律不动。
 */
function unwrapWholeTag(text: string): string {
  const m = text.match(/^\s*<([a-z_][a-z0-9_-]*)>\s*([\s\S]*?)\s*<\/\1>\s*$/i)
  return m ? m[2] : text
}

/**
 * Meowssiah 2.0.0（独立前端版）在独立前端上的默认启用表（43 条，逐条对照前端截图）。
 * 预设 JSON 的 prompt_order 只存了 20 条启用，与独立前端实际默认不符 —— 独立前端
 * 把结构条目（空占位 / XML 包装 / 开场对话 / getvar 注入）全部视为启用，以此为准。
 * 命中 __standalone_notes.source 含 Meowssiah 的预设时按本表覆盖默认勾选。
 */
const MORTAL_DEFAULT_ON_NAMES = new Set([
  '（不要关）token重定义+初始化',
  '（必看）免责声明',
  '用户角色',
  '（不要关）召唤术',
  'Persona Description',
  '别关',
  'World Info (before)',
  '🐉NPC与世界逻辑',
  '🐉角色逻辑（青竹移植）',
  '🌹多角色共存协议',
  '🎭 NPC自主议程协议（压缩）',
  '🧘修士道心',
  'char',
  'Char Description',
  'Char Personality',
  '/char',
  'Scenario',
  'World Info (after)',
  '（不要关）上下文构造-衔接',
  'Chat Examples',
  'Chat History',
  '独立前端｜游戏数据注入',
  '🧠角色认知防火墙',
  '🧭关系称谓校准（青竹移植）',
  '🌸防抢话（青竹规则移植）',
  '独立前端｜当前玩家输入',
  '继续游戏',
  '----角色控制----',
  '😸情绪别太激烈',
  '😸活人感加强',
  '----涩涩内容----',
  '❤️防发情',
  '❤️nsfw风格|正常',
  '❤️ASMR对话',
  '----文风要求----',
  '📝文风（选一）丨s喵特调一',
  '📝人称控制',
  '📝字数要求',
  '----额外设定----',
  '🧪历史回顾',
  '----格式要求----',
  '📏<content>标签（可改）',
  '独立前端｜正文运行协议',
])

function isMortalStandalonePreset(raw: Record<string, any>): boolean {
  const src = raw?.__standalone_notes?.source
  return typeof src === 'string' && /meowssiah/i.test(src)
}

function classifyEntry(
  p: Record<string, any>,
  enabledById: Map<string, boolean>,
  overrideIds: Set<string> | null,
  hasOrder: boolean
): StPresetEntry {
  const rawContent = typeof p.content === 'string' ? p.content : ''
  const name = String(p.name ?? p.identifier ?? '').trim()
  const identifier = String(p.identifier ?? name)
  // 有 prompt_order 时，未列入的条目酒馆同样不发送（多为预设自带的 JSON 配置条目），
  // 不能再按「有内容就算开」处理，否则配置串会被当规则塞进提示词。
  const enabled = overrideIds
    ? overrideIds.has(identifier)
    : (enabledById.get(identifier) ?? (!hasOrder && rawContent.trim().length > 0))

  const base = {
    identifier,
    name,
    role: String(p.role ?? 'system'),
    enabled,
    chars: rawContent.length
  }

  // ST 注入点（marker 条目），内容由 ST 从角色卡/世界书生成，幻界无对应机制
  if (p.marker === true) {
    return { ...base, content: '', importable: false, reason: 'SillyTavern 注入点（角色卡/世界书占位），无实际内容', unknownMacros: [], macrosReplaced: [] }
  }

  // [本地适配] 先剥类脑控制标记，再拆 {{setvar::…}} 外壳，取出真正的规则正文（预览用）
  const rawStripped = stripCatGodMarkers(rawContent)
  const catgodStripped = rawStripped !== rawContent
  const { text: shelled, emptyVars } = stripStVarWrappers(rawStripped)
  const content = unwrapWholeTag(shelled)
  const wrapped = content !== rawStripped
  // 注入时优先用它：原文带着 setvar 外壳，交给运行时宏引擎才还原得出变量流
  const original = stripCatGodMarkers(String(p.content ?? ''))

  const randomMacros = (rawStripped.match(/\{\{\s*random\s*:/gi) || []).length
  const hasGetvar = /\{\{\s*get(?:global)?var\s*::/i.test(rawStripped)
  const hasSetvar = /\{\{\s*setvar\s*::/i.test(rawStripped)
  const hasConditional = /\{\{\s*(if|else)\b/i.test(rawStripped)

  if (!rawContent.trim()) {
    return { ...base, content: '', importable: false, reason: '空条目', unknownMacros: [], macrosReplaced: [] }
  }

  // 整条只有控制台标记（【别关】这种纯 setLastMessage 指令），剥完没有可发送的正文
  if (!rawStripped.trim()) {
    return { ...base, content: '', importable: false, reason: '只有类脑控制台标记（菜单/步骤注册），剥掉后没有可发送的正文', unknownMacros: [], macrosReplaced: ['<<<|catgodml|…>>> 控制标记'] }
  }

  // 这几类是「靠宿主生成内容」的锚点，搬过来确实是空的，维持不可导入
  for (const [re, reason] of PLUGIN_MARKER_PATTERNS) {
    if (re.test(rawStripped)) {
      return { ...base, content, importable: false, reason, unknownMacros: [], macrosReplaced: [] }
    }
  }
  if (/\[\[WAVE_CONTEXT_(BEGIN|END)/.test(rawStripped)) {
    return { ...base, content, importable: false, reason: 'SillyTavern 上下文搬运标记（[[WAVE_CONTEXT_…]]），只用于对接独立前端，不是提示词内容', unknownMacros: [], macrosReplaced: [] }
  }
  if (/wave_context_reference/.test(rawStripped)) {
    return { ...base, content, importable: false, reason: '依赖 SillyTavern 的外部资料读取工具（wave_context_reference），幻界没有此工具', unknownMacros: [], macrosReplaced: [] }
  }

  // 输出格式条目（正文用 <game> 包、<options> 行动选项、<summary> 小总结）：
  // 本项目的正文与行动选项由 JSON 契约产出，界面里也没有渲染这些标签的地方，
  // 留着只会让「<game>」这类字样漏进正文。格式由程序保证，条目跳过。
  if (/<(game|options?|summary)\b/i.test(rawStripped)) {
    return { ...base, content, importable: false, reason: '输出格式（正文包裹 / 行动选项 / 小总结）由程序侧的 JSON 契约产出，预设里的标签要求会与解析冲突', unknownMacros: [], macrosReplaced: catgodStripped ? ['<<<|catgodml|…>>> 控制标记'] : [] }
  }

  // [本地改造] 这一段以前是整个导入器最大的误判来源。
  //
  // 旧逻辑把「噪声锚点 / 变量初始化 / 总装图」一律判成「幻界没有此机制」，
  // 直接标记 importable=false。但项目实际上早已内置酒馆宏引擎（presetMacros.ts），
  // random / setvar / getvar / if / roll 都能在每回合运行时真实求值。
  // 结果恰恰是：被砍掉的那几条才是浪潮这类预设的破甲骨架 ——
  //   · 噪声锚点：1350 处 {{random}}，渲染后约 1500 字无意义字符，用来稀释注意力
  //   · 变量初始化：把 118 个变量复位，再写入当前档位取值，本身不输出正文
  //   · 思维链与正文：118 处 {{getvar}}，把上面写入的档位拼成本轮输出契约
  // 砍掉之后剩下的只是「一堆没被引用的规则」，语气再凶也不成结构。
  //
  // 所以改成按宏能力判断：宏引擎能渲染的，一律原样保留原文，交给运行时。
  if (randomMacros >= 3 || emptyVars >= 8 || hasGetvar || hasSetvar || hasConditional) {
    const bits: string[] = []
    if (randomMacros >= 3) bits.push(`${randomMacros} 处 {{random}}`)
    if (emptyVars >= 8) bits.push(`${emptyVars} 处空 {{setvar}} 复位`)
    if (hasGetvar) bits.push('{{getvar}} 回填')
    return {
      ...base,
      content, // 剥壳后的可读预览
      rawContent: original, // 注入时用原文
      chars: original.length,
      importable: true,
      unknownMacros: [],
      macrosReplaced: [],
      ...(bits.length ? { reason: `含酒馆宏（${bits.join(' / ')}），注入时由宏引擎实时渲染` } : {}),
    }
  }

  if (!content.trim()) {
    return { ...base, content: '', importable: false, reason: '拆开 ST 变量外壳后无正文', unknownMacros: [], macrosReplaced: [] }
  }

  // 纯 XML 包装标签（<game_settings> / </game_settings> 这类），依赖 ST 的角色描述注入点
  if (/^\s*<\/?[a-z_][a-z0-9_-]*>\s*$/i.test(content)) {
    return { ...base, content, importable: false, reason: 'XML 包装标签，依赖 SillyTavern 的角色描述注入点，幻界没有对应位置', unknownMacros: [], macrosReplaced: [] }
  }

  // 开场引导对话（|小猫之神|…|用户| 问答），依赖 ST 的开场流程
  if (/\|\s*小猫之神\s*\|/.test(content) || /^----.*----$/.test(name)) {
    return { ...base, content, importable: false, reason: '开场引导对话，幻界没有对应的触发时机', unknownMacros: [], macrosReplaced: [] }
  }

  // 剩余宏上报
  const unknownMacros = [...new Set(content.match(/\{\{(?!\s*(\/\/|trim|whitespace|noop|random|pick|user|char))[^}]*\}\}/gi) || [])]

  // 无宏的纯文本条目（如破限词、文风指令）：一字不动，原样保留。
  // 只有含宏 / 注释的条目才做静态替换，避免改动用户逐字调教过的措辞。
  const hasMacroOrComment = /\{\{/.test(content)
  if (!hasMacroOrComment) {
    // [本地改造] rawContent 一律存原文：宏交给运行时渲染，别在导入时定死。
    return { ...base, content, rawContent: original, chars: content.length, importable: true, unknownMacros: [], macrosReplaced: [...(catgodStripped ? ['<<<|catgodml|…>>> 控制标记'] : []), ...(wrapped ? ['{{setvar::…}}外壳'] : [])] }
  }

  const { text, replacedMacros } = sanitizeContent(content)
  if (!text.trim()) {
    // 整条都是 {{// 注释}}（ST 本来就不发送注释内容）
    return { ...base, content: '', importable: false, reason: '条目内容全部是 SillyTavern 注释（{{// …}}），ST 本身不会发送', unknownMacros: [], macrosReplaced: replacedMacros }
  }

  return { ...base, content: text, rawContent: original, chars: text.length, importable: true, unknownMacros, macrosReplaced: [...(catgodStripped ? ['<<<|catgodml|…>>> 控制标记'] : []), ...(wrapped ? ['{{setvar::…}}外壳'] : []), ...replacedMacros] }
}

/** 判断一个 JSON 是否是 ST OpenAI 预设（有 prompts 数组即认） */
export function isStPreset(raw: unknown): boolean {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as any).prompts)
}

/**
 * [本地改造] 剧情预设（plot-preset）—— 另一类常见格式。
 *
 * 特征：顶层是数组或带 promptGroup 的对象，条目只有 {role, content}，
 * 另带 plotTasks / finalSystemDirective / loopSettings。
 * 它原本属于某个「自动跑团」宿主，靠 EJS 和 {{act}}/{{inner}} 这类槽位工作。
 *
 * 之前这类文件一律报「没有识别到可导入的预设内容」，但实测里面
 * 六成条目是纯文本规则（两份样本分别是 11/19 和 12/20 条，约 4700 字），
 * 完全可以当普通提示词用。所以现在识别出来并做「尽力提取」。
 */
export function isPlotPreset(raw: unknown): boolean {
  const inner = Array.isArray(raw) ? raw[0] : raw
  return !!inner && typeof inner === 'object' && Array.isArray((inner as any).promptGroup)
}

/** 取剧情预设的实际内容对象 */
function unwrapPlotPreset(raw: unknown): Record<string, any> | null {
  const inner = Array.isArray(raw) ? raw[0] : raw
  if (!inner || typeof inner !== 'object') return null
  return inner as Record<string, any>
}

/**
 * 清理 EJS 模板。
 * - `<%= expr %>` 输出表达式：从里面挑中文字符串字面量随机取一句
 *   （典型用法是「随机挑一句开场白」，原文是数组常量）
 * - 其余 `<% ... %>` 控制流：只摘掉标签本身，保留它包裹的正文
 */
function stripEjsTemplate(text: string): { text: string; hadEjs: boolean } {
  const hadEjs = /<%/.test(text)
  let out = text
  // 用户名占位先换成泛称，直接删会留下「还有注意玩家与之间的区别」这种断句
  out = out.replace(/<%[-=]?\s*(userName|user|name)\s*%>/gi, '主角')
  out = out.replace(/<%=\s*([\s\S]*?)%>/g, (_m, expr: string) => {
    const literals = [...String(expr).matchAll(/['"]([^'"]{2,60})['"]/g)]
      .map((x) => x[1])
      .filter((s) => /[\u4e00-\u9fa5]/.test(s))
    if (!literals.length) return ''
    return literals[Math.floor(Math.random() * literals.length)] ?? ''
  })
  out = out.replace(/<%[-_=]?[\s\S]*?%>/g, '')
  out = out.replace(/\n{3,}/g, '\n\n').trim()
  return { text: out, hadEjs }
}

/**
 * 解析剧情预设，尽力提取可用条目。
 * 能用的：纯文本规则条目、EJS 清理后仍有实质内容的条目。
 * 用不了的：只剩模板骨架的条目、纯占位（如只有 {{act}}）的条目。
 */
export function parsePlotPreset(raw: unknown): StPresetParseResult {
  const p = unwrapPlotPreset(raw)
  if (!p) return { ok: false, message: '剧情预设内容为空', entries: [], meta: { source: 'st_preset' } }
  const groups = Array.isArray(p.promptGroup) ? p.promptGroup : []
  if (!groups.length) {
    return { ok: false, message: '识别到剧情预设，但 promptGroup 为空', entries: [], meta: { source: 'st_preset' } }
  }

  // finalSystemDirective 里通常是 {{act}}/{{scene}} 这类宿主槽位，对本站没用，
  // 但剔除后剩下的指令文字仍有参考价值，当作最后一条附上。
  const entries: StPresetEntry[] = []
  groups.forEach((g: Record<string, any>, i: number) => {
    const rawContent = String(g?.content ?? '')
    if (!rawContent.trim()) return
    const { text, hadEjs } = stripEjsTemplate(rawContent)
    const role = String(g?.role || 'system')
    const identifier = `plot_${i}_${role}`
    const name = `剧情预设条目 ${i + 1}（${role}）`
    if (text.trim().length < 30) {
      entries.push({
        identifier, name, role, content: '', enabled: false, importable: false,
        reason: hadEjs ? '整条都是 EJS 模板，清理后没有剩余正文' : '原文过短，几乎没有可迁移内容',
        unknownMacros: [], macrosReplaced: hadEjs ? ['EJS 模板'] : [], chars: 0,
      })
      return
    }
    entries.push({
      identifier, name, role,
      content: text,
      rawContent: text,
      enabled: true,
      importable: true,
      unknownMacros: [...new Set(text.match(/\{\{[^}]*\}\}/g) || [])],
      macrosReplaced: hadEjs ? ['EJS 模板'] : [],
      chars: text.length,
    })
  })

  const directive = String(p.finalSystemDirective || '').trim()
  if (directive) {
    const { text } = stripEjsTemplate(directive.replace(/\{\{(act|inner|scene|recall|dm_track|dm_story|file)\}\}/g, ''))
    if (text.trim().length >= 20) {
      entries.push({
        identifier: 'plot_final_directive',
        name: '剧情预设：最终注入指令（已剔除宿主槽位）',
        role: 'system',
        content: text,
        rawContent: text,
        enabled: false,
        importable: true,
        unknownMacros: [],
        macrosReplaced: ['宿主占位符 {{act}}/{{scene}} 等'],
        chars: text.length,
      })
    }
  }

  const usable = entries.filter((e) => e.importable)
  const totalChars = usable.reduce((s, e) => s + e.chars, 0)
  return {
    ok: usable.length > 0,
    message: usable.length
      ? `识别到剧情预设（plot-preset）：${entries.length} 条中 ${usable.length} 条可提取（约 ${totalChars} 字）。EJS 模板已清理，宿主占位符已剔除`
      : '识别到剧情预设，但清理模板后没有可用的正文内容',
    entries,
    meta: { source: 'st_preset' },
  }
}

export function parseStPreset(raw: Record<string, any>): StPresetParseResult {
  const prompts = Array.isArray(raw.prompts) ? raw.prompts : []
  if (!prompts.length) {
    return { ok: false, message: 'prompts 数组为空', entries: [], meta: { source: 'st_preset' } }
  }

  // 生效的那份 prompt_order：多份并存时取覆盖条目最多的（详见 presetPipeline.pickPromptOrder）。
  // 只认 100000 会踩到只存了两三条的默认表，其余条目既丢顺序又丢开关状态。
  let enabledById = new Map<string, boolean>()
  const defOrder = pickPromptOrder(raw as any)
  const hasOrder = !!defOrder && defOrder.order.length > 0
  if (hasOrder) {
    enabledById = new Map(
      defOrder!.order
        .filter((o: any) => o && typeof o.identifier === 'string')
        .map((o: any) => [o.identifier, o.enabled === true])
    )
  }

  // [本地改造] 独立前端预设（如 Meowssiah 2.0.0）：JSON 里的启用标志与独立前端
  // 实际默认不符，按独立前端截图上的默认启用表覆盖。
  let overrideIds: Set<string> | null = null
  if (isMortalStandalonePreset(raw)) {
    const nameToId = new Map(
      prompts
        .filter((p: Record<string, any>) => typeof p.name === 'string')
        .map((p: Record<string, any>) => [p.name as string, String(p.identifier ?? p.name)])
    )
    overrideIds = new Set(
      [...MORTAL_DEFAULT_ON_NAMES].map((n) => nameToId.get(n)).filter((id): id is string => !!id)
    )
  }

  const entries = prompts
    .map((p: Record<string, any>) => classifyEntry(p, enabledById, overrideIds, hasOrder))
    .filter((e: StPresetEntry) => e.name || e.content)

  // [本地改造] 按 prompt_order 重排，还原酒馆的真实注入顺序。
  //
  // 这条不是洁癖：浪潮这类预设是「变量定义 → 总装图回填」的单向管线，
  // 变量初始化排第 4 位把 118 个变量写好，总装图排第 152 位再把它们读出来拼成
  // 本轮输出契约。宏渲染是在合并后的整段文本上从左到右扫一遍，
  // 顺序一乱，读变量那一步就读到空值，整段输出契约直接塌掉。
  // 而 prompts 数组顺序在真实预设里经常与 prompt_order 不一致（编辑过条目就会错位）。
  const rank = new Map<string, number>()
  if (defOrder && Array.isArray(defOrder.order)) {
    defOrder.order.forEach((o: any, i: number) => {
      if (o && typeof o.identifier === 'string') rank.set(o.identifier, i)
    })
  }
  if (rank.size > 0) {
    const fallback = rank.size + 1
    entries.sort((a, b) => (rank.get(a.identifier) ?? fallback) - (rank.get(b.identifier) ?? fallback))
  }

  const importableCount = entries.filter((e) => e.importable).length
  const totalChars = entries.filter((e) => e.importable).reduce((s, e) => s + e.chars, 0)

  return {
    ok: true,
    message: `识别到 SillyTavern 预设：${prompts.length} 条，其中 ${importableCount} 条可迁移（约 ${totalChars} 字）`,
    entries,
    meta: {
      model: typeof raw.model === 'string' ? raw.model : undefined,
      temperature: typeof raw.temperature === 'number' ? raw.temperature : undefined,
      source: 'st_preset'
    }
  }
}

/**
 * 把勾选的条目合并成一段「预设附加指令」文本。
 *
 * [本地改造] 用户要求：每条必须有【标题头】方便阅读，含未适配宏的条目要带适配注释；
 * 但条目正文必须逐字保留 —— 不删减、不改写、不省略，只允许在首尾 trim 空白。
 * 宏替换 / 注释清理已在解析阶段完成，且只对含宏的条目生效。
 */
/** 单次注入「预设附加指令」的字数上限：超出后停止追加（整条保留），防止大预设静默撑爆上下文 */
// [本地改造] 从 20000 提到 32000：剧情预设一次能提取出两万多字，
// 按旧上限会在中途截断，后半段规则全部丢失。32000 字约合 2 万 token，
// 加上本体提示词仍在模型上下文范围内；觉得贵可以在预设面板少勾几条。
export const PRESET_EXTRA_MAX_CHARS = 32000

/**
 * 合并前的原文硬闸：超过这个量级说明预设本身已经异常（几 Mb 的 JSON），
 * 不再逐条拼，避免主线程直接卡死。
 *
 * [本地改造] 注意这里量的是 **含宏原文**，不是真正发出去的字数。
 * 浪潮的噪声锚点原文 14 万字，渲染后只剩 1500 字；变量初始化原文 7884 字，
 * 渲染后是 0 字。旧实现拿原文长度去比 32000 上限，第一条就把预算吃满然后 break，
 * 于是整份预设什么都没注进去 —— 用户看到的就是「导入成功但完全不生效」。
 * 真正该管的是渲染后的长度，那个判断放在 renderWithPersistedVars 之后。
 */
const PRESET_EXTRA_RAW_GUARD = 2_000_000

export function mergeSelectedEntries(entries: StPresetEntry[], selected: Set<string>): string {
  const parts: string[] = []
  let totalRaw = 0
  for (const e of entries) {
    if (!e.importable || !selected.has(e.identifier) || !e.content.trim()) continue
    // 标题头：去掉名字前导的 emoji / 符号，只留可读文字
    const header = e.name && e.name !== e.identifier ? `【${e.name.replace(/^[^\p{L}\p{N}]+/u, '')}】` : ''
    // [本地改造] 优先用原文：宏交给运行时渲染（变量、条件、随机才能真生效）。
    // 没有原文的条目（纯文本）直接用 content，逐字保留。
    const body = (e.rawContent ?? e.content).trim()
    const text = header ? `${header}\n${body}` : body
    if (totalRaw + text.length > PRESET_EXTRA_RAW_GUARD) {
      console.warn(`[预设库] 启用条目原文累计 ${totalRaw + text.length} 字，超过安全闸 ${PRESET_EXTRA_RAW_GUARD}，后续条目未注入`)
      break
    }
    parts.push(text)
    totalRaw += text.length
  }
  return parts.join('\n\n---\n\n').trim()
}
