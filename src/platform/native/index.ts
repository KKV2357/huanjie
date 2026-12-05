/**
 * 酒馆脚本宿主 · 统一出口
 *
 * 一句话说明这个目录在做什么：
 * 让「依赖 TavernHelper 那一套 API」的酒馆脚本能在本项目里加载运行，
 * 而不是把整个酒馆宿主塞进来。能跑的部分真跑，跑不了的部分在导入时就说清楚。
 *
 * 边界（写在这里比藏在代码里好）：
 *   · 脚本跑在无 same-origin 的 sandbox iframe，碰不到主应用的 DOM / 存储 / 全局对象
 *   · 只暴露白名单 API，写入类带硬限制（防止一个写错的脚本把存档刷爆）
 *   · 操作**本项目界面**的脚本不可用：没有酒馆的 #chat DOM 可改
 *   · **可以**拦截生成请求：我们的请求会伪装成酒馆补全端点交给插件的 fetch，
 *     插件改写完 body 后由 networkBridge 发真实请求，SSE 再流回插件（见 networkBridge.ts）
 */

export * from '@/platform/native/types';
export * from '@/platform/native/apiCatalog';
export { checkScriptCompat } from '@/platform/native/compatCheck';
export { installPluginHost, refreshPluginContext } from '@/platform/native/pluginHostSetup';
export { isPluginInterceptActive } from '@/platform/native/pluginIntercept';
export {
  loadScripts,
  saveScripts,
  importFromText,
  addScript,
  updateScript,
  removeScript,
  setScriptEnabled,
  exportScriptJson,
  sortScripts,
  SCRIPT_MAX_BYTES,
} from '@/platform/native/scriptStore';
export {
  startScriptRuntime,
  stopScriptRuntime,
  reloadScriptRuntime,
  emitScriptEvent,
  getRuntimeState,
  getRuntimeLogs,
  clearRuntimeLogs,
  onRuntimeState,
  onRuntimeLog,
  type ScriptEventName,
  type RuntimeLogEntry,
} from '@/platform/native/scriptRuntime';
