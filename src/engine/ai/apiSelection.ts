/**
 * 「没指定用哪条 API」时挑谁。
 *
 * 背景：2.0.0 之前 store 会在首次加载时塞一条 id='default' 的「默认API」占位条目
 * （openai 地址、空 Key、不能删、不能停用），所有功能默认指向它。它没有任何真实
 * 配置，点开是空的，却在「我的 API」里永远占一行。
 *
 * 删掉之后，分配表里的 'default' 只剩「未指定」这一个含义，必须有个地方把它
 * 落成一条真实可用的渠道 —— 就是这里。界面（功能分配、调用链）与实际路由
 * 共用这一份判定，避免两处各算一套。
 */
import { isEmbeddingProvider, isImageProvider } from '@/shared/data/apiProviderKinds';

export type ApiKind = 'chat' | 'embedding' | 'image';

/** 判定只需要这几个字段，不依赖 app 层的 APIConfig */
export interface SelectableApi {
  id: string;
  provider?: string;
  enabled: boolean;
  apiKey?: string;
}

/** 只发向量、不走对话接口的渠道 */
export const isEmbeddingChannel = (provider?: string): boolean => isEmbeddingProvider(provider);

/** 只生生图、不走对话接口的渠道（NAI / GPT 生图 / ComfyUI） */
export const isImageChannel = (provider?: string): boolean => isImageProvider(provider);

export function apiKindOf(provider?: string): ApiKind {
  if (isEmbeddingChannel(provider)) return 'embedding';
  if (isImageChannel(provider)) return 'image';
  return 'chat';
}

/** 分配用途对应的渠道类型：只有这三种，别的一律按对话处理 */
export function apiKindOfUsage(type: string): ApiKind {
  if (type === 'embedding') return 'embedding';
  // 肖像 / 正文 / 隐私三类生图都只能挑生图渠道（老配置里的 'image' 也认）
  return type === 'image' || type.startsWith('image_') ? 'image' : 'chat';
}

/**
 * 从池子里挑第一条可用的同类渠道。
 *
 * 对话类优先挑「填了 Key 的」：列表里可能留着一条新建但还没粘贴密钥的草稿，
 * 按顺序取第一条会把它挑成主流程，请求必然 401，而玩家看到的是「明明配了却连不上」。
 *
 * 向量与生图不做这个偏好 —— 它们本来就可能配在同一个服务商下，空 Key 的条目
 * 一样挑不出来，交给调用方报错更直接。
 */
export function pickApiByKind<T extends SelectableApi>(apis: readonly T[], kind: ApiKind): T | null {
  const sameKind = apis.filter((a) => a.enabled && apiKindOf(a.provider) === kind);
  if (!sameKind.length) return null;
  if (kind !== 'chat') return sameKind[0];
  return sameKind.find((a) => String(a.apiKey || '').trim()) || sameKind[0];
}
