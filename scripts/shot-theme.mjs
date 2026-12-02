/**
 * 主题校对台截图（一次性脚本，不参与构建）
 *
 * 为什么不用 puppeteer：本机只装了 Edge，puppeteer-core 拉起时直接退（Code 0、无 stderr），
 * 而 Edge 自带的 --headless=new --screenshot 同一台机器上能跑通。这里就用 CLI 版本，
 * 每个主题截一张，够核对配色与特异性用了。
 *
 * 用法：node scripts/shot-theme.mjs [theme...]
 * 产出：.preview/theme-<theme>.png
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const themes = process.argv.slice(2).length ? process.argv.slice(2) : ['light', 'xianxia', 'dark']

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
]
const browser = process.env.CHROME_PATH || CANDIDATES.find((p) => fs.existsSync(p))
if (!browser) {
  console.error('没找到 Chrome/Edge 可执行文件')
  process.exit(1)
}

const harness = `file:///${path.join(root, '.preview', 'theme-harness.html').replace(/\\/g, '/')}`

for (const theme of themes) {
  const out = path.join(root, '.preview', `theme-${theme}.png`)
  fs.rmSync(out, { force: true })
  const res = spawnSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--force-device-scale-factor=1.5',
      '--window-size=1180,820',
      `--screenshot=${out}`,
      `${harness}?theme=${theme}`
    ],
    { stdio: 'ignore', timeout: 60_000 }
  )
  if (res.error) {
    console.error(`✗ ${theme}: ${res.error.message}`)
    continue
  }
  // Edge 截完图进程就退，但写盘可能比退出晚一点
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  for (let i = 0; i < 40 && !fs.existsSync(out); i += 1) sleep(100)
  if (fs.existsSync(out)) console.log(`✓ ${theme} → ${out}`)
  else console.error(`✗ ${theme}: 没有生成截图`)
}
