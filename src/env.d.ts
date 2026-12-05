/// <reference types="webpack-env" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  // Use broad types here so TS doesn't over-restrict props in templates
  const component: DefineComponent<any, any, any>
  export default component
}

declare module '*.png' {
  const src: string
  export default src
}

// [本地化改造] 背景视频改为本地打包后需要的类型声明
declare module '*.mp4' {
  const src: string
  export default src
}

declare const APP_VERSION: string;

// Augment Window with TavernHelper from tavernCore
type TavernHelper = import('@/engine/ai/tavernCore').TavernHelper;
interface Window {
  TavernHelper?: TavernHelper;
}
