/**
 * 天赋库的落盘层（跨存档）。
 *
 * 与 services/techniqueLibrary 同一套范式，理由也一样：
 *   · 库属于「世界设定」，跨存档共享；删档不清库，AI 造过的天赋不该白费
 *   · 存储走 IndexedDB（`world_talent_library_v1`），不用 localStorage：
 *     内置天赋已有 155 条，加上跑局长出来的，迟早会撞 5MB 配额
 *   · 提示词拼装是同步的，所以启动时先 `ensureTalentLibraryLoaded()` 读进内存，
 *     之后一切读取都走 TRAIT_LIBRARY
 *   · 写入防抖合并，避免每回合都往 IDB 写一次
 *
 * 库里只存 AI 造的条目（id 前缀 trait_ai_）；内置条目来自代码，不进存档。
 */

import { loadFromIndexedDB, saveData } from '@/platform/storage/indexedDBManager';
import {
  restoreTalentDb,
  snapshotAiTraits,
  type StoredAiTrait,
} from '@/shared/constants/talentDb';

const LIB_KEY = 'world_talent_library_v1';
const FLUSH_DELAY_MS = 400;

/**
 * 启动时最多等这么久。
 * 这个 load 是 await 在 Vue 挂载之前的（创角列表要立刻看到库里的全部条目），
 * 万一 IndexedDB 被别的窗口锁住 / 事务迟迟不来，整个应用会卡在空白页上。
 * 库小、正常几十毫秒就回来了，所以超时只是兜底：到点就走，本次会话按内置库跑。
 */
const BOOT_TIMEOUT_MS = 1500;

let loaded = false;
let loading: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** 启动时读一次（幂等；失败不抛，退回只有内置天赋的库，游戏照常跑） */
export async function ensureTalentLibraryLoaded(): Promise<void> {
  if (loaded) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      let timedOut = false;
      const raw = await Promise.race([
        loadFromIndexedDB(LIB_KEY),
        new Promise<null>((resolve) =>
          setTimeout(() => {
            timedOut = true;
            resolve(null);
          }, BOOT_TIMEOUT_MS),
        ),
      ]);
      if (timedOut) {
        console.warn(`[天赋库] 读取超过 ${BOOT_TIMEOUT_MS}ms，本次会话先用内置天赋`);
        return;
      }
      const entries = Array.isArray(raw?.条目) ? raw.条目 : Array.isArray(raw) ? raw : [];
      const count = restoreTalentDb(entries);
      console.log(`【天赋库】已载入 ${count} 条 AI 生成天赋（内置条目来自代码，不占存档）`);
    } catch (e) {
      console.warn('[天赋库] 载入失败，本次会话只用内置天赋:', e instanceof Error ? e.message : e);
    } finally {
      loaded = true;
      loading = null;
    }
  })();
  return loading;
}

/** 立即落盘（关窗前/测试里用） */
export async function flushTalentLibraryNow(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const 条目: StoredAiTrait[] = snapshotAiTraits();
  if (条目.length === 0) return;
  try {
    await saveData(LIB_KEY, { version: 1, 条目 });
  } catch (e) {
    console.warn('[天赋库] 落盘失败（本局内仍然有效，重启后会丢）:', e instanceof Error ? e.message : e);
  }
}

/** 有新天赋入库时调用：合并成一次写盘 */
export function scheduleTalentLibraryFlush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushTalentLibraryNow();
  }, FLUSH_DELAY_MS);
}
