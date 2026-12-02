/**
 * 「这一回合的响应能不能落库」的共享判定。
 *
 * 为什么单独抽出来：
 * 落库发生在 AIBidirectionalSystem.processPlayerAction 里（写叙事历史 / 短期记忆 / 执行指令），
 * 而结构校验发生在 MainGamePanel 的 validateAIResponse 里，**在落库之后**。
 * 两边对「合格响应」的定义一旦不一致，就会出现：
 *   落库看着没问题 → 上层判不合格 → 触发重试 → 重试只是再发一次请求，
 *   不会撤销已经写进去的东西 → 同一段正文在存档里出现两份、状态指令执行两遍。
 * 2026-11-20 14:33 就是这样：模型第一次输出了纯正文（没有 JSON），
 * 容错解析捞出了 text，mid_term_memory 为空，先落库、后判失败、再重试，正文变两份。
 *
 * 所以这里把 validateAIResponse 的两条硬性要求写成同一个谓词，落库前先用它拦一道。
 * 注意：这里只覆盖「必须具备」的字段；tavern_commands 是可选的，不参与判定。
 */

export interface CommitReadiness {
  ok: boolean;
  /** 不通过时的一句人话，直接进日志 */
  reason: string;
}

/** validateAIResponse 要求 text 为非空字符串 */
export function hasCommittableText(resp: { text?: unknown } | null | undefined): boolean {
  return typeof resp?.text === 'string' && resp.text.trim().length > 0;
}

/** validateAIResponse 要求 mid_term_memory 为非空字符串 */
export function hasCommittableMemory(resp: { mid_term_memory?: unknown } | null | undefined): boolean {
  return typeof resp?.mid_term_memory === 'string' && resp.mid_term_memory.trim().length > 0;
}

/**
 * 落库前的完整判定。
 * 不通过时调用方必须**什么都不写**，把响应原样交回上层，让现有的校验 + 重试机制处理。
 */
export function checkCommitReadiness(
  resp: { text?: unknown; mid_term_memory?: unknown; tavern_commands?: unknown[] } | null | undefined
): CommitReadiness {
  if (!hasCommittableText(resp)) {
    return { ok: false, reason: '正文为空' };
  }
  if (!hasCommittableMemory(resp)) {
    const cmdCount = Array.isArray(resp?.tavern_commands) ? resp.tavern_commands.length : 0;
    return {
      ok: false,
      reason: `缺少 mid_term_memory（正文 ${String(resp?.text ?? '').length} 字、指令 ${cmdCount} 条）`,
    };
  }
  return { ok: true, reason: '' };
}

// ─── 纯正文兜底：模型没给 JSON 外壳时，不要把写好的正文扔掉重发 ──────────────
//
// 2026-11-20 16:08 实测：正文模型这次只吐了纯正文（1196 token，界面已流式显示给玩家），
// 没有 `{"text":…,"mid_term_memory":…}` 外壳。容错解析把整段当 text、memory 为空 →
// 结构闸拦住不落库 → 上层判「格式不正确」→ 重试 → 玩家看着正文写完了又重新生成一遍，
// 而且按次计费的正文 API 白花一次。
//
// 判定口径：正文已经写完整了，缺的只是一个记忆字段。这时**补字段**比**重发请求**划算得多：
//   · 不多花一次正文请求；
//   · 正文只出现一次，不会让玩家以为自己眼花了；
//   · 代价是本回合没有状态指令（tavern_commands 为空），由界面明确告知玩家。
// 反过来，正文本身没拿到 / 是失败占位符 / 短得像残片时，仍然不补，交回上层重试。

/** 值得就地兜底的最短正文（太短多半是残片、拒答或半截 JSON） */
const SALVAGE_MIN_TEXT_CHARS = 80;
const SALVAGE_HEAD_CHARS = 110;
const SALVAGE_TAIL_CHARS = 60;

export interface CommitSalvageResult {
  applied: boolean;
  memory: string;
  /** 一句人话，进日志 */
  reason: string;
}

/** 生成失败时塞进 text 的占位符，不能当成正文 */
export function isFailurePlaceholder(text: unknown): boolean {
  const t = typeof text === 'string' ? text.trim() : '';
  return /^[（(]?\s*AI\s*生成失败\s*[）)]?$/i.test(t);
}

/**
 * 正文有、记忆空 → 用正文本身压出一份中期记忆。
 * 只做本地截取，不发请求：中期记忆的用途是「后续回合能想起这回合发生了啥」，
 * 首段（场景与动作）+ 尾段（结果）已经够检索命中，不值得为此再等 100 秒。
 */
export function salvageMissingMemory(
  resp: { text?: unknown; mid_term_memory?: unknown } | null | undefined
): CommitSalvageResult {
  const text = typeof resp?.text === 'string' ? resp.text.trim() : '';
  if (!text) return { applied: false, memory: '', reason: '正文为空，无从补记忆' };
  if (isFailurePlaceholder(text)) return { applied: false, memory: '', reason: '正文是失败占位符' };
  if (hasCommittableMemory(resp)) return { applied: false, memory: '', reason: '本来就有中期记忆，无需补' };
  if (text.length < SALVAGE_MIN_TEXT_CHARS) {
    return {
      applied: false,
      memory: '',
      reason: `正文只有 ${text.length} 字（<${SALVAGE_MIN_TEXT_CHARS}），像残片，不兜底`,
    };
  }
  // 半截 JSON 被当成正文时，text 会以 `{"text":` 开头。那不是叙事，
  // 提交上去会让存档里多出一段带壳的乱码——这种必须交回上层重试。
  if (/^\s*(?:```(?:json)?\s*)?\{\s*"(?:text|叙事文本|narrative|正文)"/i.test(text)) {
    return { applied: false, memory: '', reason: '正文看起来是半截 JSON，不是纯叙事，不兜底' };
  }
  const flat = text.replace(/\s+/g, ' ').trim();
  const head = flat.slice(0, SALVAGE_HEAD_CHARS);
  const tail = flat.length > SALVAGE_HEAD_CHARS + SALVAGE_TAIL_CHARS ? flat.slice(-SALVAGE_TAIL_CHARS) : '';
  return {
    applied: true,
    memory: tail ? `${head}……${tail}` : head,
    reason: `正文 ${text.length} 字但缺 mid_term_memory，已从正文截取兜底`,
  };
}
