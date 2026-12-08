/**
 * 决策服务 · TypeSafe Jev 适配层
 *
 * Jev 是「System One」决策模型：它不生成任何文本，只对给定 state 回答结构化问题
 * （noul 概率 / choice 选项 / score 档位），并返回置信度。
 *
 * 端点因网关而异，所以做成可配置（默认 TeamoRouter）：
 *   TeamoRouter   POST https://api.teamorouter.com/v1/systemone   { state, questions } → { answers }
 *   OpenRouter    POST https://openrouter.ai/api/alpha/decisions
 *   两者都不是 /v1/chat/completions，chat SDK 完全不兼容。
 *
 * 设计原则（很重要，决定了它「不容易出错」）：
 *   1. 失败静默降级 —— 任何异常/超时都返回 ok:false，调用方走默认分支，绝不阻断主流程
 *   2. 置信度做阈值 —— 不确定就交回大模型或走规则兜底，不硬信
 *   3. 一次问一堆 —— 同一 state 的问题并行评估，多问一个几乎不加钱
 *   4. 留痕可复现 —— 每次调用记 state 摘要 + 问题 + 答案 + 置信度
 */

export const DEFAULT_DECISION_ENDPOINT = 'https://api.teamorouter.com/v1/systemone'
export const DEFAULT_DECISION_MODEL = 'jev-1.14.0'

// [本地增强] 回合步骤追踪：门控 / 质检都是回合内的 AI 调用步骤，登记到顶栏小框
import { tryUseAiStepStore } from '@/app/stores/aiStepStore';

/** 包一层步骤登记：无论成败都结束对应步骤，追踪本身绝不影响主流程 */
async function trackDecisionStep<T>(label: string, fn: () => Promise<T>): Promise<{ id: number; result: T }> {
  const store = tryUseAiStepStore()
  const id = store ? store.begin(label, 'Jev') : 0
  try {
    const result = await fn()
    return { id, result }
  } catch (e) {
    if (store) store.end(id, true)
    throw e
  }
}

/**
 * 端点归一化。
 * 官方 SDK 的写法是 base_url 只填域名（https://api.teamorouter.com），由 SDK 自己拼 /v1/systemone；
 * 面板里既可以填完整地址，也可以只填域名，这里统一补全，避免少写一段变成 404。
 * OpenRouter 那种 /api/alpha/decisions 不匹配任何规则，原样返回。
 */
export function normalizeEndpoint(raw: string): string {
  const u = (raw || '').trim().replace(/\/+$/, '')
  if (!u) return DEFAULT_DECISION_ENDPOINT
  if (/\/systemone$/i.test(u)) return u
  if (/\/v1$/i.test(u)) return `${u}/systemone`
  if (/^https?:\/\/[^/]+$/i.test(u)) return `${u}/v1/systemone`
  return u
}

const CONFIG_KEY = 'huanjie_decision_config_v1'
const LOG_KEY = 'huanjie_decision_log_v1'
const LOG_LIMIT = 40
const DEFAULT_TIMEOUT_MS = 15000
/** 兜底超时：配置里没写或写了非法值时用它 */
const resolveTimeout = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 3000 ? Math.min(n, 60000) : DEFAULT_TIMEOUT_MS
}

// ---------------- 配置 ----------------

export interface DecisionConfig {
  /** 总开关 */
  enabled: boolean
  /** API Key（TeamoRouter 是 sk-teamo-...，OpenRouter 是 sk-or-v1-...） */
  apiKey: string
  /** 完整端点地址，不同网关路径不同 */
  endpoint: string
  /** 模型 ID（TeamoRouter 用 jev-1.14.0；OpenRouter 用 typesafe/jev-1.13） */
  model: string
  /** 检索门控：判断这轮要不要去翻历史 */
  gateEnabled: boolean
  /** need_recall 概率 >= 该值才检索 */
  gateThreshold: number
  /** 输出质检：判断正文有没有跑格式 / 出戏 */
  qualityEnabled: boolean
  /** 问题概率 >= 该值判为有问题 */
  qualityThreshold: number
  /** 单次决策请求超时（毫秒）。首轮请求常遇到冷启动，8s 太紧容易误判失败 */
  timeoutMs: number
}

const defaultConfig = (): DecisionConfig => ({
  enabled: false,
  apiKey: '',
  endpoint: DEFAULT_DECISION_ENDPOINT,
  model: DEFAULT_DECISION_MODEL,
  gateEnabled: true,
  gateThreshold: 0.6,
  qualityEnabled: true,
  qualityThreshold: 0.75,
  timeoutMs: 15000
})

export function loadDecisionConfig(): DecisionConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return defaultConfig()
    const p = JSON.parse(raw)
    return { ...defaultConfig(), ...(p && typeof p === 'object' ? p : {}) }
  } catch {
    return defaultConfig()
  }
}

export function saveDecisionConfig(patch: Partial<DecisionConfig>): DecisionConfig {
  const next = { ...loadDecisionConfig(), ...patch }
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next))
  return next
}

// ---------------- 问题与答案类型 ----------------

export interface NoulQuestion {
  type: 'noul'
  instructions: string
  criteria?: { true?: string; false?: string }
}
export interface ChoiceQuestion {
  type: 'choice'
  instructions: string
  criteria: Record<string, string>
}
export interface ScoreQuestion {
  type: 'score'
  instructions: string
  criteria: string[]
}
export type DecisionQuestion = NoulQuestion | ChoiceQuestion | ScoreQuestion

export interface DecisionAnswer {
  type: string
  /** noul: 0~1 成立概率 */
  noul?: number
  /** choice: 选中的选项 key */
  choice?: string
  /** score: 档位位置（可为小数） */
  score?: number
  confidence?: number
  probabilities?: Record<string, number>
}

export interface DecideResult {
  ok: boolean
  answers: Record<string, DecisionAnswer>
  latencyMs: number
  error?: string
}

// ---------------- 调用日志 ----------------

export interface DecisionLogItem {
  at: string
  kind: string
  questionCount: number
  answers: Record<string, { value: string | number | undefined; confidence?: number }>
  latencyMs: number
  ok: boolean
  error?: string
  stateHash: string
}

/** 轻量字符串哈希，用于日志复现时定位输入 */
const hashText = (s: string): string => {
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = (h << 5) - h + s.charCodeAt(i)
    h |= 0
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

function appendLog(item: DecisionLogItem): void {
  try {
    const raw = localStorage.getItem(LOG_KEY)
    const list: DecisionLogItem[] = raw ? JSON.parse(raw) : []
    list.unshift(item)
    localStorage.setItem(LOG_KEY, JSON.stringify(list.slice(0, LOG_LIMIT)))
  } catch {
    /* 日志写不进去不影响主流程 */
  }
}

export function loadDecisionLog(): DecisionLogItem[] {
  try {
    const raw = localStorage.getItem(LOG_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function clearDecisionLog(): void {
  localStorage.removeItem(LOG_KEY)
}

// ---------------- 失效自动关闭 ----------------
//
// 决策模型默认「常开」：只有两种情况会关掉它——
//   1) 用户手动关（面板上的总开关，写 enabled=false）；
//   2) 明确失效（密钥无效/余额不足/鉴权失败），或连续失败到阈值。
// 这样不会出现「API 已经挂了，但每回合还在傻等 15 秒超时」的情况。

const FAIL_STREAK_KEY = 'huanjie_decision_fail_streak_v1'
const AUTO_OFF_KEY = 'huanjie_decision_auto_off_v1'
/** 非致命错误（超时/网络抖动/5xx）连续失败到这个次数才判定失效 */
const FAIL_STREAK_LIMIT = 3

export interface AutoDisabledInfo {
  at: string
  reason: string
}

/** 上一次是不是被系统自动关掉的；用户手动关不会留这个标记 */
export function loadAutoDisabledInfo(): AutoDisabledInfo | null {
  try {
    const raw = localStorage.getItem(AUTO_OFF_KEY)
    const p = raw ? JSON.parse(raw) : null
    return p && typeof p === 'object' && p.reason ? (p as AutoDisabledInfo) : null
  } catch {
    return null
  }
}

/** 用户重新打开开关时清掉标记，避免旧的自动关闭原因一直挂着 */
export function clearAutoDisabledInfo(): void {
  try {
    localStorage.removeItem(AUTO_OFF_KEY)
    localStorage.removeItem(FAIL_STREAK_KEY)
  } catch {
    /* ignore */
  }
}

function readFailStreak(): number {
  try {
    const n = Number(localStorage.getItem(FAIL_STREAK_KEY) || 0)
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

/** 鉴权/余额问题不重试，直接判定失效；其余按次数累计 */
function isFatalDecisionError(error: string): boolean {
  if (/HTTP\s*(401|402|403)/i.test(error)) return true
  return /(余额不足|欠费|配额|超出额度|quota|invalid[\s_-]*api[\s_-]*key|unauthorized|forbidden|未授权|无效的?密钥|密钥无效)/i.test(
    error
  )
}

function recordDecisionSuccess(): void {
  try {
    localStorage.removeItem(FAIL_STREAK_KEY)
    localStorage.removeItem(AUTO_OFF_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * 记一次失败。达到条件就把 enabled 置 false 并留下标记，
 * 调用方（面板）会据此提示「已于某时自动关闭：原因」。
 */
function recordDecisionFailure(kind: string, error: string): void {
  const fatal = isFatalDecisionError(error)
  const streak = fatal ? FAIL_STREAK_LIMIT : readFailStreak() + 1
  try {
    localStorage.setItem(FAIL_STREAK_KEY, String(streak))
  } catch {
    /* ignore */
  }
  if (streak < FAIL_STREAK_LIMIT) return

  try {
    localStorage.setItem(AUTO_OFF_KEY, JSON.stringify({ at: new Date().toISOString(), reason: error }))
  } catch {
    /* ignore */
  }
  saveDecisionConfig({ enabled: false })
  console.warn(
    `[决策模型] ${fatal ? '调用已失效' : `连续 ${streak} 次失败`}（${kind}）：${error}。` +
      `已自动关闭决策模型，所有判定改走默认分支；到「设置 → 决策模型」排查后重新打开总开关即可恢复。`
  )
}

// ---------------- 核心调用 ----------------

function summarizeAnswers(answers: Record<string, DecisionAnswer>) {
  const out: Record<string, { value: string | number | undefined; confidence?: number }> = {}
  for (const [k, a] of Object.entries(answers)) {
    out[k] = {
      value: a.type === 'noul' ? a.noul : a.type === 'choice' ? a.choice : a.score,
      confidence: a.confidence
    }
  }
  return out
}

/**
 * 发一次决策请求。
 * 任何异常都吞掉并返回 ok:false —— 调用方据此走默认分支。
 */
export async function decide(
  state: string | Record<string, unknown> | unknown[],
  questions: Record<string, DecisionQuestion>,
  kind = 'generic'
): Promise<DecideResult> {
  const cfg = loadDecisionConfig()
  const started = Date.now()
  const timeoutMs = resolveTimeout(cfg.timeoutMs)

  if (!cfg.apiKey) {
    return { ok: false, answers: {}, latencyMs: 0, error: '未配置决策模型（Jev）API Key' }
  }

  // state 一律转成字符串再发：官方示例用的就是字符串，
  // 部分网关对 object 形态透传不稳定，字符串最保险。
  const stateText = typeof state === 'string' ? state : JSON.stringify(state, null, 2)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const requestBody = {
      model: cfg.model || DEFAULT_DECISION_MODEL,
      state: stateText,
      questions
    }

    // 桌面版优先走主进程转发（绕开 app:// origin 的 CORS 限制）；
    // 浏览器版没有桥接，回落到普通 fetch。
    const bridge = (window as any).huanJieBridge as
      | {
          decide?: (p: {
            apiKey: string
            endpoint: string
            body: unknown
            /** 主进程据此设置 AbortSignal，避免渲染侧超时后请求还在飞 */
            timeoutMs?: number
          }) => Promise<{ ok: boolean; status: number; text: string; error?: string }>
        }
      | undefined

    let text = ''

    const url = normalizeEndpoint(cfg.endpoint)

    if (bridge?.decide) {
      const r = await Promise.race([
        bridge.decide({ apiKey: cfg.apiKey, endpoint: url, body: requestBody, timeoutMs }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`超时 ${timeoutMs}ms`)), timeoutMs))
      ])

      if (!r.ok) {
        let msg = r.status === 0 ? r.error || '网络错误' : `HTTP ${r.status}`
        try {
          const d = JSON.parse(r.text)
          msg = d?.error?.message || d?.message || msg
        } catch {
          /* 非 JSON，用默认文案 */
        }
        throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 160))
      }
      text = r.text
    } else {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      })

      text = await res.text()

      if (!res.ok) {
        let data: any = null
        try {
          data = text ? JSON.parse(text) : null
        } catch {
          /* 非 JSON */
        }
        const msg = data?.error?.message || data?.message || `HTTP ${res.status}`
        throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 160))
      }
    }

    let data: any = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      /* 非 JSON */
    }

    const answers: Record<string, DecisionAnswer> = data?.answers || {}

    // [补审-10] 200 + 非 JSON / 空 answers 不能算成功。
    // 原来这种回包会走到 recordDecisionSuccess()：失败计数被清零、日志写 ok:true，
    // 坏网关可以一直挂着还显示一切正常，问题永远查不出来。
    if (!data || typeof data !== 'object') {
      throw new Error(`决策模型返回的不是 JSON（原文前 120 字：${String(text || '').slice(0, 120)}）`)
    }
    if (!answers || typeof answers !== 'object' || Object.keys(answers).length === 0) {
      throw new Error(`决策模型没有返回任何 answers（原文前 120 字：${String(text || '').slice(0, 120)}）`)
    }

    const latencyMs = Date.now() - started

    // 成功即清零：之前累积的失败次数与「自动关闭」标记都作废
    recordDecisionSuccess()

    // [本地改造] 同步写一条 console 日志：决策调用此前完全静默，
    // 只能靠 localStorage 里的调用记录排查，本地 txt 日志里看不到。
    const brief = Object.entries(summarizeAnswers(answers))
      .map(([k, v]) => `${k}=${typeof v.value === 'number' ? v.value.toFixed(2) : String(v.value)}`)
      .join(' ')
    console.log(`[决策模型] ${kind} 成功 ${latencyMs}ms ${brief || '(无返回)'}`)

    appendLog({
      at: new Date().toISOString(),
      kind,
      questionCount: Object.keys(questions).length,
      answers: summarizeAnswers(answers),
      latencyMs,
      ok: true,
      stateHash: hashText(stateText)
    })

    return { ok: true, answers, latencyMs }
  } catch (err) {
    const latencyMs = Date.now() - started
    const error = err instanceof Error ? (err.name === 'AbortError' ? `超时 ${timeoutMs}ms` : err.message) : '未知错误'
    console.warn(`[决策模型] ${kind} 失败 ${latencyMs}ms：${error}（采用默认分支）`)
    recordDecisionFailure(kind, error)
    appendLog({
      at: new Date().toISOString(),
      kind,
      questionCount: Object.keys(questions).length,
      answers: {},
      latencyMs,
      ok: false,
      error,
      stateHash: hashText(stateText)
    })
    return { ok: false, answers: {}, latencyMs, error }
  } finally {
    clearTimeout(timer)
  }
}

/** 连通性测试：发一个最小 noul 问题 */
export async function testDecision(): Promise<{ ok: boolean; latencyMs: number; error?: string; raw?: string }> {
  const r = await decide(
    'This is a connectivity test for the HuanJie local build.',
    { alive: { type: 'noul', instructions: 'Is this text written in English?' } },
    'test'
  )
  return {
    ok: r.ok,
    latencyMs: r.latencyMs,
    error: r.error,
    raw: r.ok ? JSON.stringify(r.answers) : undefined
  }
}

// ---------------- 业务封装 1：检索门控 ----------------

/**
 * 这一轮需不需要去历史里翻旧账？
 * 返回 true = 需要检索（保守默认），false = 可以跳过向量查询省一次 embedding。
 *
 * 兜底策略：只要 Jev 没给出明确「不需要」（概率低于阈值），就照常检索。
 */
export async function shouldRecallHistory(playerInput: string, recentNarrative: string): Promise<boolean> {
  const cfg = loadDecisionConfig()
  if (!cfg.enabled || !cfg.gateEnabled) return true

  const stateText = [
    '【玩家输入】',
    (playerInput || '（空）').slice(0, 1500),
    '',
    '【最近剧情】',
    (recentNarrative || '（无）').slice(0, 2500)
  ].join('\n')

  const { id: gateStepId, result: r } = await trackDecisionStep('检索门控', () =>
    decide(
      stateText,
      {
        need_recall: {
          type: 'noul',
          instructions:
            'Does the player input clearly refer to something from earlier in the story — an old character, an old place, a past event, or a previously mentioned item — that is NOT present in the recent story excerpt? Answer no for ordinary plot progression, routine actions, or replies that only depend on the last few turns.',
          criteria: {
            true: 'Needs older history to answer correctly',
            false: 'Recent context alone is enough'
          }
        }
      },
      'gate'
    )
  )
  tryUseAiStepStore()?.end(gateStepId, !r.ok, r.ok ? undefined : (r.error || '调用失败'))

  if (!r.ok) return true
  const p = r.answers.need_recall?.noul
  if (typeof p !== 'number' || !Number.isFinite(p)) return true
  const needRecall = p >= cfg.gateThreshold
  console.log(`[决策模型] 检索门控 need_recall=${p.toFixed(2)} 阈值${cfg.gateThreshold} → ${needRecall ? '检索历史' : '跳过检索'}`)
  return needRecall
}

// ---------------- 业务封装 2：输出质检 ----------------

export interface QualityCheck {
  ok: boolean
  reason?: string
}

/**
 * 正文生成后的质检：判断有没有格式破坏或出戏。
 * 一次请求问两个问题（并行评估，不额外加钱）。
 * 兜底策略：Jev 调用失败一律放行，绝不因为质检服务挂掉而卡住游戏。
 */
export async function checkNarrativeQuality(narrative: string): Promise<QualityCheck> {
  const cfg = loadDecisionConfig()
  if (!cfg.enabled || !cfg.qualityEnabled) return { ok: true }
  if (!narrative || narrative.trim().length < 40) return { ok: true }

  const { id: qStepId, result: r } = await trackDecisionStep('输出质检', () =>
    decide(
      narrative.slice(0, 4000),
      {
        format_broken: {
          type: 'noul',
          instructions:
            'Does this narrative contain obvious structural breakage: leftover JSON or code fences, repeated duplicated paragraphs, raw control markers, or meta commentary such as "as an AI" or "here is the story"?',
          criteria: { true: 'Yes, output is structurally broken', false: 'No, it reads as clean prose' }
        },
        out_of_character: {
          type: 'noul',
          instructions:
            'Does this narrative break immersion by leaking system prompts, speaking as a game engine, or suddenly using jarringly modern slang in a classical Chinese cultivation setting?',
          criteria: { true: 'Yes, immersion is broken', false: 'No, tone stays in-world' }
        }
      },
      'quality'
    )
  )
  tryUseAiStepStore()?.end(qStepId, !r.ok, r.ok ? undefined : (r.error || '调用失败'))

  if (!r.ok) return { ok: true }

  const fb = r.answers.format_broken?.noul ?? 0
  const ooc = r.answers.out_of_character?.noul ?? 0
  if (typeof fb === 'number' && fb >= cfg.qualityThreshold) {
    console.warn(`[决策模型] 输出质检 命中：格式异常 ${fb.toFixed(2)} / 出戏 ${ooc.toFixed(2)} → 需要清洗`)
    return { ok: false, reason: `格式异常（${fb.toFixed(2)}）` }
  }
  if (typeof ooc === 'number' && ooc >= cfg.qualityThreshold) {
    console.warn(`[决策模型] 输出质检 命中：出戏 ${ooc.toFixed(2)} / 格式 ${fb.toFixed(2)} → 需要清洗`)
    return { ok: false, reason: `出戏（${ooc.toFixed(2)}）` }
  }
  console.log(`[决策模型] 输出质检 通过 格式=${typeof fb === 'number' ? fb.toFixed(2) : fb} 出戏=${typeof ooc === 'number' ? ooc.toFixed(2) : ooc}`)
  return { ok: true }
}


/**
 * [本地增强] 势力登记门控（Jev）
 *
 * 正文/输入是否透露了「势力成员信息」或「势力档案新信息」——
 * 透露了才让指令生成步骤执行花名册/档案登记（set 写入），
 * 没透露就不注入登记指令：省 token，也避免 AI 每轮无聊编造。
 * 两个问题合并进一次 Jev 调用（多问不加钱）。
 * 兜底策略：Jev 失败时返回 ok:false，调用方按"不登记"处理，绝不阻断游戏。
 */
export interface TurnInfoGateResult {
  /**
   * 本次是否拿到了可用的判定结论。
   *
   * [高-8] 降级分支（Jev 未启用 / 门控关闭）也算「可用」：它的结论是「全部注入」，
   * 这是保守且明确的行为，不是「判定失败」。以前降级返回 ok:false 而三个标志全 true，
   * 分步路径只看标志（照常注入），一次性路径却要求 `reg.ok` —— 一次性生成 + 未配 Jev
   * （默认组合）下，势力名册 / 势力档案 / NPC 在场三类登记永远排不进队列。
   */
  ok: boolean
  /** 结论来自降级策略（未真正调用 Jev），便于日志区分 */
  degraded?: boolean
  memberInfo: boolean
  factionDesc: boolean
  npcPresence: boolean
}

export async function checkTurnInfoGate(
  playerInput: string,
  narrative: string,
  narrativeLabel = '本轮正文'
): Promise<TurnInfoGateResult> {
  const cfg = loadDecisionConfig()
  // 降级方向修正：
  //   之前 Jev 未启用/未配置时直接返回全 false → 势力名册、势力档案、NPC 在场维护
  //   在没配 Jev 的机器上永远不会触发（且无任何提示，功能等于不存在）。
  //   现改为：Jev 门控不可用时「总是注入登记指令」（等价于未引入门控前的行为）。
  //   想省 token 的用户开启 Jev 并启用门控后，才按判定结果注入。
  if (!cfg.enabled || !cfg.gateEnabled) {
    console.log('[决策模型] 回合信息门控未启用（Jev 未配置），本轮直接注入全部登记指令')
    // [高-8] ok 表示「有可用结论」而不是「Jev 真的判过」：降级结论同样必须让调用方排队，
    // 否则一次性生成模式下三类登记永远不触发。degraded 供日志区分。
    return { ok: true, degraded: true, memberInfo: true, factionDesc: true, npcPresence: true }
  }

  const stateText = [
    '【玩家输入】',
    (playerInput || '（空）').slice(0, 1500),
    '',
    `【${narrativeLabel}】`,
    (narrative || '（无）').slice(0, 4500)
  ].join('\n')

  const { id: gateStepId, result: r } = await trackDecisionStep('回合信息门控', () =>
    decide(
      stateText,
      {
        member_info: {
          type: 'noul',
          instructions:
            'Does this content reveal information about a member of an organization (sect/company/school/shelter etc.) — a person tied to a role/position, a cultivation realm or rank, or a newly introduced member? Generic mentions of the organization alone count as false.',
          criteria: {
            true: 'Reveals member info worth registering',
            false: 'No member details revealed'
          }
        },
        faction_desc: {
          type: 'noul',
          instructions:
            'Does this content give NEW concrete facts about an organization itself — its scale, stance or allegiance, specialties, location, leadership structure, or notable events? Restating basics already known counts as false.',
          criteria: {
            true: 'New faction info worth archiving',
            false: 'No new faction info'
          }
        },
        npc_presence: {
          type: 'noul',
          instructions:
            'Does this content show a character entering the current scene (arriving/meeting the protagonist), leaving the scene (departing), dying, or undergoing a major off-screen status change (realm breakthrough, relocation, life event) that should be synced to their profile? Mere mentions of a name without scene/status change count as false.',
          criteria: {
            true: 'A character scene/status change should be synced',
            false: 'No presence or status change to sync'
          }
        }
      },
      'gate'
    )
  )
  tryUseAiStepStore()?.end(gateStepId, !r.ok, r.ok ? undefined : (r.error || '调用失败'))

  if (!r.ok) return { ok: false, memberInfo: false, factionDesc: false, npcPresence: false }
  const mi = r.answers.member_info?.noul
  const fd = r.answers.faction_desc?.noul
  const np = r.answers.npc_presence?.noul
  // [修订] 判定阈值改走配置（之前硬编码 0.6，设置页调阈值对它无效）
  const threshold = typeof cfg.gateThreshold === 'number' && Number.isFinite(cfg.gateThreshold) ? cfg.gateThreshold : 0.6
  const memberInfo = typeof mi === 'number' && Number.isFinite(mi) ? mi >= threshold : false
  const factionDesc = typeof fd === 'number' && Number.isFinite(fd) ? fd >= threshold : false
  const npcPresence = typeof np === 'number' && Number.isFinite(np) ? np >= threshold : false
  console.log(`[决策模型] 回合信息门控(阈值${threshold}) 成员=${memberInfo ? 1 : 0} 档案=${factionDesc ? 1 : 0} 在场变动=${npcPresence ? 1 : 0}`)
  return { ok: true, memberInfo, factionDesc, npcPresence }
}
