/**
 * 生图管理界面整合的固化测试（纯文本断言，不启动浏览器）
 *
 * 直接 `node scripts/test-gallery-ui.mjs`
 *
 * 锁三件事：
 *   1. API 页与生图管理页共用同一个新增/编辑弹窗，且生图管理侧限定为生图渠道；
 *   2. 三类生图用途选择从「API 管理 → 功能分配」挪到「生图管理 → 生图 API」；
 *   3. 首页「插件导入」换成「生图管理」，用顶级路由保证无存档也能进。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const modal = read('src/ui/components/dashboard/ApiEditorModal.vue')
const apiPage = read('src/ui/views/game/ApiPage.vue')
const galleryPage = read('src/ui/views/game/GalleryPage.vue')
const home = read('src/ui/views/ModeSelection.vue')
const app = read('src/App.vue')
const router = read('src/app/router/index.ts')
const shell = read('src/ui/views/GallerySettingsView.vue')

let pass = 0
const fails = []
const check = (name, ok) => {
  if (ok) pass += 1
  else fails.push(name)
}

// ── 1. 共享弹窗 ──────────────────────────────────────────────────
check('弹窗组件存在', /defineOptions\(\{ name: 'ApiEditorModal' \}\)/.test(modal))
check('弹窗支持 all / image 两种模式', /mode\?: 'all' \| 'image'/.test(modal))
check('生图模式默认 gpt-image', /provider: 'gpt-image'/.test(modal))
check('生图模式只显示生图接口一组', /v-if="mode === 'all'"[\s\S]*v-if="mode === 'all'"[\s\S]*<span class="pg-label">{{ mode === 'image' \? '生图接口'/s.test(modal))
check('弹窗由父页面注入获取模型', /fetchModels: \(draft: Partial<APIConfig>\) => Promise<string\[\]>/.test(modal))
check('弹窗由父页面注入保存', /save: \(editingId: string \| null, draft: Partial<APIConfig>\) => void/.test(modal))
// vue-tsc 会把 `&& test` 里的函数类型判成永真，必须写 typeof 才通得过模板检查
check('生图模式提供测试连接', /mode === 'image' && typeof test === 'function'/.test(modal))
check('生图模式补齐尺寸 / 质量 / 超时 / RPM', /imageWidth/.test(modal) && /imageQuality/.test(modal) && /imageTimeout/.test(modal) && /imageRpm/.test(modal))

// ── 2. 两个页面都接弹窗 ──────────────────────────────────────────
check('API 页改用共享弹窗', /<ApiEditorModal[\s\S]*?:fetch-models="m\.fetchModels"/.test(apiPage))
check('API 页不再内联三组服务商', !/CHAT_PROVIDER_OPTIONS/.test(apiPage))
check('API 页编辑器脚本已移除', !/const saveEditor = \(\)/.test(apiPage))
check('生图管理页改用共享弹窗', /<ApiEditorModal[\s\S]*?mode="image"[\s\S]*?:test="testApi"/.test(galleryPage))
check('生图管理页不再内联编辑器', !/const blankDraft = /.test(galleryPage) && !/class="editor"/.test(galleryPage))
// 保存统一走 useApiManager.save：里面才有关键字归一化（去 Bearer）和地址校验
check('生图管理页保存走 useApiManager', /m\.save\(id, \{ \.\.\.d, name \}\)/.test(galleryPage))
check('生图管理页不再自己拼 payload', !/addAPI\(payload/.test(galleryPage))
check('保存前补默认渠道名', /\|\| '生图渠道'/.test(galleryPage))
check('生图管理页测试走生图连接', /testImageConnection\(\{/.test(galleryPage))

// ── 3. 两类用途选择搬到生图管理 ──────────────────────────────────
check('API 页不再有 imageFunctions', !/imageFunctions/.test(apiPage))
check('API 页不再有 setImageEnabled', !/setImageEnabled/.test(apiPage))
check('API 页不再导入 enableImageChannel', !/enableImageChannel/.test(apiPage))
check('生图管理页有两类用途定义', /'image_portrait'[\s\S]*'image_scene'/.test(galleryPage) && !/image_private/.test(galleryPage))
check('生图管理页有用途分配界面', /class="usage-board"/.test(galleryPage) && /class="usage-row"/.test(galleryPage))
check('用途开关走 setImageEnabled', /@change="setImageEnabled\(f\.type/.test(galleryPage))
check('用途指派走 m.assign', /m\.assign\(f\.type/.test(galleryPage))
check('开启时走 enableImageChannel', /enableImageChannel\(type\)/.test(galleryPage))
check('生图管理页提示不再指向 API 管理', !/请到「API 管理 → 功能分配」里设置/.test(galleryPage))

// ── 4. 首页入口 ──────────────────────────────────────────────────
check('首页按钮文案改为生图管理', /生图管理/.test(home))
check('首页不再有插件导入按钮', !/插件导入/.test(home) && !/open-scripts/.test(home))
check('首页发出 open-gallery', /emit\('open-gallery'\)/.test(home))
check('首页图标改成 Images', /Images/.test(home) && !/Puzzle/.test(home))
check('App 接住 open-gallery', /@open-gallery="openGallerySettings"/.test(app))
check('App 跳顶级 /gallery', /router\.push\('\/gallery'\)/.test(app))
check('脚本库弹窗代码仍保留', /showScriptModal/.test(app))
check('顶级 /gallery 路由存在', /path: '\/gallery'[\s\S]*?name: 'GalleryStandalone'/.test(router))
check('独立页外壳渲染 GalleryPage', /import GalleryPage from .*GalleryPage\.vue/.test(shell) && /<GalleryPage \/>/.test(shell))
check('游戏内 /game/gallery 路由仍在', /path: 'gallery'[\s\S]*?component: GalleryPage/.test(router))

const total = pass + fails.length
console.log(`\n生图管理界面整合：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
