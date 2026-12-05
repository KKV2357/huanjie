/**
 * API 配置种子 —— 首次运行自动预填
 * ---------------------------------------------------------------------------
 * 解决什么问题：
 *   换机器、重装、或者把项目拷到一个干净目录时，本来要在「API 配置」页里把
 *   地址、Key、模型名、温度、输出上限一条条重填。这些值本来就存在旧数据目录的
 *   localStorage 里（api_management_config），所以把那一份导出来放成种子文件，
 *   启动时自动落进 localStorage，就不用再操作一遍。
 *
 * 种子放在哪：
 *   数据目录下的 api-seed.json（打包版是 exe 同级的 data/，开发版是项目根的 data-dev/）。
 *   主进程通过 get-api-seed 读出来交给这里。种子不进仓库、不进前端 bundle。
 *
 * 什么时候不导入：
 *   · 取不到种子（文件不存在 / JSON 坏了 / 浏览器里跑的没有这条桥）
 *   · localStorage 里已经有「可用的 Key」—— 说明用户配过了，绝不能用旧种子覆盖
 *
 * 也就是说：这个函数只会「补空」，不会「改已有的」。
 */

const STORAGE_KEY = 'api_management_config';

interface SeedShape {
  apiConfigs?: Array<{ id?: string; apiKey?: string }>;
}

/**
 * 是否「等于没配」。
 * 判据比「有没有 Key」更保守：只要存在任何一条不是「空壳默认 API」的配置，就算配过了。
 * 注：2.0.0 起不再生成 id='default' 的占位条目，新数据里列表为空即为空；
 * 这里保留那条判断只是为了兼容升级前留下的旧数据。
 */
function isEffectivelyEmpty(raw: string | null): boolean {
  if (!raw) return true;
  try {
    const data = JSON.parse(raw) as SeedShape;
    const list = Array.isArray(data?.apiConfigs) ? data.apiConfigs : [];
    if (list.length === 0) return true;
    // 旧版本会在首次加载时 push 一条 id='default'、没 Key 的占位项，这种才算空壳
    return list.every((c) => {
      if (!c) return true;
      if (c.id !== 'default') return false;
      return !String(c.apiKey || '').trim();
    });
  } catch {
    // 存的东西本身坏了，当作没配过，让种子来兜底
    return true;
  }
}

/**
 * 若当前等于没配过，则把数据目录里的种子写进 localStorage。
 * 只写 localStorage，不触发任何网络请求。
 * @returns 是否真的导入了
 */
export async function applyApiSeedIfEmpty(): Promise<boolean> {
  try {
    if (!isEffectivelyEmpty(localStorage.getItem(STORAGE_KEY))) return false;

    const bridge = (window as unknown as {
      huanJieBridge?: { getApiSeed?: () => Promise<string | null> };
    }).huanJieBridge;
    if (!bridge?.getApiSeed) return false;

    const text = await bridge.getApiSeed();
    if (typeof text !== 'string' || !text.trim()) return false;

    // 主进程已经验过一次，这里再验一次：坏数据写进 localStorage 会让整个 API 配置页打不开
    const parsed = JSON.parse(text) as SeedShape & Record<string, unknown>;
    if (!parsed || !Array.isArray(parsed.apiConfigs) || parsed.apiConfigs.length === 0) return false;

    localStorage.setItem(STORAGE_KEY, text);
    // 只报条数，不碰 Key 内容
    console.log(`【API种子】已导入 ${parsed.apiConfigs.length} 条 API 配置`);
    return true;
  } catch (err) {
    console.warn('【API种子】导入失败，已跳过：', err);
    return false;
  }
}
