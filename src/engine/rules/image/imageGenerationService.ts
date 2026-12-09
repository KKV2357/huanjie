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
  comfyHistoryUrl,
  comfyObjectInfoUrl,
  comfyPromptUrl,
  comfyRoot,
  comfySize,
  comfyViewUrl,
  gptImagesUrl,
  gptModelsUrl,
  imageErrorMessage,
  naiGenerateUrl,
  naiModelsUrl,
  readNaiPayload,
} from '@/engine/rules/image/imageApiPayload';
import {
  applyComfyOverrides,
  describeComfyPromptError,
  parseComfyWorkflow,
  readCheckpointList,
  readComfyImage,
  readComfyStatus,
  type ComfyWorkflow,
} from '@/engine/rules/image/comfyWorkflow';

export interface GeneratedImage {
  dataUrl: string;
  seed?: number;
}

const NAI_TIMEOUT = 180_000;
const GPT_TIMEOUT = 240_000;
const COMFY_TIMEOUT = 300_000;
/** 轮询 /history 的间隔。ComfyUI 本身是队列式，1.2 秒一次既能及时拿到也不至于刷爆 */
const COMFY_POLL_MS = 1_200;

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

export async function listImageModels(api: Pick<APIConfig, 'provider' | 'url' | 'apiKey' | 'modelsPath'>): Promise<string[]> {
  if (api.provider === 'comfyui') return listComfyModels(api.url);
  const url = api.provider === 'nai'
    ? naiModelsUrl(api.url, api.modelsPath)
    : gptModelsUrl(api.url, api.modelsPath);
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

export async function testImageConnection(api: Pick<APIConfig, 'provider' | 'url' | 'apiKey' | 'name' | 'modelsPath'>): Promise<string[]> {
  // 本地部署的 ComfyUI 默认不校验身份，密钥留空也要能测通
  const needKey = api.provider !== 'comfyui';
  if (!api.url?.trim() || (needKey && !api.apiKey?.trim())) throw new Error('请先填写 API 地址和密钥');
  const models = await listImageModels(api);
  if (!models.length) throw new Error('模型列表为空');
  return models;
}

/**
 * 读本机 ComfyUI 已安装的底模。
 * /object_info 是按节点类型查的（CheckpointLoaderSimple 的 ckpt_name 输入即底模清单），
 * 老版本不支持带路径的查法时，退回整份 /object_info 再自己取。
 */
export async function listComfyModels(baseUrl: string): Promise<string[]> {
  if (!String(baseUrl || '').trim()) throw new Error('请先填写 ComfyUI 地址');
  const read = async (url: string) => {
    const r = await httpRequest({ url, method: 'GET', headers: { Accept: 'application/json' }, timeoutMs: 20_000 });
    if (r.status === 0) {
      throw new Error(r.error || `无法连接到 ComfyUI（${comfyRoot(baseUrl)}）：确认它已启动，且这个地址在浏览器里能打开`);
    }
    if (!r.ok) return { ok: false, status: r.status, list: [] as string[] };
    const payload = toJsonOrText(r.text);
    if (typeof payload === 'string') return { ok: false, status: r.status, list: [] as string[] };
    return { ok: true, status: r.status, list: readCheckpointList(payload) };
  };
  let result = await read(comfyObjectInfoUrl(baseUrl));
  if (!result.list.length) {
    const fallback = await read(`${comfyRoot(baseUrl)}/object_info`);
    if (fallback.list.length) result = fallback;
  }
  if (!result.ok && !result.list.length) {
    throw new Error(`读取 ComfyUI 模型列表失败（HTTP ${result.status}）`);
  }
  if (!result.list.length) {
    throw new Error('这个 ComfyUI 里没有已安装的底模（CheckpointLoaderSimple 的 ckpt_name 是空的）');
  }
  return result.list;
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

export async function generateNaiImage(
  api: APIConfig,
  prompt: string,
  size: string,
  idempotencyKey: string,
  /** 覆盖渠道里的负面提示词：调用方在玩家没填时补英文默认词，NAI 的 uc 只认英文 */
  negativeOverride?: string,
  /** 角色参考图（base64），一张一个角色的脸 */
  referenceImages?: string[],
): Promise<GeneratedImage> {
  const body = buildNaiBody({
    prompt,
    model: api.model,
    size,
    steps: api.imageSteps,
    scale: api.imageScale,
    negative: String(negativeOverride || '').trim() || api.negativePrompt,
    referenceImages,
  });
  const url = naiGenerateUrl(api.url, api.generatePath);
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
  const r = await postOnce(gptImagesUrl(api.url, api.generatePath), body, bearer(api.apiKey), imageTimeoutOf(api, GPT_TIMEOUT));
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomClientId(): string {
  const tail = () => Math.random().toString(36).slice(2, 10);
  return `huanjie-${Date.now().toString(36)}-${tail()}`;
}

/** 取出渠道里配置的工作流并解析成图；空配置直接给可操作的提示 */
export function comfyWorkflowOf(api: Pick<APIConfig, 'comfyWorkflow'>): ComfyWorkflow {
  const text = String(api.comfyWorkflow || '').trim();
  if (!text) {
    throw new Error('这条 ComfyUI 渠道还没有工作流：点「填入示例工作流」生成一份，或粘贴你自己导出的 API 格式工作流');
  }
  return parseComfyWorkflow(text);
}

/**
 * ComfyUI 生图：POST /prompt 提交工作流 → 轮询 /history/{id} → GET /view 取图。
 * 它是队列式的，不像 NAI 那样一次请求就吐图，所以必须轮询。
 */
export async function generateComfyImage(api: APIConfig, prompt: string, size: string): Promise<GeneratedImage> {
  const graph = comfyWorkflowOf(api);
  const { width, height } = comfySize(size);
  // 只覆盖工作流里本来就有的键，缺什么沿用工作流自己的设置
  const applied = applyComfyOverrides({
    graph,
    prompt,
    negative: api.negativePrompt,
    width,
    height,
    steps: api.imageSteps,
    cfg: api.comfyCfg,
    sampler: api.comfySampler,
    scheduler: api.comfyScheduler,
    checkpoint: api.model?.trim() || undefined,
    positiveNode: api.comfyPositiveNode,
    negativeNode: api.comfyNegativeNode,
  });

  const timeout = imageTimeoutOf(api, COMFY_TIMEOUT);
  const submit = await postOnce(
    comfyPromptUrl(api.url),
    { prompt: applied.graph, client_id: randomClientId() },
    {},
    Math.min(timeout, 60_000),
  );
  if (submit.status === 0) {
    throw new Error(submit.error || `无法连接到 ComfyUI（${comfyRoot(api.url)}）：确认它已启动，且地址能打开`);
  }
  const submitPayload = toJsonOrText(submit.text);
  const nodeErrors = (submitPayload as any)?.node_errors;
  const rejected = submit.status < 200 || submit.status >= 300
    || (nodeErrors && typeof nodeErrors === 'object' && Object.keys(nodeErrors).length > 0);
  if (rejected) throw new Error(describeComfyPromptError(submitPayload, submit.status));

  const promptId = String((submitPayload as any)?.prompt_id || '').trim();
  if (!promptId) throw new Error('ComfyUI 没有返回 prompt_id，无法跟踪这次任务');

  // 排队位置只是提示，排到之后才开始真正执行
  const queued = Number((submitPayload as any)?.number);
  if (Number.isFinite(queued) && queued > 0) console.info(`[ComfyUI] 任务已入队，前面还有 ${queued} 个`);

  const deadline = Date.now() + timeout;
  let image: { filename: string; subfolder: string; type: string } | null = null;
  let lastError = '';
  while (Date.now() < deadline) {
    await sleep(COMFY_POLL_MS);
    const history = await httpRequest({
      url: comfyHistoryUrl(api.url, promptId),
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 20_000,
    });
    if (history.status === 0) throw new Error(history.error || '轮询 ComfyUI 任务状态时连接中断');
    if (!history.ok) continue; // 队列忙时偶发 5xx，继续等，不打断
    const payload = toJsonOrText(history.text);
    if (typeof payload === 'string') continue;
    const status = readComfyStatus(payload, promptId);
    if (status.error) throw new Error(status.error);
    if (status.done) {
      image = readComfyImage(payload, promptId);
      if (!image && !lastError) lastError = '工作流跑完了但没有产出图片';
      break;
    }
  }
  if (!image) {
    throw new Error(
      lastError
        ? lastError
        : `等待 ComfyUI 出图超时（${Math.round(timeout / 1000)} 秒）。任务可能还在跑，可以稍后到 ComfyUI 界面看结果`,
    );
  }

  // /view 回的可能是 png，也可能是 webp，靠 content-type 判断
  const view = await httpFetchBuffer({ url: comfyViewUrl(api.url, image), method: 'GET', timeoutMs: 60_000 });
  if (!view.ok) {
    if (view.status === 0) throw new Error(view.error || '下载图片失败：无法连接到 ComfyUI');
    throw new Error(`下载图片失败（HTTP ${view.status}）`);
  }
  return { dataUrl: await bufferToDataUrl(view.buffer, view.contentType) };
}

/**
 * 统一入口：按渠道类型调用对应的生图接口。提示词由调用方（肖像服务）拼好，这里不再改写。
 *
 * referenceImages：角色参考图（base64）。目前只有 NAI 支持沿用 referral 的脸，
 * 其它渠道会忽略这批图——宁可少一张参考，也不要因为不支持字段把整次生成打挂。
 */
export async function generateImage(
  api: APIConfig,
  prompt: string,
  size: string,
  idempotencyKey: string,
  options?: { negative?: string; referenceImages?: string[] },
): Promise<GeneratedImage> {
  if (api.provider === 'nai') {
    return generateNaiImage(api, prompt, size, idempotencyKey, options?.negative, options?.referenceImages)
  }
  if (api.provider === 'gpt-image') return generateGptImage(api, prompt, size);
  if (api.provider === 'comfyui') return generateComfyImage(api, prompt, size);
  throw new Error('当前渠道不是生图类型');
}
