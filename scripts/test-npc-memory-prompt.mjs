/**
 * NPC 记忆「第三人称」书写逻辑的固化测试（纯文本断言，不编译源码）
 *
 * 直接 `node scripts/test-npc-memory-prompt.mjs`
 *
 * 为什么测文本而不是测函数：
 *   2026-11-26 的口径是「改书写逻辑」——让人称规则长在提示词里，写进去就是第三人称，
 *   而不是等写完了再在本地改一遍。所以真正需要锁死的是**提示词里那几句话在不在、
 *   有没有被别处的人称规则带反**，以及**代码里没有偷偷接回自动改写**。
 *   这两类退化都不会让 tsc 报错，只会在跑了几十回合之后悄悄把「我」重新写进记忆里。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const defs = read('src/engine/prompt/assembly/definitions/dataDefinitions.ts')
const coreRules = read('src/engine/prompt/assembly/definitions/coreRules.ts')
const defaultPrompts = read('src/engine/prompt/library/defaultPrompts.ts')
const aiSystem = read('src/engine/ai/AIBidirectionalSystem.ts')
const dataRepair = read('src/engine/settle/dataRepair.ts')
const characterStore = read('src/app/stores/characterStore.ts')
const initPrompts = read('src/engine/prompt/assembly/tasks/characterInitializationPrompts.ts')
const writingRules = read('src/engine/prompt/assembly/definitions/writingRules.ts')
const npcMemoryPrompts = read('src/engine/prompt/assembly/tasks/npcMemoryPrompts.ts')

let pass = 0
const fails = []
const check = (name, ok) => {
  if (ok) pass += 1
  else fails.push(name)
}

// 取一个「[小节名]…下一个 [小节名]」之间的正文，避免整份文件里到处都能匹配到
const section = (src, title) => {
  const start = src.indexOf(title)
  if (start < 0) return ''
  const next = src.indexOf('\n[', start + title.length)
  return next < 0 ? src.slice(start) : src.slice(start, next)
}

// ── 1. 专节存在，且四条硬规则都在 ─────────────────────────────
const memoSection = section(defs, '[NPC记忆人称]')
check('存在 [NPC记忆人称] 专节', memoSection.length > 0)
check('专节声明第三人称', /第三人称/.test(memoSection))
check('专节要求句首主语写 NPC 名字', /句首主语/.test(memoSection) && /名字/.test(memoSection))
check('专节禁止出现「我」', /不出现「我」|一个字都不出现「我」/.test(memoSection))
check('专节说明正文第一人称不能照抄', /不是正文的拷贝|不能照抄/.test(memoSection))
check('专节要求主角用本名', /本名/.test(memoSection) && /陆哥|师兄|称呼/.test(memoSection))
check('专节点明与心理活动人称相反', /心理活动/.test(memoSection) && /第一人称/.test(memoSection))

// ── 1.5 认知边界：记忆只能写这个 NPC 亲历/亲知的事 ─────────────
check('专节要求只写她自己知道的', /只写她自己知道的/.test(memoSection))
check('专节点名睡着/离开时的事不记事', /她睡着/.test(memoSection) && /不能写进去|不记事/.test(memoSection))
check('专节给出反例：睡着后别人做的事', /反例/.test(memoSection) && /打坐修炼到天亮/.test(memoSection))
check('专节给出正例：只写醒来能确认的', /正例/.test(memoSection) && /醒来/.test(memoSection))
check('专节引用 [认知边界]', /\[认知边界\]/.test(memoSection))

const 认知边界 = section(writingRules, '[认知边界]')
check('[认知边界] 已补记忆一条线', /写进 社交\.关系\.\{NPC名\}\.记忆/.test(认知边界))
check('[认知边界] 点名睡着/离开时不知道别人做了什么', /睡着、昏迷|睡着/.test(认知边界) && /不能写进/.test(认知边界))
check('[认知边界] 要求只写能推出来的', /能推出来的/.test(认知边界))

// ── 2. 原来那句「记忆一律第一人称」已经被限定成玩家自己的 ───────
const socialMemo = section(defs, '[社交.记忆]')
check('社交.记忆 限定为玩家自己的记忆', /玩家自己/.test(socialMemo))
check('社交.记忆 旁有「别套到 NPC 身上」的提醒', /别把这条套到 NPC/.test(socialMemo))
check('社交.记忆 里不再有无条件的「一律第一人称」', !/正文,一律第一人称/.test(socialMemo))

// ── 3. NPC 数据结构与建档要求里都写了人称 ─────────────────────
check(
  'NPCData.记忆 字段写明第三人称+句首是本人',
  /记忆:\[\]\(每条用第三人称客观叙述,句首主语必须是该NPC自己/.test(defs),
)
check('NPC生成质量要求.记忆 写明第三人称', /记忆:\[str\],至少2条[^\n]*第三人称/.test(defs))
check('开局建档提示词写明第三人称', /记忆的写法：第三人称/.test(initPrompts))

// ── 4. 每回合都在眼前的指令速查表里也写了 ────────────────────
check('coreRules 的 记忆push 写了第三人称', /记忆push(的人称)?[\s\S]{0,80}第三人称/.test(coreRules))
check('coreRules 的 记忆push 写了认知边界', /记忆push的边界[\s\S]{0,120}亲历/.test(coreRules))
check('coreRules 说明心理活动是第一人称以免串味', /心理活动[^\n]{0,40}第一人称/.test(coreRules))

// ── 5. 回合检查清单与实时关注区块 ───────────────────────────
check(
  'defaultPrompts 的 push 记忆 要求第三人称且不许照抄正文',
  /push 社交\.关系\.\{NPC名\}\.记忆（第三人称客观叙述[^\n]*第一人称也不能照抄/.test(defaultPrompts),
)
check(
  'defaultPrompts 的 push 记忆 要求只写她亲历亲知',
  /push 社交\.关系\.\{NPC名\}\.记忆[\s\S]{0,260}只写她亲历或亲知/.test(defaultPrompts),
)
check(
  'defaultPrompts 的实时关注区块点明两种人称相反',
  /当前内心想法是第一人称[^\n]*记忆[\s\S]{0,40}第三人称/.test(defaultPrompts),
)
check(
  'buildFocusedNpcPrompt 补了记忆人称那一行',
  /记 社交\.关系\.\{NPC名\}\.记忆 时反过来：第三人称/.test(aiSystem),
)
check(
  'buildFocusedNpcPrompt 的记忆那一行也写了认知边界',
  /记 社交\.关系\.\{NPC名\}\.记忆 时反过来[\s\S]{0,220}亲历或亲知/.test(aiSystem),
)

// ── 6. 没有把自动改写偷偷接回来（用户明确不要「事后改写」）────────
check('AIBidirectionalSystem 不再调用整档记忆改写', !/migrateSaveNpcMemoriesToThirdPerson\(/.test(aiSystem))
check('dataRepair 不再调用单档记忆改写', !/rewriteNpcMemoriesToThirdPerson\(/.test(dataRepair))
check('characterStore 不再调用整档记忆改写', !/migrateSaveNpcMemoriesToThirdPerson\(/.test(characterStore))
check('dataRepair 不再 import 记忆改写工具', !/from '@\/engine\/memory\/memoryPersonRewrite'/.test(dataRepair))
check('characterStore 不再 import 记忆改写工具', !/from '@\/engine\/memory\/memoryPersonRewrite'/.test(characterStore))

// ── 7. 玩家自己的记忆仍然是第一人称（两条线本来就应该相反）───────
check('玩家中期记忆仍要求第一人称', /一律第一人称「我」/.test(defaultPrompts))

// ── 8. 句首主语必须是记忆主人本人（2026-11-26 用户实测的走偏）────────
// 反例：把主角放到句首「陆清羽洗完换上居家服，抱毛毯睡到沙发上」——
// 主语错了就等于替她做全知旁白，记忆里塞进她没看见的画面。
check('dataDefinitions 写明句首主语必须是该NPC自己', /句首主语必须是这个NPC自己/.test(memoSection))
check('dataDefinitions 点出「句首不是我就行」是走偏', /句首不是我就行/.test(memoSection))
check(
  'dataDefinitions 给了用户那条反例（主语是别人）',
  /反例\(主语是别人[\s\S]{0,60}陆清羽洗完换上居家服/.test(memoSection),
)
check(
  'dataDefinitions 给了正例（她看见 + 对方动作）',
  /正例\(她是主语[\s\S]{0,60}王心语看见陆清羽洗完换上居家服/.test(memoSection),
)
check('dataDefinitions 加了「句首那人必须是记忆主人」的口诀', /句首那个人必须是这条记忆的主人/.test(memoSection))
check(
  'NPC 记忆字段定义也要求句首是本人',
  /句首主语必须是该NPC自己/.test(defs) && /句首主语必须是这个NPC自己/.test(memoSection),
)
check('coreRules 的记忆人称改成「主语是记忆主人」', /句首主语必须是这条记忆的主人自己/.test(coreRules))
check('coreRules 给了「看见别人」的正确写法', /王心语看见陆清羽/.test(coreRules))
check('writingRules 认知边界补了主语那一条', /句首主语必须是她自己/.test(writingRules))
check('npcMemoryPrompts 要求句首是记忆主人', /句首主语必须是\$\{npcName\}自己/.test(npcMemoryPrompts))

if (fails.length) {
  console.error('\nNPC 记忆人称（提示词）失败项：')
  for (const f of fails) console.error('  -', f)
  console.error(`\nNPC 记忆人称（提示词）测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`NPC 记忆人称（提示词）测试：${pass} 通过，0 失败`)
