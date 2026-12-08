/**
 * NPC 记忆总结时「评估人格底线是否更新」的固化测试（纯文本断言，不编译源码）
 *
 * 直接 `node scripts/test-npc-bottomline.mjs`
 *
 * 锁的是规则而不是实现细节：
 *   1. 提示词必须让人格底线随每次记忆总结评估，并给出新增/删除的判定边界；
 *   2. AI 输出协议必须带可空的「人格底线」字段；
 *   3. 回写必须保守：空值不覆盖、相同不落盘、兼容老存档字符串。
 * 这些退化都不会让 tsc 报错，只会在跑很多回合之后悄悄把角色底线改错。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const prompts = read('src/engine/prompt/assembly/tasks/npcMemoryPrompts.ts')
const service = read('src/engine/rules/npc/npcService.ts')
const schema = read('src/schema/game.d.ts')

let pass = 0
const fails = []
const check = (name, ok) => {
  if (ok) pass += 1
  else fails.push(name)
}

const mdSection = (src, title) => {
  const start = src.indexOf(title)
  if (start < 0) return ''
  const next = src.indexOf('\n## ', start + title.length)
  return next < 0 ? src.slice(start) : src.slice(start, next)
}

// ── 1. 提示词专节 ───────────────────────────────────────────────
const sec = mdSection(prompts, '## 人格底线（随记忆评估）')
check('存在「人格底线（随记忆评估）」专节', sec.length > 0)
check('明确每次总结都要评估', /每次总结都要顺带评估/.test(sec))
check('把当前人格底线注入提示词', /当前值：\$\{bottomLineText\}/.test(prompts))
check('函数签名接收当前人格底线', /currentBottomLines: readonly string\[\] = \[\]/.test(prompts))
check('底线用短名词短语', /短名词短语/.test(sec) && /不写完整句子/.test(sec))

// ── 2. 判定边界：什么才改，什么不算 ──────────────────────────────
check('新增要求明确立誓 / 反复坚持 / 明确拒绝', /明确立誓、反复坚持或明确拒绝/.test(sec))
check('新增排除一时气话与旁人评价', /一时气话/.test(sec) && /旁人的评价/.test(sec))
check('删除要求清醒自愿且记忆写明变化', /清醒、自愿/.test(sec) && /写清了这个变化/.test(sec))
check('被胁迫不算破底线', /被胁迫/.test(sec))
check('误会与权宜不算破底线', /误会/.test(sec) && /权宜/.test(sec))
check('输出合并后的完整列表', /合并后的完整列表/.test(sec))
check('限制条数与单条长度', /不超过 8 条/.test(sec) && /不超过 16 字/.test(sec))
check('无变化返回 null 且不要空数组', /设为 null/.test(sec) && /不要返回空数组/.test(sec))

// ── 3. 输出协议与示例 ────────────────────────────────────────────
const output = mdSection(prompts, '## 输出')
check('JSON 输出协议含「人格底线」字段', /人格底线/.test(output) && /合并后的完整列表/.test(output))
check('世家背景字段仍在，未被挤掉', /世家背景/.test(output))
const examples = mdSection(prompts, '## 示例')
check('示例包含人格底线字段', /人格底线/.test(examples))
check('示例含「无变化」与「立誓新增」两种', /"人格底线":null/.test(examples) && /"人格底线":\[/.test(examples))

// ── 4. 回写代码 ──────────────────────────────────────────────────
check('调用提示词时传入当前人格底线', /buildNpcMemorySummaryPrompts\([\s\S]*?bottomLinesOf\(npc!\)/.test(service))
check('解析 AI 返回的人格底线', /parseJsonFromText<[\s\S]*?人格底线\?: unknown/.test(service))
check('解析结果归一化', /normalizeBottomLines\(parsed\?\.人格底线\)/.test(service))
check('归一化把空值视为无变化', /return out\.length \? out : null/.test(service))
check('归一化限制条数', /out\.length >= 8/.test(service))
check('回写前比较旧新列表', /sameBottomLines\(bottomLinesOf\(p\), extractedBottomLines\)/.test(service))
check('比较与顺序无关', /\[\.\.\.a\]\.sort\(\)/.test(service) && /\[\.\.\.b\]\.sort\(\)/.test(service))
check('只在变化时写 p.人格底线', /p\.人格底线 = extractedBottomLines/.test(service))
check('兼容老存档的单字符串', /typeof raw === 'string' \? raw\.split\(/.test(service))
check('世家背景回写保持原样', /p\.世家背景 = extractedBackground/.test(service))

// ── 5. 存档契约 ──────────────────────────────────────────────────
check('NpcProfile 仍声明人格底线字段', /人格底线: string\[\] \| string/.test(schema))

// ── 6. 存档校验不能把字符串清空（Bug 12） ────────────────────────
// schema 正式允许 string[] | string，老存档里就是「背叛信任、伤害亲友」这种单串。
// 以前 validateAndRepairNpcProfile 只判 Array.isArray，字符串一律被重置成 []，
// 等于过一遍校验就把底线全抹掉，而且完全没有报错。
const validation = read('src/engine/settle/dataValidation.ts')
check('校验函数读取原始值', /const rawBottom = repairedNpc\.人格底线 as unknown/.test(validation))
check('校验函数对字符串按分隔符拆分', /typeof rawBottom === 'string'[\s\S]{0,120}rawBottom\.split\(\/\[、,，;；\\n\]\//.test(validation))
check('校验函数保留非空条目', /\.map\(\(item\) => String\(item \?\? ''\)\.trim\(\)\)[\s\S]{0,40}\.filter\(Boolean\)/.test(validation))
check('不再用 Array.isArray 直接清空', !/if \(!Array\.isArray\(repairedNpc\.人格底线\)\) repairedNpc\.人格底线 = \[\]/.test(validation))

const total = pass + fails.length
console.log(`\n人格底线评估：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
