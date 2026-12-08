/**
 * 账号与云存档 —— 幻界
 *
 * 规则（与 cloudflare-share 服务端对应）：
 * - 注册只需账号（1–18 字符）+ 密码（1–18 字符），注册成功即自动登录并拿到 token；
 * - 登录时服务端比对账号与密码散列，通过即发 token；
 * - token 存本地，长期免登录；云存档与创意共享上报都用它标识「同一个人」；
 * - 云同步开关、创意共享开关都挂在账号上：未登录时引导到设置页登录。
 */
import { computed, ref } from 'vue';
import { httpRequest } from '@/platform/http/channel';

const BASE = 'https://huanjie-share.huanjie.workers.dev';

const KEY_ACCOUNT = 'huanjie_account';
const KEY_TOKEN = 'huanjie_account_token';
const KEY_CLOUD_SYNC = 'huanjie_cloud_sync';

export const ACCOUNT_ASCII_MIN = 6;
export const ACCOUNT_HAN_MIN = 2;
export const ACCOUNT_MAX = 18;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 18;

/** 三份合计 18 MB（按 UTF-8 字节），客户端留一点余量；单份不单独限 */
const CLOUD_SIZE_WARN = 17.5 * 1024 * 1024;
export const CLOUD_TOTAL_MB = 18;

// =======================================================================
// 状态（模块级单例：整个应用共享登录态）
// =======================================================================

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function write(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // 隐私模式：本次会话内有效即可
  }
}

const account = ref(read(KEY_ACCOUNT));
const token = ref(read(KEY_TOKEN));
const cloudSync = ref(read(KEY_CLOUD_SYNC) === '1');

const isLoggedIn = computed(() => !!account.value && !!token.value);

function setSession(nextAccount: string, nextToken: string): void {
  account.value = nextAccount;
  token.value = nextToken;
  write(KEY_ACCOUNT, nextAccount);
  write(KEY_TOKEN, nextToken);
}

function clearSession(): void {
  account.value = '';
  token.value = '';
  cloudSync.value = false;
  write(KEY_ACCOUNT, '');
  write(KEY_TOKEN, '');
  write(KEY_CLOUD_SYNC, '');
}

// =======================================================================
// 账号接口
// =======================================================================

interface ApiResult {
  ok: boolean;
  error?: string;
  account?: string;
  token?: string;
}

async function postJson(path: string, body: unknown, withAuth = false): Promise<ApiResult> {
  const res = await httpRequest({
    url: `${BASE}${path}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(withAuth && token.value ? { Authorization: `Bearer ${token.value}` } : {}),
    },
    body: JSON.stringify(body),
    timeoutMs: 20000,
  });
  if (!res.ok && !res.status) {
    return { ok: false, error: '连不上服务器，请确认网络（需要能访问 workers.dev）' };
  }
  try {
    return JSON.parse(res.text) as ApiResult;
  } catch {
    return { ok: false, error: `服务器返回异常（HTTP ${res.status}）` };
  }
}

/** 汉字 + 英文字母 + 数字 */
const ACCOUNT_CHARSET = /^[\u4e00-\u9fa5A-Za-z0-9]+$/;
/** 历史宽字符集：登录老账号时放行 */
const ACCOUNT_LEGACY_CHARSET = /^[\p{L}\p{N}_\-.]+$/u;

/**
 * 校验账号
 * strict = 注册（新规则）；legacy = 登录（放行历史账号，避免老玩家进不来）
 */
function checkAccount(raw: string, strict: boolean): string | null {
  const a = raw.trim();
  if (!a) return '请输入账号';
  if (a.length > ACCOUNT_MAX) return `账号最长 ${ACCOUNT_MAX} 位`;
  if (!ACCOUNT_CHARSET.test(a)) {
    if (!strict && ACCOUNT_LEGACY_CHARSET.test(a)) return null;
    return '账号只能用中文、英文字母和数字';
  }
  if (!strict) return null;
  const hanCount = (a.match(/[\u4e00-\u9fa5]/g) || []).length;
  if (hanCount > 0) return hanCount >= ACCOUNT_HAN_MIN ? null : `中文账号至少 ${ACCOUNT_HAN_MIN} 个汉字`;
  return a.length >= ACCOUNT_ASCII_MIN ? null : `英文或数字账号至少 ${ACCOUNT_ASCII_MIN} 位`;
}

function checkPassword(raw: string, strict: boolean): string | null {
  if (!raw) return '请输入密码';
  if (raw.length > PASSWORD_MAX) return `密码最长 ${PASSWORD_MAX} 位`;
  if (!strict) return null;
  if (raw.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`;
  return /^[A-Za-z0-9]+$/.test(raw) ? null : '密码只能用英文字母和数字';
}

function validateCredentials(rawAccount: string, rawPassword: string, strict = true): string | null {
  return checkAccount(rawAccount, strict) ?? checkPassword(rawPassword, strict);
}

async function register(rawAccount: string, rawPassword: string): Promise<ApiResult> {
  const invalid = validateCredentials(rawAccount, rawPassword, true);
  if (invalid) return { ok: false, error: invalid };
  const r = await postJson('/api/account/register', { account: rawAccount.trim(), password: rawPassword });
  if (r.ok && r.account && r.token) setSession(r.account, r.token);
  return r;
}

async function login(rawAccount: string, rawPassword: string): Promise<ApiResult> {
  const invalid = validateCredentials(rawAccount, rawPassword, false);
  if (invalid) return { ok: false, error: invalid };
  const r = await postJson('/api/account/login', { account: rawAccount.trim(), password: rawPassword });
  if (r.ok && r.account && r.token) setSession(r.account, r.token);
  return r;
}

async function logout(): Promise<void> {
  try {
    await postJson('/api/account/logout', {}, true);
  } catch {
    // 服务端删不掉也无所谓，本地清掉即可
  }
  clearSession();
}

/** 退出所有设备：撤销该账号全部 token，本地也立即掉线 */
async function logoutAll(): Promise<{ ok: boolean; error?: string; revoked?: number }> {
  if (!isLoggedIn.value) return { ok: false, error: '尚未登录' };
  const r = await authedJson<{ ok: boolean; error?: string; revoked?: number }>(
    '/api/account/logout-all',
    'POST',
    '{}',
    30000,
  );
  clearSession();
  return r;
}

// =======================================================================
// 云存档
// =======================================================================

export interface CloudPayload {
  characterId: string;
  characterName?: string;
  saves: unknown[];
  exportedAt: string;
}

/** 云端最多保存几份快照（与服务端 CLOUD_SLOTS 保持一致） */
export const CLOUD_SLOTS = 3;

export interface CloudItemMeta {
  id: string;
  updatedAt: number;
  label: string;
  size: number;
  characterName: string;
  saveCount: number;
}

const NET_DOWN = '连不上服务器，请确认网络（需要能访问 workers.dev）';

/** 统一带上 Bearer 的请求，返回解析后的 JSON（解析失败给兜底错误） */
async function authedJson<T>(
  path: string,
  method: 'GET' | 'POST' | 'DELETE',
  body?: string,
  timeoutMs = 60000,
): Promise<T | { ok: false; error: string }> {
  if (!isLoggedIn.value) return { ok: false, error: '尚未登录' };
  const headers: Record<string, string> = { Authorization: `Bearer ${token.value}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await httpRequest({ url: `${BASE}${path}`, method, headers, body, timeoutMs });
  if (!res.status) return { ok: false, error: NET_DOWN };
  // token 被撤销（管理员重置密码 / 服务端清理）时，本地立即掉线，别让玩家卡在「已登录但一直 unauthorized」
  if (res.status === 401) {
    clearSession();
    return { ok: false, error: '登录已失效，请重新登录' };
  }
  try {
    return JSON.parse(res.text) as T;
  } catch {
    return { ok: false, error: `服务器返回异常（HTTP ${res.status}）` };
  }
}

export interface CloudPushResult {
  ok: boolean;
  error?: string;
  /** CLOUD_LIMIT = 份数满 3；CLOUD_TOTAL = 三份总量超限 */
  code?: 'CLOUD_LIMIT' | 'CLOUD_TOTAL';
  limit?: number;
  count?: number;
  id?: string;
  updatedAt?: number;
  size?: number;
  usedBytes?: number;
  limitBytes?: number;
  thisBytes?: number;
}

export async function pushCloud(payload: CloudPayload, label = ''): Promise<CloudPushResult> {
  if (!isLoggedIn.value) return { ok: false, error: '尚未登录' };
  const body = JSON.stringify({ payload, label });
  // 按 UTF-8 字节算（中文一字三字节），和服务端判定口径一致
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > CLOUD_SIZE_WARN) {
    return { ok: false, error: `这份存档约 ${(bytes / 1024 / 1024).toFixed(1)} MB，超过云端 ${CLOUD_TOTAL_MB} MB 上限` };
  }
  return authedJson<CloudPushResult>('/api/cloud/push', 'POST', body);
}

/** 云端存档列表（只含元信息） */
export interface CloudListResult {
  ok: boolean;
  error?: string;
  limit?: number;
  count?: number;
  items?: CloudItemMeta[];
}

export async function listCloud(): Promise<CloudListResult> {
  return authedJson<CloudListResult>('/api/cloud/pull', 'GET', undefined, 30000);
}

/** 取某一份云存档的完整内容（含 payload 正文） */
export interface CloudItemResult {
  ok: boolean;
  error?: string;
  data?: { id: string; updatedAt: number; label: string; size: number; payload: CloudPayload };
}

export async function getCloudItem(id: string): Promise<CloudItemResult> {
  return authedJson<CloudItemResult>(`/api/cloud/item/${encodeURIComponent(id)}`, 'GET');
}

export async function deleteCloudItem(id: string): Promise<{ ok: boolean; error?: string; count?: number }> {
  return authedJson<{ ok: boolean; error?: string; count?: number }>(
    `/api/cloud/item/${encodeURIComponent(id)}`,
    'DELETE',
    undefined,
    30000,
  );
}

function setCloudSync(next: boolean): void {
  cloudSync.value = next;
  write(KEY_CLOUD_SYNC, next ? '1' : '0');
}

// =======================================================================
// 对外 composable
// =======================================================================

export function useCloudAccount() {
  return {
    account,
    token,
    isLoggedIn,
    cloudSync,
    register,
    login,
    logout,
    logoutAll,
    setCloudSync,
    pushCloud,
    listCloud,
    getCloudItem,
    deleteCloudItem,
  };
}

/** 供非组件上下文取 token（创意共享上报用） */
export function getAccountToken(): string {
  return token.value;
}

/** 供非组件上下文取账号名（创意共享署名 / 识别用） */
export function getAccountName(): string {
  return account.value;
}
