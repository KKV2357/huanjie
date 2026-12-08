/**
 * 各服务商实际发请求时，拼在「API 地址」后面的路径。
 * OpenAI 走 Chat Completions（/v1/chat/completions），不是 Responses API（/v1/responses）。
 */
import type { APIProvider } from '@/engine/ai/aiService';
import {
  comfyRoot, gptImagesUrl, gptModelsUrl, imageEndpoint, naiGenerateUrl, naiModelsUrl,
  NAI_KNOWN_TAILS, GPT_KNOWN_TAILS,
} from '@/engine/rules/image/imageApiPayload';

function isLocalApiHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

export function trimApiBase(url: string): string {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  if (!/^http:\/\//i.test(trimmed)) return trimmed;
  try {
    if (isLocalApiHost(new URL(trimmed).hostname)) return trimmed;
  } catch {
    return trimmed;
  }
  // 公网 http 会被 301 到 https，跳转响应没有跨域头，浏览器会直接失败。
  return trimmed.replace(/^http:\/\//i, 'https://');
}

export function joinApiUrl(base: string, path: string): string {
  const root = trimApiBase(base);
  const suffix = path.startsWith('/') || path.startsWith('?') ? path : `/${path}`;
  if (!root) return suffix;

  // [本地改造] 地址尾巴和路径开头重复时去重一次。
  //
  // 事故现场：某中转站地址填成 https://api.teamorouter.cn/v1，
  // 程序再拼 /v1/chat/completions，实际请求 /v1/v1/chat/completions，
  // 网关返回 404 {"type":"route_not_found","message":"No gateway route matched this request path."}
  // 而「测试连接」走的是另一条会去掉 /v1 的分支，于是测试能过、正文生成必失败。
  //
  // 只对「多 API 配置」这条链生效不划算 —— 地址是人手填的，任何入口都可能填重。
  // 这里统一在拼接处减掉最长的那段重合（最多 4 段），
  // 顺带也覆盖 /api/paas/v4 这类把整条路径抄进地址的情况。
  const segs = suffix.split('/').filter(Boolean);
  const max = Math.min(4, segs.length);
  for (let k = max; k >= 1; k--) {
    const overlap = `/${segs.slice(0, k).join('/')}`;
    if (root.toLowerCase().endsWith(overlap.toLowerCase())) {
      return `${root.slice(0, root.length - overlap.length)}${suffix}`;
    }
  }

  return `${root}${suffix}`;
}

/** 对话 / Embedding 的主请求路径。Gemini 的模型名写在路径里。 */
export function chatRequestPath(provider: APIProvider, model = ''): string {
  switch (provider) {
    case 'zhipu':
      return '/api/paas/v4/chat/completions';
    case 'volcengine':
      return '/api/v3/chat/completions';
    case 'claude':
      return '/v1/messages';
    case 'gemini': {
      const name = model.trim() || '{模型}';
      return `/v1beta/models/${name}:generateContent`;
    }
    case 'siliconflow-embedding':
      return '/v1/embeddings';
    case 'nai':
      return '/ai/generate-image';
    case 'gpt-image':
      return '/v1/images/generations';
    case 'comfyui':
      return '/prompt';
    default:
      return '/v1/chat/completions';
  }
}

export function geminiStreamPath(model = ''): string {
  const name = model.trim() || '{模型}';
  return `/v1beta/models/${name}:streamGenerateContent`;
}

/** 拉取模型列表的路径。Claude 没有这个接口。 */
export function modelsRequestPath(provider: APIProvider): string {
  switch (provider) {
    case 'zhipu':
      return '/api/paas/v4/models';
    case 'volcengine':
      return '/api/v3/models';
    case 'gemini':
      return '/v1beta/models';
    case 'siliconflow-embedding':
      return '/v1/models?sub_type=embedding';
    case 'nai':
      return '/models';
    case 'gpt-image':
      return '/v1/models';
    case 'comfyui':
      // ComfyUI 没有 /models，底模清单藏在节点定义里
      return '/object_info/CheckpointLoaderSimple';
    case 'claude':
      return '';
    default:
      return '/v1/models';
  }
}

export function apiFormatLabel(provider: APIProvider): string {
  switch (provider) {
    case 'openai':
      return 'OpenAI 兼容格式（Chat Completions），不是 Responses API';
    case 'deepseek':
    case 'custom':
      return 'OpenAI 兼容格式（Chat Completions）';
    case 'zhipu':
      return '智谱 Chat Completions';
    case 'volcengine':
      return '火山方舟 Chat Completions（OpenAI 兼容）';
    case 'claude':
      return 'Anthropic Messages';
    case 'gemini':
      return 'Gemini generateContent';
    case 'siliconflow-embedding':
      return 'OpenAI 兼容 Embedding';
    case 'nai':
      return 'NAI 生图（POST 生图接口，测试连接只请求模型列表；后缀可自定义）';
    case 'gpt-image':
      return 'OpenAI 兼容生图（POST 生图接口，后缀可自定义）';
    case 'comfyui':
      return 'ComfyUI 工作流生图（POST /prompt 提交 → 轮询 /history → GET /view 取图）';
    default:
      return 'OpenAI 兼容格式（Chat Completions）';
  }
}

/** 生图渠道的地址后缀覆盖。字段省略 = 用默认；空串 = 地址栏即完整接口。 */
export interface ImagePathOverride {
  generatePath?: string;
  modelsPath?: string;
}

export interface ApiRequestPreview {
  format: string;
  method: 'POST';
  base: string;
  path: string;
  url: string;
  streamPath: string;
  modelsPath: string;
  modelsUrl: string;
  warning: string;
}

export function previewApiRequest(provider: APIProvider, rawUrl: string, model?: string, paths?: ImagePathOverride): ApiRequestPreview {
  if (provider === 'nai') {
    const source = rawUrl.trim() || 'https://create.suanbohe.com/api';
    const generate = imageEndpoint(source, paths?.generatePath, '/ai/generate-image', NAI_KNOWN_TAILS);
    const models = imageEndpoint(source, paths?.modelsPath, '/models', NAI_KNOWN_TAILS);
    return {
      format: apiFormatLabel(provider),
      method: 'POST',
      base: generate.base,
      path: generate.suffix,
      url: generate.url,
      streamPath: '',
      modelsPath: models.suffix,
      modelsUrl: models.url,
      warning: generate.suffix ? '' : '地址栏已被当作完整生图接口，程序不会再追加路径；模型地址同理。',
    };
  }
  if (provider === 'comfyui') {
    const source = rawUrl.trim() || 'http://127.0.0.1:8188';
    const root = comfyRoot(source);
    return {
      format: apiFormatLabel(provider),
      method: 'POST',
      base: root,
      path: '/prompt',
      url: `${root}/prompt`,
      streamPath: '',
      modelsPath: '/object_info/CheckpointLoaderSimple',
      modelsUrl: `${root}/object_info/CheckpointLoaderSimple`,
      warning: 'ComfyUI 是本地服务，必须先在它自己的界面里跑通一次出图，再照抄那份工作流',
    };
  }
  if (provider === 'gpt-image') {
    const source = rawUrl.trim() || 'https://api.openai.com';
    const root = source.replace(/\/+$/, '');
    const genDef = /\/v1$/i.test(root) ? '/images/generations' : '/v1/images/generations';
    const modDef = /\/v1$/i.test(root) ? '/models' : '/v1/models';
    const generate = imageEndpoint(source, paths?.generatePath, genDef, GPT_KNOWN_TAILS);
    const models = imageEndpoint(source, paths?.modelsPath, modDef, GPT_KNOWN_TAILS);
    return {
      format: apiFormatLabel(provider),
      method: 'POST',
      base: generate.base,
      path: generate.suffix,
      url: generate.url,
      streamPath: '',
      modelsPath: models.suffix,
      modelsUrl: models.url,
      warning: generate.suffix ? '' : '地址栏已被当作完整生图接口，程序不会再追加路径；模型地址同理。',
    };
  }
  const base = trimApiBase(rawUrl);
  const path = chatRequestPath(provider, model);
  const modelsPath = modelsRequestPath(provider);
  const streamPath = provider === 'gemini' ? geminiStreamPath(model) : '';
  let warning = '';
  if (base) {
    const lower = base.toLowerCase();
    const doubledV1 = path.startsWith('/v1/') && /\/v1$/i.test(base);
    const alreadyPathed = /\/(chat\/completions|messages|embeddings)(\/|$)/i.test(lower)
      || /:(stream)?generatecontent/i.test(lower)
      || /\/v1beta\/models\//i.test(lower);
    if (alreadyPathed) {
      warning = '地址里已经写了接口路径。这里只填服务根地址，后面的路径由程序拼接。';
    } else if (doubledV1) {
      // 拼接处会自动去掉重复的 /v1，这里只提示实际请求到哪，不用改配置
      warning = `地址末尾的 /v1 与接口路径重复，已自动去重，实际请求 ${joinApiUrl(base, path)}。`;
    }
  }
  return {
    format: apiFormatLabel(provider),
    method: 'POST',
    base,
    path,
    url: joinApiUrl(base, path),
    streamPath,
    modelsPath,
    modelsUrl: modelsPath ? joinApiUrl(base, modelsPath) : '',
    warning,
  };
}
