/**
 * @fileoverview 生成取消闸门（Generation Cancel Gate）
 *
 * 分清楚两件一直被混在一起的事：
 *
 *   「这一轮还在跑」 —— 状态问题。`uiStore.isAIProcessing`、`aiService.isAborted`
 *                      都只表示「此刻有没有请求在飞」，请求一结束就归零。
 *
 *   「玩家叫停了」   —— 意图问题。玩家按下停止之后，这个意图**必须一直有效**，
 *                      直到玩家自己开始下一个动作。
 *
 * 混用的后果（用户 2026-11-23 实测）：
 *   1. 玩家点停止 → abort 掉当时那一个请求；
 *   2. 流水线继续往下走（第 2 步指令 / 润色 / 副模型补录 / 失败重试）；
 *   3. 每个新请求都会「重置取消状态」（因为它以为自己是全新的一轮）；
 *   4. 取消被自己的后续步骤撤销 → 正文继续生成，切存档也照跑。
 *
 * 所以这里刻意做成**粘滞**的：一旦 cancel()，就一直为 true，
 * 只有显式 beginNewRound() 才能解除。流水线内部任何步骤都无权解除。
 *
 * 独立成模块的原因：纯逻辑、零依赖，便于回归测试
 * （scripts/test-cancel-gate.mjs），而不是靠在组件里读代码猜。
 */

export interface GenerationCancelGate {
  /** 玩家叫停。重复调用是安全的（幂等），但世代号会累加便于诊断。 */
  cancel(reason?: string): void;
  /** 玩家主动开始新动作（发送、收下正文、开新局）时解除。只有玩家动作能调它。 */
  beginNewRound(): void;
  /** 当前是否处于「玩家已叫停、尚未开新一轮」状态 */
  isCancelled(): boolean;
  /** 一共被叫停过几次（诊断用） */
  cancelCount(): number;
  /** 最近一次叫停的原因（诊断用） */
  lastReason(): string;
}

export function createCancelGate(): GenerationCancelGate {
  let cancelled = false;
  let count = 0;
  let reason = '';

  return {
    cancel(nextReason?: string): void {
      cancelled = true;
      count += 1;
      if (nextReason) reason = nextReason;
    },
    beginNewRound(): void {
      cancelled = false;
      // 不清 count / reason：它们是历史，诊断时要能看到「这个会话取消过几次」
    },
    isCancelled(): boolean {
      return cancelled;
    },
    cancelCount(): number {
      return count;
    },
    lastReason(): string {
      return reason;
    },
  };
}

/**
 * 流式片段是否该丢。
 *
 * @param gate      粘滞取消闸门
 * @param aborted   本次请求自己的 isAborted（每个请求独立，会随新请求重置）
 *
 * 两者任一成立都要丢：abort 之后 SSE 缓冲区里已经解码的块仍会回调进来，
 * 只挡 gate 挡不住「旧请求的残余」，只挡 aborted 挡不住「取消后新发的请求」。
 */
export function shouldDropStreamChunk(
  gate: GenerationCancelGate,
  aborted: boolean
): boolean {
  return aborted || gate.isCancelled();
}

/** 新一轮生成是否被允许发出。 */
export function isGenerationBlocked(gate: GenerationCancelGate): boolean {
  return gate.isCancelled();
}
