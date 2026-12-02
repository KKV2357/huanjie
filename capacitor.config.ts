import type { CapacitorConfig } from '@capacitor/cli'

/**
 * 手机壳配置（个人自用，不上架）
 *
 * - webDir 指向 webpack 产物 dist/
 * - androidScheme: https → 页面 origin 为 https://localhost，属于安全上下文，
 *   IndexedDB / localStorage / 剪贴板等都能用；接口请求与普通网页同规则。
 * - allowMixedContent: 用户可能配 http 的自建接口，允许混用。
 * - 锁定竖屏在 AndroidManifest 里做（screenOrientation="portrait"）。
 */
const config: CapacitorConfig = {
  appId: 'local.huanjie.app',
  appName: '幻界',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#141216',
    webContentsDebuggingEnabled: true,
    // Android 15+ 强制全面屏会把内容顶到状态栏下；让 Capacitor 主动让出系统栏高度，
    // 网页内部再用 env(safe-area-inset-*) 兜一层，刘海屏也不会被遮挡。
    adjustMarginsForEdgeToEdge: 'force',
  },
  server: {
    androidScheme: 'https',
    hostname: 'localhost',
  },
}

export default config
