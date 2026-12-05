/**
 * 记忆「第一人称 → 第三人称」改写的回归测试
 *
 * 直接 `node scripts/test-memory-person.mjs`
 *
 * 锁的是什么：
 *   · 第一次提到自己用名字，之后用「他/她」——否则一条记忆里名字会重复一长串
 *   · 「我爸 / 我家」这类补「的」，别造出「苏晚爸」这种词
 *   · 「我」换成该 NPC 的名字，「你」换成玩家名，复数换成「名字等人」
 *   · 引号里的台词原样保留 —— 改掉就不是那个人说的话了
 *   · 【时间 · 地点】前缀不动
 *   · 复合词（自我 / 忘我 / 无我 / 敌我 / 迷你）里的我、你不动
 *   · 落单的引号不会把后半句吞掉，也不会死循环
 *   · 幂等：已经是第三人称的文本再跑一遍不变
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-memory-person')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.copyFileSync(
  path.join(root, 'src/engine/memory/memoryPersonRewrite.ts'),
  path.join(outDir, 'memoryPersonRewrite.ts'),
)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'memoryPersonRewrite.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const { rewriteMemoryToThirdPerson, rewriteNpcMemoriesToThirdPerson, migrateSaveNpcMemoriesToThirdPerson, buildPlayerAliases } = await import(
  pathToFileURL(path.join(outDir, 'memoryPersonRewrite.js')).href
)

const names = { 名字: '苏晚', 玩家名: '陆清羽', 他称: '她' }
const rw = (t, n = names) => rewriteMemoryToThirdPerson(t, n)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}\n    期望 ${JSON.stringify(expected)}\n    实际 ${JSON.stringify(actual)}`)
}

// ---- 单数人称 ----
check('「我」→ 名字', rw('我推开门，看见柜台后的灯还亮着。'), '苏晚推开门，看见柜台后的灯还亮着。')
check('同一段里第二次用「她」', rw('我把灯调亮，我等着。'), '苏晚把灯调亮，她等着。')
check('他称缺省是「他」', rw('我把灯调亮，我等着。', { 名字: '苏晚', 玩家名: '陆清羽' }), '苏晚把灯调亮，他等着。')
check('「你」→ 玩家名', rw('我抬头看你，没有说话。'), '苏晚抬头看陆清羽，没有说话。')
check('缺玩家名时退化为「对方」', rw('我看着你。', { 名字: '苏晚' }), '苏晚看着对方。')
check('缺名字时退化为「此人」（不炸）', rw('我站着。', { 名字: '' }), '此人站着。')

// ---- 亲属 / 自家 ----
check('「我爸」补「的」', rw('陆哥跟我爸保证会照顾好我。'), '陆清羽跟苏晚的爸保证会照顾好她。')
check('「我家」补「的」', rw('我家在照相馆后院，我住二楼。'), '苏晚的家在照相馆后院，她住二楼。')
check('「我的」不重复补', rw('我的账本合上了。'), '苏晚的账本合上了。')

// ---- 称呼归一（记忆是客观档案，不写「陆哥」这类叫法） ----
check('「陆哥」→ 玩家本名', rw('陆哥在电话里跟我爸保证会照顾好我。'), '陆清羽在电话里跟苏晚的爸保证会照顾好她。')
check('「陆师兄」→ 玩家本名', rw('我把剑递给陆师兄，他接了。'), '苏晚把剑递给陆清羽，他接了。')
check('「清羽哥」→ 玩家本名', rw('清羽哥说要带我出门。'), '陆清羽说要带苏晚出门。')
check('称呼在引号里不动', rw('我喊了一声「陆哥」，他没应。'), '苏晚喊了一声「陆哥」，他没应。')
check('别名推导：2 字名', buildPlayerAliases('陆清羽').includes('陆哥'), true)
check('别名推导：复姓', buildPlayerAliases('欧阳明').includes('欧阳哥'), true)
check('别名推导：不误伤本名', buildPlayerAliases('陆清羽').includes('陆清羽'), false)

// ---- 复数 ----
check('「我们」→ 名字等人', rw('我们一起进了内堂。'), '苏晚等人一起进了内堂。')
check('「你们」→ 玩家名等人', rw('我迎上去，你们坐着等。'), '苏晚迎上去，陆清羽等人坐着等。')
check('「咱们」→ 名字等人', rw('咱们该走了。'), '苏晚等人该走了。')

// ---- 引号内不动 ----
check('「」里的台词原样保留', rw('我低声说：「你先坐，我去倒茶。」'), '苏晚低声说：「你先坐，我去倒茶。」')
check('“”里的台词原样保留', rw('我心想“我完了”，嘴上却说你稍等。'), '苏晚心想“我完了”，嘴上却说陆清羽稍等。')
check('『』里的台词原样保留', rw('我听见『我自己来』，就没再伸手。'), '苏晚听见『我自己来』，就没再伸手。')

// ---- 前缀不动 ----
check('【】前缀不动', rw('【仙道二十四年 · 清羽照相馆】我正在擦镜头。'), '【仙道二十四年 · 清羽照相馆】苏晚正在擦镜头。')

// ---- 复合词 ----
check('自我反省不动', rw('他让我做一次自我反省。'), '他让苏晚做一次自我反省。')
check('忘我/无我/敌我不动', rw('他忘我地画着，我心里明白敌我分明。'), '他忘我地画着，苏晚心里明白敌我分明。')
check('迷你裙里的「你」不动', rw('我穿了一条迷你裙。'), '苏晚穿了一条迷你裙。')

// ---- 健壮性 ----
check('落单的引号不吞后半句', rw('我抬头「没说完的话还在后面。'), '苏晚抬头「没说完的话还在后面。')
check('空串原样返回', rw(''), '')
check('无第一人称时原样返回', rw('苏晚推门进来，陆清羽正在擦镜头。'), '苏晚推门进来，陆清羽正在擦镜头。')
check('幂等：改过的再改一次不变', rw(rw('我推开门，看见你。')), '苏晚推开门，看见陆清羽。')

// ---- 整份档案改写 ----
const npc = {
  名字: '苏晚',
  性别: '女',
  记忆: [
    '【仙道二十四年 · 清羽照相馆】我把灯调亮，等你来取照片。',
    { 时间: '仙道二十四年三月', 事件: '我数错了账，你替我垫了钱。' },
    '苏晚把药瓶收进抽屉。',
  ],
  记忆总结: ['我认识陆清羽那年，铺子刚开张。'],
}
const changed = rewriteNpcMemoriesToThirdPerson(npc, names)
check('改动条数 = 3（两条记忆 + 一条总结）', changed, 3)
check('字符串记忆改写', npc.记忆[0], '【仙道二十四年 · 清羽照相馆】苏晚把灯调亮，等陆清羽来取照片。')
check('对象记忆只改事件、时间不动', npc.记忆[1], { 时间: '仙道二十四年三月', 事件: '苏晚数错了账，陆清羽替她垫了钱。' })
check('已是第三人称的那条不动', npc.记忆[2], '苏晚把药瓶收进抽屉。')
check('记忆总结改写', npc.记忆总结[0], '苏晚认识陆清羽那年，铺子刚开张。')
check('再跑一次改动条数为 0', rewriteNpcMemoriesToThirdPerson(npc, names), 0)
check('非对象入参不炸', rewriteNpcMemoriesToThirdPerson(null, names), 0)

// ---- 整份存档迁移 ----
const save = {
  角色: { 身份: { 名字: '陆清羽' } },
  社交: {
    关系: {
      苏晚: { 名字: '苏晚', 性别: '女', 记忆: ['我在铺子门口等你。'], 记忆总结: [] },
      王心语: { 名字: '王心语', 性别: '女', 记忆: ['我手机静音漏接了电话。'], 记忆总结: ['我搬进汀兰湾那天下了雨。'] },
      陆清羽: { 名字: '陆清羽', 记忆: ['我不该动心。'] },
      _临时: { 名字: '_临时', 记忆: ['我不算。'] },
    },
  },
}
const migrated = migrateSaveNpcMemoriesToThirdPerson(save)
check('存档迁移：改了 3 条（跳过玩家自己与下划线键）', migrated, 3)
check('苏晚记忆', save.社交.关系.苏晚.记忆[0], '苏晚在铺子门口等陆清羽。')
check('王心语记忆用「她」', save.社交.关系.王心语.记忆[0], '王心语的手机静音漏接了电话。')
check('玩家自己的条目不动', save.社交.关系.陆清羽.记忆[0], '我不该动心。')
check('下划线键不动', save.社交.关系._临时.记忆[0], '我不算。')
check('存档再迁移一次为 0', migrateSaveNpcMemoriesToThirdPerson(save), 0)

// ---- 线上真实样本：2026-11-26 截图里那条仍是第一人称的记忆 ----
// 模型照着第一人称正文写了「我」，只把玩家换成了本名。这条必须能就地改成第三人称。
const 线上样本 = '我在床头柜上看见一个可可萝包装的粉色盒子，里面是硅胶玩具，正好是我刚cos的角色，我羞得满脸通红，陆清羽却像没察觉一样收拾衣服、翻出自热米饭。'
const 线上改写 = rw(线上样本, { 名字: '王心语', 玩家名: '陆清羽', 他称: '她' })
check('线上样本：不再出现「我」', /我/.test(线上改写), false)
check('线上样本：首次用本名开头', 线上改写.startsWith('王心语'), true)
check(
  '线上样本：本名只出现一次，其后的自称用「她」',
  (线上改写.match(/王心语/g) || []).length,
  1,
)
check('线上样本：玩家本名原样保留', 线上改写.includes('陆清羽'), true)
check('线上样本：改写后仍以句号收尾', 线上改写.endsWith('。'), true)
check('线上样本：再跑一次不变（幂等）', rw(线上改写, { 名字: '王心语', 玩家名: '陆清羽', 他称: '她' }), 线上改写)

// 带【时间 · 地点】前缀时，前缀不动、只改正文
const 带前缀 = '【2020年2月2日 · 清羽照相馆二楼】' + 线上样本
const 带前缀改写 = rw(带前缀, { 名字: '王心语', 玩家名: '陆清羽', 他称: '她' })
check('前缀原样保留', 带前缀改写.startsWith('【2020年2月2日 · 清羽照相馆二楼】'), true)
check('前缀后的正文已改人称', /我/.test(带前缀改写.slice('【2020年2月2日 · 清羽照相馆二楼】'.length)), false)

if (fails.length) {
  console.error('\n记忆人称改写：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n记忆人称改写测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`记忆人称改写测试：${pass} 通过，0 失败`)
