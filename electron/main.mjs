/**
 * 幻界 · 绿色便携版 主进程（ESM）
 *
 * 为什么用 .mjs 而不是 .cjs：
 *   根 package.json 声明了 "type": "module"，在 Electron 45 下 CJS 主进程里
 *   的 require('electron') 会退化解析到 node_modules/electron 这个 npm 包
 *   （返回 exe 路径字符串），拿不到 app / BrowserWindow 等 API。
 *   改用官方支持的 ESM 主进程后，import 'electron' 走 Electron 内置解析，正常。
 *
 * 三个关键点：
 *   1. app.setPath('userData', ...) 必须在 app ready 之前调用
 *   2. 用自定义 app:// 协议加载页面，file:// 下 Chromium 禁用 IndexedDB
 *   3. app:// 必须注册为 privileged standard scheme，否则没有正常 origin
 */

import { app, BrowserWindow, protocol, Menu, shell, dialog, ipcMain, net, screen } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  checkProxyTarget,
  clampTimeout,
  filterProxyHeaders,
  isTopFrameSender,
  prepareApiProxyRequest
} from './proxyGuard.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const isDev = !app.isPackaged

// 窗口标题固定显示应用名（不跟随页面 document.title）
const WINDOW_TITLE = '幻界'

// ---------- 1. 数据目录：放在 exe 同级 ----------
// 单文件便携版（electron-builder portable）会把程序解压到临时目录再运行，
// 此时 app.getPath('exe') 指向临时目录，数据会跟着临时目录一起被清掉。
// electron-builder 会把真实 exe 所在目录放进 PORTABLE_EXECUTABLE_DIR，优先用它。
const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'))
// HUANJIE_DATA_DIR 只给自动化/调试用：另起一份数据副本跑，避免和正在运行的游戏抢同一个 leveldb。
// 正常启动永远走 data-dev / data，不受影响。
const dataDir =
  process.env.HUANJIE_DATA_DIR || (isDev ? path.join(__dirname, '..', 'data-dev') : path.join(exeDir, 'data'))

try {
  fs.mkdirSync(dataDir, { recursive: true })
  app.setPath('userData', dataDir)
  app.setPath('sessionData', path.join(dataDir, 'session'))
  app.setPath('cache', path.join(dataDir, 'cache'))
} catch (err) {
  console.error('[启动] 初始化数据目录失败：', err)
}

// ---------- 2. 注册 app:// 为特权协议（必须在 ready 之前）----------
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

// ---------- 静态资源根目录 ----------
const DIST_DIR = path.resolve(__dirname, '..', 'dist')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
}

let mainWindow = null

function createWindow() {
  // 启动即建好当天的日志文件并写入会话标记。
  // 否则在默认（静音）状态下没有任何 console 输出，日志目录压根不会出现。
  ensureLogStream()

  // [本地改造] 尺寸策略：
  //   高度恒定为屏幕工作区最大高度（排除任务栏），不可上下拉伸；
  //   宽度最小可缩到屏幕工作区宽度的一半的 2/3（即 1/3，约 533px）——
  //   最初是一半（800），用户反馈还是太宽，改为再乘 2/3。
  const workArea = screen.getPrimaryDisplay().workArea
  const FIXED_HEIGHT = workArea.height
  const MIN_WIDTH = Math.floor(workArea.width / 3)

  const INIT_WIDTH = Math.min(1440, workArea.width)
  writeLog('info', `[窗口] 工作区=${workArea.width}x${workArea.height} 初始宽=${INIT_WIDTH} 最小宽=${MIN_WIDTH} 锁定高=${FIXED_HEIGHT}`)

  mainWindow = new BrowserWindow({
    width: INIT_WIDTH,
    height: FIXED_HEIGHT,
    x: Math.max(workArea.x, workArea.x + Math.floor((workArea.width - INIT_WIDTH) / 2)),
    y: workArea.y,
    minWidth: MIN_WIDTH,
    minHeight: FIXED_HEIGHT,
    backgroundColor: '#0d1117',
    show: false,
    autoHideMenuBar: true,
    title: WINDOW_TITLE,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webSecurity: true
    }
  })

  // 高度锁死：Electron 没有 maxHeight 选项，监听 resize 把高度拉回工作区高度。
  // setSize 会再次触发 resize，此时高度已一致，不会形成循环。
  mainWindow.on('resize', () => {
    if (!mainWindow) return
    const [, h] = mainWindow.getSize()
    if (h !== FIXED_HEIGHT) {
      const [w] = mainWindow.getSize()
      mainWindow.setSize(w, FIXED_HEIGHT)
    }
  })

  // 必须在 loadURL 之前挂上，否则会漏掉应用启动阶段的大量初始化日志
  attachConsoleLogging(mainWindow)

  // 窗口标题固定成指定数字：页面加载时 document.title 会触发 page-title-updated，
  // 必须先拦下来再放行加载，否则首次进入会被 index.html 里的 <title> 覆盖。
  mainWindow.on('page-title-updated', (e) => {
    e.preventDefault()
    mainWindow.setTitle(WINDOW_TITLE)
  })
  mainWindow.webContents.on('did-finish-load', () => mainWindow.setTitle(WINDOW_TITLE))

  mainWindow.loadURL('app://huanjie/index.html')

  mainWindow.once('ready-to-show', () => mainWindow.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ---------- 文件保存 ----------
// 页面跑在 app:// 自定义协议下，<a download> 下的 blob 只会留下 .tmp 残片，
// 因此导出统一交给主进程：渲染侧传 base64，这里弹「另存为」再落盘。
function registerFileSaver() {
  ipcMain.handle('save-file', async (_evt, payload) => {
    try {
      const name = String(payload?.name || 'export.bin')
      const base64 = String(payload?.base64 || '')
      if (!base64) return { ok: false, error: '内容为空' }
      const ext = (name.split('.').pop() || 'bin').toLowerCase()
      const filters =
        ext === 'zip' ? [{ name: '压缩包', extensions: ['zip'] }]
        : ext === 'html' ? [{ name: '网页', extensions: ['html'] }]
        : ext === 'txt' ? [{ name: '文本', extensions: ['txt'] }]
        : []
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: '保存文件',
        defaultPath: path.join(app.getPath('downloads'), name),
        filters
      })
      if (canceled || !filePath) return { ok: false, canceled: true }
      fs.writeFileSync(filePath, Buffer.from(base64, 'base64'))
      return { ok: true, path: filePath }
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) }
    }
  })
}

// ---------- API 配置种子 ----------
// 目的：换机器、重装、或重开一个干净的数据目录时，不用在界面里把地址/Key/温度/
// 输出上限再填一遍。种子文件放在数据目录里（data 或 data-dev），不进仓库、不随包分发、
// 也不写进前端 bundle。
// 渲染进程在挂载应用之前读一次；只有 localStorage 里还没有 api_management_config 时
// 才会采用，所以不会覆盖用户之后在界面里做的任何修改。
function registerApiSeed() {
  ipcMain.handle('get-api-seed', async () => {
    try {
      const seedPath = path.join(dataDir, 'api-seed.json')
      if (!fs.existsSync(seedPath)) return null
      const text = fs.readFileSync(seedPath, 'utf8')
      JSON.parse(text) // 先验一遍：坏文件不要塞给渲染进程，否则会把 localStorage 写脏
      return text
    } catch (err) {
      console.error('[启动] 读取 API 种子失败：', err)
      return null
    }
  })
}

// ---------- 决策模型代理 ----------
// 渲染进程跑在 app://huanjie 这个自定义 origin 下，直连 openrouter.ai 可能被 CORS 拦。
// 这里在主进程转发一次，彻底绕开跨域限制。渲染侧优先走这条，失败再回落到 fetch。
function registerDecisionProxy() {
  ipcMain.handle('jev-decide', async (evt, payload) => {
    const endpoint = String(payload?.endpoint || 'https://api.teamorouter.com/v1/systemone')
    // 以前这里连协议都不校验，等于给插件开了一个任意地址的 POST 通道。
    // 校验和通用代理同一套：任何来源禁链路本地/元数据，iframe 另禁环回与内网。
    let parsed
    try {
      parsed = new URL(endpoint)
    } catch {
      return { ok: false, status: 0, text: '', error: '决策接口地址无效' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, status: 0, text: '', error: '仅支持 http/https 地址' }
    }
    const targetError = checkProxyTarget(parsed, isTopFrameSender(evt))
    if (targetError) return { ok: false, status: 0, text: '', error: targetError }

    // 渲染侧只用 Promise.race 做超时，请求本身还在飞、还在计费；
    // 这里补一个真正的 AbortSignal，到点让上游连接断掉。
    const timeoutMs = clampTimeout(payload?.timeoutMs, 15000, 300000)
    try {
      // 用 net.fetch（Chromium 网络栈）而不是 Node 的 fetch：
      // Node 的 undici fetch 不读系统代理设置，开了代理软件就会直接 "fetch failed"。
      const res = await net.fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${payload?.apiKey || ''}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload?.body || {}),
        signal: AbortSignal.timeout(timeoutMs)
      })
      const text = await res.text()
      return { ok: res.ok, status: res.status, text }
    } catch (err) {
      // 把底层原因挖出来，否则只有一句 "fetch failed" 没法排查
      const cause = err && err.cause ? err.cause : null
      const code = (cause && (cause.code || cause.errno)) || (err && err.code) || ''
      const detail =
        (cause && cause.message ? cause.message : '') ||
        (err && err.message ? err.message : String(err))
      return {
        ok: false,
        status: 0,
        text: '',
        error: code ? `${detail} (${code})` : detail
      }
    }
  })
}

// ---------- 通用 API 请求代理 ----------
// 「获取模型列表」这类轻量 GET 以前在渲染进程直连，福利站 / 中转站不返回
// Access-Control-Allow-Origin，app://huanjie 下的预检必被拦，拿到的其实是
// 前端编造的预设模型。这里仿照决策模型代理，用主进程 net.fetch 转发一次，
// 彻底绕开跨域。只放行 http/https 和少量必要请求头，避免被拿来读本地文件。

// 校验逻辑抽到 ./proxyGuard.mjs：纯函数、可单测，改动时能立刻发现回归。
// 这里只保留主进程侧的装配。

function describeProxyError(err) {
  const cause = err && err.cause ? err.cause : null
  const code = (cause && (cause.code || cause.errno)) || (err && err.code) || ''
  const detail =
    (cause && cause.message ? cause.message : '') ||
    (err && err.message ? err.message : String(err))
  return code ? `${detail} (${code})` : detail
}

function registerApiFetch() {
  ipcMain.handle('huanjie-api-fetch', async (evt, payload) => {
    const req = prepareApiProxyRequest(payload, isTopFrameSender(evt))
    if (req.error) return { ok: false, status: 0, text: '', error: req.error }
    try {
      const res = await net.fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: AbortSignal.timeout(req.timeoutMs)
      })
      return { ok: res.ok, status: res.status, text: await res.text() }
    } catch (err) {
      return { ok: false, status: 0, text: '', error: describeProxyError(err) }
    }
  })
}

/** 生图返回 ZIP / PNG：IPC 传 base64 比传 ArrayBuffer 稳。 */
function registerApiFetchBinary() {
  ipcMain.handle('huanjie-api-fetch-binary', async (evt, payload) => {
    const req = prepareApiProxyRequest(payload, isTopFrameSender(evt))
    if (req.error) return { ok: false, status: 0, base64: '', error: req.error }
    try {
      const res = await net.fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        signal: AbortSignal.timeout(req.timeoutMs)
      })
      const buffer = Buffer.from(await res.arrayBuffer())
      return {
        ok: res.ok,
        status: res.status,
        base64: buffer.toString('base64'),
        contentType: res.headers.get('content-type') || ''
      }
    } catch (err) {
      return { ok: false, status: 0, base64: '', error: describeProxyError(err) }
    }
  })
}

// ---------- 流式 API 代理 ----------
// 对话生成走 SSE，渲染进程用 fetch/axios 直连时，福利站这类不下发
// Access-Control-Allow-Origin 的中转会被 CORS 预检拦掉，前端收到的是
// error.request 有、error.response 无，最后统一报「无法连接到API服务器」。
// 这里用主进程 net.fetch 转发并把分片推回页面，彻底绕开跨域。
//
// 协议：
//   invoke  huanjie-api-stream-start  → 等响应头，返回 {ok,status,contentType}
//   send    huanjie-api-stream-meta   → 同上的元数据（页面先注册监听再发 start）
//   send    huanjie-api-stream-chunk  → (requestId, text) SSE 文本分片
//   send    huanjie-api-stream-end    → (requestId, {ok,error?})
//   invoke  huanjie-api-stream-cancel → 按 requestId abort 上游请求
const streamControllers = new Map()

function registerApiStream() {
  ipcMain.handle('huanjie-api-stream-start', async (evt, payload) => {
    const requestId = Number(payload?.requestId)
    if (!Number.isFinite(requestId)) return { ok: false, status: 0, error: '请求编号无效' }

    const url = String(payload?.url || '').trim()
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      return { ok: false, status: 0, error: 'API 地址无效' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, status: 0, error: '仅支持 http/https 地址' }
    }
    const targetError = checkProxyTarget(parsed, isTopFrameSender(evt))
    if (targetError) return { ok: false, status: 0, error: targetError }

    const controller = new AbortController()
    streamControllers.set(requestId, controller)
    // 这是「空闲超时」不是「总时长」：思考模型 + 中转站实测单回合能跑 500 秒以上，
    // 以前到点无条件 abort，正文正在稳定流出也会被掐断。现在每收到一个分片就重置。
    const idleMs = clampTimeout(payload?.timeoutMs, 120000)
    let timer = null
    const armIdle = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => controller.abort(), idleMs)
    }
    armIdle()
    // 页面重载后渲染侧 requestId 会从 1 重来，可能和主进程里尚未结束的旧流撞号。
    // 删除前必须确认还是自己那条，否则会把新流的 controller 删掉，导致「停止」失效。
    const releaseStream = () => {
      if (timer) clearTimeout(timer)
      timer = null
      if (streamControllers.get(requestId) === controller) streamControllers.delete(requestId)
    }

    try {
      const res = await net.fetch(url, {
        method: 'POST',
        headers: filterProxyHeaders(payload?.headers),
        body: typeof payload?.body === 'string' ? payload.body : JSON.stringify(payload?.body ?? {}),
        signal: controller.signal,
      })
      const meta = {
        ok: res.ok,
        status: res.status,
        contentType: res.headers.get('content-type') || '',
      }
      if (!evt.sender.isDestroyed()) evt.sender.send('huanjie-api-stream-meta', requestId, meta)

      // 分片异步推送，handler 立刻把响应头交回去，页面边收边解析
      ;(async () => {
        try {
          const reader = res.body?.getReader()
          if (!reader) throw new Error('上游没有返回可读流')
          const decoder = new TextDecoder()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            armIdle() // 有数据就重置空闲计时，长文本不会被总时长掐断
            if (value && !evt.sender.isDestroyed()) {
              evt.sender.send('huanjie-api-stream-chunk', requestId, decoder.decode(value, { stream: true }))
            }
          }
          if (!evt.sender.isDestroyed()) evt.sender.send('huanjie-api-stream-end', requestId, { ok: true })
        } catch (err) {
          if (!evt.sender.isDestroyed()) {
            evt.sender.send('huanjie-api-stream-end', requestId, {
              ok: false,
              error: err && err.message ? err.message : String(err),
            })
          }
        } finally {
          releaseStream()
        }
      })()

      return meta
    } catch (err) {
      releaseStream()
      const cause = err && err.cause ? err.cause : null
      const code = (cause && (cause.code || cause.errno)) || (err && err.code) || ''
      const detail =
        (cause && cause.message ? cause.message : '') ||
        (err && err.message ? err.message : String(err))
      return { ok: false, status: 0, error: code ? `${detail} (${code})` : detail }
    }
  })

  ipcMain.handle('huanjie-api-stream-cancel', (_evt, requestId) => {
    const controller = streamControllers.get(Number(requestId))
    if (controller) {
      controller.abort()
      streamControllers.delete(Number(requestId))
    }
  })
}

// ---------- 运行日志 ----------
// 项目里有 1000+ 处 console 调用，但只在 F12 里可见，刷新即失。
// 这里把渲染进程的 console 转发到 data/logs/app-YYYY-MM-DD.txt，方便事后排查。
const LOG_DIR = path.join(dataDir, 'logs')
const LOG_MAX_BYTES = 50 * 1024 * 1024 // 单文件 50MB 上限，按天分文件
let logStream = null
let logFilePath = ''
let logBytes = 0

function ensureLogStream() {
  const d = new Date()
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const target = path.join(LOG_DIR, `app-${day}.txt`)
  if (logStream && logFilePath === target) return logStream
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    if (logStream) logStream.end()
    logStream = fs.createWriteStream(target, { flags: 'a' })
    logFilePath = target
    logBytes = 0
    logStream.write(`=== 会话开始 ${d.toISOString()} | v${app.getVersion()} ===\n`)
  } catch (err) {
    console.error('[日志] 无法创建日志文件：', err)
  }
  return logStream
}

function writeLog(level, message) {
  try {
    const stream = ensureLogStream()
    if (!stream) return
    const now = new Date()
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(3, '0')}`
    // 单条截断，避免超长 JSON 把文件撑爆
    const body = String(message)
      .replace(/\r?\n/g, ' ⏎ ')
      .slice(0, 4000)
      // 脱敏：日志会被发给别人排查，别把 key 带出去。
      // 只认 sk- 前缀是不够的 —— 中转站的 cat- 前缀、Gemini 拼在 URL 上的 ?key=、
      // 以及 Authorization: Bearer 都会漏，这几种都要覆盖。
      .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, 'sk-***REDACTED***')
      .replace(/\bcat-[A-Za-z0-9_-]{8,}/g, 'cat-***REDACTED***')
      .replace(/([?&](?:key|api_key|apikey|token)=)[^&\s"']{6,}/gi, '$1***REDACTED***')
      .replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***REDACTED***')
      .replace(/("?(?:api[_-]?key|apikey|access_token|secret)"?\s*[:=]\s*")[^"]{6,}/gi, '$1***REDACTED***')
    const line = `${ts} [${level}] ${body}\n`
    if (logBytes > LOG_MAX_BYTES) return
    logBytes += Buffer.byteLength(line)
    stream.write(line)
  } catch {
    /* 写日志失败绝不能影响主流程 */
  }
}

/** 挂载渲染进程 console 转发 */
function attachConsoleLogging(win) {
  // Electron 32+ 改为对象参数；只声明一个形参，否则会触发「arguments are deprecated」告警
  win.webContents.on('console-message', (event) => {
    const levelRaw = event?.level
    const message = event?.message
    const source = event?.sourceId
    const line = event?.lineNumber

    const levelMap = { 0: 'verbose', 1: 'info', 2: 'warning', 3: 'error' }
    const level = typeof levelRaw === 'number' ? levelMap[levelRaw] || 'log' : String(levelRaw || 'log')

    let prefix = ''
    if (source && String(source).includes('HuanJie')) {
      // 只给应用自身脚本标注行号，避免第三方噪声
      prefix = ` (${String(source).split('/').pop()}:${line})`
    }
    writeLog(level, String(message) + prefix)
  })

  win.webContents.on('render-process-gone', (_e, details) => {
    writeLog('error', `渲染进程异常退出：reason=${details.reason} exitCode=${details.exitCode}`)
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    writeLog('error', `页面加载失败：${code} ${desc} ${url}`)
  })
}

// ---------- 运行日志 IPC：给界面提供「查看 / 导出最近记录」 ----------
// 日志本身由 writeLog 落在 LOG_DIR；渲染进程读不到 fs，统一走这里。
const LOG_NAME_RE = /^app-\d{4}-\d{2}-\d{2}\.txt$/

/** 只放行本应用按天生成的日志文件名，挡住 ../ 之类的路径穿越 */
function resolveLogFile(name) {
  const file = String(name || '')
  if (!LOG_NAME_RE.test(file)) throw new Error('日志文件名不合法')
  const root = path.resolve(LOG_DIR)
  const full = path.resolve(root, file)
  if (!full.startsWith(root + path.sep)) throw new Error('日志路径越界')
  if (!fs.existsSync(full)) throw new Error('日志文件不存在')
  return full
}

function listAppLogFiles() {
  if (!fs.existsSync(LOG_DIR)) return []
  return fs.readdirSync(LOG_DIR)
    .filter((f) => LOG_NAME_RE.test(f))
    .sort((a, b) => b.localeCompare(a))
}

/** 只读尾部：几十 MB 的日志全量过 IPC 会卡住界面，按需多读 */
function readLogTail(full, maxBytes) {
  const size = fs.statSync(full).size
  const start = Math.max(0, size - maxBytes)
  const fd = fs.openSync(full, 'r')
  try {
    const buf = Buffer.alloc(size - start)
    fs.readSync(fd, buf, 0, buf.length, start)
    let text = buf.toString('utf8')
    // 起点多半切在半行/半个中文字上，丢掉第一段直到换行
    if (start > 0) {
      const nl = text.indexOf('\n')
      text = nl >= 0 ? text.slice(nl + 1) : ''
    }
    return { content: text, truncated: start > 0, totalBytes: size }
  } finally {
    fs.closeSync(fd)
  }
}

/** 导出时单次搬运的字节数：1MB 足够摊薄 syscall，又不会把内存顶起来 */
const EXPORT_CHUNK_BYTES = 1024 * 1024

/**
 * 把一个日志文件按分片追加到已打开的目标 fd。
 * 以前是 readFileSync 全量读成字符串再 join，10 份 × 几十 MB 的峰值能吃掉几百 MB，
 * 低配机导出时会直接卡住甚至 OOM。这里按字节搬运，顺带避免 UTF-8 多字节被切断的问题。
 */
function appendLogFileChunked(outFd, srcPath) {
  let inFd = -1
  try {
    inFd = fs.openSync(srcPath, 'r')
    const buf = Buffer.allocUnsafe(EXPORT_CHUNK_BYTES)
    let bytes = 0
    for (;;) {
      const read = fs.readSync(inFd, buf, 0, EXPORT_CHUNK_BYTES, null)
      if (!read) break
      fs.writeSync(outFd, buf, 0, read)
      bytes += read
    }
    return bytes
  } finally {
    if (inFd >= 0) fs.closeSync(inFd)
  }
}

/** 流式导出多份日志：先开目标文件，再逐个文件边读边写，内存占用恒定 */
function exportLogFilesTo(files, filePath) {
  const outFd = fs.openSync(filePath, 'w')
  try {
    for (const name of files) {
      fs.writeSync(outFd, `\n===== ${name} =====\n`)
      appendLogFileChunked(outFd, resolveLogFile(name))
    }
  } finally {
    fs.closeSync(outFd)
  }
}

function registerLogIpc() {
  ipcMain.handle('huanjie-log-list', async () => {
    try {
      const files = listAppLogFiles().map((name) => {
        const st = fs.statSync(path.join(LOG_DIR, name))
        return { name, size: st.size, mtime: st.mtimeMs }
      })
      return { ok: true, files, dir: LOG_DIR }
    } catch (err) {
      return { ok: false, error: String(err?.message || err), files: [], dir: LOG_DIR }
    }
  })

  ipcMain.handle('huanjie-log-read', async (_evt, payload) => {
    try {
      const full = resolveLogFile(payload?.file)
      const requested = Number(payload?.maxBytes)
      const maxBytes = Number.isFinite(requested) && requested > 0
        ? Math.min(Math.max(Math.round(requested), 4 * 1024), 8 * 1024 * 1024)
        : 256 * 1024
      return { ok: true, name: String(payload.file), ...readLogTail(full, maxBytes) }
    } catch (err) {
      return { ok: false, error: String(err?.message || err), content: '', truncated: false, totalBytes: 0 }
    }
  })

  ipcMain.handle('huanjie-log-export', async (_evt, payload) => {
    try {
      const requested = Array.isArray(payload?.files) ? payload.files.slice(0, 10) : []
      const files = requested.length ? requested : listAppLogFiles().slice(0, 3)
      if (!files.length) return { ok: false, error: '还没有日志文件' }
      // 先问保存路径再动磁盘：取消时不做无谓的读取
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: '导出运行日志',
        defaultPath: path.join(app.getPath('downloads'), `huanjie-log-${Date.now()}.txt`),
        filters: [{ name: '文本', extensions: ['txt'] }]
      })
      if (canceled || !filePath) return { ok: false, canceled: true }
      exportLogFilesTo(files, filePath)
      writeLog('info', `[日志] 已导出 ${files.length} 份运行日志到 ${filePath}`)
      return { ok: true, path: filePath, count: files.length }
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  })

  ipcMain.handle('huanjie-log-dir', async () => {
    try {
      fs.mkdirSync(LOG_DIR, { recursive: true })
      await shell.openPath(LOG_DIR)
      return { ok: true, dir: LOG_DIR }
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  })
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开数据目录', click: () => shell.openPath(dataDir) },
        {
          label: '打开日志目录',
          click: () => {
            ensureLogStream()
            shell.openPath(LOG_DIR)
          }
        },
        {
          label: '导出最近日志…',
          click: async () => {
            try {
              ensureLogStream()
              // 取最新 3 份，按时间正序排列；统一走 listAppLogFiles 保证文件名合法
              const files = listAppLogFiles().slice(0, 3).reverse()
              if (!files.length) {
                dialog.showMessageBox({ type: 'info', message: '还没有日志文件', detail: '先玩一会儿再导出。' })
                return
              }
              const { canceled, filePath } = await dialog.showSaveDialog({
                title: '导出日志',
                defaultPath: path.join(app.getPath('desktop'), `huanjie-log-${Date.now()}.txt`),
                filters: [{ name: '文本', extensions: ['txt'] }]
              })
              if (canceled || !filePath) return
              exportLogFilesTo(files, filePath)
              dialog.showMessageBox({ type: 'info', message: '已导出', detail: filePath })
            } catch (err) {
              dialog.showErrorBox('导出失败', String(err && err.message ? err.message : err))
            }
          }
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '刷新' },
        { role: 'forceReload', label: '强制刷新（清缓存）' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        {
          // 项目自带的 consolePatch 会吞掉 log/warn，只有 debugMode+consoleDebug 都为真才输出。
          // 排查问题时打开它，日志才会真的写进 data/logs。
          label: '切换调试日志（详细）',
          click: async () => {
            const w = mainWindow
            if (!w) return
            let nowOn = false
            try {
              nowOn = await w.webContents.executeJavaScript(`(() => {
                const KEY = 'dad_game_settings';
                let s = {};
                try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { s = {}; }
                const next = !(s.debugMode && s.consoleDebug);
                s.debugMode = next;
                s.consoleDebug = next;
                localStorage.setItem(KEY, JSON.stringify(s));
                return next;
              })()`)
            } catch (err) {
              writeLog('error', '切换调试模式失败：' + (err && err.message ? err.message : err))
            }
            writeLog('system', `调试日志已${nowOn ? '开启' : '关闭'}，即将重载页面`)
            w.webContents.reload()
            dialog.showMessageBox({
              type: 'info',
              title: '调试日志',
              message: nowOn ? '已开启详细日志' : '已关闭详细日志',
              detail: nowOn
                ? '页面会重新加载。此后 console.log / console.warn 都会写进 data/logs。\n\n日志量会明显变大，排查完记得再点一次关掉。'
                : '页面会重新加载。只保留 console.error 级别。',
              buttons: ['知道了']
            })
          }
        },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' }
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: '关于幻界',
              message: '幻界 · 绿色便携版',
              detail:
                `数据目录：\n${dataDir}\n\n` +
                '上游项目（作者 千夜，CC BY-NC-SA 4.0）\n' +
                '本版本为本地绿色便携改造，仅供个人自用，请勿商用或去除署名。',
              buttons: ['好的']
            })
          }
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---------- 3. 协议处理 ----------
function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    let relPath
    try {
      relPath = decodeURIComponent(new URL(request.url).pathname)
    } catch {
      return new Response('Bad Request', { status: 400 })
    }

    if (!relPath || relPath === '/') relPath = '/index.html'

    const filePath = path.resolve(DIST_DIR, '.' + relPath)
    if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
      return new Response('Forbidden', { status: 403 })
    }

    try {
      const data = await fs.promises.readFile(filePath)
      const ext = path.extname(filePath).toLowerCase()
      return new Response(data, {
        headers: {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=604800'
        }
      })
    } catch {
      try {
        const html = await fs.promises.readFile(path.join(DIST_DIR, 'index.html'))
        return new Response(html, { headers: { 'Content-Type': MIME['.html'] } })
      } catch {
        return new Response('资源缺失：找不到 dist 目录，请重新构建。', {
          status: 500,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        })
      }
    }
  })
}

// ---------- 4. 生命周期 ----------
// 调试/自动化时允许第二个实例（attach CDP 用）：只有显式设了 HUANJIE_ALLOW_MULTI=1 才放开，
// 正常双击启动拿到的永远是单实例锁，不会出现两个窗口同时写同一份存档。
const gotLock = process.env.HUANJIE_ALLOW_MULTI === '1' ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    registerAppProtocol()
    registerDecisionProxy()
    registerApiFetch()
    registerApiFetchBinary()
    registerApiStream()
    registerFileSaver()
    registerApiSeed()
    registerLogIpc()
    buildMenu()
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
