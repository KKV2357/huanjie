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
  getApiSeed: () => ipcRenderer.invoke('get-api-seed')
})
