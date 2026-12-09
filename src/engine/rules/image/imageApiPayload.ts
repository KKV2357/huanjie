/**
 * 生图接口的报文构建与响应解析（NAI / GPT-Image）。
 *
 * 这里只放「怎么跟接口说话」的纯函数，不含任何剧情插图或肖像的业务逻辑，
 * 供 imageGenerationService 调用。
 */

const ALLOWED_SIZES = ['1024x1024', '832x1216', '1216x832'] as const;

export function normalizeImageSize(raw: string): string {
  const value = String(raw || '').trim().toLowerCase().replace('*', 'x').replace(/\s+/g, '');
  return (ALLOWED_SIZES as readonly string[]).includes(value) ? value : '1024x1024';
}

export function parseSize(size: string): { width: number; height: number } {
  const [w, h] = normalizeImageSize(size).split('x').map((n) => Number(n));
  return { width: w, height: h };
}

/** NAI 宽高必须是 64 的倍数，总像素不超过 1,048,576。 */
export function snapNaiSize(width: number, height: number): { width: number; height: number } {
  const snap = (n: number) => Math.max(64, Math.round(n / 64) * 64);
  let w = snap(width);
  let h = snap(height);
  while (w * h > 1_048_576 && (w > 64 || h > 64)) {
    if (w >= h) w -= 64;
    else h -= 64;
  }
  return { width: w, height: h };
}

/** gpt-image 只接受这三档。竖图映射到 1024x1536，横图映射到 1536x1024。 */
export function gptImageSize(size: string): string {
  const { width, height } = parseSize(size);
  if (width === height) return '1024x1024';
  return height > width ? '1024x1536' : '1536x1024';
}

/**
 * 生图接口路径解析（NAI / GPT-Image）。
 *
 * 以前地址后面的路径是写死的（`/ai/generate-image`、`/v1/images/generations`），
 * 中转站换个接口路径就 404。现在寻址按以下优先级，三种都支持：
 *   1. 后缀框显式填了值 → 拼到去掉已知尾巴的地址根上（自定义后缀）
 *   2. 后缀框显式清空   → 地址栏本身就是完整接口，原样使用（地址即接口）
 *   3. 字段不存在（老配置 / 新建未填）→ 拼默认后缀；地址已带默认后缀则幂等
 *
 * `generatePath` / `modelsPath` 是 APIConfig 上的可选字段；undefined 表示老配置。
 */
export const NAI_KNOWN_TAILS = ['/ai/generate-image', '/models'];
export const GPT_KNOWN_TAILS = ['/v1/images/generations', '/images/generations', '/v1/models', '/models'];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 这个地址/路径是不是「模型列表」接口 —— 生图地址被误填成它是最常见的 404 来源。 */
export function isModelsPath(value: string): boolean {
  return /\/(?:v1\/)?models\/?$/i.test(String(value || '').trim());
}

/** 地址尾部命中的已知接口后缀（带前导斜杠），没命中返回空串。 */
export function matchImageTail(rawUrl: string, knownTails: string[]): string {
  const url = String(rawUrl || '').trim().replace(/\/+$/, '');
  for (const tail of knownTails) {
    const t = tail.replace(/^\/+/, '');
    if (new RegExp(`/${escapeRe(t)}/?$`, 'i').test(url)) return `/${t}`;
  }
  return '';
}

/** 剥掉地址尾部的已知接口后缀，拿到「根」。只剥一段，避免误伤用户自定义路径。 */
export function stripImageTails(rawUrl: string, knownTails: string[]): string {
  const root = String(rawUrl || '').trim().replace(/\/+$/, '');
  const tail = matchImageTail(root, knownTails);
  if (!tail) return root;
  return root.slice(0, root.length - tail.length).replace(/\/+$/, '');
}

/**
 * 拼接「地址根 + 自定义后缀」，并去掉交界处的重复段。
 *
 * 事故现场：GPT 地址填 `https://proxy.com/v1`，用户照占位符把生图路径填成
 * `/v1/images/generations`，直接拼接得到 `/v1/v1/images/generations` 必然 404。
 * 对话链路的 `joinApiUrl` 早有同样的去重，生图这里补上。
 */
function joinImagePath(base: string, custom: string): string {
  if (!base) return `/${custom}`;
  const segs = custom.split('/').filter(Boolean);
  const max = Math.min(4, segs.length);
  for (let k = max; k >= 1; k -= 1) {
    const overlap = `/${segs.slice(0, k).join('/')}`;
    if (base.toLowerCase().endsWith(overlap.toLowerCase())) {
      return `${base.slice(0, base.length - overlap.length)}/${custom}`;
    }
  }
  return `${base}/${custom}`;
}

export interface ImageEndpoint {
  /** 实际请求的完整地址 */
  url: string;
  /** 展示用的地址根（预览里灰色部分） */
  base: string;
  /** 实际追加的后缀（预览里金色部分）；空串表示地址即完整接口 */
  suffix: string;
}

/**
 * 统一解析：给定地址栏、用户自定义后缀、默认后缀，算出实际 URL 与展示片段。
 * `customPath === undefined` 走默认（兼容老配置）；空串代表「地址即完整接口」。
 */
export function imageEndpoint(
  rawUrl: string,
  customPath: string | undefined,
  defaultPath: string,
  knownTails: string[],
): ImageEndpoint {
  const result = resolveImageEndpoint(rawUrl, customPath, defaultPath, knownTails);
  // 防呆：算出来的地址落在「模型列表」接口上，说明地址栏里写的是模型地址，不是生图接口。
  //
  // 事故现场：NAI 网关的地址被填成 https://gate.xxx.top/models（那是查模型的地址），
  // 老配置分支把已命中的 `/models` 当成「地址本身就是完整接口」原样留着，
  // 于是生图 POST 打到 /models，网关直接 404，界面上还自信地显示「POST .../models」。
  // 模型列表地址永远不可能是生图接口，这里统一纠正成「根 + 默认生图路径」。
  // 查模型的那次调用 defaultPath 本身就是 /models，不在此列。
  if (!isModelsPath(defaultPath) && isModelsPath(result.url)) {
    const base = stripImageTails(result.url, knownTails);
    const tail = defaultPath.replace(/^\/+/, '');
    return { base, suffix: `/${tail}`, url: base ? `${base}/${tail}` : `/${tail}` };
  }
  return result;
}

function resolveImageEndpoint(
  rawUrl: string,
  customPath: string | undefined,
  defaultPath: string,
  knownTails: string[],
): ImageEndpoint {
  const original = String(rawUrl || '').trim().replace(/\/+$/, '');
  const defaultTail = defaultPath.replace(/^\/+/, '');

  if (customPath === undefined) {
    // 老配置：地址已带任一已知接口尾巴就原样用（幂等）。
    // 不能只比对 defaultPath —— GPT 地址填 `.../images/generations`（无 /v1）也是已知尾巴，
    // 只匹配 `/v1/images/generations` 会把它剥掉再拼回带 /v1 的默认值，中转站没有 /v1 就 404。
    const hit = matchImageTail(original, knownTails);
    if (hit) return { base: stripImageTails(original, knownTails), suffix: hit, url: original };
    const base = stripImageTails(original, knownTails);
    return { base, suffix: `/${defaultTail}`, url: base ? `${base}/${defaultTail}` : `/${defaultTail}` };
  }

  const custom = customPath.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (!custom) return { base: original, suffix: '', url: original }; // 用户清空：地址即完整接口

  const base = stripImageTails(original, knownTails);
  const url = joinImagePath(base, custom);
  // 去重后 base 可能吃掉 custom 的前段（如 /v1 + v1/...），预览的 suffix 要按实际追加部分展示
  const suffix = base && url.startsWith(base) ? url.slice(base.length) : `/${custom}`;
  return { base, suffix, url };
}

export function naiGenerateUrl(baseUrl: string, customPath?: string): string {
  return imageEndpoint(baseUrl, customPath, '/ai/generate-image', NAI_KNOWN_TAILS).url;
}

export function naiModelsUrl(baseUrl: string, customPath?: string): string {
  return imageEndpoint(baseUrl, customPath, '/models', NAI_KNOWN_TAILS).url;
}

export function gptImagesUrl(baseUrl: string, customPath?: string): string {
  const root = String(baseUrl || '').trim().replace(/\/+$/, '');
  const def = /\/v1$/i.test(root) ? '/images/generations' : '/v1/images/generations';
  return imageEndpoint(baseUrl, customPath, def, GPT_KNOWN_TAILS).url;
}

export function gptModelsUrl(baseUrl: string, customPath?: string): string {
  const root = String(baseUrl || '').trim().replace(/\/+$/, '');
  const def = /\/v1$/i.test(root) ? '/models' : '/v1/models';
  return imageEndpoint(baseUrl, customPath, def, GPT_KNOWN_TAILS).url;
}

/**
 * ComfyUI 的根地址。用户经常把地址填成 `http://127.0.0.1:8188/` 或直接
 * 粘一整个 `/prompt` 进来，这里把尾巴上的接口路径统一削掉。
 */
export function comfyRoot(baseUrl: string): string {
  return String(baseUrl || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(prompt|history|view|object_info|queue|interrupt)(\/.*)?$/i, '');
}

export function comfyPromptUrl(baseUrl: string): string {
  return `${comfyRoot(baseUrl)}/prompt`;
}

export function comfyHistoryUrl(baseUrl: string, promptId: string): string {
  return `${comfyRoot(baseUrl)}/history/${encodeURIComponent(promptId)}`;
}

export function comfyViewUrl(baseUrl: string, image: { filename: string; subfolder?: string; type?: string }): string {
  const params = [
    `filename=${encodeURIComponent(image.filename)}`,
    `subfolder=${encodeURIComponent(image.subfolder || '')}`,
    `type=${encodeURIComponent(image.type || 'output')}`,
  ].join('&');
  return `${comfyRoot(baseUrl)}/view?${params}`;
}

export function comfyObjectInfoUrl(baseUrl: string, node = 'CheckpointLoaderSimple'): string {
  return `${comfyRoot(baseUrl)}/object_info/${encodeURIComponent(node)}`;
}

/**
 * ComfyUI 的宽高只要求是 8 的倍数，没有 NAI/gpt-image 那样的固定档位，
 * 所以不走 normalizeImageSize 的白名单，直接把渠道里配的宽高取出来。
 */
export function comfySize(raw: string): { width: number; height: number } {
  const match = String(raw || '').trim().toLowerCase().replace('*', 'x').match(/^(\d+)\s*x\s*(\d+)$/);
  const snap = (n: number) => Math.min(2048, Math.max(64, Math.round(n / 8) * 8));
  if (!match) return { width: 832, height: 1216 };
  return { width: snap(Number(match[1])), height: snap(Number(match[2])) };
}

export function buildNaiBody(input: {
  prompt: string;
  model: string;
  size: string;
  steps?: number;
  scale?: number;
  negative?: string;
  /**
   * 角色参考图（base64，不带 data: 前缀）。NAI 的 Character Reference：
   * 一张图 = 一个角色的脸，模型会尽量沿用图里的五官，用来做「同脸」。
   */
  referenceImages?: string[];
}): Record<string, unknown> {
  const parsed = parseSize(input.size);
  const { width, height } = snapNaiSize(parsed.width, parsed.height);
  // 输入框清空时 v-model.number 会给空字符串，直接 Math.round 会变成 0 步
  const steps = Math.min(28, Math.max(1, Math.round(Number(input.steps) || 23)));
  const scaleNum = Number(input.scale);
  const scale = Number.isFinite(scaleNum) && scaleNum > 0 ? scaleNum : 5;
  const parameters: Record<string, unknown> = {
    width,
    height,
    steps,
    scale,
    n_samples: 1,
    uc: input.negative || '',
  };
  const refs = (input.referenceImages || [])
    .map((item) => String(item || '').trim().replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, ''))
    .filter(Boolean)
    .slice(0, 4);
  if (refs.length) {
    // 三个数组必须一一对应；information_extracted=1 表示尽量提取面部信息
    parameters.reference_image_multiple = refs;
    parameters.reference_information_extracted_multiple = refs.map(() => 1);
    parameters.reference_strength_multiple = refs.map(() => 0.7);
  }
  return {
    input: input.prompt,
    model: input.model || 'nai-diffusion-4-5-full',
    action: 'generate',
    parameters,
  };
}

export function buildGptImageBody(input: { prompt: string; model: string; size: string; quality?: string }): Record<string, unknown> {
  const model = input.model || 'gpt-image-2.5-sunburst';
  const body: Record<string, unknown> = {
    model,
    prompt: input.prompt,
    n: 1,
    size: gptImageSize(input.size),
  };
  // auto 是接口默认值，不显式传，避免部分中转站不认这个字段
  const quality = String(input.quality || '').trim();
  if (quality && quality !== 'auto') body.quality = quality;
  if (model.toLowerCase().includes('gpt-image')) body.output_format = 'png';
  else body.response_format = 'b64_json';
  return body;
}

export interface NaiImagePayload {
  base64?: string;
  bytes?: Uint8Array;
  url?: string;
  mime: string;
  seed?: number;
}

function mimeFromName(name: string): string {
  if (/\.jpe?g$/i.test(name)) return 'image/jpeg';
  if (/\.webp$/i.test(name)) return 'image/webp';
  return 'image/png';
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (!data.length) return null;
  try {
    const stream = new DecompressionStream('deflate-raw');
    const copy = data.slice();
    const source = new Blob([copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength)]);
    const buffer = await new Response(source.stream().pipeThrough(stream)).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function findZipEnd(view: DataView): number {
  const start = Math.max(0, view.byteLength - 22 - 65535);
  for (let offset = view.byteLength - 22; offset >= start; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  return -1;
}

/** NovelAI 原生接口成功时返回 ZIP，里面是 PNG。尺寸以中央目录为准。 */
async function imageFromZip(bytes: Uint8Array): Promise<NaiImagePayload | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findZipEnd(view);
  if (end < 0) return null;
  let offset = view.getUint32(end + 16, true);
  const count = view.getUint16(end + 10, true);
  for (let index = 0; index < count && offset + 46 <= bytes.length; index += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (!/\.(png|jpe?g|webp)$/i.test(name) || localOffset + 30 > bytes.length) continue;
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) continue;
    const compressed = bytes.subarray(dataStart, dataEnd);
    const raw = method === 0 ? compressed : method === 8 ? await inflateRaw(compressed) : null;
    if (!raw?.length) continue;
    return { bytes: raw, mime: mimeFromName(name) };
  }
  return null;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function imageFromJson(data: unknown): NaiImagePayload | null {
  if (!data || typeof data !== 'object') return null;
  const row = data as Record<string, unknown>;
  const first = Array.isArray(row.images) ? row.images[0] : undefined;
  const item = first && typeof first === 'object' ? (first as Record<string, unknown>) : {};
  const nested = Array.isArray(row.data) ? (row.data[0] as Record<string, unknown> | undefined) : undefined;
  const base64 = firstString(
    typeof first === 'string' ? first : '',
    item.image,
    item.b64_json,
    item.b64,
    item.base64,
    row.image,
    row.b64_json,
    nested?.b64_json,
    nested?.image,
  );
  const url = firstString(item.url, row.url, nested?.url);
  const seed = Number(item.seed ?? row.seed);
  if (base64) return { base64, mime: 'image/png', seed: Number.isFinite(seed) ? seed : undefined };
  if (/^https?:\/\//i.test(url) || url.startsWith('data:image/')) {
    return { url, mime: 'image/png', seed: Number.isFinite(seed) ? seed : undefined };
  }
  return null;
}

/**
 * 把生图响应还原成图片。
 * 蛋糕站 / NovelAI 原生接口返回 ZIP；部分中转返回 JSON。
 */
export async function readNaiPayload(payload: ArrayBuffer): Promise<NaiImagePayload | null> {
  const bytes = new Uint8Array(payload);
  if (!bytes.length) return null;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return imageFromZip(bytes);
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { bytes, mime: 'image/png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, mime: 'image/jpeg' };
  const text = new TextDecoder().decode(bytes).trim();
  if (!text.startsWith('{') && !text.startsWith('[')) return null;
  try {
    return imageFromJson(JSON.parse(text));
  } catch {
    return null;
  }
}

export function imageErrorMessage(data: unknown, status: number): string {
  if (data && typeof data === 'object') {
    const row = data as Record<string, unknown>;
    const nested = row.error;
    if (nested && typeof nested === 'object') {
      const message = String((nested as Record<string, unknown>).message || '').trim();
      if (message) return message;
    }
    const message = String(row.message || row.detail || '').trim();
    const code = String(row.code || '').trim();
    if (message && code) return `${message} (${code})`;
    if (message) return message;
  }
  return `生图失败（HTTP ${status}）`;
}
