/**
 * 开局响应的校验（分级）。
 *
 * 以前这里是一整块「全或无」的校验：正文写得再好，只要 tavern_commands 是空数组、
 * 或者 位置 里的 x/y 不是数字，整条响应就被判不合格 → robustAICall 重来一遍
 * → 玩家看到 900 字的正文被重新生成了第二次、第三次，而每次重写都可能挑一个
 * 完全不同的开场，越看越不对味。
 *
 * 现在的分工：
 *   · 硬失败（ok=false）：正文本身不可用 —— 没有 text、短得离谱、带占位符。
 *     这些确实只能重写，没有别的办法。
 *   · 软问题（warnings）：指令层面的缺失或字段不合规。正文是好的，就不该把它扔掉；
 *     位置由 pickFallbackLocation 兜底，时间/境界由 repairSaveData 补齐，
 *     所以这里只记一笔，让流程继续走。
 *
 * 开局正文不在这里卡字数：提示词只要求「写足这一场」，没有固定字数指标，
 * 校验只管「能不能用」。写短了玩家自己会退回重写，不用程序替他决定。
 */

/** 正文低于这个长度就当没写出来 —— 只是「能不能用」的下限，不是质量线 */
export const MIN_OPENING_TEXT_LENGTH = 200;

export interface OpeningValidation {
  /** 正文是否可用；false 才值得整篇重来 */
  ok: boolean;
  /** 硬失败原因（ok=false 时非空） */
  reasons: string[];
  /** 软问题：不影响继续，只记录下来 */
  warnings: string[];
  /** 拿到的指令条数，方便调用方打日志 */
  commandCount: number;
}

const PLACEHOLDER_MARKS = ['placeholder', 'TODO', '待填充'];

interface LooseCommand {
  action?: unknown;
  key?: unknown;
  value?: unknown;
}

/** 位置命令的值是否可用（描述非空、不含 undefined/null 字样、坐标是数字） */
function locationProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object') return '位置值不是对象';
  const obj = value as { 描述?: unknown; x?: unknown; y?: unknown };
  if (typeof obj.描述 !== 'string' || obj.描述.trim().length === 0) return '位置描述为空';
  if (obj.描述.includes('undefined') || obj.描述.includes('null')) return `位置描述含无效内容：${obj.描述}`;
  if (typeof obj.x !== 'number' || typeof obj.y !== 'number') return '位置坐标不是数字';
  return null;
}

export function validateOpeningResponse(response: unknown, options: { log?: boolean } = {}): OpeningValidation {
  const log = options.log !== false;
  const reasons: string[] = [];
  const warnings: string[] = [];
  let commandCount = 0;

  const fail = (reason: string): OpeningValidation => {
    reasons.push(reason);
    if (log) console.warn('[开局校验] 不通过：', reason);
    return { ok: false, reasons, warnings, commandCount };
  };

  if (!response || typeof response !== 'object') {
    return fail(`响应不是对象（实际 ${typeof response}）`);
  }

  const res = response as { text?: unknown; tavern_commands?: unknown };

  // 1. 正文
  if (typeof res.text !== 'string' || res.text.length === 0) {
    return fail('text 字段缺失或不是字符串');
  }
  const text = res.text.trim();
  if (text.length < MIN_OPENING_TEXT_LENGTH) {
    return fail(`正文只有 ${text.length} 字，低于 ${MIN_OPENING_TEXT_LENGTH} 字`);
  }
  const hit = PLACEHOLDER_MARKS.find((mark) => text.includes(mark));
  if (hit) {
    return fail(`正文含占位符「${hit}」`);
  }

  // 2. 指令（软问题：正文已经好了，别为这个把整篇扔掉）
  const rawCommands = res.tavern_commands;
  if (!Array.isArray(rawCommands)) {
    warnings.push('tavern_commands 不是数组，按「本轮没有指令」处理');
  } else if (rawCommands.length === 0) {
    warnings.push('本轮没有拿到初始指令，时间/境界/位置将按创角数据兜底');
  } else {
    commandCount = rawCommands.length;
    const locationCommand = (rawCommands as LooseCommand[]).find(
      (cmd) => cmd && cmd.action === 'set' && (cmd.key === '角色.位置' || cmd.key === '位置'),
    );
    if (!locationCommand) {
      warnings.push('未提供位置命令，稍后用兜底位置');
    } else {
      const problem = locationProblem(locationCommand.value);
      if (problem) warnings.push(`${problem}，稍后用兜底位置`);
    }
  }

  if (log) {
    console.log(
      `[开局校验] 通过：正文 ${text.length} 字，指令 ${commandCount} 条` +
        (warnings.length ? `（${warnings.length} 条提示：${warnings.join('；')}）` : ''),
    );
  }
  return { ok: true, reasons, warnings, commandCount };
}
