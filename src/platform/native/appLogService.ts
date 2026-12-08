/**
 * 应用运行日志（data/logs/app-YYYY-MM-DD.txt）的渲染侧入口。
 *
 * 日志由 Electron 主进程落盘，渲染进程读不到 fs，统一走 huanJieBridge。
 * 浏览器版 / 手机端没有这些通道，getAppLogBridge() 返回 null，
 * 界面据此给出「仅桌面端支持」的明确提示，而不是空白页。
 *
 * 注意别和 scriptRuntime 的 getRuntimeLogs 混淆：那是脚本库的内存日志，
 * 这里是跨会话落盘的应用日志。
 */

export interface AppLogFile {
  name: string
  size: number
  mtime: number
}

export interface AppLogListResult {
  ok: boolean
  files: AppLogFile[]
  dir?: string
  error?: string
}

export interface AppLogReadResult {
  ok: boolean
  name?: string
  content: string
  /** 只返回了尾部；界面据此提示「加载更多」 */
  truncated: boolean
  totalBytes: number
  error?: string
}

export interface AppLogExportResult {
  ok: boolean
  path?: string
  count?: number
  canceled?: boolean
  error?: string
}

interface AppLogBridge {
  listAppLogs: () => Promise<AppLogListResult>
  readAppLog: (payload: { file: string; maxBytes?: number }) => Promise<AppLogReadResult>
  exportAppLogs: (payload?: { files?: string[] }) => Promise<AppLogExportResult>
  openAppLogDir: () => Promise<{ ok: boolean; dir?: string; error?: string }>
}

/** 没有原生通道时返回 null；调用方负责降级文案 */
export function getAppLogBridge(): AppLogBridge | null {
  try {
    const bridge = (window as unknown as { huanJieBridge?: Partial<AppLogBridge> })?.huanJieBridge
    if (!bridge || typeof bridge.listAppLogs !== 'function' || typeof bridge.readAppLog !== 'function') return null
    return bridge as AppLogBridge
  } catch {
    return null
  }
}

export async function listAppLogs(): Promise<AppLogListResult> {
  const bridge = getAppLogBridge()
  if (!bridge) return { ok: false, files: [], error: '仅桌面端支持查看运行日志' }
  try {
    return await bridge.listAppLogs()
  } catch (error) {
    return { ok: false, files: [], error: error instanceof Error ? error.message : '读取日志列表失败' }
  }
}

export async function readAppLog(file: string, maxBytes?: number): Promise<AppLogReadResult> {
  const bridge = getAppLogBridge()
  if (!bridge) return { ok: false, content: '', truncated: false, totalBytes: 0, error: '仅桌面端支持查看运行日志' }
  try {
    return await bridge.readAppLog({ file, maxBytes })
  } catch (error) {
    return {
      ok: false,
      content: '',
      truncated: false,
      totalBytes: 0,
      error: error instanceof Error ? error.message : '读取日志文件失败',
    }
  }
}

export async function exportAppLogs(files?: string[]): Promise<AppLogExportResult> {
  const bridge = getAppLogBridge()
  if (!bridge) return { ok: false, error: '仅桌面端支持导出运行日志' }
  try {
    return await bridge.exportAppLogs(files ? { files } : {})
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '导出日志失败' }
  }
}

export async function openAppLogDir(): Promise<{ ok: boolean; error?: string }> {
  const bridge = getAppLogBridge()
  if (!bridge || typeof bridge.openAppLogDir !== 'function') {
    return { ok: false, error: '仅桌面端支持打开日志目录' }
  }
  try {
    return await bridge.openAppLogDir()
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '打开日志目录失败' }
  }
}
