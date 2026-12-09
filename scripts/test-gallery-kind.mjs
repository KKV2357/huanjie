/**
 * 图库三类分开显示的回归锁
 *
 * 锁四件事：
 *   1. LibraryImage 有 kind 字段，肖像 / 正文入库时各打各的标；
 *   2. 老数据没有 kind 时按提示词特征兜底归类，旧隐私图一律并入正文；
 *   3. 图像库页面只有肖像 / 正文两类筛选与计数，不再出现隐私类别；
 *   4. 导出带分类字段，清空 / 删除文案不再一口一个「肖像」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compileFiles, resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

let pass = 0
const fails = []
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fails.push(name + (detail ? ` — ${detail}` : ''))
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('\n[1] 数据模型与入库打标')
const lib = read('src/engine/rules/image/imageLibrary.ts')
check('定义 ImageKind 类型', /export type ImageKind = 'portrait' \| 'scene'/.test(lib))
check('LibraryImage 有 kind 字段', /kind\?: ImageKind \| 'private'/.test(lib))
check('导出两类中文标签', /portrait: '肖像'/.test(lib) && /scene: '正文'/.test(lib) && !/private: '隐私'/.test(lib))
check('旧 private 标记会被归一', /export function normalizeLibraryImageKind/.test(lib) && /image\.kind === 'private'/.test(lib))

const portraitSvc = read('src/engine/rules/image/portraitService.ts')
const sceneSvc = read('src/engine/rules/image/sceneImageService.ts')
check('肖像生成打 portrait 标', /kind: 'portrait'/.test(portraitSvc))
check('肖像入库三处都打标', (portraitSvc.match(/kind: 'portrait'/g) || []).length >= 3)
check('正文生成打 scene 标', /kind: 'scene'/.test(sceneSvc))
check('图库复用复制记录也标肖像', /从图库复用后这条记录/.test(portraitSvc))

console.log('\n[2] 老数据兜底推断（真编译执行）')
const outDir = path.join(root, '.tmp-gallerykind')
compileFiles({
  outDir,
  files: ['src/engine/rules/image/imageLibrary.ts'],
  module: 'esnext',
})
const m = await import(pathToFileURL(resolveTmp(outDir, 'imageLibrary.js')).href + `?v=${Date.now()}`)
const { inferImageKind, normalizeLibraryImageKind, IMAGE_KIND_LABEL } = m

check('显式 portrait 优先', inferImageKind({ kind: 'portrait', prompt: 'scenery, wide shot' }) === 'portrait')
check('显式 scene 优先于提示词', inferImageKind({ kind: 'scene', prompt: 'masterpiece' }) === 'scene')
check('旧 private 标记并入正文', inferImageKind({ kind: 'private', prompt: 'masterpiece' }) === 'scene')
check('NAI 旧隐私词并入正文', inferImageKind({ prompt: 'close-up, no head, breasts' }) === 'scene')
check('中文旧隐私词并入正文', inferImageKind({ prompt: '私密部位特写' }) === 'scene')
check('NAI 正文词兜底', inferImageKind({ prompt: 'scenery, wide shot, environment' }) === 'scene')
check('中文正文词兜底', inferImageKind({ prompt: '正文插图：街市场景' }) === 'scene')
check('普通肖像提示词兜底', inferImageKind({ prompt: 'masterpiece, 1girl, silver hair' }) === 'portrait')
check('本地导入图兜底为肖像', inferImageKind({ prompt: '本地上传：照片.png' }) === 'portrait')
check('空提示词兜底为肖像', inferImageKind({ prompt: '' }) === 'portrait')
check('两类标签齐全', IMAGE_KIND_LABEL.portrait === '肖像' && IMAGE_KIND_LABEL.scene === '正文' && IMAGE_KIND_LABEL.private === undefined)
check('旧 private 记录需要回写', normalizeLibraryImageKind({ kind: 'private', prompt: 'masterpiece' }).changed === true)
check('归一后写成 scene', normalizeLibraryImageKind({ kind: 'private', prompt: 'masterpiece' }).image.kind === 'scene')

console.log('\n[3] 图库页面分类显示')
const page = read('src/ui/views/game/GalleryPage.vue')
check('引入 inferImageKind', /inferImageKind,/.test(page))
check('引入 IMAGE_KIND_LABEL', /IMAGE_KIND_LABEL,/.test(page))
check('有二级筛选状态', /kindFilter = ref<ImageKind \| 'all'>/.test(page))
check('筛选后列表', /filteredRows = computed/.test(page))
check('两类计数', /kindCounts = computed/.test(page) && /portrait: 0, scene: 0/.test(page))
check('模板渲染筛选按钮', /v-for="k in kindFilters"/.test(page))
check('模板渲染筛选后列表', /v-for="row in filteredRows"/.test(page))
check('卡片带分类角标', /IMAGE_KIND_LABEL\[inferImageKind\(row\)\]/.test(page))
check(
  '顶部摘要只有两类',
  /hub-summary">肖像 \{\{ kindCounts\.portrait \}\} · 正文 \{\{ kindCounts\.scene \}\}/.test(page)
    && !/hub-summary[^<]*隐私/.test(page),
)
check('空状态按分类给文案', /emptyTitle/.test(page) && /emptyDesc/.test(page))
check('正文空状态提示开启正文生图', /开启正文生图后/.test(page))
check('不再出现隐私分类入口', !/key: 'private'/.test(page) && !/type: 'image_private'/.test(page) && !/label: '隐私'/.test(page))
check('分类角标不挡删除按钮', /\.badge\.kind[\s\S]{0,120}top: 6px/.test(page))

console.log('\n[4] 导出与清空文案')
check('导出带 kind 字段', /kind: inferImageKind\(row\)/.test(page))
check('导出文件名不再叫肖像库', !/肖像图像库/.test(page))
check('清空文案覆盖两类', /将删除全部[\s\S]{0,80}（肖像 \/ 正文）/.test(page) && !/（肖像 \/ 正文 \/ 隐私/.test(page))
check('删除文案不再假定是肖像', /若它正作为某角色的肖像/.test(page))

const pkg = JSON.parse(read('package.json'))
check('登记 test:gallerykind', pkg.scripts['test:gallerykind'] === 'node scripts/test-gallery-kind.mjs')

const total = pass + fails.length
console.log(`\n图库分类：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
