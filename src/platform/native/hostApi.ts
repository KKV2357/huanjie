/**
 * 宿主侧 API 实现
 *
 * 沙箱 iframe 发 RPC 过来，这里负责翻译成项目的真实数据操作。
 * 所有跨层依赖都用 require 动态取，避免 services ←→ stores 的循环 import
 * （与 aiService 里的做法一致）。
 *
 * 写入类 API 全部带安全阀：
 *   - createChatMessages 只能追加、必须有内容、一次最多 5 条
 *   - deleteChatMessages 一次最多 20 条，且不能删最后一条（当前回合）
 *   - setChatMessages 只能改已存在的楼层
 * 理由：一个写错的脚本不该能把存档刷爆，而存档是玩家几百回合的心血。
 */

import type { GameMessage } from '@/schema/game';
import { loadMacroVars, saveMacroVars, renderWithPersistedVars } from '@/engine/prompt/library/presetMacros';
import { applyRegexScripts } from '@/engine/ai/tavern/regexEngine';
import { REGEX_PLACEMENT } from '@/engine/ai/tavern/types';
import { listBooks, loadWorldBook, upsertEntry, getActiveBookId } from '@/engine/rules/world/worldBookService';
import { listPresets } from '@/engine/prompt/library/stPresetLibrary';
import { toast as appToast } from '@/shared/utils/toast';

/** 写入限制 */
const LIMITS = {
  createPerCall: 5,
  deletePerCall: 20,
  contentMaxChars: 200_000,
};

interface RpcHostContext {
  /** 沙箱标识，用于日志归属 */
  sandboxId: string;
  /** 脚本名，用于日志与错误提示 */
  scriptName: string;
}

function getGameStore(): any {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useGameStateStore } = require('@/app/stores/gameStateStore');
  return useGameStateStore();
}

function getHistory(): GameMessage[] {
  const store = getGameStore();
  if (!Array.isArray(store.narrativeHistory)) store.narrativeHistory = [];
  return store.narrativeHistory as GameMessage[];
}

async function persist(): Promise<void> {
  try {
    const store = getGameStore();
    await store.saveGame?.();
  } catch (err) {
    console.warn('[脚本宿主] 存档落盘失败：', err);
  }
}

/** 项目的 GameMessage → 酒馆 Message 形态 */
function toTavernMessage(msg: GameMessage, index: number, names: { userName: string; charName: string }) {
  const isUser = msg.type === 'user' || msg.type === 'player';
  const isSystem = msg.type === 'system';
  return {
    message_id: index,
    name: isUser ? names.userName : isSystem ? 'system' : names.charName,
    role: isUser ? 'user' : isSystem ? 'system' : 'assistant',
    is_user: isUser,
    is_system: isSystem,
    mes: msg.content ?? '',
    send_date: msg.time || '',
    extra: { actionOptions: msg.actionOptions ?? [] },
    is_hidden: false,
  };
}

function currentNames(): { userName: string; charName: string } {
  try {
    const store = getGameStore();
    const st = store.$state ?? store;
    const userName = String(st?.角色?.姓名 || st?.角色?.名字 || '主角');
    const charName = String(st?.系统?.焦点NPC || '旁白');
    return { userName, charName };
  } catch {
    return { userName: '主角', charName: '旁白' };
  }
}

/** 酒馆的 range 写法统一解析成 [start, end]（闭区间，已裁剪到合法范围） */
function parseRange(range: unknown, last: number): [number, number] {
  const norm = (n: number) => (n < 0 ? last + 1 + n : n);
  if (range === undefined || range === null) return [0, last];
  if (typeof range === 'number') {
    const i = norm(range);
    return [i, i];
  }
  if (typeof range === 'string') {
    const m = range.match(/^\s*(-?\d+)\s*(?:-\s*(-?\d+))?\s*$/);
    if (!m) return [0, last];
    const a = norm(Number(m[1]));
    const b = m[2] !== undefined ? norm(Number(m[2])) : a;
    return [Math.min(a, b), Math.max(a, b)];
  }
  if (typeof range === 'object') {
    const obj = range as { start?: number; end?: number };
    const a = obj.start !== undefined ? norm(obj.start) : 0;
    const b = obj.end !== undefined ? norm(obj.end) : last;
    return [Math.min(a, b), Math.max(a, b)];
  }
  return [0, last];
}

function clampText(text: unknown): string {
  const s = typeof text === 'string' ? text : String(text ?? '');
  return s.length > LIMITS.contentMaxChars ? s.slice(0, LIMITS.contentMaxChars) : s;
}

/** 变量作用域：global / chat 共用项目那份宏变量；character 本项目没有对应概念 */
function varsOf(scope: string | undefined): Record<string, string> {
  if (scope === 'character') return {};
  return loadMacroVars();
}

/** 方法分发 */
export async function callHostApi(
  method: string,
  args: unknown[],
  _ctx: RpcHostContext
): Promise<unknown> {
  const [a0, a1] = args;

  switch (method) {
    // ─────────── 读取 ───────────
    case 'getChatMessages': {
      const history = getHistory();
      const last = history.length - 1;
      if (last < 0) return [];
      const [start, end] = parseRange(a0, last);
      const names = currentNames();
      const out: ReturnType<typeof toTavernMessage>[] = [];
      for (let i = Math.max(0, start); i <= Math.min(last, end); i++) {
        out.push(toTavernMessage(history[i], i, names));
      }
      return out;
    }

    case 'getLastMessageId':
      return getHistory().length - 1;

    case 'getChatMessage': {
      const history = getHistory();
      const idx = Number(a0);
      const real = idx < 0 ? history.length + idx : idx;
      if (!Number.isInteger(real) || real < 0 || real >= history.length) return null;
      return toTavernMessage(history[real], real, currentNames());
    }

    // ─────────── 写入 ───────────
    case 'setChatMessages': {
      const list = Array.isArray(a0) ? a0 : [];
      const history = getHistory();
      let changed = 0;
      for (const item of list) {
        const idx = Number((item as any)?.message_id);
        const real = idx < 0 ? history.length + idx : idx;
        if (!Number.isInteger(real) || real < 0 || real >= history.length) continue;
        const mes = (item as any)?.mes;
        if (typeof mes === 'string') {
          history[real].content = clampText(mes);
          changed++;
        }
        const role = (item as any)?.role;
        if (role === 'user' || role === 'system' || role === 'assistant') {
          history[real].type = role === 'user' ? 'user' : role === 'system' ? 'system' : 'ai';
          changed++;
        }
      }
      if (changed) await persist();
      return { changed };
    }

    case 'createChatMessages': {
      const list = (Array.isArray(a0) ? a0 : []).slice(0, LIMITS.createPerCall);
      const history = getHistory();
      let added = 0;
      for (const item of list) {
        const mes = (item as any)?.mes;
        if (typeof mes !== 'string' || !mes.trim()) continue;
        const role = (item as any)?.role;
        history.push({
          type: role === 'user' ? 'user' : role === 'system' ? 'system' : 'ai',
          content: clampText(mes),
          time: String((item as any)?.send_date || new Date().toISOString()),
          actionOptions: [],
        } as GameMessage);
        added++;
      }
      if (added) await persist();
      return { added, note: added === list.length ? undefined : `单次最多追加 ${LIMITS.createPerCall} 条` };
    }

    case 'deleteChatMessages': {
      const ids = (Array.isArray(a0) ? a0 : []).map(Number).filter(Number.isInteger);
      const history = getHistory();
      const last = history.length - 1;
      // 从大到小删，避免索引位移
      const targets = [...new Set(ids)]
        .slice(0, LIMITS.deletePerCall)
        .filter((i) => i >= 0 && i < last) // 不收最后一条
        .sort((x, y) => y - x);
      for (const i of targets) history.splice(i, 1);
      if (targets.length) await persist();
      return { deleted: targets.length, skipped: ids.length - targets.length };
    }

    // ─────────── 变量 ───────────
    case 'getVariables':
      return { ...varsOf((a0 as any)?.type) };

    case 'setVariables': {
      const scope = (a1 as any)?.type;
      if (scope === 'character') return { ok: false, reason: '本项目没有角色作用域变量' };
      const vars = a0 && typeof a0 === 'object' ? (a0 as Record<string, string>) : {};
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(vars)) cleaned[k] = String(v);
      saveMacroVars(cleaned);
      return { ok: true, count: Object.keys(cleaned).length };
    }

    case 'replaceVariables':
    case 'insertOrAssignVariables': {
      const incoming = a0 && typeof a0 === 'object' ? (a0 as Record<string, unknown>) : {};
      const vars = loadMacroVars();
      for (const [k, v] of Object.entries(incoming)) vars[k] = String(v);
      saveMacroVars(vars);
      return { ok: true, count: Object.keys(incoming).length };
    }

    case 'updateVariablesWith': {
      // 沙箱传过来的是「当前变量快照 + 更新后的结果」，宿主只负责落盘
      const next = a0 && typeof a0 === 'object' ? (a0 as Record<string, unknown>) : {};
      const vars: Record<string, string> = {};
      for (const [k, v] of Object.entries(next)) vars[k] = String(v);
      saveMacroVars(vars);
      return { ok: true, count: Object.keys(vars).length };
    }

    case 'deleteVariable': {
      const key = String(a0 ?? '');
      const vars = loadMacroVars();
      const existed = key in vars;
      delete vars[key];
      saveMacroVars(vars);
      return { ok: existed };
    }

    // ─────────── 宏 / 正则 ───────────
    case 'substitudeMacros': {
      const names = currentNames();
      const result = renderWithPersistedVars(String(a0 ?? ''), names);
      return result.text;
    }

    case 'formatAsTavernRegexedString': {
      const placement = a1;
      const map: Record<string, number> = {
        user_input: REGEX_PLACEMENT.USER_INPUT,
        ai_output: REGEX_PLACEMENT.AI_OUTPUT,
        world_info: REGEX_PLACEMENT.WORLD_INFO,
      };
      const p = typeof placement === 'string' ? (map[placement] ?? REGEX_PLACEMENT.AI_OUTPUT) : REGEX_PLACEMENT.AI_OUTPUT;
      return applyRegexScripts(String(a0 ?? ''), p as Parameters<typeof applyRegexScripts>[1], { isMarkdown: true });
    }

    // ─────────── 角色 / 世界书 / 预设 ───────────
    case 'getCharacter': {
      const store = getGameStore();
      const st = store.$state ?? store;
      const role = st?.角色 ?? {};
      return {
        name: String(role.姓名 || role.名字 || '主角'),
        description: String(role.身份 || role.出身 || ''),
        personality: String(role.性格 || ''),
        scenario: String(st?.世界?.世界名称 || ''),
        avatar: 'none',
      };
    }

    case 'getCharacterNames': {
      const store = getGameStore();
      const st = store.$state ?? store;
      const names = new Set<string>();
      names.add(String(st?.系统?.焦点NPC || '').trim());
      const rel = st?.社交?.关系;
      if (rel && typeof rel === 'object') for (const key of Object.keys(rel)) names.add(key);
      names.delete('');
      return [...names];
    }

    case 'getWorldbookNames':
      return listBooks().map((b) => b.name);

    case 'getLorebookEntries': {
      const want = String(a0 ?? '');
      const target = listBooks().find((b) => b.name === want || b.id === want);
      // 非激活书没有「按 id 加载」的接口，这里不做隐式切换（切书是有副作用的状态变更）
      if (!target || target.id !== getActiveBookId()) return [];
      const book = loadWorldBook();
      return (book.entries ?? []).map((e: any) => ({
        uid: e.uid,
        key: e.key ?? [],
        keysecondary: e.keysecondary ?? [],
        comment: e.comment ?? '',
        content: e.content ?? '',
        constant: !!e.constant,
        selective: !!e.selective,
        order: e.order ?? 100,
        position: e.position ?? 0,
        disable: !!e.disable,
        depth: e.depth ?? 4,
        probability: e.probability ?? 100,
      }));
    }

    case 'setLorebookEntries': {
      const incoming = Array.isArray(a0) ? a0 : [];
      let changed = 0;
      for (const item of incoming) {
        const uid = Number((item as any)?.uid);
        if (!Number.isInteger(uid)) continue;
        const book = loadWorldBook();
        const existing = (book.entries ?? []).find((e: any) => e.uid === uid);
        if (!existing) continue;
        upsertEntry({ ...existing, ...(item as any), uid } as never);
        changed++;
      }
      return { changed };
    }

    case 'getPresetNames':
      return listPresets().map((p) => p.name);

    case 'getTavernHelperVersion':
      return '3.0.0';

    // ─────────── 生成 ───────────
    case 'generate':
    case 'generateRaw': {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { aiService } = require('@/engine/ai/aiService');
        const text = await aiService.generateRaw({
          user_input: String(a0 ?? ''),
          should_stream: false,
          usageType: 'text_optimization',
        });
        return typeof text === 'string' ? text : '';
      } catch (err) {
        throw new Error(`生成失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    default:
      throw new Error(`未实现的宿主 API：${method}`);
  }
}

/** 脚本想弹提示时走这里，统一带上脚本名前缀，方便定位是谁弹的 */
export function hostToast(level: 'info' | 'success' | 'warning' | 'error', text: string, scriptName: string): void {
  const prefix = scriptName ? `[${scriptName}] ` : '';
  appToast.info(`${prefix}${text}`);
  if (level === 'error' || level === 'warning') {
    console.warn(`[脚本${level === 'error' ? '错误' : '警告'}]${prefix}${text}`);
  }
}
