/**
 * 脚本库存储
 *
 * 存的形态参考酒馆助手的脚本库条目：{ type, enabled, name, id, content, info, button }。
 * 本模块只做「存取 + 导入解析」，不负责执行 —— 执行在 scriptSandbox。
 */

import type { HostedScript } from '@/platform/native/types';

const STORE_KEY = 'huanjie_script_library_v1';

const genId = (): string => `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function loadScripts(): HostedScript[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((s): s is HostedScript =>
      !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.content === 'string'
    );
  } catch (err) {
    console.warn('[脚本库] 读取失败：', err);
    return [];
  }
}

export function saveScripts(list: HostedScript[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn('[脚本库] 保存失败（可能超配额）：', err);
  }
}

/** 单条脚本的体积上限，防止一条脚本把 localStorage 撑爆 */
export const SCRIPT_MAX_BYTES = 2 * 1024 * 1024;

function byteLength(text: string): number {
  try {
    return new Blob([text]).size;
  } catch {
    return text.length * 2;
  }
}

export interface ImportResult {
  ok: boolean;
  imported: HostedScript[];
  failed: Array<{ name: string; reason: string }>;
  message: string;
}

/**
 * 从任意形态导入：
 *   - 酒馆脚本库导出的单条 JSON（含 content 字段）
 *   - 脚本数组
 *   - 纯 JS 文本（当作一条新脚本）
 */
export function importFromText(text: string, fileNameHint = ''): ImportResult {
  const trimmed = String(text || '').trim();
  const failed: ImportResult['failed'] = [];
  const imported: HostedScript[] = [];

  if (!trimmed) {
    return { ok: false, imported, failed, message: '内容为空。' };
  }

  if (byteLength(trimmed) > SCRIPT_MAX_BYTES * 4) {
    return { ok: false, imported, failed, message: '文件过大（超过 8MB），脚本库不适合存这么大的东西。' };
  }

  const push = (raw: any, fallbackName: string) => {
    const content = typeof raw?.content === 'string' ? raw.content : typeof raw === 'string' ? raw : '';
    const name = String(raw?.name || raw?.scriptName || fallbackName || '未命名脚本').trim();
    if (!content.trim()) {
      failed.push({ name, reason: '没有 content 字段' });
      return;
    }
    if (byteLength(content) > SCRIPT_MAX_BYTES) {
      failed.push({ name, reason: `脚本超过 ${Math.round(SCRIPT_MAX_BYTES / 1024)}KB 上限` });
      return;
    }
    imported.push({
      id: typeof raw?.id === 'string' && raw.id ? raw.id : genId(),
      name,
      info: String(raw?.info || ''),
      content,
      origin: typeof raw?.content === 'string' ? 'tavern-script' : 'pasted',
      enabled: raw?.enabled !== false,
      importedAt: new Date().toISOString(),
      raw: typeof raw === 'string' ? undefined : raw,
    });
  };

  let parsed: unknown
  let isJson = false
  try {
    parsed = JSON.parse(trimmed)
    isJson = true
  } catch {
    isJson = false
  }

  if (isJson) {
    const anyParsed = parsed as any;
    if (Array.isArray(anyParsed)) {
      anyParsed.forEach((item, i) => push(item, `${fileNameHint || '脚本'} ${i + 1}`));
    } else if (anyParsed && typeof anyParsed === 'object') {
      // 酒馆助手的「全量导出」可能裹一层
      const inner = anyParsed.scripts ?? anyParsed.data;
      if (Array.isArray(inner)) {
        inner.forEach((item, i) => push(item, `${fileNameHint || '脚本'} ${i + 1}`));
      } else {
        push(anyParsed, fileNameHint);
      }
    } else {
      failed.push({ name: fileNameHint || '未命名', reason: 'JSON 结构无法识别' });
    }
  } else {
    // 纯 JS 文本
    push(trimmed, fileNameHint || '粘贴的脚本');
  }

  if (!imported.length && !failed.length) {
    return { ok: false, imported, failed, message: '没有识别到脚本。' };
  }

  // 同 id 覆盖，避免反复导入出现重复项
  const existing = loadScripts();
  const merged = [...existing];
  for (const script of imported) {
    const idx = merged.findIndex((s) => s.id === script.id);
    if (idx >= 0) merged[idx] = script;
    else merged.push(script);
  }
  saveScripts(merged);

  const parts = [`导入 ${imported.length} 条`];
  if (failed.length) parts.push(`跳过 ${failed.length} 条`);
  return {
    ok: imported.length > 0,
    imported,
    failed,
    message: parts.join('，') + '。',
  };
}

export function addScript(script: Omit<HostedScript, 'id' | 'importedAt'>): HostedScript {
  const item: HostedScript = { ...script, id: genId(), importedAt: new Date().toISOString() };
  saveScripts([...loadScripts(), item]);
  return item;
}

export function updateScript(id: string, patch: Partial<HostedScript>): HostedScript[] {
  const list = loadScripts().map((s) => (s.id === id ? { ...s, ...patch } : s));
  saveScripts(list);
  return list;
}

export function removeScript(id: string): HostedScript[] {
  const list = loadScripts().filter((s) => s.id !== id);
  saveScripts(list);
  return list;
}

export function setScriptEnabled(id: string, enabled: boolean): HostedScript[] {
  return updateScript(id, { enabled });
}

/** 导出单条为酒馆可读结构（有原始 JSON 时原样写回） */
export function exportScriptJson(script: HostedScript): string {
  if (script.raw && typeof script.raw === 'object') {
    return JSON.stringify(
      { ...(script.raw as Record<string, unknown>), enabled: script.enabled, content: script.content },
      null,
      2
    );
  }
  return JSON.stringify(
    {
      type: 'script',
      enabled: script.enabled,
      name: script.name,
      id: script.id,
      content: script.content,
      info: script.info,
    },
    null,
    2
  );
}

/** 供 UI 排序用：启用的排前面 */
export function sortScripts(list: HostedScript[]): HostedScript[] {
  return [...list].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh');
  });
}
