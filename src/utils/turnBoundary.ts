/**
 * 回合边界判定（纯函数，无依赖，便于回归测试）
 *
 * 要解决的问题：
 * 主面板的正文区只渲染「叙事历史最后一条」。但这条到底是**本回合的正文**，
 * 还是**上一回合的正文**，界面原来没有区分 —— 只看「有没有上一句输入」。
 * 于是一旦本回合生成失败、正文为空、或被上游静默拦截（叙事历史没有新增条目），
 * 上一回合的正文就被当成当前回合的结果继续显示，而玩家刚打的字以输入气泡
 * 顶在它上面，读起来就成了「本回合输入 + 上一回合正文」的顺序颠倒。
 *
 * 这里用「发送时记下的叙事条数」当锚点：条数变多了，说明本回合真的落了新正文；
 * 没变多，最后一条就是上一回合的，必须留在上方历史区，正文区给占位。
 */

export interface TurnBoundary {
  /** 最近一次发送的用户输入；空白表示当前没有进行中/刚结束的回合 */
  intent: string
  /** 是否正在生成 */
  processing: boolean
  /** 正文区是否已有流式正文 */
  streaming: boolean
  /** 当前叙事历史条数 */
  narrativeCount: number
  /** 发送那一刻的叙事历史条数 */
  roundStartCount: number
}

const toCount = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

const hasIntent = (boundary: TurnBoundary): boolean => !!String(boundary.intent ?? '').trim()

/** 本回合是否已经产出正文（叙事历史比发送时更长） */
export function isRoundNarrativeProduced(boundary: TurnBoundary): boolean {
  if (!hasIntent(boundary)) return false
  return toCount(boundary.narrativeCount) > toCount(boundary.roundStartCount)
}

/**
 * 玩家输入气泡是否可见：只要还记着上一句输入就显示。
 *
 * 气泡本身不该藏 —— 生成失败时玩家更需要看到自己说了什么。
 * 顺序问题由 isBodyShowingLastNarrative 负责：气泡下面要么是本回合的正文，
 * 要么是占位，绝不会是上一回合的正文。
 */
export function isIntentBubbleVisible(boundary: TurnBoundary): boolean {
  return hasIntent(boundary)
}

/**
 * 本回合还没有正文：有输入、但叙事历史没变长。
 * 包括「正在生成但还没出字」和「已经失败/正文为空」两种，正文区都要给占位，
 * 不能把上一回合的正文顶上来当成这回合的结果。
 */
export function isRoundAwaitingNarrative(boundary: TurnBoundary): boolean {
  if (!hasIntent(boundary)) return false
  return !isRoundNarrativeProduced(boundary)
}

/** 正文区是否正在显示「叙事历史最后一条」 */
export function isBodyShowingLastNarrative(boundary: TurnBoundary): boolean {
  // 流式进行中：正文区是实时流，最后一条要留在历史里，否则会消失
  if (boundary.processing && boundary.streaming) return false
  // 本回合还没有正文：最后一条是上一回合的，留在历史里，正文区给占位
  if (isRoundAwaitingNarrative(boundary)) return false
  return true
}

/** 历史区是否要保留最后一条（正文区没在显示它，就应该留在历史里） */
export function doesHistoryKeepLast(boundary: TurnBoundary): boolean {
  if (isBodyShowingLastNarrative(boundary)) return false
  // 流式中且本回合正文已落库：最后一条就是正在流式显示的这一段，留在历史里会重复一遍
  if (boundary.processing && boundary.streaming && isRoundNarrativeProduced(boundary)) return false
  return true
}
