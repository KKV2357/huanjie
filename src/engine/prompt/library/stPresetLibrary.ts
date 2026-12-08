/**
 * ST 预设库 —— 多份 SillyTavern 预设的持久化与激活管理
 *
 * [本地增强] 参照独立前端的预设管理形态：
 *   - 支持保存多份预设，下拉切换「当前生效」的那份
 *   - 每份预设内条目可逐条开关、上下排序
 *   - 激活预设的启用条目自动合并写入提示词体系的「预设附加指令」（presetExtra），
 *     复用既有拼装管线，游戏逻辑零改动
 *
 * 存储用 localStorage（一份预设约 12KB，几十份毫无压力）。
 */
import { promptStorage } from '@/engine/prompt/library/promptStorage'
import { mergeSelectedEntries, type StPresetEntry } from '@/engine/prompt/library/stPresetImport'
import {
  buildPresetPlan,
  extractPresetRegex,
  extractSampling,
  isStChatPreset,
  type PresetMarkerContext,
  type PresetPlan
} from '@/engine/prompt/library/presetPipeline'
import type { StRegexScript } from '@/engine/ai/tavern/types'
// [预设绑定正则] 内嵌正则写入统一正则池并打上预设归属，切预设时整套开关
import {
  syncEmbeddedRegex,
  applyPresetRegexScope,
  registerRegexScopeProvider,
  registerRegexPresetCatalogProvider,
  type EmbeddedRegexSync,
} from '@/engine/ai/tavern/regexEngine'
// [自动 NSFW 切换] 只读一层 id 解析，本模块不 import aiService / store，无循环依赖
import { resolveMainPresetOverrideId } from '@/engine/prompt/autoNsfwSwitch'

const STORAGE_KEY = 'huanjie_st_presets_v1'

export interface StPresetData {
  id: string
  name: string
  entries: StPresetEntry[]
  /** 预设整体启用开关：停用后 presetExtra 关闭，条目再多也不注入 */
  enabled: boolean
  importedAt: string
  /**
   * [酒馆兼容] 导入时的原始 JSON。
   * 保留它才能做到「条目顺序 / marker 落位 / 采样参数 / 内嵌正则」全部按原样执行，
   * 也才能在导出时写回酒馆可读的结构。
   */
  raw?: unknown
  /** 从原始 JSON 抽出的采样参数（temperature / top_p / max_tokens …） */
  sampling?: Record<string, number>
  /** 预设内嵌正则脚本（extensions.regex_scripts） */
  regexScripts?: StRegexScript[]
  /**
   * [导入即开启] 上次导入时把内嵌正则同步进正则池的结果。
   * 仅用于导入后的提示文案，不参与运行时逻辑。
   */
  regexSync?: EmbeddedRegexSync
  /**
   * 导入源文件的内容指纹（FNV-1a + 长度）。
   * 剧情预设里的 EJS 随机表达式每次解析结果不同，光靠 entries 判重会漏；
   * 指纹取自解析前的原始 JSON，同一份文件必定同指纹。
   */
  sourceFingerprint?: string
}

interface PresetLibrary {
  presets: StPresetData[]
  activeId: string | null
}

const emptyLibrary = (): PresetLibrary => ({ presets: [], activeId: null })

const genId = (): string => `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

// [预设正则作用域] 把「本轮真正生效的预设」与「所有预设自带的正则」交给正则引擎。
// 这样即使某条执行路径没经过预设库，也能在正则引擎里按当前预设过滤，
// 并把旧导入、没打 __presetId 的脚本认领回原预设。
registerRegexScopeProvider(() => {
  try {
    return getRuntimePreset()?.id ?? null
  } catch {
    return null
  }
})
registerRegexPresetCatalogProvider(() =>
  listPresets().map((p) => ({
    presetId: p.id,
    scripts: p.regexScripts ?? extractPresetRegex(p.raw),
  })),
)

function loadLibrary(): PresetLibrary {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyLibrary()
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.presets)) return emptyLibrary()
    const presets = parsed.presets.filter((p: any) => p && Array.isArray(p.entries))
    // 激活 id 指向一份不存在的预设（被删 / 存档搬迁 / 手改过 localStorage）时，
    // 旧代码会一直保留这个坏 id，于是「当前预设」永远为空、列表里看着像全都没生效。
    // 读的时候就地纠正，比等到下次切换才发现要好。
    const ids = new Set(presets.map((p: StPresetData) => p.id))
    const activeId = typeof parsed.activeId === 'string' && ids.has(parsed.activeId) ? parsed.activeId : null
    return { presets, activeId }
  } catch (err) {
    console.warn('[预设库] 读取失败，按空库处理：', err)
    return emptyLibrary()
  }
}

/**
 * 写库。**这是唯一会抛错的地方**，而且必须把原因说清楚。
 *
 * 以前这里是裸的 `localStorage.setItem`：份额满时后端抛的 QuotaExceededError 一路
 * 冒到导入按钮的 catch，界面只显示一句笼统的「导入失败」，玩家唯一的感受就是
 * 「这个预设导不进去」。删掉一份又能导了 —— 看起来就像「只能有一个预设」。
 * 所以这里把「存储满」翻译成能照着做的提示，其余异常也带上原文。
 */
function saveLibrary(lib: PresetLibrary): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lib))
  } catch (error) {
    const name = (error as { name?: string })?.name || ''
    const message = error instanceof Error ? error.message : String(error)
    if (/quota/i.test(name) || /quota|exceed|storage full/i.test(message)) {
      const mb = (libraryUsageChars(lib) / 1024 / 1024).toFixed(1)
      throw new Error(
        `本地存储已满，这份预设没能写进去（当前 ${lib.presets.length} 份预设约 ${mb} MB）。` +
        `请先「导出」不用的预设再删除，腾出空间后重试`
      )
    }
    throw new Error(`预设库写入失败：${message}`)
  }
}

/** 预设库当前占用的字符数（含 raw 原文），用于界面提示与配额排查 */
function libraryUsageChars(lib: PresetLibrary): number {
  try {
    return JSON.stringify(lib).length
  } catch {
    return 0
  }
}

/** 给界面用：体量与份数，帮助用户在被配额挡住之前先看到趋势 */
export function presetLibraryUsage(): { count: number; chars: number; label: string } {
  const lib = loadLibrary()
  const chars = libraryUsageChars(lib)
  return {
    count: lib.presets.length,
    chars,
    label: `${(chars / 1024 / 1024).toFixed(2)} MB`
  }
}

/** 同名预设加序号，避免下拉里出现两个一模一样的名字（看着像重复导入失败） */
function uniquePresetName(lib: PresetLibrary, name: string): string {
  const base = name.trim() || '未命名预设'
  if (!lib.presets.some((p) => p.name === base)) return base
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base}（${i}）`
    if (!lib.presets.some((p) => p.name === candidate)) return candidate
  }
  return `${base}（${Date.now().toString(36)}）`
}

/** 把任意 JSON 稳定地序列化成文本（键序由 JSON.parse 保持，够用） */
function rawTextOf(value: unknown): string {
  if (value === undefined || value === null) return ''
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

/** FNV-1a 非加密哈希：几 MB 的原文一次线性扫描，毫秒级，足够判重 */
function fingerprintOf(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${hash.toString(16).padStart(8, '0')}:${text.length}`
}

/**
 * 判断「这次导入的是不是库里已经有的那一份」。
 *
 * 优先比**解析前原始文件**的指纹：剧情预设里的 EJS 随机表达式每次解析出的
 * entries 都不一样，用 entries 判重等于没判。老数据没存指纹时退回条目全文哈希，
 * 不只看首尾 48 字 —— 长文本中间改一个字、总长度不变的情况以前会被误判成重复。
 */
function samePresetContent(preset: StPresetData, entries: StPresetEntry[], raw?: unknown): boolean {
  if (preset.entries.length !== entries.length) return false
  const incomingRaw = rawTextOf(raw)
  if (preset.sourceFingerprint && incomingRaw) {
    return preset.sourceFingerprint === fingerprintOf(incomingRaw)
  }
  const sig = (list: StPresetEntry[]) => fingerprintOf(
    list.map((e) => `${e.identifier}\u0001${e.content}\u0001${e.enabled ? 1 : 0}\u0001${e.importable ? 1 : 0}`).join('\u0002')
  )
  if (sig(preset.entries) !== sig(entries)) return false
  return rawTextOf(preset.raw).length === incomingRaw.length
}

/** 激活预设的启用条目合并写入 presetExtra（游戏拼装管线直接消费） */
export async function syncActiveToPromptExtra(): Promise<void> {
  const lib = loadLibrary()
  const active = lib.presets.find((p) => p.id === lib.activeId)
  if (!active || !active.enabled) {
    // 没有激活预设或整体停用：清空并停用 presetExtra
    await promptStorage.save('presetExtra', '', false)
    return
  }
  // 只挑「已启用且可导入」的条目。
  // 注意 importable 现在的含义是「宏引擎渲染得出内容」，不再是「没有酒馆宏」——
  // 噪声锚点 / 变量初始化 / 总装图都是 importable=true，它们的原文很长但渲染后很短。
  const selected = new Set(active.entries.filter((e) => e.enabled && e.importable).map((e) => e.identifier))
  const merged = mergeSelectedEntries(active.entries as StPresetEntry[], selected)
  await promptStorage.save('presetExtra', merged, true)
}

export function listPresets(): StPresetData[] {
  return loadLibrary().presets
}

export function getActivePreset(): StPresetData | null {
  const lib = loadLibrary()
  return lib.presets.find((p) => p.id === lib.activeId) || null
}

/** 按 id 取预设（不改变激活状态），自动 NSFW 切换的两套预设靠它取 */
export function getPresetById(id: string | null | undefined): StPresetData | null {
  if (!id) return null
  return loadLibrary().presets.find((p) => p.id === id) || null
}

export function getActiveId(): string | null {
  return loadLibrary().activeId
}

/** 保存结果：`reused` 表示库里已有完全相同的一份，这次只是切了过去，没有新增 */
export interface SavePresetResult {
  preset: StPresetData
  reused: boolean
}

/**
 * 保存一份预设并设为激活。
 *
 * 三条规则（都是「反复导入就报错 / 只能留一份」的直接对策）：
 *   1. 内容完全相同的旧预设 → 不再 push 第二份，直接切到它（`reused: true`）。
 *      反复导入同一份文件不会再把库撑大，也就不会撞配额。
 *   2. 名字撞了但内容不同 → 自动加序号（`某某（2）`），下拉里不出现两个同名项。
 *   3. 写库失败（配额满）→ 抛带处理建议的错误，界面照原文显示，不再是一句「导入失败」。
 */
export async function savePreset(
  name: string,
  entries: StPresetEntry[],
  raw?: unknown
): Promise<SavePresetResult> {
  const lib = loadLibrary()
  const isSt = isStChatPreset(raw)
  // 指纹取自**解析前**的源文件：剧情预设的 EJS 随机值会让 entries 每次都不同。
  // 一份预设动辄几百 KB，只序列化一次，别为了算哈希把大对象 stringify 两遍。
  const fingerprintSource = rawTextOf(raw)
  const sourceFingerprint = fingerprintSource ? fingerprintOf(fingerprintSource) : undefined

  // 1) 同一份内容已经在库里：切过去即可，不新增
  const duplicate = lib.presets.find((p) => samePresetContent(p, entries, raw))
  if (duplicate) {
    lib.activeId = duplicate.id
    saveLibrary(lib)
    // 重导已存在的预设还要能把正则补回来：用户可能在设置页删过脚本，
    // 或者脚本被另一份同 id 的预设抢占过归属。以前 duplicate 分支完全不碰正则池。
    let regexSync = duplicate.regexSync
    if (isSt) {
      const synced = syncEmbeddedRegex(raw, 'preset', { presetId: duplicate.id })
      if (synced?.found) regexSync = synced
    }
    resyncRegexScope(lib)
    await syncActiveToPromptExtra()
    const preset = regexSync && regexSync !== duplicate.regexSync
      ? { ...duplicate, regexSync }
      : duplicate
    return { preset, reused: true }
  }

  const presetId = genId()
  const preset: StPresetData = {
    id: presetId,
    name: uniquePresetName(lib, name),
    entries,
    enabled: true,
    importedAt: new Date().toISOString(),
    ...(sourceFingerprint ? { sourceFingerprint } : {}),
    ...(isSt
      ? {
          raw,
          sampling: extractSampling(raw as Record<string, unknown>),
          regexScripts: extractPresetRegex(raw),
        }
      : {})
  }
  lib.presets.push(preset)
  lib.activeId = preset.id
  // 先落库再同步正则：syncEmbeddedRegex 会立刻写正则池，如果随后写库撞配额失败，
  // 池里就会留下归属到一个「库里不存在的预设」的孤儿脚本，永远跑不到还反复 churn。
  saveLibrary(lib)

  // [预设绑定正则] 预设自带的 regex 在导入时就写进正则池，并打上 presetId 归属。
  // 开关按**作者写在预设里的** disabled 还原（不是无脑全开），
  // 二选一的条目（「输入包裹」/「旧用户输入」）才不会同时生效。
  // 只放进内存供本次提示用，不必再写一次库（写库刚做完）。
  const regexSync = isSt ? syncEmbeddedRegex(raw, 'preset', { presetId }) : undefined
  if (regexSync?.found) preset.regexSync = regexSync

  // 新预设一导入就是激活态：把别的预设留下的正则关掉，只留这一套。
  // 走 resyncRegexScope 而不是直接 applyPresetRegexScope，才能同时刷新运行时缓存；
  // 否则自动 NSFW 通道切换时会误判「作用域没变」而跳过这次修正。
  resyncRegexScope(lib)
  await syncActiveToPromptExtra()
  return { preset, reused: false }
}

/**
 * 把「当前该生效的正则」对齐到预设库现状。
 *
 * 停用的预设 = 没有激活预设 —— 它的正则也不该继续跑。
 * 所有会改变「哪个预设是激活的 / 有没有启用」的操作都要调它一次。
 *
 * 有 NSFW 覆盖时以覆盖为准：否则会先按激活预设开一遍、下一次真跑时再被纠正，
 * 中间那一下会让用户看到开关闪一下。
 */
function resyncRegexScope(lib: PresetLibrary): void {
  let effective = lib.presets.find((p) => p.id === lib.activeId) ?? null
  if (effective && !effective.enabled) effective = null
  try {
    const overrideId = resolveMainPresetOverrideId()
    const picked = overrideId ? lib.presets.find((p) => p.id === overrideId) : null
    if (picked && picked.enabled) effective = picked
  } catch {
    /* 覆盖解析失败就按激活预设处理 */
  }
  const id = effective ? effective.id : null
  applyPresetRegexScope(id)
  lastRuntimeRegexScope = id
}

/**
 * 切换激活预设。
 *
 * 会校验 id 是否真的存在：老代码把任何字符串直接写进 activeId，
 * 一个已删除 / 拼错的 id 会让「激活预设」长期指向空，表现就是
 * 「切了没反应、面板一片空白」，而且下次启动还是那个坏 id。
 */
export async function setActivePreset(id: string | null): Promise<void> {
  const lib = loadLibrary()
  if (id !== null && !lib.presets.some((p) => p.id === id)) {
    throw new Error('这份预设已不存在（可能被删除了），列表已刷新')
  }
  if (lib.activeId === id) return
  lib.activeId = id
  saveLibrary(lib)
  // [预设绑定正则] 切预设必须整套换正则，否则上一份预设的正则会一直开着叠在上面
  resyncRegexScope(lib)
  await syncActiveToPromptExtra()
}

/** 删除预设；若删的是激活预设则同步清空 presetExtra */
export async function deletePreset(id: string): Promise<void> {
  const lib = loadLibrary()
  lib.presets = lib.presets.filter((p) => p.id !== id)
  if (lib.activeId === id) lib.activeId = lib.presets[0]?.id ?? null
  saveLibrary(lib)
  resyncRegexScope(lib)
  await syncActiveToPromptExtra()
}

/** 预设整体启停 */
export async function setPresetEnabled(id: string, enabled: boolean): Promise<void> {
  const lib = loadLibrary()
  const p = lib.presets.find((x) => x.id === id)
  if (!p) return
  p.enabled = enabled
  saveLibrary(lib)
  resyncRegexScope(lib)
  await syncActiveToPromptExtra()
}

/** 单条开关 */
export async function setEntryEnabled(presetId: string, identifier: string, enabled: boolean): Promise<void> {
  const lib = loadLibrary()
  const p = lib.presets.find((x) => x.id === presetId)
  if (!p) return
  const e = p.entries.find((x) => x.identifier === identifier)
  if (!e) return
  e.enabled = enabled
  saveLibrary(lib)
  await syncActiveToPromptExtra()
}

/** 条目上移 / 下移（-1 / +1） */
export async function moveEntry(presetId: string, identifier: string, delta: number): Promise<void> {
  const lib = loadLibrary()
  const p = lib.presets.find((x) => x.id === presetId)
  if (!p) return
  const idx = p.entries.findIndex((x) => x.identifier === identifier)
  const next = idx + delta
  if (idx < 0 || next < 0 || next >= p.entries.length) return
  const [item] = p.entries.splice(idx, 1)
  p.entries.splice(next, 0, item)
  saveLibrary(lib)
  await syncActiveToPromptExtra()
}

/** 单条内容更新（编辑框保存用） */
export async function setEntryContent(presetId: string, identifier: string, content: string): Promise<void> {
  const lib = loadLibrary()
  const p = lib.presets.find((x) => x.id === presetId)
  if (!p) return
  const e = p.entries.find((x) => x.identifier === identifier)
  if (!e) return
  e.content = content
  saveLibrary(lib)
  await syncActiveToPromptExtra()
}

/** 批量内容更新（总保存按钮）：一次写库一次同步 */
export async function setEntryContents(
  presetId: string,
  updates: Array<{ identifier: string; content: string }>
): Promise<void> {
  const lib = loadLibrary()
  const p = lib.presets.find((x) => x.id === presetId)
  if (!p) return
  for (const u of updates) {
    const e = p.entries.find((x) => x.identifier === u.identifier)
    if (e) e.content = u.content
  }
  saveLibrary(lib)
  await syncActiveToPromptExtra()
}

/** 重命名预设 */
export function renamePreset(id: string, name: string): void {
  const lib = loadLibrary()
  const p = lib.presets.find((x) => x.id === id)
  if (!p) return
  p.name = name.trim() || p.name
  saveLibrary(lib)
}

/** 导出激活预设为 JSON（含条目与开关状态；有原始 JSON 时一并写回，保证无损往返） */
export function exportPresetJson(preset: StPresetData): string {
  if (preset.raw) {
    // 输出酒馆可直接导入的原生结构，同时附带本库的条目快照便于排查
    return JSON.stringify(
      { ...(preset.raw as Record<string, unknown>), __huanjie_entries: preset.entries },
      null,
      2
    )
  }
  return JSON.stringify(
    {
      schema: 'huanjie.st-preset',
      version: 1,
      name: preset.name,
      importedAt: preset.importedAt,
      entries: preset.entries
    },
    null,
    2
  )
}

/** 从本库导出的 JSON 恢复（识别任意 `*.st-preset` 结构，早期版本导出的文件同样能导入） */
export function isHuanjiePresetExport(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false
  const schema = (raw as any).schema
  return typeof schema === 'string' && schema.endsWith('.st-preset')
}

// ───────────────────────── 运行时接入 ─────────────────────────

const emptyPlan = (): PresetPlan => ({
  systemText: '',
  injections: [],
  sampling: {},
  regexScripts: [],
  skipped: [],
  recognized: false
})

/**
 * 一份预设的执行计划。
 * 有原始酒馆 JSON → 走原生管线（prompt_order 顺序 + marker 落位 + injection 深度）；
 * 没有 → 用本库条目合并（旧行为），保证任何情况下都有内容。
 */
function buildPlanFor(preset: StPresetData | null, ctx: PresetMarkerContext): PresetPlan {
  if (!preset || !preset.enabled) return emptyPlan()
  if (isStChatPreset(preset.raw)) {
    // 条目级判定（输出格式、宿主锚点、纯注释）由导入时的分类给出，这里原样沿用，
    // 保证「面板显示的样子」与「实际发出去的提示词」一致。
    const skip = new Set(preset.entries.filter((e) => !e.importable).map((e) => e.identifier))
    // [条目开关] 面板里的逐条开关必须在这里落地：raw 只记导入那一刻的 prompt_order，
    // 不把面板状态传进去，玩家关掉的「第二人称」照样会发（2026-12-04 反馈）。
    const enabled = new Map(preset.entries.map((e) => [e.identifier, e.enabled !== false]))
    return buildPresetPlan(preset.raw, ctx, undefined, { skip, enabled })
  }

  const selected = new Set(preset.entries.filter((e) => e.enabled && e.importable).map((e) => e.identifier))
  return {
    systemText: mergeSelectedEntries(preset.entries as StPresetEntry[], selected),
    injections: [],
    sampling: preset.sampling ?? {},
    regexScripts: preset.regexScripts ?? [],
    skipped: [],
    recognized: false
  }
}

/** 当前激活预设的执行计划（预设面板诊断 / 编辑用，不理会 NSFW 覆盖） */
export function getActivePresetPlan(ctx: PresetMarkerContext = {}): PresetPlan {
  return buildPlanFor(getActivePreset(), ctx)
}

/**
 * [自动 NSFW 切换] 本轮「正文」实际生效的预设。
 *
 * 预设基本都带模型特化：Gemini 的破限词表直接喂给 GLM 会互相打架，
 * 所以常态通道与 NSFW 通道各挂一份，切换 API 的同时连预设一起换。
 * 没开开关、没指定、指定的预设被删了 → 一律回落到激活预设。
 */
export function getRuntimePreset(): StPresetData | null {
  let overrideId: string | null = null
  try {
    overrideId = resolveMainPresetOverrideId()
  } catch {
    overrideId = null
  }

  if (overrideId) {
    const picked = getPresetById(overrideId)
    if (picked) return picked
    console.warn(`[预设] 自动 NSFW 指定的预设（${overrideId}）已不存在，回落到激活预设`)
  }
  return getActivePreset()
}

/**
 * [自动 NSFW 切换] 本轮正文实际生效的执行计划
 */
export function getRuntimePresetPlan(ctx: PresetMarkerContext = {}): PresetPlan {
  const preset = getRuntimePreset()
  ensureRuntimeRegexScope(preset)
  return buildPlanFor(preset, ctx)
}

/**
 * 把正则池的开关对齐到「本轮真正在用的预设」。
 *
 * 为什么不能只挂在「用户点切换」上：自动 NSFW 会**悄悄**换预设，
 * 那条路径不经过 setActivePreset，于是主通道的正则一直开着、
 * NSFW 通道的反而关着 —— 表现就是「明明换了预设，正则没跟着变」。
 *
 * 用模块级缓存挡一下：只有运行时预设真的变了才写一次 localStorage，
 * 否则正文每次渲染都去解析一遍预设库，太贵。
 */
let lastRuntimeRegexScope: string | null | undefined

function ensureRuntimeRegexScope(preset: StPresetData | null): void {
  const id = preset && preset.enabled ? preset.id : null
  if (lastRuntimeRegexScope === id) return
  lastRuntimeRegexScope = id
  applyPresetRegexScope(id)
}

/** 预设采样参数映射到请求体后的形状 */
export interface PresetSamplingRequest {
  temperature?: number
  top_p?: number
  presence_penalty?: number
  frequency_penalty?: number
  max_tokens?: number
}

function samplingOf(preset: StPresetData | null): Record<string, number> {
  if (!preset || !preset.enabled) return {}
  return preset.sampling ?? (isStChatPreset(preset.raw) ? extractSampling(preset.raw as Record<string, unknown>) : {})
}

/**
 * 预设采样参数 → 请求体字段。
 *
 * 酒馆把这些值直接塞进 /chat/completions 的请求体；本项目原先只把预设采样「读出来展示」，
 * 实际请求仍用全局 API 配置的 temperature，等于预设的采样声明没生效。
 * 这里做一次显式映射，只映射本项目真的会发送的字段，避免「看着像支持其实没发」。
 */
function samplingRequestOf(preset: StPresetData | null): PresetSamplingRequest {
  const s = samplingOf(preset)
  const out: PresetSamplingRequest = {}
  if (typeof s.temperature === 'number') out.temperature = s.temperature
  if (typeof s.top_p === 'number') out.top_p = s.top_p
  if (typeof s.presence_penalty === 'number') out.presence_penalty = s.presence_penalty
  if (typeof s.frequency_penalty === 'number') out.frequency_penalty = s.frequency_penalty
  if (typeof s.openai_max_tokens === 'number' && s.openai_max_tokens > 0) out.max_tokens = s.openai_max_tokens
  return out
}

function regexOf(preset: StPresetData | null): StRegexScript[] {
  if (!preset || !preset.enabled) return []
  return preset.regexScripts ?? (isStChatPreset(preset.raw) ? extractPresetRegex(preset.raw) : [])
}

/** 预设声明的采样参数（可选套用到生成请求） */
export function getActivePresetSampling(): Record<string, number> {
  return samplingOf(getActivePreset())
}

export function getActivePresetSamplingForRequest(): PresetSamplingRequest {
  return samplingRequestOf(getActivePreset())
}

/** 预设内嵌正则（交给正则引擎） */
export function getActivePresetRegex(): StRegexScript[] {
  return regexOf(getActivePreset())
}

/** [自动 NSFW 切换] 本轮正文该用的采样参数 —— 跟着 getRuntimePreset 走 */
export function getRuntimePresetSamplingForRequest(): PresetSamplingRequest {
  return samplingRequestOf(getRuntimePreset())
}

/** [自动 NSFW 切换] 本轮正文该用的内嵌正则 */
export function getRuntimePresetRegex(): StRegexScript[] {
  const preset = getRuntimePreset()
  // 正则池的开关跟着「本轮真正在用的预设」走（自动 NSFW 会换预设）
  ensureRuntimeRegexScope(preset)
  return regexOf(preset)
}

/**
 * [自动 NSFW 切换] 分步生成第 1 步不走「执行计划」，而是把「预设附加指令」整段后置注入。
 * 那里读的是 promptStorage 里的 presetExtra —— 它只跟着**激活**预设走。
 * 这个函数给出「本轮该用的那份」：没有通道覆盖时返回 null，调用方沿用存储里的原文
 * （存储里的可能是用户手改过的，不该被覆盖）。
 */
export function getRuntimePresetExtraTextIfOverridden(): string | null {
  let overrideId: string | null = null
  try {
    overrideId = resolveMainPresetOverrideId()
  } catch {
    return null
  }
  if (!overrideId) return null

  const preset = getPresetById(overrideId)
  if (!preset || !preset.enabled) return null
  // 这条路径以前只换正文文本、不换正则；自动 NSFW 通道切换时会留下上一套正则
  ensureRuntimeRegexScope(preset)
  const selected = new Set(preset.entries.filter((e) => e.enabled && e.importable).map((e) => e.identifier))
  return mergeSelectedEntries(preset.entries as StPresetEntry[], selected)
}

/** 诊断：当前预设的条目落位情况，供预设面板展示 */
export function describeActivePlan(ctx: PresetMarkerContext = {}): {
  total: number
  inSystem: number
  injected: number
  skipped: number
  sampling: Record<string, number>
  regexCount: number
} {
  const plan = getActivePresetPlan(ctx)
  const active = getActivePreset()
  return {
    total: active?.entries.length ?? 0,
    inSystem: plan.systemText ? plan.systemText.split('\n\n---\n\n').length : 0,
    injected: plan.injections.length,
    skipped: plan.skipped.length,
    sampling: plan.sampling,
    regexCount: plan.regexScripts.length
  }
}

/**
 * 诊断：正文此刻真正在用的预设。
 * 开自动 NSFW 后「正在编辑的预设」和「正文在用的预设」可能不是同一份，
 * 面板上必须把这件事说出来，否则用户会以为改了没生效。
 */
export function describeRuntimePreset(): {
  activeName: string
  runtimeName: string
  overridden: boolean
  reason: string
} {
  const active = getActivePreset()
  const runtime = getRuntimePreset()
  const overridden = !!runtime && !!active && runtime.id !== active.id
  return {
    activeName: active ? active.name : '（未选择）',
    runtimeName: runtime ? runtime.name : '（未选择）',
    overridden,
    reason: overridden
      ? '自动 NSFW 切换正在使用另一份预设（两套预设各自独立）'
      : '与激活预设一致'
  }
}
