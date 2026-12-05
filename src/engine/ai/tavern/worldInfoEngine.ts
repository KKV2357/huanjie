/**
 * 世界书触发引擎（SillyTavern 语义移植）
 *
 * 与 huanjie 旧实现的区别：旧版只有「常驻 + 主关键词包含」，其余字段在导入时就丢了。
 * 这里按 ST 的真实判定流程重写，覆盖：
 *   关键词（支持 /正则/ 写法）· 大小写 · 全词匹配 · 主次关键词四种逻辑
 *   · 概率 · 分组竞争 · sticky/cooldown/delay 定时效果
 *   · 递归触发（含 prevent/exclude/delayUntilRecursion）
 *   · 扫描深度 · 条目级 scanDepth 覆盖 · 位置/深度/角色 · token 预算
 *
 * 设计约束：纯函数 + 显式状态，不碰 localStorage，便于单测与主线程外复用。
 */

import {
  WI_POSITION,
  WORLD_INFO_LOGIC,
  type StWorldInfoEntry,
  type WiLogic,
  type WiPosition
} from '@/engine/ai/tavern/types'

// ───────────────────────── 归一化 ─────────────────────────

const DEFAULT_DEPTH = 4

const asBool = (v: unknown, fallback = false): boolean => {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (['true', '1', 'yes', 'on'].includes(s)) return true
    if (['false', '0', 'no', 'off', ''].includes(s)) return false
  }
  return fallback
}

const asNum = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

const asStrArray = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string')
  if (typeof v === 'string' && v.trim()) return [v]
  return []
}

/**
 * 把任意来源（ST 导出 / 角色卡内嵌 / huanjie 旧数据 / 手写 JSON）的条目
 * 补全成完整的 StWorldInfoEntry。未知字段原样保留，保证导出往返不失真。
 */
export function normalizeWorldInfoEntry(raw: Record<string, unknown>, index = 0): StWorldInfoEntry {
  // ST 早期版本用 key/keys、content/text 等多种写法；角色卡内嵌用 id/enabled
  const key = asStrArray(raw.key ?? raw.keys ?? raw.关键词)
  const keysecondary = asStrArray(raw.keysecondary ?? raw.secondary_keys ?? raw.次要关键词)
  const content = String(raw.content ?? raw.text ?? raw.内容 ?? '')

  const constant = asBool(raw.constant ?? raw.常驻)
  const disable = asBool(raw.disable ?? raw.disabled ?? (raw.enabled === false ? true : false))

  const entry: StWorldInfoEntry = {
    ...(raw as Record<string, unknown>),
    uid: asNum(raw.uid ?? raw.id, index),
    key,
    keysecondary,
    comment: String(raw.comment ?? raw.name ?? raw.title ?? raw.备注 ?? ''),
    content,
    constant,
    vectorized: asBool(raw.vectorized),
    // ST 新版本所有条目都是 selective，默认 true
    selective: raw.selective === undefined ? true : asBool(raw.selective, true),
    selectiveLogic: asNum(raw.selectiveLogic, WORLD_INFO_LOGIC.AND_ANY) as WiLogic,
    addMemo: asBool(raw.addMemo),
    order: asNum(raw.order ?? raw.insertion_order, 100),
    position: asNum(raw.position, WI_POSITION.before) as WiPosition,
    disable,
    ignoreBudget: asBool(raw.ignoreBudget),
    excludeRecursion: asBool(raw.excludeRecursion),
    preventRecursion: asBool(raw.preventRecursion),
    delayUntilRecursion: asNum(raw.delayUntilRecursion, 0),
    probability: asNum(raw.probability, 100),
    useProbability: raw.useProbability === undefined ? true : asBool(raw.useProbability),
    depth: asNum(raw.depth, DEFAULT_DEPTH),
    outletName: String(raw.outletName ?? ''),
    group: String(raw.group ?? ''),
    groupOverride: asBool(raw.groupOverride),
    groupWeight: asNum(raw.groupWeight, 100),
    scanDepth: raw.scanDepth === null || raw.scanDepth === undefined ? null : asNum(raw.scanDepth, 0),
    caseSensitive:
      raw.caseSensitive === null || raw.caseSensitive === undefined ? null : asBool(raw.caseSensitive),
    matchWholeWords:
      raw.matchWholeWords === null || raw.matchWholeWords === undefined
        ? null
        : asBool(raw.matchWholeWords),
    useGroupScoring:
      raw.useGroupScoring === null || raw.useGroupScoring === undefined
        ? null
        : asBool(raw.useGroupScoring),
    automationId: String(raw.automationId ?? ''),
    role: raw.role === null || raw.role === undefined ? null : (asNum(raw.role, 0) as 0 | 1 | 2),
    sticky: raw.sticky === null || raw.sticky === undefined ? null : asNum(raw.sticky, 0),
    cooldown: raw.cooldown === null || raw.cooldown === undefined ? null : asNum(raw.cooldown, 0),
    delay: raw.delay === null || raw.delay === undefined ? null : asNum(raw.delay, 0),
    triggers: asStrArray(raw.triggers)
  }

  // 角色卡内嵌书把「是否启用」写在 enabled 上，且 position 可能是字符串
  if (typeof raw.position === 'string') {
    const map: Record<string, WiPosition> = {
      before_char: WI_POSITION.before,
      after_char: WI_POSITION.after,
      before_an: WI_POSITION.ANTop,
      after_an: WI_POSITION.ANBottom,
      at_depth: WI_POSITION.atDepth
    }
    entry.position = map[raw.position] ?? WI_POSITION.before
  }
  if (raw.enabled !== undefined) entry.disable = !asBool(raw.enabled, true)
  if (raw.insertion_order !== undefined) entry.order = asNum(raw.insertion_order, entry.order)
  if (raw.characterFilter && typeof raw.characterFilter === 'object') {
    const cf = raw.characterFilter as Record<string, unknown>
    entry.characterFilter = {
      names: asStrArray(cf.names),
      tags: asStrArray(cf.tags),
      isExclude: asBool(cf.isExclude)
    }
  }

  // 没有关键词也不是常驻 = 永不触发，ST 里同样如此（但仍保留，不丢数据）
  return entry
}

// ───────────────────────── 关键词匹配 ─────────────────────────

/** ST 的 /pattern/flags 写法 */
export function parseKeyRegex(key: string): RegExp | null {
  if (!key.startsWith('/')) return null
  const lastSlash = key.lastIndexOf('/')
  if (lastSlash <= 0) return null
  const pattern = key.slice(1, lastSlash)
  const flags = key.slice(lastSlash + 1)
  if (!/^[gimsuy]*$/.test(flags)) return null
  try {
    // 关键词匹配是「是否命中」，全局标志会把 lastIndex 搅乱，这里去掉 g/y
    return new RegExp(pattern, flags.replace(/[gy]/g, ''))
  } catch {
    return null
  }
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export interface MatchOptions {
  caseSensitive: boolean
  matchWholeWords: boolean
}

/** 与 ST WorldInfoBuffer.matchKeys 等价 */
export function matchKey(haystack: string, needle: string, opts: MatchOptions): boolean {
  const re = parseKeyRegex(needle)
  if (re) return re.test(haystack)

  const h = opts.caseSensitive ? haystack : haystack.toLowerCase()
  const n = opts.caseSensitive ? needle : needle.toLowerCase()
  if (!n) return false

  if (opts.matchWholeWords) {
    const words = n.split(/\s+/)
    if (words.length > 1) return h.includes(n)
    return new RegExp(`(?:^|\\W)(${escapeRegExp(n)})(?:$|\\W)`).test(h)
  }
  return h.includes(n)
}

// ───────────────────────── 上下文与状态 ─────────────────────────

export interface WorldInfoContext {
  /** 由近到远的对话文本（不含系统提示），第 0 条是玩家本轮输入 */
  messages: string[]
  /** 角色卡/主角设定等可被 matchCharacterDescription 等字段扫描的文本 */
  characterDescription?: string
  characterPersonality?: string
  scenario?: string
  personaDescription?: string
  creatorNotes?: string
  /** 全局扫描深度（ST 默认 4） */
  globalScanDepth: number
  /** 全局全词匹配 / 大小写（ST 全局设置） */
  globalMatchWholeWords: boolean
  globalCaseSensitive: boolean
  /** 全局递归深度（ST 默认 2，0 = 关闭递归） */
  recursionDepth: number
  /** 全局递归开关（ST world_info_recursive，默认 false） */
  recursive?: boolean
  /** 最少激活条目数：不足则逐级加深扫描（ST world_info_min_activations） */
  minActivations?: number
  /** 加深扫描的深度上限（ST world_info_min_activations_depth_max，0 = 不限制） */
  minActivationsDepthMax?: number
  /** 分组竞争是否按关键词命中分加权（ST world_info_use_group_scoring） */
  useGroupScoring?: boolean
  /** 世界书 token 硬上限（ST world_info_budget_cap，0 = 不限制） */
  budgetCap?: number
  /** 注入时是否给每条加「【标题】」前缀（ST world_info_include_names，默认 false） */
  includeEntryNames?: boolean
  /** 上下文 token 预算（世界书可用额度） */
  budgetTokens: number
  /** 当前回合序号（用于 delay/cooldown/sticky 计时） */
  turn: number
  /** 角色名与标签，用于 characterFilter */
  characterName?: string
  characterTags?: string[]
  /** 注入前对正文做一次变换（用于 WORLD_INFO 位置的正则脚本） */
  transformContent?: (text: string, entry: StWorldInfoEntry) => string
  /** 已激活的外部条目（ST 的 /wi-set 强制激活），uid 列表 */
  forcedUids?: number[]
  /** 可注入的随机源，便于测试 */
  random?: () => number
}

export interface TimedState {
  /** uid → 剩余 sticky 回合 */
  sticky: Record<string, number>
  /** uid → 剩余 cooldown 回合 */
  cooldown: Record<string, number>
}

export const emptyTimedState = (): TimedState => ({ sticky: {}, cooldown: {} })

export type ActivationReason = 'constant' | 'keyword' | 'sticky' | 'forced' | 'vector'

export interface ActivatedEntry {
  entry: StWorldInfoEntry
  reason: ActivationReason
  score: number
  /** 实际注入正文（已过 WORLD_INFO 正则） */
  content: string
  position: WiPosition
  depth: number
  role: 0 | 1 | 2
  tokens: number
  group?: string
}

export interface ActivationResult {
  activated: ActivatedEntry[]
  /** 因预算/分组/概率被剔除的条目，供调试面板展示 */
  dropped: Array<{ entry: StWorldInfoEntry; why: string }>
  timed: TimedState
  usedTokens: number
}

/** 粗略 token 估算：CJK 1 字≈1 token，拉丁 4 字符≈1 token */
export function estimateTokens(text: string): number {
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/.test(ch)) cjk++
    else other++
  }
  return Math.ceil(cjk + other / 4)
}

const effectiveScanText = (
  entry: StWorldInfoEntry,
  ctx: WorldInfoContext,
  depthOverride?: number
): string => {
  const parts: string[] = []
  let depth = entry.scanDepth === null ? ctx.globalScanDepth : entry.scanDepth
  // min_activations 加深扫描时，只抬高扫描深度，不覆盖条目自己指定的深度（ST 同款行为）
  if (depthOverride !== undefined && depthOverride > depth) depth = depthOverride
  if (depth !== 0) {
    const take = depth < 0 ? ctx.messages.length : Math.min(depth, ctx.messages.length)
    parts.push(...ctx.messages.slice(0, take))
  }
  // ST 的 matchXxx 开关：把角色卡字段并入扫描缓冲
  if (entry.matchCharacterDescription && ctx.characterDescription) parts.push(ctx.characterDescription)
  if (entry.matchCharacterPersonality && ctx.characterPersonality) parts.push(ctx.characterPersonality)
  if (entry.matchPersonalityDescription && ctx.personaDescription) parts.push(ctx.personaDescription)
  if (entry.matchScenario && ctx.scenario) parts.push(ctx.scenario)
  if (entry.matchCreatorNotes && ctx.creatorNotes) parts.push(ctx.creatorNotes)
  return parts.join('\n')
}

const passCharacterFilter = (entry: StWorldInfoEntry, ctx: WorldInfoContext): boolean => {
  const f = entry.characterFilter
  if (!f) return true
  const nameHit = f.names.length > 0 && !!ctx.characterName && f.names.includes(ctx.characterName)
  const tagHit = f.tags.length > 0 && (ctx.characterTags ?? []).some((t) => f.tags.includes(t))
  const hit = nameHit || tagHit
  return f.isExclude ? !hit : hit
}

/** 主次关键词判定与评分，与 ST WorldInfoBuffer.getScore 一致 */
function scoreEntry(entry: StWorldInfoEntry, buffer: string, opts: MatchOptions): number {
  let primaryScore = 0
  let secondaryScore = 0
  for (const k of entry.key) if (matchKey(buffer, k, opts)) primaryScore++
  for (const k of entry.keysecondary) if (matchKey(buffer, k, opts)) secondaryScore++

  if (!entry.key.length) return 0
  if (entry.keysecondary.length > 0) {
    if (entry.selectiveLogic === WORLD_INFO_LOGIC.AND_ANY) return primaryScore + secondaryScore
    if (entry.selectiveLogic === WORLD_INFO_LOGIC.AND_ALL) {
      return secondaryScore === entry.keysecondary.length ? primaryScore + secondaryScore : primaryScore
    }
  }
  return primaryScore
}

/** 主关键词命中后，按 selectiveLogic 判断次要关键词条件 */
function secondarySatisfied(entry: StWorldInfoEntry, buffer: string, opts: MatchOptions): boolean {
  if (!entry.selective || entry.keysecondary.length === 0) return true
  const hits = entry.keysecondary.map((k) => matchKey(buffer, k, opts))
  const any = hits.some(Boolean)
  const all = hits.every(Boolean)
  switch (entry.selectiveLogic) {
    case WORLD_INFO_LOGIC.AND_ANY:
      return any
    case WORLD_INFO_LOGIC.NOT_ALL:
      return !all
    case WORLD_INFO_LOGIC.NOT_ANY:
      return !any
    case WORLD_INFO_LOGIC.AND_ALL:
      return all
    default:
      return any
  }
}

/**
 * 主入口：按 ST 顺序执行「过滤 → 常驻/关键词/定时/递归 → 概率 → 分组竞争 → 预算」
 */
export function activateWorldInfo(entries: StWorldInfoEntry[], ctx: WorldInfoContext): ActivationResult {
  const random = ctx.random ?? Math.random
  const timed: TimedState = { sticky: {}, cooldown: {} }
  const dropped: ActivationResult['dropped'] = []
  const chosen = new Map<number, ActivatedEntry>()
  const optsOf = (e: StWorldInfoEntry): MatchOptions => ({
    caseSensitive: e.caseSensitive ?? ctx.globalCaseSensitive,
    matchWholeWords: e.matchWholeWords ?? ctx.globalMatchWholeWords
  })

  const alive = entries.filter((e) => {
    if (e.disable) {
      dropped.push({ entry: e, why: '条目已禁用' })
      return false
    }
    if (!passCharacterFilter(e, ctx)) {
      dropped.push({ entry: e, why: '角色过滤条件不匹配' })
      return false
    }
    if (e.delay && ctx.turn < e.delay) {
      dropped.push({ entry: e, why: `延迟 ${e.delay} 回合后生效` })
      return false
    }
    return true
  })

  const push = (entry: StWorldInfoEntry, reason: ActivationReason, score = 0) => {
    if (chosen.has(entry.uid)) return
    const raw = ctx.transformContent ? ctx.transformContent(entry.content, entry) : entry.content
    chosen.set(entry.uid, {
      entry,
      reason,
      score,
      content: raw,
      position: entry.position,
      depth: entry.depth,
      role: (entry.role ?? 0) as 0 | 1 | 2,
      tokens: estimateTokens(raw),
      group: entry.group || undefined
    })
  }

  // 1) 常驻 / 外部强制激活 / sticky 续命
  for (const e of alive) {
    if (ctx.forcedUids?.includes(e.uid)) {
      push(e, 'forced')
      continue
    }
    if (e.constant) {
      push(e, 'constant')
      continue
    }
  }

  // 2) 关键词扫描（含递归）
  const scan = (bufferExtra: string, depthLevel: number, depthOverride?: number) => {
    for (const e of alive) {
      if (chosen.has(e.uid)) continue
      if (e.constant) continue
      if (!e.key.length) continue
      if (depthLevel > 0 && e.preventRecursion) continue
      if (depthLevel > 0 && (e.delayUntilRecursion ?? 0) > depthLevel) continue
      const base = effectiveScanText(e, ctx, depthOverride)
      const buffer = bufferExtra ? `${bufferExtra}\n${base}` : base
      const opts = optsOf(e)
      const score = scoreEntry(e, buffer, opts)
      if (!score) continue
      if (!secondarySatisfied(e, buffer, opts)) continue
      // 概率：ST 在关键词命中后掷骰
      if (e.useProbability && e.probability < 100) {
        if (random() * 100 > e.probability) {
          dropped.push({ entry: e, why: `概率 ${e.probability}% 未通过` })
          continue
        }
      }
      push(e, 'keyword', score)
    }
  }

  scan('', 0)

  // 2.5) min_activations：命中条目数不足时，逐级加深扫描历史（ST world_info_min_activations）
  const minActivations = ctx.minActivations ?? 0
  if (minActivations > 0) {
    const depthMax = ctx.minActivationsDepthMax ?? 0
    const keywordCount = () => [...chosen.values()].filter((a) => a.reason === 'keyword').length
    let depth = ctx.globalScanDepth
    while (keywordCount() < minActivations && depth < ctx.messages.length) {
      if (depthMax > 0 && depth >= depthMax) break
      depth = depthMax > 0 ? Math.min(depthMax, depth + 1) : depth + 1
      const before = chosen.size
      scan('', 0, depth)
      if (chosen.size === before && depthMax <= 0) {
        // 已经扫到最深处还没有新命中，继续加深没有意义
        if (depth >= ctx.messages.length) break
      }
    }
  }

  // 递归：已激活条目的正文可以作为下一轮的扫描源
  // ST 语义：world_info_recursive 是总开关，world_info_max_recursion_steps = 0 表示不限步数。
  // 这里给「不限」加一个安全上限 4，避免正文互相触发导致死循环。
  const recursionDepth =
    ctx.recursive === false
      ? 0
      : ctx.recursionDepth > 0
        ? ctx.recursionDepth
        : ctx.recursive === true
          ? 4
          : 0
  let level = 1
  while (recursionDepth > 0 && level <= recursionDepth) {
    const recurseBuffer = [...chosen.values()]
      .filter((a) => !a.entry.excludeRecursion)
      .map((a) => a.content)
      .join('\n')
    if (!recurseBuffer.trim()) break
    const before = chosen.size
    scan(recurseBuffer, level)
    if (chosen.size === before) break
    level++
  }

  // 3) 分组竞争：同组条目只能留一个
  const byGroup = new Map<string, ActivatedEntry[]>()
  for (const a of chosen.values()) {
    if (!a.group) continue
    const list = byGroup.get(a.group) ?? []
    list.push(a)
    byGroup.set(a.group, list)
  }
  for (const [group, list] of byGroup) {
    if (list.length <= 1) continue
    const override = list.find((a) => a.entry.groupOverride)
    if (override) {
      for (const a of list) {
        if (a !== override) {
          chosen.delete(a.entry.uid)
          dropped.push({ entry: a.entry, why: `分组「${group}」被强制覆盖条目挤出` })
        }
      }
      continue
    }
    // 加权随机：useGroupScoring 时用命中评分加权，否则用 groupWeight
    // （ST world_info_use_group_scoring 是全局开关，条目级 useGroupScoring 可单独打开）
    const useScoring = ctx.useGroupScoring === true || list.some((a) => a.entry.useGroupScoring)
    const weights = list.map((a) => (useScoring ? Math.max(1, a.score) : Math.max(1, a.entry.groupWeight)))
    const total = weights.reduce((s, w) => s + w, 0)
    let roll = random() * total
    let keepIdx = 0
    for (let i = 0; i < weights.length; i++) {
      roll -= weights[i]
      if (roll <= 0) {
        keepIdx = i
        break
      }
    }
    list.forEach((a, i) => {
      if (i !== keepIdx) {
        chosen.delete(a.entry.uid)
        dropped.push({ entry: a.entry, why: `分组「${group}」竞争未选中` })
      }
    })
  }

  // 4) 排序与预算：ST 按 order 降序装填（order 大的先占位），忽略预算的条目直接进
  const sorted = [...chosen.values()].sort((a, b) => b.entry.order - a.entry.order)
  // ST world_info_budget_cap：绝对 token 上限，0 = 不限制
  const cap = ctx.budgetCap && ctx.budgetCap > 0 ? Math.min(ctx.budgetTokens, ctx.budgetCap) : ctx.budgetTokens
  const activated: ActivatedEntry[] = []
  let used = 0
  for (const a of sorted) {
    if (a.entry.ignoreBudget) {
      activated.push(a)
      continue
    }
    if (used + a.tokens > cap) {
      dropped.push({ entry: a.entry, why: `超出世界书预算（${cap} tokens）` })
      continue
    }
    used += a.tokens
    activated.push(a)
  }

  return { activated, dropped, timed, usedTokens: used }
}

/**
 * 推进定时效果状态。
 * ST 语义：本回合被激活的条目按 sticky 续命；未激活且处于 cooldown 的条目继续冷却。
 * 返回下一回合应使用的状态。
 */
export function advanceTimedEffects(
  activated: ActivatedEntry[],
  previous: TimedState
): TimedState {
  const next: TimedState = { sticky: {}, cooldown: {} }
  const activeUids = new Set(activated.map((a) => String(a.entry.uid)))

  for (const [uid, left] of Object.entries(previous.cooldown)) {
    if (left > 1) next.cooldown[uid] = left - 1
  }
  for (const [uid, left] of Object.entries(previous.sticky)) {
    if (left > 1) next.sticky[uid] = left - 1
  }
  for (const a of activated) {
    const uid = String(a.entry.uid)
    const sticky = a.entry.sticky ?? 0
    if (sticky > 0) next.sticky[uid] = Math.max(next.sticky[uid] ?? 0, sticky)
  }
  // 已进入冷却的条目在冷却期内不能被关键词重新拉起
  for (const uid of activeUids) {
    const entry = activated.find((a) => String(a.entry.uid) === uid)?.entry
    const cooldown = entry?.cooldown ?? 0
    if (cooldown > 0) next.cooldown[uid] = Math.max(next.cooldown[uid] ?? 0, cooldown)
  }
  return next
}

/** 处于冷却/粘滞期的 uid，调用方在下一回合应跳过关键词判定 */
export function isTimedLocked(entry: StWorldInfoEntry, timed: TimedState): boolean {
  const uid = String(entry.uid)
  if ((timed.cooldown[uid] ?? 0) > 0) return true
  return false
}

// ───────────────────────── 拼装 ─────────────────────────

export const POSITION_LABEL: Record<number, string> = {
  0: '角色设定之前',
  1: '角色设定之后',
  2: '作者注顶部',
  3: '作者注底部',
  4: '指定深度',
  5: '示例消息顶部',
  6: '示例消息底部',
  7: '出口（outlet）'
}

/**
 * 把同一位置的条目拼成注入块。
 *
 * 与酒馆保持一致的两点：
 * 1. 条目之间用单个换行 `\n` 连接（ST 是 `entries.join('\n')`，不是空行分段）
 * 2. 默认**不**给每条加「【标题】」前缀——ST 的 `world_info_include_names` 在当前版本
 *    是空选项，实际拼进 prompt 的只有 content。本项目把它做成可选项，默认关闭。
 * 3. 条目按 `order` 升序排列：ST 先按 order 降序排序再逐个 unshift，最终结果就是升序。
 */
export function formatWorldInfoBlock(
  items: ActivatedEntry[],
  header = '',
  includeEntryNames = false
): string {
  if (!items.length) return ''
  const body = [...items]
    .sort((a, b) => a.entry.order - b.entry.order)
    .map((a) => {
      const text = a.content
      if (!includeEntryNames) return text
      return a.entry.comment ? `【${a.entry.comment}】\n${text}` : text
    })
    .filter((s) => s.trim())
    .join('\n')
  if (!body) return ''
  return header ? `${header}\n${body}` : body
}

/** 按位置分组，供提示词管线决定插到哪 */
export function groupByPosition(activated: ActivatedEntry[]): Record<string, ActivatedEntry[]> {
  const groups: Record<string, ActivatedEntry[]> = {}
  for (const a of activated) {
    const key = String(a.position)
    ;(groups[key] ??= []).push(a)
  }
  return groups
}

/** 估算条目对上下文的影响，供世界书面板显示 */
export function measureEntries(entries: StWorldInfoEntry[]): {
  total: number
  enabled: number
  constant: number
  tokens: number
} {
  const enabled = entries.filter((e) => !e.disable)
  return {
    total: entries.length,
    enabled: enabled.length,
    constant: enabled.filter((e) => e.constant).length,
    tokens: enabled.reduce((s, e) => s + estimateTokens(e.content), 0)
  }
}
