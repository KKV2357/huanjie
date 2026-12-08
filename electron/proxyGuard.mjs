/**
 * 主进程代理的入参校验（纯函数，不依赖 electron，可单测）
 *
 * 抽出来的理由：这些判定是「插件能不能拿代理去打内网」的唯一防线，
 * 混在 main.mjs 里既没法单测，也没法在改动时立刻发现回归。
 *
 * 威胁模型：插件脚本跑在同源 iframe 里（沙箱为了兼容酒馆插件保留了
 * allow-same-origin），因此它既能读宿主 localStorage 里的 API Key，
 * 也能调 huanJieBridge 发任意请求。代理必须自己判断目标地址能不能打。
 */

const PROXY_HEADER_WHITELIST = [
  'authorization', 'accept', 'content-type', 'x-api-key', 'x-goog-api-key',
  'anthropic-version', // Claude 原生接口必需，缺了会 400
  'idempotency-key' // NAI 生图靠它去重，缺了重复提交可能扣两次点数
]

export function filterProxyHeaders(source) {
  const headers = {}
  for (const key of Object.keys(source || {})) {
    if (PROXY_HEADER_WHITELIST.includes(key.toLowerCase())) headers[key] = String(source[key])
  }
  return headers
}

/** IPv4 点分十进制 → 32 位无符号整数；不合法返回 null */
export function ipv4ToInt(ip) {
  const parts = String(ip).split('.')
  if (parts.length !== 4) return null
  let n = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const value = Number(part)
    if (value > 255) return null
    n = (n << 8) | value
  }
  return n >>> 0
}

/** 云厂商元数据主机名：拿到它就能读到实例凭据，永远不该出现在 API 配置里 */
const META_HOSTNAMES = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  '100.100.100.200' // 阿里云元数据
])

const stripBrackets = (hostname) => String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')

/**
 * 从 IPv4-mapped IPv6 里取出内嵌的 IPv4。
 * 注意 WHATWG URL 会把 `::ffff:169.254.169.254` 归一化成 `::ffff:a9fe:a9fe`，
 * 所以点分和十六进制两种写法都要认，否则换个写法就绕过去了。
 */
function mappedV4(host) {
  const m = /^::ffff:(.+)$/.exec(host)
  if (!m) return null
  const rest = m[1]
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) return rest
  const parts = rest.split(':')
  if (parts.length === 2 && parts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) {
    const hi = parseInt(parts[0], 16)
    const lo = parseInt(parts[1], 16)
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
  }
  return null
}

/**
 * v4 是否落在 net/maskBits 网段内。
 * 必须两边都 >>> 0 再比：`(v4 & mask)` 的结果是 int32（可能是负数），
 * 而 `0xa9fe0000` 这种字面量是正数，直接 === 永远不相等 —— 这里踩过一次。
 */
function inCidr(v4, net, maskBits) {
  const mask = maskBits === 0 ? 0 : (0xffffffff << (32 - maskBits)) >>> 0
  return ((v4 & mask) >>> 0) === ((net & mask) >>> 0)
}

/**
 * 链路本地段与云元数据：任何来源都不允许。
 * 这些地址不可能是合法的模型接口，只可能是探测内网或偷实例凭据。
 */
export function isLinkLocalOrMetadata(hostname) {
  const host = stripBrackets(hostname)
  if (!host) return true
  if (META_HOSTNAMES.has(host)) return true

  const v4 = ipv4ToInt(host)
  if (v4 !== null) return inCidr(v4, 0xa9fe0000, 16) // 169.254.0.0/16

  // `::` 是未指定地址，`::1` 归到环回那档（由 isPrivateTarget 处理）
  if (host === '::') return true
  // fe80::/10
  if (/^fe[89ab][0-9a-f]:/.test(host) || host === 'fe80') return true

  const mapped = mappedV4(host)
  if (mapped) return isLinkLocalOrMetadata(mapped)
  return false
}

/**
 * 环回 / 内网 / CGNAT：只拦 iframe（插件）来源。
 * 宿主顶层页要能连 Ollama、LM Studio、本地 one-api，插件没有这个正当需求。
 */
export function isPrivateTarget(hostname) {
  const host = stripBrackets(hostname)
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '::' || host === '::1') return true

  const v4 = ipv4ToInt(host)
  if (v4 !== null) {
    return (
      v4 === 0 ||
      inCidr(v4, 0x7f000000, 8) || // 127.0.0.0/8
      inCidr(v4, 0x0a000000, 8) || // 10.0.0.0/8
      inCidr(v4, 0xac100000, 12) || // 172.16.0.0/12
      inCidr(v4, 0xc0a80000, 16) || // 192.168.0.0/16
      inCidr(v4, 0x64400000, 10) || // 100.64.0.0/10（运营商 NAT）
      inCidr(v4, 0xa9fe0000, 16) // 169.254.0.0/16
    )
  }

  // IPv6 ULA fc00::/7
  if (/^f[cd][0-9a-f]{0,2}:/.test(host) || host === 'fc00' || host === 'fd00') return true

  const mapped = mappedV4(host)
  if (mapped) return isPrivateTarget(mapped)
  return false
}

/**
 * 是否来自顶层页面（true）还是某个 iframe（false）。
 *
 * 不能只靠 `senderFrame === sender.mainFrame` 判对象相等：Electron 不保证
 * 两次取到的是同一个 JS 包装对象。用 frameTreeNodeId 比更稳（同一帧树节点恒定）。
 * 拿不到帧信息时按「顶层」放行 —— 误判成 iframe 会把用户自己的 Ollama /
 * LM Studio 挡掉，这个功能回归比多一层纵深更不可接受；链路本地与元数据
 * 那档对任何来源都生效，兜底还在。
 */
export function isTopFrameSender(evt) {
  try {
    const frame = evt?.senderFrame
    const sender = evt?.sender
    if (!frame || !sender) return true
    const main = sender.mainFrame
    if (!main) return true
    if (frame === main) return true
    if (frame.frameTreeNodeId != null && main.frameTreeNodeId != null) {
      return frame.frameTreeNodeId === main.frameTreeNodeId
    }
    return true
  } catch {
    return true
  }
}

/**
 * 校验代理目标。通过返回 ''，否则返回给用户看的错误文案。
 * @param {URL} parsed
 * @param {boolean} fromTopFrame
 */
export function checkProxyTarget(parsed, fromTopFrame) {
  if (!parsed || !parsed.hostname) return 'API 地址无效'
  if (isLinkLocalOrMetadata(parsed.hostname)) return '不允许访问链路本地或云元数据地址'
  if (!fromTopFrame && isPrivateTarget(parsed.hostname)) return '插件脚本不允许访问本机或内网地址'
  return ''
}

/** 把调用方给的超时钳到合理区间，上限与渲染侧 channel.ts 的 600000 对齐 */
export function clampTimeout(raw, fallback, max = 600000) {
  const value = Number(raw)
  const base = Number.isFinite(value) && value > 0 ? value : fallback
  return Math.min(Math.max(Math.round(base), 1000), max)
}

/**
 * 组装一次代理请求。
 * @param {unknown} payload 渲染侧传来的参数
 * @param {boolean} fromTopFrame 是否顶层页面发起
 */
export function prepareApiProxyRequest(payload, fromTopFrame = true) {
  const url = String(payload?.url || '').trim()
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { error: 'API 地址无效' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: '仅支持 http/https 地址' }
  }
  const targetError = checkProxyTarget(parsed, fromTopFrame)
  if (targetError) return { error: targetError }

  const method = String(payload?.method || 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'POST') {
    return { error: '仅支持 GET / POST 请求' }
  }
  return {
    url,
    method,
    // 只透传白名单内的请求头，理由见 PROXY_HEADER_WHITELIST。
    headers: filterProxyHeaders(payload?.headers),
    // 上限必须和 channel.ts 的 600000 对齐：NAI 生图 180s、GPT 生图 240s，
    // 卡在 120000 会让桌面端的长生图请求被主进程先掐断，前端只看到空响应。
    timeoutMs: clampTimeout(payload?.timeoutMs, 15000),
    body: method === 'POST' && payload?.body != null
      ? (typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body))
      : undefined
  }
}
