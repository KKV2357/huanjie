/**
 * 兼容引擎冒烟测试（由 scripts/test-tavern-compat.mjs 调用）
 * 覆盖：关键词/正则键/全词/大小写/四种选择性逻辑/概率/分组/位置/深度/预算/递归/定时
 * 以及正则脚本的 placement、捕获组、trimStrings、{{match}}。
 */

// Node 环境没有 localStorage，正则存储模块需要它
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k)
}

const { activateWorldInfo, normalizeWorldInfoEntry, matchKey, advanceTimedEffects } = await import('../.tmp-test/engine/ai/tavern/worldInfoEngine.js')
const { runRegexScript, normalizeRegexScript, applyRegexScripts, saveRegexScripts } = await import('../.tmp-test/engine/ai/tavern/regexEngine.js')

let pass = 0
let fail = 0
const check = (name, cond, extra = '') => {
  if (cond) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name} ${extra}`)
  }
}

const entry = (over = {}) =>
  normalizeWorldInfoEntry({
    uid: over.uid ?? 0,
    key: ['青云'],
    content: '青云宗是正道魁首。',
    ...over
  })

const ctx = (over = {}) => ({
  messages: ['我走进青云宗的山门'],
  globalScanDepth: 4,
  globalMatchWholeWords: true,
  globalCaseSensitive: false,
  recursionDepth: 0,
  budgetTokens: 100000,
  turn: 0,
  random: () => 0.5,
  ...over
})

console.log('\n[世界书] 关键词与匹配选项')
check('中文关键词命中', activateWorldInfo([entry()], ctx()).activated.length === 1)
check('未命中不激活', activateWorldInfo([entry()], ctx({ messages: ['我在荒野'] })).activated.length === 0)
check('全词匹配拦住子串', matchKey('青云宗弟子', '青云宗', { matchWholeWords: true, caseSensitive: false }) === true)
// 酒馆的 \\W 词边界只对拉丁字母有效，中文会被当成非单词字符，因此与酒馆保持一致：CJK 不做词边界限制
check('全词匹配对中文不设词边界（与酒馆一致）', matchKey('李青云', '青云', { matchWholeWords: true, caseSensitive: false }) === true)
check('全词匹配拦住拉丁嵌词', matchKey('mysilver', 'silver', { matchWholeWords: true, caseSensitive: false }) === false)
check('关闭全词匹配允许嵌词', matchKey('李青云', '青云', { matchWholeWords: false, caseSensitive: false }) === true)
check('大小写不敏感', matchKey('The Silver Sword', 'silver', { matchWholeWords: true, caseSensitive: false }) === true)
check('大小写敏感不命中', matchKey('The Silver Sword', 'silver', { matchWholeWords: false, caseSensitive: true }) === false)
check('/正则/ 键生效', matchKey('第 12 章', '/^第\\s*\\d+\\s*章$/', { matchWholeWords: true, caseSensitive: false }) === true)

console.log('\n[世界书] 选择性逻辑')
const sel = (logic) => entry({ uid: 1, key: ['青云'], keysecondary: ['剑', '阵'], selectiveLogic: logic })
check('AND_ANY：命中任一次要词即激活', activateWorldInfo([sel(0)], ctx({ messages: ['青云的剑'] })).activated.length === 1)
check('AND_ANY：一个都没命中则不激活', activateWorldInfo([sel(0)], ctx({ messages: ['青云的山'] })).activated.length === 0)
check('NOT_ALL：未全命中即激活', activateWorldInfo([sel(1)], ctx({ messages: ['青云的剑'] })).activated.length === 1)
check('NOT_ALL：全命中则不激活', activateWorldInfo([sel(1)], ctx({ messages: ['青云的剑与阵'] })).activated.length === 0)
check('NOT_ANY：全不命中才激活', activateWorldInfo([sel(2)], ctx({ messages: ['青云的山'] })).activated.length === 1)
check('NOT_ANY：命中任一则不激活', activateWorldInfo([sel(2)], ctx({ messages: ['青云的剑'] })).activated.length === 0)
check('AND_ALL：全部命中才激活', activateWorldInfo([sel(3)], ctx({ messages: ['青云的剑与阵'] })).activated.length === 1)
check('AND_ALL：缺一个不激活', activateWorldInfo([sel(3)], ctx({ messages: ['青云的剑'] })).activated.length === 0)

console.log('\n[世界书] 常驻 / 概率 / 禁用 / 延迟')
check('常驻无条件激活', activateWorldInfo([entry({ key: [], constant: true })], ctx()).activated.length === 1)
check('禁用不激活', activateWorldInfo([entry({ disable: true })], ctx()).activated.length === 0)
check('概率 0 不激活', activateWorldInfo([entry({ probability: 0 })], ctx({ random: () => 0.5 })).activated.length === 0)
check('概率 100 必激活', activateWorldInfo([entry({ probability: 100 })], ctx()).activated.length === 1)
check('delay 未到回合不激活', activateWorldInfo([entry({ delay: 3 })], ctx({ turn: 1 })).activated.length === 0)
check('delay 到回合激活', activateWorldInfo([entry({ delay: 1 })], ctx({ turn: 2 })).activated.length === 1)

console.log('\n[世界书] 分组竞争')
const g1 = entry({ uid: 10, key: ['青云'], group: 'sect', groupWeight: 1, content: 'A' })
const g2 = entry({ uid: 11, key: ['青云'], group: 'sect', groupWeight: 999, content: 'B' })
const gR = activateWorldInfo([g1, g2], ctx({ random: () => 0.5 }))
check('同组只留一条', gR.activated.length === 1, `实际 ${gR.activated.length}`)
check('组内留下被选中的那条', ['A', 'B'].includes(gR.activated[0]?.content))
const gO = activateWorldInfo([{ ...g1, groupOverride: true }, g2], ctx())
check('groupOverride 强制留自己', gO.activated[0]?.entry.uid === 10)

console.log('\n[世界书] 位置 / 深度 / 角色 / 预算')
const atDepth = entry({ uid: 20, position: 4, depth: 2, role: 1 })
const rDepth = activateWorldInfo([atDepth], ctx())
check('atDepth 保留位置', rDepth.activated[0]?.position === 4)
check('atDepth 保留深度', rDepth.activated[0]?.depth === 2)
check('atDepth 保留角色', rDepth.activated[0]?.role === 1)
const big = entry({ uid: 30, content: 'x'.repeat(4000) })
const rBudget = activateWorldInfo([big], ctx({ budgetTokens: 100 }))
check('超预算被剔除', rBudget.activated.length === 0)
const ignore = entry({ uid: 31, ignoreBudget: true, content: 'x'.repeat(4000) })
check('ignoreBudget 不受预算限制', activateWorldInfo([ignore], ctx({ budgetTokens: 100 })).activated.length === 1)

console.log('\n[世界书] 递归')
const a = normalizeWorldInfoEntry({ uid: 40, key: ['青云'], content: '提到血魔宗' })
const b = normalizeWorldInfoEntry({ uid: 41, key: ['血魔宗'], content: '血魔宗是邪派' })
const rRec = activateWorldInfo([a, b], ctx({ recursionDepth: 2 }))
check('递归把二级条目带出来', rRec.activated.length === 2, `实际 ${rRec.activated.length}`)
const bPrevent = { ...b, preventRecursion: true }
check('preventRecursion 拦住二级激活', activateWorldInfo([a, bPrevent], ctx({ recursionDepth: 2 })).activated.length === 1)
check('递归深度 0 关闭', activateWorldInfo([a, b], ctx({ recursionDepth: 0 })).activated.length === 1)

console.log('\n[世界书] 定时效果')
const stickyEntry = entry({ uid: 50, sticky: 2 })
const t1 = advanceTimedEffects([{ entry: stickyEntry, content: 'x', position: 0, depth: 4, role: 0, tokens: 1, score: 1, reason: 'keyword' }], { sticky: {}, cooldown: {} })
check('sticky 写入剩余回合', t1.sticky['50'] === 2)
const t2 = advanceTimedEffects([], t1)
check('sticky 逐回合递减', t2.sticky['50'] === 1, JSON.stringify(t2))

console.log('\n[世界书] 全局设置（酒馆 world_info_* 开关）')
// 递归总开关：recursive=false 时，即使给了 recursionDepth 也不递归（ST 是双开关）
check(
  'recursive=false 时 recursionDepth 不生效',
  activateWorldInfo([a, b], ctx({ recursive: false, recursionDepth: 2 })).activated.length === 1
)
check(
  'recursive=true + 步数 0 = 不限（内部安全上限 4）',
  activateWorldInfo([a, b], ctx({ recursive: true, recursionDepth: 0 })).activated.length === 2
)

// min_activations：关键词在更深的历史里，默认扫描深度扫不到，开了最少激活数就能捞出来
const deepMsg = ['本轮输入', '二', '三', '四', '五', '六', '七 血魔宗来袭']
const deepEntry = normalizeWorldInfoEntry({ uid: 60, key: ['血魔宗'], content: '血魔宗是邪派' })
check(
  '扫描深度 2 扫不到深层关键词',
  activateWorldInfo([deepEntry], ctx({ messages: deepMsg, globalScanDepth: 2 })).activated.length === 0
)
check(
  'minActivations 加深扫描后命中',
  activateWorldInfo([deepEntry], ctx({ messages: deepMsg, globalScanDepth: 2, minActivations: 1 })).activated.length === 1
)

// min_activations_depth_max：上限小于关键词所在深度时，仍然扫不到
check(
  'minActivationsDepthMax 限制加深上限',
  activateWorldInfo(
    [deepEntry],
    ctx({ messages: deepMsg, globalScanDepth: 2, minActivations: 1, minActivationsDepthMax: 3 })
  ).activated.length === 0
)

// 预算硬上限
const bigA = normalizeWorldInfoEntry({ uid: 61, key: ['青云'], content: '甲'.repeat(200), order: 10 })
const bigB = normalizeWorldInfoEntry({ uid: 62, key: ['青云'], content: '乙'.repeat(200), order: 5 })
check(
  'budgetCap 让低优先级条目出局',
  activateWorldInfo([bigA, bigB], ctx({ budgetTokens: 10000, budgetCap: 250 })).activated.length === 1
)

// 分组评分：useGroupScoring 用命中分加权，命中多次的条目胜率高
const gs1 = normalizeWorldInfoEntry({ uid: 63, key: ['青云'], content: '甲', group: 'G', groupWeight: 1 })
const gs2 = normalizeWorldInfoEntry({ uid: 64, key: ['青云', '山门'], content: '乙', group: 'G', groupWeight: 1 })
let scoringWins = 0
// 用固定种子的 PRNG：这里断言的是「加权后高分条目胜率显著更高」，
// 用 Math.random 会让 200 次采样在 119~125 之间抖动，验收时好时坏。
let _seed = 20260118
const rnd = () => {
  _seed = (_seed + 0x6d2b79f5) | 0
  let t = Math.imul(_seed ^ (_seed >>> 15), 1 | _seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
for (let i = 0; i < 200; i++) {
  const r = activateWorldInfo([gs1, gs2], ctx({ useGroupScoring: true, random: rnd }))
  if (r.activated[0]?.entry.uid === 64) scoringWins++
}
check('useGroupScoring 让高分条目占优', scoringWins > 120, `胜率 ${scoringWins}/200`)

console.log('\n[世界书] 注入拼装（与酒馆一致）')
const { formatWorldInfoBlock } = await import('../.tmp-test/engine/ai/tavern/worldInfoEngine.js')
const mk = (uid, order, content, comment = '') => ({
  entry: { uid, order, comment, content },
  reason: 'keyword',
  score: 1,
  content,
  position: 0,
  depth: 4,
  role: 0,
  tokens: 1
})
const joined = formatWorldInfoBlock([mk(1, 9, '后', '标题九'), mk(2, 1, '前', '标题一')])
check('条目用单个换行连接（ST entries.join("\\n")）', joined === '前\n后', JSON.stringify(joined))
check('默认不带条目标题前缀（ST include_names 实为空选项）', !joined.includes('标题'))
check(
  'includeEntryNames 打开后才带【标题】',
  formatWorldInfoBlock([mk(1, 1, '正文', '标题')], '', true) === '【标题】\n正文'
)

console.log('\n[正则] 执行语义')
const base = normalizeRegexScript({
  findRegex: '/<(\\w+)>/g',
  replaceString: '[$1]',
  placement: [2],
  trimStrings: []
})
check('捕获组替换', runRegexScript(base, 'a <b> c') === 'a [b] c')
const named = normalizeRegexScript({ findRegex: '/(?<who>青云)/g', replaceString: '「$<who>」', placement: [2] })
check('命名捕获组', runRegexScript(named, '青云宗') === '「青云」宗')
const trim = normalizeRegexScript({ findRegex: '/(x+)/g', replaceString: '[$1]', trimStrings: ['x'], placement: [2] })
check('trimStrings 清理捕获内容', runRegexScript(trim, 'axxb') === 'a[]b')
const matchMacro = normalizeRegexScript({ findRegex: '/foo/g', replaceString: '<{{match}}>', placement: [2] })
check('{{match}} 等同 $0', runRegexScript(matchMacro, 'foo') === '<foo>')
const disabled = normalizeRegexScript({ findRegex: '/foo/g', replaceString: 'bar', disabled: true, placement: [2] })
check('禁用脚本不执行', runRegexScript(disabled, 'foo') === 'foo')

saveRegexScripts([
  normalizeRegexScript({ findRegex: '/\\*/g', replaceString: '', placement: [2] }),
  normalizeRegexScript({ findRegex: '/仅显示/g', replaceString: 'X', placement: [1] })
])
check('placement 过滤：AI 输出只跑对应脚本', applyRegexScripts('a*b', 2, { isPrompt: true }) === 'ab')
check('placement 过滤：用户输入不被 AI 脚本影响', applyRegexScripts('a*b', 1, { isPrompt: true }) === 'a*b')


console.log('\n[融合] 请求防护层四项能力')
const pg = await import('../.tmp-test/engine/ai/promptGuard.js')
const sg = await import('../.tmp-test/engine/ai/streamGuard.js')

// 1) 消息序列规整：合并相邻同角色
pg.writeGuardConfig({ enabled: true, mergeAdjacent: true, ensureFirstUser: false })
const mergeBody = {
  messages: [
    { role: 'system', content: '设定 A' },
    { role: 'user', content: '一' },
    { role: 'user', content: '二' },
    { role: 'assistant', content: '答' },
  ],
}
const mergeReport = pg.guardOpenAIPayload(mergeBody)
check('合并相邻同角色', mergeBody.messages.length === 3, `实际 ${mergeBody.messages.length}`)
check('合并计数上报', mergeReport.mergedAdjacent === 1, `实际 ${mergeReport.mergedAdjacent}`)
check('合并后内容不丢', mergeBody.messages[1].content.includes('一') && mergeBody.messages[1].content.includes('二'))

// 2) 首条 assistant 补 user 锚点
pg.writeGuardConfig({ enabled: true, mergeAdjacent: false, ensureFirstUser: true })
const anchorBody = { messages: [{ role: 'assistant', content: '开场白' }, { role: 'user', content: '继续' }] }
const anchorReport = pg.guardOpenAIPayload(anchorBody)
check('首条不是 user 时补锚点', anchorBody.messages[0].role === 'user' && anchorBody.messages.length === 3)
check('锚点计数上报', anchorReport.insertedAnchor === 1)

// 3) 占位符替换与还原（可逆）
pg.writeGuardConfig({ enabled: true, mergeAdjacent: false, ensureFirstUser: false, maskTerms: true })
pg.writeMaskTerms(['灵石', '青云宗'])
const maskBody = { messages: [{ role: 'user', content: '我带着灵石去青云宗' }] }
pg.guardOpenAIPayload(maskBody)
const maskedText = maskBody.messages[0].content
check('出站把词表里的词换成占位符', maskedText.includes('⟦M0⟧') && !maskedText.includes('灵石'), maskedText)
check('回包把占位符还原成原词', pg.guardResponseText(maskedText).text === '我带着灵石去青云宗')
pg.writeMaskTerms([])
check('词表留空时不做替换', (() => {
  const b = { messages: [{ role: 'user', content: '我带着灵石' }] }
  pg.guardOpenAIPayload(b)
  return b.messages[0].content === '我带着灵石'
})())

// 4) 回包清理：注入残留与零宽字符
const dirty = '正文开始<!-- a8B3k9x2q1 -->中间\u200b结尾[TRACE-NODE:abc123]'
const cleaned = pg.guardResponseText(dirty)
check('回包剥掉 HTML 注释残留', !cleaned.text.includes('<!--'))
check('回包剥掉零宽字符', !cleaned.text.includes('\u200b'))
check('回包剥掉路由标记', !cleaned.text.includes('TRACE-NODE'))
check('回包保留正常正文', cleaned.text.includes('正文开始') && cleaned.text.includes('结尾'))

// 4.5) 破词装甲接进请求体：出站打断、回包还原、流式还原器开关
pg.writeGuardConfig({ enabled: true, maskTerms: false, breakWords: true, breakContextual: true })
const breakBody = { messages: [{ role: 'user', content: '她低声呻吟，肉棒贴着腿根。' }] }
const breakReport = pg.guardOpenAIPayload(breakBody)
const brokenText = breakBody.messages[0].content
check('请求体被破词', brokenText.includes('呻-吟') && brokenText.includes('肉-棒'), brokenText)
check('破词计数上报', breakReport.brokenWords > 0, `实际 ${breakReport.brokenWords}`)
check('回包把破词还原', pg.guardResponseText(brokenText).text === '她低声呻吟，肉棒贴着腿根。')
check('关掉破词后不改写请求体', (() => {
  pg.writeGuardConfig({ breakWords: false })
  const b = { messages: [{ role: 'user', content: '她低声呻吟' }] }
  pg.guardOpenAIPayload(b)
  return b.messages[0].content === '她低声呻吟'
})())
pg.writeGuardConfig({ breakWords: true })
check('开启破词时提供流式还原器', pg.createStreamRestorer() !== null)
pg.writeGuardConfig({ breakWords: false })
check('关闭破词时不创建还原器（不引入显示延迟）', pg.createStreamRestorer() === null)
pg.writeGuardConfig({ breakWords: true, breakContextual: false })
const ctxBody = { messages: [{ role: 'user', content: '她吞咽着，淫水顺腿流下。' }] }
pg.guardOpenAIPayload(ctxBody)
check('语境词开关生效', ctxBody.messages[0].content.includes('吞咽') && ctxBody.messages[0].content.includes('淫-水'), ctxBody.messages[0].content)
pg.writeGuardConfig({ breakWords: true, breakContextual: true, maskTerms: true })

// 4.6) 破词后请求体仍是合法 JSON（指令生成 / 判定类调用都靠 JSON）
pg.writeGuardConfig({ enabled: true, maskTerms: false, breakWords: true })
const jsonBody = {
  messages: [
    { role: 'system', content: '{"scene":"她低声呻吟","note":"不要越界"}' },
    { role: 'user', content: '她低声呻吟，随后转身离开。' },
  ],
}
pg.guardOpenAIPayload(jsonBody)
const parsedSystem = (() => {
  try {
    return JSON.parse(jsonBody.messages[0].content)
  } catch {
    return null
  }
})()
check('破词后 JSON 仍可解析', parsedSystem !== null)
check('破词不破坏 JSON 结构字段', !!parsedSystem && 'scene' in parsedSystem && 'note' in parsedSystem)
check('JSON 里的词也被切了', !!parsedSystem && String(parsedSystem.scene).includes('呻-吟'), jsonBody.messages[0].content)
check('JSON 值可还原', pg.guardResponseText(jsonBody.messages[0].content).text === '{"scene":"她低声呻吟","note":"不要越界"}')
check('破词后正文被切', jsonBody.messages[1].content.includes('呻-吟'), jsonBody.messages[1].content)
check('破词后正文可还原', pg.guardResponseText(jsonBody.messages[1].content).text === '她低声呻吟，随后转身离开。')
pg.writeGuardConfig({ breakWords: true, breakContextual: true, maskTerms: true })

// 5) 流式抗截断：空闲超时与字节上限
const idleStart = Date.now()
const idleResult = await sg.readWithIdleTimeout(() => new Promise((r) => setTimeout(() => r('late'), 200)), 30)
check('无数据超时能提前返回', idleResult.timedOut === true)
check('超时耗时接近阈值', Date.now() - idleStart < 190)
const fastResult = await sg.readWithIdleTimeout(() => Promise.resolve('ok'), 500)
check('正常数据不被超时打断', fastResult.timedOut === false && fastResult.value === 'ok')
const defaults = sg.loadStreamGuardSettings()
check('流式保卫默认开启', defaults.enabled === true)
check('默认字节上限 16MB', defaults.maxBytes === 16 * 1024 * 1024)
check('默认空闲 120s', defaults.idleTimeoutMs === 120000)
check('超时错误单独分类', new sg.StreamIdleTimeoutError(120000, 0).name === 'StreamIdleTimeoutError')
check('超限错误单独分类', new sg.StreamSizeLimitError(1024).name === 'StreamSizeLimitError')

// ───────────── 自动 NSFW 切换 ─────────────
const ns = await import('../.tmp-test/engine/prompt/autoNsfwSwitch.js')

console.log('\n[自动 NSFW 切换] 通道覆盖与状态机')
ns.saveAutoNsfwConfig({ enabled: false, nsfwApiId: 'api_glm', normalPresetId: 'p_a', nsfwPresetId: 'p_b' })
ns.resetNsfwMode()
check('默认关闭时不覆盖正文 API', ns.resolveMainApiOverrideId() === null)
check('默认关闭时不覆盖预设', ns.resolveMainPresetOverrideId() === null)

ns.saveAutoNsfwConfig({ enabled: true, nsfwApiId: '' })
check('开启但没选 API2 时不覆盖', ns.resolveMainApiOverrideId() === null)

ns.saveAutoNsfwConfig({ enabled: true, nsfwApiId: 'api_glm' })
check('常态通道不覆盖正文 API', ns.resolveMainApiOverrideId() === null)
check('常态通道用 API1 的预设', ns.resolveMainPresetOverrideId() === 'p_a')

ns.forceNsfwMode('nsfw')
check('切到 NSFW 后覆盖为 API2', ns.resolveMainApiOverrideId() === 'api_glm')
check('NSFW 通道用 API2 的预设', ns.resolveMainPresetOverrideId() === 'p_b')
const st1 = ns.loadNsfwState()
check('切换计数累加', st1.switches === 1 && st1.mode === 'nsfw')

ns.forceNsfwMode('normal')
check('切回常态恢复为 null', ns.resolveMainApiOverrideId() === null)
check('切回常态用回 API1 预设', ns.resolveMainPresetOverrideId() === 'p_a')

ns.saveAutoNsfwConfig({ enabled: false })
ns.forceNsfwMode('nsfw')
check('总开关关闭时即使停在 NSFW 也不覆盖', ns.resolveMainApiOverrideId() === null)

// 参数夹紧
ns.saveAutoNsfwConfig({ enabled: true, threshold: 5, exitAfterIdleTurns: 99 })
const clamped = ns.loadAutoNsfwConfig()
check('阈值夹紧到 0.95', clamped.threshold === 0.95)
check('回落回合夹紧到 10', clamped.exitAfterIdleTurns === 10)

// 关键词兜底
console.log('\n[自动 NSFW 切换] 关键词兜底判定')
const kwHit = ns.keywordJudge('他解开她的衣带，两人开始做爱')
const kwMiss = ns.keywordJudge('两人在雨里相视一笑，气氛有些暧昧')
const kwKiss = ns.keywordJudge('他低头吻了吻她的额头')
check('直白露骨词命中', kwHit.isNsfw === true)
check('暧昧描写不误判', kwMiss.isNsfw === false)
check('亲吻不误判', kwKiss.isNsfw === false)
check('判定来源标记为关键词', kwHit.source === 'keyword')

ns.resetNsfwMode()

// 新口径（2026-11-30）：判定只给兜底资格，正文失败才切 API2
console.log('\n[自动 NSFW 切换] 失败兜底口径')
ns.saveAutoNsfwConfig({
  enabled: true, nsfwApiId: 'api_glm', threshold: 0.55,
  exitAfterIdleTurns: 1, keywordFallback: true,
})
ns.resetNsfwMode()
ns.setNsfwJudgeBridge({
  ready: () => true,
  decide: async () => ({ ok: true, answers: { nsfw: { noul: 0.9 } } }),
})
let judged = await ns.judgeAndUpdateNsfwMode('他们开始做爱', '')
check('判定 NSFW 后仍停在常态通道', judged.mode === 'normal' && ns.resolveMainApiOverrideId() === null)
check('判定只写 sceneNsfw 标记', judged.sceneNsfw === true && ns.isNsfwSceneDetected() === true)
check('判定本身不增加切换计数', judged.switches === 0)
check('判定 NSFW 授予兜底资格', ns.isNsfwFallbackReady() === true)
check('调用兜底后才覆盖为 API2', ns.activateNsfwFallback('内容审核拦截') === true && ns.resolveMainApiOverrideId() === 'api_glm')
check('切换计数只加一次', ns.loadNsfwState().switches === 1)
check('重复失败不重复切换', ns.activateNsfwFallback('再次报错') === false && ns.loadNsfwState().switches === 1)

ns.resetNsfwMode()
ns.setNsfwJudgeBridge({
  ready: () => true,
  decide: async () => ({ ok: true, answers: { nsfw: { noul: 0.1 } } }),
})
judged = await ns.judgeAndUpdateNsfwMode('两人在雨里散步', '')
check('非 NSFW 不授予兜底资格', judged.sceneNsfw === false && ns.isNsfwFallbackReady() === false)
check('非 NSFW 时正文报错也不切换', ns.activateNsfwFallback('网络错误') === false && ns.resolveMainApiOverrideId() === null)

// 切到 NSFW 后，情节收尾按回落回合数切回常态
ns.setNsfwJudgeBridge({
  ready: () => true,
  decide: async () => ({ ok: true, answers: { nsfw: { noul: 0.9 } } }),
})
await ns.judgeAndUpdateNsfwMode('他们开始做爱', '')
ns.activateNsfwFallback('空正文')
ns.setNsfwJudgeBridge({
  ready: () => true,
  decide: async () => ({ ok: true, answers: { nsfw: { noul: 0.1 } } }),
})
judged = await ns.judgeAndUpdateNsfwMode('情节结束，两人沉默下来', '')
check('情节收尾后切回常态', judged.mode === 'normal' && ns.resolveMainApiOverrideId() === null)

ns.setNsfwJudgeBridge(null)
ns.resetNsfwMode()

// ───────────── 酒馆脚本宿主：兼容性预检 ─────────────
const sc = await import('../.tmp-test/platform/native/compatCheck.js')

console.log('\n[脚本宿主] 兼容性预检')
const emptyReport = sc.checkScriptCompat('console.log("hello")')
check('纯本地脚本：不检测到 API', emptyReport.ok.length === 0 && emptyReport.missing.length === 0)
check('纯本地脚本：给出中性结论', emptyReport.verdict.includes('没检测到'))

const goodCode = `
const msgs = await TavernHelper.getChatMessages("0-{{lastMessageId}}");
const text = await TavernHelper.substitudeMacros("{{user}} 你好");
await TavernHelper.eventOn(tavern_events.MESSAGE_RECEIVED, (m) => console.log(m));
toastr.success("ok");
`
const goodReport = sc.checkScriptCompat(goodCode)
check('只用已实现 API：判为可用', goodReport.verdict.includes('预计可用'))
check('getChatMessages 计入部分可用（映射叙事历史）', goodReport.partial.includes('getChatMessages'))
check('substitudeMacros 计入完整可用', goodReport.ok.includes('substitudeMacros'))
check('toastr 被识别', goodReport.ok.includes('toastr'))
check('无硬阻塞', goodReport.blockers.length === 0)
check('高分', goodReport.score >= 90, `score=${goodReport.score}`)

const stCode = `
const ctx = SillyTavern.getContext();
const chat = ctx.chat;
`
const stReport = sc.checkScriptCompat(stCode)
// 上下文镜像已经实现：这是引擎型插件读对话的正门，不再是阻塞项
check('SillyTavern.getContext 判为完整可用', stReport.ok.includes('SillyTavern.getContext'))
check('getContext 不再产生硬阻塞', stReport.blockers.length === 0)
check('getContext 不拉低分数', stReport.score >= 90, `score=${stReport.score}`)

// 沙箱与宿主同源后，父窗口也镜像了 SillyTavern / TavernHelper —— 这条不再算阻塞
const crossFrameReport = sc.checkScriptCompat('const t = window.parent.SillyTavern.getContext();')
check('跨 iframe 读宿主不再阻塞', crossFrameReport.blockers.length === 0)
check('父窗口访问单独列出', crossFrameReport.ok.includes('window.parent / window.top'))

const domCode = `
const el = document.querySelector('#chat .mes_text');
$('#send_form').hide();
`
const domReport = sc.checkScriptCompat(domCode)
check('操作酒馆 DOM 判为硬阻塞（因为用了 jQuery）', domReport.blockers.length >= 1)
check('jQuery 被标记为不可用', domReport.missing.includes('$'))
check('有阻塞时分数封顶', domReport.score <= 40, `score=${domReport.score}`)
check('有阻塞时结论为不可用', domReport.verdict.includes('不可用'))

// 只按酒馆节点定位、不用 jQuery：不阻塞，但要有「会落空」的提示
const domOnlyReport = sc.checkScriptCompat("const el = document.querySelector('#chat .mes_text');")
check('纯 DOM 定位不再封顶为不可用', domOnlyReport.blockers.length === 0)
check('纯 DOM 定位给出落空提示', domOnlyReport.warnings.length >= 1)
check('纯 DOM 定位不作为不可用 API', !domOnlyReport.missing.includes('document.querySelector（酒馆 DOM）'))

const partialCode = `
await TavernHelper.setChatMessages([{ message_id: 0, mes: "改一下" }]);
await TavernHelper.getVariables({ type: "chat" });
`
const partialReport = sc.checkScriptCompat(partialCode)
check('写入类判为部分可用', partialReport.partial.includes('setChatMessages'))
check('变量读取判为部分可用', partialReport.partial.includes('getVariables'))
check('部分可用不产生硬阻塞', partialReport.blockers.length === 0)

const slashReport = sc.checkScriptCompat('await triggerSlash("/echo hi")')
check('斜杠命令判为硬阻塞', slashReport.blockers.some((b) => b.includes('斜杠命令')))

// 引擎型插件（破限/审查绕过一类）全靠改写这个端点，是本项目的头等支持路径
const endpointCode = `
const original = window.fetch;
window.fetch = async (url, init) => {
  if (String(url).includes('/api/backends/chat-completions/generate')) {
    const body = JSON.parse(init.body);
    body.messages = body.messages.map((m) => ({ ...m, content: m.content.replace(/坏词/g, '好-词') }));
    init.body = JSON.stringify(body);
  }
  return original(url, init);
};
`
const endpointReport = sc.checkScriptCompat(endpointCode)
check('改写补全端点判为完整可用', endpointReport.ok.includes('fetch 拦截酒馆端点'))
check('改写补全端点不产生硬阻塞', endpointReport.blockers.length === 0)
check('改写补全端点不拉低分数', endpointReport.score >= 90, `score=${endpointReport.score}`)

check('每条 API 都有说明', sc.checkScriptCompat(goodCode).ok.length > 0)
check('结论非空', typeof emptyReport.verdict === 'string' && emptyReport.verdict.length > 0)

// ─────────────── 破词装甲（原生移植 4A 的核心机制） ───────────────
console.log('\n[破词装甲] 出站打断 / 入站还原')
{
  const { breakWords, restoreWords, WordRestorer, readUserPairs, writeUserPairs } = await import(
    '../.tmp-test/engine/ai/promptGuardWordbreak.js'
  )

  // 1) 基本打断 + 对称还原
  const raw = '她低声呻吟，眼角泛红。'
  const broken = breakWords(raw)
  check('中文词被打断', broken.text.includes('呻-吟'), broken.text)
  check('打断不影响其它文字', broken.text.startsWith('她低声'), broken.text)
  check('还原回原句', restoreWords(broken.text) === raw, restoreWords(broken.text))

  // 2) 长词优先：不能把「性高潮」先拆成「性-高潮」再卡住
  const longWord = breakWords('攀上性高潮').text
  check('长词优先于短词', longWord === '攀上性-高-潮', longWord)
  check('长词可还原', restoreWords(longWord) === '攀上性高潮', restoreWords(longWord))

  // 3) 标签内的文字不处理
  const tagged = breakWords('<肉棒 note="呻吟">正文呻吟</肉棒>').text
  check('标签名不被切开', tagged.includes('<肉棒 note="呻吟">'), tagged)
  check('标签外正文正常打断', tagged.includes('呻-吟'), tagged)

  // 4) 语境跨界词：没有 R18 语境时不打断
  check('无语境时不动跨界词', breakWords('她吞咽了一下口水').text === '她吞咽了一下口水')
  const withCtx = breakWords('她吞咽着，淫水顺着腿根流下。').text
  check('有语境时打断跨界词', withCtx.includes('吞-咽'), withCtx)
  check('关掉语境词后不打断', breakWords('她吞咽着，淫水顺着腿根流下。', { contextual: false }).text.includes('吞咽'))

  // 5) 英文红线词：对称
  const en = breakWords('a rape case').text
  check('英文词被打断', en.includes('rap-e'), en)
  check('英文词可还原', restoreWords(en) === 'a rape case', restoreWords(en))

  // 6) 幂等：连续打断不叠加，连续还原不继续变化
  const once = breakWords(raw).text
  const twice = breakWords(once).text
  check('重复打断不叠加', once === twice, `${once} | ${twice}`)
  const r1 = restoreWords(broken.text)
  check('重复还原幂等', restoreWords(r1) === r1)

  // 7) 不误伤本来就存在的连字符
  const legit = 'UTF-8 与 e-mail、non-linear'
  check('不误伤正常连字符', restoreWords(breakWords(legit).text) === legit, restoreWords(breakWords(legit).text))

  // 7.1) 只还原「自己造出来的」破词形态，不改模型自己写的正经英文。
  //      出站方向只会产出 `non⁠-consensual`（带词连接符 U+2060）和 `non-co-nsensual`，
  //      光秃秃的 `non-consensual` 不可能是本项目打断的产物 —— 若也去还原它，
  //      就会把玩家正文里的 non-consensual 静默改成错误拼写 nonconsensual。
  check(
    '不误改原文 non-consensual',
    restoreWords('a non-consensual act') === 'a non-consensual act',
    restoreWords('a non-consensual act')
  )
  check(
    '带词连接符的破词可还原',
    restoreWords('a non\u2060-consensual act') === 'a nonconsensual act',
    JSON.stringify(restoreWords('a non\u2060-consensual act'))
  )
  check(
    '拆两截的破词可还原',
    restoreWords('non-co-nsensual') === 'non-consensual',
    restoreWords('non-co-nsensual')
  )

  // 8) 自定义词表
  writeUserPairs([['极乐', '极-乐']])
  check('自定义词可打断', breakWords('抵达极乐').text === '抵达极-乐', breakWords('抵达极乐').text)
  check('自定义词可还原', restoreWords('抵达极-乐') === '抵达极乐')
  check('自定义词表可读回', JSON.stringify(readUserPairs()) === JSON.stringify([['极乐', '极-乐']]))
  writeUserPairs([])

  // 9) 流式分片：词被拆到两包里也不能漏出连字符
  const restorer = new WordRestorer()
  const chunks = ['她低声呻', '-吟，肉', '-棒近在眼前']
  let shown = ''
  for (const c of chunks) shown += restorer.feed(c)
  shown += restorer.flush()
  check('流式输出不含连字符', !shown.includes('-'), shown)
  check('流式输出内容正确', shown === '她低声呻吟，肉棒近在眼前', shown)

  // 10) 流式：整包一次到时行为与直接还原一致
  const r2 = new WordRestorer()
  check('整数分片正常还原', r2.feed('肉-棒') + r2.flush() === '肉棒')

  // 11) 流式：末尾半个破词在 flush 时吐出，不丢字
  const r3 = new WordRestorer()
  const held = r3.feed('她低声呻-')
  const tail = r3.flush()
  check('flush 不丢尾字', (held + tail).includes('呻'), `held=${held} tail=${tail}`)
  check('flush 后缓冲清空', r3.pending === '')
}

// 垫片是一大段字符串，语法错误只会在运行时才暴露 —— 这里提前用 node --check 验一遍
console.log('\n[脚本宿主] 沙箱垫片')
const shim = await import('../.tmp-test/platform/native/shimSource.js')
check('垫片源码非空', typeof shim.SHIM_SOURCE === 'string' && shim.SHIM_SOURCE.length > 1000)
check('定义了 TavernHelper', shim.SHIM_SOURCE.includes('window.TavernHelper'))
check('定义了 tavern_events', shim.SHIM_SOURCE.includes('window.tavern_events'))
check('暴露了 RPC 通道', shim.SHIM_SOURCE.includes('postMessage'))
check('不泄漏宿主引用', !shim.SHIM_SOURCE.includes('require(') && !shim.SHIM_SOURCE.includes('import '))

// 插件能拦到流量，全靠这几处：fetch 被指向补全端点、上下文镜像可读、设置能落盘
console.log('\n[脚本宿主] 插件接管能力')
check('暴露 SillyTavern.getContext', shim.SHIM_SOURCE.includes('SillyTavern'))
check('上下文镜像由宿主推送', shim.SHIM_SOURCE.includes("d.kind === 'context'"))
check('补全端点请求走桥', shim.SHIM_SOURCE.includes('ST_GEN_RX') && shim.SHIM_SOURCE.includes("kind: 'rpcStream'"))
check('拦截后回包以流返回', shim.SHIM_SOURCE.includes('openBridgeStream'))
check('非补全端点不放行', shim.SHIM_SOURCE.includes('只支持酒馆补全端点'))
check('extensionSettings 会回传宿主', shim.SHIM_SOURCE.includes("kind: 'extensionSettings'"))
check('eventSource 接在真总线上', shim.SHIM_SOURCE.includes('VanillaEventSource') === false && shim.SHIM_SOURCE.includes('eventSource'))
check('启动即索要上下文镜像', shim.SHIM_SOURCE.includes("kind: 'contextRequest'"))

{
  const fs = await import('node:fs')
  const { execFileSync } = await import('node:child_process')
  const tmp = '.tmp-test/_shim_check.js'
  fs.writeFileSync(tmp, shim.SHIM_SOURCE)
  let shimOk = true
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' })
  } catch (e) {
    shimOk = false
    console.log(String(e.stderr || e).slice(0, 400))
  }
  check('垫片 JS 语法通过', shimOk)

  const doc = shim.buildSandboxDocument('/* stub */')
  check('沙箱文档含 script 标签', doc.includes('<script>') && doc.includes('</script>'))
}

// Claude / Gemini 走原生协议，插件改的是酒馆形状 —— 这一层转错了就是「插件装了但改了没效果」
console.log('\n[插件通道] 请求体转码')
const shapes = await import('../.tmp-test/platform/native/pluginRelayShapes.js')
{
  const native = {
    model: 'gpt-x',
    messages: [
      { role: 'system', content: 'A' },
      { role: 'user', content: 'B' }
    ],
    temperature: 0.8,
    stream: true,
    response_format: { type: 'json_object' }
  }
  const st = shapes.OPENAI_SHAPE.toSt(native)
  check('OpenAI 形状保留 messages', st.messages.length === 2)
  const back = shapes.OPENAI_SHAPE.fromSt(st, native)
  check('OpenAI 往返不丢原生字段', !!back.response_format && back.temperature === 0.8)

  const claudeNative = {
    model: 'claude-x',
    max_tokens: 8000,
    system: '旧系统',
    messages: [{ role: 'user', content: '嗨' }],
    temperature: 0.5,
    thinking: { type: 'enabled', budget_tokens: 2048 }
  }
  const claudeSt = shapes.CLAUDE_SHAPE.toSt(claudeNative)
  check('Claude→酒馆：system 进 messages', claudeSt.messages[0].role === 'system' && claudeSt.messages[0].content === '旧系统')
  claudeSt.messages[0].content = '新系统'
  claudeSt.messages[1].content = '嗨（被改写）'
  const claudeBack = shapes.CLAUDE_SHAPE.fromSt(claudeSt, claudeNative)
  check('Claude→原生：system 回到顶层', claudeBack.system === '新系统')
  check('Claude→原生：messages 不含 system', !claudeBack.messages.some((m) => m.role === 'system'))
  check('Claude→原生：正文改写生效', claudeBack.messages[0].content === '嗨（被改写）')
  check('Claude→原生：thinking 不被插件弄丢', !!claudeBack.thinking)

  const geminiNative = {
    contents: [{ role: 'user', parts: [{ text: '你好' }] }],
    systemInstruction: { parts: [{ text: '系统' }] },
    generationConfig: { temperature: 0.9 },
    safetySettings: [{ category: 'X', threshold: 'BLOCK_NONE' }]
  }
  const geminiSt = shapes.GEMINI_SHAPE.toSt(geminiNative, 'gemini-3-pro')
  check('Gemini→酒馆：system 进 messages', geminiSt.messages[0].role === 'system')
  check('Gemini→酒馆：带出模型名', geminiSt.model === 'gemini-3-pro')
  geminiSt.messages[1].content = '你好（被改写）'
  const geminiBack = shapes.GEMINI_SHAPE.fromSt(geminiSt, geminiNative)
  check('Gemini→原生：contents 重建', geminiBack.contents[0].parts[0].text === '你好（被改写）')
  check('Gemini→原生：systemInstruction 保留', geminiBack.systemInstruction.parts[0].text === '系统')
  check('Gemini→原生：generationConfig 保留', geminiBack.generationConfig.temperature === 0.9)
  check('Gemini→原生：safetySettings 保留', Array.isArray(geminiBack.safetySettings))
  check('Gemini→原生：不残留 model/messages', geminiBack.model === undefined && geminiBack.messages === undefined)

  const mixed = shapes.CLAUDE_SHAPE.fromSt(
    { messages: [{ role: 'assistant', content: '答' }, { role: 'tool', content: '工具' }] },
    { model: 'c', messages: [] }
  )
  check('未知角色归一到 user', mixed.messages[1].role === 'user')

  // 流式标志：OpenAI/Claude 需要，Gemini 原生接口不认（多了会 400）
  check('要求流式时 OpenAI 写回 stream', shapes.OPENAI_SHAPE.fromSt(st, native, true).stream === true)
  check('要求流式时 Claude 写回 stream', shapes.CLAUDE_SHAPE.fromSt(claudeSt, claudeNative, true).stream === true)
  check('Gemini 不写 stream', shapes.GEMINI_SHAPE.fromSt(geminiSt, geminiNative, true).stream === undefined)

  // 上游没按流式回时，整段 JSON 也要能取正文
  check(
    'OpenAI 整段取正文',
    shapes.OPENAI_SHAPE.fullText(JSON.stringify({ choices: [{ message: { content: '甲乙' } }] })) === '甲乙'
  )
  check(
    'Claude 整段取正文',
    shapes.CLAUDE_SHAPE.fullText(JSON.stringify({ content: [{ text: '甲' }, { text: '乙' }] })) === '甲乙'
  )
  check(
    'Gemini 整段取正文',
    shapes.GEMINI_SHAPE.fullText(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: '甲' }, { text: '乙' }] } }] })
    ) === '甲乙'
  )
  check('SSE 文本不当 JSON 解析', shapes.OPENAI_SHAPE.fullText('data: {"x":1}\n\n') === null)
}

// 存档/快照都依赖这段克隆：既要省钱（正文共享），又不能污染实时状态
console.log('\n[性能] 叙事消息克隆')
{
  const { cloneMessageCheap, cloneMessagesCheap } = await import('../.tmp-test/shared/utils/messageClone.js')
  const original = {
    type: 'gm',
    content: '她缓步走入云海之中。'.repeat(50),
    time: '2026-01-01 12:00',
    stateChanges: { changes: [{ key: '角色.属性.血量', old: 1, new: 2 }] },
    actionOptions: ['继续', '停下'],
    metadata: { commands: [{ action: 'set', key: 'a.b' }] }
  }
  const copy = cloneMessageCheap(original)

  check('克隆后序列化结果一致', JSON.stringify(copy) === JSON.stringify(original))
  check('正文按值相等', copy.content === original.content)
  check('时间字段保留', copy.time === original.time)

  copy.stateChanges.changes[0].new = 999
  check('stateChanges 未被共享', original.stateChanges.changes[0].new === 2)

  copy.actionOptions.push('新增')
  check('actionOptions 未被共享', original.actionOptions.length === 2)

  copy.metadata.commands[0].action = 'changed'
  check('metadata 未被共享', original.metadata.commands[0].action === 'set')

  // 模拟以后给 GameMessage 加一个新字段：必须也被复制，否则快照会跟着实时状态变
  const withExtra = { ...original, futureField: { nested: 1 } }
  const extraCopy = cloneMessageCheap(withExtra)
  extraCopy.futureField.nested = 42
  check('未知对象字段也会被复制', withExtra.futureField.nested === 1)

  const arr = cloneMessagesCheap([original, original])
  check('批量克隆保持条数', arr.length === 2)
  check('批量克隆每条独立', arr[0] !== arr[1])
}
// NPC 记忆两级治理：先本地合并重复项，再对仍超标的做 AI 压缩
console.log('\n[记忆] NPC 记忆相邻合并')
{
  const { mergeAdjacentMemories, memoryTextOf } = await import('../.tmp-test/engine/memory/npcMemoryMerge.js')

  // 条目形状兼容：{时间,事件} / {时间,内容} / 纯字符串
  check('对象条目转文本带时间前缀', memoryTextOf({ 时间: '第三日', 事件: '离开山门' }) === '【第三日】离开山门')
  check('内容字段也能取', memoryTextOf({ 时间: '', 内容: '打坐' }) === '打坐')
  check('纯字符串原样返回', memoryTextOf('打坐三日') === '打坐三日')

  const dup = '在青云宗山门前与守卫发生争执，最终被引荐入内'
  const same = [
    { 时间: '第一日', 事件: dup },
    { 时间: '第一日', 事件: `${dup}，并见到了掌门` },
    '另一条完全不相干的记忆，说的是沿街买了些干粮'
  ]
  const r1 = mergeAdjacentMemories(same, { threshold: 0.82 })
  check('相邻近似重复被合并', r1.memories.length === 2)
  check('合并计数正确', r1.removed === 1)
  check('保留信息更全的那条', String(r1.memories[0].事件 ?? r1.memories[0]).includes('掌门'))
  check('原数组未被修改', same.length === 3)
  check('顺手丢掉空条目', mergeAdjacentMemories(['', '有内容的一条记忆'], {}).memories.length === 1)

  const clean = ['甲'.repeat(30) + '去东边', '乙'.repeat(30) + '去西边', '丙'.repeat(30) + '去南边']
  const r0 = mergeAdjacentMemories(clean, {})
  check('无重复时原样返回同一引用', r0.memories === clean && r0.removed === 0)

  // 只比相邻窗口（O(n)），不做两两全比（O(n²)：15 条 105 次 × 30 NPC = 3000+ 次）
  const far = [dup, '中间隔着一条完全不相干的事情发生在这里', '另一件也不相干的事情发生在别处', dup]
  check('超出窗口的重复不合并', mergeAdjacentMemories(far, { window: 2 }).removed === 0)
  check('窗口内的重复能合并', mergeAdjacentMemories(far.slice(1), { window: 2 }).removed === 0)
}

console.log('\n[记忆] NPC 记忆治理计划')
{
  const { pickMergeCandidates, pickCompressCandidates, NPC_MIN_BATCH, NPC_MIN_KEEP } = await import(
    '../.tmp-test/engine/memory/npcMemoryPlan.js'
  )
  const memList = (n) => Array.from({ length: n }, (_, i) => `第${i + 1}条`)
  const rel = {
    张三: { 名字: '张三', 记忆: memList(16) },
    李四: { 名字: '李四', 记忆: memList(40) },
    王五: { 名字: '王五', 记忆: memList(15) },
    赵六: { 名字: '赵六' }
  }

  // 第一级：条数**严格大于**门槛才检查（15 条不查，16 条才查）
  const m = pickMergeCandidates(rel, { mergeThreshold: 15 })
  check('第一级只挑超门槛的', m.map((c) => c.name).join(',') === '李四,张三')
  check('条数正好等于门槛不合并', !m.some((c) => c.name === '王五'))
  check('第一级按条数降序', m[0].total === 40)
  check('第一级跳过冷却中的 NPC', pickMergeCandidates(rel, { mergeThreshold: 15, skip: (n) => n === '李四' }).length === 1)
  check('无名卡用字典键当名字', pickMergeCandidates({ 某甲: { 记忆: memList(20) } }, { mergeThreshold: 15 })[0].name === '某甲')
  check('空人物表返回空', pickMergeCandidates(null, { mergeThreshold: 15 }).length === 0)

  // 第二级：合并后仍超门槛才压，并限制批量与保底条数
  const c = pickCompressCandidates(rel, { compressThreshold: 10, batch: 10, maxNpc: 5 })
  check('第二级只挑超门槛的', c.map((x) => x.name).sort().join(',') === '张三,李四,王五')
  check('第二级按条数降序', c[0].name === '李四')
  check('默认一次压 10 条', c.find((x) => x.name === '王五').count === 10)
  check('压完至少留 5 条', c.every((x) => x.total - x.count >= NPC_MIN_KEEP))
  check('最少压 3 条', NPC_MIN_BATCH === 3 && NPC_MIN_KEEP === 5)

  // 批量比可用空间大时，压到保底线为止（不能把记忆压空）
  const tight = pickCompressCandidates({ 甲: { 记忆: memList(12) } }, { compressThreshold: 10, batch: 10, maxNpc: 5 })
  check('批量超可用空间时按保底线压', tight[0].count === 7)
  const keepMore = pickCompressCandidates(
    { 甲: { 记忆: memList(40) } },
    { compressThreshold: 10, batch: 100, minKeep: 8, maxNpc: 5 }
  )
  check('可自定义保底条数', keepMore[0].count === 32)

  // 每轮上限
  const capped = pickCompressCandidates(rel, { compressThreshold: 10, batch: 10, maxNpc: 2 })
  check('每轮上限生效', capped.length === 2)
  check('上限优先处理最胀的', capped[0].total === 40)

  // 冷却跳过
  const skipped = pickCompressCandidates(rel, {
    compressThreshold: 10,
    batch: 10,
    maxNpc: 5,
    skip: (name) => name === '李四'
  })
  check('第二级也能跳过冷却中的 NPC', skipped.map((x) => x.name).sort().join(',') === '张三,王五')

  // 门槛小到压不出效果时必须直接放弃，否则「压完还超标 → 每回合重复压」
  check('门槛过小时不处理', pickCompressCandidates(rel, { compressThreshold: 3, batch: 10, maxNpc: 5 }).length === 0)
}

// 记忆设置：默认值补齐与区间夹取（NPC 治理的两级门槛都从这里来）
console.log('\n[记忆] 设置读取与夹取')
{
  const { DEFAULT_MEMORY_SETTINGS, clampMemorySettings, readMemorySettings, saveMemorySettings } = await import(
    '../.tmp-test/engine/memory/memorySettings.js'
  )
  check('默认开启 NPC 自动治理', DEFAULT_MEMORY_SETTINGS.npcMemoryAutoEnabled === true)
  check(
    '默认 15 条开始合并 / 10 条开始压缩',
    DEFAULT_MEMORY_SETTINGS.npcMemoryMergeThreshold === 15 && DEFAULT_MEMORY_SETTINGS.npcMemoryCompressThreshold === 10
  )
  check('默认一次压 10 条', DEFAULT_MEMORY_SETTINGS.npcMemoryBatch === 10)

  // 三级记忆默认值：满 12 条触发、一次吃 10 条（玩家定的规则，别再改回去）
  check(
    '默认短期 12 条触发 / 中期 12 条触发',
    DEFAULT_MEMORY_SETTINGS.shortTermLimit === 12 && DEFAULT_MEMORY_SETTINGS.midTermLimit === 12
  )
  check(
    '默认一次吃 10 条（短期→中期、中期→长期）',
    DEFAULT_MEMORY_SETTINGS.midTermBatch === 10 && DEFAULT_MEMORY_SETTINGS.longTermBatch === 10
  )

  // 老存档的 memory-settings 里没有 midTermLimit —— 那是「窗口 5 条」旧口径，
  // 条数必须回落到新默认（12/12/10/10），其余偏好照旧保留并补齐默认值。
  localStorage.setItem('memory-settings', JSON.stringify({ shortTermLimit: 8, useStreaming: true }))
  const merged = readMemorySettings()
  check(
    '旧口径配置的条数回落到新默认',
    merged.shortTermLimit === 12 && merged.midTermLimit === 12 && merged.midTermBatch === 10 && merged.longTermBatch === 10
  )
  check('旧口径配置的其余字段补齐默认值', merged.npcMemoryMergeThreshold === 15 && merged.useStreaming === true)
  localStorage.removeItem('memory-settings')

  const clamped = clampMemorySettings({
    ...DEFAULT_MEMORY_SETTINGS,
    npcMemoryMergeThreshold: 9999,
    npcMemoryBatch: 0
  })
  check('合并门槛上限夹到 200', clamped.npcMemoryMergeThreshold === 200)
  check('批量下限夹到 3', clamped.npcMemoryBatch === 3)

  const garbage = clampMemorySettings({ ...DEFAULT_MEMORY_SETTINGS, npcMemoryMergeThreshold: NaN })
  check('非法数值回落默认', garbage.npcMemoryMergeThreshold === DEFAULT_MEMORY_SETTINGS.npcMemoryMergeThreshold)

  // 界面上改完要看返回值刷新，不能读回旧值
  const saved = saveMemorySettings({ ...DEFAULT_MEMORY_SETTINGS, npcMemoryBatch: 6 })
  check('保存后的值可读回', saved.npcMemoryBatch === 6 && readMemorySettings().npcMemoryBatch === 6)
  localStorage.removeItem('memory-settings')
}

// 记忆条数口径：满 12 条 → 取最老 10 条 → 剩 2 条（这是玩家逐字定的规则）
console.log('\n[记忆] 三级归并节奏')
{
  const { readConsolidationPlan, DEFAULT_MEMORY_SETTINGS, clampMemorySettings } = await import(
    '../.tmp-test/engine/memory/memorySettings.js'
  )
  localStorage.removeItem('memory-settings')
  const plan = readConsolidationPlan()
  check('短期满 12 条触发', plan.shortTrigger === 12)
  check('一次只吃 10 条短期', plan.shortBatch === 10)
  check('中期满 12 条触发', plan.midTrigger === 12)
  check('一次只吃 10 条中期', plan.midBatch === 10)
  check('短期 12 条压完剩 2 条', 12 - Math.min(plan.shortBatch, 12) === 2)
  check('中期 12 条压完剩 2 条', 12 - Math.min(plan.midBatch, 12) === 2)
  check('11 条不触发（差一条不动手）', 11 < plan.shortTrigger)

  // 批量不能顶到触发条数：否则压完列表是空的，下一回合又满 12，等于每回合都在调模型
  const tight = clampMemorySettings({ ...DEFAULT_MEMORY_SETTINGS, shortTermLimit: 12, midTermBatch: 30 })
  check('批量上限被夹到「触发条数 − 2」', tight.midTermBatch === 10)
  const tiny = clampMemorySettings({ ...DEFAULT_MEMORY_SETTINGS, midTermLimit: 6, longTermBatch: 20 })
  check('中期上限调小后批量跟着收', tiny.longTermBatch === 4)
  localStorage.removeItem('memory-settings')
}

// 记忆字数口径：只数中文字，不数标点/数字/英文，前缀不计入
console.log('\n[记忆] 中文字数口径')
{
  const { countChinese, limitChinese, stripMemoryPrefix, limitMemoryEntry } = await import(
    '../.tmp-test/engine/parse/chineseText.js'
  )
  check('标点不计数', countChinese('我走进酒馆，要了一壶酒。') === 10)
  check('数字与英文不计数', countChinese('仙道19年 abc 1月') === 4)
  check('剥掉时间地点前缀', stripMemoryPrefix('【仙道19年1月1日 09:47 · 木曾山居】我醒了') === '我醒了')
  check('前缀里的汉字不计数', countChinese(stripMemoryPrefix('【仙道19年1月1日 09:47 · 木曾山居】我醒了')) === 3)

  const long = '剑'.repeat(150)
  const cut = limitChinese(long, 100)
  check('超长文本截到 100 字', countChinese(cut) === 100 && cut.endsWith('…'))
  check('不超长时原样返回', limitChinese('我醒了', 100) === '我醒了')
  check('截断不留悬挂逗号', !limitChinese(`${'剑'.repeat(100)}，后面还有`, 100).includes('，'))

  // 前缀不吃配额：带前缀的条目正文仍能写满 100 字
  const entry = limitMemoryEntry(`【仙道19年1月1日 09:47 · 木曾山居】${'剑'.repeat(150)}`, 100)
  check('带前缀的条目正文仍能写满 100 字', countChinese(stripMemoryPrefix(entry)) === 100)
  check('截断后前缀保留', entry.startsWith('【仙道19年1月1日 09:47 · 木曾山居】'))
}

// 势力口径：国家/行政区/地名不是势力，散修与路人不算门派
console.log('\n[势力] 什么算势力')
{
  const { isRealFaction, looksLikeFactionName, normalizeFactionName, isGeographicName, demoteGeographicFactions } =
    await import('../.tmp-test/engine/rules/sect/factionIdentity.js')

  check('宗门算势力', looksLikeFactionName('青云宗') && looksLikeFactionName('天机阁'))
  check('世家算势力', looksLikeFactionName('王家世家'))
  check('省份不是势力', !looksLikeFactionName('海南省') && isGeographicName('海南省'))
  check('州/地区不是势力', !looksLikeFactionName('加利福利亚州') && !looksLikeFactionName('九州地方'))
  check('特别行政区不是势力', !looksLikeFactionName('澳门特别行政区'))
  check('软地理后缀按地点处理', !looksLikeFactionName('青云山') && !looksLikeFactionName('天墉城'))
  check('带势力强特征的山庄仍算势力', looksLikeFactionName('青云山庄'))

  check('散修不是势力名', normalizeFactionName('散修') === '' && !isRealFaction({ 名称: '散修', 类型: '势力' }))
  check('路人不是门派', normalizeFactionName('路人') === '' && normalizeFactionName('村民') === '')
  check('无名空串', normalizeFactionName(undefined) === '')

  check('类型是国家直接否决', !isRealFaction({ 名称: '大秦', 类型: '国家' }))
  check('类型是宗门直接通过', isRealFaction({ 名称: '万妖谷', 类型: '宗门' }))
  check('有领导层字段的算势力', isRealFaction({ 名称: '万妖谷', 领导层: { 宗主: '某某' } }))
  check('无字段无类型只能看名字', !isRealFaction({ 名称: '琉球' }) && isRealFaction({ 名称: '琉球商会' }))

  // 老存档修复：地名从势力搬到区域，一个都不丢
  const wi = {
    势力信息: [
      { 名称: '青云宗', 类型: '宗门' },
      { 名称: '海南省', 类型: '国家' },
      { 名称: '加利福利亚州', 类型: '未知' },
    ],
    区域信息: [],
  }
  const moved = demoteGeographicFactions(wi)
  check('地名被搬走', moved === true && wi.势力信息.length === 1 && wi.势力信息[0].名称 === '青云宗')
  check('搬到区域信息不丢数据', wi.区域信息.length === 2 && wi.区域信息.every((r) => r.类型 === '地区'))
  check('没有地名时不改动', demoteGeographicFactions({ 势力信息: [{ 名称: '青云宗', 类型: '宗门' }] }) === false)
}

// ── 记忆时间/地点、记忆合并（新增口径） ──
{
  console.log('\n[记忆] 时间 + 地点')
  const { placeNameOf, formatGameTime, formatMemoryEntry, parseMemoryEntry } = await import('../.tmp-test/engine/memory/memoryMeta.js')
  const { mergeMemoriesLocally, mergeMemoryText } = await import('../.tmp-test/engine/memory/memoryMerge.js')

  check('地点取最后一段', placeNameOf('日本·长野县·木曾山居') === '木曾山居')
  check('斜杠分隔也能取', placeNameOf('青云门/后山/剑坪') === '剑坪')
  check('空地点返回空串', placeNameOf('') === '' && placeNameOf(undefined) === '')

  check(
    '时间格式统一',
    formatGameTime({ 年: 19, 月: 1, 日: 1, 小时: 9, 分钟: 47 }) === '19年1月1日 09:47',
  )
  check('缺时间给兜底', formatGameTime(null) === '未知时间')

  const entry = formatMemoryEntry({ time: '仙道19年1月1日 09:47', place: '木曾山居', text: '我劈了一上午柴' })
  check('带地点写法', entry === '【仙道19年1月1日 09:47 · 木曾山居】我劈了一上午柴')
  const parsed = parseMemoryEntry(entry)
  check('解析出时间（旧档前缀里的「仙道」剥掉）', parsed.time === '19年1月1日 09:47')
  check('解析出地点', parsed.place === '木曾山居')
  check('解析出正文', parsed.text === '我劈了一上午柴')
  check('解析出日期键', parsed.dateKey === '19-1-1')

  const legacy = parseMemoryEntry('【仙道19年1月1日 09:47】旧格式没有地点')
  check('老格式没有地点也不报错', legacy.place === '' && legacy.text === '旧格式没有地点')

  console.log('\n[记忆] 同天同地点多轮合并')
  const day = (h, place, text) => `【仙道19年1月1日 ${String(h).padStart(2, '0')}:00 · ${place}】${text}`
  const group = [
    day(9, '木曾山居', '我劈了一上午柴'),
    day(11, '木曾山居', '我在院里晒了柴火'),
    day(14, '木曾山居', '我进屋吃了碗面'),
    day(16, '木曾山居', '我把剑擦了一遍'),
    day(9, '长野集市', '我下山卖柴'),
  ]
  const merged = mergeMemoriesLocally(group)
  check('四条同天同地并成一条', merged.memories.filter((m) => m.includes('木曾山居')).length === 1, JSON.stringify(merged.memories.length))
  check('合并是多轮的（passes > 1）', merged.passes > 1, `passes=${merged.passes}`)
  check('另一地点独立成条', merged.memories.some((m) => m.includes('长野集市')))
  check('合并后保留最早时间', merged.memories.find((m) => m.includes('木曾山居')).includes('09:00'))
  check('合并计数覆盖全部同地条目', merged.mergedByTimePlace === 3)

  const diffDay = [day(9, '木曾山居', '我劈柴'), `【仙道19年1月2日 09:00 · 木曾山居】我下山`]
  check('同地点不同天不合并', mergeMemoriesLocally(diffDay).memories.length === 2)

  check('重复分句只留一次', mergeMemoryText('我劈柴；我喝水', '我劈柴；我磨剑') === '我劈柴；我喝水；我磨剑')

  console.log('\n[功法] 层数与法术等级')
  const t = await import('../.tmp-test/engine/rules/technique/techniqueLayers.js')
  // [R65] 总层数含「修满才进的大成层」：常见 2 层、普通 3 层、精良 4 层，上限 10
  check('旧档兜底 4 层（精良）', t.totalLayersOf({}) === 4)
  check('显式层数生效', t.totalLayersOf({ 总层数: 7 }) === 7)
  check('超过 10 层被截断', t.totalLayersOf({ 总层数: 99 }) === 10)
  check('层级数组推层数（条数+1）', t.totalLayersOf({ 层级: [{ 层: 1 }, { 层: 2 }] }) === 3)

  const plain = t.layersOf({ 总层数: 3 })
  // R51：没写「修炼速度加成」就按 0 —— 大威力功法本来就可以一点速度都不给
  check('每层默认 +0%（R51 由 1% 改）', plain.length === 3 && plain.every((l) => l.修炼速度加成 === 0), JSON.stringify(plain.map((l) => l.修炼速度加成)))
  check('最后一层是大成', plain[2].大成 === true && plain[2].层 === 3)
  check('没写加成的书累计 0%', t.speedBonusAtLayer({ 总层数: 3 }, 3) === 0)

  // [R65] 30/70：第一层占三成，其余各层平分七成；份数 = 总层数
  const book4 = {
    总层数: 4,
    层级: [
      { 层: 1, 修炼速度加成: 2 },
      { 层: 2, 修炼速度加成: 2 },
      { 层: 3, 修炼速度加成: 3 },
    ],
  }
  check('速度总量守恒（2+2+3=7%）', t.speedBonusAtLayer(book4, 4) === 7)
  check('第一层拿三成（2.1%）', t.speedGainAtLayer(book4, 1) === 2.1)
  check('其余三份平分七成', t.speedGainAtLayer(book4, 2) === 1.6 && t.speedGainAtLayer(book4, 3) === 1.6)

  const high = {
    总层数: 6,
    层级: [
      { 层: 1, 修炼速度加成: 2 },
      { 层: 2, 修炼速度加成: 2 },
      { 层: 3, 境界: '筑基', 修炼速度加成: 3, 解锁技能: ['长虹贯日'] },
      { 层: 4, 境界: '筑基', 修炼速度加成: 3 },
      { 层: 5, 境界: '金丹', 修炼速度加成: 4, 解锁技能: ['剑气决'] },
    ],
  }
  // [R65] 境界锁已删除：筑基期拿十层书也能修到第十层
  check('练气期也能修到第 6 层', t.maxLayerByRealm(high, '练气后期') === 6)
  check('筑基期也是第 6 层', t.maxLayerByRealm(high, '筑基中期') === 6)
  check('旧档写死的境界门槛不再挡路', t.currentLayerOf({ 总层数: 6, 当前层: 6, 修炼进度: 100, 层级: high.层级 }, '练气') === 6)

  check('境界归一（炼气→练气）', t.majorRealmOf('炼气三层') === '练气')
  check('境界排序单调', t.realmRank('练气') < t.realmRank('筑基') && t.realmRank('筑基') < t.realmRank('金丹'))

  // [R65] 每段 100/(总层数-1)：0<x<100 停在第 1 层，100% 才进最后一层
  check('进度 0% 在第 1 层', t.layerFromProgress({ 总层数: 6 }, 0) === 1)
  check('进度 50% 在第 3 层（6 层书五段）', t.layerFromProgress({ 总层数: 6 }, 50) === 3)
  check('进度 99% 仍在第 5 层', t.layerFromProgress({ 总层数: 6 }, 99) === 5)
  check('进度 100% 进第 6 层（大成）', t.layerFromProgress({ 总层数: 6 }, 100) === 6)
  check('常见书 2 层：1% 在第 1 层', t.layerFromProgress({ 总层数: 2 }, 1) === 1)
  check('常见书 2 层：100% 在第 2 层', t.layerFromProgress({ 总层数: 2 }, 100) === 2)

  check('法术默认初识', t.spellGradeOf({}) === '初识')
  check('用不满 30 次仍是初识', t.spellGradeOf({ 熟练度: 90, 使用次数: 29 }) === '初识')
  check('用满 30 次入掌握', t.spellGradeOf({ 使用次数: 30 }) === '掌握')
  check('用满 130 次入精通', t.spellGradeOf({ 使用次数: 130 }) === '精通')
  check('用满 630 次入化境', t.spellGradeOf({ 使用次数: 630 }) === '化境')
  check('等级提示给下一步', t.nextGradeHint({ 使用次数: 5 }).includes('5/30'))

  check('未到解锁层不解锁', !t.isSkillUnlocked({ 总层数: 6, 当前层: 1, 修炼进度: 50, 层级: high.层级 }, { 解锁层: 3, 熟练度要求: 0 }, '筑基'))
  check('到了解锁层即解锁', t.isSkillUnlocked({ 总层数: 6, 当前层: 3, 修炼进度: 50, 层级: high.层级 }, { 解锁层: 3, 熟练度要求: 0 }, '筑基'))
  check('熟练度不再卡解锁（R66：只剩层数一道闸）', t.isSkillUnlocked({ 总层数: 6, 当前层: 4, 修炼进度: 10, 层级: high.层级 }, { 解锁层: 3, 熟练度要求: 60 }, '筑基'))
  check('没写解锁层的法术学会即可用', t.isSkillUnlocked({ 总层数: 4, 当前层: 1, 修炼进度: 0, 层级: high.层级 }, { 熟练度要求: 80 }, '练气'))
}

// 功法 / 法术属性：每个都得有，且法术必须落在功法的属性里
console.log('\n[功法] 属性必填与适配')
{
  const { normalizeElementTags, techniqueElementsOf, skillElementsOf } = await import(
    '../.tmp-test/engine/rules/technique/techniqueLayers.js'
  )
  check('属性标签归一（金属性→金）', JSON.stringify(normalizeElementTags(['金属性'])) === JSON.stringify(['金']))
  check('属性标签归一（金、火→金,火）', JSON.stringify(normalizeElementTags('金、火')) === JSON.stringify(['金', '火']))
  // [R53] 风/雷/光/血/暗 是合法的复合属性标签，不再被剔除
  check('复合标签保留（金、风、雷）', JSON.stringify(normalizeElementTags(['金', '风', '雷'])) === JSON.stringify(['金', '风', '雷']))
  check('乱写的标签被剔除', JSON.stringify(normalizeElementTags(['金', '瞎写'])) === JSON.stringify(['金']))
  check('功法属性读到', JSON.stringify(techniqueElementsOf({ 属性标签: ['水'] })) === JSON.stringify(['水']))
  check('通用功法没属性', techniqueElementsOf({ 名称: '炼气诀' }).length === 0)

  const book = { 属性标签: ['金'] }
  // 法术没写属性 → 继承功法
  check(
    '法术缺属性时继承功法',
    JSON.stringify(skillElementsOf(book, { 技能名称: '长虹贯日' })) === JSON.stringify(['金'])
  )
  // 法术写了功法没有的属性 → 剔掉，回落到功法属性
  check(
    '法术属性越界时回落功法',
    JSON.stringify(skillElementsOf(book, { 属性标签: ['火'] })) === JSON.stringify(['金'])
  )
  // 法术属性里既有合法也有越界 → 只留合法的
  check(
    '法术属性只留功法有的',
    JSON.stringify(skillElementsOf(book, { 属性标签: ['金', '火'] })) === JSON.stringify(['金'])
  )
  // 功法本身没属性（通用功法）时，法术自报的属性原样保留
  check(
    '通用功法的法术保留自身属性',
    JSON.stringify(skillElementsOf({}, { 属性标签: ['水'] })) === JSON.stringify(['水'])
  )
}

// 每层属性加成：1~3 种按品阶、同书主题统一、解锁法术不占加成位
console.log('\n[功法] 每层加成')
{
  const t = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  const rarity = (grade) => ({ 品质: { quality: '普通', grade } })

  check('下品每层 1 种', t.bonusCountPerLayer({ 名称: '青木诀', ...rarity(2) }) === 1)
  check('中品每层 2 种', t.bonusCountPerLayer({ 名称: '青木诀', ...rarity(5) }) === 2)
  check('上品每层 2 种', t.bonusCountPerLayer({ 名称: '青木诀', ...rarity(8) }) === 2)
  check('极品每层 3 种', t.bonusCountPerLayer({ 名称: '青木诀', ...rarity(10) }) === 3)

  // 主题：按书名推断，养生类不会出现法术威力
  const 养生 = t.bonusThemeOf({ 名称: '长生诀', 属性标签: ['木'] })
  check('养生功法主题是寿命/血量上限', 养生.includes('寿命') && !养生.includes('法术威力'))
  const 攻伐 = t.bonusThemeOf({ 名称: '大日金光诀', 属性标签: ['金'] })
  check('攻伐功法主题是法术威力', 攻伐.includes('法术威力'))
  check('通用功法不出现带属性的法术威力', !t.bonusThemeOf({ 名称: '炼气诀', 通用: true }).includes('法术威力'))

  // 归一：非法类型丢掉，法术威力补目标，单位按类型给
  const norm = t.normalizeBonuses([
    { 类型: '法术威力', 数值: 2 },
    { 类型: '瞎写的类型', 数值: 3 },
    { 类型: '寿命', 数值: 5 },
  ], '金')
  check('非法加成类型被丢弃', norm.length === 2)
  check('法术威力补上属性目标', norm[0].目标 === '金' && norm[0].单位 === '%')
  check('寿命单位是年', norm[1].单位 === '年')

  // 整本归一：数量按品阶截断 + 主题统一 + 空层补一条
  const book = {
    名称: '长生诀',
    属性标签: ['木'],
    ...rarity(8),
    总层数: 3,
    层级: [
      { 层: 1, 加成: [{ 类型: '寿命', 数值: 5 }, { 类型: '血量上限', 数值: 2 }, { 类型: '法术威力', 目标: '木', 数值: 9 }] },
      { 层: 2 }, // 空层
      { 层: 3, 加成: [{ 类型: '法术威力', 目标: '木', 数值: 9 }] }, // 越界主题
    ],
  }
  const table = t.normalizeBookBonuses(book)
  check('每层都有加成（空层补一条）', [1, 2, 3].every((i) => (table.get(i) || []).length >= 1))
  check('上品每层最多 2 种', [1, 2, 3].every((i) => (table.get(i) || []).length <= 2))
  check('主题统一：不出现法术威力', [1, 2, 3].every((i) => (table.get(i) || []).every((b) => b.类型 !== '法术威力')))
  check('寿命单位强制为年', table.get(1).find((b) => b.类型 === '寿命').单位 === '年')

  // 累加：修满（第 3 层 = 2 条数据 + 大成）拿到全书总量
  const sum = t.bonusesAtLayer(
    { 名称: '烈焰诀', 属性标签: ['火'], 层级: [
      { 层: 1, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 2 }] },
      { 层: 2, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 3 }] },
    ] },
    3,
  )
  check('修满累计 +5%（总量守恒）', sum.length === 1 && sum[0].数值 === 5)
  check('文案带目标属性', t.bonusText(sum[0]) === '火法术威力 +5%')
  check('寿命文案带空格与年', t.bonusText({ 类型: '寿命', 数值: 12, 单位: '年' }) === '寿命 +12 年')
}

// 世界功法库：同属性同阶才复用，阶差太大必须否决
console.log('\n[功法] 世界功法库匹配')
{
  const p = await import('../.tmp-test/engine/rules/technique/techniqueLibraryPlan.js')
  const mk = (名称, els, grade) => p.buildEntryFromTechnique({
    名称,
    属性标签: els,
    品质: { quality: '精良', grade },
    总层数: 6,
    层级: [{ 层: 1, 加成: [{ 类型: '法术威力', 目标: els[0], 数值: 2 }] }],
    功法技能: [{ 技能名称: `${名称}·一式`, 属性标签: els }],
    描述: '测试功法',
  })
  const lib = [
    mk('烈焰诀', ['火'], 5), // 5 层 = 稀世
    mk('青木长生诀', ['木'], 8), // 5 层 = 稀世（层数优先，grade 只是同档内的量化）
    mk('庚金剑典', ['金'], 5),
  ]

  // R54 起 grade 由层数反算：5 层 → 稀世 → gradeOfTier = 6，所以「同阶」要用 grade 6 来查
  const 同阶 = p.findBestReusable(lib, { 属性标签: ['火'], grade: 6, 名称: '燎原诀' })
  check('同属性同阶优先复用', 同阶?.entry.名称 === '烈焰诀')
  check('同阶且名字相近时分数更高', 同阶.分数 >= 100)

  // 关键否决：库里 5 层（稀世 grade 6）的木属性功法，不能拿去给练气期小角色当入门功法
  const 越阶 = p.findBestReusable(lib, { 属性标签: ['木'], grade: 2 })
  check('品阶差 4 阶不采用', 越阶 === null)

  const 差一阶 = p.findBestReusable(lib, { 属性标签: ['火'], grade: 5 })
  check('品阶差 1 阶仍可采用', 差一阶?.entry.名称 === '烈焰诀')

  const 属性不搭 = p.findBestReusable(lib, { 属性标签: ['水'], grade: 5 })
  check('属性不相交不采用', 属性不搭 === null)

  check('排除名单生效', p.findBestReusable(lib, { 属性标签: ['火'], grade: 5, excludeNames: ['烈焰诀'] }) === null)

  // 取用：改名 + 新物品ID + 进度清零
  const item = p.instantiateFrom(lib[0], { 名称: '燎原诀' })
  check('取用可改名', item.名称 === '燎原诀')
  check('取用换新物品ID', item.物品ID !== lib[0].id && String(item.物品ID).startsWith('gongfa_'))
  check('取用后进度清零', item.修炼进度 === 0 && item.已装备 === false && item.已解锁技能.length === 0)
  // [R54] 取出来的书，品质必须是八品表给的那个颜色，不能一律「普通」
  check('6 层书取用后是「稀世」', item.品质.quality === '稀世', String(item.品质.quality))
  check('grade 跟着八品走成 6', Number(item.品质.grade) === 6, String(item.品质.grade))
  check('取用保留层数与附带法术', item.总层数 === 6 && item.功法技能.length === 1)
  check('取用不改动原库记录', lib[0].名称 === '烈焰诀')

  check('清单只写紧凑信息', p.digestLines(lib, 2).length === 2 && p.digestLines(lib, 2)[0].includes('《'))
  check('名字相似度能认出同「诀」', p.nameSimilarity('烈焰诀', '燎原诀') > 0)
}

// 持书 ≠ 会法术：只有「学过」的功法才登记它附带的法术
console.log('\n[功法] 持书与会法术')
{
  const { isTechniqueLearned, techniquePointersOf, learnedTechniqueIds, hasTechniquePointer } = await import(
    '../.tmp-test/engine/rules/technique/techniqueLearning.js'
  )

  const book = (over = {}) => ({ 物品ID: 'gongfa_x', 名称: '长虹剑诀', 类型: '功法', 修炼进度: 0, ...over })
  const save = (功法, 物品) => ({
    角色: {
      功法: 功法,
      修炼: { 修炼功法: null },
      背包: { 物品 },
    },
  })

  // 指针：三种「正在修」的写法都要认
  const 三指针 = techniquePointersOf(save({ 当前功法ID: 'a', 功法套装: { 主修: 'b', 辅修: ['c'] }, 功法进度: { d: {} } }, {}))
  check('读到当前功法ID', 三指针.mainId === 'a')
  check('读到主修', 三指针.primaryId === 'b')
  check('读到辅修', 三指针.minorIds.includes('c'))
  check('读到功法进度里的ID', 三指针.progressIds.includes('d'))
  check('有指针即认为在修书', hasTechniquePointer(三指针))
  check('全空即没有指针', !hasTechniquePointer(techniquePointersOf({ 角色: { 功法: {} } })))

  const ptr = techniquePointersOf(save({ 当前功法ID: 'gongfa_a', 功法套装: { 主修: 'gongfa_a', 辅修: [] }, 功法进度: {} }, {}))
  check('当前功法算学过', isTechniqueLearned('gongfa_a', book(), ptr))
  check('不在指针里的书不算学过', !isTechniqueLearned('gongfa_b', book(), ptr))

  const ptr2 = techniquePointersOf(save({ 功法进度: { gongfa_c: { 熟练度: 10 } } }, {}))
  check('功法进度里有记录即算学过', isTechniqueLearned('gongfa_c', book(), ptr2))

  const ptr3 = techniquePointersOf(save({}, {}))
  check('物品带修炼进度也算学过', isTechniqueLearned('gongfa_d', book({ 修炼进度: 20 }), ptr3))
  check('已装备的算学过', isTechniqueLearned('gongfa_e', book({ 已装备: true }), ptr3))
  check('修炼中的算学过', isTechniqueLearned('gongfa_f', book({ 修炼中: true }), ptr3))
  check('什么都没标的闲书不算学过', !isTechniqueLearned('gongfa_g', book(), ptr3))

  // 整档兜底：一条「已学」痕迹都没有时，不能把法术全吞掉
  const 全空 = learnedTechniqueIds(
    { gongfa_甲: book({ 名称: '甲乙功' }), gongfa_乙: book({ 名称: '乙丙功' }) },
    save({}, {}),
  )
  check('无任何已学痕迹时退回「都算学过」', 全空.treatAllLearned === true && 全空.ids.size === 0)

  const 有主修 = learnedTechniqueIds(
    { gongfa_甲: book({ 名称: '甲乙功', 修炼进度: 30 }), gongfa_乙: book({ 名称: '乙丙功' }) },
    save({ 当前功法ID: 'gongfa_甲', 功法套装: { 主修: 'gongfa_甲', 辅修: [] } }, {}),
  )
  check('有主修时只认主修那本', 有主修.treatAllLearned === false && 有主修.ids.size === 1 && 有主修.ids.has('gongfa_甲'))
  check('非功法物品不参与统计', learnedTechniqueIds({ item_1: { 类型: '丹药' } }, save({}, {})).ids.size === 0)
}

// 功法每层加成要真的生效：汇总 → 属性上限 / 八司点数 / 文案
console.log('\n[功法] 每层加成生效')
{
  const A = await import('../.tmp-test/engine/rules/technique/techniqueBonusApply.js')

  const 火书 = {
    物品ID: 'gongfa_火', 名称: '烈阳心法', 类型: '功法', 属性标签: ['火'], 总层数: 4,
    修炼进度: 0, 当前层: 2,
    层级: [
      { 层: 1, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 4 }] },
      { 层: 2, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 6 }, { 类型: '血量上限', 数值: 3 }] },
      { 层: 3, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 8 }] },
    ],
  }
  const 闲书 = {
    物品ID: 'gongfa_闲', 名称: '落霞刀谱', 类型: '功法', 总层数: 3, 当前层: 3,
    层级: [{ 层: 1, 加成: [{ 类型: '防御', 数值: 99 }] }],
  }
  const save = {
    角色: {
      属性: { 境界: { 名称: '练气' }, 血量: { 当前: 100, 上限: 300 }, 法力: { 当前: 50, 上限: 100 }, 神识: { 当前: 20, 上限: 40 }, 寿命: { 当前: 18, 上限: 120 } },
      身份: { 先天八司: { 气血: 20, 体魄: 40, 灵性: 10, 精神: 10, 身法: 30, 悟性: 25, 气运: 10, 魅力: 10} },
      功法: { 当前功法ID: 'gongfa_火', 功法套装: { 主修: 'gongfa_火', 辅修: [] }, 功法进度: { gongfa_火: { 熟练度: 30 } } },
      背包: { 物品: { gongfa_火: 火书, gongfa_闲: 闲书 } },
    },
  }

  const totals = A.techniqueLayerTotals(save)
  // [R65] 30/70 重排：火威力总量 18（4+6+8）→ 5.4 / 4.2 / 4.2 / 4.2，修到第 2 层是 9.6
  check('只累计已修的层（第2层 = 三成 + 一份）', totals.法术威力[0].数值 === 9.6, JSON.stringify(totals.法术威力))
  check('法术威力按目标属性分开记', totals.法术威力[0].目标 === '火')
  // 血量上限总量 3 → 0.9 / 0.7 / 0.7 / 0.7，第 2 层累计 1.6
  check('血量上限百分比累加', totals.血量上限Pct === 1.6, String(totals.血量上限Pct))
  check('随身闲书不参与加成', totals.防御Pct === 0)
  check('来源记下正在修的书名', totals.来源.includes('烈阳心法') && !totals.来源.includes('落霞刀谱'))
  check('有加成时 hasAny 为真', A.hasAnyTechniqueBonus(totals) === true)

  const shown = A.applyTechniqueVitals(save.角色.属性, totals)
  check('血量上限按百分比放大', shown.血量.上限 === 305, String(shown.血量.上限))
  check('当前值夹在上限内', shown.血量.当前 === 100)
  check('没加成的项原样保留', shown.法力.上限 === 100 && shown.神识.上限 === 40)
  check('不改动原始属性对象', save.角色.属性.血量.上限 === 300)

  const fate = A.techniqueFateBonuses({ ...A.emptyTechniqueTotals(), 防御Pct: 50, 速度Pct: 10, 悟性点: 3 }, save.角色.身份.先天八司)
  check('防御按先天体魄折算点数', fate.体魄 === 20, String(fate.体魄))
  check('速度按先天身法折算点数', fate.身法 === 3, String(fate.身法))
  check('悟性直接加点', fate.悟性 === 3)

  const life = A.applyTechniqueVitals(
    { 寿命: { 当前: 18, 上限: 120 } },
    { ...A.emptyTechniqueTotals(), 寿命年: 30 },
  )
  check('寿命按年增加上限', life.寿命.上限 === 150)

  const lines = A.techniqueBonusLines(totals)
  check('文案带目标属性', lines.some((l) => l.includes('火法术威力 +9.6%')), JSON.stringify(lines))
  check('文案带血量上限', lines.some((l) => l.includes('血量上限 +1.6%')), JSON.stringify(lines))

  const none = A.techniqueLayerTotals({ 角色: { 背包: { 物品: { gongfa_闲: 闲书 } } } })
  check('没有在修功法时无加成', A.hasAnyTechniqueBonus(none) === false)
  check('无加成时属性原样返回', A.applyTechniqueVitals({ 血量: { 当前: 1, 上限: 9 } }, none).血量.上限 === 9)
}

// 加成主题可以显式指定，不被书名正则改写
console.log('\n[功法] 加成主题可指定')
{
  const t = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  check('未指定时按书名推断', t.bonusThemeOf({ 名称: '静心咒', 属性标签: ['水'] })[0] === '法术威力')
  check(
    '显式主题覆盖书名推断',
    JSON.stringify(t.bonusThemeOf({ 名称: '静心咒', 属性标签: ['水'], 加成主题: ['神识', '悟性'] })) === JSON.stringify(['神识', '悟性'])
  )
  check('非法主题被过滤后回落到书名推断', t.bonusThemeOf({ 名称: '静心咒', 属性标签: ['水'], 加成主题: ['飞升'] })[0] === '法术威力')
  check(
    '显式主题下每层都按主题走',
    t.synthesizeBonuses({ 名称: '静心咒', 总层数: 3, 加成主题: ['神识'], 品质: { grade: 5 } }).every((row) => row.加成.every((b) => b.类型 === '神识'))
  )
}


// 法术消耗：具体点数、旧名改新名、越强越贵
console.log('\n[法术] 消耗用具体点数')
{
  const c = await import('../.tmp-test/engine/rules/technique/spellCost.js')
  const vitals = { 法力: 500, 血量: 300, 神识: 100 }

  check('旧百分比按上限折算成点数', c.concreteCostText('灵气20%', vitals) === '法力100点', c.concreteCostText('灵气20%', vitals))
  check('旧资源名换成新名', c.concreteCostText('气血10%', vitals) === '血量30点', c.concreteCostText('气血10%', vitals))
  check('多段消耗各自折算', c.concreteCostText('灵气20%+神识10%', vitals) === '法力100点+神识10点', c.concreteCostText('灵气20%+神识10%', vitals))
  check('已是点数则原样保留', c.concreteCostText('法力30点', vitals) === '法力30点')
  check('持续型保留每秒', c.concreteCostText('灵气2%/秒', vitals) === '法力10点/秒', c.concreteCostText('灵气2%/秒', vitals))
  check('以血催术保留血量', c.concreteCostText('血量100点', vitals) === '血量100点')
  check('寿元按年不折算', c.concreteCostText('寿元5年', vitals) === '寿元5年')
  check('无上限数据也能出点数', c.concreteCostText('灵气20%').includes('点'))

  // [R71] 消耗区间改由法术的阶定，不再看熟练度要求
  const R = await import('../.tmp-test/engine/rules/technique/spellRank.js')
  const low = R.RANK_COST_RANGE.低阶
  const mid = R.RANK_COST_RANGE.中阶
  const high = R.RANK_COST_RANGE.高阶
  const top = R.RANK_COST_RANGE.上阶
  check('阶越高消耗越高', low.max < mid.min && mid.max < high.min && high.max < top.min,
    `${low.max}/${mid.min}/${high.min}/${top.min}`)
}

// 先天八司：作用口径、凡人锚点、派生换算、成长规则
console.log('\n[八司] 作用口径与派生换算')
{
  const f = await import('../.tmp-test/engine/rules/character/fateDerived.js')
  const R = await import('../.tmp-test/shared/constants/realmProgression.js')

  const FATE10 = { 气血: 10, 体魄: 10, 灵性: 10, 精神: 10, 身法: 10, 悟性: 10, 气运: 10, 魅力: 10}

  // —— 凡人锚点（25 岁成年男子，八项各 10） ——
  const mortal = f.deriveFate(FATE10, { 已入道: false })
  check('10 气血 = 100 血量', mortal.血量 === 100, String(mortal.血量))
  check('10 体魄 = 20 防御值 · 减伤 2.3%', mortal.防御值 === 20 && mortal.防御 === 2.3, `${mortal.防御值}/${mortal.防御}`)
  check('10 身法 = 20 移速', mortal.移速 === 20, String(mortal.移速))
  check('凡人实际速度 5 m/s（移速 ÷4）', mortal.实际速度 === 5, String(mortal.实际速度))
  check('凡人法力为 0', mortal.法力 === 0 && mortal.法力恢复 === 0, `${mortal.法力}/${mortal.法力恢复}`)
  check('凡人也有神识（精神10 → 100）', mortal.神识 === 100, String(mortal.神识))
  check('凡人神识恢复 = 100×5%×100% = 5/日', mortal.神识恢复 === 5, String(mortal.神识恢复))
  check('凡人血量恢复 = 100×5%×100% = 5/日', mortal.血量恢复 === 5, String(mortal.血量恢复))
  check('凡人恢复倍率 100%', mortal.恢复倍率 === 100, String(mortal.恢复倍率))

  // —— 练气初期：引气入体五维一律 ×2 → 五项各 20 ——
  const qi = f.deriveFate(FATE10, { 已入道: true, 境界: { 名称: '练气', 阶段: '初期' } })
  check('引气入体翻倍：练气初期刻度 20', qi.刻度.气血 === 20, String(qi.刻度.气血))
  check('练气初期血量 200', qi.血量 === 200, String(qi.血量))
  check('练气初期防御 40 · 减伤 4.5%', qi.防御值 === 40 && qi.防御 === 4.5, `${qi.防御值}/${qi.防御}`)
  check('练气初期移速 40（20 身法 ×2）', qi.移速 === 40, String(qi.移速))
  check('练气初期实际速度 10 m/s', qi.实际速度 === 10, String(qi.实际速度))
  check('练气初期法力 200', qi.法力 === 200, String(qi.法力))
  check('练气初期神识 200', qi.神识 === 200, String(qi.神识))
  check('练气初期恢复倍率 150%', qi.恢复倍率 === 150, String(qi.恢复倍率))
  check('练气初期血量恢复 = 200×5%×150% = 15/日', qi.血量恢复 === 15, String(qi.血量恢复))
  check('练气后期 25（+2/+3）', f.deriveFate(FATE10, { 境界: { 名称: '练气', 阶段: '后期' } }).刻度.气血 === 25, String(f.deriveFate(FATE10, { 境界: { 名称: '练气', 阶段: '后期' } }).刻度.气血))
  check('凡人不动（起点即终点）', R.finalTierOf({ 气血: 10 }, '凡人').气血 === 10, String(R.finalTierOf({ 气血: 10 }, '凡人').气血))
  check('甲 10 → 练气初期 20（×2）', R.finalTierOf({ 气血: 10 }, '练气', '初期').气血 === 20, String(R.finalTierOf({ 气血: 10 }, '练气', '初期').气血))
  check('乙 8 → 练气初期 16（×2）', R.finalTierOf({ 气血: 8 }, '练气', '初期').气血 === 16, String(R.finalTierOf({ 气血: 8 }, '练气', '初期').气血))
  check('乙 筑基初期 = (8×2+2+3)×1.78 = 37', R.finalTierOf({ 气血: 8 }, '筑基', '初期').气血 === 37, String(R.finalTierOf({ 气血: 8 }, '筑基', '初期').气血))
  check('乙 渡劫后期 9542', R.finalTierOf({ 气血: 8 }, '渡劫', '后期').气血 === 9542, String(R.finalTierOf({ 气血: 8 }, '渡劫', '后期').气血))

  // —— 渡劫后期：天赋 10 的终点（10000/1000/1000/10000/500） ——
  const top = f.deriveFate(FATE10, { 已入道: true, 境界: { 名称: '渡劫', 阶段: '后期' } })
  check('渡劫后期刻度 10000', top.刻度.气血 === 10000, String(top.刻度.气血))
  check('渡劫后期血量 100000', top.血量 === 100000, String(top.血量))
  check('渡劫后期防御 2000 · 减伤 70%', top.防御值 === 2000 && top.防御 === 70, `${top.防御值}/${top.防御}`)
  check('渡劫后期移速 2000（身法 1000 ×2）', top.移速 === 2000, String(top.移速))
  check('渡劫后期实际速度 500 m/s（御空飞行）', top.实际速度 === 500, String(top.实际速度))
  check('渡劫后期法力 100000', top.法力 === 100000, String(top.法力))
  check('渡劫后期精神 500 → 神识 5000', top.刻度.精神 === 500 && top.神识 === 5000, `${top.刻度.精神}/${top.神识}`)
  check('渡劫后期寿命 12900（R57 新阶梯）', R.realmMetaOf('渡劫', '后期').寿命 === 12900)
  check('渡劫后期恢复倍率 500%', top.恢复倍率 === 500, String(top.恢复倍率))
  check('渡劫后期血量恢复 = 100000×5%×500% = 25000/日', top.血量恢复 === 25000, String(top.血量恢复))

  // —— 天赋只是起点：同一套乘量增量，起点高的走得更远 ——
  const gifted = f.deriveFate({ ...FATE10, 气血: 12 }, { 已入道: true, 境界: { 名称: '练气', 阶段: '初期' } })
  check('天赋 12 ×2 = 24 → 血量 240', gifted.血量 === 240, String(gifted.血量))
  check('天赋 5 气血 → 凡人刻度 5 → 血量 50', f.deriveFate({ 气血: 5 }, { 境界: '凡人' }).血量 === 50)

  // —— 精神的年龄线：修士每满 5 岁 +1，额外值，不封顶（凡人不加）——
  check('9 岁 +1（5 岁一档）', f.spiritAgeBonus(9) === 1, String(f.spiritAgeBonus(9)))
  check('10 岁 +2', f.spiritAgeBonus(10) === 2, String(f.spiritAgeBonus(10)))
  check('30 岁 +6', f.spiritAgeBonus(30) === 6, String(f.spiritAgeBonus(30)))
  check('2000 岁 +400（不封顶）', f.spiritAgeBonus(2000) === 400, String(f.spiritAgeBonus(2000)))
  check('年龄常量是 5 岁', f.SPIRIT_YEARS_PER_POINT === 5, String(f.SPIRIT_YEARS_PER_POINT))

  // —— 年龄线：先走完成长链，再加 floor(年龄÷5)（只对修士）——
  const ageQi = f.deriveFate(FATE10, { 已入道: true, 境界: { 名称: '练气', 阶段: '初期' }, 年龄: 30 })
  check('30 岁练气初期精神 = 20 + 6 = 26', ageQi.刻度.精神 === 26, String(ageQi.刻度.精神))
  check('30 岁练气初期神识 260', ageQi.神识 === 260, String(ageQi.神识))
  const ageTop = f.deriveFate(FATE10, { 已入道: true, 境界: { 名称: '渡劫', 阶段: '后期' }, 年龄: 2000 })
  check('2000 岁渡劫后期精神 = 500 + 400 = 900', ageTop.刻度.精神 === 900, String(ageTop.刻度.精神))
  check('2000 岁渡劫后期神识 9000', ageTop.神识 === 9000, String(ageTop.神识))

  // —— 天赋只决定起点：12 更强、6 更弱 ——
  const t12 = f.deriveFate({ ...FATE10, 气血: 12 }, { 已入道: true, 境界: { 名称: '渡劫', 阶段: '后期' } })
  check('天赋 12 渡劫后期刻度 10420', t12.刻度.气血 === 10420, String(t12.刻度.气血))
  check('天赋 12 渡劫后期血量 104200', t12.血量 === 104200, String(t12.血量))
  const t6 = f.deriveFate({ ...FATE10, 气血: 6 }, { 已入道: true, 境界: { 名称: '渡劫', 阶段: '后期' } })
  check('天赋 6 渡劫后期刻度 9131', t6.刻度.气血 === 9131, String(t6.刻度.气血))
  check('天赋 6 渡劫后期血量 91310', t6.血量 === 91310, String(t6.血量))
  check('凡人天赋 12 不放大（无乘量）', f.deriveFate({ ...FATE10, 气血: 12 }, { 境界: '凡人' }).刻度.气血 === 12)

  // —— 后天/装备是扁平加成，不参与倍率 ——
  const withExtra = f.deriveFate({ 气血: 5 }, { 已入道: true, 境界: { 名称: '渡劫', 阶段: '后期' }, 基础: { 气血: 10 } })
  check('后天 +5 不乘倍率（10000 + 5）', withExtra.刻度.气血 === 10005, String(withExtra.刻度.气血))

  check('引气入体刻度即炼气初期（五项 20）', f.QI_ENTRY_BASELINE.气血 === 20 && f.QI_ENTRY_BASELINE.体魄 === 20 && f.QI_ENTRY_BASELINE.身法 === 20 && f.QI_ENTRY_BASELINE.灵性 === 20 && f.QI_ENTRY_BASELINE.精神 === 20)
  check('引气入体是 ×2 不是加点', f.QI_ENTRY_MULTIPLIER === 2, String(f.QI_ENTRY_MULTIPLIER))

  // —— 一项只主一件事 ——
  const onlyVital = f.deriveFate({ 气血: 10 })
  check('气血不派生防御', onlyVital.防御 === 0 && onlyVital.移速 === 0, `${onlyVital.防御}/${onlyVital.移速}`)
  const onlyBody = f.deriveFate({ 体魄: 10 }, { 已入道: true, 上限: { 血量: 100 } })
  check('体魄派生防御与减伤', onlyBody.防御值 === 20 && onlyBody.防御 === 2.3, `${onlyBody.防御值}/${onlyBody.防御}`)
  check('体魄不派生血量', f.deriveFate({ 体魄: 10 }).血量 === 0)
  const onlyMind = f.deriveFate({ 精神: 10 }, { 已入道: true })
  check('精神派生神识与神识恢复', onlyMind.神识 === 100 && onlyMind.神识恢复 === 5, `${onlyMind.神识}/${onlyMind.神识恢复}`)
  check('精神不派生法力', onlyMind.法力 === 0)
  check('空输入全 0', Object.entries(f.deriveFate(null)).every(([k, v]) => k === '恢复倍率' || k === '刻度' || v === 0))
  check('减伤硬顶 90%', f.deriveFate({ 体魄: 100000 }).防御 === 90, String(f.deriveFate({ 体魄: 100000 }).防御))

  // —— 档位文案（10 点是凡人基准档） ——
  check('10 悟性 = 资质一般', f.fateTierLabel('悟性', 10) === '资质一般', f.fateTierLabel('悟性', 10))
  check('10 气运 = 气运平平', f.fateTierLabel('气运', 10) === '气运平平', f.fateTierLabel('气运', 10))
  check('10 魅力 = 大众脸', f.fateTierLabel('魅力', 10) === '大众脸', f.fateTierLabel('魅力', 10))
  check('10 精神 = 神思平稳', f.fateTierLabel('精神', 10) === '神思平稳', f.fateTierLabel('精神', 10))
  check('低档位向下取', f.fateTierLabel('悟性', 5) === '资质驽下', f.fateTierLabel('悟性', 5))
  check('高档位向上取', f.fateTierLabel('悟性', 20) === '天资聪颖', f.fateTierLabel('悟性', 20))
  check('突破后天满值后进最高档', f.fateTierLabel('悟性', 21) === '天纵奇才', f.fateTierLabel('悟性', 21))
  check('数值型属性无档位文案', f.fateTierLabel('气血', 10) === '')

  // —— 作用摘要（角色页「作用」列） ——
  check('气血摘要写血量', f.fateEffectSummary('气血', 10) === '血量 100', f.fateEffectSummary('气血', 10))
  check('体魄摘要含防御值与减伤', f.fateEffectSummary('体魄', 10) === '防御 20（减伤 2.3%）', f.fateEffectSummary('体魄', 10))
  check('凡人灵性摘要点明不可施法', f.fateEffectSummary('灵性', 10, { 已入道: false }).includes('不可施法'), f.fateEffectSummary('灵性', 10, { 已入道: false }))

  // —— 成长规则 ——
  check('进阶增长五项（含精神）', f.REALM_GROWTH_ATTRIBUTES.join(',') === '气血,体魄,灵性,精神,身法', f.REALM_GROWTH_ATTRIBUTES.join(','))
  check('悟性非进阶增长', f.FATE_GROWTH_RULES.悟性.进阶增长 === false)
  check('悟性只认逆天宝材', f.FATE_GROWTH_RULES.悟性.其他途径.includes('逆天宝材'))
  check('气运可受道具加成', f.FATE_GROWTH_RULES.气运.其他途径.includes('道具'))
  check('魅力可受服饰类道具', f.FATE_GROWTH_RULES.魅力.其他途径.includes('服饰类道具'))
  check('魅力可受特殊功法', f.FATE_GROWTH_RULES.魅力.其他途径.includes('特殊功法'))
  check('精神可随年龄增长', f.FATE_GROWTH_RULES.精神.其他途径.includes('年龄'))

  // —— 入道判定 ——
  check('凡人不是修士', f.isCultivator('凡人') === false)
  check('炼气是修士', f.isCultivator({ 名称: '炼气', 阶段: '初期' }) === true)
  check('空境界按凡人算', f.isCultivator(null) === false)

  // —— AI 状态速览的八司摘要行 ——
  const line = f.formatFatePromptLine(FATE10, { 已入道: true, 境界: { 名称: '练气', 阶段: '初期' } })
  check('摘要行先报境界刻度（五维在前）', line.startsWith('练气初期 气血20 体魄20 灵性20 精神20 身法20 悟性10 气运10 魅力10'), line)
  check('摘要行含派生值', line.includes('血量200') && line.includes('防御40(减伤4.5%)') && line.includes('移速40(10m/s)'), line)
  check('摘要行含恢复倍率', line.includes('恢复150%'), line)
  check('摘要行含四项档位', line.includes('悟性=资质一般') && line.includes('气运=气运平平') && line.includes('魅力=大众脸') && line.includes('精神=神思平稳'), line)
  const mortalLine = f.formatFatePromptLine(FATE10, { 已入道: false })
  check('凡人摘要行写明不可施法', mortalLine.includes('法力0(不可施法)') && mortalLine.includes('神识100'), mortalLine)
}


// 魅力：大境界乘算（8%→1% 递减）+ 服饰类加减（外套加算 / 内衣乘算 / 互斥）+ 整数截断
console.log('\n[八司] 魅力：大境界乘算与服饰加减')
{
  const R = await import('../.tmp-test/shared/constants/realmProgression.js')
  const C = await import('../.tmp-test/shared/constants/charmClothing.js')
  const F = await import('../.tmp-test/shared/constants/fateAttributes.js')
  const f = await import('../.tmp-test/engine/rules/character/fateDerived.js')
  const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps
  const FATE10 = { 气血: 10, 体魄: 10, 灵性: 10, 精神: 10, 身法: 10, 悟性: 10, 气运: 10, 魅力: 10 }

  // —— 递推链：只在大境界跳时乘，小境界不涨 ——
  check('凡人魅力 = 天赋本身（10）', R.charmAtRealm(10, '凡人') === 10, String(R.charmAtRealm(10, '凡人')))
  check('练气 10 → 10.8（×1.08）', near(R.charmAtRealm(10, '练气'), 10.8), String(R.charmAtRealm(10, '练气')))
  check('筑基 10 → 11.556（再×1.07）', near(R.charmAtRealm(10, '筑基'), 11.556), String(R.charmAtRealm(10, '筑基')))
  check('金丹 10 → 12.24936（再×1.06）', near(R.charmAtRealm(10, '金丹'), 12.24936), String(R.charmAtRealm(10, '金丹')))
  check('渡劫 10 → 14.193673（八跳走完）', near(R.charmAtRealm(10, '渡劫'), 14.1936728, 1e-6), String(R.charmAtRealm(10, '渡劫')))
  check(
    '小境界不涨魅力（金丹初 = 金丹后）',
    R.charmAtRealm(10, { 名称: '金丹', 阶段: '初期' }) === R.charmAtRealm(10, { 名称: '金丹', 阶段: '后期' }),
  )
  check('乘量逐境递减 8%→1%', R.CHARM_REALM_GAINS.join(',') === '0.08,0.07,0.06,0.05,0.04,0.03,0.02,0.01', R.CHARM_REALM_GAINS.join(','))
  check('累加倍率 金丹 = 1.224936', near(R.charmMultiplierOf('金丹'), 1.224936), String(R.charmMultiplierOf('金丹')))
  // 20 是「凡人上限」，不是修士上限：先天上限既然抬到 20，乘算就得能越过 20
  check('天赋 20 渡劫魅力 ≈ 28.39（越过凡俗 20）', near(R.charmAtRealm(20, '渡劫'), 28.3873, 1e-3), String(R.charmAtRealm(20, '渡劫')))
  check('魅力乘算不封顶（20→练气 21.6）', near(R.charmAtRealm(20, '练气'), 21.6), String(R.charmAtRealm(20, '练气')))
  check('天赋越高落点越高（12 > 10）', R.charmAtRealm(12, '金丹') > R.charmAtRealm(10, '金丹'))
  check('魅力轨迹文案从凡人 10 起', R.charmProgressionText().startsWith('凡人10→练气10.8→筑基11.556'), R.charmProgressionText())

  // —— 整数截断，不四舍五入 ——
  check('12.749 截断为 12', F.fateDisplayInt(12.749) === 12, String(F.fateDisplayInt(12.749)))
  check('11.999 截断为 11', F.fateDisplayInt(11.999) === 11, String(F.fateDisplayInt(11.999)))
  check('0.4 截断为 0', F.fateDisplayInt(0.4) === 0, String(F.fateDisplayInt(0.4)))
  check('非数字按 0', F.fateDisplayInt('abc') === 0, String(F.fateDisplayInt('abc')))

  // —— 服装部位识别 ——
  check('黑丝连裤袜 → 内衣', C.charmClothKindOf({ 名称: '黑丝连裤袜' }) === '内衣', C.charmClothKindOf({ 名称: '黑丝连裤袜' }))
  check('豪华礼服 → 外套', C.charmClothKindOf({ 名称: '豪华礼服' }) === '外套', C.charmClothKindOf({ 名称: '豪华礼服' }))
  check('部位字段优先', C.charmClothKindOf({ 名称: '玄色长袍', 部位: '内衣' }) === '内衣')
  check('护腕不算服饰', C.charmClothKindOf({ 名称: '玄铁护腕' }) === '')

  // —— 外套加算（可正可负） ——
  const cloth = (items) => {
    const inv = { 物品: Object.fromEntries(items.map((it, i) => [`e${i}`, { 物品ID: `e${i}`, 类型: '装备', ...it }])) }
    const eq = Object.fromEntries(items.map((_, i) => [`装备${i + 1}`, `e${i}`]))
    return C.computeCharmClothingBonus(eq, inv)
  }
  const jacket = cloth([{ 名称: '皮夹克', 装备增幅: { 魅力加算: 0.5 } }])
  check('皮夹克 +0.5（加算）', jacket.来源 === '外套' && near(jacket.加算, 0.5), JSON.stringify(jacket))
  const gown = cloth([{ 名称: '豪华礼服', 装备增幅: { 魅力加算: 0.8 } }])
  check('豪华礼服 +0.8', near(gown.加算, 0.8), String(gown.加算))
  const rags = cloth([{ 名称: '破烂不堪的麻衣', 装备增幅: { 魅力加算: -1 } }])
  check('破烂麻衣 -1.0（穿得寒酸会掉魅力）', rags.来源 === '外套' && near(rags.加算, -1), JSON.stringify(rags))
  const dirty = cloth([{ 名称: '沾满污泥、打满补丁的旧衣', 装备增幅: { 魅力加算: -0.6 } }])
  check('补丁旧衣 -0.6', near(dirty.加算, -0.6), String(dirty.加算))
  const overCap = cloth([{ 名称: '豪华礼服', 装备增幅: { 魅力加算: 0.8 } }, { 名称: '皮夹克', 装备增幅: { 魅力加算: 0.5 } }])
  check('外套合计封顶 ±1', near(overCap.加算, 1), String(overCap.加算))

  // —— 内衣乘算（可正可负，±10% 封顶） ——
  const lace = cloth([{ 名称: '黑丝镂空蕾丝内衣', 装备增幅: { 魅力乘算: 0.05 } }])
  check('蕾丝内衣 +5%（乘算）', lace.来源 === '内衣' && near(lace.乘算, 0.05), JSON.stringify(lace))
  const tights = cloth([{ 名称: '黑丝连裤袜', 装备增幅: { 魅力乘算: 0.07 } }])
  check('黑丝连裤袜 +7%', near(tights.乘算, 0.07), String(tights.乘算))
  const worn = cloth([{ 名称: '起球的旧丝袜', 装备增幅: { 魅力乘算: -0.05 } }])
  check('旧丝袜 -5%（乘算也能为负）', near(worn.乘算, -0.05), String(worn.乘算))
  const innerCap = cloth([
    { 名称: '黑丝连裤袜', 装备增幅: { 魅力乘算: 0.07 } },
    { 名称: '黑丝镂空蕾丝内衣', 装备增幅: { 魅力乘算: 0.05 } },
  ])
  check('内衣合计封顶 ±10%', near(innerCap.乘算, 0.1), String(innerCap.乘算))
  check('写 5 也按 5% 处理', near(cloth([{ 名称: '黑丝连裤袜', 装备增幅: { 魅力乘算: 5 } }]).乘算, 0.05))

  // —— 互斥：计了外套就不计内衣（外套为负也照样屏蔽） ——
  const both = cloth([
    { 名称: '豪华礼服', 装备增幅: { 魅力加算: 0.8 } },
    { 名称: '黑丝连裤袜', 装备增幅: { 魅力乘算: 0.07 } },
  ])
  check('外套优先，内衣被忽略', both.来源 === '外套' && both.乘算 === 0 && both.被忽略 === '内衣', JSON.stringify(both))
  const negativeOuter = cloth([
    { 名称: '不合身的粗布短打', 装备增幅: { 魅力加算: -0.3 } },
    { 名称: '黑丝连裤袜', 装备增幅: { 魅力乘算: 0.07 } },
  ])
  check('外套为负也照样屏蔽内衣', negativeOuter.来源 === '外套' && near(negativeOuter.加算, -0.3) && negativeOuter.乘算 === 0, JSON.stringify(negativeOuter))
  check('没穿服饰时不加成', cloth([]).来源 === '')

  // —— 合成最终魅力 ——
  check(
    '金丹天赋 10 + 皮夹克 = 12.74936',
    near(C.charmFinalOf({ 先天: 10, 境界: '金丹', 服装: jacket }), 12.74936, 1e-6),
    String(C.charmFinalOf({ 先天: 10, 境界: '金丹', 服装: jacket })),
  )
  check(
    '金丹天赋 10 + 连裤袜 = 12.24936×1.07',
    near(C.charmFinalOf({ 先天: 10, 境界: '金丹', 服装: tights }), 13.1068, 1e-4),
    String(C.charmFinalOf({ 先天: 10, 境界: '金丹', 服装: tights })),
  )
  check(
    '破衣把金丹魅力压到 11.24936',
    near(C.charmFinalOf({ 先天: 10, 境界: '金丹', 服装: rags }), 11.24936, 1e-6),
    String(C.charmFinalOf({ 先天: 10, 境界: '金丹', 服装: rags })),
  )
  check('魅力不会被服饰压成负数', C.charmFinalOf({ 先天: 1, 境界: '凡人', 服装: rags }) === 0)
  check('服饰摘要写正负号', C.charmClothingSummary(rags) === '外套 -1' && C.charmClothingSummary(tights) === '内衣 +7%', C.charmClothingSummary(rags))

  // —— 摘要行用最终魅力判档、并截断取整 ——
  const charmLine = f.formatFatePromptLine({ ...FATE10 }, {
    已入道: true, 境界: { 名称: '金丹', 阶段: '初期' }, 魅力最终: 12.74936, 魅力服装: '外套 +0.5',
  })
  check('摘要行魅力截断为 12', charmLine.includes('魅力12'), charmLine)
  check('摘要行含魅力来源', charmLine.includes('魅力12(天赋10｜大境界×1.2249｜外套 +0.5)'), charmLine)
  check('金丹 12.749 判「眉目清秀」', f.fateTierLabel('魅力', 12.74936) === '眉目清秀', f.fateTierLabel('魅力', 12.74936))
  check('魅力作用列写点数与服饰', f.fateEffectSummary('魅力', 10, { 魅力最终: 12.74936, 魅力服装: '外套 +0.5' }).includes('12 点（外套 +0.5）'), f.fateEffectSummary('魅力', 10, { 魅力最终: 12.74936, 魅力服装: '外套 +0.5' }))
  check('成长规则：魅力随境界涨（大境界乘算）', f.FATE_GROWTH_RULES.魅力.进阶增长 === true)
  check('境界链仍只算五维（魅力另走一条）', f.REALM_GROWTH_ATTRIBUTES.join(',') === '气血,体魄,灵性,精神,身法', f.REALM_GROWTH_ATTRIBUTES.join(','))
}

// 先天八司上限抬到 20（第 50 轮）：创建角色、NPC、校验三处同一口径
console.log('\n[八司] 先天上限 20：创建/校验/成长三处同尺度')
{
  const F = await import('../.tmp-test/shared/constants/fateAttributes.js')
  const M = await import('../.tmp-test/engine/rules/character/eightSiManager.js')
  const R = await import('../.tmp-test/shared/constants/realmProgression.js')

  check('先天单项上限 20', F.FATE_MAX_PER_ITEM === 20, String(F.FATE_MAX_PER_ITEM))
  check('先天总分上限 160', F.FATE_TOTAL_MAX === 160, String(F.FATE_TOTAL_MAX))
  check('八司约束：先天每项 20', M.EIGHT_SI_CONSTRAINTS.先天八司.每项上限 === 20, String(M.EIGHT_SI_CONSTRAINTS.先天八司.每项上限))
  check('八司约束：先天总分 160', M.EIGHT_SI_CONSTRAINTS.先天八司.总分上限 === 160, String(M.EIGHT_SI_CONSTRAINTS.先天八司.总分上限))
  check('后天上限仍是 20（两者同尺度）', M.EIGHT_SI_CONSTRAINTS.后天八司.每项上限 === 20)

  const full20 = { 气血: 20, 体魄: 20, 灵性: 20, 精神: 20, 身法: 20, 悟性: 20, 气运: 20, 魅力: 20 }
  check('八项全 20 通过校验', M.validateInnateEightSi(full20).valid === true, JSON.stringify(M.validateInnateEightSi(full20).errors))
  check('21 点被拦下', M.validateInnateEightSi({ ...full20, 气血: 21 }).valid === false)
  check('20 点不再报「超过上限」', !M.validateInnateEightSi(full20).errors.some((e) => e.includes('超过上限')))

  // 成长链：天赋 20 的起点与终点（提示词锚点数字必须与代码一致）
  const qi20 = R.finalTierOf({ 气血: 20, 体魄: 20, 灵性: 20, 精神: 20, 身法: 20 }, '练气', '初期')
  check('练气初期 天赋20 气血 40（×2）', qi20.气血 === 40, String(qi20.气血))
  check('练气初期 天赋20 身法 40 → 移速 80（20 m/s）', R.moveSpeedMpsOf(qi20.身法 * 2) === 20, String(R.moveSpeedMpsOf(qi20.身法 * 2)))
  const top20 = R.finalTierOf({ 气血: 20, 体魄: 20, 灵性: 20, 精神: 20, 身法: 20 }, '渡劫', '后期')
  check('渡劫后期 天赋20 气血 12006（提示词锚点）', top20.气血 === 12006, String(top20.气血))
  check('渡劫后期 天赋20 体魄 1205', top20.体魄 === 1205, String(top20.体魄))
  check('渡劫后期 天赋20 身法 1203 → 移速 2406（601.5 m/s）', top20.身法 === 1203 && R.moveSpeedMpsOf(top20.身法 * 2) === 601.5, `${top20.身法}/${R.moveSpeedMpsOf(top20.身法 * 2)}`)
  check('渡劫后期 天赋20 精神 605 → 神识 6050', top20.精神 === 605, String(top20.精神))
  check('天赋 20 比 10 强但不翻倍（增量是固定加点）', top20.气血 > 10000 && top20.气血 < 20000, String(top20.气血))

  // 悟性→修炼速度维持原公式（悟性 ÷ 10），本轮未改
  const C = await import('../.tmp-test/engine/rules/technique/cultivationSpeedCalculator.js')
  check('悟性 10 = 100% 修炼速度', C.comprehensionFactor(10) === 1, String(C.comprehensionFactor(10)))
  check('悟性 20 = 200%（÷10，未改）', C.comprehensionFactor(20) === 2, String(C.comprehensionFactor(20)))
  check('悟性 5 = 50%', C.comprehensionFactor(5) === 0.5, String(C.comprehensionFactor(5)))
}

// 精神（原「心性」）改名与旧档迁移：神识就是精神力，凡人也有一条
console.log('\n[八司] 精神改名与神识迁移')
{
  const F = await import('../.tmp-test/shared/constants/fateAttributes.js')
  const V = await import('../.tmp-test/engine/settle/vitalFields.js')
  const f = await import('../.tmp-test/engine/rules/character/fateDerived.js')

  check('八司固定顺序：气血·体魄·灵性·精神·身法｜悟性·气运·魅力', F.FATE_ATTRIBUTES.join(',') === '气血,体魄,灵性,精神,身法,悟性,气运,魅力', F.FATE_ATTRIBUTES.join(','))
  check('前五项是五维', F.FATE_WU_WEI.join(',') === '气血,体魄,灵性,精神,身法', F.FATE_WU_WEI.join(','))
  check('后三项是三命', F.FATE_SAN_MING.join(',') === '悟性,气运,魅力', F.FATE_SAN_MING.join(','))
  check('分组判定 fateGroupOf', F.fateGroupOf('身法') === '五维' && F.fateGroupOf('魅力') === '三命', `${F.fateGroupOf('身法')}/${F.fateGroupOf('魅力')}`)
  check('第 4 项是精神（五维末位前）', F.FATE_ATTRIBUTES[3] === '精神', F.FATE_ATTRIBUTES.join(','))
  check('旧键「心性」继承为精神', F.normalizeFateAttributes({ 心性: 7 }, 0).精神 === 7)
  check('英文键 temperament 仍认', F.convertFateToChinese({ temperament: 9 }).精神 === 9)
  check('神识不再是悟性的别名', F.FATE_ATTRIBUTE_ALIASES.神识 === undefined)

  // 旧档：先天八司.心性 → 精神；神识.上限 0 → 精神×10
  const owner = { 先天八司: { 气血: 10, 体魄: 10, 身法: 10, 灵性: 10, 悟性: 10, 气运: 10, 魅力: 10, 心性: 10 } }
  const attrs = { 神识: { 当前: 0, 上限: 0 } }
  V.normalizeFateAndSpirit(owner, attrs)
  check('读档把心性键搬成精神', owner.先天八司.精神 === 10 && owner.先天八司.心性 === undefined, JSON.stringify(owner.先天八司))
  check('旧档神识 0/0 补成 100/100', attrs.神识.当前 === 100 && attrs.神识.上限 === 100, JSON.stringify(attrs.神识))

  // 已经正常的绝不许动（神识被打空、正在昏迷的角色不能被凭空补满）
  const keep = { 神识: { 当前: 30, 上限: 100 } }
  V.normalizeFateAndSpirit({ 先天八司: { 精神: 10 } }, keep)
  check('神识已被打空时不补满', keep.神识.当前 === 30 && keep.神识.上限 === 100)

  // 一记 100 点神识冲击：凡人必死，修士重伤不死
  const mortalPool = f.deriveFate({ 精神: 10 }, { 已入道: false }).神识
  const qiPool = f.deriveFate({ 精神: 15 }, { 已入道: true }).神识
  check('凡人神识 100，一记 100 点正好清零', mortalPool === 100, String(mortalPool))
  check('炼气初期神识 150，挨同样一记还剩 50', qiPool - 100 === 50, String(qiPool))
}

// 寿元阶梯 + 角色九项数据
console.log('\n[角色] 寿元阶梯与九项数据')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')
  const S = await import('../.tmp-test/engine/rules/character/characterStats.js')

  // [R57] 玩家重定：150 / 200 / 300 / 500 / 900 / 1700 / 3300 / 6500 / 12900
  check('凡人理论上限 150', L.lifespanOf('凡人') === 150, String(L.lifespanOf('凡人')))
  check('炼气初期 200（认「炼气」写法）', L.lifespanOf('炼气', '初期') === 200, String(L.lifespanOf('炼气', '初期')))
  check('练气三阶段同值 200', L.lifespanOf('练气', '中期') === 200 && L.lifespanOf('练气', '后期') === 200)
  check('筑基 300', L.lifespanOf('筑基', '初期') === 300)
  check('金丹 500', L.lifespanOf('金丹', '后期') === 500)
  check('元婴 900', L.lifespanOf('元婴') === 900)
  check('化神 1700', L.lifespanOf('化神', '后期') === 1700)
  check('炼虚 3300 / 合体 6500', L.lifespanOf('炼虚') === 3300 && L.lifespanOf('合体') === 6500)
  check('渡劫 12900', L.lifespanOf('渡劫', '后期') === 12900, String(L.lifespanOf('渡劫', '后期')))
  check('圆满沿用后期', L.lifespanOf('金丹', '圆满') === 500)
  check('极境沿用后期', L.lifespanOf('金丹', '极境') === 500)
  check('认不出的境界按凡人', L.lifespanOf('天外天') === 150)
  check('存档上限可被禁术折寿但不可超表', L.effectiveLifespan(9999, '练气', '初期') === 200)
  check('折寿保留较低值', L.effectiveLifespan(90, '练气', '初期') === 90)

  const stats = S.buildCharacterStats({
    fate: { 气血: 10, 体魄: 10, 灵性: 10, 精神: 10, 身法: 10, 悟性: 10, 气运: 10, 魅力: 10},
    上限: { 血量: 100, 法力: 0, 神识: 0, 寿命: 130 },
    realm: '凡人',
  })
  check('九项齐全', S.CHARACTER_STAT_ORDER.every((k) => typeof stats[k] === 'number'), JSON.stringify(stats))
  check('凡人寿命取存档 130（低于理论上限 150，保留折寿）', stats.寿命 === 130, String(stats.寿命))
  check('凡人法力为 0', stats.法力 === 0)
  check('凡人神识按 精神10×10 补成 100（旧档写 0 也兜得住）', stats.神识 === 100, String(stats.神识))
  check('凡人防御 20 / 减伤 2.3%', stats.防御 === 20 && stats.减伤 === 2.3, `${stats.防御}/${stats.减伤}`)
  check('凡人移速 20', stats.移速 === 20)
  check('凡人血量恢复 5/日', stats.血量恢复 === 5)

  const npc = S.npcStatsOf({
    境界: { 名称: '练气', 阶段: '后期' },
    先天八司: { 气血: 12, 体魄: 11, 灵性: 14, 精神: 10, 身法: 13, 悟性: 9, 气运: 8, 魅力: 7},
    属性: { 血量: { 当前: 180, 上限: 200 }, 法力: { 当前: 400, 上限: 500 }, 神识: { 当前: 80, 上限: 100 }, 寿元上限: 140 },
  })
  check('NPC 寿元不会被抬到理论值（140 保留）', npc.寿命 === 140, String(npc.寿命))
  check('NPC 血量用存档上限 200', npc.血量 === 200, String(npc.血量))
  check('NPC 防御 = 体魄(11×2+2+3=27)×2 = 54', npc.防御 === 54, String(npc.防御))
  check('NPC 减伤按 27 体魄 = 5.9%', npc.减伤 === 5.9, String(npc.减伤))
  check('NPC 移速 = 身法(13×2+4+5=35)×2 = 70', npc.移速 === 70, String(npc.移速))
  check('NPC 血量恢复 = 200×5%×150% = 15/日', npc.血量恢复 === 15, String(npc.血量恢复))
  check('NPC 法力恢复 = 500×5%×150% = 38/日', npc.法力恢复 === 38, String(npc.法力恢复))
  check('NPC 神识恢复 = 100×5%×150% = 8/日', npc.神识恢复 === 8, String(npc.神识恢复))
  check('单位文案齐全', S.statUnitOf('寿命') === '岁' && S.statUnitOf('血量恢复') === '/日')

  // 神识上限的硬口径是 精神×10（2026-11-20 定）。AI 写 NPC 时经常拍个位数，
  // 实测出现过「精神 3 却写神识上限 1」，面板就显示成 0/1。
  // 规则：差一个量级的存量值丢弃、按刻度推；小幅偏离（神魂受损/功法加成）保留。
  const npcBadSpirit = S.npcStatsOf({
    境界: '凡人',
    先天八司: { 气血: 5, 体魄: 3, 灵性: 4, 精神: 3, 身法: 5, 悟性: 6, 气运: 4, 魅力: 10 },
    属性: { 神识: { 当前: 0, 上限: 1 } },
  })
  check('AI 把神识上限写成 1 时按 精神3×10 改回 30', npcBadSpirit.神识 === 30, String(npcBadSpirit.神识))

  const npcLowSpirit = S.npcStatsOf({
    境界: '凡人',
    先天八司: { 气血: 5, 体魄: 3, 灵性: 4, 精神: 3, 身法: 5, 悟性: 6, 气运: 4, 魅力: 10 },
    属性: { 神识: { 当前: 20, 上限: 25 } },
  })
  check('小幅偏离刻度的存量上限保留（25 不回填成 30）', npcLowSpirit.神识 === 25, String(npcLowSpirit.神识))
}


// 修为获取：基础 1.0 × (悟性÷10) × 灵根系数 × 功法系数
console.log('\n[修炼] 修为获取公式')
{
  const c = await import('../.tmp-test/engine/rules/technique/cultivationSpeedCalculator.js')

  // 凡人基准：悟性 10、灵根 10 点、无速度加成功法、灵气 30、每日 6 时辰
  const mortal = c.calculateCultivationGain({ 悟性: 10, 灵根点数: { 水: 10 }, 功法属性: ['水'] })
  check('凡人基准 1.0/日', mortal.修为获取 === 1, String(mortal.修为获取))
  check('悟性 10 → 系数 1.0', mortal.悟性系数 === 1)
  check('灵根 10 点 → 系数 1.0', mortal.灵根系数 === 1)
  check('无速度加成功法 → 系数 1.0', mortal.功法系数 === 1)
  check('灵气缺省按 30 → 系数 1.0', mortal.灵气系数 === 1)
  check('时辰缺省按 6 → 系数 1.0', mortal.时辰系数 === 1)
  check('无丹药无灵石 → 辅助 1.0', mortal.辅助系数 === 1)

  // 悟性
  check('悟性 20 → 系数 2.0', c.comprehensionFactor(20) === 2)
  check('悟性 15 → 系数 1.5', c.comprehensionFactor(15) === 1.5)

  // 灵根系数取档：10 点 1.0，每 +10 点 +0.1，封顶 1.9
  check('灵根 50 点 → 1.4', c.spiritRootFactor({ 火: 50 }, ['火']) === 1.4)
  check('灵根 100 点 → 1.9', c.spiritRootFactor({ 火: 100 }, ['火']) === 1.9)
  check('灵根 9 点修不了此系 → 0', c.spiritRootFactor({ 火: 9 }, ['火']) === 0)
  check('修不了时修为获取为 0', c.calculateCultivationGain({ 悟性: 30, 灵根点数: { 火: 5 }, 功法属性: ['火'] }).修为获取 === 0)
  check('该系不足十时标记不可修炼', c.calculateCultivationGain({ 悟性: 30, 灵根点数: { 火: 5 }, 功法属性: ['火'] }).可否修炼 === false)
  check('通用功法取五系最高', c.spiritRootFactor({ 火: 20, 水: 60 }, undefined) === 1.5)
  check('灵根数据缺失时按 1.0 兜底', c.spiritRootFactor(null) === 1)
  check('灵根数据缺失时不归零', c.calculateCultivationGain({ 悟性: 10 }).修为获取 === 1)

  // 功法系数 = 1 + min(20%, 功法自带 + 各层之和)；品级不参与
  check('无加成 → 1.0', c.techniqueFactor(0, 0) === 1)
  check('自带 +20% → 1.2', c.techniqueFactor(20, 0) === 1.2)
  check('3 层各 +2% → 1.06', c.techniqueFactor(0, 6) === 1.06)
  check('自带 +10% + 3 层各 2% → 1.16', c.techniqueFactor(10, 6) === 1.16)
  check('自带 +15% + 各层 +12% 合计 27% → 封顶 1.2', c.techniqueFactor(15, 12) === 1.2)
  check('功法类上限常量 = 0.2', c.TECHNIQUE_SPEED_BONUS_CAP === 0.2)

  // 组合：1.0 × 1.5 × 1.4 × 1.15（功法自带 15%）
  const combo = c.calculateCultivationGain({ 悟性: 15, 灵根点数: { 火: 50 }, 功法属性: ['火'], 功法加成: 15 })
  check('组合值 = 1.0×1.5×1.4×1.15', combo.修为获取 === 2.42, String(combo.修为获取))
  // 明细口径：实现统一切两位小数（cultivationSpeedCalculator.ts 的 f2），断言跟着走
  check('明细写全各因子', /^1\.0 × 悟性1\.50 × 灵根1\.40 × 功法1\.15 × 灵气1\.00（30\.00 点） × 时辰1\.00（6\/6）$/.test(combo.明细), combo.明细)

  // 突破时间估算
  check('练气初期 400 修为 @1.0/日 ≈ 400 天', c.estimateBreakthroughTime(400, 1) === '约1年1月', c.estimateBreakthroughTime(400, 1))
  check('速修 20 天见结果', c.estimateBreakthroughTime(20, 2) === '约10天', c.estimateBreakthroughTime(20, 2))
  check('无法修炼时提示', c.estimateBreakthroughTime(400, 0) === '无法修炼')

  // 进度校验
  check('一天加 50 判为过快', c.validateCultivationProgress(1, 50, 10).valid === false)
  check('按公式加 10 合法', c.validateCultivationProgress(1, 10, 10).valid === true)
  check('留有 20% 浮动', c.validateCultivationProgress(1, 12, 10).valid === true)
  check('超出浮动上限判失败', c.validateCultivationProgress(1, 13, 10).valid === false)
}

// ============================================================
// [R51] 修炼经验体系：灵气浓度 / 时辰 / 功法上限 / 需求表 / 寿元闭环
// ============================================================
console.log('\n[R51] 灵气浓度与修炼速度')
{
  const Q = await import('../.tmp-test/shared/constants/spiritualQi.js')
  const C = await import('../.tmp-test/engine/rules/technique/cultivationSpeedCalculator.js')

  // 世界基准
  check('修仙世界基准 30', Q.QI_WORLD_BASE.修仙 === 30, String(Q.QI_WORLD_BASE.修仙))
  check('古代世界基准 20', Q.QI_WORLD_BASE.古代 === 20, String(Q.QI_WORLD_BASE.古代))
  check('现代世界基准 10', Q.QI_WORLD_BASE.现代 === 10, String(Q.QI_WORLD_BASE.现代))
  check('灵气系数基准 30 → 1.0', Q.qiFactorOf(30) === 1, String(Q.qiFactorOf(30)))
  check('灵气 60 → 2.0', Q.qiFactorOf(60) === 2, String(Q.qiFactorOf(60)))
  check('灵气 10 → 0.33', Q.qiFactorOf(10) === 0.33, String(Q.qiFactorOf(10)))
  check('灵气缺数据按 30 兜底', Q.qiFactorOf(undefined) === 1 && Q.qiFactorOf(null) === 1)

  // 聚落
  const city = Q.resolveQiDensity({ 世界: '修仙', 聚落: '城市' })
  const village = Q.resolveQiDensity({ 世界: '修仙', 聚落: '乡村' })
  const town = Q.resolveQiDensity({ 世界: '修仙', 聚落: '乡镇' })
  check('修仙世界城里 = 21（30×0.7）', city.浓度 === 21, JSON.stringify(city))
  check('修仙世界乡下 = 39（30×1.3）', village.浓度 === 39, JSON.stringify(village))
  check('乡镇不增不减 = 30', town.浓度 === 30, JSON.stringify(town))
  check('古代世界城里 = 14', Q.resolveQiDensity({ 世界: '古代', 聚落: '城市' }).浓度 === 14)
  check('现代世界乡下 = 13', Q.resolveQiDensity({ 世界: '现代', 聚落: '乡村' }).浓度 === 13)

  // 聚灵阵：外界 50 → 65
  check('聚灵阵上限常量 0.3', Q.QI_FORMATION_MAX_BONUS === 0.3)
  check('外界 50 + 上品阵 = 65', Q.resolveQiDensity({ 外界: 50, 聚灵阵: 0.3 }).浓度 === 65, JSON.stringify(Q.resolveQiDensity({ 外界: 50, 聚灵阵: 0.3 })))
  check('阵法加成超过 30% 被夹住', Q.clampFormationBonus(1) === 0.3, String(Q.clampFormationBonus(1)))
  check('中品阵 +20%：乡下 39 → 47', Q.resolveQiDensity({ 世界: '修仙', 聚落: '乡村', 聚灵阵: 0.2 }).浓度 === 47)

  // 地形另算（绝对浓度，不叠世界基准）
  check('灵脉主脉 60', Q.terrainDensityOf('灵脉主脉') === 60)
  check('洞天福地 90', Q.terrainDensityOf('洞天福地') === 90)
  check('绝灵死地 3', Q.terrainDensityOf('绝灵死地') === 3)
  check('地形覆盖世界基准（现代+洞天福地 = 90）', Q.resolveQiDensity({ 世界: '现代', 地形: '洞天福地' }).浓度 === 90)
  check('地形之上仍吃聚落修正（城里灵脉 60×0.7 = 42）', Q.resolveQiDensity({ 世界: '修仙', 地形: '灵脉主脉', 聚落: '城市' }).浓度 === 42)
  check('认不出的地形回落世界基准', Q.terrainDensityOf('不存在的地方') === null)

  // 档位文案
  check('30 点是常蕴', Q.qiTierOf(30).档 === '常蕴', Q.qiTierOf(30).档)
  check('21 点是偏薄', Q.qiTierOf(21).档 === '偏薄', Q.qiTierOf(21).档)
  check('60 点是浓郁', Q.qiTierOf(60).档 === '浓郁', Q.qiTierOf(60).档)
  check('7 点是枯竭', Q.qiTierOf(7).档 === '枯竭', Q.qiTierOf(7).档)

  // 时辰：12h = 6 时辰 = 满修；6h 则速度减半
  check('6 时辰 = 1.0', C.timeFactor(6) === 1)
  check('3 时辰 = 0.5（只修半天）', C.timeFactor(3) === 0.5)
  check('超过 6 时辰不再加（每日上限）', C.timeFactor(12) === 1)
  check('不填按满修 6', C.timeFactor(undefined) === 1)

  // 丹药 / 灵石上限
  check('丹药 +20% → 1.2', C.auxiliaryFactor(20, 0) === 1.2)
  check('灵石 +10% → 1.1', C.auxiliaryFactor(0, 10) === 1.1)
  check('两者同时 → 1.3', C.auxiliaryFactor(20, 10) === 1.3)
  check('丹药写 50% 也只按 20%', C.auxiliaryFactor(50, 0) === 1.2, String(C.auxiliaryFactor(50, 0)))
  check('灵石写 30% 也只按 10%', C.auxiliaryFactor(0, 30) === 1.1, String(C.auxiliaryFactor(0, 30)))
}

console.log('\n[R51] 修为需求表与参照锚点')
{
  const P = await import('../.tmp-test/shared/constants/cultivationRequirement.js')
  const C = await import('../.tmp-test/engine/rules/technique/cultivationSpeedCalculator.js')

  // 需求表本身的形状（2:3:4）
  check('练气 1660/2490/3320', P.requiredProgressFor('练气', '初期') === 1660 && P.requiredProgressFor('练气', '中期') === 2490 && P.requiredProgressFor('练气', '后期') === 3320)
  check('筑基 3700/5550/7400', P.requiredProgressFor('筑基', '初期') === 3700 && P.requiredProgressFor('筑基', '中期') === 5550 && P.requiredProgressFor('筑基', '后期') === 7400)
  check('金丹 18500/27750/37000', P.requiredProgressFor('金丹', '初期') === 18500 && P.requiredProgressFor('金丹', '后期') === 37000)
  check('元婴 37000/55500/74000', P.requiredProgressFor('元婴', '初期') === 37000 && P.requiredProgressFor('元婴', '后期') === 74000)
  check('化神 74000/111000/148000', P.requiredProgressFor('化神', '初期') === 74000 && P.requiredProgressFor('化神', '后期') === 148000)
  check('炼虚 148000/222000/296000', P.requiredProgressFor('炼虚', '初期') === 148000 && P.requiredProgressFor('炼虚', '后期') === 296000)
  check('合体 296000/444000/592000', P.requiredProgressFor('合体', '初期') === 296000 && P.requiredProgressFor('合体', '后期') === 592000)
  check('每境都是 2:3:4', ['练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体'].every((r) => {
    const [a, b, c] = P.REALM_PROGRESS_COST[r]
    return b === a / 2 * 3 && c === a * 2
  }))
  check('圆满/极境沿用后期', P.requiredProgressFor('筑基', '圆满') === 7400 && P.requiredProgressFor('筑基', '极境') === 7400)
  check('凡人引气入体 100', P.requiredProgressFor('凡人', '') === 100 && P.MORTAL_PROGRESS_COST === 100)
  check('「炼气」也认（AI 常写错）', P.requiredProgressFor('炼气', '初期') === 1660)
  check('「练气期」去掉期字也认', P.requiredProgressFor('练气期', '初期') === 1660)

  // 修士 A 的锚点复现：4.56/日，1 / 1.5 / 2 / 10 / 50 / 100 / 200 / 400 / 800 年
  const A = C.calculateCultivationGain({ 悟性: 20, 灵根点数: { 火: 100 }, 功法属性: ['火'], 功法加成: 20, 灵气浓度: 30, 每日时辰: 6 })
  check('修士A = 4.56/日', A.修为获取 === 4.56, String(A.修为获取))
  check('A 练气初→中 1.0 年', C.timeToBreakthrough('练气', '初期', A.修为获取).年数 === 1, JSON.stringify(C.timeToBreakthrough('练气', '初期', A.修为获取)))
  check('A 练气中→后 1.5 年', C.timeToBreakthrough('练气', '中期', A.修为获取).年数 === 1.5)
  check('A 练气后→筑基 2.0 年', C.timeToBreakthrough('练气', '后期', A.修为获取).年数 === 2)
  check('A 筑基整段 10.0 年', P.referenceYearsOfRealm('筑基') === 10, String(P.referenceYearsOfRealm('筑基')))
  check('A 金丹 50 年', P.referenceYearsOfRealm('金丹') === 50)
  check('A 元婴 100 年', P.referenceYearsOfRealm('元婴') === 100)
  const nearYear = (v, want) => Math.abs(v - want) <= 0.5
  check('A 化神 200 年', nearYear(P.referenceYearsOfRealm('化神'), 200), String(P.referenceYearsOfRealm('化神')))
  check('A 炼虚 400 年', nearYear(P.referenceYearsOfRealm('炼虚'), 400), String(P.referenceYearsOfRealm('炼虚')))
  check('A 合体 800 年', nearYear(P.referenceYearsOfRealm('合体'), 800), String(P.referenceYearsOfRealm('合体')))

  // 天灵根门槛：1.80/日
  const B = C.calculateCultivationGain({ 悟性: 10, 灵根点数: { 火: 90 }, 功法属性: ['火'], 灵气浓度: 30, 每日时辰: 6 })
  check('天灵根门槛 = 1.80/日', B.修为获取 === 1.8, String(B.修为获取))
  check('门槛到筑基 11.4 年', P.baselineRootYearsOfRealm('练气') === 11.4, String(P.baselineRootYearsOfRealm('练气')))
}

console.log('\n[R51] 寿元闭环：天灵根门槛必须能到渡劫')
{
  const P = await import('../.tmp-test/shared/constants/cultivationRequirement.js')
  const R = await import('../.tmp-test/shared/constants/realmProgression.js')

  const gain = 1.8
  const realms = ['练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体']
  let age = 0
  const arrive = {}
  for (const r of realms) {
    arrive[r] = age
    age += P.totalProgressOfRealm(r) / gain / 365
  }
  arrive['渡劫'] = age

  check('门槛到达渡劫约 3965 年', Math.round(arrive['渡劫']) === 3965, String(Math.round(arrive['渡劫'])))
  // [R57] 新阶梯宽松得多：合体 6500 给得下 3965
  check('合体理论上限 6500 ≥ 3965（从容赶上）', R.realmMetaOf('合体').寿命 === 6500 && arrive['渡劫'] < 6500, `${R.realmMetaOf('合体').寿命}/${Math.round(arrive['渡劫'])}`)

  // 每一境都要在寿元耗尽前离开
  const gates = [
    ['练气', '筑基'], ['筑基', '金丹'], ['金丹', '元婴'], ['元婴', '化神'],
    ['化神', '炼虚'], ['炼虚', '合体'], ['合体', '渡劫'],
  ]
  for (const [cur, next] of gates) {
    const cap = R.realmMetaOf(cur).寿命
    check(`门槛能在${cur}寿元内进${next}（${Math.round(arrive[next])} < ${cap}）`, arrive[next] < cap, `${Math.round(arrive[next])} vs ${cap}`)
  }

  // 寿元阶梯本身（[R57] 玩家给定的新阶梯）
  check('元婴理论上限 900', R.realmMetaOf('元婴').寿命 === 900)
  check('化神理论上限 1700', R.realmMetaOf('化神').寿命 === 1700)
  check('炼虚理论上限 3300', R.realmMetaOf('炼虚').寿命 === 3300)
  check('前三境 200/300/500', R.realmMetaOf('练气').寿命 === 200 && R.realmMetaOf('筑基').寿命 === 300 && R.realmMetaOf('金丹').寿命 === 500)
  check('寿元严格递增', ['凡人', '练气', '筑基', '金丹', '元婴', '化神', '炼虚', '合体', '渡劫'].map((r) => R.realmMetaOf(r).寿命).every((v, i, arr) => i === 0 || v > arr[i - 1]))

  // [R57] 新阶梯下天灵根门槛哪都去得；真正卡死的是低天赋者
  const cityGain = 1.8 * 0.7
  check('同资质在城里（灵气21）也赶得上渡劫', P.TOTAL_PROGRESS_TO_TOP / cityGain / 365 < 6500, String(Math.round(P.TOTAL_PROGRESS_TO_TOP / cityGain / 365)))
  // 现代人 0.46/日：到渡劫要 1.55 万年，连渡劫理论上限都摸不到
  const modernNeed = P.TOTAL_PROGRESS_TO_TOP / 0.46 / 365
  check('现代人到渡劫要 1.5 万年', modernNeed > 12900, String(Math.round(modernNeed)))
}

console.log('\n[R51] 功法不再是「品级越高越快」')
{
  const C = await import('../.tmp-test/engine/rules/technique/cultivationSpeedCalculator.js')
  check('神话功法若不给速度加成 → 1.0', C.techniqueFactor(0, 0) === 1)
  check('常见功法顶满 20% → 1.2', C.techniqueFactor(20, 0) === 1.2)
  check('功法自带 + 层数合计封顶 20%', C.techniqueFactor(18, 9) === 1.2, String(C.techniqueFactor(18, 9)))
  check('没有按品阶给系数的旧表了', C.TECHNIQUE_QUALITY_COEFFICIENT === undefined)

  // 同一本零加成功法的人，修炼速度只由悟性/灵根/灵气决定
  const s = C.calculateCultivationGain({ 悟性: 10, 灵根点数: { 火: 90 }, 功法属性: ['火'], 灵气浓度: 39 })
  check('灵气 39 → 1.3 倍（1.8 × 1.3 = 2.34）', s.修为获取 === 2.34, String(s.修为获取))
  const t = C.calculateCultivationGain({ 悟性: 10, 灵根点数: { 火: 90 }, 功法属性: ['火'], 灵气浓度: 39, 每日时辰: 3 })
  check('只修 3 时辰 → 减半（1.17）', t.修为获取 === 1.17, String(t.修为获取))
  const u = C.calculateCultivationGain({ 悟性: 10, 灵根点数: { 火: 90 }, 功法属性: ['火'], 灵气浓度: 50.7 })
  check('乡下 + 上品聚灵阵（50.7）→ 3.04', u.修为获取 === 3.04, String(u.修为获取))
  const v = C.calculateCultivationGain({ 悟性: 10, 灵根点数: { 火: 90 }, 功法属性: ['火'], 灵气浓度: 39, 丹药加成: 20, 道具加成: 10 })
  check('丹药 20% + 灵石 10% → 3.04', v.修为获取 === 3.04, String(v.修为获取))
}

// ============================================================
// [R52] 功法品级只定「几样 × 每样 20%」；层数定境界天花板
// ============================================================
console.log('\n[R52] 品级 → 槽位与总额度')
{
  const t = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  const g = (grade) => ({ 名称: '测试诀', 属性标签: ['火'], 品质: { quality: '普通', grade } })

  check('残缺 1 槽', t.bonusSlotCountOf(g(0)) === 1)
  check('下品 1 槽', t.bonusSlotCountOf(g(2)) === 1)
  check('中品 2 槽', t.bonusSlotCountOf(g(5)) === 2)
  check('上品 2 槽', t.bonusSlotCountOf(g(8)) === 2)
  check('极品 3 槽', t.bonusSlotCountOf(g(10)) === 3)
  check('单样额度是 20%', t.TECHNIQUE_ATTR_CAP_PCT === 20)
  check('极品总额度 60%', t.bonusBudgetOf(g(10)) === 60, String(t.bonusBudgetOf(g(10))))
  check('中品总额度 40%', t.bonusBudgetOf(g(5)) === 40)
  check('下品总额度 20%', t.bonusBudgetOf(g(2)) === 20)
}

console.log('\n[R52] 每样属性 20% 硬顶（含基础层 + 各层之和）')
{
  const t = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  const mk = (perLayer) => ({
    名称: '太一玄水经',
    属性标签: ['水'],
    品质: { quality: '神话', grade: 10 },
    // [R65] 总层数 = 数据条数 + 1（最后一层是修满才进的大成）
    总层数: perLayer.length + 1,
    层级: perLayer.map((v, i) => ({ 层: i + 1, 加成: [{ 类型: '法力上限', 数值: v }] })),
  })

  // 用户原例：基础 +12%，每层 +1%，十层合计正好 20%
  const nine = mk([12, 1, 1, 1, 1, 1, 1, 1, 1])
  const at9 = t.bonusesAtLayer(nine, 10)
  check('12% + 每层 1% × 8 = 20%', at9.length === 1 && at9[0].数值 === 20, JSON.stringify(at9))
  const at5 = t.bonusesAtLayer(nine, 5)
  check('第 5 层时是 12%', at5[0].数值 === 12, JSON.stringify(at5))

  // 5 条数据（总层数 6）：基础 +12%、每层 +2%，第 6 层正好 20%
  const five = mk([12, 2, 2, 2, 2])
  check('12% + 2% × 4 = 20%', t.bonusesAtLayer(five, 6)[0].数值 === 20)
  check('第 5 层时是 17.2%', t.bonusesAtLayer(five, 5)[0].数值 === 17.2)

  // 超了要削：10 层 × 3% = 30% → 只算 20%
  const over = mk([3, 3, 3, 3, 3, 3, 3, 3, 3])
  check('10 层 × 3% 被削到 20%', t.bonusesAtLayer(over, 10)[0].数值 === 20, JSON.stringify(t.bonusesAtLayer(over, 10)))
  // [R65] 20% 按 30/70 摊到 10 份 = 6 + 1.5×8 + 2，所以第 9 层到 18、第 10 层才满 20
  check('第 9 层是 18%', t.bonusesAtLayer(over, 9)[0].数值 === 18, JSON.stringify(t.bonusesAtLayer(over, 9)))
  check('第 10 层顶满 20%', t.bonusesAtLayer(over, 10)[0].数值 === 20)

  // 逐层削减：归一后的每层表加起来也不能超过 20%
  const table = t.normalizeBookBonuses(over)
  const sum9 = [...table.values()].reduce((s, list) => s + list.reduce((x, b) => x + b.数值, 0), 0)
  check('归一后的逐层表合计仍是 20%', Math.round(sum9 * 10) / 10 === 20, String(sum9))

  // 绝对值类：寿命按 20 年、悟性按 2 点封顶
  const life = { 名称: '长生诀', 属性标签: [], 品质: { quality: '稀世', grade: 8 }, 总层数: 5,
    层级: [1, 1, 1, 1, 1].map((_, i) => ({ 层: i + 1, 加成: [{ 类型: '寿命', 数值: 5 }] })) }
  check('寿命 5 层 × 5 年 → 20 年封顶', t.bonusesAtLayer(life, 5)[0].数值 === 20, JSON.stringify(t.bonusesAtLayer(life, 5)))
  const wit = { 名称: '明镜观想', 属性标签: [], 品质: { quality: '稀世', grade: 8 }, 总层数: 3,
    层级: [1, 1, 1].map((_, i) => ({ 层: i + 1, 加成: [{ 类型: '悟性', 数值: 2 }] })) }
  check('悟性 3 层 × 2 点 → 2 点封顶', t.bonusesAtLayer(wit, 3)[0].数值 === 2)
  check('额度表：寿命 20 年', t.attrCapOf('寿命') === 20)
  check('额度表：悟性 2 点', t.attrCapOf('悟性') === 2)
}

console.log('\n[R52] 层数 → 境界天花板')
{
  const L = await import('../.tmp-test/engine/rules/technique/techniqueLayers.js')
  // [R65] 总层数含大成层：2 层起算，10 层封顶
  const want = { 2: '练气', 3: '筑基', 4: '金丹', 5: '元婴', 6: '化神', 7: '炼虚', 8: '合体', 9: '渡劫', 10: '渡劫' }
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    check(`${n} 层 → ${want[n]}`, L.realmCapOfLayers(n) === want[n], L.realmCapOfLayers(n))
  }
  check('4 层功法最多到金丹（用户原话换新口径）', L.realmCapOfLayers(4) === '金丹')

  const three = { 名称: '引气诀', 总层数: 4, 层级: [{ 层: 1 }, { 层: 2 }, { 层: 3 }] }
  check('4 层书的境界天花板是金丹', L.bookRealmCapOf(three).境界 === '金丹')
  // [R65] 「修到头」不再看境界，只看这本书的经验有没有攒满
  check('没修满就还能练', L.isBookExhausted(three) === false)
  check('修满才算到头', L.isBookExhausted({ ...three, 修炼进度: 100 }) === true)
  check('境界不再是闸门（练气期也能修满）', L.isBookExhausted({ ...three, 修炼进度: 100 }, '练气') === true)
  check('没修满时任何境界都还能练', L.isBookExhausted({ ...three, 修炼进度: 50 }, '渡劫') === false)
  check('元婴期也不再自动判到头', L.isBookExhausted(three, '元婴') === false)

  const full = { ...three, 修炼进度: 100 }
  const hint = L.needNextBookHint(full, '元婴')
  check('提示里点了书名与层数', /引气诀/.test(hint) && /4 层/.test(hint), hint)
  check('提示里说了换一本更高层同属性功法', /更高层/.test(hint) && /属性相同/.test(hint), hint)
  check('修满时提到达成', /大成/.test(hint), hint)
  check('没修满时不提示', L.needNextBookHint(three, '练气') === '')

  const nine = { 名称: '太一玄水经', 总层数: 9 }
  check('9 层书撑到渡劫', L.bookRealmCapOf(nine).境界 === '渡劫')
  check('9 层书没修满就还能练', L.isBookExhausted(nine, '合体') === false)
}

console.log('\n[R52] 槽位占用：专精一本也是允许的')
{
  const A = await import('../.tmp-test/engine/rules/technique/techniqueBonusApply.js')

  // 神话（8 层）：3 样，每样各 20% → 额度 60/60
  const full = {
    名称: '大衍天功', 属性标签: ['火'], 品质: { quality: '神话', grade: 10 }, 总层数: 8,
    层级: Array.from({ length: 8 }, (_, i) => ({
      层: i + 1,
      加成: [
        { 类型: '法术威力', 目标: '火', 数值: 2.5 },
        { 类型: '防御', 数值: 2.5 },
        { 类型: '神识', 数值: 2.5 },
      ],
    })),
  }
  const u1 = A.techniqueSlotUsageOf(full)
  check('神话用满 3 个槽', u1.已用槽位 === 3 && u1.槽位 === 3, JSON.stringify(u1))
  check('额度占到 60/60', u1.已占额度 === 60 && u1.总额度 === 60, `${u1.已占额度}/${u1.总额度}`)

  // 层数才是硬约束：同样写着「神话 / grade 10」，但只有 4 层 → 精良，只许 2 槽 40%
  // （R54 特意消除的矛盾数据：不能出现「神话、4 层、却能加 60%」）
  const shortGod = { ...full, 总层数: 4, 层级: full.层级.slice(0, 3) }
  const u0 = A.techniqueSlotUsageOf(shortGod)
  check('4 层书即使写神话也只给 2 槽', u0.槽位 === 2, JSON.stringify(u0))
  check('4 层书额度只有 40%', u0.总额度 === 40, `${u0.总额度}`)

  // 专精：只加修炼速度 20%，用掉 1 个槽（6 层 = 5 条数据 + 大成）
  const focus = {
    名称: '引气诀', 属性标签: ['火'], 品质: { quality: '普通', grade: 5 }, 总层数: 6,
    层级: [12, 2, 2, 2, 2].map((v, i) => ({ 层: i + 1, 修炼速度加成: v, 加成: [] })),
  }
  const u2 = A.techniqueSlotUsageOf(focus)
  check('专精书只用 1 个槽', u2.已用槽位 === 1, JSON.stringify(u2.项))
  check('专精书额度 20/40（还有余量不占）', u2.已占额度 === 20 && u2.总额度 === 40, `${u2.已占额度}/${u2.总额度}`)
  check('修炼速度单独列一项', u2.项[0].名称 === '修炼速度' && u2.项[0].累计 === 20, JSON.stringify(u2.项))
  check('槽位文案写「属性 1/2 项」', /属性 1\/2 项/.test(A.slotUsageText(u2)), A.slotUsageText(u2))

  // 只加修炼速度的书不该被「补」出属性加成（R52：专精是允许的写法）
  const T = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  const table = T.normalizeBookBonuses(focus)
  const filled = [...table.values()].reduce((n, list) => n + list.length, 0)
  check('专精书的每层加成表是空的，不凭空补', filled === 0, String(filled))
  check('专精书放在横幅上也只显示修炼速度', A.techniqueSlotUsageOf(focus).已用槽位 === 1)

  // 反过来：书里什么都没写（老存档）才按主题补
  const legacy = T.normalizeBookBonuses({ 名称: '青木诀', 属性标签: ['木'], 品质: { quality: '普通', grade: 5 }, 总层数: 3 })
  const legacyFilled = [...legacy.values()].reduce((n, list) => n + list.length, 0)
  check('老存档（无速度也无加成）仍按主题补', legacyFilled === 3, String(legacyFilled))
}

// ============================================================
// [R53] 复合属性（风雷光血暗）与多元素复合功法
// ============================================================
console.log('\n[R53] 复合属性表：两种五行同时具备才成立')
{
  const R = await import('../.tmp-test/shared/data/spiritRoots.js')
  const want = {
    风: ['金', '水'],
    雷: ['金', '火'],
    光: ['木', '火'],
    血: ['木', '土'],
    暗: ['水', '土'],
  }
  for (const [k, roots] of Object.entries(want)) {
    check(`${k} = ${roots.join('+')}`, JSON.stringify(R.COMPOSITE_ELEMENTS[k].所需) === JSON.stringify(roots), JSON.stringify(R.COMPOSITE_ELEMENTS[k]?.所需))
    check(`${k} 有五行机理`, String(R.COMPOSITE_ELEMENTS[k].机理).length > 6)
  }
  check('复合属性不算第六种元素', R.isElementKey('风') === false && R.isCompositeElementKey('风') === true)
  check('五行 + 复合 = 10 个标签', R.TECHNIQUE_ELEMENT_KEYS.length === 10, String(R.TECHNIQUE_ELEMENT_KEYS.length))
  check('复合标签按固定序排（水在前、风在后）', JSON.stringify(R.normalizeTechniqueTags(['风', '水'])) === JSON.stringify(['水', '风']), JSON.stringify(R.normalizeTechniqueTags(['风', '水'])))

  check('风展开成金、水两系', JSON.stringify(R.requiredRootsOf(['风']).五行) === JSON.stringify(['金', '水']))
  check('风+火展开成金水火三系', JSON.stringify(R.requiredRootsOf(['风', '火']).五行) === JSON.stringify(['金', '水', '火']))
  check('纯五行标签原样返回', JSON.stringify(R.requiredRootsOf(['木', '水', '火', '土']).五行) === JSON.stringify(['木', '水', '火', '土']))
  check('需求文案带复合由来', R.elementRequirementText(['风']) === '金、水（风）', R.elementRequirementText(['风']))
}

console.log('\n[R53] 判定改成「全备」：缺一系皆不可修')
{
  const R = await import('../.tmp-test/shared/data/spiritRoots.js')
  check('水金俱备 → 可修风', R.canPractice(['金', '水'], ['风']) === true)
  check('只有水 → 修不了风', R.canPractice(['水'], ['风']) === false)
  check('只有金 → 修不了风', R.canPractice(['金'], ['风']) === false)
  check('单系功法仍是「有就行」', R.canPractice(['水'], ['水']) === true)
  check('旧规则（有交集）在这里会误放行：只剩水时修「水、金」', R.canPractice(['水'], ['水', '金']) === false)
  check('四系俱全 → 可修光暗诀', R.canPractice(['木', '水', '火', '土'], ['木', '水', '火', '土']) === true)
  check('缺土 → 修不了光暗诀', R.canPractice(['木', '水', '火'], ['木', '水', '火', '土']) === false)
  check('三系俱全 → 可修风雷诀', R.canPractice(['水', '金', '火'], ['水', '金', '火']) === true)
  check('缺火 → 修不了风雷诀', R.canPractice(['水', '金'], ['水', '金', '火']) === false)
  check('五行俱全 → 可修五行诀', R.canPractice(['金', '木', '水', '火', '土'], ['金', '木', '水', '火', '土']) === true)
  check('通用功法不看灵根', R.canPractice([], ['风'], { universal: true }) === true)

  check('缺的是金', JSON.stringify(R.missingRootsOf(['水'], ['风'])) === JSON.stringify(['金']))
  check('缺金与火两系', JSON.stringify(R.missingRootsOf(['水'], ['水', '金', '火'])) === JSON.stringify(['金', '火']))
  check('不缺任何一系', R.missingRootsOf(['金', '水'], ['风']).length === 0)

  check('复合度：风=2', R.compositeDegreeOf(['风']) === 2)
  check('复合度：风雷诀=3', R.compositeDegreeOf(['水', '金', '火']) === 3)
  check('复合度：五行诀=5', R.compositeDegreeOf(['金', '木', '水', '火', '土']) === 5)
}

console.log('\n[R53] 复合功法最低层数：双系≥3（金丹）、三系以上≥5（化神）')
{
  const R = await import('../.tmp-test/shared/data/spiritRoots.js')
  check('风 → 至少 3 层', R.minLayersForTags(['风']) === 3, String(R.minLayersForTags(['风'])))
  check('暗 → 至少 3 层', R.minLayersForTags(['暗']) === 3)
  check('任意两系（水、火）→ 至少 3 层', R.minLayersForTags(['水', '火']) === 3)
  check('风雷诀（水金火）→ 至少 5 层', R.minLayersForTags(['水', '金', '火']) === 5)
  check('光暗诀（木水火土）→ 至少 5 层', R.minLayersForTags(['木', '水', '火', '土']) === 5)
  check('五行诀 → 至少 5 层', R.minLayersForTags(['金', '木', '水', '火', '土']) === 5)
  check('单系不设限', R.minLayersForTags(['水']) === 1)
  check('通用功法不设限', R.minLayersForTags([]) === 1)

  // [R65] 层数下限是数据层，换算成总层数要 +1：双系 3→4 层（金丹）、三系 5→6 层（化神）
  const L = await import('../.tmp-test/engine/rules/technique/techniqueLayers.js')
  check('双系 4 层的天花板是金丹', L.realmCapOfLayers(R.minLayersForTags(['风']) + 1) === '金丹')
  check('三系 6 层的天花板是化神', L.realmCapOfLayers(R.minLayersForTags(['水', '金', '火']) + 1) === '化神')
}

console.log('\n[R53] 复合功法的属性适配与修炼速度')
{
  const R = await import('../.tmp-test/shared/data/spiritRoots.js')
  const L = await import('../.tmp-test/engine/rules/technique/techniqueLayers.js')

  // 风系功法下的法术标「水」「金」都合法，不会被改写成「风」
  check('风书 + 水法术 → 保留水', JSON.stringify(L.skillElementsOf({ 属性标签: ['风'] }, { 属性标签: ['水'] })) === JSON.stringify(['水']))
  check('风书 + 金法术 → 保留金', JSON.stringify(L.skillElementsOf({ 属性标签: ['风'] }, { 属性标签: ['金'] })) === JSON.stringify(['金']))
  check('风书 + 火法术 → 改回风（火不是风的组成部分）', JSON.stringify(L.skillElementsOf({ 属性标签: ['风'] }, { 属性标签: ['火'] })) === JSON.stringify(['风']))

  // 复合功法的修速：取所需五行里最高的那一项（与通用功法同口径）
  const p = { 金: 20, 木: 0, 水: 50, 火: 0, 土: 0 }
  check('水50/金20 修风 → 取水 1.4（不是 1.2）', R.cultivationSpeedForTechnique(p, ['风']) === 1.4, String(R.cultivationSpeedForTechnique(p, ['风'])))
  check('同灵根修单水 → 也是 1.4', R.cultivationSpeedForTechnique(p, ['水']) === 1.4)
  check('灵根不全 → 0（不可修）', R.cultivationSpeedForTechnique({ 金: 20, 木: 0, 水: 0, 火: 0, 土: 0 }, ['风']) === 0)

  // 复合属性的「法术威力」也要能写、能显示（不能被当成非法目标丢掉）
  const T = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  const windPower = T.normalizeBonuses([{ 类型: '法术威力', 目标: '风', 数值: 8 }], '风')
  check('风法术威力保留目标', windPower.length === 1 && windPower[0].目标 === '风', JSON.stringify(windPower))
  check('文案写「风法术威力 +8%」', T.bonusText(windPower[0]) === '风法术威力 +8%', T.bonusText(windPower[0]))
}

// ============ R54：功法品级 = 物品那套八级品质，与修炼八境对齐 ============
console.log('\n[R54] 品级表：就是物品的八级品质')
{
  const T = await import('../.tmp-test/shared/data/techniqueTiers.js')
  check('正好八级', T.TECHNIQUE_TIERS.length === 8, String(T.TECHNIQUE_TIERS.length))
  check(
    '品级名与八级品质逐字一致',
    T.TECHNIQUE_TIERS.map((t) => t.key).join(',') === '常见,普通,精良,优秀,稀世,史诗,传说,神话',
    T.TECHNIQUE_TIERS.map((t) => t.key).join(',')
  )
  check(
    '八境按序排列',
    T.TECHNIQUE_TIERS.map((t) => t.境界).join('') === '练气筑基金丹元婴化神炼虚合体渡劫',
    T.TECHNIQUE_TIERS.map((t) => t.境界).join('')
  )
  check('序是 1~8', T.TECHNIQUE_TIERS.every((t, i) => t.序 === i + 1))
  check(
    '层数也顺次 2~9（含大成层）',
    T.TECHNIQUE_TIERS.map((t) => t.层数).join(',') === '2,3,4,5,6,7,8,9',
    T.TECHNIQUE_TIERS.map((t) => t.层数).join(',')
  )
  check(
    '槽位单调不减',
    T.TECHNIQUE_TIERS.every((t, i, a) => i === 0 || t.槽位 >= a[i - 1].槽位)
  )
  check('最低 1 槽、最高 3 槽', T.TECHNIQUE_TIERS[0].槽位 === 1 && T.TECHNIQUE_TIERS[7].槽位 === 3)
}

console.log('\n[R54] 层数 → 品级（唯一驱动）')
{
  const T = await import('../.tmp-test/shared/data/techniqueTiers.js')
  const want = ['常见', '普通', '精良', '优秀', '稀世', '史诗', '传说', '神话', '神话']
  for (let n = 2; n <= 10; n++) {
    const got = T.techniqueTierOfLayers(n)
    check(`${n} 层 → ${want[n - 2]}`, got.key === want[n - 2], got.key)
  }
  check('2 层封顶练气', T.techniqueTierOfLayers(2).境界 === '练气')
  check('4 层封顶金丹', T.techniqueTierOfLayers(4).境界 === '金丹')
  check('6 层封顶化神', T.techniqueTierOfLayers(6).境界 === '化神')
  check('9 层封顶渡劫', T.techniqueTierOfLayers(9).境界 === '渡劫')
  check('10 层也是神话（不越界）', T.techniqueTierOfLayers(10).key === '神话')
  check('0 层兜底到常见', T.techniqueTierOfLayers(0).key === '常见')
  check('乱传返回兜底、不抛错', T.techniqueTierOfLayers('abc').key === '精良')
}

console.log('\n[R54] 品级 → 槽位（1/1/2/2/2/2/3/3）')
{
  const T = await import('../.tmp-test/shared/data/techniqueTiers.js')
  check(
    '槽位序列 1,1,2,2,2,2,3,3',
    T.TECHNIQUE_TIERS.map((t) => t.槽位).join(',') === '1,1,2,2,2,2,3,3',
    T.TECHNIQUE_TIERS.map((t) => t.槽位).join(',')
  )
  // 与 techniqueBonus 的槽位表必须同源，不能各写一份
  const B = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  check(
    'SLOTS_BY_TIER 与品级表一致',
    T.TECHNIQUE_TIERS.every((t) => B.SLOTS_BY_TIER[t.key] === t.槽位)
  )
}

console.log('\n[R54] grade ↔ 品级（旧存档兜底通道）')
{
  const T = await import('../.tmp-test/shared/data/techniqueTiers.js')
  const g = { 0: '常见', 1: '常见', 2: '普通', 3: '精良', 4: '精良', 5: '优秀', 6: '稀世', 7: '稀世', 8: '史诗', 9: '传说', 10: '神话' }
  for (const k of Object.keys(g)) {
    const got = T.techniqueTierOfGrade(Number(k))
    check(`grade ${k} → ${g[k]}`, got.key === g[k], got.key)
  }
  check('grade 越界往上夹到神话', T.techniqueTierOfGrade(99).key === '神话')
  check('grade 越界往下夹到常见', T.techniqueTierOfGrade(-5).key === '常见')
  check('grade 非数兜底精良', T.techniqueTierOfGrade('x').key === '精良')

  // 闭环：品级 → grade → 品级，八档都不能漂
  for (const tier of T.TECHNIQUE_TIERS) {
    const g2 = T.gradeOfTier(tier)
    const back = T.techniqueTierOfGrade(g2)
    check(`${tier.key} → grade ${g2} → 回 ${tier.key}`, back.key === tier.key, back.key)
  }
}

console.log('\n[R54] 旧名 → 八级品质（别名映射）')
{
  const T = await import('../.tmp-test/shared/data/techniqueTiers.js')
  // 旧五档
  const old5 = { 残缺: '常见', 下品: '普通', 中品: '精良', 上品: '优秀', 极品: '神话' }
  for (const k of Object.keys(old5)) {
    const got = T.techniqueTierByName(k)
    check(`旧「${k}」→ ${old5[k]}`, got?.key === old5[k], got?.key)
  }
  // 曾经用过的八品名也认（那批数据不能落成「认不出」）
  const old8 = { 凡品: '常见', 黄品: '普通', 玄品: '精良', 地品: '优秀', 天品: '稀世', 圣品: '史诗', 仙品: '传说', 道品: '神话' }
  for (const k of Object.keys(old8)) {
    const got = T.techniqueTierByName(k)
    check(`旧八品「${k}」→ ${old8[k]}`, got?.key === old8[k], got?.key)
  }
  check('认不出返回 null', T.techniqueTierByName('超级无敌品') === null)
  check('空值返回 null', T.techniqueTierByName('') === null)
  check('带后缀的也认（「精良 · 可修至金丹」）', T.techniqueTierByName('精良 · 可修至金丹')?.key === '精良')
  // [R57] 「· 可修至金丹」已从品级文案里去掉（境界天花板改由功法描述那句模板承担）
  check('品级文案只给品级名', T.techniqueTierText(T.techniqueTierByName('精良')) === '精良', T.techniqueTierText(T.techniqueTierByName('精良')))
}

console.log('\n[R54] 一本书的品级：层数优先，品质名与 grade 只是兜底')
{
  const B = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  // 层数说了算：写着神话 / grade 10，但只有 4 层 → 精良
  const lie = { 名称: '大衍天功', 属性标签: ['火'], 品质: { quality: '神话', grade: 10 }, 总层数: 4 }
  check('神话 + 4 层 → 精良', B.techniqueTierOfBook(lie).key === '精良')
  check('书里的 grade 10 不再能给它 3 槽', B.bonusSlotCountOf(lie) === 2)
  check('额度也跟着降到 40%', B.bonusBudgetOf(lie) === 40, String(B.bonusBudgetOf(lie)))

  const eight = { 名称: '太上忘情经', 属性标签: ['水'], 品质: { quality: '常见', grade: 1 }, 总层数: 9 }
  check('常见 + 9 层 → 神话', B.techniqueTierOfBook(eight).key === '神话')
  check('它照样有 3 槽 60%', B.bonusSlotCountOf(eight) === 3 && B.bonusBudgetOf(eight) === 60)

  // 没有层数时才看 grade
  const noLayers = { 名称: '残卷', 品质: { quality: '普通', grade: 8 } }
  check('无层数 → 按 grade 8 折成史诗', B.techniqueTierOfBook(noLayers).key === '史诗')
  // 连 grade 都没有才看名字
  const nameOnly = { 名称: '残卷', 品阶: '稀世' }
  check('无层数无 grade → 按品级名', B.techniqueTierOfBook(nameOnly).key === '稀世')
  check('什么都没有 → 兜底精良', B.techniqueTierOfBook({ 名称: '无字天书' }).key === '精良')
}

console.log('\n[R54] 页面文案带品级')
{
  const A = await import('../.tmp-test/engine/rules/technique/techniqueBonusApply.js')
  const book = {
    名称: '青木长生诀', 属性标签: ['木'], 品质: { quality: '精良', grade: 4 }, 总层数: 4,
    层级: [1, 2, 3].map((i) => ({ 层: i, 加成: [{ 类型: '血量上限', 数值: 6 }] })),
  }
  const u = A.techniqueSlotUsageOf(book, 4)
  check('槽位对象带品级', u.品级 === '精良', String(u.品级))
  check('槽位对象带境界', u.境界 === '金丹', String(u.境界))
  check('槽位对象带成品文案', u.品级文案 === '精良', String(u.品级文案))
  check('默认文案把品级放最前', /^精良 · 属性/.test(A.slotUsageText(u)), A.slotUsageText(u))
  check(
    '页面用 withTier:false 时只讲槽位',
    /^属性 .* 项 · 额度/.test(A.slotUsageText(u, { withTier: false })),
    A.slotUsageText(u, { withTier: false })
  )
  const bare = { 名称: '无加成功', 属性标签: ['木'], 品质: { quality: '精良', grade: 4 }, 总层数: 4, 层级: [{ 层: 1, 加成: [] }] }
  check(
    '没有加成时也报品级',
    /^精良 · 属性/.test(A.slotUsageText(A.techniqueSlotUsageOf(bare, 1))),
    A.slotUsageText(A.techniqueSlotUsageOf(bare, 1))
  )
}

// dataRepair 依赖整条存档迁移链，测试链没编它（见 tsconfig.test-utils.json 的 files），
// 所以这里只校验「修复该写入什么值」；真正的改写行为由 .preview/_verify-r54.mjs 在实机存档上验。
console.log('\n[R54] 存档修复目标值：品质必须跟着层数走')
{
  const T = await import('../.tmp-test/shared/data/techniqueTiers.js')
  const cases = [
    [4, '精良', 4],
    [6, '稀世', 6],
    [9, '神话', 10],
  ]
  for (const [layers, key, grade] of cases) {
    const tier = T.techniqueTierOfLayers(layers)
    check(`${layers} 层 → ${key}`, tier.key === key, tier.key)
    check(`${layers} 层的 grade 该写 ${grade}`, T.gradeOfTier(tier) === grade, String(T.gradeOfTier(tier)))
  }
  // 旧档里「神话 + 4 层」这种矛盾组合，修复后会落在精良 / grade 4
  check('神话 + 4 层 → 修成精良', T.techniqueTierOfLayers(4).key === '精良')
  check('不会再出现「神话品、却只修到金丹」', T.techniqueTierOfLayers(4).境界 === '金丹')
}

// ============ R55：最小引气入体年龄 6 岁 ============
console.log('\n[R55] 最小引气入体年龄')
{
  const C = await import('../.tmp-test/shared/constants/cultivationRequirement.js')
  check('常量是 6 岁', C.MIN_QI_SENSE_AGE === 6, String(C.MIN_QI_SENSE_AGE))

  check('5 岁不能引气入体', C.canSenseQiAt(5) === false)
  check('0 岁不能引气入体', C.canSenseQiAt(0) === false)
  check('5.9 岁不能引气入体', C.canSenseQiAt(5.9) === false)
  check('正好 6 岁可以', C.canSenseQiAt(6) === true)
  check('6.0 岁可以', C.canSenseQiAt(6.0) === true)
  check('10 岁可以', C.canSenseQiAt(10) === true)
  check('80 岁可以', C.canSenseQiAt(80) === true)

  // 年龄读不到时一律放过：不能因为字段缺失就把老角色打回凡人
  check('undefined 放过', C.canSenseQiAt(undefined) === true)
  check('null 放过', C.canSenseQiAt(null) === true)
  check('空串放过', C.canSenseQiAt('') === true)
  check('非数放过', C.canSenseQiAt('abc') === true)
  check('数字字符串照常判定（"5"）', C.canSenseQiAt('5') === false)
  check('数字字符串照常判定（"6"）', C.canSenseQiAt('6') === true)

  // 文案要点出岁数与原因，不能只写「不行」
  const hint = C.tooYoungHint(4)
  check('提示写清岁数', /4 岁/.test(hint), hint)
  check('提示写清「六岁」这条线', /六岁/.test(hint), hint)
  check('提示写清伤根基的后果', /根基/.test(hint), hint)
}

// ============ R56/R65：第一层占 30% + 描述模板句 + 加什么显示什么 ============
console.log('\n[R65] 逐层分配：第一层吃 30%，其余平分 70%')
{
  const K = await import('../.tmp-test/engine/rules/technique/techniqueCurve.js')
  check('第一层占比是 0.3', K.FIRST_LAYER_SHARE === 0.3, String(K.FIRST_LAYER_SHARE))

  check('4 层 20% → 6/4.6/4.6/4.8', K.firstLayerHeavyCurve(20, 4).join('/') === '6/4.6/4.6/4.8', K.firstLayerHeavyCurve(20, 4).join('/'))
  check('6 层 20% → 6/2.8×5', K.firstLayerHeavyCurve(20, 6).join('/') === '6/2.8/2.8/2.8/2.8/2.8', K.firstLayerHeavyCurve(20, 6).join('/'))
  check(
    '10 层 20% → 6 + 1.5×8 + 2',
    K.firstLayerHeavyCurve(20, 10).join('/') === '6/1.5/1.5/1.5/1.5/1.5/1.5/1.5/1.5/2',
    K.firstLayerHeavyCurve(20, 10).join('/')
  )
  check('1 层全给第一层', K.firstLayerHeavyCurve(20, 1).join('/') === '20', K.firstLayerHeavyCurve(20, 1).join('/'))
  check('总量为 0 时全是 0', K.firstLayerHeavyCurve(0, 3).join('/') === '0/0/0')

  // 总量守恒：除不尽时零头补给最后一层，不能出现 19.9
  for (const [total, n] of [[20, 3], [13, 3], [10, 4], [7, 5], [18, 7], [20, 9]]) {
    const curve = K.firstLayerHeavyCurve(total, n)
    const sum = Math.round(curve.reduce((a, b) => a + b, 0) * 10) / 10
    check(`${n} 层分 ${total}% 总量守恒`, sum === total, `${curve.join('/')} = ${sum}`)
    check(`${n} 层分 ${total}% 第一层是三成`, Math.abs(curve[0] - Math.round(total * 0.3 * 10) / 10) < 0.11, curve.join('/'))
  }

  // 累计：修到第 N 层拿前 N 层之和
  const c4 = K.firstLayerHeavyCurve(20, 4)
  check('累计第 1 层 6', K.cumulativeOfCurve(c4, 1) === 6)
  check('累计第 2 层 10.6', K.cumulativeOfCurve(c4, 2) === 10.6)
  check('累计第 4 层顶满 20', K.cumulativeOfCurve(c4, 4) === 20)
  check('越界不崩', K.cumulativeOfCurve(c4, 99) === 20 && K.cumulativeOfCurve(c4, 0) === 0)
}

console.log('\n[R65] 修炼速度也按 30/70 摊')
{
  const L = await import('../.tmp-test/engine/rules/technique/techniqueLayers.js')
  // 4 层、前 3 条各写 20%：逐层原始值合计 60 → 夹到 20 再摊 4 份
  const book = { 名称: '烈阳心法', 总层数: 4, 层级: [{ 层: 1, 修炼速度加成: 20 }, { 层: 2, 修炼速度加成: 20 }, { 层: 3, 修炼速度加成: 20 }] }
  check('本层增量第 1 层 6', L.speedGainAtLayer(book, 1) === 6, String(L.speedGainAtLayer(book, 1)))
  check('本层增量第 2 层 4.6', L.speedGainAtLayer(book, 2) === 4.6, String(L.speedGainAtLayer(book, 2)))
  check('本层增量第 3 层 4.6', L.speedGainAtLayer(book, 3) === 4.6, String(L.speedGainAtLayer(book, 3)))
  check('累计到第 1 层就是 6', L.speedBonusAtLayer(book, 1) === 6)
  check('累计到第 2 层 10.6', L.speedBonusAtLayer(book, 2) === 10.6)
  check('累计到顶 20', L.speedBonusAtLayer(book, 4) === 20)
  check('本层增量之和 = 累计封顶值', 6 + 4.6 + 4.6 + 4.8 === L.speedBonusAtLayer(book, 4))

  // 一点速度都不给的书：每层都是 0（页面就不渲染任何 chip）
  const none = { 名称: '落霞刀谱', 总层数: 3, 层级: [{ 层: 1 }, { 层: 2 }, { 层: 3 }] }
  check('没写速度的书每层都是 0', [1, 2, 3].every((n) => L.speedGainAtLayer(none, n) === 0))
}

console.log('\n[R56] 属性加成同样第一层吃六成')
{
  const B = await import('../.tmp-test/engine/rules/technique/techniqueBonus.js')
  // 3 层，火威力 4+6+8 = 18 → 10.8 / 3.6 / 3.6
  const book = {
    名称: '烈阳心法', 属性标签: ['火'], 总层数: 4,
    层级: [
      { 层: 1, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 4 }] },
      { 层: 2, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 6 }] },
      { 层: 3, 加成: [{ 类型: '法术威力', 目标: '火', 数值: 8 }] },
    ],
  }
  const table = B.normalizeBookBonuses(book)
  check('第 1 层 5.4', table.get(1)[0].数值 === 5.4, JSON.stringify(table.get(1)))
  check('第 2 层 4.2', table.get(2)[0].数值 === 4.2)
  check('第 3 层 4.2', table.get(3)[0].数值 === 4.2)
  check('第 4 层（大成）4.2', table.get(4)[0].数值 === 4.2, JSON.stringify(table.get(4)))
  check('总量不变（18）', Math.round((table.get(1)[0].数值 + table.get(2)[0].数值 + table.get(3)[0].数值 + table.get(4)[0].数值) * 10) / 10 === 18)

  const at2 = B.bonusesAtLayer(book, 2)
  check('第 2 层累计 9.6', at2[0].数值 === 9.6, JSON.stringify(at2))
  check('第 1 层累计 5.4', B.bonusesAtLayer(book, 1)[0].数值 === 5.4)
}

console.log('\n[R56] 功法描述是模板句（品级不进描述）')
{
  const D = await import('../.tmp-test/engine/rules/technique/techniqueDesc.js')
  const 风书 = { 名称: '御风诀', 属性标签: ['风'], 总层数: 4 }
  check(
    '随手写的书也能拼出标准句',
    D.techniqueDescOf(风书) === '此法为风属性功法，可修炼至金丹期，需身具金灵根和水灵根者方可修炼。',
    D.techniqueDescOf(风书)
  )

  check(
    '单灵根只写一样',
    D.techniqueDescOf({ 属性标签: ['火'], 总层数: 4 }) === '此法为火属性功法，可修炼至金丹期，需身具火灵根者方可修炼。',
    D.techniqueDescOf({ 属性标签: ['火'], 总层数: 4 })
  )
  check(
    '三灵根用「甲、乙和丙」',
    D.techniqueDescOf({ 属性标签: ['水', '金', '火'], 总层数: 6 }) ===
      '此法为金、水、火属性功法，可修炼至化神期，需身具金灵根、水灵根和火灵根者方可修炼。',
    D.techniqueDescOf({ 属性标签: ['水', '金', '火'], 总层数: 6 })
  )
  check(
    '通用功法不挑灵根',
    D.techniqueDescOf({ 通用: true, 总层数: 4 }) === '此法不分属性，可修炼至金丹期，凡入道者皆可修炼。',
    D.techniqueDescOf({ 通用: true, 总层数: 4 })
  )
  check(
    '境界跟着层数走（9 层→渡劫）',
    D.techniqueDescOf({ 属性标签: ['雷'], 总层数: 9 }).includes('可修炼至渡劫期'),
    D.techniqueDescOf({ 属性标签: ['雷'], 总层数: 9 })
  )

  // 描述里绝不能出现品级字眼：品级另有展示位置
  const 全部品级 = ['常见', '普通', '精良', '优秀', '稀世', '史诗', '传说', '神话', '上品', '中品', '下品', '极品']
  for (let n = 2; n <= 10; n++) {
    const text = D.techniqueDescOf({ 属性标签: ['水'], 总层数: n })
    check(`${n} 层书的描述不带品级`, !全部品级.some((q) => text.includes(q)), text)
  }

  // 风味注：复述品级/属性/灵根/境界的整句丢掉，只留真风味
  const 混写 = {
    属性标签: ['风'], 总层数: 4,
    描述: '此乃上品功法，可修至金丹。剑光如虹，一气呵成。非金水灵根者不可修。',
  }
  check('风味注只剩真风味', D.techniqueFlavorOf(混写) === '剑光如虹，一气呵成。', D.techniqueFlavorOf(混写))
  check(
    '纯风味原样保留',
    D.techniqueFlavorOf({ 属性标签: ['风'], 总层数: 4, 描述: '青岚山一脉单传，御风而行。' }) === '青岚山一脉单传，御风而行。'
  )
  check('复述到只剩空 → 不给第二行', D.techniqueFlavorOf({ 属性标签: ['风'], 总层数: 3, 描述: '上品功法，需金水灵根。' }) === '')
  check('没写描述就没有风味注', D.techniqueFlavorOf({ 属性标签: ['风'], 总层数: 3 }) === '')

  check('背包里功法认得出', D.isTechniqueItem({ 类型: '功法' }) === true)
  check('别的物品不套模板句', D.isTechniqueItem({ 类型: '丹药' }) === false)
}


// ============ R57：寿元阶梯 + 个人底子 + 硬天花板 ============
console.log('\n[R57] 寿元阶梯：理论上限与突破增量')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')
  const R = await import('../.tmp-test/shared/constants/realmProgression.js')

  const want = { 凡人: 150, 练气: 200, 筑基: 300, 金丹: 500, 元婴: 900, 化神: 1700, 炼虚: 3300, 合体: 6500, 渡劫: 12900 }
  for (const [realm, cap] of Object.entries(want)) {
    check(`${realm} 理论上限 ${cap}`, L.lifespanOf(realm) === cap, String(L.lifespanOf(realm)))
    check(`${realm} 与境界表同源`, R.realmMetaOf(realm).寿命 === cap, String(R.realmMetaOf(realm).寿命))
  }

  // 增量：每一跳都翻倍
  const gains = { 练气: 50, 筑基: 100, 金丹: 200, 元婴: 400, 化神: 800, 炼虚: 1600, 合体: 3200, 渡劫: 6400 }
  for (const [realm, g] of Object.entries(gains)) {
    check(`${realm} 突破加 ${g}`, L.REALM_LIFESPAN_GAIN[realm] === g, String(L.REALM_LIFESPAN_GAIN[realm]))
  }

  // 累计加成（相对凡人）
  const bonus = { 凡人: 0, 练气: 50, 筑基: 150, 金丹: 350, 元婴: 750, 化神: 1550, 炼虚: 3150, 合体: 6350, 渡劫: 12750 }
  for (const [realm, b] of Object.entries(bonus)) {
    check(`${realm} 累计加成 ${b}`, L.lifespanBonusOf(realm) === b, String(L.lifespanBonusOf(realm)))
  }

  check('凡人→练气 加 50', L.lifespanGainOf('凡人', '练气') === 50)
  check('练气→筑基 加 100', L.lifespanGainOf('练气', '筑基') === 100)
  check('凡人直接到筑基 加 150', L.lifespanGainOf('凡人', '筑基') === 150)
  check('认不出的境界按凡人', L.lifespanGainOf('凡人', '瞎写的') === 0)
}

console.log('\n[R57] 玩家给的例子：凡人实际 102 岁 → 练气 152')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')
  check('102 + 50 = 152', L.lifespanAfterBreakthrough(102, '凡人', '练气') === 152, String(L.lifespanAfterBreakthrough(102, '凡人', '练气')))
  check('再进筑基 152 + 100 = 252', L.lifespanAfterBreakthrough(152, '练气', '筑基') === 252)
  check('一路走到渡劫 = 102 + 12750', L.lifespanAfterBreakthrough(12852 - 6400, '合体', '渡劫') === 12852, String(L.lifespanAfterBreakthrough(6452, '合体', '渡劫')))
  check('上限缺失时按该境理论值起算', L.lifespanAfterBreakthrough(undefined, '凡人', '练气') === L.lifespanAfterBreakthrough(L.lifespanOf('凡人'), '凡人', '练气'))
  check('底子 150 的人进练气就是 200', L.lifespanAfterBreakthrough(150, '凡人', '练气') === 200)
}

console.log('\n[R57] 初始寿元 80~150 随机')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')
  check('区间下限 80', L.MORTAL_LIFESPAN_MIN === 80, String(L.MORTAL_LIFESPAN_MIN))
  check('区间上限 = 理论上限 150', L.MORTAL_LIFESPAN_MAX === 150 && L.MORTAL_LIFESPAN === 150)

  const rolls = Array.from({ length: 300 }, () => L.randomMortalLifespan())
  check('都落在 80~150', rolls.every((v) => Number.isInteger(v) && v >= 80 && v <= 150), JSON.stringify(rolls.slice(0, 10)))
  check('确实是随机的（不止一个值）', new Set(rolls).size > 5, String(new Set(rolls).size))

  // 迁移用：同一种子永远同一个数，且也在区间内
  // 种子只放虚构样本，绝不放任何真实人名
  const seed = '测试甲|2000-01-01'
  const a = L.stableMortalLifespan(seed)
  const b = L.stableMortalLifespan(seed)
  check('稳定随机可复现', a === b, `${a}/${b}`)
  check('稳定随机也在 80~150', a >= 80 && a <= 150, String(a))
  check('不同人给不同的数', L.stableMortalLifespan('甲') !== L.stableMortalLifespan('乙'))
}

console.log('\n[R57] 理论上限是硬天花板（吃再多药也越不过）')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')

  // 底子 100 的人进练气：自然 150，吃延寿丹 +30 到 180（没超 200，算数）
  check('丹药加成能顶上去（150→180）', L.effectiveLifespan(180, '练气') === 180, String(L.effectiveLifespan(180, '练气')))
  // 再吃 +100 想顶到 250 → 被 200 夹住
  check('顶不过练气理论上限 200', L.effectiveLifespan(250, '练气') === 200, String(L.effectiveLifespan(250, '练气')))
  check('写飞 5000 也只按 200', L.effectiveLifespan(5000, '练气') === 200)
  check('渡劫天花板 12900', L.effectiveLifespan(99999, '渡劫') === 12900)
  check('折寿保留（200→120）', L.effectiveLifespan(120, '练气') === 120)
  check('存档缺失按理论值', L.effectiveLifespan(undefined, '金丹') === 500)

  // lifespanCapOf：读存档上限，再套天花板
  const 现代人 = { 境界: { 名称: '金丹' }, 寿命: { 当前: 40, 上限: 450, 凡人基准: 100 } }
  check('底子 100 金丹 = 450', L.lifespanCapOf(现代人) === 450, String(L.lifespanCapOf(现代人)))
  const 吃药狂 = { 境界: { 名称: '金丹' }, 寿命: { 当前: 40, 上限: 8000, 凡人基准: 100 } }
  check('吃成 8000 也只给 500', L.lifespanCapOf(吃药狂) === 500, String(L.lifespanCapOf(吃药狂)))
  const 老档 = { 境界: { 名称: '金丹' }, 寿命: { 当前: 40, 上限: 450 } }
  check('没有凡人基准按理论上限读', L.lifespanCapOf(老档) === 450)
  check('凡人基准缺字段时兜底 150', L.mortalBaseLifespanOf({ 寿命: {} }) === 150)

  // 同一境界，底子不同 → 自然上限不同，但天花板相同
  const 弱 = { 境界: { 名称: '元婴' }, 寿命: { 上限: 80 + 750, 凡人基准: 80 } }
  const 强 = { 境界: { 名称: '元婴' }, 寿命: { 上限: 150 + 750, 凡人基准: 150 } }
  check('底子 80 → 元婴 830', L.lifespanCapOf(弱) === 830, String(L.lifespanCapOf(弱)))
  check('底子 150 → 元婴 900', L.lifespanCapOf(强) === 900, String(L.lifespanCapOf(强)))
  check('两条线封顶在同一处（900）', L.lifespanOf('元婴') === L.lifespanCapOf(强))
}

console.log('\n[R57] 旧档迁移：旧绝对值 → 新算式，折寿差额带过来')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')
  check('旧表凡人 80', L.legacyLifespanOf('凡人') === 80)
  check('旧表筑基 126', L.legacyLifespanOf('筑基') === 126)
  check('旧表渡劫 6000', L.legacyLifespanOf('渡劫') === 6000)
  check('认不出按凡人 80', L.legacyLifespanOf('瞎写') === 80)
  // 旧档「筑基 126」：反推基准 126-150<0 → 走稳定随机，新上限 = 基准+150
  const base = L.stableMortalLifespan('测试|1')
  check('反推不出时按稳定随机给底子', base >= 80 && base <= 150)
}

console.log('\n[R60] NPC 寿元与玩家同一套：底子 80~150 + 境界加成，封顶理论值')
{
  const L = await import('../.tmp-test/shared/constants/lifespan.js')
  const S = await import('../.tmp-test/engine/rules/character/characterStats.js')
  const 出生 = { 年: 1000, 月: 1, 日: 1 }
  const 金丹npc = { 名字: '测试甲', 出生日期: 出生, 境界: { 名称: '金丹', 阶段: '初期' }, 属性: {} }
  const base = L.npcMortalBaseOf(金丹npc)
  check('无字段时底子落在 80~150', base >= 80 && base <= 150, String(base))
  check('同一个 NPC 每次同一个底子', L.npcMortalBaseOf(金丹npc) === base)
  check('金丹无上限 = 底子 + 350', L.npcLifespanCapOf(金丹npc) === base + 350, String(L.npcLifespanCapOf(金丹npc)))

  // 挑一个底子不足 150 的，证明上限确实低于理论值 500（以前的兜底就是 500）
  let 低底子 = null
  for (const nm of ['测试甲', '测试乙', '测试丙', '测试丁', '测试戊']) {
    const n = { 名字: nm, 出生日期: 出生, 境界: { 名称: '金丹' }, 属性: {} }
    if (L.npcMortalBaseOf(n) < 150) { 低底子 = { n, b: L.npcMortalBaseOf(n) }; break }
  }
  check('底子不足 150 时上限低于 500', !!低底子 && L.npcLifespanCapOf(低底子.n) === 低底子.b + 350 && L.npcLifespanCapOf(低底子.n) < 500, 低底子 ? String(L.npcLifespanCapOf(低底子.n)) : '五个名字底子都是150')

  const 写飞 = { ...金丹npc, 属性: { 寿元上限: 5000, 寿元基准: 100 } }
  check('写飞 5000 夹到 500', L.npcLifespanCapOf(写飞) === 500, String(L.npcLifespanCapOf(写飞)))
  const 折寿 = { ...金丹npc, 属性: { 寿元上限: 200, 寿元基准: 100 } }
  check('折寿到 200 不往上抬', L.npcLifespanCapOf(折寿) === 200, String(L.npcLifespanCapOf(折寿)))
  const 筑基 = { ...金丹npc, 境界: { 名称: '筑基' }, 属性: { 寿元上限: 280 } }
  check('筑基 280 原样保留', L.npcLifespanCapOf(筑基) === 280, String(L.npcLifespanCapOf(筑基)))

  const 同底子 = { ...金丹npc, 属性: { 寿元基准: 100 } }
  check('底子 100 的金丹 NPC = 450（与玩家同解）', L.npcLifespanCapOf(同底子) === 450, String(L.npcLifespanCapOf(同底子)))
  check('玩家底子 100 金丹也是 450', L.lifespanCapOf({ 境界: { 名称: '金丹' }, 寿命: { 上限: 450, 凡人基准: 100 } }) === 450)

  check('NPC 面板九项与 cap 一致', S.npcStatsOf(同底子).寿命 === 450, String(S.npcStatsOf(同底子).寿命))
  check('缺字段的 NPC 面板不再是 500', S.npcStatsOf(金丹npc).寿命 === base + 350, String(S.npcStatsOf(金丹npc).寿命))
  check('凡人 NPC 底子照旧 80~150', (() => {
    const cap = L.npcLifespanCapOf({ 名字: '测试丙', 境界: { 名称: '凡人' }, 属性: {} })
    return cap >= 80 && cap <= 150
  })())
  check('认不出境界按凡人算', (() => {
    const cap = L.npcLifespanCapOf({ 名字: '测试丁', 境界: { 名称: '瞎写' }, 属性: {} })
    return cap >= 80 && cap <= 150
  })())
}

console.log('\n[R61] 装备 17 槽：部位推断、双标签、增幅汇总、旧档迁移、NPC 整装')
{
  const E = await import('../.tmp-test/shared/constants/equipmentSlots.js')
  const C = await import('../.tmp-test/shared/constants/charmClothing.js')
  const S = await import('../.tmp-test/engine/rules/character/characterStats.js')
  const K = await import('../.tmp-test/engine/rules/technique/cultivationSpeedCalculator.js')

  const 血玉戒 = {
    物品ID: 'e1', 名称: '血玉戒', 类型: '装备', 数量: 1,
    类别标签: ['法宝', '装饰'], 装备部位: ['左指'],
    法宝增幅: { 修炼速度: 2 }, 装饰增幅: { 魅力加算: 0.1 },
  }
  const 凶恶面具 = {
    物品ID: 'e2', 名称: '凶恶面具', 类型: '装备', 数量: 1,
    类别标签: ['装饰'], 装备部位: ['面部'],
    装饰增幅: { 防御值: 10, 魅力加算: -0.8 },
  }
  const 飞剑 = {
    物品ID: 'e3', 名称: '青锋飞剑', 类型: '装备', 数量: 1,
    类别标签: ['法宝'], 装备部位: ['法宝2'], 法宝增幅: { 防御值: 5 },
  }
  const 粗布衣 = { 物品ID: 'e4', 名称: '粗布衣', 类型: '装备', 数量: 1 }
  const 手套 = { 物品ID: 'e5', 名称: '皮手套', 类型: '装备', 数量: 1 }
  const 内衣 = {
    物品ID: 'e6', 名称: '黑丝镂空蕾丝内衣', 类型: '装备', 数量: 1,
    装备部位: ['上身内'], 装饰增幅: { 魅力乘算: 0.05 },
  }

  check('17 个槽', E.EQUIP_SLOTS.length === 17, String(E.EQUIP_SLOTS.length))
  check('耳坠进耳环格', E.slotOfItem({ 名称: '白玉耳坠' }) === '耳环', String(E.slotOfItem({ 名称: '白玉耳坠' })))
  check('耳环只有一个格', E.EQUIP_SLOT_KEYS.filter((k) => k === '耳环').length === 1)
  check('外套单开一格', E.EQUIP_SLOT_KEYS.includes('外套') && E.slotOfItem({ 名称: '玄色披风' }) === '外套', String(E.slotOfItem({ 名称: '玄色披风' })))
  check('兜帽也进外套格', E.slotOfItem({ 名称: '灰兜帽' }) === '外套', String(E.slotOfItem({ 名称: '灰兜帽' })))
  check('普通外衣仍在上衣格', E.slotOfItem({ 名称: '皮夹克' }) === '上身外', String(E.slotOfItem({ 名称: '皮夹克' })))
  check('显式部位优先（左指）', E.slotOfItem(血玉戒) === '左指', E.slotOfItem(血玉戒))
  check('双标签都认', E.itemTagsOf(血玉戒).includes('法宝') && E.itemTagsOf(血玉戒).includes('装饰'))
  check('面具在面部', E.slotOfItem(凶恶面具) === '面部', E.slotOfItem(凶恶面具))
  check('没写部位按名称猜（粗布衣→上身外）', E.slotOfItem(粗布衣) === '上身外', E.slotOfItem(粗布衣))
  check('手套默认左手', E.slotOfItem(手套) === '左手', E.slotOfItem(手套))
  check('左右手可互换', E.canPlaceAt(手套, '右手') === true)
  check('法宝进得了法宝栏', E.canPlaceAt(飞剑, '法宝1') === true)
  check('只有法宝标签的进不了身体槽', E.canPlaceAt(飞剑, '头部') === false)
  check('双标签的戒指能戴在指上', E.canPlaceAt(血玉戒, '左指') === true)
  check('「上身（外）」这种写法收敛到 上身外', E.normalizeSlotKey('上身（外）') === '上身外')

  const 背包 = { 物品: { e1: 血玉戒, e2: 凶恶面具, e3: 飞剑, e4: 粗布衣, e5: 手套, e6: 内衣 } }
  const 装备 = { 左指: 'e1', 面部: 'e2', 法宝2: 'e3' }
  const agg = E.equipmentAggregate(装备, 背包)
  check('修炼速度合计 2', agg.修炼速度 === 2, String(agg.修炼速度))
  check('防御值合计 15（面具 10 + 飞剑 5）', agg.防御值 === 15, String(agg.防御值))
  check('饰品魅力 0.1 + (-0.8) = -0.7', agg.魅力加算 === -0.7, String(agg.魅力加算))
  check('已装备 3 件', E.equippedCountOf(装备) === 3, String(E.equippedCountOf(装备)))

  const 堆速度 = { 法宝1: 'e1', 法宝2: 'e1', 法宝3: 'e1', 头部: 'e1' }
  const aggFast = E.equipmentAggregate(堆速度, { 物品: { e1: { ...血玉戒, 法宝增幅: { 修炼速度: 40 } } } })
  check('修炼速度封顶 30%', aggFast.修炼速度 === 30, String(aggFast.修炼速度))

  // 旧档：装备1-6 六个匿名槽按部位落位
  const 迁移 = E.normalizeEquipmentSlots({ 装备1: 'e4', 装备2: 'e1' }, 背包)
  check('旧档 粗布衣 → 上身外', 迁移.slots.上身外 === 'e4', String(迁移.slots.上身外))
  check('旧档 血玉戒 → 左指', 迁移.slots.左指 === 'e1', String(迁移.slots.左指))
  check('旧槽名不再保留', 迁移.slots.装备1 === undefined)
  check('迁移后正好 17 个键', Object.keys(迁移.slots).length === 17, String(Object.keys(迁移.slots).length))
  check('迁移会标记 changed', 迁移.changed === true)

  // 满了才换：法宝栏三个都占着时落在第一个
  const 满法宝 = { 法宝1: 'e3', 法宝2: 'e3', 法宝3: 'e3' }
  const pick = E.pickSlotFor(飞剑, 满法宝)
  check('写明了法宝二的飞剑，满了也换法宝二', pick.slot === '法宝2', String(pick.slot))
  check('换下的那件报出来', pick.replacedId === 'e3')
  const 宝珠 = { 物品ID: 'e7', 名称: '青玉宝珠', 类型: '装备', 数量: 1, 类别标签: ['法宝'] }
  check('没写部位的法宝落法宝一', E.pickSlotFor(宝珠, 满法宝).slot === '法宝1', String(E.pickSlotFor(宝珠, 满法宝).slot))
  check('法宝栏有空位时先占空位', E.pickSlotFor(宝珠, { 法宝2: 'e3' }).slot === '法宝1', String(E.pickSlotFor(宝珠, { 法宝2: 'e3' }).slot))
  const pick2 = E.pickSlotFor(凶恶面具, 满法宝, '面部')
  check('点了哪格就放哪格', pick2.slot === '面部' && pick2.replacedId === '')

  // 增幅写成文案
  const lines = E.equipmentBonusLines(凶恶面具)
  check('面具文案有防御 +10', lines.includes('防御 +10'), JSON.stringify(lines))
  check('面具文案有魅力 -0.8', lines.includes('魅力 -0.8'), JSON.stringify(lines))
  check('戒指文案有修炼速度 +2%', E.equipmentBonusLines(血玉戒).includes('修炼速度 +2%'), JSON.stringify(E.equipmentBonusLines(血玉戒)))

  // 结算：防御并进九项
  const npc = {
    名字: '测试甲', 境界: { 名称: '凡人' },
    先天八司: { 气血: 10, 体魄: 10, 灵性: 10, 精神: 10, 身法: 10, 悟性: 10, 气运: 10, 魅力: 10 },
    后天八司: {},
    属性: {},
    装备: { 面部: 'e2' },
    背包: { 物品: { e2: 凶恶面具 } },
  }
  const st = S.npcStatsOf(npc)
  check('体魄10 的防御 20，戴面具 +10 = 30', st.防御 === 30, String(st.防御))
  check('减伤不跟着涨', st.减伤 === S.npcStatsOf({ ...npc, 装备: {}, 背包: { 物品: {} } }).减伤)

  // 结算：魅力（饰品加算）
  check('饰品 +0.1 顶到 10.1', C.charmFinalOf({ 先天: 10, 境界: '凡人', 后天: 0, 饰品: 0.1 }) === 10.1)
  check('饰品再高也只算 ±2', C.charmFinalOf({ 先天: 10, 境界: '凡人', 饰品: 9 }) === 12)

  // 外套格：披风算外套类，走「外套加算」那条路
  const 披风 = { 物品ID: 'e8', 名称: '玄色披风', 类型: '装备', 数量: 1, 装备部位: ['外套'], 装饰增幅: { 魅力加算: 0.8 } }
  const cape = C.computeCharmClothingBonus({ 外套: 'e8' }, { 物品: { e8: 披风 } })
  check('披风按外套加算 +0.8', Math.abs(cape.加算 - 0.8) < 1e-9 && cape.来源 === '外套', JSON.stringify(cape))

  // 结算：服饰魅力乘算写在 装饰增幅 里也认
  const cloth = C.computeCharmClothingBonus({ 上身内: 'e6' }, { 物品: { e6: 内衣 } })
  check('内衣乘算 5%', Math.abs(cloth.乘算 - 0.05) < 1e-9 && cloth.来源 === '内衣', JSON.stringify(cloth))

  // 结算：修炼速度单列一个因子
  const gain = K.calculateCultivationGain({ 悟性: 10, 装备加成: 2 })
  check('装备 +2% → 系数 1.02', gain.装备系数 === 1.02, String(gain.装备系数))
  check('修为获取 1.02/日', gain.修为获取 === 1.02, String(gain.修为获取))
  check('系数封顶 1.30', K.equipmentFactor(90) === 1.3, String(K.equipmentFactor(90)))

  // ── 替 NPC 整装 ──
  // 好感 ≥ 90 才出手；改动落在 NPC 自己的 装备/背包 上，不碰后天八司。
  const N = await import('../.tmp-test/engine/rules/item/npcEquipment.js')
  const 关系 = {
    甲: { 名字: '测试甲', 好感度: 95, 装备: {}, 背包: { 物品: { e1: { ...血玉戒 }, e3: { ...飞剑 } } } },
    乙: { 名字: '测试乙', 好感度: 90, 装备: {}, 背包: { 物品: {} } },
    丙: { 名字: '测试丙', 好感度: 89, 装备: {}, 背包: { 物品: {} } },
    丁: { 名字: '测试丁', 装备: {}, 背包: { 物品: {} } },
  }
  const 名单 = N.npcEquipTargets(关系)
  check('只列好感 ≥ 90 的人', 名单.map((t) => t.id).join(',') === '甲,乙', 名单.map((t) => t.id).join(','))
  check('门槛常量是 90', N.NPC_EQUIP_FAVOR === 90)

  const 甲 = 关系.甲
  const 装戒 = N.npcEquip(甲, 甲.背包.物品.e1, '左指')
  check('替 NPC 把戒指戴在左指', 装戒.ok && 甲.装备.左指 === 'e1', JSON.stringify(装戒))
  check('NPC 背包里标了已装备', 甲.背包.物品.e1.已装备 === true)
  check('NPC 装备栏写满 17 个键', Object.keys(甲.装备).length === 17, String(Object.keys(甲.装备).length))
  check('同一件装第二次要拦', N.npcEquip(甲, 甲.背包.物品.e1).ok === false)

  const 装剑 = N.npcEquip(甲, 甲.背包.物品.e3)
  check('没点格子时飞剑自己找法宝栏', 装剑.ok && 装剑.slot === '法宝2', String(装剑.slot))

  const 甲属性 = { ...甲, 境界: { 名称: '凡人' }, 先天八司: { 体魄: 10 }, 后天八司: {}, 属性: {} }
  check('替 NPC 穿上后九项防御跟着涨', S.npcStatsOf(甲属性).防御 === 25, String(S.npcStatsOf(甲属性).防御))
  check('整装不写后天八司', 甲.后天八司 === undefined)

  const 卸戒 = N.npcUnequip(甲, 'e1')
  check('卸下后格子清空', 卸戒.ok && 甲.装备.左指 === null, String(甲.装备.左指))
  check('卸下后不再标已装备', 甲.背包.物品.e1.已装备 === false)
  check('没穿的东西卸不下来', N.npcUnequip(甲, 'e1').ok === false)

  // ── 部位简图 ──
  // 图是画好的 png，这里只验口径：哪个槽出哪张，不碰图片本身。
  const G = await import('../.tmp-test/shared/constants/itemGlyphs.js')
  check('左右指共用一张指环', G.glyphKeyOfSlot('左指') === '指' && G.glyphKeyOfSlot('右指') === '指')
  check('左右手各用各的护腕', G.glyphKeyOfSlot('左手') === '左手' && G.glyphKeyOfSlot('右手') === '右手')
  check('法宝栏出剑', G.glyphKeyOfSlot('法宝1') === '法宝' && G.glyphKeyOfSlot('法宝3') === '法宝')
  check('名字带枪的出手枪', G.glyphKeyOfSlot('法宝2', '柯尔特手枪') === '手枪')
  check('外套与上衣不是同一张', G.glyphKeyOfSlot('外套') !== G.glyphKeyOfSlot('上身外'))
  check('17 个槽都取得到图名', E.EQUIP_SLOT_KEYS.every((k) => G.hasGlyph(G.glyphKeyOfSlot(k))))
  check('图名不多不少 17 个', G.GLYPH_KEYS.length === 17, String(G.GLYPH_KEYS.length))
  check('图名不重复', new Set(G.GLYPH_KEYS).size === G.GLYPH_KEYS.length)
  check('空槽不给图名', G.glyphKeyOfSlot('') === '')
  // 丹药 / 符篆 没有部位，按类型出图；装备仍以部位为先
  check('丹药按类型出图', G.glyphKeyOfItem('丹药', '', '回气丹') === '丹药')
  check('符篆按类型出图', G.glyphKeyOfItem('符篆', '', '火球符') === '符篆')
  check('装备先看部位再看类型', G.glyphKeyOfItem('装备', '左指', '玄铁戒') === '指')
  check('功法不给图名', G.glyphKeyOfItem('功法', '', '长春功') === '')
  check('材料不给图名', G.glyphKeyOfItem('材料', '', '宁神草') === '')
}

console.log('\n[R62] 本地物品库：内置底子、去重、打分复用、取用、清单')
{
  const P = await import('../.tmp-test/engine/rules/item/itemLibraryPlan.js')
  const SEED = await import('../.tmp-test/shared/data/itemLibrarySeed.js')
  const LIB = SEED.ITEM_LIBRARY_SEED
  const byName = (n) => LIB.find((e) => e.名称 === n)

  check('内置库不少于 45 件', LIB.length >= 45, String(LIB.length))
  check('id 不重复', new Set(LIB.map((e) => e.id)).size === LIB.length)
  check('每条都有描述', LIB.every((e) => String(e.描述 || '').length >= 6))
  check('装备条都写了部位', LIB.filter((e) => e.类型 === '装备').every((e) => !!e.装备部位))
  check('id 规则是 类型@名称', LIB[0].id === `${LIB[0].类型}@${LIB[0].名称}`, LIB[0].id)

  // 从存档物品抽条目：不带实例字段，功法不进这个库
  const 存档铁剑 = {
    物品ID: 'x1', 名称: '铁剑', 类型: '装备', 数量: 3, 已装备: true,
    品质: { quality: '普通', grade: 2 }, 描述: '一把剑。',
    类别标签: ['法宝'], 装备部位: ['法宝1'], 装备增幅: { 后天八司: { 身法: 2 } },
  }
  const entry = P.buildEntryFromItem(存档铁剑)
  check('抽条目丢掉实例字段', entry && entry.物品ID === undefined && entry.数量 === undefined && entry.已装备 === undefined)
  check('抽条目 id 与规则一致', entry.id === '装备@铁剑', entry.id)
  check('功法不进物品库', P.buildEntryFromItem({ 名称: '炼气诀', 类型: '功法' }) === null)

  // 打分：类型、品质、部位三道关
  check('类型不符不给候选', P.scoreItemCandidate(byName('铁剑'), { 类型: '丹药' }) === 0)
  check('品质差太远否决', P.scoreItemCandidate(byName('铁剑'), { 类型: '装备', 品质: '神话' }) === 0)
  check('左指的东西进不了头部', P.scoreItemCandidate(byName('血玉戒'), { 类型: '装备', 部位: '头部' }) === 0)
  check('左右指互通', P.scoreItemCandidate(byName('青玉扳指'), { 类型: '装备', 部位: '左指' }) > 0)
  check('同名压过同类', P.scoreItemCandidate(byName('铁剑'), { 类型: '装备', 名称: '铁剑' }) > P.scoreItemCandidate(byName('玄铁重剑'), { 类型: '装备', 名称: '铁剑' }))

  const pick = P.findBestReusableItem(LIB, { 类型: '装备', 名称: '铁剑' })
  check('找得到铁剑', !!pick && pick.entry.名称 === '铁剑', String(pick?.分数))

  // 取用：新ID、未装备、深拷贝
  const made = P.instantiateItem(pick.entry)
  check('取用换新物品ID', !!made.物品ID && made.物品ID !== '装备@铁剑', made.物品ID)
  check('取用默认未装备、数量 1', made.已装备 === false && made.数量 === 1)
  check('取用保留部位与增幅', made.装备部位 === '法宝1' && made.装备增幅.后天八司.身法 === 1)
  made.装备增幅.后天八司.身法 = 9
  check('改实例不动库里的那条', pick.entry.装备增幅.后天八司.身法 === 1)

  // 文案与提示词清单
  check('增幅摘要写得出来', P.bonusSummaryOfEntry(byName('凶恶面具')) === '防御+10 魅力-0.8', P.bonusSummaryOfEntry(byName('凶恶面具')))
  check('槽位推断对得上', P.entrySlotOf(byName('血玉戒')) === '左指' && P.entrySlotOf(byName('玄色披风')) === '外套')
  const lines = P.digestLines(LIB, 8)
  check('清单 8 行、带竖分隔', lines.length === 8 && lines.every((l) => l.includes('｜')), JSON.stringify(lines.slice(0, 2)))
}

console.log('\n[R63] NPC 默认行头：三件占位、零增幅、不进物品栏')
{
  const D = await import('../.tmp-test/shared/constants/npcDefaultOutfit.js')
  const E = await import('../.tmp-test/shared/constants/equipmentSlots.js')
  const C = await import('../.tmp-test/shared/constants/charmClothing.js')
  const S = await import('../.tmp-test/engine/rules/character/characterStats.js')
  const P = await import('../.tmp-test/engine/rules/item/itemLibraryPlan.js')

  // 路人甲：一个字没提衣着
  const 路人甲 = { 名字: '测试甲', 境界: { 名称: '凡人' }, 背包: { 物品: {} } }
  check('空身子的 NPC 补了三件', D.fillNpcDefaultOutfit(路人甲) === true)
  check('上路外/下装/足部各一件', ['上身外', '下身外', '足部'].every((k) => !!路人甲.装备[k]), JSON.stringify(路人甲.装备))
  check('槽里正好 17 个键', Object.keys(路人甲.装备).length === 17, String(Object.keys(路人甲.装备).length))
  check('只补这三槽，其余留空', Object.keys(路人甲.装备).filter((k) => 路人甲.装备[k]).length === 3, JSON.stringify(路人甲.装备))
  check('背包里也落了三条', Object.keys(路人甲.背包.物品).length === 3, String(Object.keys(路人甲.背包.物品).length))
  check('三条都带默认填充标记', Object.values(路人甲.背包.物品).every((i) => i.默认填充 === true))
  check('默认件零增幅', Object.values(路人甲.背包.物品).every((i) => !i.装备增幅 && !i.法宝增幅 && !i.装饰增幅))
  check('再跑一次不再改动', D.fillNpcDefaultOutfit(路人甲) === false)

  // 路人乙：正文写了黑皮衣、黑帽子、黑口罩、西瓜刀
  const 黑皮衣 = { 物品ID: 'g_top', 名称: '黑皮衣', 类型: '装备', 数量: 1, 品质: { quality: '普通', grade: 2 }, 描述: '硬邦邦的一件。', 类别标签: ['装饰'], 装备部位: ['上身外'] }
  const 黑帽 = { 物品ID: 'g_hat', 名称: '黑帽子', 类型: '装备', 数量: 1, 品质: { quality: '普通', grade: 2 }, 描述: '压得很低。', 类别标签: ['装饰'], 装备部位: ['头部'] }
  const 黑口罩 = { 物品ID: 'g_mask', 名称: '黑口罩', 类型: '装备', 数量: 1, 品质: { quality: '普通', grade: 2 }, 描述: '遮住半张脸。', 类别标签: ['装饰'], 装备部位: ['面部'] }
  const 西瓜刀 = { 物品ID: 'g_blade', 名称: '西瓜刀', 类型: '装备', 数量: 1, 品质: { quality: '普通', grade: 2 }, 描述: '刀身长而薄。', 类别标签: ['法宝'], 装备部位: ['法宝1'] }
  const 路人乙 = {
    名字: '测试乙', 境界: { 名称: '凡人' },
    装备: { 头部: 'g_hat', 面部: 'g_mask', 上身外: 'g_top', 法宝1: 'g_blade' },
    背包: { 物品: { g_top: 黑皮衣, g_hat: 黑帽, g_mask: 黑口罩, g_blade: 西瓜刀 } },
  }
  D.fillNpcDefaultOutfit(路人乙)
  check('写了的四槽原样保留', 路人乙.装备.头部 === 'g_hat' && 路人乙.装备.上身外 === 'g_top' && 路人乙.装备.法宝1 === 'g_blade')
  check('上身外有衣服就不再补', Object.values(路人乙.背包.物品).every((i) => i.名称 !== '灰布短褐'))
  check('空着的下装/足部照补', !!路人乙.装备.下身外 && !!路人乙.装备.足部, JSON.stringify(路人乙.装备))

  // 穿裙子的女角色：下身外是她自己的裙子，内裤留空
  const 裙子 = { 物品ID: 'g_skirt', 名称: '青罗长裙', 类型: '装备', 数量: 1, 品质: { quality: '精良', grade: 3 }, 描述: '裙幅垂到脚面。', 类别标签: ['装饰'], 装备部位: ['下身外'] }
  const 女角色 = { 名字: '测试丙', 性别: '女', 境界: { 名称: '凡人' }, 装备: { 下身外: 'g_skirt' }, 背包: { 物品: { g_skirt: 裙子 } } }
  D.fillNpcDefaultOutfit(女角色)
  check('裙子占住下装格，不被顶掉', 女角色.装备.下身外 === 'g_skirt')
  check('内裤格留空', !女角色.装备.下身内, String(女角色.装备.下身内))

  // 默认件不产生任何效果：增幅塞满也不认
  const 灌满 = {
    名字: '测试丁', 境界: { 名称: '凡人' },
    先天八司: { 气血: 10, 体魄: 10, 灵性: 10, 精神: 10, 身法: 10, 悟性: 10, 气运: 10, 魅力: 10 },
    装备: { 上身外: 'npc_default_top' },
    背包: { 物品: { npc_default_top: { ...D.defaultPieceItem(D.NPC_DEFAULT_PIECES[0]), 装饰增幅: { 防御值: 10, 魅力加算: 1 } } } },
  }
  const agg = E.equipmentAggregate(灌满.装备, 灌满.背包)
  check('默认件的增幅一律不算', agg.防御值 === 0 && agg.魅力加算 === 0 && agg.明细.length === 0, JSON.stringify(agg))
  check('默认件也不算服饰魅力', C.computeCharmClothingBonus(灌满.装备, 灌满.背包).加算 === 0)
  const 光身子 = { ...灌满, 装备: {}, 背包: { 物品: {} } }
  check('NPC 九项不受默认件影响', S.npcStatsOf(灌满).防御 === S.npcStatsOf(光身子).防御)

  // 默认件不进物品库
  check('默认件不进本地物品库', P.buildEntryFromItem(D.defaultPieceItem(D.NPC_DEFAULT_PIECES[0])) === null)
}


console.log('\n[R64] 换下的衣裳：套装归外套、旧件留行囊、明写 null 才算真脱')
{
  const E = await import('../.tmp-test/shared/constants/equipmentSlots.js')

  // ── 套装算外套，半身的下装仍归下装 ──
  const 部位 = (n) => E.slotOfItem({ 名称: n })
  check('白大褂归外套', 部位('洁白的护士白大褂') === '外套', 部位('洁白的护士白大褂'))
  check('护士套装归外套', 部位('护士套装') === '外套', 部位('护士套装'))
  check('警服套装归外套', 部位('警服套装') === '外套', 部位('警服套装'))
  check('军装套装归外套', 部位('军装套装') === '外套', 部位('军装套装'))
  check('校服套装归外套', 部位('校服套装') === '外套', 部位('校服套装'))
  check('单件的护士帽仍归头部', 部位('护士帽') === '头部', 部位('护士帽'))
  check('护士套装归外套', 部位('护士套装') === '外套', 部位('护士套装'))
  check('警服套装归外套', 部位('警服套装') === '外套', 部位('警服套装'))
  check('军装套装归外套', 部位('军装套装') === '外套', 部位('军装套装'))
  check('校服套装归外套', 部位('校服套装') === '外套', 部位('校服套装'))
  check('单件的护士帽仍归头部', 部位('护士帽') === '头部', 部位('护士帽'))
  check('护士服归外套', 部位('一身护士服') === '外套', 部位('一身护士服'))
  check('警服归外套', 部位('藏青警服') === '外套', 部位('藏青警服'))
  check('校服归外套', 部位('蓝白校服') === '外套', 部位('蓝白校服'))
  check('军装归外套', 部位('草绿军装') === '外套', 部位('草绿军装'))
  check('警服裤仍归下装', 部位('警服裤') === '下身外', 部位('警服裤'))
  check('护士裙仍归下装', 部位('护士裙') === '下身外', 部位('护士裙'))
  check('牛仔裙归下装', 部位('牛仔裙') === '下身外', 部位('牛仔裙'))
  check('兜帽没被头部抢走', 部位('灰兜帽') === '外套', 部位('灰兜帽'))
  check('内衣没被上身外抢走', 部位('素白内衣') === '上身内', 部位('素白内衣'))
  check('衣裳仍归上身外', 部位('粗布衣裳') === '上身外', 部位('粗布衣裳'))

  // ── 换整套：护士服脱下来收进背包，牛仔裙穿上 ──
  const 甲 = {
    名字: '测试甲',
    背包: {
      物品: {
        n1: { 物品ID: 'n1', 名称: '白色护士服', 类型: '装备', 数量: 1, 已装备: true },
        n2: { 物品ID: 'n2', 名称: '牛仔裙', 类型: '装备', 数量: 1, 已装备: false },
      },
    },
    装备: { 外套: null, 下身外: 'n2' },
  }
  const 换完 = E.normalizeEquipmentSlots(甲.装备, 甲.背包).slots
  check('牛仔裙穿上了', 换完.下身外 === 'n2', String(换完.下身外))
  check('外套那格仍是空的', !换完.外套, String(换完.外套))
  check('护士服没被自动穿回身上', 甲.背包.物品.n1.已装备 === false)
  check('护士服还在行囊里', !!甲.背包.物品.n1 && Object.keys(甲.背包.物品).length === 2)
  check('换完身上只有一件', Object.values(换完).filter(Boolean).length === 1, JSON.stringify(换完))

  // ── 没写 null：等于还穿着，旧件照样留在槽里 ──
  const 乙 = {
    名字: '测试乙',
    背包: {
      物品: {
        m1: { 物品ID: 'm1', 名称: '白色护士服', 类型: '装备', 数量: 1, 已装备: true },
        m2: { 物品ID: 'm2', 名称: '牛仔裙', 类型: '装备', 数量: 1, 已装备: true },
      },
    },
    装备: { 外套: 'm1', 下身外: 'm2' },
  }
  const 穿着 = E.normalizeEquipmentSlots(乙.装备, 乙.背包).slots
  check('外套还穿在身上', 穿着.外套 === 'm1', String(穿着.外套))
  check('两件各在各的格子', 穿着.下身外 === 'm2' && 穿着.外套 !== 穿着.下身外)

  // ── 只换一条裤子：其余不动 ──
  const 丙 = {
    名字: '测试丙',
    背包: {
      物品: {
        p1: { 物品ID: 'p1', 名称: '灰布长裤', 类型: '装备', 数量: 1, 已装备: false },
        p2: { 物品ID: 'p2', 名称: '藏青短裤', 类型: '装备', 数量: 1, 已装备: true },
      },
    },
    装备: { 下身外: 'p2' },
  }
  const 换裤 = E.normalizeEquipmentSlots(丙.装备, 丙.背包).slots
  check('短裤穿上', 换裤.下身外 === 'p2', String(换裤.下身外))
  check('长裤留在行囊、没被穿回去', 丙.背包.物品.p1.已装备 === false && Object.keys(丙.背包.物品).length === 2)

  // ── 老档：装备对象是空的，靠背包里的旧标记恢复 ──
  const 丁 = {
    名字: '测试丁',
    背包: { 物品: { q1: { 物品ID: 'q1', 名称: '青锋剑', 类型: '装备', 数量: 1, 已装备: true, 类别标签: ['法宝'] } } },
    装备: {},
  }
  const 恢复 = E.normalizeEquipmentSlots(丁.装备, 丁.背包).slots
  check('老档按标记把剑放回法宝栏', String(恢复.法宝1) === 'q1', JSON.stringify(恢复))
}


console.log('\n[R65] 装备增幅的账：只算一次，脱下就不再算')
{
  const E = await import('../.tmp-test/shared/constants/equipmentSlots.js')
  const C = await import('../.tmp-test/shared/constants/charmClothing.js')
  const N = await import('../.tmp-test/engine/rules/item/npcEquipment.js')

  const 剑 = {
    物品ID: 'k1', 名称: '青锋剑', 类型: '装备', 数量: 1, 类别标签: ['法宝'], 装备部位: ['法宝1'],
    装备增幅: { 后天八司: { 身法: 1 }, 血量上限: 20 },
    法宝增幅: { 后天八司: { 精神: 2 } },
  }
  const 面具 = {
    物品ID: 'k2', 名称: '凶恶面具', 类型: '装备', 数量: 1, 类别标签: ['装饰'], 装备部位: ['面部'],
    装饰增幅: { 防御值: 10, 魅力加算: -0.8, 后天八司: { 气运: 1 } },
  }
  const 披风 = {
    物品ID: 'k3', 名称: '玄色披风', 类型: '装备', 数量: 1, 类别标签: ['装饰'], 装备部位: ['外套'],
    装饰增幅: { 魅力加算: 0.6, 后天八司: { 魅力: 1 } },
  }
  const 身 = { 装备: { 法宝1: 'k1', 面部: 'k2', 外套: 'k3' }, 背包: { 物品: { k1: 剑, k2: 面具, k3: 披风 } } }

  const fate = E.equipmentFateBonuses(身.装备, 身.背包)
  check('三块增幅都认', fate.身法 === 1 && fate.精神 === 2 && fate.气运 === 1, JSON.stringify(fate))
  check('服饰件的魅力不重复进八司', fate.魅力 === 0, String(fate.魅力))
  const cloth = C.computeCharmClothingBonus(身.装备, 身.背包)
  check('同一件衣服的魅力只从服饰那条出', cloth.来源 === '外套' && cloth.加算 === 0.6, JSON.stringify(cloth))

  // 脱下只改槽：槽里没有就不该再算
  const 脱 = { 装备: { ...身.装备, 面部: null }, 背包: 身.背包 }
  check('槽里没了就不再算', E.equipmentFateBonuses(脱.装备, 脱.背包).气运 === 0)

  // 背包里挂着旧标记，但槽上没有
  const 脏 = {
    装备: { 法宝1: 'k1' },
    背包: { 物品: { k1: 剑, k2: { ...面具, 已装备: true }, k3: { ...披风, 已装备: true } } },
  }
  check('只认槽位、不认旧标记（八司）', E.equipmentFateBonuses(脏.装备, 脏.背包).气运 === 0)
  check('只认槽位、不认旧标记（服饰）', C.computeCharmClothingBonus(脏.装备, 脏.背包).加算 === 0)

  // 同一件东西被写进两格，只算一份
  const 双写 = {
    装备: { 左指: 'r1', 右指: 'r1' },
    背包: { 物品: { r1: { 物品ID: 'r1', 名称: '血玉戒', 类型: '装备', 数量: 1, 装饰增幅: { 后天八司: { 魅力: 1 } } } } },
  }
  check('同一件写两格只算一次', E.equipmentFateBonuses(双写.装备, 双写.背包).魅力 === 1)

  // 名字认不出、但塞在外套格里
  const 无名 = { 物品ID: 'k4', 名称: '雾隐', 类型: '装备', 数量: 1, 装饰增幅: { 魅力加算: 0.4 } }
  check('名字认不出，塞在外套格也按外套算', C.computeCharmClothingBonus({ 外套: 'k4' }, { 物品: { k4: 无名 } }).加算 === 0.4)

  // 老档：后天八司 里混了装备那份，剥一次，永久那份留着
  const 老档 = {
    身份: { 后天八司: { 气血: 0, 体魄: 0, 灵性: 0, 精神: 7, 身法: 6, 悟性: 0, 气运: 0, 魅力: 0 } },
    装备: { 法宝1: 'k1' },
    背包: { 物品: { k1: 剑 } },
  }
  check('老档把装备那份减掉、永久那份留着', E.stripEquippedFateFromStored(老档) === true
    && 老档.身份.后天八司.身法 === 5 && 老档.身份.后天八司.精神 === 5, JSON.stringify(老档.身份.后天八司))
  check('盖了口径戳', 老档.身份.装备增幅口径 === 'live')
  check('减过就不再减（跑第二次会把永久加成削光）', E.stripEquippedFateFromStored(老档) === false
    && 老档.身份.后天八司.身法 === 5)

  // 老档：装备对象是旧的匿名键，与具名键写了同一个 ID
  const 旧键 = { 装备: { 装备1: 'k1', 法宝1: 'k1' }, 背包: { 物品: { k1: 剑 } } }
  check('同一个ID写进两键不会占两格', Object.values(E.normalizeEquipmentSlots(旧键.装备, 旧键.背包).slots)
    .filter((v) => v === 'k1').length === 1)

  // 具名槽已经填过：背包里的旧标记跟着槽位改回来，不把衣裳自动穿回去
  const 收拾 = {
    装备: { 外套: 'c2' },
    背包: { 物品: {
      c1: { 物品ID: 'c1', 名称: '白色护士服', 类型: '装备', 数量: 1, 已装备: true },
      c2: { 物品ID: 'c2', 名称: '牛仔裙', 类型: '装备', 数量: 1, 已装备: true },
    } },
  }
  const 收 = E.normalizeEquipmentSlots(收拾.装备, 收拾.背包).slots
  check('槽里的照旧', 收.外套 === 'c2')
  check('槽外的旧标记清成未装备', 收拾.背包.物品.c1.已装备 === false)

  // NPC 整装：标记脏了也要穿得上，穿上了才拒绝
  const 路人 = {
    名字: '测试戊',
    装备: { 上身外: null },
    背包: { 物品: { h1: { 物品ID: 'h1', 名称: '黑皮衣', 类型: '装备', 数量: 1, 已装备: true, 类别标签: ['装饰'], 装备部位: ['上身外'] } } },
  }
  check('标记脏了也穿得上', N.npcEquip(路人, 路人.背包.物品.h1).ok === true, JSON.stringify(路人.装备))
  check('穿上后就拒绝重复穿', N.npcEquip(路人, 路人.背包.物品.h1).ok === false)

  // 默认行头被顶掉：从背包里消失，不留看不见的旧衣
  const 顶 = {
    名字: '测试己',
    装备: { 上身外: 'd1' },
    背包: { 物品: {
      d1: { 物品ID: 'd1', 名称: '灰布短褐', 类型: '装备', 数量: 1, 已装备: true, 默认填充: true },
      h2: { 物品ID: 'h2', 名称: '白衬衫', 类型: '装备', 数量: 1, 已装备: false, 类别标签: ['装饰'], 装备部位: ['上身外'] },
    } },
  }
  const 换 = N.npcEquip(顶, 顶.背包.物品.h2)
  check('默认件被顶掉不留残影', 换.ok && 换.replacedName === '' && !('d1' in 顶.背包.物品), JSON.stringify(Object.keys(顶.背包.物品)))
  check('新衣裳上身', 顶.装备.上身外 === 'h2')
}


console.log('\n[R66] 型编号与并堆：同款东西共用一个号，同款丹药并成一堆')
{
  const C = await import('../.tmp-test/engine/rules/item/itemCodes.js')
  const S = await import('../.tmp-test/engine/rules/item/itemStacks.js')
  const P = await import('../.tmp-test/engine/rules/item/itemLibraryPlan.js')
  const SEED = await import('../.tmp-test/shared/data/itemLibrarySeed.js')
  const T = await import('../.tmp-test/engine/rules/technique/techniqueLibraryPlan.js')

  check('编号格式 C0001', C.formatItemCode('C', 1) === 'C0001', C.formatItemCode('C', 1))
  check('认得出编号', C.isItemCode('F0034') && !C.isItemCode('X0034') && !C.isItemCode('F34'))
  check('归一：小写与空格', C.normalizeItemCode(' c0012 ') === 'C0012')
  check('序号读得出来', C.codeSeqOf('G5007') === 5007, String(C.codeSeqOf('G5007')))
  check('前缀按类型给', C.codePrefixOf('装备') === 'C' && C.codePrefixOf('丹药') === 'F'
    && C.codePrefixOf('功法') === 'G' && C.codePrefixOf('材料') === 'M')
  check('新号从 5001 起', C.nextItemCode('装备', []) === 'C5001', C.nextItemCode('装备', []))
  check('新号接着往后发', C.nextItemCode('丹药', ['F5001', 'F5002']) === 'F5003')
  check('内置号不挡存档段', C.nextItemCode('装备', ['C0001', 'C0002']) === 'C5001')

  const all = SEED.ITEM_LIBRARY_SEED
  check('种子条目全带编号', all.length > 40 && all.every((e) => !!e.编号),
    JSON.stringify(all.filter((e) => !e.编号).map((e) => e.名称)))
  check('种子编号不重复', new Set(all.map((e) => e.编号)).size === all.length,
    `${new Set(all.map((e) => e.编号)).size}/${all.length}`)
  const firstEquip = all.find((e) => e.类型 === '装备')
  const firstPill = all.find((e) => e.类型 === '丹药')
  check('装备从 C0001 起', firstEquip.编号 === 'C0001', firstEquip.编号)
  check('丹药从 F0001 起', firstPill.编号 === 'F0001', firstPill.编号)
  check('同名同类仍落同一个 id', all.every((e) => e.id === `${e.类型}@${e.名称}`))

  const pill = all.find((e) => e.名称 === '聚气丹')
  const one = P.instantiateItem(pill, { 数量: 2 })
  check('取出来的实例带原型编号', one.原型编号 === pill.编号, String(one.原型编号))
  check('同款两件的实例号不同', P.instantiateItem(pill).物品ID !== P.instantiateItem(pill).物品ID)
  check('清单每行都带编号', P.digestLines(all, 8).every((l) => /^[CFMO]\d{4}/.test(l)),
    P.digestLines(all, 3).join(' / '))
  const back = P.buildEntryFromItem(one)
  check('实例回库沿用原号', back.编号 === pill.编号, String(back.编号))

  const bag = {
    a: { 物品ID: 'a', 名称: '练气散', 类型: '丹药', 数量: 1, 品质: { quality: '普通', grade: 2 }, 原型编号: 'F5001' },
    b: { 物品ID: 'b', 名称: '练气散', 类型: '丹药', 数量: 1, 品质: { quality: '普通', grade: 2 }, 原型编号: 'F5001' },
    c: { 物品ID: 'c', 名称: '练气散', 类型: '丹药', 数量: 3, 品质: { quality: '精良', grade: 3 }, 原型编号: 'F5001' },
    d: { 物品ID: 'd', 名称: '聚气丹', 类型: '丹药', 数量: 1, 品质: { quality: '普通', grade: 2 }, 原型编号: 'F5002' },
  }
  const merged = S.mergeStackableItems(bag)
  check('同号同品质并成一堆', merged === 1 && Object.keys(bag).length === 3, `${merged} / ${Object.keys(bag).join(',')}`)
  check('并完数量是 2', bag.a.数量 === 2, String(bag.a.数量))
  check('品质不同不并', bag.c.数量 === 3, String(bag.c.数量))
  check('号不同不并', bag.d.数量 === 1)

  const bag2 = {
    e1: { 物品ID: 'e1', 名称: '铁剑', 类型: '装备', 数量: 1, 品质: { quality: '常见', grade: 1 } },
    e2: { 物品ID: 'e2', 名称: '铁剑', 类型: '装备', 数量: 1, 品质: { quality: '常见', grade: 1 } },
    u1: { 物品ID: 'u1', 名称: '血色丹', 类型: '丹药', 数量: 1, 品质: { quality: '稀世', grade: 5 }, 唯一实例: true },
    u2: { 物品ID: 'u2', 名称: '血色丹', 类型: '丹药', 数量: 1, 品质: { quality: '稀世', grade: 5 }, 唯一实例: true },
  }
  S.mergeStackableItems(bag2)
  check('装备不并', Object.keys(bag2).filter((k) => k.startsWith('e')).length === 2)
  check('标了唯一实例的不并', Object.keys(bag2).filter((k) => k.startsWith('u')).length === 2)
  check('没编号也能按名字并', (() => {
    const b3 = {
      x: { 物品ID: 'x', 名称: '朱果', 类型: '材料', 数量: 2, 品质: { quality: '普通', grade: 2 } },
      y: { 物品ID: 'y', 名称: '朱果', 类型: '材料', 数量: 1, 品质: { quality: '普通', grade: 2 } },
    }
    S.mergeStackableItems(b3)
    return Object.keys(b3).length === 1 && b3.x.数量 === 3
  })())

  const line = T.digestLines([{
    名称: '青木诀', 属性标签: ['木'], 品阶: '中品', grade: 4, 总层数: 6,
    主题: [], 附带法术: ['缠藤'], 快照: {}, 编号: 'G5003',
  }], 1)[0]
  check('功法清单带编号', line.includes('G5003'), line)
}

console.log('\n[R67] 界面收口：槽位短名、风华去评分、记忆带地点')
{
  const E = await import('../.tmp-test/shared/constants/equipmentSlots.js')
  const S = await import('../.tmp-test/engine/rules/character/splendor.js')

  const labelOf = (key) => E.EQUIP_SLOTS.find((s) => s.key === key)?.label
  check('上衣叫上衣', labelOf('上身外') === '上衣', labelOf('上身外'))
  check('下装叫下装', labelOf('下身外') === '下装', labelOf('下身外'))
  check('内衣叫内衣', labelOf('上身内') === '内衣', labelOf('上身内'))
  check('内裤叫内裤', labelOf('下身内') === '内裤', labelOf('下身内'))
  check('耳环不左右分', labelOf('耳环') === '耳环' && !E.EQUIP_SLOT_KEYS.includes('左耳'))
  check('法宝槽叫装备一二三',
    labelOf('法宝1') === '装备一' && labelOf('法宝2') === '装备二' && labelOf('法宝3') === '装备三')
  check('格子里也只有短名', E.EQUIP_SLOTS.every((s) => s.short && s.short.length <= 4))
  check('旧名「上衣」认到上身外', E.normalizeSlotKey('上衣') === '上身外', E.normalizeSlotKey('上衣'))
  check('旧名「手腕」认到左手', E.normalizeSlotKey('手腕') === '左手', E.normalizeSlotKey('手腕'))
  check('旧名「左腕」认到左手', E.normalizeSlotKey('左腕') === '左手', E.normalizeSlotKey('左腕'))
  check('旧名「右腕」认到右手', E.normalizeSlotKey('右腕') === '右手', E.normalizeSlotKey('右腕'))
  check('旧名「左腕」认到左手', E.normalizeSlotKey('左腕') === '左手', E.normalizeSlotKey('左腕'))
  check('旧名「右腕」认到右手', E.normalizeSlotKey('右腕') === '右手', E.normalizeSlotKey('右腕'))
  check('旧名「装备栏一」认到法宝1', E.normalizeSlotKey('装备栏一') === '法宝1')
  check('新名照旧认得出', E.normalizeSlotKey('法宝2') === '法宝2' && E.normalizeSlotKey('外套') === '外套')

  const full = S.readSplendor({
    概述: '一双杏眼，穿月白直裰。',
    评分: 87,
    品题: '桃夭灼灼',
    气质: { 清纯: 90, 妖媚: 40 },
    眉眼: '眼尾微挑',
    身材体态: '身形高挑',
  }, '', '仪容')
  check('外貌原文进 summary', full.summary === '一双杏眼，穿月白直裰。', full.summary)
  check('不再有评分', !('score' in full) && !('title' in full) && !('tone' in full))
  check('不再有气质雷达', !('temperament' in full))
  check('眉眼与体态照旧收下', full.features.some((f) => f.label === '眉眼') && full.figure === '身形高挑')

  const onlyScore = S.readSplendor({ 评分: 87, 品题: '桃夭灼灼' }, '', '仪容')
  check('只有评分不算仪容入册', onlyScore.structured === false && onlyScore.summary === '')

  const fromNpc = S.splendorFromNpc({ 外貌描述: '青衫负剑，眉目疏朗。' })
  check('没写仪容时用外貌描述兜底', fromNpc.summary === '青衫负剑，眉目疏朗。', fromNpc.summary)
  check('兜底不算结构化', fromNpc.structured === false)
}

console.log('\n[R68] 法术写清点数：消耗 → 招式 → 秒数 → 伤害')
{
  const F = await import('../.tmp-test/engine/rules/technique/spellEffect.js')

  check('消耗点数读得出来', F.costPointsOf('法力3点') === 3, String(F.costPointsOf('法力3点')))
  check('多资源消耗相加', F.costPointsOf('法力3点+神识2点') === 5, String(F.costPointsOf('法力3点+神识2点')))
  check('百分比按上限折成点数', F.costPointsOf('法力20%', { 法力: 100 }) === 20,
    String(F.costPointsOf('法力20%', { 法力: 100 })))
  check('消耗说成「3 点法力」', F.costPhraseOf('法力3点') === '3 点法力', F.costPhraseOf('法力3点'))
  check('多资源用顿号', F.costPhraseOf('法力3点+神识2点') === '3 点法力、2 点神识', F.costPhraseOf('法力3点+神识2点'))

  check('系数按强度分档', F.damagePerPoint(0) === 6 && F.damagePerPoint(30) === 8
    && F.damagePerPoint(50) === 10 && F.damagePerPoint(70) === 12 && F.damagePerPoint(90) === 14)
  check('3 点法力入门法术打 18 点', F.estimateDamage(3, 0) === 18, String(F.estimateDamage(3, 0)))

  const full = F.spellSentence({
    消耗: '法力3点', 技能描述: '以木行生机缠缚对手，贵在无声',
    效果类型: '控制', 伤害: 18, 持续: 2, 熟练度要求: 0,
  })
  check('整句按玩家的写法', full === '消耗 3 点法力，以木行生机缠缚对手 2 秒，造成 18 点伤害。', full)
  check('主观尾巴不进界面', !full.includes('贵在无声'), full)

  const old = F.spellSentence({ 消耗: '法力10点', 技能描述: '凝聚法力化作剑气攻敌，威力不俗' })
  check('老档没写伤害也能现算', old === '消耗 10 点法力，凝聚法力化作剑气攻敌，造成 60 点伤害。', old)

  const heal = F.spellSentence({ 消耗: '法力10点', 技能描述: '引木气愈合伤口', 效果类型: '治疗' })
  check('治疗按消耗 ×4', heal === '消耗 10 点法力，引木气愈合伤口，恢复 40 点血量。', heal)

  const flee = F.spellSentence({ 消耗: '血量100点', 技能描述: '燃血遁走', 效果类型: '遁走', 距离: 50 })
  check('遁走写距离', flee === '消耗 100 点血量，燃血遁走，退出 50 丈。', flee)

  check('控制类按强度给 3 秒', F.spellSentence({ 消耗: '法力30点', 技能描述: '定身', 效果类型: '控制', 熟练度要求: 60 })
    .includes(' 3 秒'), F.spellSentence({ 消耗: '法力30点', 技能描述: '定身', 效果类型: '控制', 熟练度要求: 60 }))
  check('不耗法力也成句', F.spellSentence({ 技能描述: '调息' }) === '不耗法力，调息。', F.spellSentence({ 技能描述: '调息' }))

  const fx = F.explicitSpellEffect({ 技能描述: '以木行生机缠缚对手，贵在无声', 伤害: '30', 持续: 0 })
  check('落库只挑显式写的', fx.伤害 === 30 && fx.持续 === undefined && fx.招式 === '以木行生机缠缚对手',
    JSON.stringify(fx))
  check('落库不带估算值', F.explicitSpellEffect({ 技能描述: '随手一挥', 消耗: '法力5点' }).伤害 === undefined)
}

console.log('\n[R69] 练熟了省法力，威力不变')
{
  const F = await import('../.tmp-test/engine/rules/technique/spellEffect.js')
  const G = await import('../.tmp-test/engine/rules/technique/spellGrade.js')

  // 一门原价 30 点法力的剑气，按施展次数分四档
  const sword = (uses) => ({ 消耗: '法力30点', 技能描述: '凝聚法力化作剑气攻敌', 使用次数: uses })

  check('初识全额', F.effectiveCostPhrase(sword(0)) === '30 点法力', F.effectiveCostPhrase(sword(0)))
  check('掌握九成', F.effectiveCostPhrase(sword(30)) === '27 点法力', F.effectiveCostPhrase(sword(30)))
  check('精通八成', F.effectiveCostPhrase(sword(130)) === '24 点法力', F.effectiveCostPhrase(sword(130)))
  check('化境七成', F.effectiveCostPhrase(sword(630)) === '21 点法力', F.effectiveCostPhrase(sword(630)))
  check('折后点数可算账', F.effectiveCostPoints(sword(630)) === 21, String(F.effectiveCostPoints(sword(630))))

  const d0 = F.readSpellEffect(sword(0)).伤害
  const d3 = F.readSpellEffect(sword(630)).伤害
  check('威力不跟等级走', d0 === 180 && d3 === 180, `${d0}/${d3}`)
  check('初识整句是全价', F.spellSentence(sword(0)) === '消耗 30 点法力，凝聚法力化作剑气攻敌，造成 180 点伤害。',
    F.spellSentence(sword(0)))
  check('化境整句只省法力', F.spellSentence(sword(630)) === '消耗 21 点法力，凝聚法力化作剑气攻敌，造成 180 点伤害。',
    F.spellSentence(sword(630)))

  const flame = (uses) => ({ 消耗: '法力10点/秒', 技能描述: '持续喷出火焰', 效果类型: '伤害', 使用次数: uses })
  check('持续消耗同样打折', F.spellSentence(flame(630)) === '消耗 7 点法力/秒，持续喷出火焰，每秒造成 60 点伤害。',
    F.spellSentence(flame(630)))
  check('持续消耗初识全额', F.spellSentence(flame(0)).includes('10 点法力/秒'), F.spellSentence(flame(0)))

  check('寿元是禁术代价，不打折', F.effectiveCostPhrase({ 消耗: '寿元10年', 使用次数: 630 }) === '寿元10 年',
    F.effectiveCostPhrase({ 消耗: '寿元10年', 使用次数: 630 }))
  check('折完最少留 1 点', F.effectiveCostPoints({ 消耗: '法力1点', 使用次数: 630 }) === 1)
  check('没写消耗仍说不耗法力', F.spellSentence({ 技能描述: '调息', 使用次数: 630 }) === '不耗法力，调息。',
    F.spellSentence({ 技能描述: '调息', 使用次数: 630 }))

  check('三十次入掌握', G.spellGradeOf({ 使用次数: 29 }) === '初识' && G.spellGradeOf({ 使用次数: 30 }) === '掌握')
  check('一百三十次入精通', G.spellGradeOf({ 使用次数: 129 }) === '掌握' && G.spellGradeOf({ 使用次数: 130 }) === '精通')
  check('六百三十次入化境', G.spellGradeOf({ 使用次数: 629 }) === '精通' && G.spellGradeOf({ 使用次数: 630 }) === '化境')
  check('熟练度不再是晋级条件', G.spellGradeOf({ 熟练度: 100, 使用次数: 3 }) === '初识')
  check('折扣表与等级一致', G.gradeCostFactor('初识') === 1 && G.gradeCostFactor('掌握') === 0.9
    && G.gradeCostFactor('精通') === 0.8 && G.gradeCostFactor('化境') === 0.7)
}

console.log('\n[R70] 符篆：法术画在纸上，法力一激即发')
{
  const C = await import('../.tmp-test/engine/rules/item/itemCodes.js')
  const S = await import('../.tmp-test/engine/rules/item/itemStacks.js')
  const T = await import('../.tmp-test/engine/rules/technique/talisman.js')

  check('符篆有独立编号前缀', C.codePrefixOf('符篆') === 'T' && C.isItemCode('T0007'), C.codePrefixOf('符篆'))
  check('发号接在存档段之后', C.nextItemCode('符篆', ['T5003', 'T5009']) === 'T5010', C.nextItemCode('符篆', ['T5003', 'T5009']))

  check('符篆能并堆', S.isStackable({ 类型: '符篆', 数量: 1 }) === true)
  const bag = { a: { 类型: '符篆', 名称: '火球符', 数量: 1, 品质: '常见', 原型编号: 'T0001' }, b: { 类型: '符篆', 名称: '火球符', 数量: 3, 品质: '常见', 原型编号: 'T0001' } }
  S.mergeStackableItems(bag)
  check('五张火球符并成一叠', Object.keys(bag).length === 1 && (bag.a.数量 === 4 || bag.b.数量 === 4), JSON.stringify(bag))

  check('低阶符用黄纸', T.paperOf({ 阶: '低阶' }).名 === '黄符纸' && T.inkByName(T.inkOf({ 阶: '低阶' }))?.阶 === 1)
  check('中阶符用青纸', T.paperOf({ 阶: '中阶' }).名 === '青符纸' && T.inkByName(T.inkOf({ 阶: '中阶' }))?.阶 === 2)
  check('高阶银纸、上阶金纸',
    T.paperOf({ 阶: '高阶' }).名 === '银符纸' && T.paperOf({ 阶: '上阶' }).名 === '金符纸'
    && T.inkByName(T.inkOf({ 阶: '上阶' }))?.阶 === 4,
    T.paperOf({ 阶: '上阶' }).名)
  check('画符灌三倍法力', T.drawCostPoints({ 消耗: '法力30点' }) === 90, String(T.drawCostPoints({ 消耗: '法力30点' })))
  check('没消耗也至少三点', T.drawCostPoints({}) === 3)

  check('法力一激的一句',
    T.talismanSentence({ 招式: '以一团火球轰向对手', 伤害: 60 }) === '法力一激，以一团火球轰向对手，造成 60 点伤害。',
    T.talismanSentence({ 招式: '以一团火球轰向对手', 伤害: 60 }))
  check('只写封印法术也成句',
    T.talismanSentence({ 封印法术: '火球术' }) === '法力一激，放出封存的「火球术」。',
    T.talismanSentence({ 封印法术: '火球术' }))
  check('小字只写几阶几品',
    T.talismanSummary({ 封印法术: '火球术', 法术阶: '中阶', 符品: '上品', 绘制等级: '化境', 符纸: '青符纸', 符墨: '赤炎砂' })
      === '封着「火球术」（中阶上品）',
    T.talismanSummary({ 封印法术: '火球术', 法术阶: '中阶', 符品: '上品', 绘制等级: '化境', 符纸: '青符纸', 符墨: '赤炎砂' }))
  check('上品不必多说', T.talismanTierText({ 符品: '上品' }) === '')
  check('画坏了才提一句', T.talismanTierText({ 符品: '中品' }) === '这符中品，比原法术弱一成', T.talismanTierText({ 符品: '中品' }))

  const hit = T.talismanDamage(180, { 元素点数: { 火: 20 }, 元素: ['火'], 减伤: 10 })
  check('灵根抗性先削两成', hit.抗性百分比 === 80 && hit.抗后 === 144, JSON.stringify(hit))
  check('再按防御减伤打折', hit.最终 === 130, JSON.stringify(hit))
  check('不算施符者灵根：加成一分不进', T.talismanDamage(180, { 元素点数: { 火: 0 }, 元素: ['火'] }).最终 === 180)
  check('抗性下限一成', T.talismanDamage(100, { 元素点数: { 火: 100 }, 元素: ['火'] }).抗性百分比 === 10)
  check('减伤封顶九成', T.talismanDamage(1000, { 元素点数: {}, 元素: ['火'], 减伤: 200 }).最终 === 100)
  check('至少掉一点血', T.talismanDamage(1, { 元素点数: { 火: 100 }, 元素: ['火'], 减伤: 90 }).最终 === 1)

  const drawn = T.drawTalisman({
    技能名称: '火球术', 阶: '中阶', 消耗: '法力60点', 招式: '以火球轰向对手，燎原之势',
    效果类型: '伤害', 伤害: 180, 属性标签: ['火'],
  }, { 绘制等级: '化境', 掷点: 8, 物品ID: 'talis_1' })
  check('画出来是符篆物品', drawn.类型 === '符篆' && drawn.名称 === '火球符', `${drawn.类型}/${drawn.名称}`)
  check('带上大阶与小阶', drawn.法术阶 === '中阶' && drawn.符品 === '上品', `${drawn.法术阶}/${drawn.符品}`)
  check('纸墨与品质跟着法术走', drawn.符纸 === '青符纸' && drawn.品质.quality === '精良', JSON.stringify(drawn.品质))
  check('招式只留动作', drawn.招式 === '以火球轰向对手', String(drawn.招式))
  check('数值照抄登记值', drawn.伤害 === 180 && drawn.属性标签?.[0] === '火', JSON.stringify(drawn))
  check('使用效果就是激发那句', drawn.使用效果 === T.talismanSentence(drawn), String(drawn.使用效果))
  check('激发只消一丝法力', T.TALISMAN_ACTIVATE_COST === 1 && T.TALISMAN_ACTIVATE_TEXT === '法力一激')
  check('效果句不带起头，便于接在别的话后面', T.talismanEffectLine(drawn) === '以火球轰向对手，造成 180 点伤害。', T.talismanEffectLine(drawn))
}


console.log('\n[R71] 法术四阶与符篆三品')
{
  const R = await import('../.tmp-test/engine/rules/technique/spellRank.js')
  const E = await import('../.tmp-test/engine/rules/technique/spellEffect.js')
  const T = await import('../.tmp-test/engine/rules/technique/talisman.js')

  check('明写的阶为准', R.rankOf({ 阶: '上阶' }) === '上阶')
  check('老档按熟练度要求推阶', R.rankOf({ 熟练度要求: 50 }) === '中阶' && R.rankOf({ 熟练度要求: 90 }) === '上阶')
  check('境界对阶', R.rankForRealm('炼气') === '低阶' && R.rankForRealm('金丹') === '中阶'
    && R.rankForRealm('化神') === '高阶' && R.rankForRealm('渡劫') === '上阶')

  // [R66] 阶的上限改由品级定（旧口径「1-2 层只出低阶」已废：法术默认第一层全解锁，
  // 再按层卡阶会把镇派绝学压成低阶火球）。口径实现见 techniqueSpellPolicy。
  const P = await import('../.tmp-test/engine/rules/technique/techniqueSpellPolicy.js')
  check('常见/普通 → 低阶', P.spellRankCapOfBook({ 总层数: 2 }) === '低阶' && P.spellRankCapOfBook({ 总层数: 3 }) === '低阶')
  check('精良/优秀 → 中阶', P.spellRankCapOfBook({ 总层数: 4 }) === '中阶' && P.spellRankCapOfBook({ 总层数: 5 }) === '中阶')
  check('稀世/史诗 → 高阶', P.spellRankCapOfBook({ 总层数: 6 }) === '高阶' && P.spellRankCapOfBook({ 总层数: 7 }) === '高阶')
  check('传说/神话 → 上阶', P.spellRankCapOfBook({ 总层数: 8 }) === '上阶' && P.spellRankCapOfBook({ 总层数: 10 }) === '上阶')
  check('越品级的阶压回上限', P.clampRankToBook('上阶', { 总层数: 4 }) === '中阶' && P.clampRankToBook('低阶', { 总层数: 8 }) === '低阶')
  check('精良是分水岭', P.isBasicSpellBook({ 总层数: 4 }) === true && P.isBasicSpellBook({ 总层数: 5 }) === false)
  check('法术数量随品级递减', P.spellCountRangeOfBook({ 总层数: 2 })[1] === 5 && P.spellCountRangeOfBook({ 总层数: 9 })[0] === 1)
  check('精良书的法术全部第一层解锁', P.normalizeSpellUnlockLayers({ 总层数: 4 }, [{ 技能名称: '火弹术', 解锁层: 3 }, { 技能名称: '火墙术', 解锁层: 2 }]).every((s) => s.解锁层 === 1))
  {
    const book = { 总层数: 8 }
    const skills = [{ 技能名称: '光耀术', 解锁层: 2 }, { 技能名称: '弧光刃', 解锁层: 1 }, { 技能名称: '金虹术', 解锁层: 6 }]
    const norm = P.normalizeSpellUnlockLayers(book, skills)
    check('优秀以上只留一个压轴', norm.filter((s) => s.解锁层 > 1).length === 1 && norm.find((s) => s.技能名称 === '金虹术').解锁层 === 6)
  }
  check('解锁层不留到数据层以外', P.normalizeSpellUnlockLayers({ 总层数: 5 }, [{ 技能名称: '大术', 解锁层: 9 }])[0].解锁层 === 4)
  {
    // [R67] 现有存档一次性放行：连压轴也压到第 1 层，且不动原对象（读档修复层正在遍历背包）
    const book = {
      总层数: 8,
      功法技能: [{ 技能名称: '甲术', 解锁层: 1 }, { 技能名称: '乙术', 解锁层: 6 }],
      层级: [{ 层: 1 }, { 层: 6, 解锁技能: ['乙术'] }],
    }
    const r = P.unlockAllSpellLayers(book)
    check('全解锁：法术全压到第1层', r.book.功法技能.every((s) => s.解锁层 === 1) && r.released === 1)
    check('全解锁：已解锁技能补齐', r.book.已解锁技能.length === 2 && r.book.已解锁技能.includes('乙术'))
    check('全解锁：层级不再写压轴解锁', r.book.层级.every((l) => !Array.isArray(l.解锁技能) || l.解锁技能.length === 0))
    check('全解锁不改原书', book.功法技能[1].解锁层 === 6)
  }

  check('伤害系数按阶', E.damagePerPoint('低阶') === 6 && E.damagePerPoint('中阶') === 9
    && E.damagePerPoint('高阶') === 13 && E.damagePerPoint('上阶') === 18)
  check('中阶五十点法力打四百五十', E.estimateDamage(50, '中阶') === 450, String(E.estimateDamage(50, '中阶')))
  check('老数字仍按旧档兜底', E.damagePerPoint(90) === 14)

  // 小阶不再由熟练档定，熟练档只管基础成功率
  const spell = (rank) => ({
    技能名称: '火球术', 阶: rank, 消耗: '法力20点', 招式: '以火球轰向对手', 效果类型: '伤害', 伤害: 180,
    属性标签: ['火'],
  })
  const cast = (grade) => T.drawSuccessRate(spell('低阶'), { 绘制等级: grade })
  check('初识基础零成', cast('初识') === 0, String(cast('初识')))
  check('掌握基础两成', cast('掌握') === 20, String(cast('掌握')))
  check('精通基础五成', cast('精通') === 50, String(cast('精通')))
  check('化境基础八成', cast('化境') === 80, String(cast('化境')))
  check('初识落笔就是废纸', T.drawTalisman(spell('低阶'), { 绘制等级: '初识' }).绘制失败 === true)
  check('不掷点只保下品', T.drawTalisman(spell('低阶'), { 绘制等级: '化境' }).符品 === '下品',
    String(T.drawTalisman(spell('低阶'), { 绘制等级: '化境' }).符品))
  check('中品九成', T.drawTalisman(spell('低阶'), { 绘制等级: '化境', 掷点: 24 }).符品 === '中品',
    String(T.drawTalisman(spell('低阶'), { 绘制等级: '化境', 掷点: 24 }).符品))
  check('下品八成', T.drawTalisman(spell('低阶'), { 绘制等级: '化境', 掷点: 78 }).威力系数 === 0.8)
  check('中阶符配青纸精良', T.drawTalisman(spell('中阶'), { 绘制等级: '化境' }).符纸 === '青符纸'
    && T.drawTalisman(spell('中阶'), { 绘制等级: '化境' }).品质.quality === '精良')
  check('上阶符配金纸', T.paperOf(spell('上阶')).名 === '金符纸', T.paperOf(spell('上阶')).名)
  check('符篆不认使用者：结算只看目标', T.talismanDamage(180, { 元素点数: { 火: 20 }, 元素: ['火'] }).最终 === 144)
}

console.log('\n[R72] 符纸符墨：纸按阶定死，墨要同系，纸墨溢档出极品')
{
  const T = await import('../.tmp-test/engine/rules/technique/talisman.js')

  const fire = {
    技能名称: '火球术', 阶: '低阶', 消耗: '法力20点', 招式: '以一团火球轰向对手',
    效果类型: '伤害', 伤害: 180, 属性标签: ['火'],
  }
  const water = {
    技能名称: '寒水咒', 阶: '低阶', 消耗: '法力15点', 招式: '聚水成锥',
    效果类型: '伤害', 伤害: 90, 属性标签: ['水'],
  }

  check('四档纸名对四阶',
    T.TALISMAN_PAPERS.map((p) => p.名).join('/') === '黄符纸/青符纸/银符纸/金符纸',
    T.TALISMAN_PAPERS.map((p) => p.名).join('/'))
  check('黄青银金只是纸色', T.TALISMAN_PAPERS.every((p) => !/金箔|玉版|玉纸/.test(p.说明)))
  check('每阶都有许多味墨', [1, 2, 3, 4].every((t) => T.inksForTier(t).length >= 5),
    [1, 2, 3, 4].map((t) => T.inksForTier(t).length).join('/'))
  check('低阶有低阶妖兽血与灵矿粉末',
    !!T.inkByName('低阶妖兽血') && T.inkByName('低阶妖兽血').阶 === 1
    && !!T.inkByName('灵矿粉末') && T.inkByName('灵矿粉末').属性 === '金')
  check('墨分五行与粗细', T.inkByName('赤砂').属性 === '火' && T.inkByName('赤砂').档次 === 2
    && T.inkByName('灶心炭').档次 === 1 && T.inkByName('地心火砂').档次 === 3)

  check('火符默认配火性墨', T.inkOf(fire) === '赤砂', T.inkOf(fire))
  check('水符默认配水性墨', T.inkByName(T.inkOf(water)).属性 === '水', T.inkOf(water))
  check('墨性不搭判逆性', T.inkFitOf(fire, T.inkByName('草木青汁')) === 'wrong')
  check('杂料判凑合', T.inkFitOf(fire, T.inkByName('低阶妖兽血')) === 'plain')

  check('纸压不住画不成',
    T.drawSuccessRate(fire, { 符纸: '青符纸', 绘制等级: '化境' }) > 0
    && T.drawSuccessRate({ ...fire, 阶: '上阶' }, { 符纸: '黄符纸', 绘制等级: '化境' }) === 0)
  check('墨太轻也留不住', T.drawSuccessRate({ ...fire, 阶: '高阶' }, { 符墨: '赤砂' }) === 0)
  check('手上功夫越熟越稳', T.drawSuccessRate(fire, { 绘制等级: '化境' }) > T.drawSuccessRate(fire, { 绘制等级: '初识' }),
    `${T.drawSuccessRate(fire, { 绘制等级: '化境' })}/${T.drawSuccessRate(fire, { 绘制等级: '初识' })}`)
  check('精料比粗料稳',
    T.drawSuccessRate(fire, { 符墨: '赤砂', 绘制等级: '掌握' }) > T.drawSuccessRate(fire, { 符墨: '灶心炭', 绘制等级: '掌握' }))
  check('逆性墨十张难成一张', T.drawSuccessRate(fire, { 符墨: '草木青汁', 绘制等级: '化境' }) < 45,
    String(T.drawSuccessRate(fire, { 符墨: '草木青汁', 绘制等级: '化境' })))

  check('不掷点只保下品', T.drawTalisman(fire, { 绘制等级: '化境' }).符品 === '下品')
  check('掷点没过线就废了', T.drawTalisman(fire, { 绘制等级: '化境', 掷点: 95 }).绘制失败 === true)
  check('擦着线过关是下品', T.drawTalisman(fire, { 绘制等级: '化境', 掷点: 76 }).符品 === '下品',
    T.drawTalisman(fire, { 绘制等级: '化境', 掷点: 76 }).符品)
  check('逆性墨成符算下品', T.drawTalisman(fire, { 绘制等级: '化境', 符墨: '草木青汁' }).符品 === '下品')
  check('纸压不住就画不成', T.drawTalisman({ ...fire, 阶: '上阶' }, { 符纸: '青符纸' }).绘制失败 === true)

  const rare = T.drawTalisman(fire, { 符纸: '青符纸', 符墨: '赤炎砂', 绘制等级: '化境' })
  check('纸墨双高一阶出极品', rare.符品 === '极品' && rare.威力系数 === 1.2, `${rare.符品}/${rare.威力系数}`)
  check('极品强两成', rare.伤害 === 216, String(rare.伤害))
  check('极品成色抬一档', rare.品质.quality === '稀世', JSON.stringify(rare.品质))
  check('极品要说清强多少', T.talismanTierText({ 符品: '极品' }) === '这符极品，比原法术强两成')
  check('纸高一阶墨同阶不算极品', T.drawTalisman(fire, { 符纸: '青符纸', 绘制等级: '化境' }).符品 !== '极品')
}

console.log('\n[R73] 精品符与画符算一次施展')
{
  const fs = await import('node:fs')
  const T = await import('../.tmp-test/engine/rules/technique/talisman.js')
  // 提示词是模板字符串，编译产物里带 @/ 别名跑不起来，直接读源文件核对
  const rules = fs.readFileSync(new URL('../src/engine/prompt/assembly/definitions/businessRules.ts', import.meta.url), 'utf8')

  const fire = {
    技能名称: '火球术', 阶: '低阶', 消耗: '法力20点', 招式: '以一团火球轰向对手',
    效果类型: '伤害', 伤害: 180, 属性标签: ['火'],
  }

  // 精品：本阶最好的那味墨，还得掷点落在最前头那一小段
  const fine = T.drawTalisman(fire, { 符墨: '赤砂', 绘制等级: '化境', 掷点: 5 })
  check('本阶好墨配好手气出精品', fine.符品 === '精品' && fine.威力系数 === 1.1, `${fine.符品}/${fine.威力系数}`)
  check('精品强一成', fine.伤害 === 198, String(fine.伤害))
  check('精品要说清强多少', T.talismanTierText({ 符品: '精品' }) === '这符精品，比原法术强一成')
  check('粗料手气再好也不出精品', T.drawTalisman(fire, { 符墨: '灶心炭', 绘制等级: '化境', 掷点: 5 }).符品 === '上品',
    T.drawTalisman(fire, { 符墨: '灶心炭', 绘制等级: '化境', 掷点: 5 }).符品)
  check('越阶的墨也出得起精品', T.drawTalisman(fire, { 符墨: '地心火砂', 绘制等级: '化境', 掷点: 1 }).符品 === '精品',
    T.drawTalisman(fire, { 符墨: '地心火砂', 绘制等级: '化境', 掷点: 1 }).符品)
  check('好墨按它自己那一阶认', T.isFineInk(T.inkByName('赤砂')) === true
    && T.isFineInk(T.inkByName('灶心炭')) === false
    && T.isFineInk(T.inkByName('地心火砂')) === true
    && T.isFineInk(T.inkByName('妖丹血')) === false)
  check('低阶水符土符也有好墨', T.inksForTier(1).some((i) => i.属性 === '水' && T.isFineInk(i))
    && T.inksForTier(1).some((i) => i.属性 === '土' && T.isFineInk(i)))
  check('不掷点没有偶然', T.drawTalisman(fire, { 符墨: '地心火砂', 绘制等级: '化境' }).符品 === '下品')
  const chance = T.gradeChanceOf(T.inkByName('赤砂'), 1, 'match')
  check('中品上品各两三成', chance.上品 <= 0.3 && chance.中品 <= 0.3 && chance.上品 + chance.中品 < 0.6,
    JSON.stringify(chance))

  // 五档威力都定死
  check('五档威力定死', T.TALISMAN_GRADE_FACTOR['下品'] === 0.8 && T.TALISMAN_GRADE_FACTOR['中品'] === 0.9
    && T.TALISMAN_GRADE_FACTOR['上品'] === 1 && T.TALISMAN_GRADE_FACTOR['精品'] === 1.1
    && T.TALISMAN_GRADE_FACTOR['极品'] === 1.2)
  check('中品说弱一成', T.talismanTierText({ 符品: '中品' }) === '这符中品，比原法术弱一成')
  check('下品说弱两成', T.talismanTierText({ 符品: '下品' }) === '这符下品，比原法术弱两成')

  // 画符算一次施展：规则要落到提示词里，否则 AI 不会去动次数
  check('画符也算施展一次', rules.includes('画符也算把那门法术施展了一次'))
  check('画废了也照算', rules.includes('不管这一张最后画成没画成'))
  check('成功率写清四档', rules.includes('初识零成、掌握两成、精通五成、化境八成'))
}

console.log('\n[预设管线] prompt_order 选取与未列入条目')
{
  const { buildPresetPlan, pickPromptOrder } = await import('../.tmp-test/engine/prompt/library/presetPipeline.js')
  const { parseStPreset } = await import('../.tmp-test/engine/prompt/library/stPresetImport.js')

  const P = (identifier, name, content) => ({ identifier, name, content, role: 'system' })
  const preset = {
    prompts: [
      P('a', '甲', '甲规则'),
      P('b', '乙', '乙规则'),
      P('c', '丙', '丙规则'),
      P('junk', '配置', '{"version":"3"}'),
    ],
    prompt_order: [
      { character_id: 100000, order: [{ identifier: 'a', enabled: true }] },
      {
        character_id: 100001,
        order: [
          { identifier: 'a', enabled: true },
          { identifier: 'b', enabled: false },
          { identifier: 'c', enabled: true },
        ],
      },
    ],
  }

  const picked = pickPromptOrder(preset)
  check('取覆盖条目最多的那份 prompt_order', picked && picked.character_id === 100001)

  const plan = buildPresetPlan(preset, {})
  check('未列入 order 的配置条目不进提示词', !plan.systemText.includes('"version"'), plan.systemText)
  check('预设里关掉的条目不进提示词', !plan.systemText.includes('乙规则'))
  check('启用条目按 order 顺序拼接', plan.systemText.startsWith('甲规则') && plan.systemText.endsWith('丙规则'), plan.systemText)
  check('未列入的原因写进诊断', plan.skipped.some((s) => s.name === '配置'))

  const noOrder = { prompts: [P('x', 'X', 'XX')], prompt_order: [] }
  check('没写 prompt_order 时仍按有内容算启用', buildPresetPlan(noOrder, {}).systemText === 'XX')

  const parsed = parseStPreset(preset)
  const byId = Object.fromEntries(parsed.entries.map((e) => [e.identifier, e]))
  check('面板与管线同判：乙 为关', byId.b && byId.b.enabled === false)
  check('面板与管线同判：配置 为关', byId.junk && byId.junk.enabled === false)
  check('面板与管线同判：丙 为开', byId.c && byId.c.enabled === true)
  // 注入位置：酒馆 INJECTION_POSITION { RELATIVE: 0, ABSOLUTE: 1 }
  const relative = { prompts: [{ identifier: 'r', name: 'R', content: '相对', role: 'system', injection_position: 0, injection_depth: 4 }], prompt_order: [{ character_id: 100000, order: [{ identifier: 'r', enabled: true }] }] }
  const absolute = { prompts: [{ identifier: 'a', name: 'A', content: '绝对', role: 'system', injection_position: 1, injection_depth: 2 }], prompt_order: [{ character_id: 100000, order: [{ identifier: 'a', enabled: true }] }] }
  check('位置 0（RELATIVE）进提示词而不是深度注入', buildPresetPlan(relative, {}).systemText === '相对' && buildPresetPlan(relative, {}).injections.length === 0)
  check('位置 1（ABSOLUTE）才进深度注入', buildPresetPlan(absolute, {}).injections.length === 1 && buildPresetPlan(absolute, {}).systemText === '')
}

console.log('\n[预设条目开关] 面板关掉的条目必须真的不发')
{
  const { buildPresetPlan } = await import('../.tmp-test/engine/prompt/library/presetPipeline.js')
  const P = (identifier, name, content, extra = {}) => ({ identifier, name, content, role: 'system', ...extra })
  // 一份典型的 ST 预设：导入那一刻「第二人称」是开的
  const preset = {
    prompts: [P('first', '第一人称', '用第一人称。'), P('second', '第二人称', '用第二人称。')],
    prompt_order: [{ character_id: 100000, order: [{ identifier: 'first', enabled: false }, { identifier: 'second', enabled: true }] }],
  }
  const before = buildPresetPlan(preset, {})
  check('导入时：第二人称在发', before.systemText.includes('用第二人称。'), before.systemText)
  check('导入时：第一人称没发', !before.systemText.includes('用第一人称。'))

  // 玩家在面板里把「第二人称」关掉、把「第一人称」打开
  const enabled = new Map([['first', true], ['second', false]])
  const after = buildPresetPlan(preset, {}, undefined, { enabled })
  check('关掉第二人称后不再发', !after.systemText.includes('用第二人称。'), after.systemText)
  check('打开第一人称后才发', after.systemText.includes('用第一人称。'), after.systemText)
  check('被关掉的条目在诊断里', after.skipped.some((s) => s.name === '第二人称'))

  // 没传开关时保持原行为（旧调用方 / 诊断用）
  check('不传开关按 raw 走', buildPresetPlan(preset, {}).systemText === before.systemText)
}

console.log('\n[正文篇幅] 上限/下限输入框与提示词规则')
{
  const L = await import('../.tmp-test/engine/prompt/narrativeLength.js')
  check('两个都空 → 不发规则', L.narrativeLengthRule({ min: 0, max: 0 }) === '')
  const both = L.narrativeLengthRule({ min: 1200, max: 2000 })
  check('上下限都填 → 写 1200–2000', both.includes('1200–2000'), both)
  check('规则声明优先于预设', both.includes('优先于预设'), both)
  const onlyMax = L.narrativeLengthRule({ min: 0, max: 1500 })
  check('只填上限 → 不超过 1500', onlyMax.includes('不超过 1500'), onlyMax)
  const onlyMin = L.narrativeLengthRule({ min: 900, max: 0 })
  check('只填下限 → 不少于 900', onlyMin.includes('不少于 900'), onlyMin)
  check('上限超过 6000 被夹', L.normalizeNarrativeLength({ min: 0, max: 99999 }).max === L.NARRATIVE_LENGTH_LIMIT)
  check('负数当不限', L.normalizeNarrativeLength({ min: -5, max: 800 }).min === 0)
  check('上下限写反会自动换过来', (() => { const n = L.normalizeNarrativeLength({ min: 2000, max: 600 }); return n.min === 600 && n.max === 2000 })())
  check('旧档 custom 档位能读', (() => { const n = L.normalizeNarrativeLength({ mode: 'custom', min: 900, max: 1500 }); return n.min === 900 && n.max === 1500 })())
  check('旧档「详尽」映射到 1200–2000', (() => { const n = L.normalizeNarrativeLength({ mode: 'detailed' }); return n.min === 1200 && n.max === 2000 })())
  check('旧档「跟随预设」映射到不限', (() => { const n = L.normalizeNarrativeLength({ mode: 'preset' }); return n.min === 0 && n.max === 0 })())
}

console.log('\n[预设正则] 界面型 HTML 面板脚本不入库')
{
  const { syncEmbeddedRegex } = await import('../.tmp-test/engine/ai/tavern/regexEngine.js')
  const base = { placement: [2], disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: false, trimStrings: [] }
  const payload = {
    regex_scripts: [
      { ...base, id: 'ui-1', scriptName: '思维链折叠面板', findRegex: '/<x>([\\s\\S]*?)<\\/x>/g', replaceString: '<!DOCTYPE html><html><body>' + 'x'.repeat(3000) + '</body></html>' },
      { ...base, id: 'tx-1', scriptName: '修剪多余思考', findRegex: '/<y>([\\s\\S]*?)<\\/y>/g', replaceString: '' },
    ],
  }
  const sync = syncEmbeddedRegex(payload, 'preset')
  check('识别到两条内置正则', sync.found === 2, JSON.stringify(sync))
  check('HTML 面板脚本被跳过、不写进正则池', sync.skipped.includes('思维链折叠面板') && sync.added === 1)
  check('文本清理脚本照常导入', sync.enabled.includes('修剪多余思考'))
}

console.log('\n[预设正则] SPreset 绑定正则 + 预设作用域')
{
  const { syncEmbeddedRegex, applyPresetRegexScope, loadRegexScripts, setRegexEnabled, saveRegexScripts } = await import('../.tmp-test/engine/ai/tavern/regexEngine.js')
  const base = { placement: [2], markdownOnly: true, promptOnly: false, runOnEdit: false, trimStrings: [], replaceString: '' }
  const script = (id, name, over = {}) => ({ ...base, id, scriptName: name, findRegex: '/x/g', ...over })

  // ① SPreset 插件把正则写在 extensions.SPreset.RegexBinding.regexes
  saveRegexScripts([])
  const spresetPreset = {
    extensions: {
      SPreset: {
        RegexBinding: {
          regexes: [script('sp-1', '思维链美化'), script('sp-2', '输入包裹', { placement: [1] })],
        },
      },
    },
  }
  const s1 = syncEmbeddedRegex(spresetPreset, 'preset', { presetId: 'pA' })
  check('识别 SPreset.RegexBinding.regexes', s1.found === 2 && s1.added === 2, JSON.stringify(s1))
  check('归入预设池并打上归属',
    loadRegexScripts().every((s) => s.__source === 'preset' && s.__presetId === 'pA'))

  // ② 与 extensions.regex_scripts 同时存在时按 id 去重，不会导入两遍
  saveRegexScripts([])
  const dual = {
    extensions: {
      regex_scripts: [script('d-1', '思维链美化')],
      SPreset: { RegexBinding: { regexes: [script('d-1', '思维链美化')] } },
    },
  }
  const s2 = syncEmbeddedRegex(dual, 'preset', { presetId: 'pA' })
  check('两份副本按 id 去重', s2.found === 1 && loadRegexScripts().length === 1, JSON.stringify(s2))

  // ③ 老写法：【勿删】绑定正则 条目里放 JSON 字符串
  saveRegexScripts([])
  const entryPreset = {
    prompts: [
      { identifier: 'main', name: '主提示词', content: '你是…' },
      {
        identifier: 'bind',
        name: '【勿删】绑定正则',
        content: JSON.stringify({ regexes: [script('e-1', '破折号抹除'), script('e-2', '单换行', { disabled: true })] }),
      },
    ],
  }
  const s3 = syncEmbeddedRegex(entryPreset, 'preset', { presetId: 'pA' })
  check('识别【勿删】绑定正则条目里的 JSON', s3.found === 2 && s3.added === 2, JSON.stringify(s3))
  check('作者写死的停用被尊重（不无脑全开）',
    s3.enabled.length === 1 && s3.keptOff.includes('单换行'), JSON.stringify(s3))
  check('没带正则的普通提示词条目不会被误读', !s3.names.includes('主提示词'))

  // ④ 作用域：切预设必须整套换
  saveRegexScripts([])
  syncEmbeddedRegex(spresetPreset, 'preset', { presetId: 'pA' })
  syncEmbeddedRegex({ extensions: { regex_scripts: [script('pb-1', 'B 的输入包裹', { placement: [1] })] } }, 'preset', { presetId: 'pB' })

  const on = () => loadRegexScripts().filter((s) => !s.disabled).map((s) => s.scriptName)
  applyPresetRegexScope('pA')
  check('激活 A：只有 A 的脚本开着', on().join(',') === '思维链美化,输入包裹', on().join(','))
  applyPresetRegexScope('pB')
  check('切到 B：A 的自动关闭，B 的打开', on().join(',') === 'B 的输入包裹', on().join(','))
  applyPresetRegexScope('pA')
  check('切回 A：按原样恢复', on().join(',') === '思维链美化,输入包裹', on().join(','))
  applyPresetRegexScope(null)
  check('没有激活预设时预设正则全部关闭', on().length === 0, on().join(','))

  // ⑤ 手动导入的（global）不参与预设作用域
  saveRegexScripts([])
  syncEmbeddedRegex(spresetPreset, 'preset', { presetId: 'pA' })
  saveRegexScripts([...loadRegexScripts(), { ...script('g-1', '我自己加的'), __source: 'global', disabled: false }])
  applyPresetRegexScope('pB')
  check('global 脚本切预设时不受影响', on().join(',') === '我自己加的', on().join(','))

  // ⑥ 用户在面板上关掉某条后，切走再切回来不会又被打开
  saveRegexScripts([])
  syncEmbeddedRegex(spresetPreset, 'preset', { presetId: 'pA' })
  setRegexEnabled('sp-1', false)
  applyPresetRegexScope('pB')
  applyPresetRegexScope('pA')
  check('用户手动关闭的选择能跨预设切换保留', !on().includes('思维链美化'), on().join(','))

  // ⑦ 老版本导入过（没有 __presetId）的条目，重新导入时被认领
  saveRegexScripts([])
  saveRegexScripts([{ ...script('old-1', '旧版导入的'), __source: 'preset', disabled: false }])
  applyPresetRegexScope('pA')
  check('没归属的老条目不会被误关', loadRegexScripts()[0].disabled === false)
  syncEmbeddedRegex({ extensions: { regex_scripts: [script('old-1', '旧版导入的')] } }, 'preset', { presetId: 'pA' })
  check('重新导入后补上归属', loadRegexScripts()[0].__presetId === 'pA')
  applyPresetRegexScope('pB')
  check('认领之后就能被别的预设关掉', loadRegexScripts()[0].disabled === true)
}

console.log('\n[预设正则] 执行层作用域过滤 + 显示缓存失效')
{
  const {
    applyRegexScripts,
    markRegexScopeChanged,
    getRegexScopeVersion,
    registerRegexPresetCatalogProvider,
    loadRegexScripts,
    saveRegexScripts,
    applyPresetRegexScope,
    getVisibleRegexScripts,
    subscribeRegexScope,
  } = await import('../.tmp-test/engine/ai/tavern/regexEngine.js')
  const base = { placement: [2], markdownOnly: true, promptOnly: false, runOnEdit: false, trimStrings: [], replaceString: '' }
  const script = (id, name, over = {}) => ({ ...base, id, scriptName: name, findRegex: '/x/g', ...over })

  // disabled 即使没同步，执行层也必须按当前预设再过滤一次
  saveRegexScripts([
    { ...script('scope-a', 'A 的脚本', { findRegex: '/x/g', replaceString: 'A' }), __source: 'preset', __presetId: 'pA', disabled: false },
    { ...script('scope-b', 'B 的脚本', { findRegex: '/y/g', replaceString: 'B' }), __source: 'preset', __presetId: 'pB', disabled: false },
    { ...script('scope-g', '全局脚本', { findRegex: '/z/g', replaceString: 'Z' }), __source: 'global', disabled: false },
  ])
  markRegexScopeChanged('pA')
  check('执行时只跑当前预设的正则，全局脚本照常', applyRegexScripts('x y z', 2, { isPrompt: true, isMarkdown: true }) === 'A y Z')
  markRegexScopeChanged('pB')
  check('切到 B 后 A 的正则不再执行', applyRegexScripts('x y z', 2, { isPrompt: true, isMarkdown: true }) === 'x B Z')
  const extra = normalizeRegexScript({ ...script('scope-extra', '本轮预设脚本', { findRegex: '/w/g', replaceString: 'E' }), __source: 'preset' })
  check('调用方显式传入的本轮预设脚本不受作用域过滤', applyRegexScripts('w', 2, { isPrompt: true, isMarkdown: true, extraScripts: [extra] }) === 'E')

  // 作用域变化要能让按文本缓存的显示层换 key
  const v1 = getRegexScopeVersion()
  markRegexScopeChanged('pA')
  const v2 = getRegexScopeVersion()
  check('作用域变化递增版本号', v2 > v1)
  markRegexScopeChanged('pA')
  check('同一作用域不重复递增', getRegexScopeVersion() === v2)

  // 旧数据按内容指纹认领回预设
  registerRegexPresetCatalogProvider(() => [
    { presetId: 'pA', scripts: [{ id: 'legacy-2', scriptName: '旧导入的脚本', findRegex: '/q/g', replaceString: 'Q', placement: [2] }] },
  ])
  saveRegexScripts([{ ...script('legacy-2', '旧导入的脚本', { findRegex: '/q/g', replaceString: 'Q' }), disabled: false }])
  applyPresetRegexScope('pA')
  check('没打标的老数据按内容指纹认领预设', loadRegexScripts()[0].__presetId === 'pA')

  // [设置页显示层] 只列当前预设的正则 + 手动导入的，别家的正则不显示
  saveRegexScripts([
    { ...script('vis-a', 'A 的脚本', { findRegex: '/x/g' }), __source: 'preset', __presetId: 'pA', disabled: false },
    { ...script('vis-b', 'B 的脚本', { findRegex: '/y/g' }), __source: 'preset', __presetId: 'pB', disabled: true },
    { ...script('vis-g', '我自己加的', { findRegex: '/z/g' }), __source: 'global', disabled: false },
  ])
  const namesOf = (id) => getVisibleRegexScripts(id).map((s) => s.scriptName).join(',')
  check('当前预设只显示自己的正则 + 全局脚本', namesOf('pA') === 'A 的脚本,我自己加的', namesOf('pA'))
  check('切到 B：A 的隐藏，B 的显示（哪怕它是关的也照列）', namesOf('pB') === 'B 的脚本,我自己加的', namesOf('pB'))
  check('无激活预设时预设正则都隐藏，只剩手动脚本', namesOf(null) === '我自己加的', namesOf(null))
  check('显示过滤不改开关状态', loadRegexScripts().find((s) => s.id === 'vis-b').disabled === true)

  // [订阅] 作用域变化通知 UI 刷新；同一作用域不重复通知
  // 先把作用域（含通知基线）钉到一个无关 id，保证后面两次 apply 都是真变化
  applyPresetRegexScope('__sub_init__')
  const seen = []
  const off = subscribeRegexScope((id) => seen.push(id))
  applyPresetRegexScope('pA')
  applyPresetRegexScope('pA')
  applyPresetRegexScope('pB')
  check('切预设通知订阅者且同作用域不重复', seen.join(',') === 'pA,pB', seen.join(','))
  off()
  applyPresetRegexScope('pA')
  check('退订后不再收到通知', seen.join(',') === 'pA,pB', seen.join(','))
}

// ───────────── NPC 衣着/行囊落库 ─────────────
// 2026-11-26 实测：正文写足了两套 cos 服、常服、行李箱，数据里一件都没有，
// 人物背包只剩系统补的三件默认行头，界面上看不出这个人穿了什么。
console.log('\n[R63] NPC 衣着/行囊：槽里的名字落成物品 + 装备真的生效')
{
  const M = await import('../.tmp-test/engine/rules/item/npcEquipMaterialize.js')
  const S = await import('../.tmp-test/engine/rules/character/characterStats.js')

  // 一、写在槽里的只是名字
  const 甲 = { 名字: '王心语', 背包: { 物品: {} }, 装备: { 上身外: '常服', 下身外: 'cos 服' } }
  check('槽里只有名字时会被落成物品', M.materializeNpcEquipItems(甲) === true)
  check('槽改成真正的物品ID', 甲.装备.上身外 === 'npc_slot_上身外', String(甲.装备.上身外))
  check('背包里补出这两件', Object.keys(甲.背包.物品).length === 2, JSON.stringify(Object.keys(甲.背包.物品)))
  check('补出来的物品带名称与部位', 甲.背包.物品.npc_slot_上身外?.名称 === '常服' && 甲.背包.物品.npc_slot_上身外?.装备部位 === '上身外')
  check('再跑一次不新增（幂等）', M.materializeNpcEquipItems(甲) === false && Object.keys(甲.背包.物品).length === 2)

  // 二、背包里本来就有同名物品（只是 AI 写了名字没写 ID）
  const 乙 = { 名字: '韩立', 背包: { 物品: { it_9: { 物品ID: 'it_9', 名称: '青衫', 类型: '装备' } } }, 装备: { 上身外: '青衫' } }
  check('背包有同名件时改成真ID', M.materializeNpcEquipItems(乙) === true && 乙.装备.上身外 === 'it_9', String(乙.装备.上身外))

  // 三、默认行头不动
  const 丙 = { 名字: '路人', 背包: { 物品: { npc_default_top: { 物品ID: 'npc_default_top', 名称: '灰布短褐', 类型: '装备', 默认填充: true } } }, 装备: { 上身外: 'npc_default_top' } }
  check('默认行头不被当成脏数据', M.materializeNpcEquipItems(丙) === false && Object.keys(丙.背包.物品).length === 1)

  // 四、整档扫描
  const 档 = { 社交: { 关系: { 甲: { 名字: '甲', 背包: { 物品: {} }, 装备: { 足部: '布鞋' } }, 乙: { 名字: '乙', 背包: { 物品: {} } } } } }
  check('整档扫描只动有问题的那个', M.materializeAllNpcEquip(档) === 1)

  // 五、仪容.衣着 → 装备栏（2026-11-30：成人向只写仪容，装备栏永远三件默认）
  const 丁 = {
    名字: '林晚',
    背包: {
      物品: {
        npc_default_top: { 物品ID: 'npc_default_top', 名称: '灰布短褐', 类型: '装备', 默认填充: true },
        npc_default_bottom: { 物品ID: 'npc_default_bottom', 名称: '灰布长裤', 类型: '装备', 默认填充: true },
        npc_default_shoes: { 物品ID: 'npc_default_shoes', 名称: '布鞋', 类型: '装备', 默认填充: true },
      },
    },
    装备: { 上身外: 'npc_default_top', 下身外: 'npc_default_bottom', 足部: 'npc_default_shoes' },
    仪容: { 衣着: ['白色衬衫', '黑色百褶裙', '乐福鞋'] },
  }
  check('仪容衣着会落成装备', M.materializeNpcOutfitFromSplendor(丁) === true)
  check('上衣槽换成真衣物', 丁.背包.物品[丁.装备.上身外]?.名称 === '白色衬衫', String(丁.背包.物品[丁.装备.上身外]?.名称))
  check('裙子进下装槽', 丁.背包.物品[丁.装备.下身外]?.名称 === '黑色百褶裙', String(丁.背包.物品[丁.装备.下身外]?.名称))
  check('鞋进足部槽', 丁.背包.物品[丁.装备.足部]?.名称 === '乐福鞋', String(丁.背包.物品[丁.装备.足部]?.名称))
  check('落成的衣物带装备部位', 丁.背包.物品[丁.装备.上身外]?.装备部位 === '上身外')
  check('默认行头被顶掉不留在背包', !丁.背包.物品.npc_default_top && !丁.背包.物品.npc_default_bottom && !丁.背包.物品.npc_default_shoes)
  check('再跑一次不改动（幂等）', M.materializeNpcOutfitFromSplendor(丁) === false)
  丁.仪容.衣着 = ['白色衬衫', '酒红色长裙', '乐福鞋']
  check('仪容换装会更新同一格', M.materializeNpcOutfitFromSplendor(丁) === true && 丁.背包.物品[丁.装备.下身外]?.名称 === '酒红色长裙')

  // 六、正文/玩家明确写下的装备优先，不能被仪容覆盖
  const 戊 = {
    名字: '赵',
    背包: { 物品: { real1: { 物品ID: 'real1', 名称: '皮夹克', 类型: '装备' } } },
    装备: { 上身外: 'real1' },
    仪容: { 衣着: ['白色衬衫', '牛仔裤'] },
  }
  check('显式装备不被仪容覆盖', M.materializeNpcOutfitFromSplendor(戊) === true && 戊.装备.上身外 === 'real1', String(戊.装备.上身外))
  check('没占的槽仍由仪容补上', 戊.背包.物品[戊.装备.下身外]?.名称 === '牛仔裤', String(戊.背包.物品[戊.装备.下身外]?.名称))

  // 七、整档扫描把「只写了仪容」的人也算进来
  const 档2 = { 社交: { 关系: { a: { 名字: 'a', 背包: { 物品: {} }, 仪容: { 衣着: ['牛仔裤'] } }, b: { 名字: 'b', 背包: { 物品: {} } } } } }
  check('整档扫描会处理仪容衣着', M.materializeAllNpcEquip(档2) === 1)

  // 五、装备要真的算进九项
  const 玄铁甲 = { 物品ID: 'a1', 名称: '玄铁甲', 类型: '装备', 装备增幅: { 防御值: 20, 后天八司: { 气血: 4, 体魄: 3 } } }
  const 基础 = {
    名字: '张三', 境界: { 名称: '练气', 阶段: '初期' },
    先天八司: { 气血: 10, 体魄: 10, 灵性: 10, 精神: 10, 身法: 10, 悟性: 10, 气运: 10, 魅力: 10 },
    后天八司: { 气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0 },
    属性: { 血量: { 当前: 100, 上限: 100 }, 法力: { 当前: 0, 上限: 0 }, 神识: { 当前: 100, 上限: 100 } },
    背包: { 物品: {} },
  }
  const 裸 = S.npcStatsOf(基础)
  const 穿 = S.npcStatsOf({ ...基础, 背包: { 物品: { a1: 玄铁甲 } }, 装备: { 上身外: 'a1' } })
  check('装备的防御值算进防御', 穿.防御 === 裸.防御 + 26, `${裸.防御} → ${穿.防御}`)
  check('装备的气血抬血量上限', 穿.血量 === 裸.血量 + 40, `${裸.血量} → ${穿.血量}`)
  const 粗布 = { 物品ID: 'r1', 名称: '灰布短褐', 类型: '装备', 默认填充: true, 装备增幅: { 防御值: 99, 后天八司: { 气血: 99 } } }
  const 穿默认 = S.npcStatsOf({ ...基础, 背包: { 物品: { r1: 粗布 } }, 装备: { 上身外: 'r1' } })
  check('默认行头一点增幅都不给', 穿默认.血量 === 裸.血量 && 穿默认.防御 === 裸.防御, `${穿默认.血量}/${穿默认.防御}`)
}

// ───────────── 高层物品操作 / 不变量 / 履历 / 回合审计 ─────────────
// 参考万象 App 的四条做法：语义级 Op、不变量、物品履历、回合后审计。
console.log('\n[R74] 高层物品操作：give / equip / unequip 展开成底层 set')
{
  const O = await import('../.tmp-test/engine/rules/item/itemOps.js')
  const save = () => ({ 角色: { 背包: { 物品: {} }, 装备: {} }, 社交: { 关系: {} } })

  const ctx1 = O.createItemOpContext(save())
  const give = O.expandHighLevelItemOp({ action: 'give', key: '角色', value: { 名称: '青锋剑' } }, ctx1)
  check('give 展开成一条背包 set', give && give.length === 1 && give[0].action === 'set')
  check('give 落在 角色.背包.物品.{ID}', /^角色\.背包\.物品\.item_/.test(give[0].key), give?.[0]?.key)
  check('give 补齐物品字段', give[0].value.类型 === '装备' && give[0].value.数量 === 1)
  check('没说要穿就不占槽', !give.some((c) => c.key.includes('.装备.')))
  check('没说要穿也把推出的部位记下', give[0].value.装备部位 === '法宝1', String(give[0].value.装备部位))

  const ctx2 = O.createItemOpContext(save())
  const give2 = O.expandHighLevelItemOp(
    { action: 'give', key: '社交.关系.林晚', value: { 名称: '黑色风衣', 装备部位: '外套' } },
    ctx2,
  )
  check('带部位时同时占槽', give2.length === 2 && give2[1].key === '社交.关系.林晚.装备.外套', JSON.stringify(give2.map((c) => c.key)))
  check('占槽的值就是物品ID', give2[1].value === give2[0].value.物品ID)
  check('物品各自标已装备', give2[0].value.已装备 === true && give2[0].value.装备部位 === '外套')

  const equipSameBatch = O.expandHighLevelItemOp({ action: 'equip', key: '社交.关系.林晚', value: '黑色风衣' }, ctx2)
  check(
    '同一批里刚 give 的东西 equip 找得到',
    equipSameBatch && equipSameBatch.some((c) => c.key === '社交.关系.林晚.装备.外套' && c.value === give2[0].value.物品ID),
    JSON.stringify(equipSameBatch),
  )

  const ctx3 = O.createItemOpContext({
    角色: { 背包: { 物品: { it1: { 物品ID: 'it1', 名称: '百褶裙', 类型: '装备', 数量: 1 } } }, 装备: {} },
    社交: { 关系: {} },
  })
  const e2 = O.expandHighLevelItemOp({ action: 'equip', key: '角色', value: '百褶裙' }, ctx3)
  check('按名字在存档里找到并占下装槽', e2.some((c) => c.key === '角色.装备.下身外' && c.value === 'it1'), JSON.stringify(e2))
  check('顺手把已装备标成 true', e2.some((c) => c.key === '角色.背包.物品.it1.已装备' && c.value === true))

  const e3 = O.expandHighLevelItemOp({ action: 'equip', key: '角色', value: { 名称: '白玉簪' } }, ctx3)
  check(
    '行囊里没有时连物品一起补上',
    e3.length === 2 && e3[0].key.startsWith('角色.背包.物品.') && e3[1].key === '角色.装备.头部',
    JSON.stringify(e3.map((c) => c.key)),
  )

  const ctx4 = O.createItemOpContext({
    角色: { 背包: { 物品: { it1: { 物品ID: 'it1', 名称: '百褶裙', 数量: 1 } } }, 装备: { 下身外: 'it1' } },
    社交: { 关系: {} },
  })
  const u1 = O.expandHighLevelItemOp({ action: 'unequip', key: '角色', value: '下身外' }, ctx4)
  check('卸下按槽名', u1[0].key === '角色.装备.下身外' && u1[0].value === null)
  check('卸下顺手把已装备改回 false', u1.some((c) => c.key === '角色.背包.物品.it1.已装备' && c.value === false))
  const u2 = O.expandHighLevelItemOp({ action: 'unequip', key: '角色', value: '百褶裙' }, ctx4)
  check('卸下按物品名也认', u2 && u2[0].key === '角色.装备.下身外')

  check('普通 set 不归这一层', O.expandHighLevelItemOp({ action: 'set', key: '角色.属性.血量.当前', value: 1 }, ctx3) === null)
  check('key 不是某人的行囊就不接', O.expandHighLevelItemOp({ action: 'give', key: '世界.信息', value: 'x' }, ctx3) === null)
  check('角色.背包.物品 也认作玩家', O.resolveItemOwner('角色.背包.物品')?.base === '角色')
  check('NPC 带后缀的 key 也认得出', O.resolveItemOwner('社交.关系.林晚.装备')?.base === '社交.关系.林晚')
}

console.log('\n[R75] 装备不变量：槽位指向空气 / 放错格 / 重复 / 数量 / 键ID 不一致')
{
  const I = await import('../.tmp-test/engine/settle/equipmentInvariants.js')

  const s1 = { 角色: { 背包: { 物品: {} }, 装备: { 上身外: 'ghost' } } }
  const r1 = I.checkEquipmentInvariants(s1)
  check('槽位指向空气会被清掉', s1.角色.装备.上身外 === undefined, String(s1.角色.装备.上身外))
  check('记下 dangling', r1.issues.some((i) => i.code === 'dangling' && i.fixed))

  const s2 = {
    角色: {
      背包: { 物品: { skirt: { 物品ID: 'skirt', 名称: '百褶裙', 类型: '装备', 装备部位: '下身外', 数量: 1 } } },
      装备: { 头部: 'skirt' },
    },
  }
  const r2 = I.checkEquipmentInvariants(s2)
  check('放错格会被搬到该去的格', s2.角色.装备.头部 === undefined && s2.角色.装备.下身外 === 'skirt', JSON.stringify(s2.角色.装备))
  check('记下 mismatch', r2.issues.some((i) => i.code === 'mismatch'))
  check('修完再跑无改动（幂等）', I.checkEquipmentInvariants(s2).repaired === 0)

  const s3 = {
    角色: {
      背包: { 物品: { a: { 物品ID: 'a', 名称: '青衫', 类型: '装备', 装备部位: '上身外', 数量: 1 } } },
      装备: { 上身外: 'a', 外套: 'a' },
    },
  }
  I.checkEquipmentInvariants(s3)
  check('同一件占两格只留一格', s3.角色.装备.上身外 === 'a' && s3.角色.装备.外套 === undefined, JSON.stringify(s3.角色.装备))

  const s4 = { 角色: { 背包: { 物品: { m: { 物品ID: 'm', 名称: '牛奶', 类型: '材料', 数量: 2 } } }, 装备: { 左手: 'm' } } }
  const r4 = I.checkEquipmentInvariants(s4)
  check('非装备塞进槽会退回背包', s4.角色.装备.左手 === undefined && r4.issues.some((i) => i.code === 'not-equipment'))

  const s5 = { 角色: { 背包: { 物品: { k1: { 物品ID: 'other', 名称: '铁剑', 类型: '装备', 数量: 0, 已装备: true } } }, 装备: {} } }
  I.checkEquipmentInvariants(s5)
  check('数量为 0 归一成 1', s5.角色.背包.物品.k1.数量 === 1, String(s5.角色.背包.物品.k1.数量))
  check('背包键与物品ID 对齐', s5.角色.背包.物品.k1.物品ID === 'k1')
  check('已装备标记与槽位脱节会清掉', s5.角色.背包.物品.k1.已装备 === false)

  const s6 = {
    社交: {
      关系: {
        王: {
          名字: '王',
          背包: { 物品: { npc_default_top: { 物品ID: 'npc_default_top', 名称: '灰布短褐', 类型: '装备', 默认填充: true, 数量: 1, 装备增幅: { 防御值: 9 } } } },
          装备: { 上身外: 'npc_default_top' },
        },
      },
    },
  }
  const r6 = I.checkEquipmentInvariants(s6)
  check(
    '默认行头带增幅只报不修',
    r6.issues.some((i) => i.code === 'default-bonus' && !i.fixed) && s6.社交.关系.王.背包.物品.npc_default_top.装备增幅.防御值 === 9,
  )
  check('脏槽位能被点名', I.danglingSlotsOf({ 角色: { 背包: { 物品: {} }, 装备: { 足部: '鞋1' } } }).length === 1)

  // 老档（只有 装备1-6 匿名槽）里 已装备 是唯一线索，不能被当成脏标记清掉
  const s7 = {
    角色: {
      背包: { 物品: { s: { 物品ID: 's', 名称: '青衫', 类型: '装备', 装备部位: '上身外', 数量: 1, 已装备: true }, other: { 物品ID: 'other', 名称: '铁剑', 类型: '装备', 数量: 1 } } },
      装备: { 装备1: 'other' },
    },
  }
  I.checkEquipmentInvariants(s7)
  check('老档匿名槽：已装备标记留着给迁移用', s7.角色.背包.物品.s.已装备 === true)
}

console.log('\n[R76] 物品履历：获得 / 消耗 / 装备 / 卸下 / 转手')
{
  const H = await import('../.tmp-test/engine/rules/item/itemHistory.js')

  const before = { 角色: { 背包: { 物品: {} }, 装备: {} } }
  const after = {
    角色: {
      背包: { 物品: { i1: { 物品ID: 'i1', 名称: '青锋剑', 类型: '装备', 数量: 1 } } },
      装备: { 法宝1: 'i1' },
    },
  }
  const r1 = H.recordTurnItemHistory(before, after, '第三年 二月初三')
  check('新东西记获得', r1.获得 === 1, JSON.stringify(r1))
  check('占槽记装备', r1.装备 === 1)
  check(
    '履历落在物品身上',
    H.itemHistoryOf(after.角色.背包.物品.i1).map((e) => e.事件).join(',') === '获得,装备',
    H.itemHistoryOf(after.角色.背包.物品.i1).map((e) => e.事件).join(','),
  )

  const afterMore = { 角色: { 背包: { 物品: { i1: { 物品ID: 'i1', 名称: '青锋剑', 类型: '装备', 数量: 3 } } }, 装备: { 法宝1: 'i1' } } }
  H.recordTurnItemHistory(after, afterMore, 't')
  check('数量变多记获得', H.itemHistoryOf(afterMore.角色.背包.物品.i1).some((e) => e.事件 === '获得' && e.数量 === 2))
  H.recordTurnItemHistory(afterMore, after, 't2')
  check('数量变少记消耗', H.itemHistoryOf(after.角色.背包.物品.i1).some((e) => e.事件 === '消耗' && e.说明 === '3 → 1'))

  const hp = { 履历: [] }
  for (let i = 0; i < 30; i += 1) H.recordItemHistory(hp, { 事件: '获得', 说明: `第${i}次` })
  check('履历封顶 24 条', H.itemHistoryOf(hp).length === 24)
  check('丢的是最老的', H.itemHistoryOf(hp)[0].说明 === '第6次', H.itemHistoryOf(hp)[0].说明)
  check('连续重复的条目不刷屏', H.recordItemHistory(hp, { 事件: '获得', 说明: '第29次' }) === false)
  check('履历能写成文案', H.itemHistoryLines(hp).length === 24 && typeof H.itemHistoryLines(hp)[0] === 'string')

  const tBefore = {
    角色: { 背包: { 物品: { g1: { 物品ID: 'g1', 名称: '玉簪', 数量: 1 } } }, 装备: {} },
    社交: { 关系: { 林晚: { 名字: '林晚', 背包: { 物品: {} } } } },
  }
  const tAfter = {
    角色: { 背包: { 物品: {} }, 装备: {} },
    社交: { 关系: { 林晚: { 名字: '林晚', 背包: { 物品: { g1: { 物品ID: 'g1', 名称: '玉簪', 数量: 1 } } } } } },
  }
  const r3 = H.recordTurnItemHistory(tBefore, tAfter, 't')
  check('跨人移动记转手', r3.转手 === 1, JSON.stringify(r3))
  check('转手写在接收方那件上', H.itemHistoryOf(tAfter.社交.关系.林晚.背包.物品.g1)[0].事件 === '转手')

  const dAfter = { 角色: { 背包: { 物品: { d1: { 物品ID: 'd1', 名称: '粗布', 默认填充: true, 数量: 1 } } }, 装备: { 上身外: 'd1' } } }
  check('默认行头不刷履历', H.recordTurnItemHistory({ 角色: { 背包: { 物品: {} }, 装备: {} } }, dAfter, 't').获得 === 0)
}

console.log('\n[R77] 回合审计：正文有、数据没有')
{
  const A = await import('../.tmp-test/engine/settle/itemAudit.js')
  const cfg = { enabled: true, autoRepair: true }
  const blank = (npc = true) => ({
    角色: { 背包: { 物品: {} }, 装备: {} },
    社交: { 关系: npc ? { 林晚: { 名字: '林晚', 背包: { 物品: {} }, 装备: {} } } : {} },
  })

  const s1 = blank()
  const r1 = A.runItemAudit('林晚把风衣披上，说夜里风大。', s1, JSON.parse(JSON.stringify(s1)), { config: cfg, timeText: 't' })
  check('正文写了却没数据 → 补录一件', r1.repaired === 1, JSON.stringify(r1.issues))
  check('补录归到那个人名下', r1.issues[0]?.owner === '林晚')
  const added = s1.社交.关系.林晚.背包.物品[r1.issues[0]?.itemId]
  check('补录物品带来源标记', added && added.来源 === '正文补录' && added.待确认 === true)
  check('穿戴类顺手占槽', s1.社交.关系.林晚.装备.外套 === r1.issues[0]?.itemId, String(s1.社交.关系.林晚.装备.外套))
  check('补录同时写一条履历', added && A && added.履历?.[0]?.事件 === '补录')

  const s2 = blank(false)
  s2.角色.背包.物品 = { w1: { 物品ID: 'w1', 名称: '风衣', 数量: 1 } }
  check(
    '行囊里已有同名件就不补',
    A.runItemAudit('我把风衣披上。', s2, JSON.parse(JSON.stringify(s2)), { config: cfg }).repaired === 0,
  )

  const s3 = blank(false)
  s3.角色.背包.物品 = { n1: { 物品ID: 'n1', 名称: '某个盒子', 数量: 1 } }
  check(
    '本回合已经有进账的不再补',
    A.runItemAudit('我拿起一把长剑。', s3, blank(false), { config: cfg }).repaired === 0,
  )

  const s4 = blank()
  const off = A.runItemAudit('林晚把风衣披上。', s4, JSON.parse(JSON.stringify(s4)), { config: { enabled: false, autoRepair: true } })
  check('关掉总开关就完全不动', off.issues.length === 0 && Object.keys(s4.社交.关系.林晚.背包.物品).length === 0)

  const s5 = blank()
  const onlyLog = A.runItemAudit('林晚把风衣披上。', s5, JSON.parse(JSON.stringify(s5)), { config: { enabled: true, autoRepair: false } })
  check('关掉补录只记缺口', onlyLog.issues.length === 1 && onlyLog.repaired === 0 && onlyLog.issues[0].reason.includes('仅记录'))
  check('只记日志时不改存档', Object.keys(s5.社交.关系.林晚.背包.物品).length === 0)

  const s6 = blank(false)
  check('否定句不算', A.runItemAudit('我没有接过那柄剑。', s6, blank(false), { config: cfg }).issues.length === 0)

  const s7 = blank(false)
  const many = A.runItemAudit('我拿起一柄长剑。我拿起一把短刀。我拿起一杆长枪。我拿起一只铁锤。我拿起一面盾牌。', s7, blank(false), { config: cfg })
  check('补录每回合封顶 4 件', many.repaired === 4, String(many.repaired))
  check('超出的那条记明原因', many.issues.some((i) => (i.reason || '').includes('上限')))

  const claims = A.extractItemClaims('林晚接过一只油纸包，转身就走。', blank())
  check('能抽出「谁·拿了·什么」', claims.length === 1 && claims[0].phrase === '油纸包', JSON.stringify(claims))
  check('摘要文案不为空', A.itemAuditSummary(r1).includes('补录'))
}

console.log('\n[R78] 装备生成器：模型只给意图，数值由表出')
{
  const G = await import('../.tmp-test/engine/rules/item/itemGenerator.js')
  const O = await import('../.tmp-test/engine/rules/item/itemOps.js')

  const spec = { 类型: '装备', 品质: '精良', 部位: '左手', 意向: '护腕' }
  const g1 = G.generateItemFromSpec(spec)
  check('生成器出成品', !!g1 && !!g1.item.名称, JSON.stringify(g1))
  check('带物品ID与数量', /^equip_/.test(String(g1.item.物品ID)) && g1.item.数量 === 1)
  check('品质归成 {quality,grade}', g1.item.品质?.quality === '精良' && g1.item.品质?.grade === 3)
  check('部位落在左手并挂装饰标签', g1.item.装备部位 === '左手' && g1.item.类别标签.includes('装饰'))
  check('衣裳给防御', Number(g1.item.装备增幅?.防御值) > 0, JSON.stringify(g1.item.装备增幅))
  check('标成程序生成', g1.item.生成方式 === '装备生成器')

  const g2 = G.generateItemFromSpec(spec)
  check('同 spec 同名', g1.item.名称 === g2.item.名称, `${g1.item.名称} / ${g2.item.名称}`)
  check('同 spec 同增幅（同名同强度）', JSON.stringify(g1.item.装备增幅) === JSON.stringify(g2.item.装备增幅))

  const g3 = G.generateItemFromSpec({ ...spec, 意向: '护心镜' })
  check('换意向就换一件', g3.item.名称 !== g1.item.名称, `${g1.item.名称} / ${g3.item.名称}`)

  const low = G.generateItemFromSpec({ 类型: '装备', 品质: '常见', 部位: '外套', 意向: '披风' })
  const top = G.generateItemFromSpec({ 类型: '装备', 品质: '神话', 部位: '外套', 意向: '披风' })
  check(
    '品质越高防御越高',
    Number(top.item.装备增幅.防御值) > Number(low.item.装备增幅.防御值) + 5,
    `${low.item.装备增幅.防御值} → ${top.item.装备增幅.防御值}`,
  )
  check('神话戴品阶定语', top.item.名称.length > low.item.名称.length, `${low.item.名称} / ${top.item.名称}`)
  check(
    '史诗以上多给一项后天八司',
    Object.keys(top.item.装备增幅).length === Object.keys(low.item.装备增幅).length + 1,
    JSON.stringify([low.item.装备增幅, top.item.装备增幅]),
  )

  const treasure = G.generateItemFromSpec({ 类型: '装备', 品质: '优秀', 部位: '法宝1', 意向: '飞剑' })
  check('法宝给修炼速度', Number(treasure.item.装备增幅?.修炼速度) > 0, JSON.stringify(treasure.item.装备增幅))
  check('法宝挂法宝标签', treasure.item.类别标签.includes('法宝'))

  const modern = G.generateItemFromSpec({ 类型: '装备', 品质: '精良', 部位: '左手', 意向: '护腕', 世界基调: '现代' })
  const xiuWords = ['玄铁', '寒铁', '星陨', '赤精', '紫金', '寒玉', '灵玉', '紫髓', '暖玉', '流云纱', '冰蚕丝', '鲛绡', '火浣布']
  check('现代世界不出修仙材质', !xiuWords.some((w) => modern.item.名称.includes(w)), modern.item.名称)

  const named = G.generateItemFromSpec({ 类型: '装备', 名称: '青锋剑' })
  check('给了名字就用给的', named.item.名称 === '青锋剑')
  const pill = G.generateItemFromSpec({ 类型: '丹药', 品质: '精良', 意向: '回春丹' })
  check('丹药不塞装备增幅', !pill.item.装备增幅)
  check('丹药名不拼材质', pill.item.名称 === '回春丹', pill.item.名称)

  check('spec 判定：只给意图算 spec', G.isItemSpec(spec) === true)
  check('spec 判定：有名字的是成品', G.isItemSpec({ 名称: '青锋剑', 类型: '装备' }) === false)
  check('spec 判定：字符串不算', G.isItemSpec('青锋剑') === false)
  check('回执摘要含名字', G.itemGenSummary(g1).includes(g1.item.名称))

  const save = () => ({ 角色: { 背包: { 物品: {} }, 装备: {} }, 社交: { 关系: {} }, 世界: { 世界名称: '青云界' } })
  const ctxA = O.createItemOpContext(save())
  const out = O.expandHighLevelItemOp({ action: 'give', key: '角色', value: spec }, ctxA)
  check('give 认 spec 并补成完整物品', !!out && out.length === 1 && !!out[0].value.装备增幅, JSON.stringify(out?.map((c) => c.key)))
  check('spec 写法不替玩家穿上', !out.some((c) => c.key.includes('.装备.')))
  check('生成的东西记进上下文', ctxA.generated.length === 1 && ctxA.generated[0].includes('护腕'), JSON.stringify(ctxA.generated))

  const ctxB = O.createItemOpContext(save())
  const outB = O.expandHighLevelItemOp(
    { action: 'give', key: '角色', value: { ...spec, 部位: '法宝1', 意向: '玉简' } },
    ctxB,
  )
  check('法宝 spec 落法宝栏', outB[0].value.装备部位 === '法宝1' && outB[0].value.类别标签.includes('法宝'))

  const ctxC = O.createItemOpContext(save())
  const outC = O.expandHighLevelItemOp({ action: 'give', key: '角色', value: { 名称: '青锋剑' } }, ctxC)
  check('有名字的老写法照旧', outC.length === 1 && outC[0].value.名称 === '青锋剑')
  check('老写法不惊动生成器', ctxC.generated.length === 0)
}

console.log('\n[R79] 动作名容错：delta 当增量，sub 当减法')
{
  const C = await import('../.tmp-test/engine/settle/commandActions.js')

  const a = { action: 'delta', key: '角色.属性.血量.当前', value: 10 }
  const r1 = C.rewriteCommandAction(a)
  check('delta → add', a.action === 'add' && r1?.to === 'add')
  check('delta 的值不动', a.value === 10)

  const b = { action: 'add', key: 'x', value: 1 }
  check('本来认识的动作不动', C.rewriteCommandAction(b) === null && b.action === 'add')

  const c = { action: '增量', key: 'x', value: 2 }
  check('中文「增量」也认', C.rewriteCommandAction(c) !== null && c.action === 'add')

  const d = { action: 'sub', key: 'x', value: 5 }
  check('sub → add + 负值', C.rewriteCommandAction(d) !== null && d.action === 'add' && d.value === -5)

  const e = { action: 'sub', key: 'x', value: -5 }
  check('sub 的负值不会被翻成加', e.action === 'sub')
  C.rewriteCommandAction(e)
  check('sub 负数取反后仍是减', e.value === -5)

  const f = { action: 'decrease', key: 'x', value: '3' }
  check('sub 非数字不动，留给校验拒', C.rewriteCommandAction(f) === null && f.action === 'decrease')

  const g = { action: 'replace', key: 'x', value: 1 }
  check('replace 故意不接', C.rewriteCommandAction(g) === null)
  const h = { action: 'remove', key: 'x' }
  check('remove 故意不接', C.rewriteCommandAction(h) === null)
  check('非对象不炸', C.rewriteCommandAction(null) === null && C.rewriteCommandAction('x') === null)
}

console.log('\n[R80] 未应用回执：被拒的指令要看得见')
{
  const F = await import('../.tmp-test/engine/settle/applyReceipt.js')

  const rejected = {
    key: '❌ 无效指令（已拒绝）',
    action: 'validation_error',
    newValue: { command: '{"action":"set","key":"角色.属性.血量"}', errors: ['缺少 当前 字段'] },
  }
  const failed = {
    key: '? 执行失败',
    action: 'execution_error',
    newValue: { command: '{}', error: 'ADD操作要求数值类型' },
  }
  const rollback = {
    key: '❌ 指令已回滚',
    action: 'rollback',
    newValue: { mode: 'atomic', reason: '结构严重损坏', validationErrors: ['角色 缺失'] },
  }

  const r1 = F.applyReceiptOf({ changes: [rejected] })
  check('回执：一条被拒', !!r1 && r1.rejected === 1 && r1.failed === 0 && r1.rolledBack === false)
  check('回执有结论句', r1.headline.includes('1 条指令未应用'), r1.headline)
  check('回执带原因细项', r1.lines.some((l) => l.includes('缺少 当前 字段')), JSON.stringify(r1.lines))

  const r2 = F.applyReceiptOf({ changes: [rejected, failed] })
  check('回执：被拒与报错分开数', r2.rejected === 1 && r2.failed === 1 && r2.unapplied === 2)

  const r3 = F.applyReceiptOf({ changes: [failed, rollback] })
  check('回执：整批回滚单独标出', r3.rolledBack === true && r3.headline.includes('回滚'), r3.headline)

  check('回执：回滚但零条失败也算', F.applyReceiptOf({ changes: [rollback] }).unapplied === 0)
  check('没出错就没有回执', F.applyReceiptOf({ changes: [{ key: 'a', action: 'set', newValue: 1 }] }) === null)
  check('空日志不炸', F.applyReceiptOf(undefined) === null)
  check('脏数据不炸', F.applyReceiptOf({ changes: [null, 1, 'x'] }) === null)
  check('细项最多八条', (() => {
    const many = Array.from({ length: 20 }, () => rejected)
    return F.applyReceiptOf({ changes: many }).lines.length <= 8
  })())
}

console.log('\n[R81] 判定台账：程序核账，模型只给类型与难度')
{
  const L = await import('../.tmp-test/engine/settle/judgementLedger.js')

  const round = {
    幸运点: 5,
    气运: 4,
    幸运下限: -6,
    幸运上限: 10,
    状态修正: -2,
    境界名: '练气三层',
    境界加成: 5,
    环境: { 灵气浓度: 30, 修炼: 3, 炼制: 0, 战斗: 1 },
    分项: {
      战斗攻: { 属性加权: 30, 基础: 40 },
      修炼: { 属性加权: 50, 基础: 60 },
    },
  }
  L.rememberRound(round)
  check('台账记住了这一轮', L.lastRound()?.幸运点 === 5)

  const ok = '他抬手一剑。〔战斗攻:成功,判定值:44,难度:44,基础:40,幸运:+5,环境:+1,状态:-2〕收剑。'
  const s1 = L.settleJudgementText(ok, round)
  check('算得对的块不动', s1.fixedCount === 0 && s1.text === ok, JSON.stringify(s1.notes))
  check('核过的判定进记录', s1.records.length === 1 && s1.records[0].结果 === '成功')

  const wrongResult = '他抬手一剑。〔战斗攻:失败,判定值:44,难度:44,基础:40,幸运:+5,环境:+1,状态:-2〕'
  const s2 = L.settleJudgementText(wrongResult, round)
  check('够到难度却写失败 → 改成成功', s2.fixedCount === 1 && s2.text.includes('战斗攻:成功'), s2.text)

  const wrongSum = '他抬手一剑。〔战斗攻:成功,判定值:50,难度:44,基础:40,幸运:+5,环境:+1,状态:-2〕'
  const s3 = L.settleJudgementText(wrongSum, round)
  check('判定值对不上加数 → 重算', s3.fixedCount === 1 && s3.text.includes('判定值:44'), s3.text)

  const stealLucky = '〔战斗攻:大成功,判定值:60,难度:44,基础:40,幸运:+16,环境:+1,状态:-2〕'
  const s4 = L.settleJudgementText(stealLucky, round)
  check('模型自己改幸运 → 按台账压回', s4.fixedCount === 1 && s4.text.includes('幸运:+5'), s4.text)
  check('改写后结果重新定档', s4.text.includes('战斗攻:成功'), s4.text)

  const envCase = '〔修炼:成功,判定值:66,难度:60,基础:60,幸运:+5,环境:+3,状态:-2〕'
  check('修炼取修炼环境修正', L.settleJudgementText(envCase, round).fixedCount === 0)

  const notJudgement = '〔灵气浓郁，雾气压到眉梢〕他站住了。〔战斗攻:成功,判定值:44,难度:44,基础:40,幸运:+5,环境:+1,状态:-2〕'
  const s5 = L.settleJudgementText(notJudgement, round)
  check('不是判定块的〔〕不碰', s5.text.includes('〔灵气浓郁，雾气压到眉梢〕'))
  check('非判定块也不进记录', s5.records.length === 1)

  const noDc = '〔战斗攻:成功,判定值:44,基础:40〕'
  check('缺难度不核（不猜）', L.settleJudgementText(noDc, round).fixedCount === 0)
  check('空文本不炸', L.settleJudgementText('', round).text === '')

  const save = { 角色: { 名字: '刘旺' } }
  check('写台账进存档', L.writeJudgementRecord(save, s2.records, round) === true)
  check('存档里能读回来', L.readJudgementRecord(save).记录.length === 1)
  const line = L.judgementLineOf(s2.records[0])
  check('算账一行摊开', line.includes('基础40') && line.includes('幸运+5') && line.includes('= 44') && line.includes('成功'), line)
  check('批量摊开', L.judgementLinesOf(s1.records).length === 1)
  const prompt = L.judgementRecordPrompt(save)
  check('下回合提示词带上判定', prompt.includes('战斗攻') && prompt.includes('成功'), prompt.slice(0, 60))
  check('提示词明说禁止重投', prompt.includes('禁止重投'))
  check('没存档就没有提示词', L.judgementRecordPrompt({}) === '')
  check('空记录不写', L.writeJudgementRecord(save, [], round) === false)
}

console.log('\n[R82] 当前环节：场景标签归一 + 提示词只在认识时出现')
{
  const S = await import('../.tmp-test/engine/settle/scenePhase.js')

  check('枚举原样通过', S.normalizeScenePhase('战斗') === '战斗')
  check('同义写法收敛', S.normalizeScenePhase('厮杀') === '战斗' && S.normalizeScenePhase('潜入') === '潜行')
  check('带修饰的也认', S.normalizeScenePhase('交手中') === '战斗', S.normalizeScenePhase('交手中'))
  check('打坐归入定', S.normalizeScenePhase('打坐') === '入定')
  check('认不出给空串', S.normalizeScenePhase('修仙') === '')
  check('非字符串不炸', S.normalizeScenePhase(null) === '' && S.normalizeScenePhase(3) === '')
  check('对象取名称', S.normalizeScenePhase({ 名称: '潜行' }) === '潜行')

  check('从存档读环节', S.scenePhaseOf({ 角色: { 当前环节: '疗伤' } }) === '疗伤')
  check('没写就是空', S.scenePhaseOf({ 角色: {} }) === '')
  check('存档不是对象不炸', S.scenePhaseOf(null) === '')

  check('战斗提示提判定类型', S.scenePhaseHint('战斗').includes('战斗攻'))
  check('平时不给提示', S.scenePhaseHint('平时') === '')
  check('未知环节不给提示', S.scenePhaseHint('') === '')
  check('静态规则列出枚举', S.SCENE_PHASE_RULE.includes('平时') && S.SCENE_PHASE_RULE.includes('潜行'))
  check('静态规则说别每回合重写', S.SCENE_PHASE_RULE.includes('不要每回合重写'))
}

console.log('\n[R83] 时间口径：越界进位不夹断 · 显示单一来源 · 改时间连带改前缀')
{
  const C = await import('../.tmp-test/engine/rules/world/gameClock.js')
  const base = { 年: 970, 月: 5, 日: 21, 小时: 11, 分钟: 12 }
  const show = (t) => `${t.年}/${t.月}/${t.日} ${t.小时}:${t.分钟}`

  // ---- 进位：早先 22:90 会被读档修复夹成 22:00，等于凭空倒退一个半小时 ----
  const m90 = C.settleGameTime({ ...base, 小时: 23, 分钟: 90 })
  check('23:90 → 次日 0:30', show(m90) === '970/5/22 0:30', show(m90))
  const d31 = C.settleGameTime({ ...base, 日: 31 })
  check('日 31 → 次月 1 日', show(d31) === '970/6/1 11:12', show(d31))
  const mo13 = C.settleGameTime({ ...base, 月: 13 })
  check('月 13 → 次年 1 月', show(mo13) === '971/1/21 11:12', show(mo13))
  const back = C.settleGameTime({ ...base, 小时: 0, 分钟: -30 })
  check('分钟 -30 → 前一日 23:30', show(back) === '970/5/20 23:30', show(back))
  const bigDay = C.settleGameTime({ ...base, 日: 95 })
  check('日 95 → 连进三月', show(bigDay) === '970/8/5 11:12', show(bigDay))

  // ---- 借穿下限：不许留 0 日 / 0 月 / 0 年 ----
  const floor = C.settleGameTime({ 年: 1, 月: 1, 日: 1, 小时: 0, 分钟: -1 })
  check('退到纪年之前停在 1/1/1', floor.年 === 1 && floor.月 === 1 && floor.日 === 1, show(floor))
  const borrow = C.settleGameTime({ 年: 9, 月: 1, 日: 1, 小时: 0, 分钟: -1 })
  check('跨年借位到上一年 12 月 30 日', show(borrow) === '8/12/30 23:59', show(borrow))

  // ---- 脏数据兜底 ----
  check('空对象给 1/1/1 0:0', show(C.settleGameTime({})) === '1/1/1 0:0')
  check('null 不炸', show(C.settleGameTime(null)) === '1/1/1 0:0')
  check('字符串不炸', show(C.settleGameTime('2020')) === '1/1/1 0:0')
  const dirty = C.settleGameTime({ 年: 'x', 月: 2, 日: 3, 小时: 4, 分钟: 5 })
  check('非数字字段回落', show(dirty) === '1/2/3 4:5', show(dirty))
  const frac = C.settleGameTime({ 年: 970, 月: 5, 日: 21, 小时: 11.9, 分钟: 12.9 })
  check('小数截断取整', show(frac) === '970/5/21 11:12', show(frac))

  // ---- 加减分钟 ----
  const plus = C.addGameTime({ ...base, 小时: 23, 分钟: 50 }, 20)
  check('加 20 分钟跨日', show(plus) === '970/5/22 0:10', show(plus))
  const minus = C.addGameTime({ ...base, 小时: 0, 分钟: 10 }, -20)
  check('减 20 分钟退回前一日', show(minus) === '970/5/20 23:50', show(minus))
  const day = C.addGameTime(base, 1440)
  check('加一天正好次日同一时刻', show(day) === '970/5/22 11:12', show(day))
  check('加 0 原样返回', show(C.addGameTime(base, 0)) === '970/5/21 11:12')

  // ---- 显示：顶栏与回合印记共用一份口径 ----
  check('标准显示', C.formatGameTimeLabel(base) === '970年5月21日 11:12', C.formatGameTimeLabel(base))
  check('小时补零', C.formatGameTimeLabel({ ...base, 小时: 9, 分钟: 5 }) === '970年5月21日 09:05')
  check('可换标签', C.formatGameTimeLabel(base, { 前缀: '仙历', 年: '-', 月: '-', 日: '' }) === '仙历970-5-21 11:12')
  check('显示越界也先进位', C.formatGameTimeLabel({ ...base, 小时: 23, 分钟: 90 }).endsWith('22日 00:30'))
  check('缺时间给空串', C.formatGameTimeLabel(null) === '' && C.formatGameTimeLabel('') === '')
  check('空对象按 1/1/1 显示', C.formatGameTimeLabel({}) === '1年1月1日 00:00')

  // ---- 正文前缀 ----
  const prefix = C.gameTimePrefix(base)
  check('前缀带书名号方头（不带仙道）', prefix === '【970年5月21日 11:12】', prefix)

  const oldText = '【仙道970年5月21日 11:12】他推门进来。'
  check('换掉旧时间前缀', C.withTimePrefix(oldText, '【仙道970年5月22日 09:00】') === '【仙道970年5月22日 09:00】他推门进来。')
  check('也认仙历写法', C.withTimePrefix('【仙历970年5月21日 11:12】正文', prefix) === `${prefix}正文`)
  const envText = '【环境·夜】雨打在瓦上。'
  check('不动【环境…】只前置', C.withTimePrefix(envText, prefix) === `${prefix}${envText}`)
  check('没前缀就不动', C.withTimePrefix(oldText, '') === oldText)

  // ---- 短期记忆前缀同步 ----
  const mem = '【仙道970年5月21日 11:12 · 藏经阁】读到一页残卷。'
  const memNext = C.retimeMemoryEntry(mem, '【仙道970年5月21日 11:12】', '【仙道970年5月22日 09:00】')
  check('记忆条目换掉时间', memNext.startsWith('【仙道970年5月22日 09:00 · 藏经阁】'), memNext)
  check('记忆正文不动', memNext.endsWith('读到一页残卷。'))
  const otherMem = '【仙道970年5月20日 08:00 · 丹房】炼了一炉丹。'
  check('对不上的记忆原样返回', C.retimeMemoryEntry(otherMem, '【仙道970年5月21日 11:12】', prefix) === otherMem)
  check('旧前缀为空就原样', C.retimeMemoryEntry(mem, '', prefix) === mem)
}

console.log('\n[R84] 对话引号：选了哪种就只用哪种')
{
  const Q = await import('../.tmp-test/engine/parse/dialogueQuotes.js')

  // ---- 口径归一 ----
  check('corner 原样', Q.normalizeDialogueQuoteStyle('corner') === 'corner')
  check('double 原样', Q.normalizeDialogueQuoteStyle('double') === 'double')
  check('认「」', Q.normalizeDialogueQuoteStyle('「」') === 'corner')
  check('认 “”', Q.normalizeDialogueQuoteStyle('“”') === 'double')
  check('认英文描述', Q.normalizeDialogueQuoteStyle('英文') === 'double')
  check('认不出用默认', Q.normalizeDialogueQuoteStyle('随便') === 'corner')
  check('空值用默认', Q.normalizeDialogueQuoteStyle(null) === 'corner' && Q.normalizeDialogueQuoteStyle('') === 'corner')
  check('可指定兜底', Q.normalizeDialogueQuoteStyle(undefined, 'double') === 'double')

  // ---- 单向转换 ----
  const dbl = '他说：“走吧。”'
  check('双引号 → 「」', Q.normalizeDialogueQuotes(dbl, 'corner') === '他说：「走吧。」', Q.normalizeDialogueQuotes(dbl, 'corner'))
  const cor = '他说：「走吧。」'
  check('「」 → 双引号', Q.normalizeDialogueQuotes(cor, 'double') === '他说：“走吧。”', Q.normalizeDialogueQuotes(cor, 'double'))

  // ---- 混用：同一段里两种都出现 ----
  const mixed = '她低声道：“别出声。”他点头：「我知道。」'
  const m1 = Q.normalizeDialogueQuotes(mixed, 'corner')
  check('混用统一成「」', m1 === '她低声道：「别出声。」他点头：「我知道。」', m1)
  const m2 = Q.normalizeDialogueQuotes(mixed, 'double')
  check('混用统一成 “”', m2 === '她低声道：“别出声。”他点头：“我知道。”', m2)

  // ---- 嵌套：引号里再套引语 ----
  const nested = '他说：“她只说了「快走」两个字。”'
  check('嵌套按层收成『』', Q.normalizeDialogueQuotes(nested, 'corner') === '他说：「她只说了『快走』两个字。」', Q.normalizeDialogueQuotes(nested, 'corner'))
  const nested2 = '他说：「她只说了“快走”两个字。」'
  check('嵌套按层收成 ‘’', Q.normalizeDialogueQuotes(nested2, 'double') === '他说：“她只说了‘快走’两个字。”', Q.normalizeDialogueQuotes(nested2, 'double'))

  // ---- 幂等：同一段跑两遍不变 ----
  const once = Q.normalizeDialogueQuotes(mixed, 'corner')
  check('跑两遍不再变', Q.normalizeDialogueQuotes(once, 'corner') === once)
  check('嵌套段跑两遍不再变', Q.normalizeDialogueQuotes(Q.normalizeDialogueQuotes(nested, 'corner'), 'corner') === '他说：「她只说了『快走』两个字。」')

  // ---- 边界：不该动的东西别动 ----
  check('没有引号原样返回', Q.normalizeDialogueQuotes('雨打芭蕉。', 'double') === '雨打芭蕉。')
  check('英文撇号不动', Q.normalizeDialogueQuotes('O’Brien 说了一句。', 'corner') === 'O’Brien 说了一句。')
  check('引号里的撇号才收', Q.normalizeDialogueQuotes('“O’Brien 说。”', 'corner') === '「O』Brien 说。」', Q.normalizeDialogueQuotes('“O’Brien 说。”', 'corner'))
  check('【】与〔〕不受影响', Q.normalizeDialogueQuotes('【夜】〔探索:成功〕“走”', 'corner') === '【夜】〔探索:成功〕「走」')
  check('落单的左引号不炸', Q.normalizeDialogueQuotes('他说：“走', 'corner') === '他说：「走')
  check('落单的右引号不炸', Q.normalizeDialogueQuotes('走。”', 'corner') === '走。」')
  check('空串原样', Q.normalizeDialogueQuotes('', 'corner') === '')
  check('null 不炸', Q.normalizeDialogueQuotes(null, 'corner') === '')

  // ---- 括起一句对白（设置页预览用） ----
  check('corner 括一句', Q.wrapDialogue('走吧', 'corner') === '「走吧」')
  check('double 括一句', Q.wrapDialogue('走吧', 'double') === '“走吧”')
  check('括之前先收口径', Q.wrapDialogue('走吧', '随便') === '「走吧」')

  // ---- 提示词口径 ----
  const cornerRule = Q.dialogueQuoteRule('corner')
  check('corner 规则点名「」', cornerRule.includes('「」') && cornerRule.includes('一律用'))
  check('corner 规则禁 “”', cornerRule.includes('禁止') && cornerRule.includes('“ ”'))
  const doubleRule = Q.dialogueQuoteRule('double')
  check('double 规则点名 “”', doubleRule.includes('“ ”') && doubleRule.includes('一律用'))
  check('double 规则禁「」', doubleRule.includes('禁止'))
  check('规则说全篇只用一种', cornerRule.includes('全篇只用这一种') && doubleRule.includes('全篇只用这一种'))
  check('两条规则不相同', cornerRule !== doubleRule)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
