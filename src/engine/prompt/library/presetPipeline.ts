/**
 * 酒馆预设原生管线
 *
 * 目标：不再把预设「糊成一段附加指令」，而是按酒馆的 prompt_order 逐条落位：
 *   - prompt_order[100000] 决定条目启用与顺序（与酒馆默认人格一致）
 *   - marker 条目（worldInfoBefore / charDescription / chatHistory …）由本项目对应的
 *     真实内容填充，而不是丢掉
 *   - injection_position = 1（ABSOLUTE）的条目转成「按深度插入」的对话内注入；
 *     = 0（RELATIVE）与普通条目一样按顺序进提示词
 *   - 采样参数（temperature / top_p / max_tokens …）单独取出，供生成时可选套用
 *   - 预设内嵌正则（extensions.regex_scripts / SPreset 绑定正则 / 【勿删】条目）一并抽出，
 *     交给正则引擎
 *
 * 与 promptExtra 的关系：本管线产出的 systemText 会写回 presetExtra，
 * 所以旧的拼装路径不用改；注入条目与正则由调用方额外消费。
 */

import { ST_MARKERS, type StPreset, type StPresetPrompt, type StRegexScript } from '@/engine/ai/tavern/types'
import { normalizeRegexScript, extractRegexScripts } from '@/engine/ai/tavern/regexEngine'
import { renderWithPersistedVars } from '@/engine/prompt/library/presetMacros'

export interface PresetMarkerContext {
  worldInfoBefore?: string
  worldInfoAfter?: string
  charDescription?: string
  charPersonality?: string
  personaDescription?: string
  scenario?: string
  dialogueExamples?: string
  /** 聊天历史由游戏自己拼，marker 处留空避免重复 */
  chatHistory?: string
}

export interface PresetInjection {
  identifier: string
  name: string
  content: string
  role: 'system' | 'user' | 'assistant'
  depth: number
  order: number
}

export interface PresetPlan {
  /** 进系统提示的正文（按 prompt_order 顺序，marker 已落位） */
  systemText: string
  /** 对话内注入（injection_position = 0） */
  injections: PresetInjection[]
  /** 采样参数，缺省项不出现 */
  sampling: Record<string, number>
  /** 预设内嵌正则 */
  regexScripts: StRegexScript[]
  /** 诊断信息：哪些条目没进来、为什么 */
  skipped: Array<{ name: string; reason: string }>
  /** 是否识别为酒馆预设 */
  recognized: boolean
}

export const EMPTY_PLAN: PresetPlan = {
  systemText: '',
  injections: [],
  sampling: {},
  regexScripts: [],
  skipped: [],
  recognized: false
}

/**
 * 类脑「小猫之神·神域控制台」的控制标记：`<<<|catgodml|menu:分组:名称>>>`、
 * `registerThinkingStep:10:…`、`setLastMessage:…` 之类。
 *
 * 它们只是控制台的菜单分组与步骤注册，没有语义，预设作者自己也在文档里写
 * 「发送前请在 Stage 1 里剥掉」。不剥会原样进提示词（既费 token，又可能被模型模仿）。
 * 剥完一行不剩（纯注册指令）时由调用方判为「无可发送正文」。
 */
const CATGOD_MARKER = /<<<\|catgodml\|[\s\S]*?>>>/gi

export function stripCatGodMarkers(input: string): string {
  if (!/<<<\|catgodml\|/i.test(input)) return input
  return input
    .replace(CATGOD_MARKER, '')
    .replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const SAMPLING_KEYS = [  'temperature',
  'top_p',
  'top_k',
  'top_a',
  'min_p',
  'frequency_penalty',
  'presence_penalty',
  'repetition_penalty',
  'openai_max_tokens',
  'openai_max_context',
  'seed'
]

/** 识别是否酒馆对话预设 */
export function isStChatPreset(raw: unknown): raw is StPreset {
  return !!raw && typeof raw === 'object' && Array.isArray((raw as any).prompts)
}

/**
 * 选出生效的那份 prompt_order。
 *
 * 酒馆里 prompt_order 按角色各存一份（character_id 100000 是「未选角色」的默认表，
 * 其余是某个角色专用的表）。导出成 JSON 后几份会并存，导入时没有角色上下文。
 *
 * 取「覆盖当前 prompts 条目最多」的那份，理由是：
 *   - 真正被作者调过的那份一定覆盖全部条目；
 *   - 只按 100000 取会踩到只存了两三条的默认表，其余条目既丢顺序又丢启用状态
 *     （旧逻辑把它们当「没写=开」），于是作者关掉的冲突条目会被一起打开 ——
 *     例如「⛔️关闭NSFW」与「❤️nsfw风格|色色」同时进提示词。
 * 覆盖数相同时仍优先 100000，单表预设行为不变。
 */
export function pickPromptOrder(preset: StPreset): { character_id?: number; order: any[] } | null {
  const orders = Array.isArray(preset.prompt_order) ? preset.prompt_order : []
  const known = new Set((Array.isArray(preset.prompts) ? preset.prompts : []).map((p) => p?.identifier))
  const coverage = (o: any) =>
    (Array.isArray(o?.order) ? o.order : []).filter((x: any) => known.has(x?.identifier)).length
  let best: any = orders.find((o: any) => Number(o?.character_id) === 100000) ?? null
  for (const o of orders) {
    if (!o) continue
    if (!best || coverage(o) > coverage(best)) best = o
  }
  if (!best) return null
  return { character_id: best.character_id, order: Array.isArray(best.order) ? best.order : [] }
}

/** 取生效的启用表；拿不到 order 时返回空表（调用方据此判断「预设没写顺序」） */
export function resolvePromptOrder(preset: StPreset): Map<string, { enabled: boolean; index: number }> {
  const map = new Map<string, { enabled: boolean; index: number }>()
  const picked = pickPromptOrder(preset)
  picked?.order.forEach((o, i) => {
    if (o && typeof o.identifier === 'string') map.set(o.identifier, { enabled: o.enabled !== false, index: i })
  })
  return map
}

/** 提取采样参数 */
export function extractSampling(preset: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of SAMPLING_KEYS) {
    const v = preset?.[k]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  }
  return out
}

/**
 * 提取预设内嵌正则。
 *
 * 走 regexEngine 的统一抽取口径，而不是只认 `extensions.regex_scripts` ——
 * 预设作者常用 SPreset 插件配正则，那套存在 `extensions.SPreset.RegexBinding.regexes`；
 * 更老的写法是把一份 JSON 塞进「【勿删】绑定正则」条目。三条路径都要能读到。
 */
export function extractPresetRegex(preset: any): StRegexScript[] {
  return extractRegexScripts(preset)
    .filter((s: any) => s && typeof s === 'object' && String(s.findRegex || '').trim())
    .map((s: any) => normalizeRegexScript({ ...s, __source: 'preset' }))
}

/** marker → 本项目内容 */
function markerContent(prompt: StPresetPrompt, ctx: PresetMarkerContext): string | null {
  const id = prompt.identifier
  switch (id) {
    case ST_MARKERS.worldInfoBefore:
      return ctx.worldInfoBefore ?? ''
    case ST_MARKERS.worldInfoAfter:
      return ctx.worldInfoAfter ?? ''
    case ST_MARKERS.charDescription:
      return ctx.charDescription ?? ''
    case ST_MARKERS.charPersonality:
      return ctx.charPersonality ?? ''
    case ST_MARKERS.personaDescription:
      return ctx.personaDescription ?? ''
    case ST_MARKERS.scenario:
      return ctx.scenario ?? ''
    case ST_MARKERS.dialogueExamples:
      return ctx.dialogueExamples ?? ''
    case ST_MARKERS.chatHistory:
      return ctx.chatHistory ?? ''
    default:
      return null
  }
}

/** marker 的展示名，用于诊断面板 */
export const MARKER_LABEL: Record<string, string> = {
  [ST_MARKERS.worldInfoBefore]: '世界书（角色前）',
  [ST_MARKERS.worldInfoAfter]: '世界书（角色后）',
  [ST_MARKERS.charDescription]: '角色描述',
  [ST_MARKERS.charPersonality]: '角色性格',
  [ST_MARKERS.personaDescription]: '玩家设定',
  [ST_MARKERS.scenario]: '剧情背景',
  [ST_MARKERS.dialogueExamples]: '对话示例',
  [ST_MARKERS.chatHistory]: '聊天历史'
}

/**
 * 生成执行计划。
 * 顺序规则完全照 prompt_order；prompt_order 里没有的条目按原数组顺序追加到末尾并标记。
 */
export function buildPresetPlan(
  preset: StPreset,
  ctx: PresetMarkerContext,
  varCtx?: { userName?: string; charName?: string },
  opts?: {
    /**
     * 面板判定为「不可迁移」的条目（输出格式、宿主锚点、纯注释等）。
     * 运行时管线与面板必须同判，否则会出现「面板里关着，实际还在发」。
     */
    skip?: Set<string>
    /**
     * [条目开关] 玩家在预设面板里改动过的启用状态。
     *
     * 之前这里只认原始 JSON 的 prompt_order：面板里关掉一条，写进的是本库
     * `entries[].enabled`，而运行时仍按 raw 的 order 重算一遍 —— 关不关没区别，
     * 面板和实际发出去的提示词各说各话（2026-12-04 玩家反馈「导入后关条目不起效果」）。
     * 传进来后以面板为准，raw 的顺序与 marker 落位照旧。
     */
    enabled?: Map<string, boolean>
  }
): PresetPlan {
  if (!isStChatPreset(preset)) return EMPTY_PLAN

  const orderMap = resolvePromptOrder(preset)
  const prompts = Array.isArray(preset.prompts) ? preset.prompts : []
  const skipped: PresetPlan['skipped'] = []
  const injections: PresetInjection[] = []

  // 按 prompt_order 排序；缺失的按原顺序排在后面
  const indexed = prompts.map((p, i) => ({ p, i, ord: orderMap.get(p.identifier) }))
  indexed.sort((a, b) => {
    if (a.ord && b.ord) return a.ord.index - b.ord.index
    if (a.ord && !b.ord) return -1
    if (!a.ord && b.ord) return 1
    return a.i - b.i
  })

  const parts: string[] = []
  // prompt_order 存在时，没被列进 order 的条目酒馆根本不发送（典型是预设自带的
  // 配置/版本条目，内容是 JSON）；把它们当「默认开」会把配置串漏进系统提示。
  // 预设压根没写 prompt_order 时维持旧行为（有内容即算启用）。
  const hasOrder = orderMap.size > 0
  for (const { p, ord } of indexed) {
    const name = p.name || p.identifier
    const fromOrder = ord ? ord.enabled : !hasOrder
    // [条目开关] 面板改过就以面板为准；没改过的条目沿用原始 prompt_order
    const enabled = opts?.enabled?.has(p.identifier) ? opts.enabled.get(p.identifier)! : fromOrder
    if (!enabled) {
      skipped.push({ name, reason: ord ? '预设里已关闭' : '预设未列入 prompt_order（酒馆同样不发送）' })
      continue
    }

    if (p.marker === true) {
      const content = markerContent(p, ctx)
      if (content === null) {
        skipped.push({ name, reason: '未知注入点（本项目无对应内容）' })
        continue
      }
      if (content.trim()) parts.push(content.trim())
      else skipped.push({ name: `${MARKER_LABEL[p.identifier] ?? name}`, reason: '本回合无内容' })
      continue
    }

    const raw = String(p.content ?? '')
    if (!raw.trim()) {
      skipped.push({ name, reason: '空条目' })
      continue
    }

    // 放在 marker 之后：注入点条目的内容来自本项目的世界书/角色信息，
    // 面板把它们判成「不可迁移」只是因为原文没内容，不该连真内容一起丢。
    if (opts?.skip?.has(p.identifier)) {
      skipped.push({ name, reason: '面板判定为不可迁移（输出格式 / 宿主锚点 / 纯注释）' })
      continue
    }

    // 先剥类脑控制台标记，再跑宏：标记里也带 {{…}}，留在里面会被当成未知宏
    const stripped = stripCatGodMarkers(raw)
    if (!stripped.trim()) {
      skipped.push({ name, reason: '只有类脑控制台标记（菜单/步骤注册），无正文' })
      continue
    }

    // 酒馆宏运行时渲染：变量、条件、随机都按当前存档求值
    const rendered = renderWithPersistedVars(stripped, {
      userName: varCtx?.userName ?? '主角',
      charName: varCtx?.charName ?? '角色'
    }).text
    if (!rendered.trim()) {
      skipped.push({ name, reason: '宏渲染后为空' })
      continue
    }

    const role = (p.role ?? 'system') as 'system' | 'user' | 'assistant'
    const depth = Number(p.injection_depth ?? 4)

    // 注入位置按酒馆的枚举来（PromptManager.js: INJECTION_POSITION { RELATIVE: 0, ABSOLUTE: 1 }）：
    //   0 = RELATIVE —— 按 prompt_order 顺序进提示词，跟普通条目一样；
    //   1 = ABSOLUTE —— 按 injection_depth 插进对话（才是「深度注入」）。
    // 这里曾写反（把 0 当深度注入），后果是一份全部标 0 的预设会被整份搬成
    // 二十多条对话内注入、系统提示变成空的。
    if (Number(p.injection_position) === 1) {
      injections.push({
        identifier: p.identifier,
        name,
        content: rendered,
        role,
        depth: Number.isFinite(depth) ? depth : 4,
        order: Number(p.injection_order ?? 100)
      })
      continue
    }

    // 酒馆不会给 prompt 加「【名称】」前缀：每条 prompt 在酒馆里是一个独立消息。
    // 本项目把系统提示合成一段，靠 '---' 分隔线保留边界，正文一律原样输出，
    // 不额外加标题（加了会改变模型看到的字面内容，属于「看着像导入其实改了」）。
    parts.push(rendered.trim())
  }

  injections.sort((a, b) => a.order - b.order)

  return {
    systemText: parts.join('\n\n---\n\n').trim(),
    injections,
    sampling: extractSampling(preset as Record<string, unknown>),
    regexScripts: extractPresetRegex(preset),
    skipped,
    recognized: true
  }
}

/** 把计划里的注入条目转成游戏侧 PromptInject 形态（role 0/1/2 → system/user/assistant） */
export function toPromptInjects(plan: PresetPlan): Array<{
  content: string
  role: 'system' | 'user' | 'assistant'
  depth: number
  position: 'in_chat'
}> {
  return plan.injections.map((inj) => ({
    content: inj.content,
    role: inj.role,
    depth: inj.depth,
    position: 'in_chat' as const
  }))
}

/** 导出：把一条条目按酒馆 prompt 结构写回 */
export function toStPrompt(entry: {
  identifier: string
  name: string
  content: string
  role: string
}): StPresetPrompt {
  return {
    identifier: entry.identifier,
    name: entry.name,
    role: entry.role as StPresetPrompt['role'],
    content: entry.content,
    system_prompt: entry.role === 'system',
    marker: false
  }
}
