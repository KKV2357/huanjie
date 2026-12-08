/**
 * 正则脚本引擎（SillyTavern Regex 扩展语义移植）
 *
 * 对齐点：
 *   · RegexScriptData 全字段（findRegex / replaceString / trimStrings / placement /
 *     markdownOnly / promptOnly / runOnEdit / substituteRegex / minDepth / maxDepth）
 *   · placement 数值与酒馆一致：0 显示、1 用户输入、2 AI 输出、3 斜杠命令、5 世界书、6 思维链
 *   · 替换语法：{{match}} = $0、$1…$n、$<name> 命名组，捕获内容先过 trimStrings
 *   · 深度限制按「距最新消息的条数」判断
 *   · 正则字符串解析与酒馆 regexFromString 一致（/pattern/flags 或裸串）
 *
 * 存储：统一池，来源打标（global / preset / character）。
 *   · preset 来源额外带 `__presetId`，切预设时由 applyPresetRegexScope 整套开关 ——
 *     不这么做，两套预设的正则会叠着跑（两边都有「输入包裹」就包两层）。
 *   · global（手动导入 / 世界书）不参与预设作用域，永远由用户自己管。
 */

import {
  REGEX_PLACEMENT,
  type RegexPlacement,
  type StRegexScript
} from '@/engine/ai/tavern/types'

const STORE_KEY = 'huanjie_regex_scripts_v1'

// ───────────────────────── 运行时预设作用域 ─────────────────────────
//
// 光靠 applyPresetRegexScope() 改 disabled 标志是不够的：
//   · 有些调用方（世界书、脚本宿主）直接执行正则池，没走那个函数；
//   · 显示层缓存按文本命中，会把上一份预设的替换结果留到下一份；
//   · 老数据没打 __presetId，光看 disabled 判断不出它该不该跑。
// 所以执行层自己再按「当前预设」过滤一次，且作用域变化时递增版本号让缓存失效。

type RegexScopeProvider = () => string | null
type RegexPresetCatalogProvider = () => Array<{ presetId: string; scripts: StRegexScript[] }>
type RegexScopeListener = (presetId: string | null) => void

let scopeProvider: RegexScopeProvider | null = null
let catalogProvider: RegexPresetCatalogProvider | null = null
let currentScopeId: string | null = null
let scopeInitialized = false
let scopeVersion = 0
/** 预设作用域变化时的订阅者（设置页正则列表据此自动刷新） */
const scopeListeners = new Set<RegexScopeListener>()
/** 上次通知过 UI 的作用域，避免同一预设重复刷新 */
let lastNotifiedScopeId: string | null | undefined

/**
 * 订阅「当前生效预设」变化。切换预设 / 启停 / 自动 NSFW 通道切换都会触发。
 * 返回退订函数，组件卸载时调用即可。
 */
export function subscribeRegexScope(listener: RegexScopeListener): () => void {
  scopeListeners.add(listener)
  return () => scopeListeners.delete(listener)
}

function notifyScopeListeners(id: string | null): void {
  for (const fn of scopeListeners) {
    try { fn(id) } catch { /* 单个订阅者报错不影响其余 */ }
  }
}

/** 由预设库注册：不 import 预设库本身，避免循环依赖 */
export function registerRegexScopeProvider(provider: RegexScopeProvider): void {
  scopeProvider = provider
}

/** 由预设库注册：给老数据认领预设归属用 */
export function registerRegexPresetCatalogProvider(provider: RegexPresetCatalogProvider): void {
  catalogProvider = provider
}

export function markRegexScopeChanged(id: string | null): void {
  if (scopeInitialized && currentScopeId === id) return
  scopeInitialized = true
  currentScopeId = id
  scopeVersion += 1
  // 注意：这里不通知 UI。标记作用域只更新执行层的过滤版本号，
  // 开关状态要等 applyPresetRegexScope 写完 localStorage 才算就绪；
  // 在这里通知会让订阅者读到还没更新的旧 disabled（切预设后开关闪成关的）。
}

export function getActiveRegexPresetId(): string | null {
  if (!scopeInitialized && scopeProvider) {
    try {
      return scopeProvider()
    } catch {
      return null
    }
  }
  return currentScopeId
}

/** 显示层缓存用：预设一换就换 key，旧的替换结果不能再命中 */
export function getRegexScopeVersion(): number {
  return scopeVersion
}

/** 老数据认领：按 id / 内容指纹把没归属的预设正则挂回它所属的预设 */
function adoptUntaggedPresetScripts(list: StRegexScript[]): StRegexScript[] {
  if (!catalogProvider) return list
  let catalog: Array<{ presetId: string; scripts: StRegexScript[] }> = []
  try {
    catalog = catalogProvider() || []
  } catch {
    return list
  }
  const byId = new Map<string, string>()
  const byFingerprint = new Map<string, string>()
  const fingerprint = (s: StRegexScript) => `${s.scriptName}\u0000${s.findRegex}\u0000${s.replaceString}`
  for (const group of catalog) {
    for (const s of group.scripts || []) {
      if (s?.id) byId.set(s.id, group.presetId)
      byFingerprint.set(fingerprint(s), group.presetId)
    }
  }

  let changed = false
  const next = list.map((s) => {
    if (s.__presetId) return s
    const presetId = (s.id && byId.get(s.id)) || byFingerprint.get(fingerprint(s))
    if (!presetId) return s
    changed = true
    return { ...s, __source: 'preset' as const, __presetId: presetId }
  })
  if (changed) saveRegexScripts(next)
  return next
}

// ───────────────────────── 归一化 ─────────────────────────

let seq = 0
const genId = (): string =>
  `rgx_${Date.now().toString(36)}_${(seq++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`

export function normalizeRegexScript(raw: Record<string, unknown>): StRegexScript {
  const placementRaw = raw.placement
  let placement: RegexPlacement[] = []
  if (Array.isArray(placementRaw)) {
    placement = placementRaw.map((p) => Number(p) as RegexPlacement).filter((p) => Number.isFinite(p))
  } else if (typeof placementRaw === 'number') {
    placement = [placementRaw as RegexPlacement]
  }
  // 酒馆对旧数据的迁移：MD_DISPLAY(0) 被视为「全部位置」
  if (placement.includes(REGEX_PLACEMENT.MD_DISPLAY)) {
    placement = placement.length === 1
      ? ([1, 2, 3, 5, 6] as RegexPlacement[])
      : placement.filter((p) => p !== REGEX_PLACEMENT.MD_DISPLAY)
  }

  return {
    ...(raw as Record<string, unknown>),
    id: String(raw.id || genId()),
    scriptName: String(raw.scriptName ?? raw.name ?? '未命名脚本'),
    findRegex: String(raw.findRegex ?? ''),
    replaceString: String(raw.replaceString ?? ''),
    trimStrings: Array.isArray(raw.trimStrings)
      ? raw.trimStrings.filter((s): s is string => typeof s === 'string')
      : [],
    placement,
    disabled: raw.disabled === true,
    markdownOnly: raw.markdownOnly === true,
    promptOnly: raw.promptOnly === true,
    runOnEdit: raw.runOnEdit === true,
    substituteRegex: Number(raw.substituteRegex) || 0,
    minDepth: raw.minDepth === null || raw.minDepth === undefined ? null : Number(raw.minDepth),
    maxDepth: raw.maxDepth === null || raw.maxDepth === undefined ? null : Number(raw.maxDepth)
  }
}

// ───────────────────────── 存储 ─────────────────────────

let cache: StRegexScript[] | null = null

export function loadRegexScripts(): StRegexScript[] {
  if (cache) return cache
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) {
        cache = arr.map((x) => normalizeRegexScript(x))
        return cache
      }
    }
  } catch (err) {
    console.warn('[正则] 读取失败：', err)
  }
  cache = []
  return cache
}

export function saveRegexScripts(list: StRegexScript[]): void {
  cache = list.map((x) => normalizeRegexScript(x))
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(cache))
  } catch (err) {
    console.error('[正则] 保存失败：', err)
  }
}

export function upsertRegexScript(script: StRegexScript): StRegexScript[] {
  const list = [...loadRegexScripts()]
  const idx = list.findIndex((s) => s.id === script.id)
  if (idx >= 0) list[idx] = script
  else list.push(script)
  saveRegexScripts(list)
  return list
}

export function removeRegexScript(id: string): StRegexScript[] {
  const list = loadRegexScripts().filter((s) => s.id !== id)
  saveRegexScripts(list)
  return list
}

export function setRegexEnabled(id: string, enabled: boolean): StRegexScript[] {
  const list = loadRegexScripts().map((s) => {
    if (s.id !== id) return s
    const next: StRegexScript = { ...s, disabled: !enabled }
    // 预设内嵌脚本：把用户的这次选择记成「新基线」，
    // 否则切回这个预设时会被作者原来的 disabled 覆盖回去，用户会以为开关坏了。
    if (s.__source === 'preset' && s.__presetId) next.__defaultDisabled = !enabled
    return next
  })
  saveRegexScripts(list)
  return list
}

export function createRegexScript(partial: Partial<StRegexScript> = {}): StRegexScript {
  return normalizeRegexScript({
    id: genId(),
    scriptName: '新脚本',
    findRegex: '',
    replaceString: '',
    placement: [REGEX_PLACEMENT.AI_OUTPUT],
    ...partial
  })
}

// ───────────────────────── 导入 / 导出 ─────────────────────────

export interface RegexImportResult {
  ok: boolean
  imported: number
  skipped: number
  message: string
  scripts: StRegexScript[]
}

/** 从任意形态抽取脚本：数组 / {regex_scripts: []} / 角色卡 extensions / 预设 extensions / SPreset 绑定正则 */
export function extractRegexScripts(parsed: any): any[] {
  if (Array.isArray(parsed)) return dedupeRegexById(parsed)
  if (!parsed || typeof parsed !== 'object') return []

  const out: any[] = []
  const push = (v: unknown) => {
    if (Array.isArray(v)) out.push(...v)
  }

  const ext = parsed?.data?.extensions ?? parsed?.extensions
  const e = ext && typeof ext === 'object' ? (ext as Record<string, any>) : null

  // ① SPreset（酒馆助手脚本「预设内置正则」）的绑定正则。
  //    作者用插件配好正则后，插件把它写在 extensions.SPreset.RegexBinding.regexes，
  //    位置固定、与 ST 原生正则同构，优先取这一份 —— 那是作者真正想绑的那套。
  push(e?.SPreset?.RegexBinding?.regexes)
  push(e?.SPreset?.regexes)
  push(e?.regexBinding?.regexes)

  // ② ST 原生「预设内嵌正则」（1.13+ 的 extensions.regex_scripts）
  push(e?.regex_scripts ?? e?.regexScripts)

  // ③ 顶层（正则扩展导出格式 / 角色卡旧格式）
  push(parsed.regex_scripts ?? parsed.regexScripts ?? parsed.scripts)

  // ④ 插件文档里说的「【勿删】绑定正则」条目：数据以 JSON 字符串塞在预设条目里。
  //    条目可能叫这个名字，也可能只是内容里带同样的载荷，两种都试着解一次。
  for (const item of collectPresetEntryTexts(parsed)) {
    if (!REGEX_BINDING_HINT.test(item.name) && !REGEX_BINDING_HINT.test(item.content.slice(0, 200))) continue
    const payload = parseLooseJson(item.content)
    if (!payload) continue
    push(payloadFromRegexPayload(payload))
  }

  // ⑤ 单个脚本对象
  if (parsed.findRegex && parsed.replaceString !== undefined) out.push(parsed)

  return dedupeRegexById(out)
}

/** 【勿删】绑定正则 这类条目的识别关键字（名称或内容开头命中即可） */
const REGEX_BINDING_HINT = /勿删|绑定正则|regex[_\s-]?bind/i

/** 从预设 / 角色卡里捞出「可能藏着正则 JSON」的条目文本 */
function collectPresetEntryTexts(parsed: any): Array<{ name: string; content: string }> {
  const buckets: any[] = []
  if (Array.isArray(parsed?.prompts)) buckets.push(...parsed.prompts)
  if (Array.isArray(parsed?.entries)) buckets.push(...parsed.entries)
  if (Array.isArray(parsed?.data?.prompts)) buckets.push(...parsed.data.prompts)
  const out: Array<{ name: string; content: string }> = []
  for (const b of buckets) {
    if (!b || typeof b !== 'object') continue
    const name = String((b as any).name ?? (b as any).identifier ?? '')
    const content = String((b as any).content ?? '')
    if (name || content) out.push({ name, content })
  }
  return out
}

/** 容错解析：原始 JSON / ```json 围栏 / 前后夹了说明文字 */
function parseLooseJson(text: string): any {
  const t = String(text || '').trim()
  if (!t) return null
  try {
    return JSON.parse(t)
  } catch {
    /* 继续尝试 */
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)
  if (fenced) {
    try {
      return JSON.parse(fenced[1])
    } catch {
      /* 继续尝试 */
    }
  }
  const objStart = t.indexOf('{')
  const objEnd = t.lastIndexOf('}')
  if (objStart >= 0 && objEnd > objStart) {
    try {
      return JSON.parse(t.slice(objStart, objEnd + 1))
    } catch {
      /* 继续尝试 */
    }
  }
  const arrStart = t.indexOf('[')
  const arrEnd = t.lastIndexOf(']')
  if (arrStart >= 0 && arrEnd > arrStart) {
    try {
      return JSON.parse(t.slice(arrStart, arrEnd + 1))
    } catch {
      /* 放弃 */
    }
  }
  return null
}

/** 载荷可能是数组本身，也可能包一层 { regexes } / { regex_scripts } */
function payloadFromRegexPayload(payload: any): any[] {
  if (Array.isArray(payload)) return payload
  if (!payload || typeof payload !== 'object') return []
  const inner = payload.regexes ?? payload.regex_scripts ?? payload.regexScripts ?? payload.scripts
  return Array.isArray(inner) ? inner : []
}

/**
 * 同一份预设常常同时带 extensions.regex_scripts 与 SPreset 的副本（作者同步了两份）。
 * 按 id 去重，避免一条替换被执行两遍（非幂等脚本会叠加尾巴）。
 */
function dedupeRegexById(list: any[]): any[] {
  const seen = new Set<string>()
  const out: any[] = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const id = typeof raw.id === 'string' ? raw.id : ''
    if (id) {
      if (seen.has(id)) continue
      seen.add(id)
    }
    out.push(raw)
  }
  return out
}

export function importRegexScripts(text: string, source: StRegexScript['__source'] = 'global'): RegexImportResult {
  let parsed: any
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    return {
      ok: false,
      imported: 0,
      skipped: 0,
      message: `JSON 解析失败：${err instanceof Error ? err.message : '未知错误'}`,
      scripts: []
    }
  }
  const rawList = extractRegexScripts(parsed)
  if (!rawList.length) {
    return {
      ok: false,
      imported: 0,
      skipped: 0,
      message: '没有识别到正则脚本。支持酒馆「正则」扩展导出、角色卡 extensions.regex_scripts、预设内嵌脚本。',
      scripts: []
    }
  }

  const existing = loadRegexScripts()
  const merged = [...existing]
  let imported = 0
  let skipped = 0
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object' || !String(raw.findRegex || '').trim()) {
      skipped++
      continue
    }
    const script = normalizeRegexScript({ ...raw, __source: source })
    // 同 id 覆盖，避免反复导入生成重复项
    const idx = merged.findIndex((s) => s.id === script.id)
    if (idx >= 0) merged[idx] = script
    else merged.push(script)
    imported++
  }
  saveRegexScripts(merged)
  return {
    ok: imported > 0,
    imported,
    skipped,
    message: imported
      ? `已导入 ${imported} 条正则脚本${skipped ? `，跳过 ${skipped} 条空脚本` : ''}`
      : '解析到的脚本 findRegex 为空，未导入',
    scripts: merged
  }
}

// ───────────────────────── 导入时同步开启（预设 / 世界书内嵌正则） ─────────────────────────

export interface EmbeddedRegexSync {
  /** 载荷里识别到的脚本数 */
  found: number
  /** 新写入正则池的条数 */
  added: number
  /** 因 id 已存在而跳过的条数（保留用户原来的开关状态与编辑） */
  existed: number
  /** 本次被设为「启用」的脚本名 */
  enabled: string[]
  /** 作者写死为停用、本次保持关闭的脚本名 */
  keptOff: string[]
  names: string[]
  /** 界面型正则（把整段内容替换成一整页 HTML 面板），本项目不渲染，直接跳过 */
  skipped: string[]
}

const EMPTY_SYNC: EmbeddedRegexSync = {
  found: 0,
  added: 0,
  existed: 0,
  enabled: [],
  keptOff: [],
  names: [],
  skipped: []
}

/** 界面型正则的判定：替换串里带 HTML 结构标签的，本项目不渲染。
 *
 * 酒馆那边把这类替换结果当 HTML 渲染（`<details>` 折叠块、整页 iframe 面板…），
 * 本项目正文走纯文本，跑这类脚本只会把标签原样漏进正文，
 * 而「整页 HTML」那几条更是会把整段叙事换成一坨源码。导入时直接跳过。
 */
const HTML_STRUCTURE_TAG = /<\s*!?\/?(doctype|html|body|head|iframe|script|style|details|summary|option|options|table|div|span)\b/i

function isUiPanelRegex(script: StRegexScript): boolean {
  const replace = String(script.replaceString || '')
  if (replace.length < 30) return false
  return HTML_STRUCTURE_TAG.test(replace)
}

export interface EmbeddedRegexSyncOptions {
  /** 归属的预设 id；打了标才能在切换预设时把它关掉 */
  presetId?: string
  /**
   * 无视作者的开关，一律打开。
   * 默认 **false**：尊重预设里写的 `disabled`。
   *
   * 为什么默认尊重：作者把「输入包裹」与「旧用户输入」这种二选一的东西
   * 会故意留一条 disabled:true，全开会互相打架（括号包两层）。
   */
  forceEnable?: boolean
}

/**
 * 从「预设 / 世界书 / 角色卡」的原始 JSON 里抽出内嵌正则，写进统一正则池。
 *
 * 语义：
 *   · 新脚本按**作者写在预设里的开关**落库（不是无脑全开，见 forceEnable）；
 *   · 打上 `__presetId` 标，切预设时由 {@link applyPresetRegexScope} 统一开关；
 *   · 同 id 已存在的条目**不覆盖内容**（避免回滚用户改过的脚本），但会补上归属信息，
 *     这样老版本导入过的脚本升级后也能被正确纳入预设作用域。
 *
 * 幂等：重复导入同一份预设，第二次的 added 为 0，不会产生重复脚本。
 */
export function syncEmbeddedRegex(
  parsed: unknown,
  source: StRegexScript['__source'] = 'preset',
  opts: EmbeddedRegexSyncOptions = {}
): EmbeddedRegexSync {
  const rawList = extractRegexScripts(parsed)
  if (!rawList.length) return { ...EMPTY_SYNC }

  const { presetId, forceEnable = false } = opts
  const pool = loadRegexScripts()
  const merged = [...pool]
  const byId = new Map(pool.map((s) => [s.id, s]))
  let added = 0
  let existed = 0
  let dirty = false
  const names: string[] = []
  const enabled: string[] = []
  const keptOff: string[] = []
  const skipped: string[] = []

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue
    if (!String((raw as any).findRegex || '').trim()) continue
    const script = normalizeRegexScript({ ...(raw as Record<string, unknown>), __source: source })
    names.push(script.scriptName)
    if (isUiPanelRegex(script)) {
      skipped.push(script.scriptName)
      continue
    }

    const authorDisabled = forceEnable ? false : (raw as any).disabled === true

    const prev = byId.get(script.id)
    if (prev) {
      // 酒馆允许不同预设里的脚本用同一个 id（项目自带夹具里就有这种情况）。
      // 以前这里直接把 __presetId 改写成新预设，等于把脚本从原预设手里抢走：
      // 切回原预设时作用域过滤判定「不是我的」，那条正则就不跑了。
      // 老数据没归属（__presetId 为空）时仍按原逻辑认领；已有别的归属则落一份副本。
      const ownedByOther = !!presetId && !!prev.__presetId && prev.__presetId !== presetId
      if (ownedByOther) {
        const cloneId = `${script.id}@${presetId}`
        if (!byId.has(cloneId)) {
          const clone: StRegexScript = {
            ...script,
            id: cloneId,
            disabled: authorDisabled,
            __presetId: presetId,
            __defaultDisabled: authorDisabled,
          }
          merged.push(clone)
          byId.set(cloneId, clone)
          added++
          dirty = true
          if (clone.disabled) keptOff.push(clone.scriptName)
          else enabled.push(clone.scriptName)
        } else {
          existed++
        }
        continue
      }
      existed++
      // 只补归属信息，不动用户改过的内容与开关
      const patch: StRegexScript = { ...prev }
      let touched = false
      if (presetId && !prev.__presetId) {
        patch.__presetId = presetId
        touched = true
      }
      if (patch.__defaultDisabled === undefined) {
        patch.__defaultDisabled = authorDisabled
        touched = true
      }
      if (touched) {
        const idx = merged.findIndex((s) => s.id === patch.id)
        if (idx >= 0) merged[idx] = patch
        byId.set(patch.id, patch)
        dirty = true
      }
      if (prev.disabled) keptOff.push(prev.scriptName)
      continue
    }

    const fresh: StRegexScript = {
      ...script,
      disabled: authorDisabled,
      ...(presetId ? { __presetId: presetId } : {}),
      __defaultDisabled: authorDisabled
    }
    merged.push(fresh)
    byId.set(fresh.id, fresh)
    added++
    dirty = true
    if (fresh.disabled) keptOff.push(fresh.scriptName)
    else enabled.push(fresh.scriptName)
  }

  if (dirty) saveRegexScripts(merged)
  return { found: names.length, added, existed, enabled, keptOff, names, skipped }
}

export interface PresetRegexScopeResult {
  /** 本次被打开（属于当前预设）的条数 */
  enabled: number
  /** 本次被关掉（属于别的预设 / 没有激活预设）的条数 */
  disabled: number
  /** 手动导入 / 世界书来源，不参与预设作用域 */
  untouched: number
}

/**
 * 按「当前激活的是哪个预设」统一开关预设内嵌正则。
 *
 * 这是「预设切换时正则没跟着关」的解法：预设内嵌正则是绑在预设上的，
 * 换预设就该整套换掉。只动 `__source === 'preset'` 的条目，
 * 手动导入（global）与世界书（也记作 global）一律不碰。
 *
 * 没打 `__presetId` 的老数据会先按 id / 内容指纹到预设库里认领一次；
 * 认不出来的仍保持原样（不知道归谁就不乱关），但执行层会把它当作无归属预设脚本跳过。
 */
export function applyPresetRegexScope(activePresetId: string | null): PresetRegexScopeResult {
  markRegexScopeChanged(activePresetId)
  const list = adoptUntaggedPresetScripts(loadRegexScripts())
  let enabled = 0
  let disabled = 0
  let untouched = 0
  let changed = false

  const next = list.map((s) => {
    if (s.__source !== 'preset') {
      untouched++
      return s
    }
    if (!s.__presetId) {
      // 老数据没打标：不知道它归谁，不动
      untouched++
      return s
    }
    const mine = !!activePresetId && s.__presetId === activePresetId
    const target = mine ? s.__defaultDisabled === true : true
    if (s.disabled === target) return s
    changed = true
    if (target) disabled++
    else enabled++
    return { ...s, disabled: target }
  })

  if (changed) saveRegexScripts(next)
  // 开关已落库，现在通知 UI 重列，保证读到的 disabled 与当前预设一致。
  // 同一作用域重复调用不重复通知（手动开关走的是 setRegexEnabled，不经过这里）。
  const newlyEnabled = changed || lastNotifiedScopeId !== activePresetId
  lastNotifiedScopeId = activePresetId
  if (newlyEnabled) notifyScopeListeners(activePresetId)
  return { enabled, disabled, untouched }
}

/**
 * 设置页「正则脚本」列表应当显示哪些条目。
 *
 * 执行层本来就是按当前预设过滤的（见 applyRegexScripts 里的作用域判断），
 * 但设置页此前直接渲染整个正则池：多套预设的正则几十条全堆在一起、又都被
 * applyPresetRegexScope 关掉，看起来就像「一个正则都没开」。
 *
 * 现在按同一套作用域规则显示：
 *   · 预设内嵌脚本 —— 只显示属于当前生效预设的；
 *   · 手动导入 / 角色卡脚本 —— 不参与预设作用域，始终显示（用户自己控制）。
 *
 * 这样「选预设1显示正则1，切预设2换成正则2」在界面上和执行时一致。
 * 注意这里只管显示，不改任何开关状态；开关由 applyPresetRegexScope 负责。
 */
export function getVisibleRegexScripts(activePresetId: string | null): StRegexScript[] {
  const list = adoptUntaggedPresetScripts(loadRegexScripts())
  return list.filter((s) => {
    if (s.__source !== 'preset') return true
    // 没打归属的老脚本认不出来归谁，仍显示（避免用户以为脚本丢了）
    if (!s.__presetId) return true
    return !!activePresetId && s.__presetId === activePresetId
  })
}

/** 供 UI 直接提示的一行文案；没有正则时返回空串 */
export function describeRegexSync(sync: EmbeddedRegexSync | undefined | null): string {
  if (!sync || !sync.found) return ''
  const parts = [`识别到 ${sync.found} 条内置正则`]
  if (sync.added) parts.push(`已导入 ${sync.added} 条`)
  if (sync.enabled.length) parts.push(`开启 ${sync.enabled.length} 条`)
  if (sync.keptOff.length) parts.push(`按作者设置保持关闭 ${sync.keptOff.length} 条`)
  if (sync.existed) parts.push(`${sync.existed} 条已存在（保持现状）`)
  if (sync.skipped?.length) parts.push(`${sync.skipped.length} 条界面型脚本（把正文换成 HTML 面板）已跳过`)
  return parts.join('，')
}

/** 导出为酒馆正则扩展的存储格式 */
export function exportRegexScripts(ids?: string[]): string {
  const list = loadRegexScripts().filter((s) => !ids || ids.includes(s.id))
  const payload = list.map((s) => {
    const { __source, __characterName, ...rest } = s
    return rest
  })
  return JSON.stringify({ regex_scripts: payload }, null, 2)
}

// ───────────────────────── 执行 ─────────────────────────

/** 与 ST utils.regexFromString 等价 */
export function regexFromString(input: string): RegExp | null {
  try {
    const m = input.match(/(\/?)(.+)\1([a-z]*)/i)
    if (!m) return null
    if (m[3] && !/^(?!.*?(.).*?\1)[gmixsuUAJ]+$/.test(m[3])) return new RegExp(input)
    return new RegExp(m[2], m[3])
  } catch {
    return null
  }
}

function filterTrimStrings(text: string, trimStrings: string[]): string {
  if (!trimStrings.length) return text
  let out = text
  for (const t of trimStrings) {
    if (!t) continue
    out = out.split(t).join('')
  }
  return out
}

/**
 * 执行单条脚本。
 * 替换串里支持 {{match}}、$0、$1…$9、$<name>，捕获组先过 trimStrings。
 */
export function runRegexScript(script: StRegexScript, input: string): string {
  if (script.disabled || !script.findRegex || !input) return input
  const re = regexFromString(script.findRegex)
  if (!re) return input

  const template = script.replaceString.replace(/\{\{match\}\}/gi, '$0')
  return input.replace(re, (...args: unknown[]) => {
    // args: match, p1..pn, offset, string, groups
    const groups = args[args.length - 1] as Record<string, string> | undefined
    let out = ''
    let i = 0
    while (i < template.length) {
      const ch = template[i]
      if (ch === '\\' && template[i + 1] === '$') {
        out += '$'
        i += 2
        continue
      }
      if (ch === '$') {
        // $<name>
        if (template[i + 1] === '<') {
          const end = template.indexOf('>', i + 2)
          if (end > 0) {
            const name = template.slice(i + 2, end)
            const val = groups?.[name]
            out += val ? filterTrimStrings(String(val), script.trimStrings) : ''
            i = end + 1
            continue
          }
        }
        // $n / $nn
        const m = /^\$(\d{1,2})/.exec(template.slice(i))
        if (m) {
          const idx = Number(m[1])
          const val = args[idx]
          out += val === undefined ? '' : filterTrimStrings(String(val), script.trimStrings)
          i += m[0].length
          continue
        }
        if (template[i + 1] === '$') {
          out += '$'
          i += 2
          continue
        }
        // 裸 $ 保留（避免吞掉用户文本）
        out += '$'
        i++
        continue
      }
      out += ch
      i++
    }
    // 单条不带捕获组的脚本，replaceString 里的 $0 已由上面处理
    return out || (template === '' ? '' : out)
  })
}

export interface ApplyRegexOptions {
  isMarkdown?: boolean
  isPrompt?: boolean
  isEdit?: boolean
  /** 距最新消息的深度，用于 minDepth/maxDepth */
  depth?: number
  /** 额外脚本（例如当前预设内嵌的脚本） */
  extraScripts?: StRegexScript[]
}

/** 与 ST getRegexedString 等价的过滤 + 顺序执行 */
export function applyRegexScripts(
  raw: string,
  placement: RegexPlacement,
  opts: ApplyRegexOptions = {}
): string {
  if (typeof raw !== 'string' || !raw) return raw
  const activePresetId = getActiveRegexPresetId()
  // extraScripts 是调用方明确传进来的「本轮预设」脚本，本身没有 __presetId，
  // 不能和正则池里的老数据一样被作用域过滤掉。
  const all: Array<{ script: StRegexScript; fromExtra: boolean }> = [
    ...loadRegexScripts().map((script) => ({ script, fromExtra: false })),
    ...(opts.extraScripts ?? []).map((script) => ({ script, fromExtra: true })),
  ]
  let out = raw
  // 同一份脚本可能既在「正则」列表里、又内嵌在预设里（调用方还会通过 extraScripts 再传一份）。
  // 按 id 去重，否则一条替换会被执行两遍，非幂等的脚本（追加尾巴之类）就会叠加。
  // 注意顺序：池子在**前**，先把 id 记进 applied 再判 disabled ——
  // 这样「用户把某条关了」会盖住 extraScripts 里那份按作者原样携带的副本，
  // 不会出现「面板上明明关掉了，正文里还在跑」。
  const applied = new Set<string>()
  for (const { script, fromExtra } of all) {
    // [预设作用域] 二次保险：即使 disabled 标志因为某条路径没同步而留在 false，
    // 属于别的预设（或认不出归属）的脚本也不许在这一轮执行。
    if (!fromExtra && script.__source === 'preset' && script.__presetId !== activePresetId) continue
    if (script.id) {
      if (applied.has(script.id)) continue
      applied.add(script.id)
    }
    if (script.disabled) continue
    if (script.markdownOnly && !opts.isMarkdown) continue
    if (script.promptOnly && !opts.isPrompt) continue
    if (!script.markdownOnly && !script.promptOnly && !opts.isMarkdown && !opts.isPrompt) {
      // 非「仅显示/仅发送」的脚本对两者都生效，这里不拦
    }
    if (opts.isEdit && !script.runOnEdit) continue
    if (typeof opts.depth === 'number') {
      if (script.minDepth !== null && script.minDepth >= -1 && opts.depth < script.minDepth) continue
      if (script.maxDepth !== null && script.maxDepth >= 0 && opts.depth > script.maxDepth) continue
    }
    if (!script.placement.includes(placement)) continue
    out = runRegexScript(script, out)
  }
  return out
}

/** 便捷包装 */
export const applyToAiOutput = (text: string, opts?: ApplyRegexOptions) =>
  applyRegexScripts(text, REGEX_PLACEMENT.AI_OUTPUT, opts)
export const applyToUserInput = (text: string, opts?: ApplyRegexOptions) =>
  applyRegexScripts(text, REGEX_PLACEMENT.USER_INPUT, opts)
export const applyToReasoning = (text: string, opts?: ApplyRegexOptions) =>
  applyRegexScripts(text, REGEX_PLACEMENT.REASONING, opts)
export const applyToWorldInfo = (text: string, opts?: ApplyRegexOptions) =>
  applyRegexScripts(text, REGEX_PLACEMENT.WORLD_INFO, opts)

export const PLACEMENT_LABEL: Record<number, string> = {
  1: '用户输入',
  2: 'AI 输出',
  3: '斜杠命令',
  5: '世界书',
  6: '思维链'
}
