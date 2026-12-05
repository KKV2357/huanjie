/**
 * 生图渠道。NAI 与 GPT 图片是独立类型，不走对话接口。
 * 连接测试只请求模型列表，不会触发生图。
 *
 * 所有请求统一走 platform/http 通道：桌面由主进程转发，绕开 app:// 下的 CORS；
 * 移动走 CapacitorHttp；浏览器才用 fetch。之前这里直连 axios，桌面版必挂。
 */
import { httpFetchBuffer, httpRequest } from '@/platform/http/channel';
import type { APIConfig } from '@/app/stores/apiManagementStore';
import {
  buildGptImageBody,
  buildNaiBody,
  gptImagesUrl,
  gptModelsUrl,
  imageErrorMessage,
  naiGenerateUrl,
  naiModelsUrl,
  readNaiPayload,
} from '@/engine/rules/image/imageApiPayload';

export interface GeneratedImage {
  dataUrl: string;
  seed?: number;
}

const NAI_TIMEOUT = 180_000;
const GPT_TIMEOUT = 240_000;

/** 渠道里填了「超时（秒）」就用它；空值 / 非法值回落到默认 */
function imageTimeoutOf(api: APIConfig, fallback: number): number {
  const seconds = Number(api.imageTimeout);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : fallback;
}

function bearer(apiKey: string) {
  return { Authorization: `Bearer ${apiKey}` };
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function bufferToDataUrl(buffer: ArrayBuffer, mime?: string): Promise<string> {
  // 明确不是图片时直接报错：把 200 的 HTML 错误页包成 PNG 会得到一张永远空白的图
  const contentType = String(mime || '').split(';')[0].trim();
  if (contentType && !/^image\//i.test(contentType)) {
    throw new Error(`图片地址返回的不是图片（${contentType}）`);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const type = contentType || 'image/png';
  return `data:${type};base64,${btoa(binary)}`;
}

function pngDataUrl(base64: string): string {
  const raw = base64.trim().replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  return `data:image/png;base64,${raw}`;
}

function toJsonOrText(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function urlToDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:image/')) return url;
  const r = await httpFetchBuffer({ url, method: 'GET', timeoutMs: 60_000 });
  if (!r.ok) {
    if (r.status === 0) throw new Error(r.error || '网络错误：无法连接到图片服务器');
    throw new Error(`下载图片失败（HTTP ${r.status}）`);
  }
  const contentType = String(r.contentType || '').split(';')[0].trim();
  // 需要 cookie 的 CDN / 中转站登录页会返回 200 的 HTML，这种不能入库
  if (contentType && !/^image\//i.test(contentType)) {
    throw new Error(`图片地址返回的不是图片（${contentType}）`);
  }
  return bufferToDataUrl(r.buffer, contentType);
}

export async function listImageModels(api: Pick<APIConfig, 'provider' | 'url' | 'apiKey'>): Promise<string[]> {
  const url = api.provider === 'nai' ? naiModelsUrl(api.url) : gptModelsUrl(api.url);
  const headers = { ...bearer(api.apiKey), Accept: 'application/json' };
  const r = await httpRequest({ url, method: 'GET', headers, timeoutMs: 20_000 });
  if (!r.ok) {
    if (r.status === 0) throw new Error(r.error || '网络错误：无法连接到 API 服务器');
    throw new Error(imageErrorMessage(toJsonOrText(r.text), r.status));
  }
  const payload = toJsonOrText(r.text);
  if (typeof payload === 'string') throw new Error('模型列表接口返回的不是 JSON');
  const rows: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data) ? payload.data
    : Array.isArray(payload?.models) ? payload.models
    : [];
  return rows
    .map((row) => String(typeof row === 'string' ? row : (row as any)?.id || (row as any)?.name || '').trim())
    .filter(Boolean);
}

export async function testImageConnection(api: Pick<APIConfig, 'provider' | 'url' | 'apiKey' | 'name'>): Promise<string[]> {
  if (!api.url?.trim() || !api.apiKey?.trim()) throw new Error('请先填写 API 地址和密钥');
  const models = await listImageModels(api);
  if (!models.length) throw new Error('模型列表为空');
  return models;
}

async function postOnce(url: string, body: unknown, headers: Record<string, string>, timeout: number) {
  return httpRequest({
    url,
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: timeout,
  });
}

function decodePayload(data: ArrayBuffer): unknown {
  return toJsonOrText(new TextDecoder().decode(data));
}

async function postNai(url: string, body: unknown, headers: Record<string, string>, timeout: number) {
  return httpFetchBuffer({
    url,
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/zip, application/json' },
    body: JSON.stringify(body),
    timeoutMs: timeout,
  });
}

export async function generateNaiImage(api: APIConfig, prompt: string, size: string, idempotencyKey: string): Promise<GeneratedImage> {
  const body = buildNaiBody({
    prompt,
    model: api.model,
    size,
    steps: api.imageSteps,
    scale: api.imageScale,
    negative: api.negativePrompt,
  });
  const url = naiGenerateUrl(api.url);
  const headers = { ...bearer(api.apiKey), 'Idempotency-Key': idempotencyKey };
  const timeout = imageTimeoutOf(api, NAI_TIMEOUT);
  let response = await postNai(url, body, headers, timeout);
  if (response.status === 429 || response.status === 503) {
    response = await postNai(url, body, headers, timeout);
  }
  if (response.status === 0) throw new Error(response.error || '网络错误：无法连接到 API 服务器');
  const payload = response.buffer;
  if (response.status !== 201 && response.status !== 200) {
    throw new Error(imageErrorMessage(decodePayload(payload), response.status));
  }
  const image = await readNaiPayload(payload);
  if (image?.base64) return { dataUrl: pngDataUrl(image.base64), seed: image.seed };
  if (image?.bytes) {
    return { dataUrl: await bufferToDataUrl(bytesToArrayBuffer(image.bytes), image.mime), seed: image.seed };
  }
  if (image?.url) return { dataUrl: await urlToDataUrl(image.url), seed: image.seed };
  throw new Error('生图接口没有返回图片');
}

export async function generateGptImage(api: APIConfig, prompt: string, size: string): Promise<GeneratedImage> {
  const body = buildGptImageBody({ prompt, model: api.model, size, quality: api.imageQuality });
  const r = await postOnce(gptImagesUrl(api.url), body, bearer(api.apiKey), imageTimeoutOf(api, GPT_TIMEOUT));
  if (r.status === 0) throw new Error(r.error || '网络错误：无法连接到 API 服务器');
  const payload = toJsonOrText(r.text);
  if (r.status < 200 || r.status >= 300) {
    throw new Error(imageErrorMessage(payload, r.status));
  }
  const item = payload?.data?.[0];
  if (item?.b64_json) return { dataUrl: pngDataUrl(String(item.b64_json)) };
  if (item?.url) return { dataUrl: await urlToDataUrl(String(item.url)) };
  throw new Error('生图接口没有返回图片');
}

/** 统一入口：按渠道类型调用对应的生图接口。提示词由调用方（肖像服务）拼好，这里不再改写。 */
export async function generateImage(api: APIConfig, prompt: string, size: string, idempotencyKey: string): Promise<GeneratedImage> {
  if (api.provider === 'nai') return generateNaiImage(api, prompt, size, idempotencyKey);
  if (api.provider === 'gpt-image') return generateGptImage(api, prompt, size);
  throw new Error('当前渠道不是生图类型');
}
