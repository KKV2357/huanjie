/**
 * 「创世神殿预设」字段对齐回归测试
 *
 * 直接 `node scripts/test-preset-fields.mjs`
 *
 * 为什么需要它：预设的保存块和载入块分别写在 CharacterCreation.vue 的两个函数里，
 * 中间没有任何类型层面的强制约束。R113 玩家报的问题正是这一类——
 * 载入后「改了道号再开局」做不到，因为外貌 / 性格 / 开局场景 / 修为 / 出生点
 * 只存在于载入代码的想象里，保存时压根没写进去，回填出来都是空字符串。
 *
 * 所以这里不测行为，只锁住一条不变量：
 *   载入时读到的每个 `presetData.X`，保存时必须真的写进 data，且类型里有声明。
 *
 * 纯文本检查，不起 DOM / 不连 IndexedDB。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const viewPath = path.join(root, 'src/ui/views/CharacterCreation.vue')
const typePath = path.join(root, 'src/engine/ai/presetManager.ts')

const view = fs.readFileSync(viewPath, 'utf8')
const typeSrc = fs.readFileSync(typePath, 'utf8')

/** 只取 `presetData: Omit<CharacterPreset, ...>` 到 `savePreset(presetData)` 之间的保存块 */
const saveStart = view.indexOf('const presetData: Omit<CharacterPreset')
const saveEnd = view.indexOf('await savePreset(presetData)')
if (saveStart < 0 || saveEnd < 0 || saveEnd < saveStart) {
  console.error('[失败] 在 CharacterCreation.vue 里找不到预设保存块，测试已失效，请更新本脚本')
  process.exit(1)
}
const saveBlock = view.slice(saveStart, saveEnd)

/**
 * 载入侧的读取点。
 * 注意 `result.presetData.name` / `.description` 是弹窗回传的外层信息，
 * 不属于 data，要排除掉。
 */
const readFields = new Set()
for (const m of view.matchAll(/(?<![\w$.])presetData\.([A-Za-z_$][\w$]*)/g)) {
  readFields.add(m[1])
}

/** CharacterPreset['data'] 的字段声明 */
const ifaceStart = typeSrc.indexOf('export interface CharacterPreset')
const ifaceEnd = typeSrc.indexOf('\n}', ifaceStart)
const iface = ifaceStart >= 0 ? typeSrc.slice(ifaceStart, ifaceEnd) : ''

let pass = 0
const fails = []
const ok = (name, cond, detail = '') => {
  if (cond) pass += 1
  else fails.push(detail ? `${name}（${detail}）` : name)
}

ok('能解析到载入侧的字段读取', readFields.size > 0, `读到 ${readFields.size} 个`)

for (const field of [...readFields].sort()) {
  // 保存块里必须出现 `field:` 形式的键
  ok(`保存块缺少 ${field}`, new RegExp(`(^|[\\s{,])${field}\\s*:`).test(saveBlock))
  // 类型声明里必须有这个可选字段（否则 TS 只是没报错地传了个多余属性）
  ok(`CharacterPreset.data 未声明 ${field}`, new RegExp(`(^|[\\s{;])${field}\\??\\s*:`).test(iface))
}

// 反向：R113 补的这几项是玩家最常改的，缺一个就等于「一套预设只能用一次」
const mustHave = [
  'appearance',
  'personality',
  'openingScene',
  'realm',
  'elementPoints',
  'birthPlace',
  'useStreamingStart',
  'splitResponseGeneration',
]
for (const field of mustHave) {
  ok(`载入侧没读 ${field}（保存了却不用，等于白存）`, readFields.has(field))
}

if (fails.length) {
  console.error('\n预设字段对齐：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n预设字段测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`预设字段测试：${pass} 通过，0 失败`)
