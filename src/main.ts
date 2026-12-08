/**
 * 幻界 (HuanJie) - AI驱动的沉浸式修仙文字冒险游戏
 *
 * @author 千夜 (qianye60)
 * @license CC BY-NC-SA 4.0
 * @copyright Copyright (c) 2024-2026 千夜. All rights reserved.
 *
 * 本项目采用 CC BY-NC-SA 4.0 协议开源
 * 商业使用需经作者授权，转载请注明出处
 *
 * GitHub: https://github.com/qianye60
 * Bilibili: https://space.bilibili.com/477576651
 *
 * This project is licensed under CC BY-NC-SA 4.0
 * Commercial use requires author's permission.
 */

// [本地化改造] 字体原先全部从外网加载（Google Fonts / jsdelivr CDN），现改为本地打包：
//   - Ma Shan Zheng（标题书法体）原在 index.html 走 fonts.googleapis.com
//   - Noto Serif SC / Noto Sans SC / LXGW WenKai（正文字体）原在 readingPrefs.ts 走 jsdelivr
// fontsource 按 unicode-range 分片，浏览器只加载页面实际用到的字形分片。
import '@fontsource/ma-shan-zheng/400.css'
import '@fontsource/noto-serif-sc/400.css'
import '@fontsource/noto-serif-sc/600.css'
import '@fontsource/noto-sans-sc/400.css'
import '@fontsource/noto-sans-sc/500.css'
import '@fontsource/lxgw-wenkai/300.css'
import '@fontsource/lxgw-wenkai/500.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import router from '@/app/router'
import '@/ui/styles/style.css'
import '@/ui/styles/panel-theme.css'
import '@/ui/styles/theme-overrides.css'
import '@/ui/styles/design-system.css'
import '@/ui/styles/huanjie-tokens.css'
import '@/ui/styles/creation-theme.css'
import '@/ui/styles/game-theme.css'
import '@/ui/styles/mobile.css'
// [白瓷] 界面层最后加载：重定义全部颜色令牌 + 壳层/正文/弹窗的古风装饰收口
// （必须在 game-theme / creation-theme 之后，否则会被它们的暗色定义盖回去）
import '@/ui/styles/white-ui.css'
// [青瓷] 第三个主题（古典仙侠）：必须在白瓷之后，才能把书法标题与金线补回来
import '@/ui/styles/theme-xianxia.css'
// [素笺] 第四个主题（档案）：暖米纸 + 金棕，同样排在白瓷之后
import '@/ui/styles/theme-archive.css'
import '@/platform/native/consolePatch'
import { migrateData } from '@/platform/storage/indexedDBManager'
import { useI18n } from '@/ui/i18n'
import { applyStoredReadingPrefs } from '@/engine/prompt/readingPrefs'
import { initMobileShell } from '@/platform/native/mobileShell'
import { installPluginHost } from '@/platform/native'
import { applyApiSeedIfEmpty } from '@/engine/ai/apiSeed'
import { ensureTalentLibraryLoaded } from '@/engine/rules/character/talentLibrary'

async function initializeApp() {
  console.log('【应用启动】开始初始化流程...');

  // 正文字体 / 叙事配色 / 文字大小：尽早应用，避免闪一下旧字体
  applyStoredReadingPrefs();

  // API 配置种子：必须在任何 Pinia store 初始化之前落进 localStorage，
  // 否则 apiManagementStore 会先读到空配置、push 一条空 Key 的默认项。
  // 只在「目前没有任何可用 Key」时生效，不会覆盖已经配好的东西。
  await applyApiSeedIfEmpty();

  // 首先执行数据迁移检查
  // URL 带 ?skip-migrate 时跳过迁移（无头截图 / e2e 验证用，正常使用不受影响）
  if (!new URLSearchParams(window.location.search).has('skip-migrate')) {
    await migrateData();
  }

  // [天赋库] 创角列表与提示词都要立刻看到库里的全部条目，所以这里 await 而不是
  // 像功法库那样 fire-and-forget：库很小（只有 AI 造的那几十条），等一次不痛。
  // 失败只意味着本次会话少了跨存档天赋，内置 155 条照常在。
  await ensureTalentLibraryLoaded();

  console.log('【应用启动】数据迁移检查完成，开始挂载Vue应用');
  const app = createApp(App);

  // 全局注册 i18n
  const { t } = useI18n();
  app.config.globalProperties.$t = t;

  // 全局混入，让所有组件都能使用 t 函数
  app.mixin({
    methods: {
      t(key: string): string {
        return t(key);
      }
    }
  });

  app.use(createPinia());
  app.use(router);
  app.mount('#app');

  // [融合改造] 装配插件宿主：把「本项目状态 → 酒馆上下文镜像」的提供者注册进脚本运行时。
  // 必须在 app.mount 之后 —— 快照要读 Pinia store，此时 pinia 才是 active 的。
  // 只注册回调，不启动沙箱；沙箱由脚本库面板按需启动，不装插件时零开销。
  installPluginHost();

  // 手机壳（Capacitor 原生端）：接管返回键等原生行为；桌面端自动跳过
  initMobileShell();

  // [世界功法库] 启动时把跨存档的功法/法术库读进内存。
  // 提示词拼装是同步的，必须提前 load 一次；失败就按空库跑，不影响开局。
  void (async () => {
    try {
      const { ensureTechniqueLibraryLoaded } = await import('@/engine/rules/technique/techniqueLibrary');
      await ensureTechniqueLibraryLoaded();
    } catch (e) {
      console.warn('[世界功法库] 预加载失败（本次会话按空库处理）:', e instanceof Error ? e.message : e);
    }
  })();

  // [本地物品库] 同功法库：先把内置底子加跨存档记录读进内存，提示词拼装才能同步取用。
  void (async () => {
    try {
      const { ensureItemLibraryLoaded } = await import('@/engine/rules/item/itemLibrary');
      await ensureItemLibraryLoaded();
    } catch (e) {
      console.warn('[本地物品库] 预加载失败（本次会话只用内置库）:', e instanceof Error ? e.message : e);
    }
  })();

  console.log('【应用启动】Vue应用已成功挂载');

  // e2e / 无头截图辅助钩子：?goto=<path> 直接导航到指定路由（如 /creation）。
  // 路由为 memory history，只能编程导航；正常使用不受影响。
  const gotoParam = new URLSearchParams(window.location.search).get('goto');
  if (gotoParam && gotoParam.startsWith('/')) {
    router.push(gotoParam).catch(() => {});
  }
}

initializeApp();


