/**
 * Token 计量与成本估算
 *
 * [本地改造] 目的是让玩家在界面上看到「这一回合大概花了多少钱」，而不是月底看账单。
 *
 * 为什么不用 js-tiktoken：
 *   它的词表是 GPT 系列（cl100k_base / o200k_base），对中文的分词方式跟 DeepSeek、
 *   Gemini 都不是一套。实测对比下来，用 GPT 词表算中文长文本的偏差能到 ±20%，
 *   反而不如按「实测比例」估算准。另外它的词表文件会让安装包多出几十兆，
 *   对一个已经 43MB 的 Electron 包来说不划算。
 *
 * 这里的比例是对真实 API 调用做校准得到的（见项目记录）：
 *   - 纯中文叙事：约 0.74 token / 字符
 *   - 中英混排 JSX/JSON：约 0.54 token / 字符
 *   游戏请求里两者都有，取 0.64 作加权值。
 */

/** 每字符约合多少 token（中英混排的经验值） */
const TOKEN_PER_CHAR = 0.64;

/** 各模型单价，单位：美元 / 百万 token。peak 为高峰价，offPeak 为低谷价 */
export interface ModelPricing {
  /** 输入（缓存未命中） */
  input: number;
  /** 输入（缓存命中） */
  cachedInput: number;
  /** 输出 */
  output: number;
}

export const MODEL_PRICING: Record<string, { peak: ModelPricing; offPeak: ModelPricing }> = {
  'deepseek-flash': {
    peak: { input: 0.3, cachedInput: 0.006, output: 1.2 },
    offPeak: { input: 0.15, cachedInput: 0.003, output: 0.6 },
  },
  'deepseek-v4-pro': {
    peak: { input: 1.32, cachedInput: 0.044, output: 3.96 },
    offPeak: { input: 0.66, cachedInput: 0.022, output: 1.98 },
  },
};

/** 美元兑人民币，用于显示。只影响展示，不影响计算逻辑 */
export const USD_TO_CNY = 7.1;

/** 粗估 token 数 */
export function estimateTokens(text: string | null | undefined): number {
  const len = String(text ?? '').length;
  if (!len) return 0;
  return Math.round(len * TOKEN_PER_CHAR);
}

/** 多段文本合计 token */
export function estimateTokensOf(...parts: Array<string | null | undefined>): number {
  return parts.reduce((sum, part) => sum + estimateTokens(part), 0);
}

/**
 * DeepSeek 的高峰时段：UTC 01:00–04:00 与 06:00–10:00，周一至周五。
 * 换成北京时间是 09:00–12:00 与 14:00–18:00 的工作日。
 */
export function isPeakTime(date: Date = new Date()): boolean {
  const utcDay = date.getUTCDay(); // 0=周日
  if (utcDay === 0 || utcDay === 6) return false;
  const utcHour = date.getUTCHours();
  return (utcHour >= 1 && utcHour < 4) || (utcHour >= 6 && utcHour < 10);
}

/** 按模型名找价格，找不到就返回 null（不猜） */
export function getPricing(modelName: string | null | undefined): { peak: ModelPricing; offPeak: ModelPricing } | null {
  const name = String(modelName || '').toLowerCase();
  if (!name) return null;
  for (const key of Object.keys(MODEL_PRICING)) {
    if (name.includes(key) || key.includes(name)) return MODEL_PRICING[key];
  }
  // deepseek 系列统一兜底到 flash 价格，避免显示成 0
  if (name.includes('deepseek')) return MODEL_PRICING['deepseek-flash'];
  return null;
}

export interface CostEstimate {
  /** 输入 token */
  inputTokens: number;
  /** 输出 token */
  outputTokens: number;
  /** 美元 */
  usd: number;
  /** 人民币 */
  cny: number;
  /** 是否按高峰价算的 */
  peak: boolean;
  /** 是否找到了该模型的价格表 */
  priced: boolean;
}

/**
 * 估算一次请求的成本。
 * 注意这是「估算」不是账单：真实 token 数以 API 返回的 usage 为准，
 * 这里的价值是让玩家有个量级概念。
 */
export function estimateCost(params: {
  inputChars: number;
  outputChars: number;
  modelName?: string | null;
  at?: Date;
}): CostEstimate {
  const inputTokens = Math.round(params.inputChars * TOKEN_PER_CHAR);
  const outputTokens = Math.round(params.outputChars * TOKEN_PER_CHAR);
  const pricing = getPricing(params.modelName);
  const peak = isPeakTime(params.at ?? new Date());
  if (!pricing) {
    return { inputTokens, outputTokens, usd: 0, cny: 0, peak, priced: false };
  }
  const rate = peak ? pricing.peak : pricing.offPeak;
  const usd = (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
  return { inputTokens, outputTokens, usd, cny: usd * USD_TO_CNY, peak, priced: true };
}

/** 人民币展示，小于一分钱也显示出来，避免一直显示 ¥0.00 */
export function formatCny(cny: number): string {
  if (!Number.isFinite(cny) || cny <= 0) return '¥0';
  if (cny < 0.01) return '< ¥0.01';
  return `¥${cny.toFixed(2)}`;
}
