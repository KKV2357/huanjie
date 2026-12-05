/**
 * 开局方案（Opening Snapshot）—— 把一整套创角选择存下来，下次一键回填。
 *
 * 玩家场景（2026-11-20 提出）：
 *   「对开局的首幕不满意，想快速开始下一次开局，不用重复输入」
 *   —— 首幕写成什么样，只有开局之后才知道。若每重开一次都要把世界、地图、
 *   灵根、出身、八司、身份、词条、伙伴、道号、外貌、性格、开局场景重填一遍，
 *   调一次首幕的成本高到没人愿意调第二次。
 *
 * 与既有「创世神殿预设」（utils/presetManager + StorePreSeting/LoadingPreSeting）的分工：
 *   · 预设：带名字与说明、可长期积累成一套套「人物模板」，载入后**直接开局**
 *   · 开局方案：只服务「马上再来一遍」这一个动作，最后一页一键存、第一页一键取，
 *     取回来**停在预览页**（开局场景就在那一页），改两个字就能重开
 *   两者数据互不干扰：预设进 IndexedDB，方案进 localStorage（都很小，几十 KB 量级）。
 *
 * 去重口径：按「命格签名」判同一套，签名只看世界/地图/灵根/出身/身份/词条/修为/八司，
 * 不含道号、外貌、性格、开局场景 —— 反复微调文案时只更新那条，不会堆出一屏几乎一样的条目。
 */

import type { BirthPlaceSelection } from '@/schema';
import type { CharacterCreationPayload } from '@/app/stores/characterCreationStore';
import type { CreationExtras } from '@/shared/data/creationExtras';

export const OPENING_SNAPSHOT_KEY = 'huanjie_opening_snapshots_v1';
/** 最多留这么多条，超了丢最旧的：这是「快速重开」的临时抽屉，不是资料库 */
export const MAX_OPENING_SNAPSHOTS = 12;

/** 回填所需的一切：payload 是主体，其余三项不在 payload 里 */
export interface OpeningSnapshotData {
  payload: CharacterCreationPayload;
  extras: CreationExtras;
  worldMapId: string;
  birthPlace: BirthPlaceSelection | null;
  useStreamingStart: boolean;
  splitResponseGeneration: boolean;
  /** 正文写完是否停下来给玩家过目；老方案没有这个键，回填时按「开」处理 */
  reviewOpeningText?: boolean;
  /**
   * 名字兜底。自建世界/身份/词条重建后 id 会变，恢复时先按名字找、找不到再按 id，
   * 否则「昨天存的方案，今天打开，世界认不出来」。
   */
  names: {
    world: string;
    talentTier: string;
    origin: string;
    spiritRoot: string;
    talents: string[];
  };
}

export interface OpeningSnapshot {
  id: string;
  /** 展示用标题：道号 · 世界 · 灵根 */
  title: string;
  /** 副标题：身份 · 修为 · 天道点余量 */
  subtitle: string;
  savedAt: number;
  /** 命格签名，用于「同一套只更新不新增」 */
  signature: string;
  data: OpeningSnapshotData;
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

function makeId(): string {
  return `open_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/** 只保留合法条目：坏一条不该让整个抽屉打不开 */
function isSnapshot(v: unknown): v is OpeningSnapshot {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<OpeningSnapshot>;
  return typeof s.id === 'string' && !!s.data && typeof s.data === 'object';
}

export function loadOpeningSnapshots(): OpeningSnapshot[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = s.getItem(OPENING_SNAPSHOT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSnapshot).sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  } catch (e) {
    console.warn('[开局方案] 读取失败，按空抽屉处理:', e);
    return [];
  }
}

function persist(list: OpeningSnapshot[]): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(OPENING_SNAPSHOT_KEY, JSON.stringify(list.slice(0, MAX_OPENING_SNAPSHOTS)));
  } catch (e) {
    console.warn('[开局方案] 写入失败（本机空间可能已满）:', e);
  }
}

/**
 * 命格签名：决定「是不是同一套」。
 * 不含道号/外貌/性格/开局场景——它们正是玩家反复改的那几样。
 */
export function signatureOf(data: OpeningSnapshotData): string {
  const p = data.payload;
  return JSON.stringify([
    data.names.world,
    data.worldMapId,
    data.names.spiritRoot,
    p.五行点数 ?? null,
    data.names.origin,
    data.extras.identity_id,
    [...data.extras.trait_ids].sort(),
    data.extras.companion_id,
    p.realm,
    [p.vitality, p.physique, p.spirituality, p.temperament, p.agility, p.comprehension, p.fortune, p.charm],
  ]);
}

function timeText(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function snapshotTimeText(snap: OpeningSnapshot): string {
  return timeText(snap.savedAt);
}

export interface SaveSnapshotResult {
  snapshot: OpeningSnapshot;
  /** true = 覆盖了同一套命格的旧条目，false = 新增 */
  replaced: boolean;
}

/**
 * 保存（或更新）一条方案。同一套命格重复保存只更新时间与文案，不新增条目。
 * title/subtitle 由调用方按 store 现状生成——这里不碰 store，避免循环依赖。
 */
export function saveOpeningSnapshot(input: {
  data: OpeningSnapshotData;
  title: string;
  subtitle: string;
}): SaveSnapshotResult {
  const list = loadOpeningSnapshots();
  const signature = signatureOf(input.data);
  const existingIndex = list.findIndex(s => s.signature === signature);

  const snapshot: OpeningSnapshot = {
    id: existingIndex >= 0 ? list[existingIndex].id : makeId(),
    title: input.title,
    subtitle: input.subtitle,
    savedAt: Date.now(),
    signature,
    data: input.data,
  };

  const next = existingIndex >= 0
    ? list.map((s, i) => (i === existingIndex ? snapshot : s))
    : [snapshot, ...list];

  persist(next);
  return { snapshot, replaced: existingIndex >= 0 };
}

export function deleteOpeningSnapshot(id: string): OpeningSnapshot[] {
  const next = loadOpeningSnapshots().filter(s => s.id !== id);
  persist(next);
  return next;
}

/** 给「第一页」用的摘要：世界 · 灵根 · 身份，一行认出来 */
export function snapshotSummary(snap: OpeningSnapshot): string {
  const parts = [
    snap.data.names.spiritRoot || '随机灵根',
    snap.subtitle,
  ].filter(Boolean);
  return parts.join(' · ');
}
