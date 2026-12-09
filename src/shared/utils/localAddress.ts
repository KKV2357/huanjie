/**
 * 本地 / 内网 API 地址识别。
 *
 * 只用于界面提示与报错文案，**不参与安全判定**：
 * 主进程代理的 SSRF 校验在 electron/proxyGuard.mjs，两者规则相近但目的完全不同，
 * 这里放行 / 提示都不代表绕过了那边的安全策略。
 */

/** cleartext 被 Android 拦下时给玩家的可操作提示 */
export const LOCAL_HTTP_HINT = '安卓端已拦截明文 HTTP。请重新安装已放行本地地址的新版 App，或把本地服务改成 HTTPS。'

/** 判断是否是 Android 网络安全策略会拦的明文本地地址 */
export function isLocalHttpApiUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(String(raw || '').trim())
  } catch {
    return false
  }
  // 只提示 http；本地 HTTPS 是自签证书问题，不归明文策略管
  if (url.protocol !== 'http:') return false

  const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (/^127\./.test(host)) return true
  if (/^10\./.test(host)) return true
  if (/^192\.168\./.test(host)) return true
  if (/^169\.254\./.test(host)) return true
  const private172 = host.match(/^172\.(\d+)\./)
  if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true
  // whatwg URL 会把 ::ffff:192.168.1.1 归一化成 ::ffff:c0a8:101，两个写法都认
  if (/^::ffff:/i.test(host)) return true
  return false
}

/** 明确是 cleartext 被系统 / 网络库拦下，才追加提示，避免误伤普通网络错误 */
export function isCleartextError(message: string): boolean {
  return /cleartext|ERR_CLEARTEXT|CLEARTEXT communication|not permitted by network security policy/i.test(String(message || ''))
}
