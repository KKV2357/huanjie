/**
 * API 管理用到的静态数据：服务商图标与选项、常用模型预设、功能名称与说明。
 */
import type { APIProvider } from '@/engine/ai/aiService';
import type { APIUsageType } from '@/app/stores/apiManagementStore';
// 分类判据统一在 apiProviderKinds 里，这里只做转出，避免两处各写一份
import { isEmbeddingProvider, isImageProvider } from '@/shared/data/apiProviderKinds';
import openaiIcon from '@/ui/assets/provider-icons/openai-green.png';
import anthropicIcon from '@/ui/assets/provider-icons/anthropic.png';
import geminiIcon from '@/ui/assets/provider-icons/gemini.png';
import deepseekIcon from '@/ui/assets/provider-icons/deepseek.png';
import zhipuIcon from '@/ui/assets/provider-icons/zhipu.png';
import doubaoIcon from '@/ui/assets/provider-icons/doubao.png';
import siliconcloudIcon from '@/ui/assets/provider-icons/siliconcloud.png';

export interface ModelPreset {
  id: string;
  name: string;
  context: string;
  maxOutput: string;
  description: string;
  maxTokens: number;
  temperature?: number;
  json?: boolean;
}

export const PROVIDER_ICONS: Partial<Record<APIProvider, string>> = {
  openai: openaiIcon,
  claude: anthropicIcon,
  gemini: geminiIcon,
  deepseek: deepseekIcon,
  zhipu: zhipuIcon,
  volcengine: doubaoIcon,
  'siliconflow-embedding': siliconcloudIcon,
};

export const PROVIDER_OPTIONS: Array<{ value: APIProvider; label: string }> = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'claude', label: 'Claude' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'zhipu', label: '智谱 AI' },
  { value: 'volcengine', label: '豆包' },
  { value: 'siliconflow-embedding', label: '硅基流动' },
  { value: 'nai', label: 'NAI 生图' },
  { value: 'gpt-image', label: 'GPT 生图' },
  { value: 'comfyui', label: 'ComfyUI' },
  { value: 'custom', label: '自定义' },
];

/** 分类判据统一来自 apiProviderKinds（引擎与 UI 同一个来源） */
export { isEmbeddingProvider, isImageProvider };

export const CHAT_PROVIDER_OPTIONS = PROVIDER_OPTIONS.filter((p) => !isEmbeddingProvider(p.value) && !isImageProvider(p.value));
export const EMBEDDING_PROVIDER_OPTIONS = PROVIDER_OPTIONS.filter((p) => isEmbeddingProvider(p.value));
export const IMAGE_PROVIDER_OPTIONS = PROVIDER_OPTIONS.filter((p) => isImageProvider(p.value));

export const MODEL_PRESETS: Record<APIProvider, ModelPreset[]> = {
  openai: [
    { id: 'gpt-6-astra', name: 'GPT-6 Astra', context: '1.05M 上下文', maxOutput: '128K', maxTokens: 32000, description: '旗舰推理模型，适合主流程与复杂剧情', json: true },
    { id: 'gpt-6-sol', name: 'GPT-6 Sol', context: '1.05M 上下文', maxOutput: '128K', maxTokens: 24000, description: '质量与成本平衡，适合日常游戏流程', temperature: 0.7, json: true },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', context: '1.05M 上下文', maxOutput: '128K', maxTokens: 16000, description: '高吞吐轻量模型，适合总结与辅助功能', temperature: 0.7, json: true },
  ],
  claude: [
    { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', context: '1M 上下文', maxOutput: '128K', maxTokens: 32000, description: '当前最新旗舰，适合长程剧情与复杂推理', json: true },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', context: '1M 上下文', maxOutput: '128K', maxTokens: 24000, description: '高质量推理与长文叙事模型', json: true },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', context: '1M 上下文', maxOutput: '128K', maxTokens: 20000, description: '速度与质量平衡，适合主流程', json: true },
    { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', context: '200K 上下文', maxOutput: '64K', maxTokens: 12000, description: '轻量快速，适合摘要和文本润色', json: true },
  ],
  gemini: [
    { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro', context: '1M 上下文', maxOutput: '65K', maxTokens: 32000, description: '高级推理与复杂任务，适合主流程', json: true },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', context: '1M 上下文', maxOutput: '65K', maxTokens: 16000, description: '最新稳定 Flash，适合日常游戏流程', json: true },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', context: '1M 上下文', maxOutput: '32K', maxTokens: 12000, description: '高吞吐低成本，适合辅助功能', json: true },
  ],
  deepseek: [
    { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', context: '1M 上下文', maxOutput: '384K', maxTokens: 64000, description: '最新多模态 Flash，适合主流程与高吞吐任务', json: true },
    { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', context: '1M 上下文', maxOutput: '384K', maxTokens: 64000, description: '旗舰推理模型，适合复杂剧情和指令生成', json: true },
  ],
  zhipu: [
    { id: 'glm-5.3', name: 'GLM-5.3', context: '256K 上下文', maxOutput: '64K', maxTokens: 32000, description: '旗舰中文推理模型，适合主流程', json: true },
    { id: 'glm-5.3-flash', name: 'GLM-5.3 Flash', context: '256K 上下文', maxOutput: '64K', maxTokens: 24000, description: '最新高性价比模型，适合日常游戏流程', json: true },
  ],
  volcengine: [
    { id: 'doubao-seed-evolving', name: '豆包 Seed Evolving', context: '1M 上下文', maxOutput: '256K', maxTokens: 64000, description: '持续升级的 Agent 模型，适合长程剧情', json: true },
    { id: 'doubao-seed-2-1-pro-260915', name: '豆包 Seed 2.1 Pro', context: '1M 上下文', maxOutput: '256K', maxTokens: 64000, description: '旗舰多模态与推理模型', json: true },
    { id: 'doubao-seed-2-1-lite-260915', name: '豆包 Seed 2.1 Lite', context: '1M 上下文', maxOutput: '256K', maxTokens: 32000, description: '高吞吐低成本，适合辅助功能', json: true },
  ],
  'siliconflow-embedding': [
    { id: 'BAAI/bge-m3', name: 'BAAI/bge-m3', context: '8192 token', maxOutput: '1024 维', maxTokens: 1024, description: '多语种向量，适合叙事检索' },
    { id: 'Pro/BAAI/bge-m3', name: 'Pro/BAAI/bge-m3', context: '8192 token', maxOutput: '1024 维', maxTokens: 1024, description: 'bge-m3 的 Pro 线路' },
    { id: 'BAAI/bge-large-zh-v1.5', name: 'BAAI/bge-large-zh-v1.5', context: '512 token', maxOutput: '1024 维', maxTokens: 1024, description: '中文向量。超过约 480 字会被接口拒绝' },
    { id: 'BAAI/bge-large-en-v1.5', name: 'BAAI/bge-large-en-v1.5', context: '512 token', maxOutput: '1024 维', maxTokens: 1024, description: '英文向量，长度上限与中文版相同' },
    { id: 'Qwen/Qwen3-Embedding-0.6B', name: 'Qwen3-Embedding-0.6B', context: '32768 token', maxOutput: '1024 维', maxTokens: 1024, description: '默认 1024 维。dimensions 只能用文档列出的档位' },
    { id: 'Qwen/Qwen3-Embedding-4B', name: 'Qwen3-Embedding-4B', context: '32768 token', maxOutput: '2560 维', maxTokens: 1024, description: '默认 2560 维' },
    { id: 'Qwen/Qwen3-Embedding-8B', name: 'Qwen3-Embedding-8B', context: '32768 token', maxOutput: '最高 4096 维', maxTokens: 1024, description: 'Qwen3 向量。不传 dimensions 时用模型默认维度' },
  ],
  nai: [
    { id: 'nai-diffusion-4-5-full', name: 'NAI 4.5 Full', context: '文生图', maxOutput: '1024²', maxTokens: 1, description: 'NovelAI 4.5 完整模型' },
    { id: 'nai-diffusion-4-5-curated', name: 'NAI 4.5 Curated', context: '文生图', maxOutput: '1024²', maxTokens: 1, description: 'NovelAI 4.5 精选模型' },
    { id: 'nai-diffusion-5-full', name: 'NAI 5 Full', context: '文生图', maxOutput: '1024²', maxTokens: 1, description: 'NovelAI 5 完整模型' },
    { id: 'nai-diffusion-5-curated', name: 'NAI 5 Curated', context: '文生图', maxOutput: '1024²', maxTokens: 1, description: 'NovelAI 5 精选模型' },
  ],
  'gpt-image': [
    { id: 'gpt-image-2.5-sunburst', name: 'GPT Image 2.5 Sunburst', context: '文生图', maxOutput: '4K', maxTokens: 1, description: '当前主力质量模型，偏精度与编辑稳定性' },
    { id: 'gpt-image-2.5-flare', name: 'GPT Image 2.5 Flare', context: '文生图', maxOutput: '4K', maxTokens: 1, description: '当前最快的 2.5 小模型，适合批量出肖像' },
    { id: 'gpt-image-2', name: 'GPT Image 2', context: '文生图', maxOutput: '4K', maxTokens: 1, description: '上一档旗舰，部分中转仍用这个名字' },
    { id: 'gpt-image-1.5', name: 'GPT Image 1.5', context: '文生图', maxOutput: '1536px', maxTokens: 1, description: '旧版兼容；官方计划逐步下线' },
  ],
  // ComfyUI 的「模型」就是 checkpoint 文件名。这里给几条最常见的内置名字兜底，
  // 真正的清单靠「获取模型列表」读 /object_info/CheckpointLoaderSimple 拿本机实际安装的。
  comfyui: [
    { id: 'v1-5-pruned-emaonly.safetensors', name: 'SD 1.5', context: '本地工作流', maxOutput: '取决于工作流', maxTokens: 1, description: '官方自带的 SD1.5 底模，装好 ComfyUI 就有' },
    { id: 'sd_xl_base_1.0.safetensors', name: 'SDXL Base', context: '本地工作流', maxOutput: '1024²', maxTokens: 1, description: 'SDXL 基础模型，1024 起出图质量更好' },
    { id: 'flux1-dev.safetensors', name: 'FLUX.1 dev', context: '本地工作流', maxOutput: '取决于工作流', maxTokens: 1, description: 'FLUX 文生图，提示词服从度高；需配套 clip/vae 节点' },
    { id: 'ponyDiffusionV6XL.safetensors', name: 'Pony Diffusion V6 XL', context: '本地工作流', maxOutput: '1024²', maxTokens: 1, description: '动漫向 SDXL 底模' },
  ],
  custom: [],
};

export const findModelPreset = (provider: APIProvider | undefined, model: string | undefined) =>
  provider ? (MODEL_PRESETS[provider] || []).find((p) => p.id === model) : undefined;

export const FUNCTION_NAMES: Record<APIUsageType, string> = {
  main: '主流程',
  memory_summary: '记忆总结',
  embedding: '叙事检索 Embedding',
  text_optimization: '文本润色',
  instruction_generation: '指令生成（分步）',
  instruction_fallback: '指令兜底（第 2 步失败时）',
  event_generation: '事件生成',
  sect_generation: '宗门生成',
  location_lookup: '位置判定',
  variable_review: '变量审查（回合后）',
  image_anchor: '生图锚点抽取',
  image_portrait: '肖像生图',
  image_scene: '正文生图',
  image_private: '隐私生图',
  assistant: '数据助手',
};

export const FUNCTION_DESCS: Record<APIUsageType, string> = {
  main: '生成正文、行动选项和游戏指令',
  memory_summary: '把较早的对话和 NPC 记忆压缩成摘要，可用便宜的快速模型',
  embedding: '把历史叙事转成向量，用于长程剧情检索',
  text_optimization: '对 AI 写出的正文再润色一遍（开启后每回合多一次调用）',
  instruction_generation: '分步生成的第 2 步：输出结构化游戏指令',
  instruction_fallback: '第 2 步一条指令都没拿到时，换这个模型再问一次（正文不重写）',
  event_generation: '生成世界大事件',
  sect_generation: '生成宗门的藏经阁、贡献商店等内容',
  location_lookup: '结合正文推断玩家在世界地图上的落点，用于地图显示',
  variable_review: '回合后核对正文与存档的缺口，只出建议指令，不直接改档（每回合多一次调用）',
  image_anchor: '从角色档案反解稳定视觉特征，供肖像出图复用；不开则用内置规则抽取',
  image_portrait: '给人物名录里的主角与 NPC 生成肖像；三类生图共用同一套画风模板',
  image_scene: '每回合正文落库后在后台生成场景插图，可单独指定渠道；默认关闭，开启后按回合计费',
  image_private: '私密部位特写；仍受成人向开关约束，三类生图共用同一套画风模板',
  assistant: '数据助手：用自然语言改存档的角色、功法、记忆、属性等；玩家点发送才调用，可单独指定便宜模型',
};

/** 辅助功能（叙事检索的 Embedding 单独一组） */
export const AUX_FUNCTIONS: APIUsageType[] = [
  'memory_summary',
  'text_optimization',
  'event_generation',
  'sect_generation',
  'location_lookup',
  'variable_review',
  'image_anchor',
  'assistant',
];

/**
 * 会在请求里打开 JSON 模式的渠道。
 * - OpenAI / 智谱 / 豆包 / DeepSeek 走 OpenAI 兼容的 response_format=json_object；
 * - Gemini 走 response_mime_type；
 * - Claude 走独立接口，不加该参数（用提示词约束）。
 * - 自定义中转（custom）默认关，但**允许手动打开**：绝大多数中转是 OpenAI 兼容且支持
 *   response_format；不支持的那部分由调用侧兜底（被拒 → 去掉参数重试一次），不会把渠道搞死。
 *   第 2 步（指令 JSON）在中转上尤其需要它，纯提示词约束的小模型经常吐不出合法 JSON。
 */
export const JSON_CAPABLE: APIProvider[] = ['openai', 'zhipu', 'deepseek', 'volcengine', 'gemini', 'custom'];

/** createEmbeddings 能发出请求的渠道。其余对话渠道没有向量接口。 */
export const EMBEDDING_USABLE: APIProvider[] = ['siliconflow-embedding', 'openai', 'deepseek', 'custom'];
