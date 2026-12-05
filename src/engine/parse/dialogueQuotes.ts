/**
 * 对话引号口径：「」还是“”。
 *
 * 为什么单独有一层：
 *   同一个模型在不同回合里会把 「」 和 “ ” 混着用，甚至一句用「」、下一句用 “ ”，
 *   读起来像两个人写的。提示词里原先一直硬写着「对白一律用『』」，可那是注册表里的静态文本，
 *   玩家换不了，模型也照样会漂。
 *
 * 现在拆成两件事：
 *   1) `dialogueQuoteRule(style)` —— 告诉模型「这一局只用哪一种」，由提示词层注入；
 *   2) `normalizeDialogueQuotes(text, style)` —— 模型漂了就按口径改回来，落库前统一。
 *      只靠提示词是不够的：静态规则管不住漂移，代码层必须兜一次。
 *
 * 嵌套按「引号里再套引语」处理：外层用第一族、一层及更深用第二族
 * （「」→『』、“” → ‘ ’）。所以同一段话无论模型用哪种写法起头，转换后都只有一种外层引号。
 *
 * 纯逻辑模块：不 import `@/schema/game` —— 那个类型文件会牵出 apiProviders 与一堆 png，
 * 冒烟测试的 `tsc` 直接编不过。
 */

/** 对话引号风格：`corner` = 「」/『』，`double` = “”/‘’ */
export type DialogueQuoteStyle = 'corner' | 'double';

export interface DialogueQuotePair {
  open: string;
  close: string;
}

/** 同族的两种引号：下标 0 是外层，1 是「引号里再套引语」用 */
const FAMILY: Record<DialogueQuoteStyle, [DialogueQuotePair, DialogueQuotePair]> = {
  corner: [
    { open: '「', close: '」' },
    { open: '『', close: '』' },
  ],
  double: [
    { open: '“', close: '”' },
    { open: '‘', close: '’' },
  ],
};

export const DIALOGUE_QUOTE_STYLES: readonly DialogueQuoteStyle[] = ['corner', 'double'];

/** 默认「」：项目此前的正文一直是这个写法，换默认值会让老存档读起来像换了排版 */
export const DEFAULT_DIALOGUE_QUOTE_STYLE: DialogueQuoteStyle = 'corner';

/**
 * 收敛各种写法：设置里可能存的是 `corner` / `「」` / `double` / `“”`，
 * 旧版本或手改的配置文件还可能存中文描述。认不出就用兜底值，不抛错。
 */
export function normalizeDialogueQuoteStyle(
  raw: unknown,
  fallback: DialogueQuoteStyle = DEFAULT_DIALOGUE_QUOTE_STYLE,
): DialogueQuoteStyle {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  if (s === 'corner' || s === '「」' || s === 'bracket' || s === 'cn' || s === 'zh' || s === '中文' || s === '直角') {
    return 'corner';
  }
  if (s === 'double' || s === '“”' || s === '""' || s === 'en' || s === 'quote' || s === '西文' || s === '英文') {
    return 'double';
  }
  return fallback;
}

/** 该风格的外层引号对，界面与预览直接用它 */
export function dialogueQuotePair(style: DialogueQuoteStyle): DialogueQuotePair {
  return FAMILY[normalizeDialogueQuoteStyle(style)][0];
}

/** 用该风格把一句对白括起来（设置页的预览用） */
export function wrapDialogue(text: string, style: DialogueQuoteStyle): string {
  const pair = dialogueQuotePair(style);
  return `${pair.open}${String(text ?? '')}${pair.close}`;
}

const QUOTE_CHARS_RE = /[\u300c\u300d\u300e\u300f\u201c\u201d\u2018\u2019]/;

const isOpener = (ch: string) => ch === '「' || ch === '『' || ch === '“';
const isCloser = (ch: string) => ch === '」' || ch === '』' || ch === '”';

/**
 * 按口径统一对话引号。
 *
 * `「他说：“走吧。”」` → corner 口径下变成 `「他说：『走吧。』」`，double 口径下变成 `“他说：‘走吧。’”`。
 * 已经在目标口径上的文本再跑一遍不会变（幂等），所以正文显示与写入各清洗一次也安全。
 *
 * 单引号 `‘’` 只在「已经在引号里面」时才改写：中文正文里 `’` 也可能只是英文撇号
 * （`O’Brien`、`’26`），在引号外动它会把这些名字写坏。同理，它也不参与深度计数 ——
 * 拿它计数会让后面的引号全错位。
 */
export function normalizeDialogueQuotes(text: string, style: DialogueQuoteStyle = DEFAULT_DIALOGUE_QUOTE_STYLE): string {
  const src = String(text ?? '');
  if (!src || !QUOTE_CHARS_RE.test(src)) return src;

  const pairs = FAMILY[normalizeDialogueQuoteStyle(style)];
  const pick = (depth: number) => (depth > 0 ? pairs[1] : pairs[0]);

  let out = '';
  let depth = 0;
  for (const ch of src) {
    if (isOpener(ch)) {
      out += pick(depth).open;
      depth += 1;
      continue;
    }
    if (isCloser(ch)) {
      if (depth > 0) depth -= 1;
      out += pick(depth).close;
      continue;
    }
    // 引号里层的单引号：只有在引号内才认，否则（英文撇号之类）原样留着
    if ((ch === '‘' || ch === '’') && depth > 0) {
      out += ch === '‘' ? pairs[1].open : pairs[1].close;
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * 提示词里的引号口径。
 *
 * 写得短而硬：模型对「禁止」比对「建议」敏感，而且这段每回合都在，
 * 长了只是在烧 token。
 */
export function dialogueQuoteRule(style: DialogueQuoteStyle): string {
  if (normalizeDialogueQuoteStyle(style) === 'double') {
    return [
      '[对话引号]',
      '人物说出口的话一律用 “ ” 括起来(左“右”),全篇只用这一种,不许中途换。',
      '禁止出现「」、『』、英文 "";引号里再套引语用 ‘ ’。',
      '叙述、动作、心理不要塞进引号里;一句话一对引号。',
    ].join('\n');
  }
  return [
    '[对话引号]',
    '人物说出口的话一律用「」括起来(左「右」),全篇只用这一种,不许中途换。',
    '禁止出现 “ ” 与英文 "";引号里再套引语才用『』。',
    '叙述、动作、心理不要塞进引号里;一句话一对「」。',
  ].join('\n');
}
