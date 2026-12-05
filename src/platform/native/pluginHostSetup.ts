/**
 * 插件宿主装配（唯一允许 import store 的脚本宿主模块）
 *
 * 为什么单独一个文件：
 *   `scriptRuntime` 被 aiService 的调用链间接依赖，如果它直接 import store，
 *   就会形成 scriptRuntime → store → aiService → scriptRuntime 的循环。
 *   所以运行时只留一个「上下文提供者」的槽，真正的快照在这里组装，
 *   再由 App 启动时调用 installPluginHost() 注册进去。
 */

import { setPluginContextProvider, readExtensionSettings, syncPluginContext } from '@/platform/native/scriptRuntime';
import type { PluginContextSnapshot } from '@/platform/native/types';
import { useCharacterStore } from '@/app/stores/characterStore';
import { useGameStateStore } from '@/app/stores/gameStateStore';

/**
 * 上下文镜像最多带多少条聊天记录。
 *
 * 为什么要截断：这份快照每次对话推进都要重建一次，并且要经过 postMessage 的
 * **结构化克隆**送进沙箱。上千回合的存档整段推过去，等于每回合复制几十万字，
 * 而且大多数插件只会看最近几条。240 条对「读上下文做判断」的插件足够。
 */
const MIRROR_CHAT_LIMIT = 240;

/** 把本项目的状态翻译成酒馆脚本认识的样子 */
function buildSnapshot(): PluginContextSnapshot {
  const gameState = useGameStateStore();
  const characterStore = useCharacterStore();

  const profile = characterStore.activeCharacterProfile as unknown as Record<string, unknown> | null;
  const characterName = String((profile?.名字 as string) || '').trim() || '未知角色';
  const playerName = String((profile?.姓名 as string) || '').trim() || '你';

  const history = gameState.narrativeHistory || [];
  // 只映射尾部窗口：message_id 仍然用真实下标，插件按 id 定位不会错位
  const start = Math.max(0, history.length - MIRROR_CHAT_LIMIT);
  const chat = history.slice(start).map((msg, offset) => {
    const index = start + offset;
    const isUser = msg.type === 'user' || msg.type === 'player';
    const isSystem = msg.type === 'system';
    // [B-12] 角色口径与 RPC 路径（hostApi.toTavernMessage）统一：AI 楼层是 assistant，
    // 只有真正的 system 楼层才是 system。以前这里一律给 system，
    // 插件从上下文镜像看到的对话和从 getChatMessages 拿到的不是同一份东西。
    return {
      message_id: index,
      name: isUser ? playerName : isSystem ? 'system' : characterName,
      role: isUser ? 'user' : isSystem ? 'system' : 'assistant',
      is_user: isUser,
      is_system: isSystem,
      mes: msg.content || '',
      send_date: msg.time || '',
      extra: {}
    };
  });

  return {
    chat,
    characters: profile
      ? [
          {
            name: characterName,
            description: String(profile.描述 || ''),
            personality: String(profile.性格 || ''),
            scenario: '',
            first_mes: '',
            avatar: 'none',
            data: profile
          }
        ]
      : [],
    characterId: 0,
    name1: playerName,
    name2: characterName,
    chatMetadata: {
      // 酒馆脚本常用 chatMetadata 存「本局临时状态」
      回合数: history.length,
      场景: '',
      // 明确告知镜像被窗口化，避免插件把「只看到 240 条」误判成「剧情就这么短」
      镜像条数: chat.length,
      镜像已截断: history.length > chat.length
    },
    extensionSettings: readExtensionSettings(),
    requestHeaders: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream'
    },
    preset: {}
  };
}

let installed = false;

/** 启动时调用一次；重复调用无副作用 */
export function installPluginHost(): void {
  if (installed) return;
  installed = true;
  setPluginContextProvider(buildSnapshot);
}

/** 对话推进、切换角色后手动刷一次镜像 */
export function refreshPluginContext(): void {
  syncPluginContext();
}
