/**
 * 流式重试的两个判定：什么时候该「收下已流出的正文」、空闲容忍度怎么放宽。
 *
 * 这两个数都不是审美问题，是玩家实际体验：
 *   · 慢通道（中转 + 思考型模型）单回合输出 500 秒以上，重试一次就要再等好几分钟，
 *     而且重试前会清屏 —— 玩家看到的是「正文出现了又消失」，连出现两次就是连清两次。
 *   · 同一个通道在思考阶段会静默一两分钟，按 120 秒硬判卡死，正文就被从中间截断。
 *
 * 零依赖纯函数：给 scripts/test-stream-retry.mjs 直接跑。
 */

/** 已经流出这么多字符，就不再自动重试（宁可截断收下，也不清屏重写） */
export const PARTIAL_KEEP_MIN_CHARS = 240;

export interface PartialKeepInput {
  /** 已经流给玩家的字符数 */
  partialChars: number;
  /** 当前是第几次尝试（0 基） */
  attemptIndex: number;
  /** 配置的最大重试次数 */
  maxRetries: number;
  /** 覆盖阈值，主要给测试用 */
  minChars?: number;
}

/**
 * 是否放弃自动重试、把已经流出的正文直接交给上层抢救提交。
 *
 * 只在「还有重试机会」时才有意义：已经是最后一次，本来就不会重试。
 */
export function shouldKeepPartial(input: PartialKeepInput): { keep: boolean; reason: string } {
  const minChars = Number.isFinite(input.minChars) ? Number(input.minChars) : PARTIAL_KEEP_MIN_CHARS;
  const partial = Number.isFinite(input.partialChars) ? input.partialChars : 0;
  const hasRetryLeft = input.attemptIndex < input.maxRetries;
  if (!hasRetryLeft) return { keep: false, reason: '没有重试机会了，直接抛错走抢救' };
  if (partial <= 0) return { keep: false, reason: '一个字都没流出来，重试是纯赚' };
  if (partial < minChars) {
    return { keep: false, reason: `只流出 ${partial} 字，不足 ${minChars}，重试更划算` };
  }
  return { keep: true, reason: `已流出 ${partial} 字正文，重试会清屏重写整段` };
}

export interface IdleToleranceInput {
  /** 设置里的空闲超时（毫秒） */
  baseMs: number;
  /** 本次流式已收到的字节数 */
  receivedBytes: number;
  /** 出数据后的放宽倍数，默认 3 */
  factor?: number;
  /** 放宽后的封顶，默认 10 分钟 */
  capMs?: number;
}

/**
 * 当前这次 read 该等多久。
 *
 * 首包（一个字节都没来）用用户设置的值：那是「网关排队 / 连接被黑洞」的判死线，
 * 收紧才安全。一旦开始出数据，说明连接是活的，只是模型在思考，就该给足时间。
 */
export function idleToleranceMs(input: IdleToleranceInput): number {
  const base = Number.isFinite(input.baseMs) && input.baseMs > 0 ? input.baseMs : 120_000;
  const factor = Number.isFinite(input.factor) && (input.factor as number) > 0 ? (input.factor as number) : 3;
  const cap = Number.isFinite(input.capMs) && (input.capMs as number) > 0 ? (input.capMs as number) : 600_000;
  if (!(input.receivedBytes > 0)) return base;
  return Math.min(base * factor, cap);
}
