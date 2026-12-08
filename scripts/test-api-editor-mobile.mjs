/**
 * 移动版「新增 API」弹窗与独立页页头的固化测试（纯文本断言，不启动浏览器）
 *
 * 直接 `node scripts/test-api-editor-mobile.mjs`
 *
 * 锁两件事：
 *   1. 共享 API 编辑弹窗经 Teleport 渲染，必须自带服务商图标的尺寸约束，
 *      否则 1024×1024 原图撑满弹窗、表单被挤出可视区，移动端无法填写/保存；
 *   2. 三个独立页外壳窄屏下标题不竖排（nowrap + 标题独占一行）。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const modal = read('src/ui/components/dashboard/ApiEditorModal.vue')
const apiShell = read('src/ui/views/ApiSettingsView.vue')
const galleryShell = read('src/ui/views/GallerySettingsView.vue')
const logShell = read('src/ui/views/LogSettingsView.vue')

let pass = 0
const fails = []
const check = (name, ok) => {
  if (ok) pass += 1
  else fails.push(name)
}

// ── 1. 弹窗自带图标尺寸约束（Teleport 后 scoped 样式拿不到 ApiPage 的定义） ──
check('弹窗确实经 Teleport 渲染', /<Teleport to="body">/.test(modal))
check('弹窗头部用 p-icon.lg 包服务商图标', /class="p-icon lg"[\s\S]{0,200}PROVIDER_ICONS/.test(modal))
check('弹窗自带 .p-icon 基础尺寸', /\.p-icon\s*\{[^}]*width:\s*36px[^}]*height:\s*36px/.test(modal))
check('弹窗自带 .p-icon img 尺寸', /\.p-icon img\s*\{[^}]*width:\s*24px[^}]*height:\s*24px/.test(modal))
check('弹窗自带 .p-icon.lg 尺寸', /\.p-icon\.lg\s*\{[^}]*width:\s*48px[^}]*height:\s*48px/.test(modal))
check('弹窗自带 .p-icon.lg img 尺寸', /\.p-icon\.lg img\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/.test(modal))
check('头部图标带 max-* 兜底', /\.p-icon\.lg img\s*\{[^}]*max-width:\s*32px[^}]*max-height:\s*32px/.test(modal))
check('服务商按钮图标仍有尺寸', /\.provider img\s*\{[^}]*width:\s*20px/.test(modal))
check('标题容器允许收缩', /\.e-title\s*\{[^}]*min-width:\s*0/.test(modal))
check('弹窗 body 可滚动', /\.cc-modal-body|overflow-y:\s*auto/.test(modal) || /cc-modal-body/.test(modal))

// ── 2. 三个独立页窄屏标题不竖排 ──
for (const [label, src] of [['API 管理', apiShell], ['生图管理', galleryShell], ['运行日志', logShell]]) {
  check(`${label}页标题 nowrap`, /\.av-title-text h1\s*\{[^}]*white-space:\s*nowrap/.test(src))
  check(`${label}页副标题 nowrap`, /\.av-title-text span\s*\{[^}]*white-space:\s*nowrap/.test(src))
  check(`${label}页有窄屏媒体查询`, /@media \(max-width: 640px\)/.test(src))
  check(`${label}页窄屏标题独占一行`, /@media \(max-width: 640px\)\s*\{[\s\S]*?\.av-title\s*\{[^}]*flex:\s*1 1 100%/.test(src))
  check(`${label}页窄屏按钮独占一行`, /@media \(max-width: 640px\)\s*\{[\s\S]*?\.av-tools\s*\{[^}]*flex:\s*1 1 100%/.test(src))
}

const total = pass + fails.length
console.log(`\n移动版 API 弹窗与页头：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
