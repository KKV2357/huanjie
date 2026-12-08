/**
 * ComfyUI 工作流处理：把用户粘贴的 JSON 变成可以直接 POST /prompt 的图。
 *
 * ComfyUI 只认「API 格式」——`{ "3": { class_type, inputs } }` 这种以节点 id 为
 * 键的扁平结构。但用户在界面上「保存」得到的是 UI 格式（`{ nodes: [...], links: [...] }`，
 * 连线用 link id 间接引用），直接发过去会被拒成 400。
 *
 * 所以这里做三件事：
 *   1. 认格式：API 格式直接用；UI 格式就地转成 API 格式；
 *   2. 定位：顺着采样节点的 positive / negative 连线找到那两个 CLIPTextEncode，
 *      再把正向 / 负向提示词、步数、CFG、尺寸、底模换成本次请求要的值；
 *   3. 兜底：给一份标准 SD1.5 文生图工作流，用户没现成文件也能立刻出图。
 *
 * 纯函数，不碰网络与 store，便于单测。
 */

export interface ComfyNode {
  class_type?: string;
  inputs?: Record<string, unknown>;
  [key: string]: unknown;
}

export type ComfyWorkflow = Record<string, ComfyNode>;

/** UI 格式里每个节点类型对应的 widgets_values 顺序；`*control*` 表示该槽位不发给服务端 */
const UI_WIDGETS: Record<string, string[]> = {
  CheckpointLoaderSimple: ['ckpt_name'],
  CheckpointLoader: ['config_name', 'ckpt_name'],
  UNETLoader: ['unet_name', 'weight_dtype'],
  CLIPLoader: ['clip_name', 'type'],
  DualCLIPLoader: ['clip_name1', 'clip_name2', 'type'],
  VAELoader: ['vae_name'],
  CLIPTextEncode: ['text'],
  CLIPSetLastLayer: ['stop_at_clip_layer'],
  EmptyLatentImage: ['width', 'height', 'batch_size'],
  EmptySD3LatentImage: ['width', 'height', 'batch_size'],
  KSampler: ['seed', '*control*', 'steps', 'cfg', 'sampler_name', 'scheduler', 'denoise'],
  KSamplerAdvanced: [
    'add_noise',
    'noise_seed',
    '*control*',
    'steps',
    'cfg',
    'sampler_name',
    'scheduler',
    'start_at_step',
    'end_at_step',
    'return_with_leftover_noise',
  ],
  LoraLoader: ['lora_name', 'strength_model', 'strength_clip'],
  LoraLoaderModelOnly: ['lora_name', 'strength_model'],
  FluxGuidance: ['guidance'],
  ImageScale: ['upscale_method', 'width', 'height', 'crop'],
  LatentUpscale: ['upscale_method', 'width', 'height', 'crop'],
  SaveImage: ['filename_prefix'],
  VAEDecode: [],
  VAEEncode: [],
  PreviewImage: [],
};

interface UiLink {
  originId: string;
  originSlot: number;
}

/** UI 格式的 links 可能是数组（老版）也可能是对象（新版），两种都认 */
function readLinks(raw: any): Record<string, UiLink> {
  const out: Record<string, UiLink> = {};
  const rows = Array.isArray(raw?.links) ? raw.links : [];
  for (const row of rows) {
    if (Array.isArray(row) && row.length >= 3) {
      out[String(row[0])] = { originId: String(row[1]), originSlot: Number(row[2]) || 0 };
    } else if (row && typeof row === 'object' && row.id !== undefined) {
      out[String(row.id)] = {
        originId: String(row.origin_id ?? row.originId ?? ''),
        originSlot: Number(row.origin_slot ?? row.originSlot ?? 0) || 0,
      };
    }
  }
  return out;
}

/** 单个 UI 节点 → API 节点 */
function convertUiNode(node: any, links: Record<string, UiLink>): ComfyNode {
  const inputs: Record<string, unknown> = {};
  const declared: any[] = Array.isArray(node?.inputs) ? node.inputs : [];
  // 1) 先接连线：连线比同名 widget 更权威（widget 转输入时两边都在）
  for (const input of declared) {
    if (!input || input.link === null || input.link === undefined) continue;
    const link = links[String(input.link)];
    if (link && link.originId) inputs[String(input.name)] = [link.originId, link.originSlot];
  }
  // 2) 再填 widget 值
  const widgets: unknown[] = Array.isArray(node?.widgets_values) ? node.widgets_values : [];
  const table = UI_WIDGETS[String(node?.type || '')];
  if (table) {
    let wi = 0;
    for (const name of table) {
      const value = widgets[wi++];
      if (name === '*control*') continue;
      if (value !== undefined && inputs[name] === undefined) inputs[name] = value;
    }
  } else {
    // 未知节点（自定义节点包）：按 inputs 里带 widget 标记的顺序对位取值
    let wi = 0;
    for (const input of declared) {
      if (!input?.widget) continue;
      const value = widgets[wi++];
      if (value !== undefined && inputs[String(input.name)] === undefined) inputs[String(input.name)] = value;
    }
  }
  return { class_type: String(node?.type || ''), inputs };
}

/** UI 格式（界面上「保存」出来的）→ API 格式 */
export function convertUiWorkflow(raw: any): ComfyWorkflow {
  const nodes: any[] = Array.isArray(raw?.nodes) ? raw.nodes : [];
  if (!nodes.length) throw new Error('工作流里没有节点（nodes 为空）');
  const links = readLinks(raw);
  const graph: ComfyWorkflow = {};
  const unknownTypes: string[] = [];
  for (const node of nodes) {
    const type = String(node?.type || '').trim();
    if (!type) continue;
    if (!UI_WIDGETS[type]) unknownTypes.push(type);
    graph[String(node.id)] = convertUiNode(node, links);
  }
  const hasOutput = Object.values(graph).some((n) => /^(SaveImage|PreviewImage|SaveAnimatedWEBP)$/.test(String(n.class_type)));
  if (!hasOutput) {
    throw new Error('这份工作流里没有 SaveImage / PreviewImage 输出节点，不像文生图工作流');
  }
  if (!Object.values(graph).some((n) => String(n.class_type).includes('CLIPTextEncode'))) {
    throw new Error('这份工作流里没有 CLIPTextEncode 提示词节点，无法注入提示词');
  }
  if (unknownTypes.length) {
    console.warn('[ComfyUI] 以下是自定义节点，参数按位置对位映射，可能不准：', [...new Set(unknownTypes)].join(', '));
  }
  return graph;
}

function normalizeApiGraph(raw: Record<string, unknown>): ComfyWorkflow {
  const graph: ComfyWorkflow = {};
  for (const [id, node] of Object.entries(raw)) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    const row = node as ComfyNode;
    if (!row.class_type) continue;
    graph[id] = {
      class_type: String(row.class_type),
      inputs: row.inputs && typeof row.inputs === 'object' ? (row.inputs as Record<string, unknown>) : {},
    };
  }
  if (!Object.keys(graph).length) {
    throw new Error('没找到任何带 class_type 的节点，这不是 ComfyUI 的 API 格式工作流');
  }
  return graph;
}

/** 解析用户填的工作流文本，自动识别 API / UI 两种格式 */
export function parseComfyWorkflow(text: string): ComfyWorkflow {
  const rawText = String(text || '').trim();
  if (!rawText) throw new Error('还没有填工作流 JSON');
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(`工作流不是合法 JSON：${error instanceof Error ? error.message : '解析失败'}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('工作流应该是一个 JSON 对象');
  }
  // 有人把整个 /prompt 请求体（{ prompt: {...}, client_id }）存下来了
  if (parsed.prompt && typeof parsed.prompt === 'object' && !Array.isArray(parsed.prompt)) {
    return normalizeApiGraph(parsed.prompt as Record<string, unknown>);
  }
  if (Array.isArray(parsed.nodes)) return convertUiWorkflow(parsed);
  return normalizeApiGraph(parsed as Record<string, unknown>);
}

/** 手填的节点 id 必须真的存在于当前工作流，且看起来是能装文本的节点 */
function isValidTextNode(graph: ComfyWorkflow, id: string): boolean {
  const node = graph[id];
  if (!node || !node.inputs) return false;
  const inputs = node.inputs as Record<string, unknown>;
  return ['text', 'text_g', 'text_l'].some((key) => typeof inputs[key] === 'string')
    || String(node.class_type || '').includes('CLIPTextEncode');
}

/** 顺着采样节点的 positive / negative 连线找到提示词节点 */
export function resolvePromptNodes(
  graph: ComfyWorkflow,
  override?: { positive?: string; negative?: string },
): { samplerId: string; positiveNodeId: string; negativeNodeId: string; stalePositive: boolean; staleNegative: boolean } {
  let samplerId = '';
  for (const [id, node] of Object.entries(graph)) {
    const inputs = (node.inputs || {}) as Record<string, unknown>;
    if (Array.isArray(inputs.positive) && Array.isArray(inputs.negative)) {
      samplerId = id;
      break;
    }
  }
  const inputs = samplerId ? ((graph[samplerId].inputs || {}) as Record<string, unknown>) : {};
  const fromLink = (value: unknown): string =>
    Array.isArray(value) && value.length ? String(value[0]) : '';
  // 手动 id 比如「6」在换过工作流后可能已经是另一个节点了。以前直接拿它写 text，
  // 写不进去就静默跳过 —— 出图完全不用本次提示词，还没任何报错。
  // 现在失效的手动 id 一律作废，回落到连线自动识别，并把「失效」告诉调用方。
  const manualPositive = String(override?.positive || '').trim();
  const manualNegative = String(override?.negative || '').trim();
  const stalePositive = !!manualPositive && !isValidTextNode(graph, manualPositive);
  const staleNegative = !!manualNegative && !isValidTextNode(graph, manualNegative);
  const linkedPositive = fromLink(inputs.positive);
  const linkedNegative = fromLink(inputs.negative);
  const positiveNodeId = stalePositive ? linkedPositive : (manualPositive || linkedPositive);
  const negativeNodeId = staleNegative ? linkedNegative : (manualNegative || linkedNegative);
  return { samplerId, positiveNodeId, negativeNodeId, stalePositive, staleNegative };
}

/** 找到承载力（宽高）的潜空间节点 */
function findLatentId(graph: ComfyWorkflow): string {
  for (const [id, node] of Object.entries(graph)) {
    const type = String(node.class_type || '');
    if (/^Empty.*Latent(Image)?$/.test(type) || type === 'EmptyLatentImage' || type === 'EmptySD3LatentImage') return id;
  }
  for (const [id, node] of Object.entries(graph)) {
    const inputs = (node.inputs || {}) as Record<string, unknown>;
    if (typeof inputs.width === 'number' && typeof inputs.height === 'number') return id;
  }
  return '';
}

function findCheckpointId(graph: ComfyWorkflow): string {
  for (const [id, node] of Object.entries(graph)) {
    if (/^CheckpointLoader/.test(String(node.class_type || ''))) return id;
  }
  return '';
}

/** 深拷一份再改，避免同一份缓存的工作流被反复污染 */
function cloneGraph(graph: ComfyWorkflow): ComfyWorkflow {
  return JSON.parse(JSON.stringify(graph)) as ComfyWorkflow;
}

export interface ComfyOverrideInput {
  graph: ComfyWorkflow;
  prompt: string;
  negative?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
  checkpoint?: string;
  positiveNode?: string;
  negativeNode?: string;
}

export interface ComfyOverrideResult {
  graph: ComfyWorkflow;
  positiveNodeId: string;
  negativeNodeId: string;
  samplerId: string;
  /** 本次真正生效的宽高，用于日志与「图库里显示的尺寸」 */
  width: number;
  height: number;
}

/** 只改工作流里**本来就有**的键：自定义采样器节点少一个键，加上去会被服务端判为非法输入 */
function assignIfPresent(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return;
  if (target[key] === undefined) return;
  target[key] = value;
}

/**
 * 把本次请求的提示词与参数灌进工作流。
 * 只覆盖「工作流节点里存在的字段」，缺什么就沿用工作流自己的设置，不凭空造键。
 */
export function applyComfyOverrides(input: ComfyOverrideInput): ComfyOverrideResult {
  const graph = cloneGraph(input.graph);
  const { samplerId, positiveNodeId, negativeNodeId } = resolvePromptNodes(graph, {
    positive: input.positiveNode,
    negative: input.negativeNode,
  });

  const writeText = (nodeId: string, text: string | undefined) => {
    if (!nodeId || text === undefined) return;
    const node = graph[nodeId];
    // 宁可报错也不要静默跳过：以前这里直接 return，结果是出了一张和工作室毫无关系的图，
    // 用户完全不知道提示词根本没发过去。
    if (!node || !node.inputs) {
      throw new Error(`提示词节点 ${nodeId} 在当前工作流里不存在（换过工作流？）；请清空渠道里的节点 id 让它自动识别`);
    }
    // CLIPTextEncode 的文本字段固定叫 text；个别自定义节点用 text_g / text_l
    if (typeof node.inputs.text === 'string') node.inputs.text = text;
    else if (typeof node.inputs.text_g === 'string') node.inputs.text_g = text;
    else if (typeof node.inputs.text_l === 'string') node.inputs.text_l = text;
    else node.inputs.text = text;
  };
  writeText(positiveNodeId, input.prompt);
  if (input.negative !== undefined && input.negative !== '') writeText(negativeNodeId, input.negative);

  if (samplerId) {
    const s = graph[samplerId].inputs || {};
    assignIfPresent(s, 'steps', input.steps);
    assignIfPresent(s, 'cfg', input.cfg);
    assignIfPresent(s, 'sampler_name', input.sampler);
    assignIfPresent(s, 'scheduler', input.scheduler);
    // 种子每张都要不一样，否则连出两张一模一样的图（工作流里默认 seed=0 很常见）
    if (typeof s.seed === 'number') s.seed = Math.floor(Math.random() * 1_000_000_000);
    if (typeof s.noise_seed === 'number') s.noise_seed = Math.floor(Math.random() * 1_000_000_000);
  }

  const latentId = findLatentId(graph);
  if (latentId) {
    const l = graph[latentId].inputs || {};
    assignIfPresent(l, 'width', input.width);
    assignIfPresent(l, 'height', input.height);
  }

  if (input.checkpoint) {
    const ckptId = findCheckpointId(graph);
    if (ckptId) {
      const c = graph[ckptId].inputs || {};
      assignIfPresent(c, 'ckpt_name', input.checkpoint);
    }
  }

  if (!samplerId) throw new Error('工作流里找不到采样节点（inputs 里应有 positive / negative 连线）');
  if (!positiveNodeId) throw new Error('找不到正向提示词节点：请在渠道设置里指定节点 id，或使用标准文生图工作流');

  return {
    graph,
    positiveNodeId,
    negativeNodeId,
    samplerId,
    width: Number(input.width) || 0,
    height: Number(input.height) || 0,
  };
}

/** 标准 SD1.5 文生图工作流（API 格式）。用户没有现成文件时一键填入即可出图。 */
export function sampleComfyWorkflow(checkpoint = 'v1-5-pruned-emaonly.safetensors'): string {
  const graph = {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: 0,
        steps: 24,
        cfg: 7,
        sampler_name: 'euler_ancestral',
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: 832, height: 1216, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['4', 1] } },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { text: 'lowres, bad anatomy, extra limbs, watermark, text, jpeg artifacts', clip: ['4', 1] },
    },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'huanjie', images: ['8', 0] } },
  };
  return JSON.stringify(graph, null, 2);
}

/** 从 /object_info/CheckpointLoaderSimple 的返回里读本机已安装的底模清单 */
export function readCheckpointList(payload: unknown): string[] {
  const node = (payload as any)?.CheckpointLoaderSimple || (payload as any);
  const list = node?.input?.required?.ckpt_name?.[0];
  if (!Array.isArray(list)) return [];
  return list.map((x: unknown) => String(x || '').trim()).filter(Boolean);
}

/** 把 /prompt 的 400 报错整理成人话：ComfyUI 会把每个节点的错误塞进 node_errors */
export function describeComfyPromptError(payload: unknown, status: number): string {
  const row = (payload || {}) as any;
  const nodeErrors = row.node_errors && typeof row.node_errors === 'object' ? row.node_errors : {};
  const parts: string[] = [];
  for (const [nodeId, entry] of Object.entries<any>(nodeErrors)) {
    const errs: any[] = Array.isArray(entry?.errors) ? entry.errors : [];
    const detail = errs
      .map((e) => [String(e?.message || '').trim(), String(e?.details || '').trim()].filter(Boolean).join('：'))
      .filter(Boolean)
      .join('；');
    if (detail) parts.push(`节点 ${nodeId}${entry?.class_type ? `（${entry.class_type}）` : ''}：${detail}`);
  }
  if (parts.length) return `ComfyUI 拒绝了这份工作流 —— ${parts.slice(0, 3).join(' / ')}`;
  const message = String(row?.error?.message || row?.error || row?.message || '').trim();
  if (message) return message;
  if (status === 0) return '无法连接到 ComfyUI：确认它已启动，且地址（默认 127.0.0.1:8188）能打开';
  return `ComfyUI 提交工作流失败（HTTP ${status}）`;
}

/** 从 /history/{id} 的返回里取第一张图 */
export function readComfyImage(payload: unknown, promptId: string): { filename: string; subfolder: string; type: string } | null {
  const row = (payload || {}) as any;
  const entry = row?.[promptId];
  if (!entry) return null;
  const outputs = entry.outputs && typeof entry.outputs === 'object' ? entry.outputs : {};
  for (const node of Object.values<any>(outputs)) {
    const images: any[] = Array.isArray(node?.images) ? node.images : [];
    for (const image of images) {
      const filename = String(image?.filename || '').trim();
      if (!filename) continue;
      return {
        filename,
        subfolder: String(image?.subfolder || ''),
        type: String(image?.type || 'output'),
      };
    }
  }
  return null;
}

/** 执行状态：success / error / 还在跑（null） */
export function readComfyStatus(payload: unknown, promptId: string): { done: boolean; error: string } {
  const entry = (payload as any)?.[promptId];
  if (!entry) return { done: false, error: '' };
  const status = entry.status || {};
  const str = String(status.status_str || '').toLowerCase();
  if (str === 'error') {
    const messages: any[] = Array.isArray(status.messages) ? status.messages : [];
    const detail = messages
      .map((m) => (Array.isArray(m) ? m[1] : m))
      .filter(Boolean)
      .map((m: any) => String(m?.exception_message || m?.message || '').trim())
      .filter(Boolean)
      .join(' / ');
    return { done: true, error: detail || 'ComfyUI 执行工作流时报错' };
  }
  const images = readComfyImage(payload, promptId);
  if (images) return { done: true, error: '' };
  if (status.completed === true && str !== 'error') return { done: true, error: '工作流跑完了但没有产出图片（是否缺少 SaveImage 节点？）' };
  return { done: false, error: '' };
}
