/**
 * 世界书（World Book / Lorebook）· SillyTavern 兼容版
 *
 * 与原 huanjie 实现的差异：
 *   1. 条目直接以 ST 的 StWorldInfoEntry 存储，全字段保留（位置/深度/角色/概率/分组/定时/递归/过滤器）
 *   2. 导入支持 ST 导出的一切形态：entries 对象、entries 数组、条目数组、角色卡内嵌 character_book
 *   3. 导出写回 ST 结构，字段一一对应，可再导回酒馆继续编辑（无损往返）
 *   4. 触发交给 worldInfoEngine（ST 语义），本文件只负责存储、编排与注入
 *
 * 仍然保留旧版的对外 API（loadWorldBook / saveWorldBook / importWorldBookJson ...），
 * 让现有的世界书面板与游戏流程不用改调用方式。
 */

import {
  activateWorldInfo,
  advanceTimedEffects,
  emptyTimedState,
  formatWorldInfoBlock,
  measureEntries,
  normalizeWorldInfoEntry,
  type ActivatedEntry,
  type ActivationResult,
  type TimedState,
  type WorldInfoContext
} from '@/engine/ai/tavern/worldInfoEngine'
import { applyRegexScripts, describeRegexSync, syncEmbeddedRegex, type EmbeddedRegexSync } from '@/engine/ai/tavern/regexEngine'
import { REGEX_PLACEMENT, WI_POSITION, type StWorldInfoEntry } from '@/engine/ai/tavern/types'

export type WorldBookEntry = StWorldInfoEntry

export interface WorldBook {
  /** 多本管理时的书 id（激活书必有） */
  id?: string
  name: string
  entries: WorldBookEntry[]
  updatedAt: string
}

export interface BookMeta {
  id: string
  name: string
  count: number
}

interface BookRecord extends WorldBook {
  id: string
}

interface BookLibrary {
  books: BookRecord[]
  /** '' = 显式选择「默认（不使用世界书）」 */
  activeId: string
}

export const NO_BOOK_ID = ''
export const NO_BOOK_NAME = '默认（不使用世界书）'

const V3_KEY = 'huanjie_worldbooks_v3'
const V2_KEY = 'huanjie_worldbooks_v2'
const LEGACY_KEY = 'huanjie_worldbook_v1'
const TIMED_KEY = 'huanjie_wi_timed_v1'

const genBookId = (): string => `wbk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

// ───────────────────────── 存储 ─────────────────────────

function loadLibrary(): BookLibrary {
  try {
    const raw = localStorage.getItem(V3_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.books)) {
        const books: BookRecord[] = parsed.books
          .filter((b: any) => b && Array.isArray(b.entries))
          .map((b: any) => ({
            id: String(b.id),
            name: String(b.name || '未命名世界书'),
            updatedAt: String(b.updatedAt || new Date().toISOString()),
            entries: b.entries.map((e: any, i: number) => normalizeWorldInfoEntry(e, i))
          }))
        const rawActive = parsed.activeId
        let activeId = NO_BOOK_ID
        if (typeof rawActive === 'string') {
          activeId = books.some((b) => b.id === rawActive) ? rawActive : (books[0]?.id ?? NO_BOOK_ID)
        } else {
          activeId = books[0]?.id ?? NO_BOOK_ID
        }
        return { books, activeId }
      }
    }
  } catch (err) {
    console.warn('[世界书] 读取失败：', err)
  }

  // v2 / v1 迁移：旧版只存了简化字段，这里补全成 ST 结构
  for (const key of [V2_KEY, LEGACY_KEY]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const p = JSON.parse(raw)
      const rawBooks = Array.isArray(p?.books)
        ? p.books
        : p?.entries
          ? [{ name: p.name, entries: p.entries }]
          : []
      if (!rawBooks.length) continue
      const books: BookRecord[] = rawBooks.map((b: any) => ({
        id: genBookId(),
        name: String(b.name || '我的世界书'),
        updatedAt: new Date().toISOString(),
        entries: (b.entries as any[]).map((e, i) => normalizeWorldInfoEntry(e, i))
      }))
      const lib: BookLibrary = { books, activeId: books[0]?.id ?? NO_BOOK_ID }
      saveLibrary(lib)
      return lib
    } catch (err) {
      console.warn(`[世界书] ${key} 迁移失败：`, err)
    }
  }
  return { books: [], activeId: NO_BOOK_ID }
}

function saveLibrary(lib: BookLibrary): void {
  try {
    localStorage.setItem(V3_KEY, JSON.stringify(lib))
  } catch (err) {
    console.error('[世界书] 保存失败（可能超出 localStorage 配额）：', err)
  }
}

// ───────────────────────── 多本管理 ─────────────────────────

export function listBooks(): BookMeta[] {
  return loadLibrary().books.map((b) => ({ id: b.id, name: b.name, count: b.entries.length }))
}

export function getActiveBookId(): string {
  return loadLibrary().activeId
}

export function hasActiveWorldBook(): boolean {
  const lib = loadLibrary()
  return lib.activeId !== NO_BOOK_ID && lib.books.some((b) => b.id === lib.activeId)
}

export function setActiveBook(id: string): void {
  const lib = loadLibrary()
  if (id === NO_BOOK_ID || lib.books.some((b) => b.id === id)) {
    lib.activeId = id
    saveLibrary(lib)
  }
}

export function addBook(name: string): BookRecord {
  const lib = loadLibrary()
  const book: BookRecord = {
    id: genBookId(),
    name: name.trim() || '新世界书',
    entries: [],
    updatedAt: new Date().toISOString()
  }
  lib.books.push(book)
  lib.activeId = book.id
  saveLibrary(lib)
  return book
}

export function deleteBook(id: string): void {
  const lib = loadLibrary()
  lib.books = lib.books.filter((b) => b.id !== id)
  if (lib.activeId === id) lib.activeId = lib.books[0]?.id ?? NO_BOOK_ID
  saveLibrary(lib)
}

export function renameBook(id: string, name: string): void {
  const lib = loadLibrary()
  const b = lib.books.find((x) => x.id === id)
  if (b && name.trim()) {
    b.name = name.trim()
    saveLibrary(lib)
  }
}

export function loadWorldBook(): WorldBook {
  const lib = loadLibrary()
  const active = lib.activeId === NO_BOOK_ID ? undefined : lib.books.find((b) => b.id === lib.activeId)
  if (active) return { ...active }
  return { id: NO_BOOK_ID, name: NO_BOOK_NAME, entries: [], updatedAt: new Date().toISOString() }
}

export function saveWorldBook(book: WorldBook): void {
  const lib = loadLibrary()
  const targetId = book.id || lib.activeId
  if (!targetId && lib.books.length > 0) return
  let record = targetId ? lib.books.find((b) => b.id === targetId) : undefined
  if (!record) {
    record = {
      id: genBookId(),
      name: book.name || '我的世界书',
      entries: book.entries,
      updatedAt: new Date().toISOString()
    }
    lib.books.push(record)
    lib.activeId = record.id
  } else {
    record.name = book.name || record.name
    record.entries = book.entries
    record.updatedAt = new Date().toISOString()
  }
  saveLibrary(lib)
}

export function clearWorldBook(): void {
  const book = loadWorldBook()
  saveWorldBook({ ...book, entries: [] })
}

export function toggleEntry(uid: number, enabled: boolean): WorldBook {
  const book = loadWorldBook()
  const target = book.entries.find((e) => e.uid === uid)
  if (target) {
    target.disable = !enabled
    saveWorldBook(book)
  }
  return book
}

export function removeEntry(uid: number): WorldBook {
  const book = loadWorldBook()
  book.entries = book.entries.filter((e) => e.uid !== uid)
  saveWorldBook(book)
  return book
}

/** 新增/更新单条（编辑器用） */
export function upsertEntry(entry: StWorldInfoEntry): WorldBook {
  const book = loadWorldBook()
  const idx = book.entries.findIndex((e) => e.uid === entry.uid)
  if (idx >= 0) book.entries[idx] = entry
  else book.entries.push(entry)
  saveWorldBook(book)
  return book
}

export function createEntry(partial: Partial<StWorldInfoEntry> = {}): StWorldInfoEntry {
  const book = loadWorldBook()
  const nextUid = book.entries.reduce((m, e) => Math.max(m, e.uid), -1) + 1
  return normalizeWorldInfoEntry(
    {
      uid: nextUid,
      comment: '新条目',
      content: '',
      key: [],
      keysecondary: [],
      position: WI_POSITION.before,
      order: 100,
      depth: 4,
      ...partial
    },
    nextUid
  )
}

// ───────────────────────── 导入 / 导出 ─────────────────────────

export interface ImportResult {
  ok: boolean
  book?: WorldBook
  total: number
  imported: number
  skipped: number
  bookName: string
  error?: string
  /** 各字段的兼容情况，导入后展示 */
  warnings: string[]
  /** [导入即开启] 文件里夹带的酒馆正则（部分整合包会把正则塞进世界书 json） */
  regexSync?: EmbeddedRegexSync
}

/** 从任意形态中抽取条目数组 */
export function extractWorldInfoEntries(parsed: any): any[] {
  if (Array.isArray(parsed)) return parsed
  if (!parsed || typeof parsed !== 'object') return []

  // 角色卡：{ data: { character_book: { entries: [] } } }
  const book = parsed?.data?.character_book ?? parsed?.character_book ?? parsed?.data?.characterBook
  if (book && Array.isArray(book.entries)) return book.entries

  const src =
    parsed.entries ?? parsed.Entries ?? parsed.条目 ?? parsed.data?.entries ?? parsed.world_info
  if (Array.isArray(src)) return src
  if (src && typeof src === 'object') return Object.values(src)

  // 单条目贴在一个对象里
  if (parsed.content && (parsed.key || parsed.keys)) return [parsed]
  return []
}

export function detectBookName(parsed: any, fileName: string): string {
  return (
    String(
      parsed?.name ??
        parsed?.data?.character_book?.name ??
        parsed?.originalData?.name ??
        parsed?.data?.name ??
        ''
    ).trim() ||
    String(fileName || '')
      .replace(/\.(json|txt)$/i, '')
      .trim() ||
    '导入的世界书'
  )
}

/** 检查条目里出现了哪些「酒馆有、本项目也会照做」的特性，导入后汇总提示 */
function describeFeatures(entries: StWorldInfoEntry[]): string[] {
  const notes: string[] = []
  const atDepth = entries.filter((e) => e.position === WI_POSITION.atDepth).length
  if (atDepth) notes.push(`${atDepth} 条使用「指定深度」插入，按深度插进对话历史`)
  const outlet = entries.filter((e) => e.position === WI_POSITION.outlet).length
  if (outlet) notes.push(`${outlet} 条使用 outlet 出口，已按「角色之前」注入（本项目无 outlet 管线）`)
  const recursion = entries.filter((e) => e.excludeRecursion || e.preventRecursion).length
  if (recursion) notes.push(`${recursion} 条带递归控制，按酒馆递归语义执行`)
  const vectors = entries.filter((e) => e.vectorized).length
  if (vectors) notes.push(`${vectors} 条标记为向量化：关键词机制照常工作，向量检索走「向量模型」槽位`)
  const timed = entries.filter((e) => e.sticky || e.cooldown || e.delay).length
  if (timed) notes.push(`${timed} 条带 sticky/cooldown/delay 定时效果，按回合推进`)
  return notes
}

export function importWorldBookJson(text: string, fileName = ''): ImportResult {
  const fail = (error: string): ImportResult => ({
    ok: false,
    total: 0,
    imported: 0,
    skipped: 0,
    bookName: '',
    error,
    warnings: []
  })

  let parsed: any
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    return fail(`JSON 解析失败：${err instanceof Error ? err.message : '未知错误'}`)
  }

  const rawEntries = extractWorldInfoEntries(parsed)
  if (!rawEntries.length) {
    return fail('没有找到世界书条目。支持酒馆导出的 entries 结构、条目数组、角色卡内嵌 character_book。')
  }

  const entries: StWorldInfoEntry[] = []
  let skipped = 0
  rawEntries.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object' || !Object.keys(raw).length) {
      skipped++
      return
    }
    const e = normalizeWorldInfoEntry(raw, i)
    entries.push({ ...e, uid: entries.length })
  })

  if (!entries.length) return fail('解析出的条目全部为空。')

  const bookName = detectBookName(parsed, fileName)
  const book = addBook(bookName)
  const saved: WorldBook = {
    id: book.id,
    name: book.name,
    entries,
    updatedAt: new Date().toISOString()
  }
  saveWorldBook(saved)

  // [导入即开启] 世界书 json / 角色卡内嵌 character_book 里若夹带 regex_scripts，
  // 一并写进正则池并置为启用；纯世界书文件通常没有这一项，此时 found 为 0，静默跳过。
  const regexSync = syncEmbeddedRegex(parsed, 'global')
  const warnings = describeFeatures(entries)
  const regexNote = describeRegexSync(regexSync)
  if (regexNote) warnings.push(`${regexNote}（可在「系统设置 → 酒馆兼容 → 正则」查看与开关）`)

  return {
    ok: true,
    book: saved,
    total: rawEntries.length,
    imported: entries.length,
    skipped,
    bookName,
    warnings,
    ...(regexSync.found ? { regexSync } : {})
  }
}

/** 导出为酒馆可直接导入的结构（entries 以 uid 为键，与 ST 导出一致） */
export function exportWorldBookJson(bookId?: string): string {
  const lib = loadLibrary()
  const target = bookId ? lib.books.find((b) => b.id === bookId) : loadWorldBook()
  const book = target ?? { name: NO_BOOK_NAME, entries: [] as WorldBookEntry[] }
  const entries: Record<string, unknown> = {}
  book.entries.forEach((e, i) => {
    entries[String(i)] = { ...e, uid: i }
  })
  return JSON.stringify(
    {
      name: book.name,
      entries,
      originalData: { name: book.name, entries }
    },
    null,
    2
  )
}

/** 导出为「数组 + 全字段」格式，方便别的工具读取 */
export function exportWorldBookArray(bookId?: string): string {
  const lib = loadLibrary()
  const target = bookId ? lib.books.find((b) => b.id === bookId) : loadWorldBook()
  return JSON.stringify(target?.entries ?? [], null, 2)
}

// ───────────────────────── 定时效果 ─────────────────────────

interface TimedStore {
  bookId: string
  turn: number
  state: TimedState
}

function loadTimed(bookId: string): TimedStore {
  try {
    const raw = localStorage.getItem(TIMED_KEY)
    if (raw) {
      const all = JSON.parse(raw) as Record<string, TimedStore>
      if (all[bookId]) return { ...all[bookId], bookId }
    }
  } catch {
    /* 忽略损坏数据 */
  }
  return { bookId, turn: 0, state: emptyTimedState() }
}

function saveTimed(store: TimedStore): void {
  try {
    const raw = localStorage.getItem(TIMED_KEY)
    const all = raw ? (JSON.parse(raw) as Record<string, TimedStore>) : {}
    all[store.bookId] = store
    localStorage.setItem(TIMED_KEY, JSON.stringify(all))
  } catch {
    /* 忽略 */
  }
}

/** 新开一局时清空定时效果，避免上一局的 sticky 影响新档 */
export function resetTimedEffects(bookId?: string): void {
  const id = bookId || getActiveBookId()
  if (!id) return
  saveTimed({ bookId: id, turn: 0, state: emptyTimedState() })
}

// ───────────────────────── 触发与注入 ─────────────────────────

export interface InjectionOptions {
  /** 由近到远的消息（第 0 条 = 本轮玩家输入） */
  messages: string[]
  globalScanDepth?: number
  globalMatchWholeWords?: boolean
  globalCaseSensitive?: boolean
  recursionDepth?: number
  recursive?: boolean
  minActivations?: number
  minActivationsDepthMax?: number
  useGroupScoring?: boolean
  budgetCap?: number
  includeEntryNames?: boolean
  /** 上下文 token 预算的百分比（酒馆默认 25%） */
  budgetPercent?: number
  /** 上下文总 token（用于换算预算） */
  contextTokens?: number
  characterDescription?: string
  characterPersonality?: string
  scenario?: string
  personaDescription?: string
  characterName?: string
  characterTags?: string[]
}

export interface WorldInfoInjection {
  /** 角色设定之前（position = before） */
  before: string
  /** 角色设定之后（position = after） */
  after: string
  /** 作者注顶部（position = ANTop） */
  anTop: string
  /** 作者注底部（position = ANBottom） */
  anBottom: string
  /** 示例消息顶部（position = EMTop） */
  emTop: string
  /** 示例消息底部（position = EMBottom） */
  emBottom: string
  /** 出口（position = outlet）：本项目无 outlet 管线，按 outletName 归堆，由调用方决定落点 */
  outlets: Record<string, string>
  /** 按深度插入对话的条目 */
  atDepth: Array<{ content: string; depth: number; role: 0 | 1 | 2 }>
  usedTokens: number
  budgetTokens: number
  result: ActivationResult | null
}

const EMPTY_INJECTION: WorldInfoInjection = {
  before: '',
  after: '',
  anTop: '',
  anBottom: '',
  emTop: '',
  emBottom: '',
  outlets: {},
  atDepth: [],
  usedTokens: 0,
  budgetTokens: 0,
  result: null
}

/** 核心：跑一次激活并给出可直接拼装的分块 */
export function collectWorldInfoInjection(opts: InjectionOptions): WorldInfoInjection {
  if (!hasActiveWorldBook()) return EMPTY_INJECTION
  const book = loadWorldBook()
  if (!book.entries.length) return EMPTY_INJECTION

  const bookId = book.id || 'default'
  const timedStore = loadTimed(bookId)
  const settings = loadWorldInfoSettings()
  const contextTokens = opts.contextTokens ?? settings.contextTokens
  const budgetPercent = opts.budgetPercent ?? settings.budgetPercent
  const budgetTokens = Math.floor(contextTokens * (budgetPercent / 100))

  const ctx: WorldInfoContext = {
    messages: opts.messages.filter((m) => typeof m === 'string'),
    characterDescription: opts.characterDescription,
    characterPersonality: opts.characterPersonality,
    scenario: opts.scenario,
    personaDescription: opts.personaDescription,
    characterName: opts.characterName,
    characterTags: opts.characterTags,
    globalScanDepth: opts.globalScanDepth ?? settings.globalScanDepth,
    globalMatchWholeWords: opts.globalMatchWholeWords ?? settings.globalMatchWholeWords,
    globalCaseSensitive: opts.globalCaseSensitive ?? settings.globalCaseSensitive,
    recursionDepth: opts.recursionDepth ?? settings.recursionDepth,
    recursive: opts.recursive ?? settings.recursive,
    minActivations: opts.minActivations ?? settings.minActivations,
    minActivationsDepthMax: opts.minActivationsDepthMax ?? settings.minActivationsDepthMax,
    useGroupScoring: opts.useGroupScoring ?? settings.useGroupScoring,
    budgetCap: opts.budgetCap ?? settings.budgetCap,
    includeEntryNames: opts.includeEntryNames ?? settings.includeEntryNames,
    budgetTokens,
    turn: timedStore.turn,
    forcedUids: Object.keys(timedStore.state.sticky)
      .filter((uid) => (timedStore.state.sticky[uid] ?? 0) > 0)
      .map((uid) => Number(uid)),
    // 世界书正文也要过「作用位置 = 世界书」的正则脚本（酒馆同款行为）
    transformContent: (text) => applyRegexScripts(text, REGEX_PLACEMENT.WORLD_INFO, { isPrompt: true })
  }

  const result = activateWorldInfo(book.entries, ctx)
  const nextTimed = advanceTimedEffects(result.activated, timedStore.state)
  saveTimed({ bookId, turn: timedStore.turn + 1, state: nextTimed })

  const withNames = ctx.includeEntryNames === true
  const bucket: Record<number, ActivatedEntry[]> = {}
  const atDepth: WorldInfoInjection['atDepth'] = []
  const outlets: Record<string, string[]> = {}

  for (const item of result.activated) {
    if (item.position === WI_POSITION.atDepth) {
      atDepth.push({ content: formatWorldInfoBlock([item], '', withNames), depth: item.depth, role: item.role })
      continue
    }
    if (item.position === WI_POSITION.outlet) {
      // ST 要求 outlet 必须带 outletName，否则跳过；这里用『未命名出口』兜底
      const name = item.entry.outletName || '未命名出口'
      outlets[name] = [...(outlets[name] ?? []), item.content]
      continue
    }
    ;(bucket[item.position] ??= []).push(item)
  }

  return {
    before: formatWorldInfoBlock(bucket[WI_POSITION.before] ?? [], '', withNames),
    after: formatWorldInfoBlock(bucket[WI_POSITION.after] ?? [], '', withNames),
    anTop: formatWorldInfoBlock(bucket[WI_POSITION.ANTop] ?? [], '', withNames),
    anBottom: formatWorldInfoBlock(bucket[WI_POSITION.ANBottom] ?? [], '', withNames),
    emTop: formatWorldInfoBlock(bucket[WI_POSITION.EMTop] ?? [], '', withNames),
    emBottom: formatWorldInfoBlock(bucket[WI_POSITION.EMBottom] ?? [], '', withNames),
    outlets: Object.fromEntries(Object.entries(outlets).map(([k, v]) => [k, v.filter(Boolean).join('\n')])),
    atDepth,
    usedTokens: result.usedTokens,
    budgetTokens,
    result
  }
}

const BEFORE_HEADER = '# 世界设定（以下为既定事实，叙事与判定必须严格遵守，不得与之矛盾）'

/** 所有「字符串型」注入桶，按酒馆的位置顺序排列（旧接口把它们合成一段时用） */
function joinAllBuckets(injection: WorldInfoInjection): string[] {
  return [
    injection.before,
    injection.after,
    injection.anTop,
    injection.anBottom,
    injection.emTop,
    injection.emBottom,
    ...Object.values(injection.outlets)
  ].filter(Boolean)
}

/** 旧接口：单一扫描文本 → 注入块（兼容既有调用点） */
export function buildWorldBookInjection(scanText: string): string {
  if (!hasActiveWorldBook()) return ''
  const injection = collectWorldInfoInjection({ messages: [scanText] })
  const blocks = joinAllBuckets(injection)
  if (!blocks.length) return ''
  return `${BEFORE_HEADER}\n${blocks.join('\n')}`
}

/** 开局注入：没有正文可扫描时，用常驻 + 启用的前若干条铺底 */
export function buildOpeningWorldBookInjection(scanText: string): string {
  if (!hasActiveWorldBook()) return ''
  const book = loadWorldBook()
  const enabled = book.entries.filter((e) => !e.disable)
  if (!enabled.length) return ''

  const injection = collectWorldInfoInjection({ messages: [scanText], budgetPercent: 20 })
  const blocks = joinAllBuckets(injection)
  if (blocks.length) {
    return `${BEFORE_HEADER}\n${blocks.join('\n')}`
  }
  // 一条都没命中：取 order 靠前的启用条目做世界观底料
  const fallback = [...enabled].sort((a, b) => a.order - b.order).slice(0, 8)
  const body = fallback
    .map((e) => (e.content || '').trim())
    .filter(Boolean)
    .join('\n')
  return body ? `${BEFORE_HEADER}\n${body}` : ''
}

/** 兼容旧接口：返回命中的条目（供 UI 展示「本轮命中」） */
export function matchEntries(scanText: string): Array<{ entry: WorldBookEntry; reason: string }> {
  if (!hasActiveWorldBook()) return []
  const book = loadWorldBook()
  const s = loadWorldInfoSettings()
  const result = activateWorldInfo(book.entries, {
    messages: [scanText],
    globalScanDepth: s.globalScanDepth,
    globalMatchWholeWords: s.globalMatchWholeWords,
    globalCaseSensitive: s.globalCaseSensitive,
    recursive: s.recursive,
    recursionDepth: s.recursionDepth,
    budgetTokens: 12000,
    turn: 0
  })
  return result.activated.map((a) => ({ entry: a.entry, reason: a.reason }))
}

export function getWorldBookStats(): {
  total: number
  enabled: number
  constant: number
  tokens: number
} {
  const book = loadWorldBook()
  return measureEntries(book.entries)
}

/** 世界书设置（对应酒馆的全局 WI 设置，字段名逐一对齐 ST 的 world_info_* 选项） */
export interface WorldInfoSettings {
  /** ST world_info_scan_depth：全局扫描深度 */
  globalScanDepth: number
  /** ST world_info_match_whole_words */
  globalMatchWholeWords: boolean
  /** ST world_info_case_sensitive */
  globalCaseSensitive: boolean
  /** ST world_info_recursive：递归扫描总开关 */
  recursive: boolean
  /** ST world_info_max_recursion_steps：递归步数上限 */
  recursionDepth: number
  /** ST world_info_budget：上下文百分比 */
  budgetPercent: number
  /** ST world_info_budget_cap：绝对 token 上限（0 = 不限制） */
  budgetCap: number
  /** ST world_info_include_names：注入时是否带条目标题（默认关闭，与 ST 实际行为一致） */
  includeEntryNames: boolean
  /** ST world_info_use_group_scoring：分组按命中分加权 */
  useGroupScoring: boolean
  /** ST world_info_min_activations：最少激活条目数 */
  minActivations: number
  /** ST world_info_min_activations_depth_max：为凑够最少激活数加深扫描的上限 */
  minActivationsDepthMax: number
  /** 上下文总 token（用于换算预算） */
  contextTokens: number
}

const SETTINGS_KEY = 'huanjie_wi_settings_v1'

const DEFAULT_WI_SETTINGS: WorldInfoSettings = {
  globalScanDepth: 4,
  globalMatchWholeWords: false,
  globalCaseSensitive: false,
  recursive: false,
  recursionDepth: 0,
  budgetPercent: 25,
  budgetCap: 0,
  includeEntryNames: false,
  useGroupScoring: false,
  minActivations: 0,
  minActivationsDepthMax: 0,
  contextTokens: 32000
}

export function loadWorldInfoSettings(): WorldInfoSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) {
      const p = JSON.parse(raw) as Record<string, unknown>
      const num = (k: string, fallback: number) => {
        const v = Number(p[k])
        return Number.isFinite(v) ? v : fallback
      }
      const bool = (k: string, fallback: boolean) => (typeof p[k] === 'boolean' ? (p[k] as boolean) : fallback)
      return {
        globalScanDepth: num('globalScanDepth', DEFAULT_WI_SETTINGS.globalScanDepth),
        globalMatchWholeWords: bool('globalMatchWholeWords', DEFAULT_WI_SETTINGS.globalMatchWholeWords),
        globalCaseSensitive: bool('globalCaseSensitive', DEFAULT_WI_SETTINGS.globalCaseSensitive),
        recursive: bool('recursive', DEFAULT_WI_SETTINGS.recursive),
        recursionDepth: num('recursionDepth', DEFAULT_WI_SETTINGS.recursionDepth),
        budgetPercent: num('budgetPercent', DEFAULT_WI_SETTINGS.budgetPercent),
        budgetCap: num('budgetCap', DEFAULT_WI_SETTINGS.budgetCap),
        includeEntryNames: bool('includeEntryNames', DEFAULT_WI_SETTINGS.includeEntryNames),
        useGroupScoring: bool('useGroupScoring', DEFAULT_WI_SETTINGS.useGroupScoring),
        minActivations: num('minActivations', DEFAULT_WI_SETTINGS.minActivations),
        minActivationsDepthMax: num('minActivationsDepthMax', DEFAULT_WI_SETTINGS.minActivationsDepthMax),
        contextTokens: num('contextTokens', DEFAULT_WI_SETTINGS.contextTokens)
      }
    }
  } catch {
    /* 用默认值 */
  }
  return { ...DEFAULT_WI_SETTINGS }
}

export function saveWorldInfoSettings(patch: Partial<WorldInfoSettings>): WorldInfoSettings {
  const next = { ...loadWorldInfoSettings(), ...patch }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
  return next
}
