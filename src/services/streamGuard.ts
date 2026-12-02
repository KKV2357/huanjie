/**
 * 流式抗截断（Stream Guard）
 *
 * 解决的问题（都是真实遇到过的形态）：
 *   1. 上游「假活」：连接建立了，SSE 头也回来了，但正文永远不来，
 *      fetch 不报错也不超时 —— 界面一直转圈，最后玩家手动取消。
 *   2. 超长回复被中间层按字节切断：读到一个莫名其妙的长度就结束了，
 *      拿到的正文少了尾巴，而 finish_reason 是正常的 stop，看不出异常。
 *   3. 代理偶尔吐一坨垃圾把内存顶爆。
 *
 * 对应三道闸：
 *   - 空闲超时：连续 N 秒没收到任何字节 → 主动中断并报明确原因。
 *   - 字节上限：单次响应累计超过上限 → 中断（默认 16MB，正常正文远到不了）。
 *   - 心跳日志：每 15 秒打一条「仍在等待」，便于事后从日志判断卡在哪一段。
 *
 * 与「4A」原插件的差别：原插件改的是 fetch 层，我们改的是自己的 SSE 读取循环，
 * 不碰全局对象，也不影响其它请求。
 */

export interface StreamGuardSettings {
  enabled: boolean
  /** 单次响应累计字节上限 */
  maxBytes: number
  /** 连续无数据多久判定为卡死 */
  idleTimeoutMs: number
  /** 心跳日志间隔 */
  heartbeatMs: number
}

const KEY = 'huanjie_stream_guard_v1'

const DEFAULTS: StreamGuardSettings = {
  enabled: true,
  maxBytes: 16 * 1024 * 1024,
  // 120 秒只管「首包」：一个字节都没来，说明网关排队或连接被黑洞。
  // 开始出数据之后，aiService 会把容忍度放宽到 3 倍（见 idleAfterDataMs）——
  // 思考型模型在正文中途静默两分钟是常态，不该按卡死处理。
  idleTimeoutMs: 120_000,
  heartbeatMs: 15_000
}

export function loadStreamGuardSettings(): StreamGuardSettings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULTS }
    const p = JSON.parse(raw) as Partial<StreamGuardSettings>
    const num = (v: unknown, fallback: number, min: number) => {
      const n = Number(v)
      return Number.isFinite(n) && n >= min ? n : fallback
    }
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULTS.enabled,
      maxBytes: num(p.maxBytes, DEFAULTS.maxBytes, 64 * 1024),
      idleTimeoutMs: num(p.idleTimeoutMs, DEFAULTS.idleTimeoutMs, 5_000),
      heartbeatMs: num(p.heartbeatMs, DEFAULTS.heartbeatMs, 1_000)
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveStreamGuardSettings(patch: Partial<StreamGuardSettings>): StreamGuardSettings {
  const next = { ...loadStreamGuardSettings(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* 写不进去就只在本次生效 */
  }
  return next
}

/** 空闲超时错误：单独一个类，便于上层区分「卡死」和「真报错」 */
export class StreamIdleTimeoutError extends Error {
  constructor(ms: number, receivedBytes: number) {
    super(
      `流式响应卡住：${Math.round(ms / 1000)} 秒没有收到任何数据（已收到 ${(receivedBytes / 1024).toFixed(1)} KB）。` +
        `多半是上游或中转挂着不回；可以重试，或在设置里放宽空闲超时。`
    )
    this.name = 'StreamIdleTimeoutError'
  }
}

export class StreamSizeLimitError extends Error {
  constructor(limit: number) {
    super(
      `流式响应超过 ${(limit / 1024 / 1024).toFixed(0)} MB 上限，已中断。` +
        `通常是代理返回了错误页或重复内容；确认没问题可在设置里调高上限。`
    )
    this.name = 'StreamSizeLimitError'
  }
}

/**
 * 带空闲超时的 read()。
 *
 * 注意：超时后调用方必须 cancel reader，否则底层连接会一直挂着。
 */
export async function readWithIdleTimeout<T>(
  read: () => Promise<T>,
  idleTimeoutMs: number
): Promise<{ timedOut: boolean; value?: T }> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), idleTimeoutMs)
  })
  try {
    const result = await Promise.race([read().then((value) => ({ timedOut: false as const, value })), timeout])
    return result as { timedOut: boolean; value?: T }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
