/**
 * 记忆设置（memory-settings）的唯一事实源。
 *
 * 这份配置有四个消费方：记忆档案页读写；AIBidirectionalSystem 用它判定短期上限
 * 与归并触发时机；memoryConsolidator 用它决定一次吃多少条；主界面同步短期上限。
 * 默认值、读取与夹取都收在这里，其他模块只读不写。各抄一份默认值迟早对不上，
 * 典型症状是设置页写着 12，实际 5 条就压了。
 *
 * 三级记忆的现行口径由玩家定：短期记忆是每回合正文的略缩，单条不超过 100 个
 * 中文字（不含标点），每回合写一条。短期攒满 shortTermLimit（12）条时，取最老的
 * midtermBatch（10）条压成一条不超过 200 字的中期记忆，并从短期删掉这十条，剩下
 * 的两条继续留着。中期攒满 midTermLimit（12）条时，同样取最老十条压成不超过
 * 300 字的长期记忆。
 *
 * 触发条数与一次吃掉的条数是两个不同的数：满 12 条才动手，一次只吃 10 条。早期
 * 只有一个 batch 参数两头兼顾，结果要么攒五条就压、短期永远满不了，要么一次吃光、
 * 一条总结串起几十回合的事，所以才拆成两个。
 *
 * 本模块刻意做成叶子：只依赖 localStorage，不 import 任何 store 或组件。
 */

/** 单条字数上限（中文字，不含标点）。数值由玩家明确指定，不做成可配置项 */
export const SHORT_TERM_MAX_CHARS = 100;
export const MID_TERM_MAX_CHARS = 200;
export const LONG_TERM_MAX_CHARS = 300;

export interface MemorySettings {
  /** 短期记忆条数：满这么多条就触发一次「短期 → 中期」归并（默认 12） */
  shortTermLimit: number;
  /** 中期记忆条数：满这么多条就触发一次「中期 → 长期」归并（默认 12） */
  midTermLimit: number;
  /** 一次「短期 → 中期」吃掉的条数，从最老的开始（默认 10） */
  midTermBatch: number;
  /** 一次「中期 → 长期」吃掉的条数，从最老的开始（默认 10） */
  longTermBatch: number;
  /**
   * @deprecated 旧口径：中期记忆超过这个条数才「AI 总结」一次，但中期记忆本身
   * 是短期滚出窗口时直接塞进去的原文，所以它只控制总结，不控制产生。
   * 新口径见 `midTermLimit` / `midTermBatch`。此字段仅留作兼容老存档。
   */
  midTermTrigger: number;
  /** @deprecated 旧口径：总结后保留多少条中期记忆。新口径由「批量吃 10 条」自然决定。 */
  midTermKeep: number;
  autoSummaryEnabled: boolean;
  midTermFormat: string;
  longTermFormat: string;
  useRawMode: boolean;
  useStreaming: boolean;
  /**
   * NPC（角色）记忆自动治理。
   *
   * 人物名录里每个 NPC 的记忆数组原本无上限，只有手动点「压缩记忆」才会瘦身。
   * 玩久了 NPC 越多、每人记忆越长，注入模型的状态就越大，模型响应随之变慢。
   * 开启后每回合检查一次，分两级：条数超过 npcMemoryMergeThreshold 时先做相邻
   * 近似合并，本地字符串运算不调模型；合并后仍超过 npcMemoryCompressThreshold，
   * 再把最老的 npcMemoryBatch 条压成一条总结。
   */
  npcMemoryAutoEnabled: boolean;
  /** 第一级门槛：记忆条数严格大于该值才开始找可合并项 */
  npcMemoryMergeThreshold: number;
  /** 第二级门槛：合并后仍严格大于该值就做 AI 压缩 */
  npcMemoryCompressThreshold: number;
  /** 一次压缩最老的多少条 */
  npcMemoryBatch: number;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  shortTermLimit: 12,
  midTermLimit: 12,
  midTermBatch: 10,
  longTermBatch: 10,
  midTermTrigger: 25,
  midTermKeep: 8,
  autoSummaryEnabled: true,
  midTermFormat: '',
  longTermFormat: '',
  useRawMode: true,
  useStreaming: true,
  npcMemoryAutoEnabled: true,
  npcMemoryMergeThreshold: 15,
  npcMemoryCompressThreshold: 10,
  npcMemoryBatch: 10,
};

export const MEMORY_SETTINGS_KEY = 'memory-settings';

/** 读设置（缺字段用默认值补齐，坏数据不抛错） */
export function readMemorySettings(): MemorySettings {
  try {
    const stored = JSON.parse(localStorage.getItem(MEMORY_SETTINGS_KEY) || '{}') || {};
    const merged: MemorySettings = { ...DEFAULT_MEMORY_SETTINGS, ...stored };
    // [迁移 v3] 老配置里没有 `midTermLimit` —— 说明还是「短期窗口 5 条就滚出」那版口径。
    // 那 4 个条数在新规则下语义完全变了（5 条一触发、一次吃 5 条），直接沿用会得到
    // 「永远在总结、短期永远只有 5 条」的旧症状，所以一律回到新默认（12 / 12 / 10 / 10）。
    // 其余偏好（自定义格式、开关、NPC 治理阈值）原样保留，不打扰玩家。
    if ((stored as any).midTermLimit === undefined) {
      merged.shortTermLimit = DEFAULT_MEMORY_SETTINGS.shortTermLimit;
      merged.midTermLimit = DEFAULT_MEMORY_SETTINGS.midTermLimit;
      merged.midTermBatch = DEFAULT_MEMORY_SETTINGS.midTermBatch;
      merged.longTermBatch = DEFAULT_MEMORY_SETTINGS.longTermBatch;
    }
    return merged;
  } catch {
    return { ...DEFAULT_MEMORY_SETTINGS };
  }
}

/** 夹取到合法区间，避免手输 0 / 9999 把链路打穿 */
export function clampMemorySettings(next: MemorySettings): MemorySettings {
  const d = DEFAULT_MEMORY_SETTINGS;
  const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const shortTermLimit = clamp(next.shortTermLimit, 4, 60, d.shortTermLimit);
  const midTermLimit = clamp(next.midTermLimit, 4, 60, d.midTermLimit);
  // 一次吃掉的条数不能超过（甚至等于）触发条数 —— 否则压完列表是空的，
  // 上一批刚总结完，下一回合又满 12 条，等于每回合都在调模型总结。
  return {
    ...next,
    shortTermLimit,
    midTermLimit,
    midTermBatch: clamp(next.midTermBatch, 2, shortTermLimit - 2, d.midTermBatch),
    longTermBatch: clamp(next.longTermBatch, 2, midTermLimit - 2, d.longTermBatch),
    midTermTrigger: clamp(next.midTermTrigger, 5, 200, d.midTermTrigger),
    midTermKeep: clamp(next.midTermKeep, 0, 100, d.midTermKeep),
    npcMemoryMergeThreshold: clamp(next.npcMemoryMergeThreshold, 5, 200, d.npcMemoryMergeThreshold),
    npcMemoryCompressThreshold: clamp(next.npcMemoryCompressThreshold, 4, 100, d.npcMemoryCompressThreshold),
    npcMemoryBatch: clamp(next.npcMemoryBatch, 3, 100, d.npcMemoryBatch),
  };
}

/** 写设置（返回夹取后的值，调用方用它更新界面） */
export function saveMemorySettings(next: MemorySettings): MemorySettings {
  const clean = clampMemorySettings(next);
  localStorage.setItem(MEMORY_SETTINGS_KEY, JSON.stringify(clean));
  return clean;
}

/** 归并参数：触发条数 + 一次吃多少（各处都从这里取，别再手抄 5） */
export function readConsolidationPlan(): {
  shortTrigger: number;
  shortBatch: number;
  midTrigger: number;
  midBatch: number;
} {
  const s = clampMemorySettings(readMemorySettings());
  return {
    shortTrigger: s.shortTermLimit,
    shortBatch: Math.min(s.midTermBatch, s.shortTermLimit - 1),
    midTrigger: s.midTermLimit,
    midBatch: Math.min(s.longTermBatch, s.midTermLimit - 1),
  };
}
