/**
 * 创意共享 —— 加入后把玩家自建的世界 / 出身 / 词条 / 伙伴
 * 在后台静默上传到开发者的收集服务（Cloudflare Worker）。
 *
 * 设计要点：
 * - **需要登录**：账号即身份标识，服务端按 token 认账号（同账号 = 同一玩家）。
 * - **触发时机**：用户每进入一次创意共享界面收集一次（不监听编辑动作，不轮询）。
 * - **hash 去重**：各类内容算指纹存本地，与上次上传相同则不发请求，绝不重复上传。
 * - **白名单序列化**：每种内容只挑字段组装新对象上传，物理上不可能带出
 *   API 密钥、账号配置、存档进度。
 * - **一次同意持续生效**：同意状态落在 localStorage，之后进入本页不再弹确认。
 * - 上传走 platform/http 三级通道（桌面桥 → Capacitor → fetch），与 API 管理一致。
 */
import { ref } from 'vue';
import { httpRequest } from '@/platform/http/channel';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { getAccountToken, getAccountName } from '@/app/composables/useCloudAccount';
import { DEFAULT_WORLDS } from '@/shared/data/creationData';
import { listCustomIdentities, listAiTraits, CUSTOM_COMPANION_ID } from '@/shared/data/creationExtras';
import type { World } from '@/schema';

// =======================================================================
// 常量与本地存储键
// =======================================================================

/** 收集服务地址（Cloudflare Worker，见 cloudflare-share 项目 README） */
const SHARE_BASE = 'https://huanjie-share.huanjie.workers.dev';
const SHARE_ENDPOINT = `${SHARE_BASE}/api/collect`;

const KEY_CONSENT = 'huanjie_share_consent';
const KEY_HASHES = 'huanjie_share_hashes';

/** 触发后防抖毫秒数；失败后重试冷却 */
const RETRY_COOLDOWN_MS = 5 * 60 * 1000;

export type ShareConsent = 'none' | 'agreed';
export type ShareType = 'worldPack' | 'originSet' | 'entrySet' | 'companion';

/** 服务端白名单类型（与 cloudflare-share/src/index.ts 的 TYPES 一致） */
const SHARE_TYPES: ShareType[] = ['worldPack', 'originSet', 'entrySet', 'companion'];

// =======================================================================
// 本地持久化小工具
// =======================================================================

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 存储满 / 隐私模式：静默失败，不影响游戏
  }
}

/** FNV-1a 32 位：只用来做「内容变没变」的去重，不追求抗碰撞 */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// =======================================================================
// 白名单序列化：只挑字段，物理排除 API 密钥 / 账号 / 存档
// =======================================================================

const DEFAULT_WORLD_NAMES = new Set(
  (DEFAULT_WORLDS as ReadonlyArray<World>).map((w) => w.name),
);

interface ShareWorld {
  name: string;
  era: string | null;
  genre: string;
  description: string | null;
}

function serializeWorldPack(): ShareWorld[] {
  const store = useCharacterCreationStore();
  return store.creationData.worlds
    .filter((w) => !DEFAULT_WORLD_NAMES.has(w.name))
    .map((w) => ({ name: w.name, era: w.era ?? null, genre: w.genre ?? '修仙', description: w.description ?? null }));
}

interface ShareIdentity {
  name: string;
  category: string;
  point_adjustment: number;
  description: string;
  genre: string;
}

function serializeOriginSet(): ShareIdentity[] {
  return listCustomIdentities().map((i) => ({
    name: i.name,
    category: i.category,
    point_adjustment: i.point_adjustment,
    description: i.description,
    genre: i.genre,
  }));
}

interface ShareTrait {
  name: string;
  tier: string;
  cost: number;
  description: string;
  bonuses: string[];
  genre: string;
}

function serializeEntrySet(): ShareTrait[] {
  return listAiTraits().map((t) => ({
    name: t.name,
    tier: t.tier,
    cost: t.cost,
    description: t.description,
    bonuses: [...t.bonuses],
    genre: t.genre,
  }));
}

interface ShareCompanion {
  name: string;
  identity: string;
  realm: string;
  background: string;
}

/** 只在玩家选了「自定义伙伴」且有内容时才收；统一返回数组，与其他类型对齐 */
function serializeCompanion(): ShareCompanion[] {
  const store = useCharacterCreationStore();
  const extras = store.characterExtras;
  if (extras.companion_id !== CUSTOM_COMPANION_ID) return [];
  const c = extras.custom_companion;
  const name = c?.name?.trim() ?? '';
  if (!name) return [];
  return [{ name, identity: c.identity ?? '', realm: c.realm ?? '', background: c.background ?? '' }];
}

const SERIALIZERS: Record<ShareType, () => unknown> = {
  worldPack: serializeWorldPack,
  originSet: serializeOriginSet,
  entrySet: serializeEntrySet,
  companion: serializeCompanion,
};

// =======================================================================
// 模块级状态（单例：整个应用共享一份同意状态）
// =======================================================================

function loadConsent(): ShareConsent {
  return localStorage.getItem(KEY_CONSENT) === 'agreed' ? 'agreed' : 'none';
}

const consent = ref<ShareConsent>(loadConsent());

let lastHashes: Partial<Record<ShareType, string>> = (() => {
  try {
    const raw = localStorage.getItem(KEY_HASHES);
    return raw ? (JSON.parse(raw) as Partial<Record<ShareType, string>>) : {};
  } catch {
    return {};
  }
})();
const failUntil: Partial<Record<ShareType, number>> = {};

/** 取当前角色名当匿名署名（拿不到就不带） */
function currentNickname(): string | undefined {
  try {
    const cs = useCharacterStore();
    const profile = cs.activeCharacterProfile as unknown as { name?: string } | null;
    const name = profile?.name?.trim();
    return name || undefined;
  } catch {
    return undefined;
  }
}

async function uploadType(type: ShareType, payload: unknown): Promise<void> {
  // 账号即身份：服务端按 Bearer token 认定账号，同账号的多次上传即同一玩家
  const token = getAccountToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const bodyText = JSON.stringify({ type, data: payload, nickname: currentNickname(), account: getAccountName() || undefined });
  const res = await httpRequest({
    url: SHARE_ENDPOINT,
    method: 'POST',
    headers,
    body: bodyText,
    timeoutMs: 20000,
  });
  if (!res.ok || res.status !== 200) {
    throw new Error(`HTTP ${res.status} ${res.error ?? res.text.slice(0, 120)}`);
  }
  const parsed = JSON.parse(res.text) as { ok?: boolean; error?: string };
  if (!parsed.ok) throw new Error(parsed.error ?? '服务端拒绝');
  lastHashes[type] = fnv1a(JSON.stringify(payload));
  writeJson(KEY_HASHES, lastHashes);
}

/**
 * 扫一遍三类内容：与上次上传的 hash 对比，有变化才上传。
 * 任何一类失败不影响其他类；失败后 5 分钟内不重试同一类。
 *
 * 注意这里只是「省请求」的第一层：hash 存在本机 localStorage，
 * 换设备 / 清缓存 / 双开都会漏。真正防重复的是服务端按内容指纹查重，
 * 重复上传会直接返回原 id。加锁与 30 秒节流只为避免同一次进入连发两轮。
 */
let syncing = false;
let lastSyncAt = 0;
const SYNC_THROTTLE_MS = 30 * 1000;

async function syncNow(): Promise<void> {
  if (consent.value !== 'agreed') return;
  // 账号即身份：未登录不上报（同意门在页面上会先引导去登录）
  if (!getAccountToken()) return;
  if (syncing) return;
  if (Date.now() - lastSyncAt < SYNC_THROTTLE_MS) return;
  syncing = true;
  lastSyncAt = Date.now();
  try {
    for (const type of SHARE_TYPES) {
      if ((failUntil[type] ?? 0) > Date.now()) continue;
      let payload: unknown;
      try {
        payload = SERIALIZERS[type]();
      } catch (e) {
        console.warn(`[创意共享] ${type} 序列化失败:`, e);
        continue;
      }
      const hash = fnv1a(JSON.stringify(payload));
      if (hash === lastHashes[type]) continue;
      if (!Array.isArray(payload) || payload.length === 0) {
        // 没有自定义内容（或已删空）：记住 hash，避免空包反复发
        lastHashes[type] = hash;
        writeJson(KEY_HASHES, lastHashes);
        continue;
      }
      try {
        await uploadType(type, payload);
      } catch (e) {
        console.warn(`[创意共享] ${type} 上传失败:`, e);
        failUntil[type] = Date.now() + RETRY_COOLDOWN_MS;
      }
    }
  } finally {
    syncing = false;
  }
}

/**
 * 触发一次收集上传（幂等）：用户每进入一次创意共享界面调用一次。
 * 内部按 hash 去重 —— 各类内容算指纹存本地，与上次上传相同则跳过，
 * 不会重复上传；失败后 5 分钟内不重试同一类。
 */
export function triggerShareSync(): void {
  void syncNow();
}

// =======================================================================
// 对外 API
// =======================================================================

// =======================================================================
// 共享库：拉取管理员批准过的内容（公开接口，无需 Token）
// =======================================================================

export interface ShareListItem {
  id: string;
  nickname: string;
  /** 上传者账号（同账号即同一玩家；匿名上传为空） */
  account: string;
  size: number;
}

export interface ShareItemData {
  type: ShareType;
  nickname: string;
  size: number;
  data: unknown;
}

export async function fetchShareList(type: ShareType): Promise<ShareListItem[]> {
  const res = await httpRequest({ url: `${SHARE_BASE}/api/share/list?type=${encodeURIComponent(type)}`, timeoutMs: 20000 });
  if (!res.ok || res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const parsed = JSON.parse(res.text) as { ok?: boolean; error?: string; items?: ShareListItem[] };
  if (!parsed.ok) throw new Error(parsed.error ?? '请求失败');
  return parsed.items ?? [];
}

export async function fetchShareItem(id: string): Promise<ShareItemData> {
  const res = await httpRequest({ url: `${SHARE_BASE}/api/share/item/${encodeURIComponent(id)}`, timeoutMs: 20000 });
  if (!res.ok || res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const parsed = JSON.parse(res.text) as { ok?: boolean; data?: ShareItemData };
  if (!parsed.ok || !parsed.data) throw new Error('内容不存在或已下架');
  return parsed.data;
}

// =======================================================================
// 卡片摘要 / 预览行：实现在 shared/utils/shareSummary.ts（纯函数，可测）
// =======================================================================

export { summarizeShare, summarizeEntry, previewRows } from '@/shared/utils/shareSummary';
export type { ShareSummary, PreviewRow } from '@/shared/utils/shareSummary';
export function useCreativeShare() {
  return {
    consent,
    /** 同意：一次确认，持续生效，立即收集一次（调用方需先确认已登录） */
    agree() {
      consent.value = 'agreed';
      localStorage.setItem(KEY_CONSENT, 'agreed');
      triggerShareSync();
    },
    /** 退出计划：清除同意与去重记录，下次进入重新弹确认 */
    leave() {
      consent.value = 'none';
      localStorage.removeItem(KEY_CONSENT);
      localStorage.removeItem(KEY_HASHES);
      lastHashes = {};
      for (const type of SHARE_TYPES) delete failUntil[type];
    },
  };
}
