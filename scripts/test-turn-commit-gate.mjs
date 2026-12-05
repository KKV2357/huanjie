/**
 * 落库前结构闸（checkCommitReadiness）的回归测试
 *
 * 直接 `node scripts/test-turn-commit-gate.mjs`：
 * turnCommitGate.ts 零依赖，用 tsc 单独编译后跑断言。
 *
 * 锁住的语义：
 *   - 纯正文（没有 JSON、没有 mid_term_memory）**不得直接落库**；
 *   - 但纯正文只要够长、像正常叙事，就由 salvageMissingMemory 就地补一份记忆后再落库 ——
 *     不交回上层重试（重试会重写一遍正文、多花一次正文费用，2026-11-20 16:08 实测）；
 *   - 太短的残片、失败占位符、半截 JSON 不兜底，仍交回上层重试；
 *   - 判定口径必须和 MainGamePanel 的 validateAIResponse 一致：
 *     只要求 text 与 mid_term_memory，tavern_commands 是可选字段
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-commit-gate')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

fs.copyFileSync(path.join(root, 'src/engine/settle/turnCommitGate.ts'), path.join(outDir, 'turnCommitGate.ts'))
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'turnCommitGate.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck'
  ],
  { cwd: root, stdio: 'inherit' }
)

const { checkCommitReadiness, hasCommittableText, hasCommittableMemory, salvageMissingMemory, isFailurePlaceholder } = await import(
  pathToFileURL(path.join(outDir, 'turnCommitGate.js')).href
)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (actual === expected) {
    pass += 1
  } else {
    fails.push(`${name}：期望 ${expected}，实际 ${actual}`)
  }
}

// —— 事故现场：模型只输出正文，没有 JSON ——
const proseOnly = {
  text: '【环境】停电后的客厅只剩窗外灰白的光。陆清羽把苏曼扶到沙发上……',
  mid_term_memory: '',
  tavern_commands: []
}
check('事故现场-纯正文不得落库', checkCommitReadiness(proseOnly).ok, false)
check('事故现场-原因点明缺记忆', /mid_term_memory/.test(checkCommitReadiness(proseOnly).reason), true)

// —— 正常响应 ——
const normal = {
  text: '停电后的客厅只有窗外透进一点灰白的光。',
  mid_term_memory: '深夜停电，陆清羽与苏曼在客厅中……',
  tavern_commands: [{ action: 'set', key: '角色.位置.描述', value: '客厅' }]
}
check('正常 JSON 可以落库', checkCommitReadiness(normal).ok, true)

// —— 指令是可选字段：没有指令但记忆齐全，照样能落库 ——
check('无指令可落库', checkCommitReadiness({ ...normal, tavern_commands: [] }).ok, true)
check('指令字段缺失也可落库', checkCommitReadiness({ text: normal.text, mid_term_memory: normal.mid_term_memory }).ok, true)

// —— 边界 ——
check('空 text', checkCommitReadiness({ text: '', mid_term_memory: 'x' }).ok, false)
check('空白 text', checkCommitReadiness({ text: '   \n\t ', mid_term_memory: 'x' }).ok, false)
check('text 非字符串', checkCommitReadiness({ text: 123, mid_term_memory: 'x' }).ok, false)
check('空白记忆', checkCommitReadiness({ text: 'x', mid_term_memory: '   ' }).ok, false)
check('null 响应', checkCommitReadiness(null).ok, false)
check('undefined 响应', checkCommitReadiness(undefined).ok, false)
check('正文为空的原因', checkCommitReadiness({ text: '', mid_term_memory: 'x' }).reason, '正文为空')

// —— 中断降级分支：补过记忆之后必须能落库，否则又会被判失败再重试一遍 ——
const salvaged = {
  text: '第一段正文内容，足够长。',
  mid_term_memory: '第一段正文内容，足够长。',
  tavern_commands: []
}
check('降级分支补记忆后可落库', checkCommitReadiness(salvaged).ok, true)

// —— 子谓词单独可用 ——
check('hasCommittableText 真', hasCommittableText({ text: 'a' }), true)
check('hasCommittableText 假', hasCommittableText({ text: ' ' }), false)
check('hasCommittableMemory 真', hasCommittableMemory({ mid_term_memory: 'a' }), true)
check('hasCommittableMemory 假', hasCommittableMemory({ mid_term_memory: null }), false)

// —— 与 validateAIResponse 的口径对齐（对方只硬性要求这两个字段）——
check(
  '通过闸门的响应必须能过 validateAIResponse',
  [normal, salvaged].every((r) => {
    const errors = []
    if (!r.text || typeof r.text !== 'string') errors.push('text')
    if (!r.mid_term_memory || typeof r.mid_term_memory !== 'string' || r.mid_term_memory.trim().length === 0) {
      errors.push('mid_term_memory')
    }
    return errors.length === 0 && checkCommitReadiness(r).ok
  }),
  true
)

// ─── 纯正文兜底：不重发请求，就地补记忆 ──────────────────────────
// 2026-11-20 16:08 现场：模型吐了 1196 token 纯正文（界面已流式显示），
// 没有 JSON 外壳 → memory 空 → 判失败 → 重试 → 玩家看到「正文生成」两次。
const LONG_PROSE = [
  '【环境】停电后的客厅只剩窗外灰白的光。陆清羽把苏曼扶到沙发上，掌心贴着她后颈，',
  '能摸到一层薄汗。窗外传来雨水砸在空调外机上的声音，偶尔一两声喇叭，衬得屋里更静。',
  '她低声说了一句什么，气声很轻，被雨声盖住了大半。他俯下身，听见半句「别走」。',
  '远处路口的信号灯还在闪，红黄交替，把窗帘照出一层暖色的边。',
  '他抬手把窗帘重新拉严，隔绝了外头的喧嚣与灰暗，随后盘膝坐上床铺中央。'
].join('')

const pureProse = { text: LONG_PROSE, mid_term_memory: '', tavern_commands: [] }
check('纯正文先被闸门拦下（不直接落库）', checkCommitReadiness(pureProse).ok, false)
const pureSalvage = salvageMissingMemory(pureProse)
check('纯正文够长 → 兜底生效', pureSalvage.applied, true)
check('兜底补出了非空记忆', pureSalvage.memory.length > 0, true)
check('兜底后能通过闸门（不再触发重试）', checkCommitReadiness({ ...pureProse, mid_term_memory: pureSalvage.memory }).ok, true)
check('兜底记忆 = 首 110 字 + …… + 末 60 字', pureSalvage.memory.length, 110 + 2 + 60)
check('兜底记忆取到了正文开头', pureSalvage.memory.startsWith(LONG_PROSE.slice(0, 20)), true)
check('兜底记忆取到了正文结尾', pureSalvage.memory.endsWith(LONG_PROSE.slice(-20)), true)

// 不兜底的四种情况：都要交回上层重试
check('太短的残片不兜底', salvageMissingMemory({ text: '他点了点头。', mid_term_memory: '' }).applied, false)
check('失败占位符不兜底', salvageMissingMemory({ text: '（AI生成失败）', mid_term_memory: '' }).applied, false)
check('已有记忆不兜底（不覆盖模型给的原话）', salvageMissingMemory({ text: LONG_PROSE, mid_term_memory: '模型自己写的摘要' }).applied, false)
const halfJson = '{"text": "停电后的客厅只剩窗外灰白的光，他把窗帘拉严了，然后盘膝坐下开始运功。"'
check('半截 JSON 不兜底', salvageMissingMemory({ text: halfJson, mid_term_memory: '' }).applied, false)
check('空正文不兜底', salvageMissingMemory({ text: '', mid_term_memory: '' }).applied, false)

check('占位符识别-全角括号', isFailurePlaceholder('（AI生成失败）'), true)
check('占位符识别-半角括号', isFailurePlaceholder('( AI 生成失败 )'), true)
check('占位符识别-正常正文不算占位符', isFailurePlaceholder(LONG_PROSE), false)

fs.rmSync(outDir, { recursive: true, force: true })

if (fails.length) {
  console.log(`\n失败 ${fails.length} 条：`)
  for (const f of fails) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log(`test-turn-commit-gate: ${pass} 项断言全部通过`)
