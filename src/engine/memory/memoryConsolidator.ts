/**
 * 记忆归并：短期 → 中期 → 长期。
 *
 * 现行口径（玩家定的，前两版都不是这样，别再改回去）：
 *   · 短期记忆 = 每回合正文的略缩（单条 ≤100 中文字），每回合写 1 条；
 *   · 短期满 12 条 → 取最老 10 条 → AI 压成 1 条 ≤200 字中期，并删掉这 10 条（留 2 条）；
 *   · 中期满 12 条 → 取最老 10 条 → AI 压成 1 条 ≤300 字长期，并删掉这 10 条（留 2 条）。
 *
 * 历史坑（留档，避免有人又走回头路）：
 *   v1：短期一溢出就把「最旧那条原文」直接塞进中期 —— 于是每回合中期多一条原文，
 *       玩十回合七八条中期，看起来像总结从未生效。
 *   v2：把滚出窗口的原文先攒进「待总结短期」缓冲，攒 5 条压 1 条中期 —— 方向对了，
 *       但短期窗口只有 5 条，缓冲成了主线，玩家看到的「短期」永远是 5 条原文。
 *   v3（现在）：短期列表自己就是 12 条的滚动画廊，缓冲层整个删掉。满 12 才动手，
 *       一动只吃 10，剩 2 条接上新回合 —— 与玩家描述的规则逐字对应。
 *
 * 所有 AI 调用都在后台跑，绝不阻塞本回合正文；同一时刻只跑一个归并任务。
 */
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { parseMemoryEntry, formatMemoryEntry } from '@/engine/memory/memoryMeta';
import { mergeMemoriesLocally } from '@/engine/memory/memoryMerge';
import { limitChinese, limitMemoryEntry } from '@/engine/parse/chineseText';
import {
  readConsolidationPlan,
  
  MEMORY_SETTINGS_KEY,
  MID_TERM_MAX_CHARS,
  LONG_TERM_MAX_CHARS,
} from '@/engine/memory/memorySettings';
import { generateWithRawPrompt } from '@/engine/ai/tavernCore';
import { parseJsonFromText } from '@/engine/parse/jsonExtract';
import { getPrompt } from '@/engine/prompt/library/defaultPrompts';
import { debug } from '@/shared/utils/debug';

export interface ConsolidateOutcome {
  kind: 'short-mid' | 'mid-long';
  /** 参与归并的原始条数 */
  input: number;
  /** 本地合并后剩几条 */
  afterMerge: number;
  /** 写出的总结（失败为空） */
  summary: string;
}

/** 兼容旧引用：批量默认值已上移到 `memorySettings`，这里只是别名 */
export const DEFAULT_MID_TERM_BATCH = 10;
export const DEFAULT_LONG_TERM_BATCH = 10;

let running = false;

export function isMemoryConsolidating(): boolean {
  return running;
}

/** 读取玩家自定义记忆格式（记忆中心 → 设置里的 midTermFormat / longTermFormat） */
const readCustomFormat = (key: 'midTermFormat' | 'longTermFormat'): string => {
  try {
    const v = JSON.parse(localStorage.getItem(MEMORY_SETTINGS_KEY) || '{}')?.[key];
    return typeof v === 'string' ? v.trim() : '';
  } catch {
    return '';
  }
};

const summarizeWithAi = async (
  title: string,
  memories: string[],
  hint: string,
  formatKey: 'midTermFormat' | 'longTermFormat',
  maxChars: number,
): Promise<string> => {
  const gs = useGameStateStore();
  const save = gs.toSaveData();
  const brief = save
    ? JSON.stringify(
        {
          世界: (save as any)?.世界?.信息?.世界名称 ?? '',
          当前时间: (save as any)?.元数据?.时间 ?? null,
          当前地点: (save as any)?.角色?.位置?.描述 ?? '',
          主角: (save as any)?.角色?.身份?.名字 ?? '',
        },
        null,
        2,
      )
    : '{}';

  // 玩家自定义的「记忆格式」（记忆中心 → 设置）仍要生效，否则导入了预设的人会看到格式被抹掉
  const customFormat = readCustomFormat(formatKey);

  const base = await getPrompt('memorySummary');
  const sys = `${base}

## 本次归并
- 这批记忆来自「${title}」，请压成一段，不要分条。
- ${hint}
- 长度上限：不超过 ${maxChars} 个中文字（不含标点）。宁可少写，也不要超。
- 一律第一人称「我」；不要出现「主角」「玩家」「他/她」来指代自己。
- 时间与地点若多条不同，保留最早的时间与共同的地点。${customFormat ? `

## 玩家自定义格式（优先遵守，但不得违背上面的第一人称要求）
${customFormat}` : ''}`;

  const body = memories.map((m, i) => `${i + 1}. ${m}`).join('\n');
  const user = `【待总结记忆】\n${body}\n\n【当前存档摘要（仅用于核对人名地名）】\n${brief}`;

  const raw = await generateWithRawPrompt(user, sys, false, 'memory_summary');
  const cleaned = String(raw || '').replace(/<\/input>/g, '').trim();
  let text = '';
  try {
    text = String(parseJsonFromText<{ text?: string }>(cleaned)?.text || '').trim();
  } catch {
    text = '';
  }
  // 模型经常「稍微超一点」（要求 200 字，给 230 字）。这里硬截一次，
  // 保证落进存档的条目一定在配额内 —— 界面上的「x / 200 字」才不会变成摆设。
  return limitChinese((text || cleaned).trim(), maxChars);
};

/** 取这批记忆共同的时间地点，生成新条目的前缀 */
const prefixFor = (memories: string[]): string => {
  const metas = memories.map((m) => parseMemoryEntry(m));
  const withTime = metas.find((m) => m.time);
  const place = metas.map((m) => m.place).find(Boolean) || '';
  return formatMemoryEntry({ time: withTime?.time || '未知时间', place, text: '' }).replace(/】\s*$/, '】');
};

const asStringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x ?? '')).filter(Boolean) : [];

/** 当前存档的身份，用来判断「AI 调用这几秒里玩家有没有换存档」 */
const currentSaveId = (): string => String((useGameStateStore().saveMeta as any)?.存档ID ?? '');

/**
 * 是否已经换了存档。
 * 正常存档比 ID；老存档没有 ID 时退化成比 saveMeta 的引用（loadFromSaveData 会整体替换它）。
 */
const switchedSave = (idAtStart: string, metaAtStart: unknown, gs: { saveMeta?: unknown }): boolean => {
  if (idAtStart) return currentSaveId() !== idAtStart;
  return gs.saveMeta !== metaAtStart;
};

/** 按值移除：AI 调用期间列表可能已经被追加过，按位置 slice 会误删没归并的内容 */
const removeEntriesByValue = (list: string[], entries: string[]): string[] => {
  const pending = [...entries];
  return list.filter((item) => {
    const i = pending.indexOf(item);
    if (i < 0) return true;
    pending.splice(i, 1);
    return false;
  });
};

/**
 * 短期 → 中期：取短期列表里最老的 `midTermBatch` 条，压成 1 条中期记忆。
 *
 * 触发条件：短期条数 ≥ `shortTermLimit`（默认 12）。
 * 一次只吃 `midTermBatch`（默认 10）条 —— 剩下的两条继续留在短期列表里，
 * 与后续回合衔接，这样「最近发生了什么」不会因为一次归并而清空。
 *
 * @param force 手动点「AI 总结」时用：忽略 12 条门槛，取现有最老的 10 条就压。
 */
export async function consolidateShortToMid(force = false): Promise<ConsolidateOutcome | null> {
  if (running) return null;
  const gs = useGameStateStore();
  const memory: any = gs.memory;
  if (!memory) return null;
  const shortList = asStringArray(memory.短期记忆);
  if (!shortList.length) return null;

  const { shortTrigger, shortBatch } = readConsolidationPlan();
  if (!force && shortList.length < shortTrigger) return null;
  // 手动归并也至少要两条才有「压缩」的意义（一条压一条是纯浪费调用）
  if (shortList.length < 2) return null;

  const take = Math.min(shortBatch, shortList.length);
  const batch = shortList.slice(0, take);
  const saveIdAtStart = currentSaveId();
  // 老存档可能没有「存档ID」；这时用 saveMeta 的引用变化判断是否换档
  const saveMetaAtStart = gs.saveMeta;

  running = true;
  try {
    const merged = mergeMemoriesLocally(batch);
    const summary = await summarizeWithAi(
      '最近几个回合',
      merged.memories,
      '这是「短期→中期」的归并：保留发生了什么、和谁、结果如何；细节留给长期记忆。',
      'midTermFormat',
      MID_TERM_MAX_CHARS,
    );
    if (!summary) throw new Error('AI 返回空总结');

    // [B-9] AI 调用要几秒，期间玩家可能换存档 / 读档：store 里的 memory 已经是另一个对象，
    // 还往开局抓到的那个引用里 push，结果就是「归并跑完了但产物不见了」。
    if (switchedSave(saveIdAtStart, saveMetaAtStart, gs)) {
      console.warn('[记忆归并] 归并期间切换了存档，本次短期→中期结果丢弃');
      return null;
    }
    const liveMemory: any = gs.memory;
    if (!liveMemory) return null;

    const entry = limitMemoryEntry(`${prefixFor(batch)}${summary}`, MID_TERM_MAX_CHARS);
    if (!Array.isArray(liveMemory.中期记忆)) liveMemory.中期记忆 = [];
    liveMemory.中期记忆.push(entry);
    // 只删掉参与本次归并的那几条；归并期间新写入的短期不受影响。
    // 用「按值移除」而不是 slice：AI 调用要几秒，期间玩家可能已经推进了下一回合。
    gs.removeShortTermEntries(batch);

    await useCharacterStore().saveCurrentGame();
    debug.log('记忆归并', `短期→中期：${take} 条（本地合并后 ${merged.memories.length} 条）→ 1 条中期`);
    return { kind: 'short-mid', input: take, afterMerge: merged.memories.length, summary };
  } catch (e) {
    console.warn('[记忆归并] 短期→中期失败:', e instanceof Error ? e.message : e);
    return null;
  } finally {
    running = false;
  }
}

/**
 * 中期 → 长期：取中期列表里最老的 `longTermBatch` 条，压成 1 条长期记忆。
 * 触发条件：中期条数 ≥ `midTermLimit`（默认 12）；一次吃 10 条，留 2 条。
 *
 * @param force 忽略 12 条门槛（手动点「AI 总结」时用）
 */
export async function consolidateMidToLong(force = false): Promise<ConsolidateOutcome | null> {
  if (running) return null;
  const gs = useGameStateStore();
  const memory: any = gs.memory;
  if (!memory) return null;
  const midList = asStringArray(memory.中期记忆);
  if (!midList.length) return null;

  const { midTrigger, midBatch } = readConsolidationPlan();
  if (!force && midList.length < midTrigger) return null;
  if (midList.length < 2) return null;

  const take = Math.min(midBatch, midList.length);
  const batch = midList.slice(0, take);
  const saveIdAtStart = currentSaveId();
  // 老存档可能没有「存档ID」；这时用 saveMeta 的引用变化判断是否换档
  const saveMetaAtStart = gs.saveMeta;

  running = true;
  try {
    const merged = mergeMemoriesLocally(batch);
    const summary = await summarizeWithAi(
      '较早的一段经历',
      merged.memories,
      '这是「中期→长期」的归并：只留能被后来反复引用的事实——人名、地点、势力、恩怨、承诺、得失、境界变化。',
      'longTermFormat',
      LONG_TERM_MAX_CHARS,
    );
    if (!summary) throw new Error('AI 返回空总结');

    // [B-9] 与短期→中期同一口径：换了存档就丢弃，别把结果写进新存档。
    if (switchedSave(saveIdAtStart, saveMetaAtStart, gs)) {
      console.warn('[记忆归并] 归并期间切换了存档，本次中期→长期结果丢弃');
      return null;
    }
    const liveMemory: any = gs.memory;
    if (!liveMemory) return null;

    if (!Array.isArray(liveMemory.长期记忆)) liveMemory.长期记忆 = [];
    liveMemory.长期记忆.push(limitMemoryEntry(summary, LONG_TERM_MAX_CHARS));
    // [B-9] 按值删掉参与本次归并的那几条。
    // 原来写的是 slice(take)：AI 调用几秒里若被别的路径插入了新条目（或玩家手动删过），
    // 按位置切会把「没参与归并」的条目一起删掉。
    if (Array.isArray(liveMemory.中期记忆)) {
      liveMemory.中期记忆 = removeEntriesByValue(asStringArray(liveMemory.中期记忆), batch);
    }

    await useCharacterStore().saveCurrentGame();

    // 新总结的长期记忆同步进向量索引（失败不影响存档）
    void (async () => {
      try {
        const { vectorMemoryService } = await import('@/engine/memory/vectorMemoryService');
        if (!vectorMemoryService.isEnabled()) return;
        await vectorMemoryService.syncFromLongTermMemories(liveMemory.长期记忆 || [], { removeMissing: false });
      } catch (e) {
        console.warn('[记忆归并] 长期记忆向量同步失败（不影响存档）:', e instanceof Error ? e.message : e);
      }
    })();

    debug.log('记忆归并', `中期→长期：${take} 条（本地合并后 ${merged.memories.length} 条）→ 1 条长期`);
    return { kind: 'mid-long', input: take, afterMerge: merged.memories.length, summary };
  } catch (e) {
    console.warn('[记忆归并] 中期→长期失败:', e instanceof Error ? e.message : e);
    return null;
  } finally {
    running = false;
  }
}

/** 当前体量是否已经需要归并（不改数据，只回答「要不要」） */
export function memoryNeedsConsolidation(): boolean {
  const gs = useGameStateStore();
  const memory: any = gs.memory;
  if (!memory) return false;
  const { shortTrigger, midTrigger } = readConsolidationPlan();
  const shortN = Array.isArray(memory.短期记忆) ? memory.短期记忆.length : 0;
  const midN = Array.isArray(memory.中期记忆) ? memory.中期记忆.length : 0;
  return shortN >= shortTrigger || midN >= midTrigger;
}

/**
 * 每回合结束后调用：按当前体量决定要不要归并。
 * 后台跑，不 await；同期只跑一个任务。
 *
 * 用 while 循环而不是 if：读档把旧版本积压的几十条短期迁移进来时，
 * 一次调用要把「12→10」连做几轮才回到稳态，否则玩家得再打十回合才慢慢消化。
 * 每轮都重新读列表长度（归并会改它），最多 6 轮兜底防死循环。
 */
export function scheduleMemoryConsolidation(): void {
  void (async () => {
    for (let round = 0; round < 6; round += 1) {
      if (running) return;
      const gs = useGameStateStore();
      const memory: any = gs.memory;
      if (!memory) return;
      const { shortTrigger, midTrigger } = readConsolidationPlan();
      const shortN = Array.isArray(memory.短期记忆) ? memory.短期记忆.length : 0;
      const midN = Array.isArray(memory.中期记忆) ? memory.中期记忆.length : 0;

      // 先把短期消化掉，再压中期：中期是短期总结来的，顺序反过来会让
      // 新压出来的中期记忆立刻又被卷进长期，一次操作吃掉 20 回合的细节。
      if (shortN >= shortTrigger) {
        const r = await consolidateShortToMid().catch(() => null);
        if (!r) return;
        continue;
      }
      if (midN >= midTrigger) {
        const r = await consolidateMidToLong().catch(() => null);
        if (!r) return;
        continue;
      }
      return;
    }
  })();
}

/** 换存档 / 手动重试时清状态 */
export function resetMemoryConsolidator(): void {
  running = false;
}
