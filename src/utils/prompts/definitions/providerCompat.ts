/**
 * 模型兼容层 - 针对不同上游模型的特性差异单独下发的约束
 *
 * [本地改造] 不同模型在同一条提示词下表现差异很大，过去只能靠改正文提示词
 * 去「兼容」某个模型，结果把内容规则也一起改脏了。
 * 这里把「跟模型特性有关」的约束单独抽出来，按当前主 API 自动选取，
 * 内容规则本身保持干净。
 *
 * 已知特性：
 * - DeepSeek：多轮 assistant 历史会让它把「续写历史」当成新任务，
 *   甚至在历史里出现过 JSON 时跟着输出 JSON。需要显式声明「以最后的用户输入为准」。
 * - Gemini：对结构化输出容忍度高，但对超长 system 后半段注意力衰减明显，
 *   需要在末尾重申一次关键格式要求。
 */

/** DeepSeek 标准模式：承认历史存在，但锁定本轮任务 */
export const DEEPSEEK_STANDARD_COMPAT = `
[模型协作约定｜DeepSeek 标准]
- 这个请求里可能带着之前回合的正文。那些是已经发生过的剧情，不是你这次要修改或重写的对象。
- 本轮任务只有一个：接着最后一段玩家输入往下写。不要把历史里的内容重新输出、复述或总结。
- 上下文里同时出现了系统规则、状态数据、历史正文与玩家输入时，优先级从高到低为：系统规则 > 状态数据 > 玩家输入 > 历史正文。
- 历史正文只用来对齐人称、语气、称呼与既成事实，不用来决定这一轮写什么。
- 若历史里出现过结构化数据（JSON、指令块、表格），本轮不要模仿那种格式，按当前输出要求来。
`.trim();

/** DeepSeek 锁格式模式：极端强调输出协议不漂移 */
export const DEEPSEEK_LOCK_FORMAT_COMPAT = `
[模型协作约定｜DeepSeek 锁格式]
- 你这一轮唯一要保证的事情是：输出格式不漂移。
- 只输出正文本身。不加开场白、不加结束语、不加标题、不加「以下是正文」这类引导语。
- 不用 Markdown 代码块包裹正文，不要用连续三个反引号的围栏标记任何内容。
- 不输出任何解释、说明、道歉、免责声明、调试信息或对规则的复述。
- 不输出 JSON、不输出指令块、不输出状态更新。数据更新由后续步骤单独完成。
- 正文里的人说话一律用「」包住原话（不用 “”、不用英文 ""）；不要把对白写成结构化字段。
- 若上下文里存在互相冲突的格式要求，以本段为准。
`.trim();

/** Gemini 模式：末尾重申关键格式 */
export const GEMINI_COMPAT = `
[模型协作约定｜Gemini]
- 前面的系统说明很长，这里只重申三条最重要的：接着写、不得总结、只输出正文。
- 不要复述或改写已经写过的段落，不要用「上一回说到」这类方式开场。
- 不要输出 JSON、代码块、标题或解释性文字。
`.trim();

/** 通用兜底 */
export const GENERIC_COMPAT = `
[模型协作约定]
- 只输出正文本身，不加解释、不加标题、不加代码块包裹。
- 不要复述历史内容，接着最后一段往下写。
`.trim();

/**
 * 根据主 API 的模型名推断该下发哪一档兼容提示词。
 * 判断只看模型标识，不看供应商域名 —— 中转站的模型名通常保留原始标识。
 */
export function pickProviderCompat(modelName: string | undefined | null): string {
  const name = String(modelName || '').toLowerCase();
  if (!name) return '';
  if (name.includes('deepseek')) {
    // DeepSeek 在分步生成下容易被历史带偏，直接上锁格式档更稳
    return DEEPSEEK_LOCK_FORMAT_COMPAT;
  }
  if (name.includes('gemini')) return GEMINI_COMPAT;
  if (name.includes('glm') || name.includes('qwen') || name.includes('kimi')) return GENERIC_COMPAT;
  return '';
}
