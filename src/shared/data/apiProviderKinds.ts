/**
 * 渠道分类的唯一判据。
 *
 * 为什么要单独开一个文件：`apiProviders.ts` 里有图标 import（png 资源），
 * 引擎层（apiSelection / apiManagementStore）不方便引；而以前这些地方各自写
 * `provider === 'nai' || provider === 'gpt-image'`，加一个生图渠道就得挨个改，
 * 漏一处就是「新渠道能配不能用」。
 *
 * 这里只放纯常量与纯函数，UI 与引擎都能引。
 */
import type { APIProvider } from '@/engine/ai/aiService';

/** 只生生图、不走对话接口的渠道 */
export const IMAGE_PROVIDERS: readonly APIProvider[] = ['nai', 'gpt-image', 'comfyui'];

/** 只发向量、不走对话接口的渠道 */
export const EMBEDDING_PROVIDERS: readonly APIProvider[] = ['siliconflow-embedding'];

export const isImageProvider = (provider?: APIProvider | string | null): boolean =>
  !!provider && (IMAGE_PROVIDERS as readonly string[]).includes(provider);

export const isEmbeddingProvider = (provider?: APIProvider | string | null): boolean =>
  !!provider && (EMBEDDING_PROVIDERS as readonly string[]).includes(provider);

/** 需要密钥的渠道：本地部署的 ComfyUI 通常不校验，密钥留空也要能测通 */
export const providerNeedsKey = (provider?: APIProvider | string | null): boolean => provider !== 'comfyui';
