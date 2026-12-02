/**
 * 「第 3 步」兜底模型选择（纯函数，便于回归测试）
 *
 * 分步生成的链路是：
 *   第 1 步 正文（纯文本，最容易成功）
 *   第 2 步 指令（JSON，最容易失败：不给外壳、语法写坏、或者空手而归）
 *
 * 第 2 步失败时，正文其实已经写在存档里能用了，缺的只是 tavern_commands。
 * 这时换一个模型再问一次，成功率往往比「同一个模型原地重试」高得多 ——
 * 不同模型对 JSON 的服从度差得很远。这就是第 3 步。
 *
 * 这里只决定「用哪个模型」，不碰网络与状态：
 *   · 显式指定优先（API 管理里给了「第 2 步失败时改用」的 API 就用它）
 *   · 否则自动挑一个已启用、与第 2 步不同、且会输出 JSON 的对话模型
 *   · 挑不到就返回 null —— 宁可不多花钱，也不拿同一个模型再问一遍
 */

export interface FallbackCandidate {
  id: string
  name: string
  enabled: boolean
  /** 是否对话类（向量 / 生图模型做不了指令生成） */
  chat: boolean
  /** 请求里能开 JSON 模式（更会吐合法 JSON），优先选它 */
  jsonCapable?: boolean
}

export interface FallbackDecision {
  /** 选中的 API id；null 表示这次不兜底 */
  apiId: string | null
  reason: string
}

/**
 * @param candidates 全部已配置的 API
 * @param step2ApiId 第 2 步实际使用的 API id（要避开它，否则等于原地重试）
 * @param explicitApiId 显式分配；'default' 或空表示自动挑
 */
export function pickInstructionFallback(args: {
  candidates: FallbackCandidate[]
  step2ApiId?: string
  explicitApiId?: string
}): FallbackDecision {
  const candidates = Array.isArray(args.candidates) ? args.candidates : []
  const step2ApiId = String(args.step2ApiId || 'default')
  const explicitApiId = String(args.explicitApiId || 'default').trim()
  const usable = candidates.filter((c) => c && c.chat && c.enabled && c.id)

  const isExplicit = !!explicitApiId && explicitApiId !== 'default'
  if (isExplicit) {
    const picked = usable.find((c) => c.id === explicitApiId)
    if (picked) return { apiId: picked.id, reason: '按设置指定的兜底模型' }
    // 指定的模型被删了 / 被停用 / 不是对话模型：退回自动，但理由要说清楚，
    // 否则玩家会以为设置没生效却查不出原因。
    const auto = autoPick(usable, step2ApiId)
    return auto.apiId
      ? { apiId: auto.apiId, reason: `指定的兜底模型不可用（${explicitApiId}），已自动改用 ${auto.name}` }
      : { apiId: null, reason: `指定的兜底模型不可用（${explicitApiId}），也没有其它可用模型` }
  }

  return autoPick(usable, step2ApiId)
}

function autoPick(usable: FallbackCandidate[], step2ApiId: string): { apiId: string | null; name?: string; reason: string } {
  const others = usable.filter((c) => c.id !== step2ApiId)
  if (!others.length) {
    return {
      apiId: null,
      reason: usable.length
        ? '只有第 2 步在用的那个模型，换它重试等于原地重试，跳过'
        : '没有其它已启用的对话模型可用',
    }
  }
  // 优先「能开 JSON 模式」的模型：指令生成就是吐 JSON，这类模型更稳
  const preferred = others.find((c) => c.jsonCapable) || others[0]
  return {
    apiId: preferred.id,
    name: preferred.name || preferred.id,
    reason: preferred.jsonCapable
      ? `自动选用 ${preferred.name || preferred.id}（支持 JSON 模式）`
      : `自动选用 ${preferred.name || preferred.id}`,
  }
}
