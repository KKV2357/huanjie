/**
 * API 顾问（Api Advisor）
 *
 * 解决的问题：功能分配页现在只有一排下拉框，玩家只看到「当前选的是谁」，
 * 看不到「为什么该选它」。手里有 5 个 API 的时候，9 个功能点怎么配是纯靠猜的。
 *
 * 这里做的事：
 *   1. 把每个 API 配置翻译成一组可比的能力画像（渠道类型 / 上下文 / 输出上限 / 是否支持 JSON / 档位）
 *   2. 给每个功能点定义需求画像（硬需求 + 权重）
 *   3. 打分后给出「首选 + 备选 + 理由」，并指出硬冲突（例如把对话模型分配给向量检索）
 *
 * 设计约束（重要）：
 *   - 纯函数、不读 store、不发请求：输入是配置数组，输出是建议，便于单测。
 *   - 不给「唯一正确答案」的错觉：上下文与输出上限来自本地模型目录，
 *     目录里没有的型号一律按「未知」处理并降低置信度，不瞎猜。
 *   - 只在玩家点「采纳」时写库，绝不自动改配置。
 */

import {
  EMBEDDING_USABLE,
  FUNCTION_NAMES,
  JSON_CAPABLE,
  findModelPreset,
  isEmbeddingProvider,
  isImageProvider,
} from '@/shared/data/apiProviders';
import type { APIConfig, APIUsageType } from '@/app/stores/apiManagementStore';
import type { APIProvider } from '@/engine/ai/aiService';

export type ApiKind = 'chat' | 'embedding' | 'image';

/** 一个 API 的能力画像 */
export interface ApiCapabilities {
  apiId: string;
  name: string;
  provider: APIProvider;
  model: string;
  enabled: boolean;
  kind: ApiKind;
  /** 是否能开 JSON 模式（未知渠道一律 false，避免建议后 400） */
  jsonCapable: boolean;
  /** 上下文窗口（token）。null = 本地目录没这个型号，未知 */
  contextTokens: number | null;
  /** 单次输出上限（token）。null = 未知 */
  maxOutputTokens: number | null;
  /** 1 = 轻量快省，2 = 均衡，3 = 强而慢贵。仅在同类内可比 */
  tier: 1 | 2 | 3;
  /** 展示用标签 */
  tags: string[];
  /** 识别依据，写进理由里，让人能反驳 */
  basis: string[];
}

/** 一个功能点的需求画像 */
export interface FunctionNeed {
  type: APIUsageType;
  label: string;
  kind: ApiKind;
  /** 是否强依赖结构化输出 */
  needsJson: boolean;
  /** 上下文门槛（token），达不到会降权并被标记 */
  minContext: number;
  /** 权重：质量 / 省钱 / 速度，三者相加为 1 */
  weight: { quality: number; cost: number; speed: number };
  /** 这个功能为什么这么配，展示在说明里 */
  why: string;
}

export interface AdviceOption {
  apiId: string;
  name: string;
  score: number;
  reasons: string[];
}

export interface Advice {
  type: APIUsageType;
  label: string;
  /** 首选。null = 池子里没有能胜任的 */
  best: AdviceOption | null;
  alternatives: AdviceOption[];
  /** 当前实际分配（可能是 default 或已失效的 id） */
  currentApiId: string;
  currentName: string;
  /** 当前分配是否就是首选 */
  aligned: boolean;
  /** 硬冲突 / 缺失说明。为空表示没问题 */
  blockers: string[];
  confidence: 'high' | 'medium' | 'low';
}

// ───────────────────────── 能力识别 ─────────────────────────

const CHEAP_HINTS = ['luna', 'flash', 'mini', 'lite', 'turbo', 'small', 'haiku', 'air', 'instant', 'fast', '8b', '7b', 'nano'];
const STRONG_HINTS = ['astra', 'opus', 'pro', 'max', 'ultra', 'reasoner', 'sonnet', '4.5', 'o1', 'o3', 'think'];

/** 解析「1.05M 上下文」这类文案为 token 数 */
function parseContext(text: string | undefined): number | null {
  if (!text) return null;
  const scaled = text.match(/([\d.]+)\s*([MK])/i);
  if (scaled) {
    const value = Number(scaled[1]);
    if (Number.isFinite(value) && value > 0) {
      return Math.round(value * (scaled[2].toUpperCase() === 'M' ? 1_000_000 : 1_000));
    }
  }
  const plain = text.match(/(\d{3,})\s*token/i);
  return plain ? Number(plain[1]) : null;
}

function parseOutput(text: string | undefined): number | null {
  if (!text) return null;
  const m = text.match(/([\d.]+)\s*K/i);
  if (m) {
    const value = Number(m[1]);
    if (Number.isFinite(value) && value > 0) return Math.round(value * 1000);
  }
  const plain = text.match(/(\d{3,})/);
  return plain ? Number(plain[1]) : null;
}

export function describeApi(api: APIConfig): ApiCapabilities {
  const kind: ApiKind = isEmbeddingProvider(api.provider)
    ? 'embedding'
    : isImageProvider(api.provider)
      ? 'image'
      : 'chat';

  const preset = kind === 'chat' ? findModelPreset(api.provider, api.model) : undefined;
  const contextTokens = parseContext(preset?.context);
  const maxOutputTokens = parseOutput(preset?.maxOutput) ?? (kind === 'chat' ? api.maxTokens || null : null);
  const jsonCapable = kind === 'chat' && (JSON_CAPABLE.includes(api.provider) || !!api.forceJsonOutput);

  const modelLower = (api.model || '').toLowerCase();
  const basis: string[] = [];
  const tags: string[] = [];

  // 档位：先看型号关键词，再看输出上限兜底
  let tier: 1 | 2 | 3 = 2;
  const cheapHit = CHEAP_HINTS.find((h) => modelLower.includes(h));
  const strongHit = STRONG_HINTS.find((h) => modelLower.includes(h));
  if (cheapHit) {
    tier = 1;
    basis.push(`型号含「${cheapHit}」，属轻量档`);
  } else if (strongHit) {
    tier = 3;
    basis.push(`型号含「${strongHit}」，属旗舰档`);
  } else if (maxOutputTokens) {
    tier = maxOutputTokens >= 24000 ? 3 : maxOutputTokens >= 12000 ? 2 : 1;
    basis.push(`按输出上限 ${Math.round(maxOutputTokens / 1000)}K 推断为${tier === 3 ? '旗舰' : tier === 2 ? '均衡' : '轻量'}档`);
  } else {
    basis.push('型号不在本地目录，档位按均衡处理');
  }

  if (contextTokens) {
    tags.push(contextTokens >= 500_000 ? '超长上下文' : contextTokens >= 100_000 ? '长上下文' : '常规上下文');
    basis.push(`上下文 ${preset?.context ?? `${Math.round(contextTokens / 1000)}K`}`);
  } else if (kind === 'chat') {
    tags.push('上下文未知');
  }

  if (jsonCapable) tags.push('支持 JSON');
  if (kind === 'embedding') tags.push('向量模型');
  if (kind === 'image') tags.push('生图渠道');
  if (!api.enabled) tags.push('已停用');

  return {
    apiId: api.id,
    name: api.name,
    provider: api.provider,
    model: api.model,
    enabled: api.enabled,
    kind,
    jsonCapable,
    contextTokens,
    maxOutputTokens,
    tier,
    tags,
    basis,
  };
}

// ───────────────────────── 需求画像 ─────────────────────────

export const FUNCTION_NEEDS: Record<APIUsageType, FunctionNeed> = {
  main: {
    type: 'main',
    label: FUNCTION_NAMES.main,
    kind: 'chat',
    needsJson: false,
    minContext: 64_000,
    weight: { quality: 0.6, cost: 0.2, speed: 0.2 },
    why: '每回合都跑，既要写得好又要装得下状态 JSON + 世界书 + 预设，上下文优先。',
  },
  instruction_generation: {
    type: 'instruction_generation',
    label: FUNCTION_NAMES.instruction_generation,
    kind: 'chat',
    needsJson: true,
    minContext: 32_000,
    weight: { quality: 0.5, cost: 0.3, speed: 0.2 },
    why: '输出结构化指令，格式错了整轮作废，能开 JSON 模式优先。',
  },
  instruction_fallback: {
    type: 'instruction_fallback',
    label: FUNCTION_NAMES.instruction_fallback,
    kind: 'chat',
    needsJson: true,
    minContext: 32_000,
    weight: { quality: 0.4, cost: 0.4, speed: 0.2 },
    why: '只在第 2 步空手而归时才调用，用便宜但 JSON 稳的模型即可。',
  },
  memory_summary: {
    type: 'memory_summary',
    label: FUNCTION_NAMES.memory_summary,
    kind: 'chat',
    needsJson: false,
    minContext: 32_000,
    weight: { quality: 0.2, cost: 0.5, speed: 0.3 },
    why: '只是压缩摘要，用便宜快的型号即可，没必要烧旗舰。',
  },
  text_optimization: {
    type: 'text_optimization',
    label: FUNCTION_NAMES.text_optimization,
    kind: 'chat',
    needsJson: false,
    minContext: 16_000,
    weight: { quality: 0.3, cost: 0.4, speed: 0.3 },
    why: '对已生成的正文再润一遍，每回合多一次调用，成本敏感。',
  },
  event_generation: {
    type: 'event_generation',
    label: FUNCTION_NAMES.event_generation,
    kind: 'chat',
    needsJson: true,
    minContext: 32_000,
    weight: { quality: 0.5, cost: 0.3, speed: 0.2 },
    why: '世界事件要能和现有设定自洽，质量与 JSON 稳定性都重要。',
  },
  sect_generation: {
    type: 'sect_generation',
    label: FUNCTION_NAMES.sect_generation,
    kind: 'chat',
    needsJson: true,
    minContext: 32_000,
    weight: { quality: 0.5, cost: 0.3, speed: 0.2 },
    why: '宗门结构、藏经阁、商店条目都是结构化数据，建议开 JSON。',
  },
  location_lookup: {
    type: 'location_lookup',
    label: FUNCTION_NAMES.location_lookup,
    kind: 'chat',
    needsJson: true,
    minContext: 8_000,
    weight: { quality: 0.2, cost: 0.4, speed: 0.4 },
    why: '只是判定落在哪个地名，轻量高频，便宜快就行。',
  },
  variable_review: {
    type: 'variable_review',
    label: FUNCTION_NAMES.variable_review,
    kind: 'chat',
    needsJson: true,
    minContext: 32_000,
    weight: { quality: 0.4, cost: 0.4, speed: 0.2 },
    why: '只比对正文与状态、输出结构化建议，不需要旗舰；但 JSON 服从度差会白跑。',
  },
  image_anchor: {
    type: 'image_anchor',
    label: FUNCTION_NAMES.image_anchor,
    kind: 'chat',
    needsJson: true,
    minContext: 16_000,
    weight: { quality: 0.4, cost: 0.4, speed: 0.2 },
    why: '把档案压成几个字段，输入短、输出短，便宜稳的模型就够；不开则走内置规则抽取。',
  },
  embedding: {
    type: 'embedding',    label: FUNCTION_NAMES.embedding,
    kind: 'embedding',
    needsJson: false,
    minContext: 0,
    weight: { quality: 0.7, cost: 0.2, speed: 0.1 },
    why: '必须是向量接口，对话模型顶不上；没有它叙事检索会退化成关键词匹配。',
  },
  assistant: {
    type: 'assistant',
    label: FUNCTION_NAMES.assistant,
    kind: 'chat',
    needsJson: true,
    minContext: 32_000,
    weight: { quality: 0.4, cost: 0.5, speed: 0.1 },
    why: '只在玩家点发送时跑一次，要读存档摘要并吐结构化改动；JSON 服从度比文笔重要，便宜的稳模型就够。',
  },
  image_portrait: {
    type: 'image_portrait',
    label: FUNCTION_NAMES.image_portrait,
    kind: 'image',
    needsJson: false,
    minContext: 0,
    weight: { quality: 0.7, cost: 0.2, speed: 0.1 },
    why: '必须是生图渠道，不沿用对话模型；和正文 / 隐私生图共用渠道池但可分别指派。',
  },
  image_scene: {
    type: 'image_scene',
    label: FUNCTION_NAMES.image_scene,
    kind: 'image',
    needsJson: false,
    minContext: 0,
    weight: { quality: 0.6, cost: 0.3, speed: 0.1 },
    why: '每回合后台出插图，量比肖像大得多；便宜稳定优先，画风由生图模板统一。',
  },
  image_private: {
    type: 'image_private',
    label: FUNCTION_NAMES.image_private,
    kind: 'image',
    needsJson: false,
    minContext: 0,
    weight: { quality: 0.7, cost: 0.2, speed: 0.1 },
    why: '必须是生图渠道；仍受成人向开关约束，画风跟肖像保持一致。',
  },
};

// ───────────────────────── 打分 ─────────────────────────

function scoreFor(profile: ApiCapabilities, need: FunctionNeed): { score: number; reasons: string[]; blockers: string[] } {
  const reasons: string[] = [];
  const blockers: string[] = [];

  if (profile.kind !== need.kind) {
    return { score: -1, reasons, blockers: [`渠道类型不符（需要${need.kind === 'chat' ? '对话' : need.kind === 'embedding' ? '向量' : '生图'}渠道）`] };
  }

  let score = 0;

  // 质量：档位 + 上下文是否够用
  const tierQuality = (profile.tier - 1) / 2; // 0 / 0.5 / 1
  const contextFit =
    need.minContext <= 0
      ? 1
      : profile.contextTokens === null
        ? 0.5
        : profile.contextTokens >= need.minContext
          ? 1
          : Math.max(0, profile.contextTokens / need.minContext);
  const quality = tierQuality * 0.6 + contextFit * 0.4;
  score += quality * need.weight.quality;

  if (profile.tier === 3) reasons.push(profile.basis.find((b) => b.includes('旗舰')) ?? '属旗舰档，质量优先');
  if (profile.tier === 1) reasons.push(profile.basis.find((b) => b.includes('轻量')) ?? '属轻量档，成本低');
  if (profile.contextTokens !== null) {
    const human = profile.contextTokens >= 1_000_000
      ? `${(profile.contextTokens / 1_000_000).toFixed(2)}M`
      : `${Math.round(profile.contextTokens / 1000)}K`;
    if (need.minContext > 0) {
      if (profile.contextTokens >= need.minContext) {
        reasons.push(`上下文 ${human}，满足本功能 ${Math.round(need.minContext / 1000)}K 门槛`);
      } else {
        blockers.push(`上下文 ${human} 低于建议门槛 ${Math.round(need.minContext / 1000)}K，长局可能装不下`);
      }
    } else {
      reasons.push(`上下文 ${human}`);
    }
  } else if (need.minContext > 0) {
    reasons.push('本地目录没有这个型号，上下文无法确认（按中位计分）');
  }

  // 成本：档位越低越省
  const cost = 1 - (profile.tier - 1) / 2;
  score += cost * need.weight.cost;

  // 速度：档位越低越快（近似，不做实测）
  const speed = 1 - (profile.tier - 1) / 2;
  score += speed * need.weight.speed;
  if (need.weight.cost + need.weight.speed >= 0.6 && profile.tier === 1) {
    reasons.push('本功能成本/速度权重高，轻量档更合适');
  }

  // 硬需求：JSON
  if (need.needsJson) {
    if (profile.jsonCapable) {
      score += 0.12;
      reasons.push('支持 JSON 输出，格式更稳');
    } else {
      score -= 0.08;
      reasons.push('该渠道默认不开 JSON 模式，需要靠提示词约束格式');
    }
  }

  return { score, reasons, blockers };
}

// ───────────────────────── 对外入口 ─────────────────────────

export interface AdvisorInput {
  apis: APIConfig[];
  /** 当前每个功能分配的 apiId */
  assignments: Partial<Record<APIUsageType, string>>;
  /** 需要给建议的功能点（默认全部） */
  functions?: APIUsageType[];
  /** 已启用的可选功能；未启用的功能仍给建议，但标注「未启用」 */
  enabledFunctions?: Partial<Record<APIUsageType, boolean>>;
}

export interface AdvisorResult {
  profiles: ApiCapabilities[];
  advices: Advice[];
  /** 池子层面的整体观察（例如「没有向量模型」） */
  poolNotes: string[];
}

const FALLBACK_ID = 'default';

export function advise(input: AdvisorInput): AdvisorResult {
  const { apis, assignments } = input;
  const profiles = apis.map(describeApi);
  const usable = profiles.filter((p) => p.enabled);
  const functions = input.functions ?? (Object.keys(FUNCTION_NEEDS) as APIUsageType[]);

  const advices: Advice[] = functions.map((type) => {
    const need = FUNCTION_NEEDS[type];
    const currentApiId = assignments[type] ?? FALLBACK_ID;
    const current = profiles.find((p) => p.apiId === currentApiId);
    const currentName = current?.name ?? (currentApiId === FALLBACK_ID ? '跟随主流程' : '未分配');

    const scored = usable
      .map((profile) => {
        const r = scoreFor(profile, need);
        return { profile, ...r };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score);

    const toOption = (x: (typeof scored)[number]): AdviceOption => ({
      apiId: x.profile.apiId,
      name: x.profile.name,
      score: Math.round(x.score * 1000) / 1000,
      reasons: x.reasons,
    });

    const best = scored.length ? toOption(scored[0]) : null;
    const alternatives = scored.slice(1, 3).map(toOption);

    const blockers: string[] = [];
    if (!scored.length) {
      blockers.push(
        need.kind === 'embedding'
          ? '池子里没有向量模型。叙事检索（RAG）会退化成关键词匹配，长局记忆容易断。'
          : need.kind === 'image'
            ? '池子里没有生图渠道，剧情生图不可用。'
            : '池子里没有可用的对话模型，请先添加一个。'
      );
    }

    // 当前分配的问题
    if (current && current.kind !== need.kind && scored.length) {
      blockers.push(`当前分配的「${current.name}」渠道类型不符，实际会退回主流程`);
    }
    if (current && current.kind === need.kind && !current.enabled) {
      blockers.push(`当前分配的「${current.name}」已停用，实际会退回主流程`);
    }
    if (need.needsJson && current && current.kind === 'chat' && !current.jsonCapable) {
      blockers.push('当前分配不支持 JSON 模式，格式偶发跑偏时建议换一个');
    }

    const aligned = !!best && best.apiId === currentApiId;
    const confidence: Advice['confidence'] = !best
      ? 'low'
      : scored.length === 1
        ? 'medium'
        : best.score - (scored[1]?.score ?? 0) > 0.15
          ? 'high'
          : 'medium';

    const enabledFlag = input.enabledFunctions?.[type];
    if (enabledFlag === false && (type === 'embedding' || type.startsWith('image_') || type === 'text_optimization')) {
      blockers.push('该功能当前是关闭状态，采纳建议不会自动打开它');
    }

    return { type, label: need.label, best, alternatives, currentApiId, currentName, aligned, blockers, confidence };
  });

  // 池子层面的观察
  const poolNotes: string[] = [];
  const chatProfiles = usable.filter((p) => p.kind === 'chat');
  const embedProfiles = usable.filter((p) => p.kind === 'embedding');
  const imageProfiles = usable.filter((p) => p.kind === 'image');
  if (!chatProfiles.length) poolNotes.push('没有任何可用的对话模型，游戏无法开始。');
  if (!embedProfiles.length) poolNotes.push('没有向量模型：叙事检索、相似记忆召回都不可用。');
  if (!imageProfiles.length) poolNotes.push('没有生图渠道：人物肖像、剧情插图不可用。');
  if (chatProfiles.length === 1) {
    poolNotes.push('只有一个对话模型：所有功能都会共用它，卡顿与失败会互相影响，建议至少再加一个便宜的备用模型。');
  }
  if (chatProfiles.length >= 3 && !chatProfiles.some((p) => p.tier === 1)) {
    poolNotes.push('对话模型全是旗舰档：辅助功能（总结、润色、位置判定）用它们会明显多花钱。');
  }
  const unknownContext = chatProfiles.filter((p) => p.contextTokens === null);
  if (unknownContext.length) {
    poolNotes.push(`有 ${unknownContext.length} 个对话模型的上下文无法从本地目录确认（${unknownContext.map((p) => p.name).join('、')}），建议在 API 编辑页手工核对。`);
  }
  if (chatProfiles.every((p) => !EMBEDDING_USABLE.includes(p.provider))) {
    poolNotes.push('当前对话渠道都不提供向量接口，向量检索需要用专门的 embedding 渠道。');
  }

  return { profiles, advices, poolNotes };
}

/** 一键采纳：把有首选且与当前不一致的功能整理成待写入列表 */
export function collectAdoptions(result: AdvisorResult): Array<{ type: APIUsageType; apiId: string }> {
  return result.advices
    .filter((a) => a.best && !a.aligned)
    .map((a) => ({ type: a.type, apiId: a.best!.apiId }));
}
