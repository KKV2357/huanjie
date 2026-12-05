/**
 * 记忆档案页的数据层（docs/功能页重写规格.md 第 10 章）：
 * - useMemoryLists：短 / 中 / 长期记忆读取、删除（store + IndexedDB 存档 + 酒馆变量同步由 saveCurrentGame 完成）
 * - useNarrativeRag：叙事检索（LocalMemoryIndex 的 narrative 分区）状态、同步、清空、最近召回
 * - useMemoryConfig：memory-settings（短期上限、中期转化阈值等），保存后通知主界面
 */
import { computed, ref } from 'vue';
import { cloneDeep } from 'lodash';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { narrativeRagService, type NarrativeRagConfig } from '@/engine/memory/narrativeRagService';
import type { RecallLog } from '@/engine/memory/localMemoryIndex';
import { panelBus } from '@/shared/utils/panelBus';
import { splitTimePrefix } from '@/shared/utils/gameDisplay';
import { dialogueQuotePair, normalizeDialogueQuotes } from '@/engine/parse/dialogueQuotes';
import { getDialogueQuoteStyle } from '@/engine/prompt/dialogueQuotePref';
import { AIBidirectionalSystem } from '@/engine/ai/AIBidirectionalSystem';
import {
  DEFAULT_MEMORY_SETTINGS,
  readMemorySettings,
  saveMemorySettings,
  type MemorySettings,
} from '@/engine/memory/memorySettings';

export type MemoryTier = 'short' | 'medium' | 'long';
export const TIER_FIELD: Record<MemoryTier, '短期记忆' | '中期记忆' | '长期记忆'> = {
  short: '短期记忆',
  medium: '中期记忆',
  long: '长期记忆',
};

export interface MemoryItem {
  index: number;
  raw: string;
  time: string;
  body: string;
}

export function useMemoryLists() {
  const gs = useGameStateStore();
  const cs = useCharacterStore();

  const listOf = (tier: MemoryTier): MemoryItem[] => {
    const arr = (gs.memory as any)?.[TIER_FIELD[tier]];
    if (!Array.isArray(arr)) return [];
    return arr
      .map((raw: unknown, index: number) => ({ raw: String(raw ?? ''), index }))
      .filter((m) => m.raw)
      .map((m) => ({ ...m, ...splitTimePrefix(m.raw) }));
  };

  const short = computed(() => listOf('short'));
  const medium = computed(() => listOf('medium'));
  const long = computed(() => listOf('long'));

  /** 删除单条。短期记忆现在直接是每回合摘要的滚动画廊，没有「镜像副本」要同步删。 */
  const remove = async (tier: MemoryTier, item: MemoryItem) => {
    const mem = cloneDeep(gs.memory || { 短期记忆: [], 中期记忆: [], 长期记忆: [], 隐式中期记忆: [] }) as any;
    const field = TIER_FIELD[tier];
    const list: string[] = Array.isArray(mem[field]) ? mem[field] : [];
    if (list[item.index] !== item.raw) throw new Error('记忆已变化，请刷新后重试');
    list.splice(item.index, 1);
    mem[field] = list;
    // 旧存档中可能仍留有旧版本写入的「隐式中期记忆」镜像，同时清除同一条
    if (tier === 'short' && Array.isArray(mem.隐式中期记忆)) {
      const i = mem.隐式中期记忆.indexOf(item.raw);
      if (i >= 0) mem.隐式中期记忆.splice(i, 1);
    }
    gs.updateState('memory', mem);
    await cs.saveCurrentGame();
  };

  return { short, medium, long, remove };
}

// ─── 叙事检索 ───

export function useNarrativeRag() {
  const gs = useGameStateStore();
  const cs = useCharacterStore();

  const config = ref<NarrativeRagConfig>(narrativeRagService.getConfig());
  const stats = ref<{ total: number; usable: number } | null>(null);
  const pending = ref(0);
  const vectorizable = ref(0);
  const lastRecall = ref<RecallLog | null>(null);
  const embedding = ref(narrativeRagService.getEmbeddingStatus());
  const busy = ref(false);
  const progress = ref({ done: 0, total: 0 });
  const error = ref('');

  const bind = async () => {
    const a = cs.rootState.当前激活存档;
    if (a?.角色ID && a?.存档槽位) await narrativeRagService.init(`${a.角色ID}_${a.存档槽位}`);
  };

  const refresh = async () => {
    error.value = '';
    try {
      await bind();
      config.value = narrativeRagService.getConfig();
      embedding.value = narrativeRagService.getEmbeddingStatus();
      const s = await narrativeRagService.getStats();
      stats.value = { total: s.total, usable: s.usable };
      const save = gs.toSaveData();
      vectorizable.value = save ? narrativeRagService.countVectorizableNarratives(save) : 0;
      pending.value = save ? await narrativeRagService.countPending(save) : 0;
      lastRecall.value = narrativeRagService.getLastRecall();
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  };

  const saveConfig = (patch: Partial<NarrativeRagConfig>) => {
    narrativeRagService.saveConfig(patch);
    config.value = narrativeRagService.getConfig();
  };

  const sync = async () => {
    if (busy.value) return 0;
    const save = gs.toSaveData();
    if (!save) throw new Error('当前没有可索引的存档数据');
    busy.value = true;
    progress.value = { done: 0, total: 0 };
    try {
      await bind();
      const added = await narrativeRagService.ensureIndexed(save, {
        batchSize: 32,
        onProgress: (done, total) => {
          progress.value = { done, total };
        },
      });
      await refresh();
      return added;
    } finally {
      busy.value = false;
      progress.value = { done: 0, total: 0 };
    }
  };

  /** 模型更换后：清空再全部重建 */
  const rebuild = async () => {
    await bind();
    await narrativeRagService.clear();
    return sync();
  };

  const clear = async () => {
    await bind();
    await narrativeRagService.clear();
    await refresh();
  };

  const modelChanged = computed(() => !!stats.value && stats.value.total > 0 && stats.value.usable !== stats.value.total);

  return { config, stats, pending, vectorizable, lastRecall, embedding, busy, progress, error, modelChanged, refresh, saveConfig, sync, rebuild, clear };
}

// ─── 记忆设置 ───
//
// 定义与默认值已移到 `utils/memorySettings.ts`（叶子模块）：NPC 记忆自动压缩等
// 非组件侧也要读同一份默认值，放在这里会形成 composable → service 的反向依赖。
// 这里保留 re-export，原有 import 路径不受影响。

export type { MemorySettings } from '@/engine/memory/memorySettings';
export {
  DEFAULT_MEMORY_SETTINGS,
  MEMORY_SETTINGS_KEY,
  readMemorySettings,
} from '@/engine/memory/memorySettings';

export function useMemoryConfig() {
  const settings = ref<MemorySettings>(readMemorySettings());

  const save = (next: MemorySettings = settings.value) => {
    // 夹取区间与落盘规则统一在 utils/memorySettings，避免这里和自动压缩各自维护一套
    const clean = saveMemorySettings(next);
    settings.value = clean;
    // 主界面（MainGamePanel）据此刷新短期记忆上限等
    panelBus.emit('memory-settings-updated', clean);
  };

  const reset = () => save({ ...DEFAULT_MEMORY_SETTINGS });
  const reload = () => {
    settings.value = readMemorySettings();
  };

  /** 中期 → 长期 的 AI 总结（AIBidirectionalSystem 内自带提示与错误处理） */
  const summarize = () =>
    AIBidirectionalSystem.triggerMemorySummary({
      useRawMode: settings.value.useRawMode,
      useStreaming: settings.value.useStreaming,
    });

  return { settings, save, reset, reload, summarize };
}

/** 把叙事历史导出成小说文本 */
export function narrativeToNovel(history: Array<{ type?: string; content?: string }>, characterName: string, worldName: string): string {
  const lines: string[] = [`《${characterName}修仙录》`, '', `世界：${worldName}`, `导出时间：${new Date().toLocaleString('zh-CN')}`, `总段落数：${history.length}`, '', '='.repeat(40), ''];
  history.forEach((entry, i) => {
    const isPlayer = entry.type === 'user' || entry.type === 'player';
    // [对话引号] 玩家输入那行与正文都跟设置里的口径走，成品里不该出现另一种引号
    const content = normalizeDialogueQuotes(String(entry.content || '').replace(/【.*?】/g, '').trim(), getDialogueQuoteStyle());
    if (!content) return;
    const pair = dialogueQuotePair(getDialogueQuoteStyle());
    lines.push(isPlayer ? `我说：${pair.open}${content}${pair.close}` : content, '');
    if ((i + 1) % 10 === 0) lines.push('', `—— 第 ${Math.floor((i + 1) / 10)} 章 ——`, '');
  });
  return lines.join('\n');
}
