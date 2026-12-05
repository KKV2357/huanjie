/**
 * 手机壳（Capacitor 原生端）行为适配
 *
 * 只在原生容器里生效，桌面 Electron / 浏览器会自动跳过，不影响原有逻辑。
 *
 * 1. 接管物理返回键：先关弹层 → 再回退页面 → 主页双击退出。
 *    （路由用的是 memory history，不接管的话安卓返回键会直接杀掉应用）
 * 2. 标记 native-shell，方便样式里做机型相关的微调。
 *
 * @author 千夜 (qianye60)
 * @license CC BY-NC-SA 4.0
 */
import { App } from '@capacitor/app'
import router from '@/app/router'
import { useUIStore } from '@/app/stores/uiStore'
import { toast } from '@/shared/utils/toast'

/** 是否运行在 Capacitor 原生容器中 */
export function isNativeShell(): boolean {
  const cap = (window as any).Capacitor
  return !!cap?.isNativePlatform?.()
}

/** 双击退出的判定窗口（毫秒） */
const EXIT_WINDOW = 2000
let lastBackAt = 0

/** 顶层的 /game 与根路径，按返回键不往回退 */
const HOME_PATHS = new Set(['/', '/game'])

export function initMobileShell(): void {
  if (!isNativeShell()) return

  document.documentElement.classList.add('native-shell')

  // 弹层优先关闭，与桌面端 Esc 的行为一致
  const closeTopLayer = (ui: ReturnType<typeof useUIStore>): boolean => {
    if (ui.showRetryDialogState) {
      ui.hideRetryDialog()
      return true
    }
    if (ui.showDataValidationError) {
      ui.hideDataValidationErrorDialog()
      return true
    }
    if (ui.showStateChangeViewer) {
      ui.closeStateChangeViewer()
      return true
    }
    if (ui.showDetailModalState) {
      ui.hideDetailModal()
      return true
    }
    if (ui.showCharacterManagement) {
      ui.closeCharacterManagement()
      return true
    }
    return false
  }

  const requestExit = () => {
    const now = Date.now()
    if (now - lastBackAt < EXIT_WINDOW) {
      App.exitApp()
      return
    }
    lastBackAt = now
    toast.info('再按一次返回键退出')
  }

  App.addListener('backButton', () => {
    const ui = useUIStore()
    if (closeTopLayer(ui)) return

    const current = router.currentRoute.value
    if (HOME_PATHS.has(current.path)) {
      requestExit()
      return
    }

    const canGoBack = !!router.options.history.state?.back
    if (canGoBack) {
      router.back()
      return
    }
    // 没有历史时按所处区域回到对应首页
    router.replace(current.path.startsWith('/game') ? '/game' : '/')
  })
}
