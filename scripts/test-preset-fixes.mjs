/**
 * 第四轮筛查修复回归（静态断言）
 *
 * 直接 `node scripts/test-preset-fixes.mjs`
 *
 * 锁住这轮确认的 11 个 bug 里适合静态锁的部分。行为层的覆盖在
 * test:comfy（节点 id 失效回落）、test:imagepersist（主角肖像路径）里。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => {
  const file = path.join(root, rel)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : ''
}

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fail += 1
  console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const lib = read('src/engine/prompt/library/stPresetLibrary.ts')
const panel = read('src/ui/components/dashboard/ImportPanel.vue')
const regex = read('src/engine/ai/tavern/regexEngine.ts')
const gallery = read('src/ui/views/game/GalleryPage.vue')
const manager = read('src/app/composables/useApiManager.ts')
const sys = read('src/engine/ai/AIBidirectionalSystem.ts')
const modal = read('src/ui/components/dashboard/ApiEditorModal.vue')

console.log('\n[一] 存档图片路径')
check('主角肖像合并到角色.身份', /identity\.肖像 = liveCharacter\.肖像/.test(sys))
check('不再写无人读取的角色.肖像', !/snapshotCharacter\.肖像\s*=/.test(sys))

console.log('\n[二] 预设去重指纹')
check('源文件内容指纹已落库', /sourceFingerprint\?: string/.test(lib) && /\.\.\(sourceFingerprint \? \{ sourceFingerprint \} : \{\}\)/.test(lib))
check('指纹是全量哈希而非首尾切片', /function fingerprintOf\(text: string\)/.test(lib)
  && /hash \^= text\.charCodeAt\(i\)/.test(lib)
  && !/slice\(0, 48\)/.test(lib))
check('判重优先用解析前的源文件', /if \(preset\.sourceFingerprint && incomingRaw\)/.test(lib))
check('剧情预设也传原始 JSON 做指纹', /savePreset\(presetName, parsed\.entries, rawData\)/.test(panel))
check('不再传 undefined 丢掉 plot 原文', !/isPlot \? undefined : rawData/.test(panel))

console.log('\n[三] 预设写库与正则同步')
check('重导已存在预设会补同步正则', /const duplicate = lib\.presets\.find/.test(lib)
  && /syncEmbeddedRegex\(raw, 'preset', \{ presetId: duplicate\.id \}\)/.test(lib))
check('先写库再同步正则池', (() => {
  const saveAt = lib.indexOf('saveLibrary(lib)', lib.indexOf('lib.presets.push(preset)'))
  const syncAt = lib.indexOf("syncEmbeddedRegex(raw, 'preset', { presetId })", lib.indexOf('lib.presets.push(preset)'))
  return saveAt > 0 && syncAt > 0 && saveAt < syncAt
})())
check('本次正则结果只留内存做提示', /if \(regexSync\?\.found\) preset\.regexSync = regexSync/.test(lib))

console.log('\n[四] 正则脚本归属不能被抢占')
check('同 id 属于别的预设时另落副本', /ownedByOther/.test(regex) && /`\$\{script\.id\}@\$\{presetId\}`/.test(regex))
check('只认领真正没归属的老脚本', /if \(presetId && !prev\.__presetId\)/.test(regex))
check('不再无条件改写他人归属', !/if \(presetId && prev\.__presetId !== presetId\)/.test(regex))

console.log('\n[五] 切换预设与编辑缓冲')
check('写回失败会抛给调用方', /await setEntryContents\(preset\.id, updates\)[\s\S]{0,160}toast\.success[\s\S]{0,80}\}/.test(panel)
  && /catch \(error\)[\s\S]{0,200}未保存的修改写回失败/.test(panel))
check('写回失败时不清缓冲', /用户刚打的字还在，可以点「保存修改」重试/.test(panel))
check('切页签自动保存后刷新列表', /await flushDirtyEdits\(activePreset\.value, '保存了'\)[\s\S]{0,200}await refreshPresets\(\)/.test(panel))
check('面板里已无阻塞式 confirm 调用', !/window\.confirm\s*\(/.test(panel))

console.log('\n[六] 图库与渠道表单')
check('切到图像库标签会刷新', /watch\(tab, \(value\) => \{[\s\S]{0,160}refreshLibrary\(\)/.test(gallery))
check('非 ComfyUI 渠道显式清空专属字段', /for \(const key of comfyKeys\) comfyFields\[key\] = undefined/.test(manager))
check('ComfyUI 字段白名单存在', /comfyFields\.comfyWorkflow = String\(draft\.comfyWorkflow \|\| ''\)\.trim\(\)/.test(manager))
check('失效节点 id 在检查工作流时会被清掉', /found\.stalePositive[\s\S]{0,200}comfyPositiveNode = ''/.test(modal))

console.log(`\n通过 ${pass} 项，失败 ${fail} 项\n`)
process.exit(fail ? 1 : 0)
