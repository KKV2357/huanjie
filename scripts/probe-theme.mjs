/**
 * 主题探针：读三套 data-theme 下关键元素的计算样式，断言令牌真的落到了元素上。
 *
 * 为什么不用 puppeteer.launch：本机 Edge 被 puppeteer 拉起时直接退（Code 0、无 stderr），
 * 但手动带 --remote-debugging-port 起得来。所以这里自己拉浏览器，再用 puppeteer.connect 接管。
 * 为什么不用 --dump-dom：本机 Edge 的 --dump-dom 不往 stdout 写东西。
 *
 * 用法：node scripts/probe-theme.mjs
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
]
const browserPath = process.env.CHROME_PATH || CANDIDATES.find((p) => fs.existsSync(p))
if (!browserPath) {
  console.error('没找到 Chrome/Edge 可执行文件')
  process.exit(1)
}

const PORT = 9333
// 每次跑用独立 profile：上一轮若没退干净，会锁住旧目录（EBUSY），不必和它纠缠
const profile = path.join(root, '.preview', `.probe-profile-${process.pid}`)
try {
  fs.rmSync(profile, { recursive: true, force: true })
} catch {
  /* 目录不存在或锁着都无所谓，反正下面用新的 */
}

const child = spawn(
  browserPath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--allow-file-access-from-files',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    'about:blank'
  ],
  { stdio: 'ignore', detached: false }
)

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
let browser = null
for (let i = 0; i < 60 && !browser; i += 1) {
  try {
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null })
  } catch {
    sleep(250)
  }
}
if (!browser) {
  child.kill()
  console.error(`连不上调试端口 ${PORT}`)
  process.exit(1)
}

const cleanup = async () => {
  try {
    await browser?.disconnect()
  } catch {
    /* 忽略 */
  }
  child.kill()
}

let failed = 0
let passed = 0
const assert = (cond, label, detail) => {
  if (cond) {
    passed += 1
    console.log(`  ✓ ${label}`)
  } else {
    failed += 1
    console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

try {
  const page = await browser.newPage()
  const harness = `file:///${path.join(root, '.preview', 'theme-probe.html').replace(/\\/g, '/')}`
  await page.goto(harness, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts?.ready)
  const data = JSON.parse(await page.evaluate(() => document.getElementById('report').textContent))

  console.log('\n主题令牌')
  assert(data.xianxia.bodyBg === '#eef5f3', '青瓷：--ui-bg 为浅青纸面 #eef5f3', data.xianxia.bodyBg)
  assert(data.light.bodyBg === '#ffffff', '白昼：--ui-bg 仍为纯白', data.light.bodyBg)
  assert(data.dark.bodyBg === '#0a0a0a', '暗夜：--ui-bg 仍为近黑', data.dark.bodyBg)

  console.log('\n强调色与边框')
  const tagBorder = data.xianxia.tagBorder['border-top-color']
  const btnBg = `${data.xianxia.btn['background-image']} ${data.xianxia.btn['background-color']}`
  assert(/138, 92, 18|#8a5c12/i.test(data.xianxia.quote.color), '青瓷：对话是褐金（浅青底上唯一分得清的口语色）', data.xianxia.quote.color)
  assert(/47, 125, 117|#2f7d75/i.test(tagBorder), '青瓷：描边走深青绿', tagBorder)
  assert(/47, 125, 117|#2f7d75|linear-gradient/i.test(btnBg), '青瓷：主按钮是青绿渐变', btnBg)
  assert(
    /245, 251, 250|#f5fbfa/i.test(data.xianxia.btn.color),
    '青瓷：主按钮文字为近白（深青绿底上才有对比）',
    data.xianxia.btn.color
  )

  console.log('\n纸面')
  assert(data.xianxia.storyBg !== 'rgb(255, 255, 255)', '青瓷：正文纸面不是纯白（要落在浅青上）', data.xianxia.storyBg)
  assert(
    ['#f4faf8', 'rgb(244, 250, 248)', '#eef5f3', 'rgb(238, 245, 243)'].includes(data.xianxia.paperBg),
    '青瓷：gm-paper 与纸面同色系',
    data.xianxia.paperBg
  )

  console.log('\n书法字体是否被白瓷压回无衬线')
  const isCalli = (font) => /Ma Shan Zheng|STXingkai|华文行楷|KaiTi|楷体/i.test(font)
  assert(isCalli(data.xianxia.secH3['font-family']), '青瓷：小节标题用书法体', data.xianxia.secH3['font-family'])
  assert(isCalli(data.xianxia.brandFont['font-family']), '青瓷：品牌标题用书法体', data.xianxia.brandFont['font-family'])
  assert(!isCalli(data.light.secH3['font-family']), '白昼：标题仍是无衬线（白瓷口径没被动到）', data.light.secH3['font-family'])
  assert(!isCalli(data.dark.secH3['font-family']), '暗夜：标题仍是无衬线', data.dark.secH3['font-family'])

  console.log('\n金线装饰只属于青瓷')
  assert(/gradient/.test(data.xianxia.cnameBefore), '青瓷：小节标题前有金线', data.xianxia.cnameBefore)
  assert(!data.light.cnameBefore || data.light.cnameBefore === 'none', '白昼：没有额外金线', data.light.cnameBefore)
  assert(!data.dark.cnameBefore || data.dark.cnameBefore === 'none', '暗夜：没有额外金线', data.dark.cnameBefore)

  console.log('\n滚动条')
  assert(data.xianxia.scrollbar.includes('47, 125, 117'), '青瓷：滚动条取深青绿', data.xianxia.scrollbar)
} catch (error) {
  failed += 1
  console.error('探针执行失败：', error instanceof Error ? error.message : error)
} finally {
  await cleanup()
}

console.log(`\n${failed === 0 ? '全部通过' : '有失败'}：${passed} 通过 / ${failed} 失败`)
process.exit(failed === 0 ? 0 : 1)
