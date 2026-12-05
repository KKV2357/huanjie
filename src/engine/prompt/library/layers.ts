/**
 * 提示词分层 —— 给每一段提示词一个「层」，而不是只有一个分类
 *
 * 背景：原来的提示词只有「分类」（coreRequest / writing / provider …），
 * 分类是给人看的标签，不是装配契约。真正决定模型行为的，是每段话在链路里的
 * **位置与优先级**：程序契约必须最先出现且不可被覆盖，文风可以被外部预设顶掉，
 * 模型兼容必须压在最后（模型最后读到的是「别漂移」）。
 *
 * 这一层把「位置」显式写出来：装配器按 PROMPT_LAYER_ORDER 落位，
 * 面板按层展示实际下发的段落，改提示词的人一眼能看出某段到底在替谁说话。
 *
 * 注意：分层只改变「分组与展示」，不改变段落文本，也不改变段间分隔符，
 * 因此旧存档、旧预设、旧提示词的输出与分层前逐字一致。
 */

/** 提示词在请求里的位置层级（数组顺序即下发顺序） */
export type PromptLayer =
  /** 程序契约：输出封装、指令类型、存档结构。解析器依赖它，任何预设都不能顶掉 */
  | 'contract'
  /** 世界与业务规则：境界、NPC、战斗、经济、宗门 */
  | 'rules'
  /** 文风与人设：文风、主角性格、防全知、人称。外部预设可整体顶掉这一层 */
  | 'style'
  /** 方法与思维链：判定落实、战斗推演、审查步骤。教模型「怎么想」而不是「怎么写」 */
  | 'method'
  /** 文本格式：判定标记、伤害标记、命名、对话引号 */
  | 'format'
  /** 世界资料：境界属性标准、品质体系、声望 */
  | 'world'
  /** 外部预设：高优先级，可覆盖本地写作层 */
  | 'preset'
  /** 模型兼容：压在最末，防长上下文后半段注意力漂移 */
  | 'compat';

export interface PromptLayerMeta {
  layer: PromptLayer;
  label: string;
  /** 这一层在请求里负责什么 */
  hint: string;
  /** hard = 预设覆盖时也保留；soft = 预设覆盖时让位给外部预设 */
  hardness: 'hard' | 'soft';
}

/** 下发顺序：契约 → 规则 → 文风 → 方法 → 格式 → 世界 → 预设 → 兼容 */
export const PROMPT_LAYER_ORDER: readonly PromptLayer[] = [
  'contract',
  'rules',
  'style',
  'method',
  'format',
  'world',
  'preset',
  'compat',
];

export const PROMPT_LAYERS: Record<PromptLayer, PromptLayerMeta> = {
  contract: {
    layer: 'contract',
    label: '程序契约',
    hint: '输出封装、指令类型、存档结构。解析器按它读数据，外部预设不能顶掉',
    hardness: 'hard',
  },
  rules: {
    layer: 'rules',
    label: '世界与业务规则',
    hint: '境界、NPC、战斗、经济、宗门。事实性规则，覆盖模式下照旧下发',
    hardness: 'hard',
  },
  style: {
    layer: 'style',
    label: '文风与人设',
    hint: '文风、主角性格、防全知、人称。导入外部预设并开启覆盖时整层让位',
    hardness: 'soft',
  },
  method: {
    layer: 'method',
    label: '方法与思维链',
    hint: '判定落实、战斗推演、审查步骤：教模型怎么推，不是怎么写',
    hardness: 'soft',
  },
  format: {
    layer: 'format',
    label: '文本格式',
    hint: '【】/〔〕/`` 等标记、对话引号口径。机械格式，落库前代码层按同一口径改写',
    hardness: 'hard',
  },
  world: {
    layer: 'world',
    label: '世界资料',
    hint: '境界属性标准、品质体系、声望。参考性事实，不是文风',
    hardness: 'hard',
  },
  preset: {
    layer: 'preset',
    label: '外部预设',
    hint: '从 SillyTavern 导入的文风与行为规则，声明高优先级',
    hardness: 'hard',
  },
  compat: {
    layer: 'compat',
    label: '模型兼容',
    hint: '最末下发。模型最后读到的是「只输出正文、别漂移」',
    hardness: 'hard',
  },
};

/** 一段已经排好层级的提示词 */
export interface LayeredSection {
  /** 段的标识（提示词键名或段落名），面板用来定位 */
  id: string;
  layer: PromptLayer;
  content: string;
  /** 展示用的补充说明：为什么这段在这层、或者为什么这次没下发 */
  note?: string;
}

/** 被跳过的段落（覆盖模式、条目被用户关掉等），面板要能看见「缺了什么」 */
export interface SkippedSection {
  id: string;
  layer: PromptLayer;
  reason: string;
}

export interface LayeredPrompt {
  /** 实际下发的完整文本 */
  text: string;
  /** 实际下发的段落，顺序即请求顺序 */
  sections: LayeredSection[];
  /** 本链路里没下发的段落 */
  skipped: SkippedSection[];
  /** 按层汇总的字数 */
  byLayer: Array<{ layer: PromptLayer; label: string; chars: number; sections: number }>;
}

/** 段与段之间的分隔符：与历史装配器一致，不能改 */
export const SECTION_SEPARATOR = '\n\n---\n\n';

/** 去掉空白段后按层顺序拼成最终文本（同层内保持原有先后） */
export function joinLayeredSections(sections: LayeredSection[]): string {
  return sections
    .map((s) => (s.content || '').trim())
    .filter(Boolean)
    .join(SECTION_SEPARATOR);
}

/** 把段落按层归组，供面板展示；同层内顺序不变 */
export function groupSectionsByLayer(
  sections: LayeredSection[],
): Array<{ layer: PromptLayer; meta: PromptLayerMeta; sections: LayeredSection[] }> {
  const groups: Array<{ layer: PromptLayer; meta: PromptLayerMeta; sections: LayeredSection[] }> = [];
  for (const layer of PROMPT_LAYER_ORDER) {
    const hit = sections.filter((s) => s.layer === layer && (s.content || '').trim());
    if (!hit.length) continue;
    groups.push({ layer, meta: PROMPT_LAYERS[layer], sections: hit });
  }
  return groups;
}

/** 按层统计字数：调提示词时先看哪层最胖 */
export function summarizeLayers(sections: LayeredSection[]): LayeredPrompt['byLayer'] {
  return PROMPT_LAYER_ORDER.map((layer) => {
    const hit = sections.filter((s) => s.layer === layer && (s.content || '').trim());
    return {
      layer,
      label: PROMPT_LAYERS[layer].label,
      chars: hit.reduce((sum, s) => sum + (s.content || '').trim().length, 0),
      sections: hit.length,
    };
  }).filter((x) => x.sections > 0);
}

/** 粗估 token：中文一字 ≈ 1 token，英文按 4 字符 ≈ 1 token，取个够用的混算 */
export function estimateTokens(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  const cjk = (s.match(/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
  const rest = s.length - cjk;
  return Math.round(cjk + rest / 3.2);
}
