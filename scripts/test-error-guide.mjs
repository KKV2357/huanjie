/**
 * AI 错误分级（explainAiError）的回归测试
 *
 * 直接 `node scripts/test-error-guide.mjs`：
 * aiErrorGuide.ts 是零依赖纯函数，用 tsc 单独编译到 .tmp-guide 后跑断言。
 *
 * 为什么要这么测：
 * 规则是「首个命中即返回」的有序表。曾经「AI响应为空或格式错误」这句文案里含
 * 「格式」二字，被 /格式|json|parse/ 那条先吃掉，于是「上游一个字都没吐」
 * 被显示成「回复格式漂移，去降温度、开强制 JSON、开分步生成」——三条建议全无效。
 * 这里把优先级钉死：空响应归 empty，真 JSON 走歪才归 format。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-guide')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// aiErrorGuide 没有项目内依赖，直接原样编译
fs.copyFileSync(path.join(root, 'src/engine/ai/aiErrorGuide.ts'), path.join(outDir, 'aiErrorGuide.ts'))
// 走本地 typescript 包里的 bin，避免 Windows 下 npx.cmd 的 spawn 兼容问题
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'aiErrorGuide.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck'
  ],
  { cwd: root, stdio: 'inherit' }
)

const { explainAiError } = await import(pathToFileURL(path.join(outDir, 'aiErrorGuide.js')).href)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (actual === expected) {
    pass += 1
  } else {
    fails.push(`${name}：期望 ${expected}，实际 ${actual}`)
  }
}

// —— 空响应：必须归 empty，不能归 format ——
check('旧文案（含"格式"二字）', explainAiError('AI响应为空或格式错误').level, 'empty')
check('新文案-流式', explainAiError('上游没有返回正文（收到 11 个数据块，其中 11 个的 content 为空，finish_reason=stop）').level, 'empty')
check('新文案-非流式', explainAiError('上游没有返回正文（HTTP 200 成功但 content 为空）：可能被内容审核拦截').level, 'blocked')
check('分步路径文案', explainAiError('正文生成连续 2 次没拿到内容。最后一次错误：模型返回空正文（原始响应 0 字）').level, 'empty')
check('AI双向系统文案', explainAiError('AI 没有返回正文（响应为空）').level, 'empty')

// —— 真的被审核拦下时，仍归 blocked，不能被 empty 抢走 ——
check('SAFETY', explainAiError('上游没有返回正文（finish_reason=SAFETY）').level, 'blocked')
check('content_filter', explainAiError('content_filter 拦截，本轮未返回正文').level, 'blocked')

// —— 「没给结束原因就断流」是最常见的静默拦截指纹，必须归 blocked ——
check(
  '静默掐流',
  explainAiError(
    '上游未给出结束原因就断流，正文为空（内容策略静默拦截，2 个数据块全部没有正文）：这一段可能触发了上游的内容审核。若同样长度的正常内容也这样，则是中转站抖动'
  ).level,
  'blocked'
)
// blocked 的建议里要真的指到那个开关，而不是含糊的「设置 → 高级」
check('blocked 给出自动切换的正确入口', /API 管理 → API 池/.test(explainAiError('内容策略静默拦截').body), true)

// —— 真正的 JSON 结构问题仍归 format ——
check('JSON 解析失败', explainAiError('Unexpected token < in JSON at position 0').level, 'format')
check('结构校验失败', explainAiError('AI响应结构不正确，缺少 text 字段').level, 'format')

// —— 其他分级不被这次改动带偏 ——
check('401', explainAiError('API错误 401: unauthorized').level, 'auth')
check('超时', explainAiError('请求超时 timeout').level, 'timeout')
check('网络', explainAiError('Failed to fetch').level, 'network')

// —— 空消息仍走兜底 ——
check('空字符串', explainAiError('').level, 'unknown')

// —— 文案自洽：empty 的说明里不该再叫用户去调温度 ——
const emptyGuide = explainAiError('AI响应为空或格式错误')
check('empty 标题', emptyGuide.title, '模型没有返回正文')
check('empty 动作', emptyGuide.action, 'retry')
check('empty 不再劝开分步生成', /把正文与指令拆开生成/.test(emptyGuide.body), false)

fs.rmSync(outDir, { recursive: true, force: true })

if (fails.length) {
  console.log(`\n失败 ${fails.length} 条：`)
  for (const f of fails) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log(`test-error-guide: ${pass} 项断言全部通过`)
