/**
 * 世界地图数据：当前世界 / 境界分层地图集、境界 Tab、读写当前地图、玩家与 NPC 坐标解析。
 * 渲染引擎 utils/gameMapManager 不在这里，页面只负责把数据喂给它。
 */
import { computed, ref, watch } from 'vue';
import type { WorldInfo } from '@/schema/game';
import type { GameCoordinates } from '@/schema/gameMap';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { toast } from '@/shared/utils/toast';
import { npcDisplayName } from '@/engine/rules/npc/npcReveal';

export const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

/** 位置路径分隔：· - — → > ＞ / */
export const parseLocationPath = (desc: string): string[] =>
  String(desc || '').split(/[·\-—→>＞/]/).map((s) => s.trim()).filter(Boolean);

/** 地名匹配用的归一化：去掉分隔符/标点/空白，避免「二楼摄影棚」把地点名挡在外面 */
const normName = (v: unknown): string =>
  String(v ?? '')
    .trim()
    .replace(/[\s·・\-—→>＞/\\,，。、"'《》「」（）()]/g, '')
    .toLowerCase();

const locCoords = (loc: any): GameCoordinates | null => {
  const x = num(loc?.坐标?.x ?? loc?.x ?? loc?.coordinates?.x);
  const y = num(loc?.坐标?.y ?? loc?.y ?? loc?.coordinates?.y);
  return x !== null && y !== null ? { x, y } : null;
};

const centroid = (continent: any): GameCoordinates | null => {
  const b: { x: number; y: number }[] = continent?.大洲边界 ?? continent?.continent_bounds ?? [];
  if (!b.length) return null;
  const x = b.reduce((s, p) => s + (p.x ?? 0), 0) / b.length;
  const y = b.reduce((s, p) => s + (p.y ?? 0), 0) / b.length;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
};

// 境界 Tab 在页面间共享（地图页 / 未收录面板 / 生成都要知道当前是哪张图）
const activeRealmTab = ref('');

export function useWorldMapData() {
  const gs = useGameStateStore();

  const realmMapEnabled = computed(() => !!(gs.userSettings as any)?.境界分层地图);
  const collection = computed<Record<string, WorldInfo>>(() => (gs.realmMapCollection as any) || {});
  const realmTabs = computed(() => (realmMapEnabled.value ? Object.keys(collection.value) : []));

  const currentRealmKey = computed(() => {
    if (!realmMapEnabled.value) return '';
    const keys = Object.keys(collection.value);
    if (!keys.length) return '';
    return activeRealmTab.value && collection.value[activeRealmTab.value] ? activeRealmTab.value : keys[0];
  });

  const activeWorldInfo = computed<WorldInfo | null>(() => {
    if (!realmMapEnabled.value) return gs.worldInfo;
    const k = currentRealmKey.value;
    return k ? collection.value[k] ?? null : null;
  });

  const currentRealmHasMap = computed(() => (realmMapEnabled.value ? !!(currentRealmKey.value && collection.value[currentRealmKey.value]) : !!gs.worldInfo));

  const playerRealm = computed(() => {
    const r = (gs.attributes as any)?.境界;
    return String(r?.名称 || (typeof r === 'string' ? r : '') || '');
  });

  const worldName = computed(() => (activeWorldInfo.value as any)?.世界名称 || '修仙界');
  const worldBackground = computed(() => (activeWorldInfo.value as any)?.世界背景 || '');

  const hasMapContent = computed(() => {
    const wi = activeWorldInfo.value as any;
    return !!wi && (
      (wi.地点信息?.length || 0) > 0 ||
      (wi.势力信息?.length || 0) > 0 ||
      (wi.大陆信息?.length || 0) > 0 ||
      (wi.地形信息?.length || 0) > 0
    );
  });

  const mapRenderConfig = computed(() => {
    const cfg = (activeWorldInfo.value as any)?.地图配置;
    const width = Number(cfg?.width) || 10000;
    const height = Number(cfg?.height) || 10000;
    return { width, height, tileSize: Math.max(80, Math.round(Math.min(width, height) / 80)), minZoom: 0.1, maxZoom: 4 };
  });

  const getCurrentWorldInfo = (): WorldInfo | null => (realmMapEnabled.value ? activeWorldInfo.value : gs.worldInfo);

  /** 写回当前地图：旧模式写 worldInfo；分层模式写 realmMapCollection[当前境界] */
  const saveCurrentWorldInfo = (next: WorldInfo): boolean => {
    if (!realmMapEnabled.value) {
      gs.updateState('worldInfo', next);
      return true;
    }
    const key = currentRealmKey.value || playerRealm.value;
    if (!key) {
      toast.error('未找到当前境界地图，无法保存');
      return false;
    }
    gs.realmMapCollection = { ...collection.value, [key]: next };
    if (!activeRealmTab.value) activeRealmTab.value = key;
    return true;
  };

  const setRealmMap = (realm: string, wi: WorldInfo) => {
    gs.realmMapCollection = { ...collection.value, [realm]: wi };
    activeRealmTab.value = realm;
  };

  /** 候选世界：当前图优先，其次地图集，最后全局 worldInfo */
  const worldCandidates = (): any[] => {
    const out: any[] = [];
    const push = (w: any) => {
      if (w && typeof w === 'object' && !out.includes(w)) out.push(w);
    };
    push(getCurrentWorldInfo());
    if (realmMapEnabled.value) Object.values(collection.value).forEach(push);
    push(gs.worldInfo);
    return out;
  };

  /** 玩家坐标解析精度：location=命中地点，coords=自身精确坐标，continent=只匹配到大陆（落在大陆中心），none=无 */
  type LocatePrecision = 'location' | 'coords' | 'continent' | 'none';
  interface PlayerLocationInfo {
    coordinates: GameCoordinates | null;
    precision: LocatePrecision;
    /** 命中的地点/大陆名，供界面提示 */
    matchedLocation?: string;
    /** 描述里提到了地图上的名字，但没能精确对上 —— 坐标可能只是 AI 估算 */
    hasLocationHint?: boolean;
  }

  /**
   * 玩家坐标解析（带精度）：
   *   描述里的地点名（完整一致 / 包含 / 被包含）→ 描述里的大陆重心 → 自身 x/y → 无。
   *
   * 旧实现只做 `parts.includes(地点名)` 的完全匹配，「清羽照相馆二楼摄影棚」
   * 匹配不到「清羽照相馆」，于是退回到 AI 自己估算的 x/y，标记就跑偏了。
   * 现在只要描述里含有已收录地点名（归一化后），就用该地点的真实坐标。
   */
  const resolvePlayerLocationInfo = (loc: any): PlayerLocationInfo => {
    if (!loc || typeof loc !== 'object') return { coordinates: null, precision: 'none' };
    const desc = String(loc.描述 || loc.description || '');
    const text = normName(desc);
    const parts = desc ? parseLocationPath(desc).map(normName).filter(Boolean) : [];
    const worlds = worldCandidates();

    let best: { name: string; c: GameCoordinates; rank: number } | null = null;
    let hasHint = false;
    for (const wi of worlds) {
      const pois = [...((wi?.地点信息 ?? []) as any[]), ...((wi?.势力信息 ?? []) as any[])];
      for (const p of pois) {
        const name = String(p?.名称 || p?.name || '');
        const n = normName(name);
        // 太短的名字（「我」「楼」之类）不做匹配，否则满屏误命中
        if (n.length < 2) continue;
        const c = locCoords(p);
        if (!c) continue;
        let rank = 0;
        if (parts.includes(n)) rank = 3;
        else if (text.includes(n)) rank = 2;
        else if (n.includes(text) && text.length >= 2) rank = 1;
        if (!rank) continue;
        hasHint = true;
        const score = rank * 1000 + n.length;
        if (!best || score > best.rank) best = { name, c, rank: score };
      }
    }
    if (best) return { coordinates: best.c, precision: 'location', matchedLocation: best.name, hasLocationHint: true };

    // 地点没对上，再看是否提到了大陆：用大陆重心兜底，同时标记为「不精确」
    for (const wi of worlds) {
      for (const c of (wi?.大陆信息 ?? []) as any[]) {
        const name = String(c?.名称 || c?.name || '');
        const n = normName(name);
        if (n.length < 2 || !(text.includes(n) || parts.includes(n))) continue;
        hasHint = true;
        const ctr = centroid(c);
        if (ctr) return { coordinates: ctr, precision: 'continent', matchedLocation: name, hasLocationHint: true };
      }
    }

    const own = locCoords(loc);
    const cfg = mapRenderConfig.value;
    const ownValid = own && own.x >= 0 && own.y >= 0 && own.x <= cfg.width * 1.5 && own.y <= cfg.height * 1.5;
    if (own && ownValid) return { coordinates: own, precision: 'coords', hasLocationHint: hasHint };
    return { coordinates: null, precision: 'none', hasLocationHint: hasHint };
  };

  const resolvePlayerCoordinates = (loc: any): GameCoordinates | null =>
    resolvePlayerLocationInfo(loc).coordinates;

  /** NPC 坐标：描述匹配当前图地点 → 大陆重心；无描述用自身 x/y，再无则按名字散列兜底 */
  const resolveNpcCoordinates = (name: string, npc: any): GameCoordinates | null => {
    const raw = npc?.当前位置 || npc?.位置 || npc?.coordinates;
    if (!raw || typeof raw !== 'object') return null;
    const desc = String(raw.描述 || raw.description || '');
    if (desc) {
      const wi = (getCurrentWorldInfo() ?? gs.worldInfo) as any;
      const text = normName(desc);
      const parts = parseLocationPath(desc).map(normName).filter(Boolean);
      let best: { c: GameCoordinates; len: number } | null = null;
      for (const l of ((wi?.地点信息 ?? []) as any[])) {
        const n = normName(l?.名称 || l?.name || '');
        if (n.length < 2 || !(parts.includes(n) || text.includes(n))) continue;
        const c = locCoords(l);
        if (c && (!best || n.length > best.len)) best = { c, len: n.length };
      }
      if (best) return best.c;
      for (const c of ((wi?.大陆信息 ?? []) as any[])) {
        const n = normName(c?.名称 || c?.name || '');
        if (n.length >= 2 && (text.includes(n) || parts.includes(n))) {
          const ctr = centroid(c);
          if (ctr) return ctr;
        }
      }
      return null; // 有描述但全都匹配不到：不乱放
    }
    const own = locCoords(raw);
    if (own) return own;
    const { width, height } = mapRenderConfig.value;
    const hash = name.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    return { x: width * 0.3 + (hash % 100) * (width * 0.004), y: height * 0.3 + ((hash * 7) % 100) * (height * 0.004) };
  };

  const npcMarkers = () =>
    Object.entries((gs.relationships || {}) as Record<string, any>)
      // 未探明姓名的人在图上只显示「未知」，坐标仍按档案键解析
      .map(([name, npc]) => ({ name: npcDisplayName(npc, name), coordinates: resolveNpcCoordinates(name, npc) }))
      .filter((n): n is { name: string; coordinates: GameCoordinates } => !!n.coordinates);

  /** 首次开启境界分层地图：把现有 worldInfo 迁移成「当前境界」的地图 */
  watch(
    realmMapEnabled,
    (on) => {
      if (!on || Object.keys(collection.value).length) return;
      const wi = gs.worldInfo as any;
      if (!wi || (!wi.势力信息?.length && !wi.地点信息?.length)) return;
      const key = playerRealm.value || '初始境界';
      gs.realmMapCollection = { [key]: wi };
      activeRealmTab.value = key;
      toast.info(`已将现有地图迁移至【${key}】境界地图集`);
    },
    { immediate: true },
  );

  return {
    realmMapEnabled, collection, realmTabs, activeRealmTab, currentRealmKey, activeWorldInfo, currentRealmHasMap, playerRealm,
    worldName, worldBackground, hasMapContent, mapRenderConfig, getCurrentWorldInfo, saveCurrentWorldInfo, setRealmMap,
    resolvePlayerCoordinates, resolvePlayerLocationInfo, resolveNpcCoordinates, npcMarkers,
  };
}

export type WorldMapData = ReturnType<typeof useWorldMapData>;
