/**
 * 从对白前的叙述里推断说话人。
 *
 * 为什么要推断：
 *   正文里的对白只有引号（「」或“”），没有「某某说：」这类结构化字段 ——
 *   providerCompat 里明确要求模型不要把对白拆成结构化字段。可一旦把对白画成
 *   独立的框，玩家第一眼就会问「这话谁说的」。正文里不写名字，就只能从叙述里猜。
 *
 * 口径：宁可空着，不可标错。
 *   标错一个名字比不挂名字难看得多 —— 玩家会以为作者写串了人。所以只认三种强信号：
 *   1) 整行只有「某某：」                        —— 最常见，也最确定；
 *   2) 最后一个小句是「某某道 / 笑道 / 低声说…」 —— 说话人提示几乎都落在这一截；
 *   3) 整行以冒号收尾（「某人做了几个动作：」）   —— 取句首主语；
 *   4) 都不成立就不给标签。框照常画，底下空着。
 *
 * 只看紧邻的两行，不往前追：
 *   往前追很容易把上一位说话人的名字安到这一位头上（「老道人」后面接一句
 *   「江采薇道」，再往前找就会串成江采薇在说）。错一次比空着糟。
 */

/** 句首是这些字的，一律不当人名：代词、指示词、量词开头基本都不是名字 */
const PRONOUN_HEAD = /^[他她它我你您咱那这有一某各众旁四两俺汝尔]/

/** 名字不该以这些字收尾：状语、助词、方位词，说明截到的不是完整人名 */
const NOT_NAME_SUFFIX = /[的地得着了过然已正还再又却也都便就儿们]$/

/** 泛称与状语：能读，但不是名字，挂成标签只会让整篇都是「老者」「缓缓」 */
const GENERIC = new Set([
  // 人
  '老者', '老翁', '少年', '少女', '男子', '女子', '孩童', '小孩', '众人', '有人', '那人',
  '此人', '旁人', '对方', '两边', '四下', '四周', '身影', '声音', '话音', '低语', '耳边',
  '心头', '心中', '心里', '眼前', '身后', '门外', '殿内', '屋内', '远处', '近处',
  '老道', '道人', '道士', '尼姑', '和尚', '僧人', '书生', '掌柜', '小二', '伙计',
  '弟子', '长老', '师兄', '师姐', '师弟', '师妹', '师父', '师傅', '前辈', '晚辈',
  '来客', '仆人', '随从', '侍卫', '军士', '官差', '路人', '一人', '一道', '来人',
  // 状语
  '缓缓', '淡淡', '冷冷', '轻轻', '慢慢', '悠悠', '微微', '徐徐', '默默', '静静',
  '低声', '轻声', '沉声', '冷声', '高声', '大声', '柔声', '厉声', '失声', '出声',
])

/** 说话方式：状语只听这几个字（「低声」「笑道」），再宽就会把名字尾巴吃掉 */
const SPEECH_VERB_RE =
  /(?:笑|低|轻|沉|冷|缓|淡|大|高|柔|厉|失|怒|急|连|忙|微)?(?:着|声)?(?:说|道|问|答|喊|叫|喝|叹|骂|嚷|嘀咕|低语|开口|接口|回话)[：:，,。.…]?\s*$/

/** 整行只有「某某：」 */
const WHOLE_NAME_RE = /^([\u4e00-\u9fa5]{2,4})\s*[：:]\s*$/

/**
 * 词边界：名字后面跟到这些字，基本就意味着名字到此为止了。
 * 中文没有空格可以切词，只能靠「人名后面不会跟动词/形容词/身体部位」来断。
 */
const WORD_BOUNDARY =
  /^[，,。.、；;：:！？!?…—\s的着地得了是在也都便就又却已正还再刚才刚和与向对朝被给让使把将从往到起过随手转走站坐立笑看望瞧盯皱眉摇点叹喝骂喊叫问答说讲道嚷嘀咕低轻沉冷缓淡慢急忙连稍略微默静眉眼脸头脚手身心声口肩背腰腿臂指掌腕胸腹唇齿鼻耳喉躯姿容色神情摆抬伸握抚摸拍推拉挥扬垂捏扯拽揽抱扶按掀拂撩撑抖踢跨迈举搁抓挪凑拧拉一二三四五几许若干]$/

/** 小句切分：说话人提示一般落在最后一个逗号之后 */
const CLAUSE_SPLIT = /[，,。.；;！？!?]/

/** 名字末尾粘上的说话动词：「陆志诚道」→「陆志诚」 */
const stripTrailingVerb = (name: string): string =>
  name.replace(/(说|道|问|答|喊|叫|喝|叹|骂|嚷)$/, '')

const clean = (raw: string): string => {
  // 末尾粘着说话动词的先剥掉：「缓缓道」剥成「缓缓」，再让泛称表拒掉它
  const name = stripTrailingVerb(String(raw ?? '').replace(/[\s·]/g, ''))
  // 只认 2-3 字：4 字及以上基本是「名字+状语」被一起截进来了，宁可放弃
  if (name.length < 2 || name.length > 3) return ''
  if (PRONOUN_HEAD.test(name)) return ''
  if (NOT_NAME_SUFFIX.test(name)) return ''
  if (GENERIC.has(name)) return ''
  return name
}

/**
 * 从一段话的开头取出人名。
 * 逐字加长，第一个「后面跟着词边界」的 2-3 字就是名字：
 * 「老道人随手…」→ 2 字「老道」后面是「人」，不是边界；3 字「老道人」后面是「随」，命中。
 */
const headName = (line: string): string => {
  const text = trimLineStart(line)
  if (!text) return ''
  for (let len = 2; len <= 3; len += 1) {
    const cand = text.slice(0, len)
    if (!/^[\u4e00-\u9fa5]+$/.test(cand)) return ''
    const after = text.slice(len, len + 1)
    const bounded = after === '' || WORD_BOUNDARY.test(after)
    if (!bounded) continue
    const name = clean(cand)
    if (name) return name
  }
  return ''
}

/** 剥掉行首的全角空格、缩进和零散的标点，只留正文 */
const trimLineStart = (line: string): string =>
  line.replace(/^[\s\u3000]+/, '').replace(/^[，,。.、；;：:…—]+/, '')

/** 从一行叙述里碰运气 */
const fromLine = (rawLine: string): string => {
  const line = trimLineStart(rawLine)
  if (!line) return ''

  const clauses = line.split(CLAUSE_SPLIT).filter((c) => c.trim())
  const lastClause = clauses.length ? clauses[clauses.length - 1].trim() : ''

  // 1) 整行只有「某某：」
  const whole = line.match(WHOLE_NAME_RE) ?? lastClause.match(WHOLE_NAME_RE)
  if (whole) {
    const name = clean(stripTrailingVerb(whole[1]))
    if (name) return name
  }

  // 2) 最后一个小句是「某某道 / 笑道 / 低声说」
  if (lastClause && SPEECH_VERB_RE.test(lastClause)) {
    const stem = lastClause.replace(SPEECH_VERB_RE, '')
    const name = headName(stem) || headName(lastClause)
    if (name) return name
  }

  // 3) 整行以冒号收尾：模型这就是在引出对白，取句首主语
  if (/[：:]\s*$/.test(line)) {
    const name = headName(line)
    if (name) return name
  }

  return ''
}

/**
 * 推断说话人。`before` 传对白之前的全部正文，函数只看最后两行。
 * 返回空串表示「认不出」，调用方应当不渲染标签，而不是渲染一个占位符。
 */
export function inferSpeaker(before: string): string {
  const lines = String(before ?? '')
    .split('\n')
    .filter((line) => line.trim())
  if (lines.length === 0) return ''

  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 2; i -= 1) {
    const name = fromLine(lines[i])
    if (name) return name
  }
  return ''
}
