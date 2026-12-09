/**
 * 生图模板（多套）回归
 *
 * 锁这几件事：
 *   1. 出厂就是三套（仙侠 / 古代 / 现代），不是「一套主模板 + 三个子画风」；
 *   2. 一套 = 风格段 + 主体段，正文插图只取风格段，肖像取两段；
 *   3. 旧 v7 数据能迁移成三套，坏数据回落出厂，模板之间不共享引用；
 *   4. 面板里能新增 / 复制 / 删除 / 恢复 / 切换启用。
 *
 * 纯 TS 模块，直接跑：node --experimental-strip-types scripts/test-image-templates.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

// localStorage 桩：Node 里没有，先铺好再 import 模块
const mem = new Map()
globalThis.localStorage = {
  getItem: (key) => (mem.has(key) ? mem.get(key) : null),
  setItem: (key, value) => mem.set(key, String(value)),
  removeItem: (key) => mem.delete(key),
}

const mod = await import(pathToFileURL(path.join(root, 'src/engine/rules/image/imageTemplates.ts')).href)
const {
  DEFAULT_PORTRAIT_TEMPLATES,
  PORTRAIT_STYLE_OPTIONS,
  PORTRAIT_VARIABLES,
  composePortraitPrompt,
  defaultTemplateFor,
  fillPortraitTemplate,
  imageStylePrompt,
  loadPortraitTemplates,
  savePortraitTemplates,
  templateOf,
  templateOptions,
} = mod

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fails.push(name)
    console.log(`  FAIL ${name}\n       实际 ${JSON.stringify(actual)}\n       期望 ${JSON.stringify(expected)}`)
  }
}
const checkTrue = (name, value) => check(name, !!value, true)

console.log('\n[1] 出厂三套')
const builtin = DEFAULT_PORTRAIT_TEMPLATES
check('出厂三套', builtin.templates.length, 3)
check('三套 id', builtin.templates.map((t) => t.id), ['xianxia', 'ancient', 'modern'])
check('三套风格类别', builtin.templates.map((t) => t.genre), ['xianxia', 'ancient', 'modern'])
check('默认启用仙侠', builtin.activeId, 'xianxia')
check('都标成出厂', builtin.templates.every((t) => t.builtin === true), true)
check('三套风格段互不相同', new Set(builtin.templates.map((t) => t.style)).size, 3)
check('三套主体段相同（画质规范共用）', new Set(builtin.templates.map((t) => t.body)).size, 1)
check('风格类别选项三档', PORTRAIT_STYLE_OPTIONS.map((o) => o.key), ['xianxia', 'ancient', 'modern'])
check('变量共 10 个', PORTRAIT_VARIABLES.length, 10)
checkTrue(
  '主体段带全部变量占位',
  PORTRAIT_VARIABLES.every((v) => builtin.templates[0].body.includes(v.key)),
)
checkTrue('风格段交代服饰', /服饰/.test(builtin.templates[0].style))
checkTrue('现代模板明确禁古装', /严禁古装|禁止：古装/.test(builtin.templates[2].style))

console.log('\n[2] 变量替换与拼装顺序')
check('填变量', fillPortraitTemplate('性别${gender}，姿态${action}', { gender: '女' }), '性别女，姿态')
check('没提供的变量整句留空', fillPortraitTemplate('前缀 ${location} 后缀', {}), '前缀  后缀'.replace(/\s{2,}/g, ' '))
const vars = {
  subject_type: '人族修士',
  gender: '女',
  appearance: '眉眼清冷',
  hair_style: '束发玉冠',
  attire: '月白长袍',
  location: '山门石阶',
  portrait_prompt: '手扶长剑',
}
const composed = composePortraitPrompt(vars, 'xianxia')
checkTrue('风格段排在最前面', composed.startsWith(builtin.templates[0].style.trim().slice(0, 20)))
checkTrue('主体段跟在后面', composed.includes('渲染域锁定'))
checkTrue('变量已被替换', composed.includes('人族修士') && composed.includes('山门石阶'))
checkTrue('没有漏掉的占位符', !/\$\{/.test(composed))
const composedModern = composePortraitPrompt(vars, 'modern')
checkTrue('换一套模板 → 提示词随之变', composedModern !== composed)

console.log('\n[3] 取模板')
check('按 id 取', templateOf('ancient').id, 'ancient')
check('按风格类别取', templateOf('modern').genre, 'modern')
check('未知 key → 回落到启用模板', templateOf('nope').id, builtin.activeId)
check('空 key → 启用模板', templateOf('').id, builtin.activeId)
check('风格段取启用模板', imageStylePrompt(), builtin.templates[0].style)
check('风格段按 id 取', imageStylePrompt('ancient'), builtin.templates[1].style)
check('风格段未知 key 回落启用模板', imageStylePrompt('unknown'), builtin.templates[0].style)
check(
  '模板选项带风格中文名',
  templateOptions().map((t) => t.genreLabel),
  ['仙侠', '古代', '现代'],
)

console.log('\n[4] 多套保存与读取')
mem.clear()
const five = {
  templates: [
    ...JSON.parse(JSON.stringify(builtin.templates)),
    { id: 'tpl-a', name: '我的清冷风', genre: 'xianxia', style: '自定义风格段 A', body: '自定义主体段 A', builtin: false },
    { id: 'tpl-b', name: '赛博都市', genre: 'modern', style: '自定义风格段 B', body: '自定义主体段 B', builtin: false },
  ],
  activeId: 'tpl-b',
}
savePortraitTemplates(five)
const loaded = loadPortraitTemplates()
check('能存住五套', loaded.templates.length, 5)
check('存住启用项', loaded.activeId, 'tpl-b')
check('自定义模板原样读回', templateOf('tpl-a').style, '自定义风格段 A')
check('自定义模板按 id 精确命中（同类别不串）', templateOf('tpl-b').body, '自定义主体段 B')
checkTrue('自定义模板不标出厂', templateOf('tpl-a').builtin === false)

console.log('\n[5] 旧 v7 迁移')
mem.clear()
mem.set(
  'huanjie_portrait_templates_v7',
  JSON.stringify({
    template: { name: '旧主模板', prompt: '旧主模板内容 ${appearance}' },
    styles: {
      xianxia: { name: '旧仙侠', prompt: '旧仙侠风格' },
      ancient: { name: '旧古代', prompt: '旧古代风格' },
      modern: { name: '旧现代', prompt: '旧现代风格' },
    },
    active: 'modern',
  }),
)
const migrated = loadPortraitTemplates()
check('迁移成三套', migrated.templates.length, 3)
check('沿用旧主模板作主体段', migrated.templates[0].body, '旧主模板内容 ${appearance}')
check('沿用旧子画风作风格段', migrated.templates[1].style, '旧古代风格')
check('沿用旧默认画风', migrated.activeId, 'modern')
checkTrue('迁移结果已写回 v8', (mem.get('huanjie_portrait_templates_v8') || '').includes('旧主模板'))

console.log('\n[6] 坏数据与边界')
mem.clear()
mem.set('huanjie_portrait_templates_v8', '{坏掉的 json')
check('坏 json → 出厂三套', loadPortraitTemplates().templates.length, 3)
mem.clear()
mem.set('huanjie_portrait_templates_v8', JSON.stringify({ templates: [], activeId: 'x' }))
check('空列表 → 出厂三套', loadPortraitTemplates().templates.length, 3)
mem.clear()
mem.set(
  'huanjie_portrait_templates_v8',
  JSON.stringify({ templates: [{ id: 'only', name: '唯一一套', genre: '古代' }], activeId: 'gone' }),
)
const fixed = loadPortraitTemplates()
check('activeId 失效 → 退回第一套', fixed.activeId, 'only')
check('非法风格类别 → 归到仙侠', fixed.templates[0].genre, 'xianxia')
checkTrue('缺风格段 → 补该类别出厂段', fixed.templates[0].style === builtin.templates[0].style)
checkTrue('缺主体段 → 补出厂主体段', fixed.templates[0].body === builtin.templates[0].body)
const noStore = loadPortraitTemplates()
noStore.templates[0].style = '污染'
check('改读回的对象不污染出厂常量', DEFAULT_PORTRAIT_TEMPLATES.templates[0].style !== '污染', true)
const freshSet = { templates: JSON.parse(JSON.stringify(builtin.templates)), activeId: 'modern' }
check(
  '恢复此模板默认走 defaultTemplateFor',
  defaultTemplateFor(templateOf('modern', freshSet)).style,
  builtin.templates[2].style,
)

console.log('\n[7] 面板接线')
const gallery = read('src/ui/views/game/GalleryPage.vue')
checkTrue('面板用 templateOptions 列模板', /templateOptions\(templates\)/.test(gallery))
checkTrue('有新增模板', /const addTemplate = /.test(gallery))
checkTrue('有复制模板', /const copyTemplate = /.test(gallery))
checkTrue('有删除模板（带确认）', /const removeTemplate = async/.test(gallery) && /confirmDialog\(\{[\s\S]{0,120}删除生图模板/.test(gallery))
checkTrue('有切换启用', /const setActive = /.test(gallery))
checkTrue('有恢复单套默认', /const resetTemplate = /.test(gallery))
checkTrue('有恢复出厂三套', /const resetAllTemplates = /.test(gallery) && /恢复出厂三套/.test(gallery))
checkTrue('风格段可编辑', /v-model="editing\.style"/.test(gallery))
checkTrue('主体段可编辑', /v-model="editing\.body"/.test(gallery))
checkTrue('风格类别可切换', /v-model="editing\.genre"/.test(gallery))
checkTrue('保存写 localStorage', /savePortraitTemplates\(JSON\.parse\(JSON\.stringify\(templates\)\)/.test(gallery))
checkTrue('不再引用旧结构 styles', !/templates\.styles/.test(gallery) && !/templates\.active\b/.test(gallery))

const portraitPanel = read('src/ui/components/game/PortraitPanel.vue')
checkTrue('肖像面板按模板列出', /templateOptions/.test(portraitPanel) && /templateId/.test(portraitPanel))

const taskCenter = read('src/engine/rules/image/imageTaskCenter.ts')
checkTrue('任务中心按模板解析画风', /templateOf\(options\.style\)\.genre/.test(taskCenter))
const sceneService = read('src/engine/rules/image/sceneImageService.ts')
checkTrue('正文插图只取风格段', /imageStylePrompt\(tpl\.id\)/.test(sceneService))
const portraitService = read('src/engine/rules/image/portraitService.ts')
checkTrue('肖像用完整模板拼装', /composePortraitPrompt\(vars, tpl\.id/.test(portraitService))

const pkg = JSON.parse(read('package.json'))
check('登记 test:imagetemplate', pkg.scripts['test:imagetemplate'], 'node --experimental-strip-types scripts/test-image-templates.mjs')

const total = pass + fails.length
console.log(`\n生图模板：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
