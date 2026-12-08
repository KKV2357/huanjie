/**
 * 预加载脚本：暴露最小能力给页面 —— 决策模型请求转发与通用 API 请求转发。
 *
 * 为什么要它：页面跑在 app://huanjie 这个自定义 origin 下，
 * 直连第三方 API 可能被 CORS 拦。走主进程转发可以彻底绕开。
 * 渲染侧会优先用这些通道，没有时才回落到普通 fetch（浏览器版）。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('huanJieBridge', {
  /**
   * @param {{ apiKey: string, body: object }} payload
   * @returns {Promise<{ ok: boolean, status: number, text: string, error?: string }>}
   */
  decide: (payload) => ipcRenderer.invoke('jev-decide', payload),

  /**
   * 通用 API 请求转发：模型列表等轻量 GET 走主进程，绕开 app:// 的 CORS 限制。
   * @param {{ url: string, method?: string, headers?: Record<string,string>, body?: unknown, timeoutMs?: number }} payload
   * @returns {Promise<{ ok: boolean, status: number, text: string, error?: string }>}
   */
  apiFetch: (payload) => ipcRenderer.invoke('huanjie-api-fetch', payload),

  /**
   * 通用 API 二进制转发：生图返回的 ZIP / PNG 走这里，主进程以 base64 跨 IPC 回传。
   * @param {{ url: string, method?: string, headers?: Record<string,string>, body?: unknown, timeoutMs?: number }} payload
   * @returns {Promise<{ ok: boolean, status: number, base64: string, contentType?: string, error?: string }>}
   */
  apiFetchBinary: (payload) => ipcRenderer.invoke('huanjie-api-fetch-binary', payload),

  /**
   * 流式 API 代理（SSE）：对话生成走主进程 net.fetch，绕开 app:// 下的 CORS 预检。
   * 调用顺序：先 onApiStream(id, handlers) 注册监听，再 apiStreamStart({requestId:id, ...})。
   * @returns {Promise<{ ok: boolean, status: number, contentType?: string, error?: string }>}
   */
  apiStreamStart: (payload) => ipcRenderer.invoke('huanjie-api-stream-start', payload),

  /** 取消一条在飞的流；会同时 abort 主进程的上游请求 */
  apiStreamCancel: (requestId) => ipcRenderer.invoke('huanjie-api-stream-cancel', requestId),

  /**
   * 监听某条流的分片/结束事件。
   * @param {number} requestId
   * @param {{ onMeta?: (m: object) => void, onChunk?: (text: string) => void, onEnd?: (r: object) => void }} handlers
   * @returns {() => void} 取消监听
   */
  onApiStream: (requestId, handlers) => {
    const meta = (_evt, id, data) => { if (id === requestId) handlers.onMeta?.(data) }
    const chunk = (_evt, id, text) => { if (id === requestId) handlers.onChunk?.(text) }
    const end = (_evt, id, result) => { if (id === requestId) handlers.onEnd?.(result) }
    ipcRenderer.on('huanjie-api-stream-meta', meta)
    ipcRenderer.on('huanjie-api-stream-chunk', chunk)
    ipcRenderer.on('huanjie-api-stream-end', end)
    return () => {
      ipcRenderer.removeListener('huanjie-api-stream-meta', meta)
      ipcRenderer.removeListener('huanjie-api-stream-chunk', chunk)
      ipcRenderer.removeListener('huanjie-api-stream-end', end)
    }
  },

  /**
   * 保存导出文件（zip / txt / html）：主进程弹「另存为」并写盘。
   * @param {{ name: string, base64: string }} payload
   * @returns {Promise<{ ok: boolean, path?: string, canceled?: boolean, error?: string }>}
   */
  saveFile: (payload) => ipcRenderer.invoke('save-file', payload),

  /**
   * 读取数据目录下的 api-seed.json（首次运行用来预填 API 配置）。
   * 文件不存在时返回 null；返回的是原始 JSON 文本，由渲染侧校验后再写入。
   * @returns {Promise<string | null>}
   */
  getApiSeed: () => ipcRenderer.invoke('get-api-seed'),

  /**
   * 列出 data/logs 下按天生成的运行日志（app-YYYY-MM-DD.txt）。
   * @returns {Promise<{ ok: boolean, files: Array<{name:string,size:number,mtime:number}>, dir?: string, error?: string }>}
   */
  listAppLogs: () => ipcRenderer.invoke('huanjie-log-list'),

  /**
   * 读取某份日志的尾部。maxBytes 默认 256KB，界面可「加载更多」调大。
   * @param {{ file: string, maxBytes?: number }} payload
   * @returns {Promise<{ ok: boolean, content: string, truncated: boolean, totalBytes: number, error?: string }>}
   */
  readAppLog: (payload) => ipcRenderer.invoke('huanjie-log-read', payload),

  /**
   * 导出日志：主进程弹「另存为」，不把全文过 IPC。
   * @param {{ files?: string[] }} payload 不传则导出最近 3 份
   * @returns {Promise<{ ok: boolean, path?: string, count?: number, canceled?: boolean, error?: string }>}
   */
  exportAppLogs: (payload) => ipcRenderer.invoke('huanjie-log-export', payload || {}),

  /** 在系统文件管理器里打开日志目录 */
  openAppLogDir: () => ipcRenderer.invoke('huanjie-log-dir')
})
