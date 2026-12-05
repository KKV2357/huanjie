/**
 * 插件拦截点（叶子模块）
 *
 * aiService 需要「把一次生成交给插件处理」，但 scriptRuntime 会经由 store 间接引回
 * aiService，直接 import 就是循环依赖。所以这里只留一个可注册的函数槽：
 *
 *   · scriptRuntime 启动时把自己注册进来（registerPluginFetch）；
 *   · aiService 发请求前问一句「现在有插件接管吗」，有就走插件，没有就直连。
 *
 * 本文件不 import 任何东西，谁都可以安全引用。
 */

export type PluginFetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

export type PluginFetchFn = (url: string, init: PluginFetchInit) => Promise<Response>;

let fn: PluginFetchFn | null = null;

/** 运行时启动/停止时登记与撤销；传 null 表示撤销 */
export function registerPluginFetch(next: PluginFetchFn | null): void {
  fn = next;
}

/** 当前是否有插件在接管生成请求 */
export function isPluginInterceptActive(): boolean {
  return !!fn;
}

/**
 * 把请求交给插件（插件的 fetch 补丁会改写 body、包住返回流）。
 * 没有插件接管时返回 null，调用方应回退到直连。
 */
export async function fetchThroughPlugins(
  url: string,
  init: PluginFetchInit
): Promise<Response | null> {
  if (!fn) return null;
  return fn(url, init);
}
