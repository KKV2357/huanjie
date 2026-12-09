/**
 * 运行日志界面的固化测试（纯文本断言，不启动浏览器）
 *
 * 直接 `node scripts/test-runtime-logs.mjs`
 *
 * 锁四件事：
 *   1. 主进程只读按天日志、文件名白名单防穿越、读尾部不整份过 IPC；
 *   2. preload 与渲染侧封装齐全，非桌面端有明确降级文案；
 *   3. 日志页提供查看 / 筛选 / 搜索 / 加载更多 / 三种导出入口；
 *   4. 首页与游戏内左侧栏都有入口，顶级 /logs 与 /game/logs 都能进。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const main = read('electron/main.mjs')
const preload = read('electron/preload.cjs')
const service = read('src/platform/native/appLogService.ts')
const page = read('src/ui/views/game/LogsPage.vue')
const shell = read('src/ui/views/LogSettingsView.vue')
const router = read('src/app/router/index.ts')
const app = read('src/App.vue')
const home = read('src/ui/views/ModeSelection.vue')
const sidebar = read('src/ui/components/dashboard/LeftSidebar.vue')
const gameView = read('src/ui/views/GameView.vue')

let pass = 0
const fails = []
const check = (name, ok) => {
  if (ok) pass += 1
  else fails.push(name)
}

// ── 1. 主进程：白名单 + 尾部读取 + 四个 IPC ──────────────────────
check('日志文件名按天白名单', /LOG_NAME_RE\s*=\s*\^??\/?\^app-\\d\{4\}-/.test(main) || /LOG_NAME_RE = \/\^app-\\d\{4\}-\\d\{2\}-\\d\{2\}\\\\.txt\$\//.test(main))
check('解析路径时先做文件名校验', /function resolveLogFile[\s\S]{0,300}LOG_NAME_RE\.test\(file\)/.test(main))
check('路径越界检查', /full\.startsWith\(root \+ path\.sep\)/.test(main))
check('只读尾部而非整份日志', /function readLogTail[\s\S]*?size - maxBytes/.test(main))
check('起点切半行时丢弃第一段', /text\.indexOf\('\\n'\)/.test(main) || /text\.indexOf\('\\n'\)/.test(main))
check('列表 IPC 存在', /ipcMain\.handle\('huanjie-log-list'/.test(main))
check('读取 IPC 存在', /ipcMain\.handle\('huanjie-log-read'/.test(main))
check('导出 IPC 存在', /ipcMain\.handle\('huanjie-log-export'/.test(main))
check('打开目录 IPC 存在', /ipcMain\.handle\('huanjie-log-dir'/.test(main))
check('读取上限钳制到 8MB', /8 \* 1024 \* 1024/.test(main))
check('导出走另存为而不是把全文回传渲染进程', /dialog\.showSaveDialog/.test(main) && /fs\.writeFileSync\(filePath/.test(main))
check('导出数量上限 10 份', /payload\.files\.slice\(0, 10\)/.test(main))
check('启动时注册日志 IPC', /registerLogIpc\(\)[\s\S]{0,120}buildMenu\(\)/.test(main))

// ── 2. preload 与渲染侧封装 ─────────────────────────────────────
check('preload 暴露列表通道', /listAppLogs: \(\) => ipcRenderer\.invoke\('huanjie-log-list'\)/.test(preload))
check('preload 暴露读取通道', /readAppLog: \(payload\) => ipcRenderer\.invoke\('huanjie-log-read'/.test(preload))
check('preload 暴露导出通道', /exportAppLogs: \(payload\) => ipcRenderer\.invoke\('huanjie-log-export'/.test(preload))
check('preload 暴露打开目录通道', /openAppLogDir: \(\) => ipcRenderer\.invoke\('huanjie-log-dir'\)/.test(preload))
check('服务层检测原生桥', /getAppLogBridge\(\): AppLogBridge \| null/.test(service))
check('无原生桥时明确降级', /仅桌面端支持查看运行日志/.test(service))
check('四个封装函数齐全', /export async function listAppLogs/.test(service) && /export async function readAppLog/.test(service) && /export async function exportAppLogs/.test(service) && /export async function openAppLogDir/.test(service))

// ── 3. 日志页：查看 / 筛选 / 高亮 / 导出 ─────────────────────────
check('日志页声明组件名', /defineOptions\(\{ name: 'LogsPage' \}\)/.test(page))
check('默认读尾部 256KB', /bytesLimit = ref\(256 \* 1024\)/.test(page))
check('加载更多扩大到 8MB', /Math\.min\(bytesLimit\.value \* 4, 8 \* 1024 \* 1024\)/.test(page))
check('按时间级别解析日志行', /\^\(\\d\{2\}:\\d\{2\}:\\d\{2\}\\\.\\d\{3\}/.test(page))
check('级别筛选五档', /key: 'all'[\s\S]*key: 'error'[\s\S]*key: 'warning'[\s\S]*key: 'info'[\s\S]*key: 'other'/.test(page))
check('关键字过滤大小写不敏感', /row\.raw\.toLowerCase\(\)\.includes\(q\)/.test(page))
check('搜索高亮先转义', /const safe = escapeHtml\(text\)/.test(page))
check('渲染行数有上限', /\.slice\(0, 5000\)/.test(page))
check('自动刷新 10 秒', /}, 10_000\)/.test(page))
check('页头有刷新 / 导出当前 / 导出近期 / 打开目录', /key: 'refresh'/.test(page) && /key: 'export'/.test(page) && /key: 'export-recent'/.test(page) && /key: 'open-dir'/.test(page))
check('选文件后重置筛选与读取量', /selectFile[\s\S]{0,260}bytesLimit\.value = 256 \* 1024[\s\S]{0,120}keyword\.value = ''/.test(page))
check('组件卸载清理定时器', /onBeforeUnmount[\s\S]{0,160}clearInterval\(timer\)/.test(page))
check('窄窗口保留左右两列，不过早拆单列', /@media \(max-width: 900px\)[\s\S]{0,120}grid-template-columns: 200px minmax\(0, 1fr\)/.test(page))
check(
  '单列时两行高度固定，文件框按视口高度且日志面板上方不留白',
  /@media \(max-width: 600px\)[\s\S]{0,260}grid-template-rows: 32vh minmax\(0, 1fr\)/.test(page)
    && !/max-height: 180px/.test(page)
    && !/max-height: 32vh/.test(page),
)
check('独立页外壳渲染 LogsPage', /import LogsPage from .*LogsPage\.vue/.test(shell) && /<LogsPage \/>/.test(shell))
check('独立页渲染页头按钮', /useCurrentPageActions\(\)/.test(shell) && /v-for="btn in actions"/.test(shell))
check('独立页返回首页', /router\.push\('\/'\)/.test(shell))

// ── 4. 首页与游戏内入口 ─────────────────────────────────────────
check('顶级 /logs 路由存在', /path: '\/logs'[\s\S]*?name: 'LogsStandalone'[\s\S]*?component: LogSettingsView/.test(router))
check('游戏内 /game/logs 路由存在', /path: 'logs'[\s\S]*?name: 'Logs'[\s\S]*?component: LogsPage/.test(router))
check('首页按钮文案为运行日志', /运行日志/.test(home))
check('首页发出 open-logs', /emit\('open-logs'\)/.test(home))
check('首页声明 open-logs 事件', /\(e: 'open-logs'\): void/.test(home))
check('App 接住 open-logs', /@open-logs="openLogsSettings"/.test(app))
check('App 跳顶级 /logs', /const openLogsSettings = \(\) => \{[\s\S]{0,120}router\.push\('\/logs'\)/.test(app))
check('左侧栏有运行日志入口', /key: 'logs'[\s\S]{0,160}path: '\/game\/logs'/.test(sidebar))
check('GameView 认得 Logs 面板', /'Gallery', 'Logs'/.test(gameView))
check('Logs 面板不需要角色数据', /'PresetImport', 'Logs'/.test(gameView))
check('Logs 面板有标题与图标', /Logs: \{ title: '运行日志'[\s\S]{0,100}icon: ScrollText/.test(gameView))

const total = pass + fails.length
console.log(`\n运行日志界面：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
