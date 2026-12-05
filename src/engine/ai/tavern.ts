// 幻界 by 千夜 | github.com/qianye60 | CC BY-NC-SA 4.0
import { aiService } from '@/engine/ai/aiService';
import { readNsfwModeFromStorage } from '@/engine/prompt/adultContent';
import type { TavernHelper } from '@/schema';

function shouldDebugTavern(): boolean {
  try {
    return localStorage.getItem('dad_debug_tavern') === '1';
  } catch {
    return false;
  }
}

/**
 * 递归向上查找 TavernHelper，兼容多层 iframe 嵌套
 * 最多查找 5 层，防止无限循环
 */
function getNativeTavernHelper(): any | null {
  if (typeof window === 'undefined') return null;

  const debug = shouldDebugTavern();
  if (debug) {
    console.log('[Tavern检测] 开始查找 TavernHelper...');
    console.log('[Tavern检测] 当前window.location:', window.location.href);
  }

  // 先检查当前 window
  if ((window as any).TavernHelper) {
    if (debug) console.log('[Tavern检测] 在当前window找到TavernHelper');
    return (window as any).TavernHelper;
  }

  try {
    // 尝试直接访问 top（最顶层窗口）
    if (debug) console.log('[Tavern检测] 尝试访问window.top...');
    if (window.top && window.top !== window) {
      if (debug) console.log('[Tavern检测] window.top可访问，检查TavernHelper...');
      if ((window.top as any).TavernHelper) {
        if (debug) console.log('[Tavern检测] 在window.top找到TavernHelper');
        return (window.top as any).TavernHelper;
      }
      if (debug) console.log('[Tavern检测] window.top没有TavernHelper');
    }
  } catch (e) {
    if (debug) console.log('[Tavern检测] 访问window.top失败（跨域）:', e);
  }

  // 逐层向上查找，最多 5 层
  let currentWindow: Window = window;
  for (let i = 0; i < 5; i++) {
    try {
      if (currentWindow.parent && currentWindow.parent !== currentWindow) {
        if (debug) console.log(`[Tavern检测] 检查第${i + 1}层parent...`);
        if ((currentWindow.parent as any).TavernHelper) {
          if (debug) console.log(`[Tavern检测] 在第${i + 1}层parent找到TavernHelper`);
          return (currentWindow.parent as any).TavernHelper;
        }
        if (debug) console.log(`[Tavern检测] 第${i + 1}层parent没有TavernHelper，继续向上`);
        currentWindow = currentWindow.parent;
      } else {
        if (debug) console.log(`[Tavern检测] 已到达顶层（第${i + 1}层）`);
        break;
      }
    } catch (e) {
      if (debug) console.log(`[Tavern检测] 访问第${i + 1}层parent失败（跨域）:`, e);
      break;
    }
  }

  if (debug) console.log('[Tavern检测] 未找到TavernHelper');
  return null;
}

/**
 * [幻界] 酒馆环境判定 —— 恒为 false。
 *
 * 需求明确了「取消原酒馆的单模型全流程工作模式」：本项目的每一次调用都必须落到
 * 五个模型槽位（主 / 副 / 向量 / Jev / 生图）里明确指定的那一路，
 * 不允许再出现「检测到酒馆就用酒馆那一个模型跑完所有流程」的分支。
 *
 * 保留这个函数是因为历史代码里还有 160 多处调用点在问「是不是酒馆环境」，
 * 现在它们统一得到 false，走本地多模型分支；后续新增代码不要再依赖它。
 */
export function isTavernEnv(): boolean {
  return false;
}

/**
 * [本地改造] 是否允许露骨内容（决定要不要在提示词里保留 NSFW 数据结构）。
 *
 * 原实现把所有 NSFW 相关提示词（私密信息 / 身体部位开发 / 角色.身体 / NSFW 设置段）
 * 都挂在 `isTavernEnv()` 上剥掉，但桌面便携版永远没有 window.TavernHelper，
 * 于是 `isTavernEnv()` 恒为 false —— 即使玩家在设置里打开了 NSFW 模式，
 * 提示词里的 NSFW 字段仍然被 stripNsfwContent() 删干净，模型写露骨场景时
 * 没有可落的字段，只能淡出或跳过。
 *
 * 现在改为：酒馆环境天然允许；桌面版看设置里的开关（默认开启）。
 */
export function isAdultContentAllowed(): boolean {
  if (isTavernEnv()) return true;
  return readNsfwModeFromStorage();
}

/**
 * 获取酒馆助手（兼容包装器）
 * 现在返回一个兼容的包装器，支持酒馆和自定义API两种模式
 */
export function getTavernHelper(): TavernHelper | null {
  // 返回一个兼容的包装器，内部调用 aiService
  return {
    generate: async (options: any) => {
      return await aiService.generate(options);
    },
    generateRaw: async (options: any) => {
      return await aiService.generateRaw(options);
    },
    getVariables: async (options: any) => {
      // 如果是酒馆模式，调用真实的 TavernHelper
      const nativeHelper = getNativeTavernHelper();
      if (nativeHelper) {
        return await nativeHelper.getVariables(options);
      }
      // 自定义API模式不支持变量系统
      return {};
    },
    insertOrAssignVariables: async (variables: any, options: any) => {
      // 如果是酒馆模式，调用真实的 TavernHelper
      const nativeHelper = getNativeTavernHelper();
      if (nativeHelper) {
        return await nativeHelper.insertOrAssignVariables(variables, options);
      }
      // 自定义API模式不支持变量系统
      return;
    }
  } as TavernHelper;
}

export async function getCurrentCharacterName(): Promise<string | null> {
  const helper = getTavernHelper();
  if (!helper) {
    return null;
  }

  try {
    const vars = await helper.getVariables({ type: 'global' });
    return (vars['persona.name'] as string) || (vars['name'] as string) || null;
  } catch (error) {
    console.warn('[Tavern] 无法获取角色名:', error);
    return null;
  }
}

export async function clearAllCharacterData(): Promise<void> {
  const helper = getTavernHelper();
  if (!helper) {
    console.warn('[Tavern] 酒馆助手不可用，跳过清理');
    return;
  }

  try {
    await helper.insertOrAssignVariables({}, { type: 'global' });
  } catch (error) {
    console.error('[Tavern] 清除酒馆变量失败:', error);
    throw error;
  }

  // 本地记忆索引按存档隔离（见 services/localMemoryIndex.ts），切换存档时无需清理；
  // 删除存档/角色时由 characterStore 删除对应索引。
}
