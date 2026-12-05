/**
 * 玩家位置定位：把「指令里的位置描述 + 最近正文 + 玩家输入」交给模型判定落点，
 * 写回 角色.位置 的 x/y，世界地图上的「你」就会出现在正确的地方。
 *
 * 触发时机：
 *   - 打开世界地图页且当前解析不到坐标 → 自动定位一次（同一描述只试一次）
 *   - 手动点「重新定位」→ 强制再判一次
 */
import { computed, ref } from 'vue';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useUIStore } from '@/app/stores/uiStore';
import { resolvePlayerLocation, type KnownContinent, type KnownLocation } from '@/engine/rules/world/generators/playerLocationResolver';
import { useAPIManagementStore } from '@/app/stores/apiManagementStore';
import type { WorldMapData } from '@/app/composables/useWorldMapData';

/** 上一次定位的结果摘要，用于界面提示 */
export interface LocateSummary {
  matchedLocation?: string;
  confidence?: 'high' | 'medium' | 'low';
  reason?: string;
  at: number;
}

const MAX_STORY_ITEMS = 3;
const MAX_STORY_CHARS = 700;
const MAX_INPUT_ITEMS = 4;
const MAX_INPUT_CHARS = 160;

export function usePlayerLocationLocator(data: WorldMapData) {
  const gs = useGameStateStore();
  const uiStore = useUIStore();
  const apiStore = useAPIManagementStore();

  const busy = ref(false);
  const lastError = ref('');
  const lastResult = ref<LocateSummary | null>(null);
  /** 已经自动尝试过的 key（地图 Tab + 位置描述），避免反复烧 API */
  const attempted = ref(new Set<string>());

  /** 当前坐标解析结果：命中地点 / 自身坐标 / 只到大陆 / 无 */
  const locationInfo = computed(() => data.resolvePlayerLocationInfo(gs.location));
  const precision = computed(() => locationInfo.value.precision);

  /**
   * 能否在地图上精确显示玩家。
   * 描述里明明提到了地图上的地点/大陆，却只对上了一个估算 x/y，也算没定位准 ——
   * 这时让「AI 定位」有机会介入，而不是把错坐标当成已确认位置。
   */
  const resolved = computed(() =>
    precision.value === 'location' ||
    (precision.value === 'coords' && !locationInfo.value.hasLocationHint)
  );

  const attemptKey = () => `${data.currentRealmKey.value}|${String((gs.location as any)?.描述 || '')}`;

  const collectContext = () => {
    const wi = (data.getCurrentWorldInfo() ?? gs.worldInfo) as any;
    const continents: KnownContinent[] = (wi?.大陆信息 ?? []).map((c: any) => ({
      名称: String(c?.名称 || c?.name || ''),
      描述: String(c?.描述 || c?.description || ''),
      边界: (c?.大洲边界 ?? c?.continent_bounds ?? []) as { x: number; y: number }[],
    })).filter((c: KnownContinent) => c.名称);

    const locations: KnownLocation[] = (wi?.地点信息 ?? []).map((l: any) => ({
      名称: String(l?.名称 || l?.name || ''),
      类型: String(l?.类型 || l?.type || '') || undefined,
      描述: String(l?.描述 || l?.description || '') || undefined,
      x: Number(l?.坐标?.x ?? l?.coordinates?.x ?? l?.x),
      y: Number(l?.坐标?.y ?? l?.coordinates?.y ?? l?.y),
    })).filter((l: KnownLocation) => l.名称);

    // 正文在叙事历史里的 type 是 'gm'（AI 叙事），兼容 'ai'；玩家输入通常不落历史，
    // 补上 uiStore 记录的本回合输入
    const history = (gs.narrativeHistory ?? []) as Array<{ type?: string; content?: string }>;
    const stories = history
      .filter((m) => (m?.type === 'ai' || m?.type === 'gm') && m?.content)
      .slice(-MAX_STORY_ITEMS)
      .map((m) => String(m.content).slice(0, MAX_STORY_CHARS));
    const inputs = history
      .filter((m) => (m?.type === 'user' || m?.type === 'player') && m?.content)
      .slice(-MAX_INPUT_ITEMS)
      .map((m) => String(m.content).slice(0, MAX_INPUT_CHARS));
    const lastIntent = String(uiStore.lastSentUserIntentText || '').trim();
    if (lastIntent && !inputs.includes(lastIntent)) inputs.push(lastIntent.slice(0, MAX_INPUT_CHARS));

    return {
      continents,
      locations,
      recentStory: stories.join('\n---\n'),
      recentInputs: inputs.join('\n'),
    };
  };

  /** 只认真正的数字（null / undefined / 空串一律当作缺失） */
  const coordOf = (v: unknown): number | undefined => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'string' && v.trim()) {
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
  };

  const writeBack = (desc: string, x: number, y: number) => {
    const cur = (gs.location ?? {}) as any;
    const next = {
      ...cur,
      描述: desc || String(cur.描述 || ''),
      x,
      y,
    };
    if (!gs.location) gs.updateState('location', next);
    else gs.updateLocation(next);
  };

  /**
   * 判定并写回玩家位置。
   * @param force 忽略「同一描述只试一次」的限制
   * @returns 是否成功
   */
  const locate = async (force = false): Promise<boolean> => {
    if (busy.value) return false;
    if (!apiStore.isFunctionEnabled('location_lookup')) {
      lastError.value = '位置判定功能已关闭';
      return false;
    }
    const loc = (gs.location ?? null) as any;
    if (!loc) {
      lastError.value = '还没有角色位置数据';
      return false;
    }
    const key = attemptKey();
    if (!force && attempted.value.has(key)) return false;

    busy.value = true;
    lastError.value = '';
    try {
      const ctx = collectContext();
      const cfg = data.mapRenderConfig.value;
      const result = await resolvePlayerLocation({
        currentDesc: String(loc.描述 || ''),
        currentX: coordOf(loc.x),
        currentY: coordOf(loc.y),
        recentStory: ctx.recentStory,
        recentInputs: ctx.recentInputs,
        continents: ctx.continents,
        locations: ctx.locations,
        playerRealm: data.playerRealm.value,
        mapSize: { width: cfg.width, height: cfg.height },
      });

      attempted.value = new Set(attempted.value).add(key);

      if (!result.success || !result.coordinates) {
        lastError.value = result.error || '定位失败';
        return false;
      }

      writeBack(result.normalizedDesc || String(loc.描述 || ''), result.coordinates.x, result.coordinates.y);
      lastResult.value = {
        matchedLocation: result.matchedLocation,
        confidence: result.confidence,
        reason: result.reason,
        at: Date.now(),
      };
      // 坐标写回后同步写入磁盘，避免下次打开地图仍停留在旧位置
      try {
        await gs.saveGame();
      } catch {
        /* 保存失败不影响本次显示 */
      }
      return true;
    } catch (e) {
      lastError.value = e instanceof Error ? e.message : String(e);
      return false;
    } finally {
      busy.value = false;
    }
  };

  /** 打开地图页时调用：解析不到坐标就自动判定一次 */
  const ensureLocated = async () => {
    if (resolved.value) return false;
    return locate(false);
  };

  return { busy, resolved, precision, lastError, lastResult, locate, ensureLocated };
}
