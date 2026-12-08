<template>
  <div class="map-page">
    <div ref="containerEl" class="canvas-wrap"></div>

    <!-- 首帧落位前铺一层：WebGL 建上下文 + 画地形那几百毫秒里，画布是一片纯底色，
         没有任何提示，看起来就像卡死。这里给个明确的「正在载入」 -->
    <div v-if="!mapReady" class="map-loading">
      <Loader2 :size="18" class="cc-spin" />
      <span>载入地图…</span>
    </div>

    <!-- 左上：浮动工具条 -->
    <div class="float toolbar">
      <div class="world">
        <b>{{ map.worldName.value }}</b>
        <small v-if="map.worldBackground.value" :title="map.worldBackground.value">{{ map.worldBackground.value }}</small>
      </div>
      <div v-if="map.realmMapEnabled.value" class="realm-row">
        <div v-if="map.realmTabs.value.length" class="gm-seg" role="radiogroup" aria-label="境界地图">
          <button
            v-for="r in map.realmTabs.value"
            :key="r"
            type="button"
            role="radio"
            :aria-checked="map.currentRealmKey.value === r"
            :class="{ active: map.currentRealmKey.value === r }"
            @click="map.activeRealmTab.value = r"
          >
            {{ r }}
          </button>
        </div>
        <span v-else class="gm-muted">尚无境界地图，点「地图库」载入</span>
      </div>
      <div class="tool-row">
        <button type="button" class="cc-btn small ghost" :disabled="locator.busy.value" title="定位到我" aria-label="定位到我" @click="locateMe()">
          <Loader2 v-if="locator.busy.value" :size="14" class="cc-spin" /><LocateFixed v-else :size="14" /><span>定位</span>
        </button>
        <button
          v-if="map.hasMapContent.value"
          type="button"
          class="cc-btn small ghost"
          :disabled="locator.busy.value"
          title="让 AI 结合正文重新判定我的位置"
          @click="locateMe(true)"
        >
          <Crosshair :size="14" /><span>AI 定位</span>
        </button>
        <!-- 地图库：开局后才需要的功能，从开始界面挪到这里 -->
        <button
          type="button"
          class="cc-btn small"
          :class="{ primary: libOpen }"
          title="地图库：导入 / 切换 / 预览世界地图"
          @click="toggleLib"
        >
          <Library :size="14" /><span>地图库</span>
        </button>
        <!-- 手动添加地点：正文里出现的小地方，玩家可以自己补到图上 -->
        <button
          v-if="map.hasMapContent.value"
          type="button"
          class="cc-btn small"
          :class="{ primary: addOpen }"
          title="手动在地图上添加一个地点"
          @click="toggleAdd"
        >
          <MapPinPlus :size="14" /><span>添加地点</span>
        </button>
      </div>
      <p v-if="locator.busy.value" class="loc-tip">
        <Loader2 :size="12" class="cc-spin" />正在结合正文判定你的位置…
      </p>
      <p v-else-if="!locator.resolved.value && map.hasMapContent.value" class="loc-tip warn">
        <MapPinOff :size="12" />{{
          locator.precision.value === 'continent'
            ? '只定位到大陆，位置不精确'
            : locator.precision.value === 'coords'
              ? '描述里的地点对不上地图，当前坐标可能不准'
              : '当前位置不在图上'
        }}
        <button type="button" @click="locateMe(true)">让 AI 定位</button>
      </p>
      <p v-else-if="locator.lastResult.value?.matchedLocation" class="loc-tip ok">
        <MapPin :size="12" />已定位到「{{ locator.lastResult.value.matchedLocation }}」
      </p>
      <p v-if="regionHint" class="loc-tip warn">
        <MapPinOff :size="12" />{{ regionHint }}
      </p>
    </div>

    <!-- 左上：地图库抽屉（导入 / 切换 / 预览 / 应用到存档） -->
    <div v-if="libOpen" class="float map-lib">
      <div class="map-lib-head">
        <b>地图库</b>
        <button type="button" class="cc-btn small ghost" @click="libOpen = false">收起</button>
      </div>
      <WorldMapLibraryPanel />
    </div>

    <!-- 左上：添加地点（手填名称 / 类型 / 所属 / 描述，落点自动或点图选） -->
    <div v-if="addOpen" class="float map-add">
      <div class="map-lib-head">
        <b>添加地点</b>
        <button type="button" class="cc-btn small ghost" @click="closeAdd">收起</button>
      </div>
      <label class="ma-row">
        <span class="ma-label">名称<em>*</em></span>
        <input v-model="draft.name" class="ma-input" maxlength="24" placeholder="如：青石村" @keyup.enter="saveNewPoi" />
      </label>
      <label class="ma-row">
        <span class="ma-label">类型</span>
        <select v-model="draft.type" class="ma-input">
          <option v-for="t in POI_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label class="ma-row">
        <span class="ma-label">所属</span>
        <select v-model="draft.owner" class="ma-input">
          <option value="">不指定（按点选位置判断）</option>
          <option v-for="o in ownerOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <label class="ma-row ma-row-area">
        <span class="ma-label">描述</span>
        <textarea v-model="draft.desc" class="ma-input ma-area" rows="3" maxlength="200" placeholder="可留空，写点风物、掌故"></textarea>
      </label>
      <div class="ma-row">
        <span class="ma-label">位置</span>
        <div class="ma-pos">
          <span class="ma-coord">{{ picked ? `${Math.round(picked.x)}, ${Math.round(picked.y)}` : '未点选，保存时自动落点' }}</span>
          <button type="button" class="cc-btn small" :class="{ primary: picking }" @click="picking ? (picking = false) : startPick()">
            <Crosshair :size="13" /><span>{{ picking ? '点地图…' : '在图上点选' }}</span>
          </button>
          <button v-if="picked" type="button" class="cc-btn small ghost" @click="picked = null">改回自动</button>
        </div>
      </div>
      <p class="ma-tip">{{ placeHint }}</p>
      <div class="ma-ops">
        <button type="button" class="cc-btn primary" :disabled="saving" @click="saveNewPoi">
          <Loader2 v-if="saving" :size="14" class="cc-spin" /><MapPinPlus v-else :size="14" /><span>保存到地图</span>
        </button>
        <button type="button" class="cc-btn ghost" @click="closeAdd">取消</button>
      </div>
    </div>

    <!-- 点选落点：盖住画布，吞掉这一次点击，顺手把屏幕坐标换算成世界坐标 -->
    <div v-if="picking" class="pick-layer" @click="onPickClick"></div>

    <!-- 右上：未收录地点 -->
    <button
      v-if="unmapped.list.value.length"
      type="button"
      class="float badge"
      :class="{ active: panel === 'unmapped' }"
      :title="`${unmapped.list.value.length} 位人物在地图未收录的地点`"
      @click="panel = panel === 'unmapped' ? '' : 'unmapped'"
    >
      <MapPinOff :size="15" />未收录地点 <b>{{ unmapped.list.value.length }}</b>
    </button>

    <!-- 右下：图例 -->
    <div class="float legend" :class="{ shut: legendShut }">
      <button type="button" class="legend-head" :aria-expanded="!legendShut" @click="legendShut = !legendShut">
        图例 <ChevronDown :size="14" :class="{ flip: !legendShut }" />
      </button>
      <ul v-if="!legendShut">
        <li v-for="l in LEGEND" :key="l.label"><component :is="l.icon" :size="14" :style="{ color: l.color }" />{{ l.label }}</li>
      </ul>
    </div>

    <!-- 初始化 -->
    <div v-if="!map.hasMapContent.value" class="init">
      <div class="init-card">
        <template v-if="map.realmMapEnabled.value && !map.currentRealmHasMap.value">
          <span class="init-glyph">舆</span>
          <h3>本境界尚无地图</h3>
          <p>导入自己的世界地图 JSON，即可在当前境界铺开这方天地。</p>
          <button type="button" class="cc-btn primary" @click="libOpen = true">
            <Upload :size="15" /><span>导入世界地图 JSON</span>
          </button>
        </template>
        <template v-else>
          <span class="init-glyph">舆</span>
          <h3>地图尚未初始化</h3>
          <p>导入自己的世界地图 JSON（世界书），即可铺开山河。</p>
          <button type="button" class="cc-btn primary" @click="libOpen = true">
            <Upload :size="15" /><span>导入世界地图 JSON</span>
          </button>
        </template>
      </div>
    </div>

    <!-- 右侧：信息抽屉（画布仍可拖动） -->
    <aside v-if="panel" class="info">
      <header class="info-head">
        <h3>{{ panelTitle }}</h3>
        <button type="button" class="cc-modal-close" aria-label="关闭" @click="closePanel"><X :size="18" /></button>
      </header>
      <div class="info-body">
        <!-- 点中的东西按归属一层层铺开：大陆 → 区域 → 地点 -->
        <template v-if="panel === 'node'">
          <section v-for="(card, i) in cards" :key="i" class="chain-node" :class="{ 'chain-lead': i < cards.length - 1 }">
            <p class="info-type">{{ card.level }}</p>
            <h4 class="chain-name">{{ card.title }}</h4>
            <p class="gm-prose">{{ card.desc || '暂无记载' }}</p>
            <dl v-if="card.kvs.length" class="gm-kv info-kv">
              <template v-for="kv in card.kvs" :key="kv.k"><dt>{{ kv.k }}</dt><dd>{{ kv.v }}</dd></template>
            </dl>
            <div v-if="card.chips.length" class="chips">
              <span v-for="c in card.chips" :key="c" class="gm-chip gold">{{ c }}</span>
            </div>
          </section>
        </template>
        <!-- 未收录地点 -->
        <template v-else-if="panel === 'unmapped'">
          <p class="gm-muted">这几个人所在的地方还没上地图。可以让 AI 定个坐标加进去；这次忽略，下次还会问。</p>
          <ul class="unmapped">
            <li v-for="n in unmapped.list.value" :key="n.npcName" class="um">
              <div class="um-main">
                <b>{{ n.npcName }}</b>
                <small>{{ n.locationDesc }}</small>
                <small class="um-fallback">暂显示在：{{ n.continentName }}（大陆）<template v-if="n.buildingHint"> · 区域内：{{ n.buildingHint }}</template></small>
              </div>
              <div class="um-ops">
                <template v-if="unmapped.stateOf(n.npcName) === 'loading'"><Loader2 :size="14" class="cc-spin" /><span class="gm-muted">定位中</span></template>
                <SealBadge v-else-if="unmapped.stateOf(n.npcName) === 'success'" tone="good">已添加</SealBadge>
                <template v-else>
                  <button type="button" class="cc-btn small" @click="addUnmapped(n)"><MapPinPlus :size="14" /><span>添加「{{ n.locationHint }}」</span></button>
                  <button type="button" class="cc-btn small ghost" @click="unmapped.ignore(n.npcName)">忽略</button>
                </template>
              </div>
              <p v-if="unmapped.stateOf(n.npcName) === 'error'" class="um-err">{{ unmapped.errorOf(n.npcName) }}</p>
            </li>
          </ul>
          <p v-if="!unmapped.list.value.length" class="gm-muted">都处理完了。</p>
        </template>
      </div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  AlertTriangle, Building2, ChevronDown, Crosshair, Gem, Loader2, LocateFixed, MapPin, MapPinOff, MapPinPlus, Mountain,
  Sparkles, Store, User, Users, X, Zap, Upload, Library,
} from 'lucide-vue-next';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useTheme } from '@/app/composables/useTheme';
import { GameMapManager, mapLegendColors } from '@/engine/rules/world/gameMapManager';
import type { MapTheme } from '@/schema/gameMap';
import { normalizeContinentBounds, normalizeLocationsData } from '@/engine/rules/world/coordinateConverter';
import { useWorldMapData } from '@/app/composables/useWorldMapData';
import { usePlayerLocationLocator } from '@/app/composables/usePlayerLocationLocator';
import { useUnmappedNpcs, type UnmappedNpc } from '@/app/composables/useUnmappedNpcs';
import WorldMapLibraryPanel from '@/ui/components/dashboard/WorldMapLibraryPanel.vue';
import { saveMapVersion } from '@/engine/rules/world/worldMapLibrary';
import { toast } from '@/shared/utils/toast';
import SealBadge from '@/ui/components/game/SealBadge.vue';

defineOptions({ name: 'WorldMapPage' });

const gs = useGameStateStore();
const map = useWorldMapData();
const locator = usePlayerLocationLocator(map);

// 地图库抽屉：导入 / 切换 / 预览 / 应用到存档（开局后才需要的功能，从开始界面挪到这里）
const libOpen = ref(false);

const unmapped = useUnmappedNpcs(map);

// [B-8] 图例颜色直接取自地图的调色板（gameMapManager 的 mapLegendColors），
// 以前这里写死了一套灰阶，和地图实际用的 PALETTES 是两份数据 ——
// 换主题后图例上的颜色跟地图上的点对不上，暗色主题下尤其明显。
const { resolvedTheme } = useTheme();
const LEGEND = computed(() => {
  const colors = mapLegendColors(resolvedTheme.value);
  return [
    { label: '名山大川', icon: Mountain, color: colors.types['名山大川'] },
    { label: '宗门势力', icon: Building2, color: colors.types['宗门势力'] },
    { label: '城镇坊市', icon: Store, color: colors.types['城镇坊市'] },
    { label: '洞天福地', icon: Sparkles, color: colors.types['洞天福地'] },
    { label: '奇珍异地', icon: Gem, color: colors.types['奇珍异地'] },
    { label: '凶险之地', icon: AlertTriangle, color: colors.types['凶险之地'] },
    { label: '其他特殊', icon: Zap, color: colors.types['其他特殊'] },
    { label: '你的位置', icon: User, color: colors.player },
    { label: '人物位置', icon: Users, color: colors.npc },
  ];
});

const legendShut = ref(false);

/** 区域（国/省/州）没有自带配色时的备选色，保证十几块区域彼此能分开 */
const REGION_FALLBACK_COLORS = ['#f1f1f1', '#e9e9e9', '#e2e2e2', '#f4f4f4', '#ececec', '#e4e4e4', '#efefef', '#e7e7e7'];

/**
 * 区域层有空条目却一条边界都没有时给一句说明。
 * 顶点是导入时丢的，程序补不回来（补的话会套用错的图形），只能让玩家把同一张图重新应用一次。
 */
const regionHint = computed(() => {
  const wi = (map.getCurrentWorldInfo() ?? gs.worldInfo) as any;
  const regions: any[] = Array.isArray(wi?.区域信息) ? wi.区域信息 : [];
  if (!regions.length) return '';
  const drawable = regions.filter((r) => Array.isArray(r.区域边界) && r.区域边界.length >= 3).length;
  return drawable === 0 ? `区域层缺少边界数据（${regions.length} 条）：打开地图库重新应用同一张地图即可恢复` : '';
});

const TYPE_NAMES: Record<string, string> = {
  natural_landmark: '名山大川', sect_power: '宗门势力', city_town: '城镇坊市', blessed_land: '洞天福地', treasure_land: '奇珍异地',
  dangerous_area: '凶险之地', special_other: '其他特殊',
  // 现代城市类型
  campus: '学府', school: '学府', university: '学府',
  hospital: '医馆', pharmacy: '医馆', clinic: '医馆',
  market: '市集', mall: '市集', store: '商铺', shop: '商铺', convenience: '商铺', supermarket: '商铺', restaurant: '食肆',
  warehouse: '仓储', factory: '工坊', industrial: '工坊',
  station: '驿站', port: '码头', airport: '驿站', parking: '车马',
  park: '园林', plaza: '广场', stadium: '校场', library: '藏书阁', museum: '藏宝阁',
  police: '衙门', government: '衙门', office: '公署',
  residential: '居所', community: '居所', apartment: '居所',
  temple: '庙宇', church: '庙宇', mosque: '庙宇',
  farm: '田园', forest: '山林', garden: '园林',
  water: '水域', river: '河流', lake: '湖泊',
  ruin: '废墟', abandoned: '废墟',
};
const typeName = (t: string) => TYPE_NAMES[t] || t || '未知类型';
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);
const leaderOf = (p: any) => p?.领导层 || p?.leadership || null;
const memberCountOf = (p: any) => p?.成员数量?.总数 ?? p?.成员数量?.total ?? p?.memberCount?.total ?? null;
const specialtiesOf = (p: any) => [...new Set([...list(p?.特色列表), ...list(p?.特色)])];

const isFaction = (l: any) =>
  ['修仙宗门', '魔道宗门', '修仙世家', '散修联盟', '商会', '妖族势力'].includes(l?.类型) || l?.type === 'sect_power' || !!(l?.leadership || l?.领导层 || l?.memberCount || l?.成员数量);

// ─── 画布 ───
const canvasEl = ref<HTMLCanvasElement | null>(null);
const containerEl = ref<HTMLDivElement | null>(null);
/** 首帧是否已经落位：没落位就压着「载入地图」，别让玩家对着空画布猜 */
const mapReady = ref(false);
let manager: GameMapManager | null = null;
let rendering = false;
let pageAlive = true;

/** 真实几何范围：配置尺寸常大于城市轮廓，按它适配会让地图缩成一小块 */
const mapContentBounds = (wi: any) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const addPoint = (p: any) => {
    const x = Number(p?.x), y = Number(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  const addPoints = (arr: any) => { if (Array.isArray(arr)) arr.forEach(addPoint); };
  for (const t of wi.地形信息 ?? []) addPoints(t.边界 ?? t.points);
  for (const c of wi.大陆信息 ?? []) addPoints(c.大洲边界 ?? c.continent_bounds);
  for (const r of wi.区域信息 ?? []) addPoints(r.区域边界 ?? r.territoryBounds);
  for (const f of wi.势力信息 ?? []) addPoints(f.势力范围 ?? f.territoryBounds);
  for (const rd of wi.道路信息 ?? []) addPoints(rd.路径 ?? rd.points);
  for (const l of wi.地点信息 ?? []) addPoint(l?.coordinates ?? l?.坐标 ?? l?.位置);
  return Number.isFinite(minX) && Number.isFinite(minY) ? { minX, minY, maxX, maxY } : null;
};

const renderData = (reset = true, fit = true) => {
  if (!manager) return;
  const wi = (map.getCurrentWorldInfo() ?? gs.worldInfo) as any;
  if (reset) manager.clear();
  if (!wi) {
    syncPlayer();
    syncNpcs();
    return;
  }
  const cfg = map.mapRenderConfig.value;
  // 地形底图（城市轮廓、河流）：画在最底层，大陆之前
  // 这是城市地图（如 jianghai_city_map）特有的数据层
  for (const t of wi.地形信息 ?? []) {
    try {
      if (t.边界 && t.边界.length >= 3) manager.addTerrain(t);
    } catch (e) {
      console.error('[地图] 地形加载失败', t, e);
    }
  }
  // 道路网的绘制顺序见下方「区域/势力之后」那段：
  // 放在地形层会被大陆与区域的填充整片盖住（实测 163 条路一条都看不见）。
  for (const c of wi.大陆信息 ?? []) {
    try {
      const b = c.大洲边界 || c.continent_bounds;
      if (b) {
        c.continent_bounds = normalizeContinentBounds(b, cfg.width, cfg.height);
        c.大洲边界 = c.continent_bounds;
      }
      manager.addContinent(c);
    } catch (e) {
      console.error('[地图] 大陆加载失败', c, e);
    }
  }
  // 地理区域（国/省/州/地方）只画区域边界，不算势力 —— 势力页不会出现这些名字
  // 世界生成器给每个区域配了底色；老存档没有这一列，按序发一套备选色，
  // 否则十几块区域全画成同一个默认灰，看上去就跟没有这一层一样
  {
    const rawRegions = (wi as any).区域信息 ?? [];
    const normalized = normalizeLocationsData(rawRegions, cfg);
    const withBounds = rawRegions.filter((r: any) => Array.isArray(r?.区域边界) && r.区域边界.length >= 3).length;
    // 用 warn 打点：只有 warning/error 级会被写进 data/logs，正文里的 console.log 看不到。
    // 区域层没画出来时，这一行能立刻区分「数据里没有」和「有但画不出来」。
    console.warn(
      `[地图] 世界数据：大陆 ${(wi.大陆信息 ?? []).length}，区域 ${rawRegions.length}（有边界 ${withBounds}），势力 ${(wi.势力信息 ?? []).length}，地点 ${(wi.地点信息 ?? []).length}`
    );
    normalized.forEach((r: any, i: number) => {
      const own = rawRegions[i]?.颜色 ?? rawRegions[i]?.color;
      r.color = typeof own === 'string' && own ? own : REGION_FALLBACK_COLORS[i % REGION_FALLBACK_COLORS.length];
      try {
        if (r.territoryBounds?.length >= 3) manager!.addTerritory(r);
      } catch (e) {
        console.error('[地图] 区域加载失败', r, e);
      }
    });
  }
  // 势力只画势力范围，地点由地点信息统一管理
  for (const f of normalizeLocationsData(wi.势力信息 ?? [], cfg)) {
    try {
      if ((f as any).territoryBounds?.length >= 3) manager.addTerritory(f);
    } catch (e) {
      console.error('[地图] 势力加载失败', f, e);
    }
  }
  // 道路网：必须画在**区域/势力之后、地点之前**。
  //
  // 一开始按「地形层」画（layer 1），结果被 layer 2 的大陆填充和 layer 3 的区域色块
  // 整片盖住 —— 城市地图里 163 条道路在地图上一条都看不到，玩家自然会以为
  // 「roads 数据没生效」。改到 LOCATION 层（4）并且在 addLocation 之前加入，
  // 顺序就是：区域底块 → 道路 → 地点标记。
  for (const r of wi.道路信息 ?? []) {
    try {
      if (r.路径 && r.路径.length >= 2) manager.addRoad(r, 4);
    } catch (e) {
      console.error('[地图] 道路加载失败', r, e);
    }
  }
  for (const l of normalizeLocationsData(wi.地点信息 ?? [], cfg)) {
    try {
      manager.addLocation(l);
    } catch (e) {
      console.error('[地图] 地点加载失败', l, e);
    }
  }
  // 视野按真实数据范围适配：地图配置里的 10000×10000 往往只是占位，
  // 城市轮廓实际只占 6800×5200，按配置取景会留出大片空白。
  if (fit) {
    const bounds = mapContentBounds(wi);
    if (bounds) manager.fitToBounds(bounds);
  }
  syncPlayer();
  syncNpcs();
  manager.refreshMarkers();
};

const syncPlayer = () => {
  if (!manager) return;
  const c = map.resolvePlayerCoordinates(gs.location);
  if (c) manager.updatePlayerPosition(c, String((gs.character as any)?.名字 || '道友'));
  else manager.clearPlayerMarker();
};
const syncNpcs = () => manager?.updateNPCPositions(map.npcMarkers());

/** 每次重建都用新画布。旧画布上的 WebGL 上下文释放后不能再创建渲染器。 */
const mountCanvas = () => {
  const host = containerEl.value;
  if (!host) return null;
  // clientWidth 是布局像素；getBoundingClientRect 在窗口缩放时是物理像素，
  // 拿后者设 canvas 尺寸会让画布永远比容器小一圈。
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, host.clientWidth || 800);
  canvas.height = Math.max(1, host.clientHeight || 600);
  // 动态插入的节点拿不到 scoped CSS 的 data-v 属性，样式必须内联写死。
  // Pixi 的 autoDensity 之后会覆盖宽高，但 display 要在这里就定好。
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.replaceChildren(canvas);
  canvasEl.value = canvas;
  return canvas;
};

const setup = async () => {
  if (!pageAlive || !containerEl.value || rendering) return;
  rendering = true;
  mapReady.value = false;
  const t0 = performance.now();
  try {
    await new Promise((r) => requestAnimationFrame(r));
    if (!pageAlive || !containerEl.value) { mapReady.value = true; return; }
    manager?.destroy();
    manager = null;
    const canvas = mountCanvas();
    if (!canvas) { mapReady.value = true; return; }
    manager = new GameMapManager(canvas, { ...map.mapRenderConfig.value, theme: themeName() });
    const tInit = performance.now() - t0;
    manager.on('locationClick', onLocationClick);
    manager.on('continentClick', onContinentClick);
    renderData(true);
    const tDraw = performance.now() - t0;
    // 用 warn 而不是 log：只有 warning/error 会进 data/logs，用户反馈「卡」时能直接看这段
    console.warn(
      `[地图] 首帧耗时 ${tDraw.toFixed(0)}ms（WebGL 初始化 ${tInit.toFixed(0)}ms，数据绘制 ${(tDraw - tInit).toFixed(0)}ms）`
    );
    // 等 Pixi 真正把第一帧刷到屏幕上再撤加载层，否则撤早了会先闪一下空底
    requestAnimationFrame(() => requestAnimationFrame(() => { mapReady.value = true; }));
  } catch (e) {
    manager?.destroy();
    manager = null;
    mapReady.value = true;
    if (!pageAlive) return;
    const msg = (e as Error).message || '';
    toast.error(/shader|WebGL/.test(msg) ? '地图初始化失败：显卡不支持或 WebGL 被禁用' : `地图初始化失败：${msg}`);
  } finally {
    rendering = false;
  }
};

/** 画布配色跟随主题：白昼宣纸淡墨、暗夜墨夜、青瓷浅青（古典仙侠） */
const themeName = (): MapTheme => {
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' || attr === 'xianxia' ? attr : 'dark';
};
let themeObserver: MutationObserver | null = null;

/** 换主题只改配色并重画，不拆 WebGL。同一块画布上重建渲染器会失败。 */
const applyTheme = () => {
  if (!pageAlive) return;
  if (!manager) {
    void setup();
    return;
  }
  manager.setTheme(themeName());
  // 换主题只换配色，不重置玩家当前看到的视野
  renderData(true, false);
};

const onResize = () => {
  if (!manager || !containerEl.value) return;
  const host = containerEl.value;
  try {
    manager.resize(host.clientWidth, host.clientHeight);
  } catch {
    /* resize 过程中偶发错误可忽略 */
  }
};

let containerObserver: ResizeObserver | null = null;

onMounted(async () => {
  await setup();
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onResize);
  // 侧栏展开/收起、窗口缩放都会改容器尺寸，光靠 window.resize 跟不上。
  if (containerEl.value && typeof ResizeObserver !== 'undefined') {
    containerObserver = new ResizeObserver(() => onResize());
    containerObserver.observe(containerEl.value);
  }
  themeObserver = new MutationObserver(() => applyTheme());
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // 打开地图时若解析不到玩家坐标，自动结合正文判定一次
  void autoLocate();
});
onActivated(async () => {
  await nextTick();
  onResize();
  void autoLocate();
});
onBeforeUnmount(() => {
  pageAlive = false;
  window.removeEventListener('resize', onResize);
  document.removeEventListener('fullscreenchange', onResize);
  containerObserver?.disconnect();
  containerObserver = null;
  themeObserver?.disconnect();
  manager?.destroy();
  manager = null;
});

watch(() => gs.location, () => {
  syncPlayer();
  syncNpcs(); // 与玩家同处的人物要让位
  manager?.refreshMarkers();
}, { deep: true });
watch(() => gs.relationships, () => {
  syncNpcs();
  manager?.refreshMarkers();
}, { deep: true });
watch(() => `${map.mapRenderConfig.value.width}x${map.mapRenderConfig.value.height}`, () => setup());
// 手动加完地点后要落到的坐标：由「地点信息」长度变化触发的那次重绘负责居中。
// 不能只靠自己算完就 centerTo —— 重绘里的 fitToBounds 会晚一步把视野拉回全图。
let pendingFocus: { x: number; y: number } | null = null;

/**
 * 落点后把视野挪过去，并放大到看得清名字的级别。
 * 只在「适应全图」的缩放下居中，画面几乎不会变 —— 全图本来就铺满画布，
 * 所以这里必须连缩放一起调，否则新点看上去像没加上。
 * 用 setTimeout 而不是 requestAnimationFrame：窗口被遮挡/后台时 rAF 会被冻结。
 */
const focusOn = (p: { x: number; y: number }) => {
  pendingFocus = null;
  window.setTimeout(() => {
    if (!manager) return;
    const vp = manager.getViewportState();
    const target = Math.min(Math.max(vp.scale * 3, 0.35), 1.2);
    if (Number.isFinite(target) && target > vp.scale) manager.setZoom(target, false);
    manager.centerTo(p.x, p.y, false);
  }, 60);
};

// 只比较长度与 Tab，避免深度监听反复重绘
watch(
  () => {
    const wi = map.activeWorldInfo.value as any;
    return [wi?.大陆信息?.length, wi?.区域信息?.length, wi?.势力信息?.length, wi?.地点信息?.length, map.currentRealmKey.value].join('|');
  },
  () => {
    renderData(true);
    if (pendingFocus) focusOn(pendingFocus);
  },
);

const centerOnPlayer = (): boolean => {
  const c = map.resolvePlayerCoordinates(gs.location);
  if (c && manager) {
    manager.centerTo(c.x, c.y);
    return true;
  }
  return false;
};

/**
 * 定位到我：能解析出坐标就直接居中；解析不到就让 AI 结合正文判一次。
 * @param force true = 忽略「同一描述只试一次」的限制，强制重新判定
 */
const locateMe = async (force = false) => {
  if (locator.busy.value) return;
  if (!force && centerOnPlayer()) return;

  const ok = await locator.locate(force);
  if (!ok) {
    if (locator.lastError.value) toast.error(`定位失败：${locator.lastError.value}`);
    else if (!centerOnPlayer()) toast.info('无法在当前地图上找到你的位置');
    return;
  }
  await nextTick();
  centerOnPlayer();
  const r = locator.lastResult.value;
  toast.success(r?.matchedLocation ? `已定位到「${r.matchedLocation}」` : '已根据正文定位你的位置');
};

/** 打开地图时的静默自动定位：只在解析不到坐标时触发，同一描述只试一次 */
const autoLocate = async () => {
  if (locator.busy.value || locator.resolved.value) return;
  if (!map.hasMapContent.value || !gs.location) return;
  const ok = await locator.ensureLocated();
  if (!ok) return;
  await nextTick();
  centerOnPlayer();
};

// ─── 信息抽屉 ───
// 点中一个东西，抽屉里按归属从大到小铺开：大陆 → 区域 → 地点（势力没有区域那一层）。
// 判断归属先看数据里的名字（地点的「位置」是区域名，区域的「所在大陆」是大陆名），
// 名字对不上再用坐标做多边形包含，取面积最小的那个。
const panel = ref<'' | 'node' | 'unmapped'>('');
type ChainKind = 'continent' | 'region' | 'faction' | 'location';
interface ChainNode { kind: ChainKind; data: any }
const chain = ref<ChainNode[]>([]);

const panelTitle = computed(() => {
  if (panel.value === 'unmapped') return '未收录地点';
  const last = chain.value[chain.value.length - 1]?.data;
  return String(last?.名称 || last?.name || '');
});

const pointInPolygon = (x: number, y: number, poly: any[]): boolean => {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = Number(poly[i]?.x), yi = Number(poly[i]?.y);
    const xj = Number(poly[j]?.x), yj = Number(poly[j]?.y);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const polygonArea = (poly: any[]): number => {
  if (!Array.isArray(poly) || poly.length < 3) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += Number(poly[j]?.x) * Number(poly[i]?.y) - Number(poly[i]?.x) * Number(poly[j]?.y);
  }
  return Math.abs(sum) / 2;
};

const worldInfoNow = () => (map.getCurrentWorldInfo() ?? gs.worldInfo) as any;

/** 名称优先、几何兜底地找出点所在的大陆 */
const resolveContinent = (pos: { x: number; y: number } | null, nameHint = ''): any => {
  const list: any[] = Array.isArray(worldInfoNow()?.大陆信息) ? worldInfoNow().大陆信息 : [];
  const hint = String(nameHint || '');
  if (hint) {
    const byName = list.find((c) => String(c?.名称 || '') === hint);
    if (byName) return byName;
  }
  if (!pos) return null;
  const hits = list.filter((c) => pointInPolygon(pos.x, pos.y, c?.大洲边界 || c?.continent_bounds));
  if (!hits.length) return null;
  return hits.sort((a, b) => polygonArea(a.大洲边界) - polygonArea(b.大洲边界))[0];
};

/** 名称优先、几何兜底地找出点所在的地理区域 */
const resolveRegion = (pos: { x: number; y: number } | null, nameHint = ''): any => {
  const list: any[] = Array.isArray(worldInfoNow()?.区域信息) ? worldInfoNow().区域信息 : [];
  const hint = String(nameHint || '');
  if (hint) {
    const byName = list.find((r) => String(r?.名称 || '') === hint);
    if (byName) return byName;
  }
  if (!pos) return null;
  const hits = list.filter((r) => pointInPolygon(pos.x, pos.y, r?.区域边界));
  if (!hits.length) return null;
  return hits.sort((a, b) => polygonArea(a.区域边界) - polygonArea(b.区域边界))[0];
};

const onLocationClick = (d: unknown) => {
  const payload = d as any;
  const data = payload?.location || payload;
  if (!data) return;
  const pos = payload?.worldPosition ?? null;
  const isRegion = String(data.类型 || data.type || '') === '地区';

  if (isRegion) {
    const continent = resolveContinent(pos, data.所在大陆);
    chain.value = [
      ...(continent ? [{ kind: 'continent' as ChainKind, data: continent }] : []),
      { kind: 'region' as ChainKind, data },
    ];
  } else {
    const faction = isFaction(data);
    const region = resolveRegion(pos, faction ? '' : data?.位置);
    const continent = resolveContinent(pos, region?.所在大陆);
    chain.value = [
      ...(continent ? [{ kind: 'continent' as ChainKind, data: continent }] : []),
      ...(region ? [{ kind: 'region' as ChainKind, data: region }] : []),
      { kind: (faction ? 'faction' : 'location') as ChainKind, data },
    ];
  }
  panel.value = 'node';
};

const onContinentClick = (d: unknown) => {
  const payload = d as any;
  if (!payload) return;
  const full = resolveContinent(payload.worldPosition ?? null, payload.name || payload.名称) || payload;
  chain.value = [{ kind: 'continent', data: full }];
  panel.value = 'node';
};

const closePanel = () => {
  panel.value = '';
  chain.value = [];
};

interface InfoCard { level: string; title: string; desc: string; kvs: { k: string; v: string }[]; chips: string[] }

const toCard = (node: ChainNode): InfoCard => {
  const d = node.data || {};
  const title = String(d.名称 || d.name || '');
  const desc = String(d.描述 || d.description || '');
  const kvs: { k: string; v: string }[] = [];

  if (node.kind === 'continent') {
    if (d.气候) kvs.push({ k: '气候', v: String(d.气候) });
    if (list(d.地理特征).length) kvs.push({ k: '地理', v: list(d.地理特征).join('、') });
    if (list(d.天然屏障).length) kvs.push({ k: '屏障', v: list(d.天然屏障).join('、') });
    if (d.特点) kvs.push({ k: '特点', v: String(d.特点) });
    const powers = list(d.主要势力);
    if (powers.length) kvs.push({ k: '主要势力', v: powers.length > 8 ? `${powers.slice(0, 8).join('、')} 等` : powers.join('、') });
    return { level: '大陆', title, desc, kvs, chips: [] };
  }

  if (node.kind === 'region') {
    if (d.所在大陆) kvs.push({ k: '所属大陆', v: String(d.所在大陆) });
    return { level: '区域', title, desc, kvs, chips: [] };
  }

  if (node.kind === 'faction') {
    const leader = leaderOf(d);
    if (leader?.宗主) kvs.push({ k: '掌门', v: `${leader.宗主}${leader.宗主修为 ? ` · ${leader.宗主修为}` : ''}` });
    if (memberCountOf(d)) kvs.push({ k: '成员', v: `${memberCountOf(d)} 人` });
    if (d.与玩家关系) kvs.push({ k: '与你', v: String(d.与玩家关系) });
    const level = ['势力', d.等级, d.类型].filter(Boolean).join(' · ');
    return { level, title, desc, kvs, chips: specialtiesOf(d) };
  }

  if (d.安全等级 || d.danger_level) kvs.push({ k: '安全等级', v: String(d.安全等级 || d.danger_level) });
  if (d.适合境界 || d.suitable_for) kvs.push({ k: '适合境界', v: String(d.适合境界 || d.suitable_for) });
  if (d.控制势力 || d.controlled_by) kvs.push({ k: '控制势力', v: String(d.控制势力 || d.controlled_by) });
  return { level: typeName(d.type || d.类型), title, desc, kvs, chips: [] };
};

const cards = computed<InfoCard[]>(() => chain.value.map(toCard));

// ─── 未收录地点 ───
const addUnmapped = async (n: UnmappedNpc) => {
  const name = await unmapped.add(n);
  if (!name) return;
  // 补录也是一次「用户改动」：同样另存一个版本，并让存档跟着用新版名
  const archived = archiveCurrentMap();
  toast.success(archived ? `已将「${name}」添加到世界地图，另存为《${archived}》` : `已将「${name}」添加到世界地图`);
};

// ─── 手动添加地点 ───
// 只填名称 / 类型 / 所属 / 描述，坐标由「所属」的范围推算，也可以在图上点一下强制指定。
// 存的是 世界.信息.地点信息 里的一条，字段口径与未收录地点补录（addWorldLocation）完全一致。
const POI_TYPES = ['城镇坊市', '名山大川', '宗门势力', '洞天福地', '奇珍异地', '凶险之地', '其他特殊'];

const addOpen = ref(false);
const picking = ref(false);
const saving = ref(false);
const picked = ref<{ x: number; y: number } | null>(null);
const draft = reactive({ name: '', type: POI_TYPES[0], owner: '', desc: '' });

const toggleLib = () => {
  libOpen.value = !libOpen.value;
  if (libOpen.value) addOpen.value = false;
};

const toggleAdd = () => {
  addOpen.value = !addOpen.value;
  if (!addOpen.value) {
    picking.value = false;
    return;
  }
  libOpen.value = false;
  // 默认落在玩家当前所在的区域，省得每次手选
  if (!draft.owner) {
    const pos = map.resolvePlayerCoordinates(gs.location);
    const near = pos ? resolveRegion(pos) : null;
    const hit = near ? ownerOptions.value.find((o) => o.kind === 'region' && o.name === String((near as any).名称 || '')) : null;
    draft.owner = hit?.value || ownerOptions.value[0]?.value || '';
  }
};

const closeAdd = () => {
  addOpen.value = false;
  picking.value = false;
};

interface OwnerOption {
  value: string;
  label: string;
  kind: 'region' | 'continent';
  name: string;
  continent: string;
  bounds: any[];
}

/** 所属候选：区域优先（它就是「地点」的上一级），没有区域再退回大陆 */
const ownerOptions = computed<OwnerOption[]>(() => {
  const wi = worldInfoNow();
  const regions: any[] = Array.isArray(wi?.区域信息) ? wi.区域信息 : [];
  const continents: any[] = Array.isArray(wi?.大陆信息) ? wi.大陆信息 : [];
  const out: OwnerOption[] = [];
  for (const r of regions) {
    const name = String(r?.名称 || '').trim();
    if (!name) continue;
    const continent = String(r?.所在大陆 || '');
    out.push({
      value: `region:${name}`,
      label: `区域 · ${name}${continent ? `（${continent}）` : ''}`,
      kind: 'region',
      name,
      continent,
      bounds: r?.区域边界 ?? [],
    });
  }
  for (const c of continents) {
    const name = String(c?.名称 || '').trim();
    if (!name) continue;
    out.push({
      value: `continent:${name}`,
      label: `大陆 · ${name}`,
      kind: 'continent',
      name,
      continent: name,
      bounds: c?.大洲边界 ?? c?.continent_bounds ?? [],
    });
  }
  return out;
});

const placeHint = computed(() => {
  if (picked.value) return '落点用你在图上点选的位置。';
  const o = ownerOptions.value.find((x) => x.value === draft.owner);
  if (o && Array.isArray(o.bounds) && o.bounds.length >= 3) return `自动落在「${o.name}」范围内，并尽量避开已有地点。`;
  if (o) return `「${o.name}」没有边界数据，自动落在其中心附近。`;
  return '没选所属也没点选时，落在当前视野中心。';
});

/**
 * 把当前地图另存成库里的新版本（XX世界 → XX世界V1 → XX世界V2 …），
 * 并把当前地图改名为这一版，下次再改就从它往上加。
 * 失败只记日志 —— 另存不了也不该挡住玩家往地图上加东西。
 */
const archiveMap = (info: any): string => {
  if (!info) return '';
  try {
    const archived = saveMapVersion(info, '改动另存');
    if (archived?.name) {
      // 当前地图跟着改成新版名，下次再改就从这一版往上加
      info.世界名称 = archived.name;
      return archived.name;
    }
  } catch (e) {
    console.warn('[地图] 另存版本失败（改动仍在当前存档里）:', e);
  }
  return '';
};

const archiveCurrentMap = (): string => archiveMap(worldInfoNow());

const validPoints = (poly: any) =>
  (Array.isArray(poly) ? poly : [])
    .map((p) => {
      // 边界点两种写法都存在：{x,y} 与 [x,y]
      if (Array.isArray(p)) return { x: Number(p[0]), y: Number(p[1]) };
      return { x: Number(p?.x), y: Number(p?.y) };
    })
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

/** 已有地点坐标：自动落点时用来避让，免得新点跟旧地名叠成一片 */
const existingPoiPoints = () => {
  const wi = worldInfoNow();
  const arr = [
    ...(Array.isArray(wi?.地点信息) ? wi.地点信息 : []),
    ...(Array.isArray(wi?.势力信息) ? wi.势力信息 : []),
  ];
  return arr
    .map((l: any) => ({ x: Number(l?.坐标?.x ?? l?.coordinates?.x), y: Number(l?.坐标?.y ?? l?.coordinates?.y) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
};

/** 多边形内部取一点：先找包围盒栅格里离已有地点最远的那个，全落空再退回重心 */
const positionInside = (poly: any[], avoid: { x: number; y: number }[]) => {
  const pts = validPoints(poly);
  if (pts.length < 3) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const steps = 16;
  const inside: { x: number; y: number }[] = [];
  for (let i = 1; i < steps; i += 1) {
    for (let j = 1; j < steps; j += 1) {
      const x = minX + ((maxX - minX) * i) / steps;
      const y = minY + ((maxY - minY) * j) / steps;
      if (pointInPolygon(x, y, pts)) inside.push({ x, y });
    }
  }
  if (!inside.length) return null;
  let best = inside[0];
  let bestGap = -1;
  for (const p of inside) {
    let gap = Infinity;
    for (const a of avoid) gap = Math.min(gap, Math.hypot(a.x - p.x, a.y - p.y));
    if (gap === Infinity) gap = 9999;
    if (gap > bestGap) {
      bestGap = gap;
      best = p;
    }
  }
  return best;
};

const autoPosition = (owner: OwnerOption | null) => {
  const cfg = map.mapRenderConfig.value;
  const avoid = existingPoiPoints();
  if (owner && Array.isArray(owner.bounds) && owner.bounds.length >= 3) {
    const p = positionInside(owner.bounds, avoid);
    if (p) return p;
    const pts = validPoints(owner.bounds);
    if (pts.length) {
      return {
        x: pts.reduce((s, q) => s + q.x, 0) / pts.length,
        y: pts.reduce((s, q) => s + q.y, 0) / pts.length,
      };
    }
  }
  const vp = manager?.getViewportState();
  return vp ? { x: vp.x, y: vp.y } : { x: cfg.width / 2, y: cfg.height / 2 };
};

const startPick = () => {
  if (!manager) {
    toast.error('地图还没准备好，稍等一下');
    return;
  }
  picking.value = true;
};

const onPickClick = (e: MouseEvent) => {
  picking.value = false;
  if (!manager) return;
  const p = manager.clientToWorld(e.clientX, e.clientY);
  const cfg = map.mapRenderConfig.value;
  picked.value = {
    x: Math.max(0, Math.min(cfg.width, p.x)),
    y: Math.max(0, Math.min(cfg.height, p.y)),
  };
};

const saveNewPoi = async () => {
  if (saving.value) return;
  const name = draft.name.trim();
  if (!name) {
    toast.error('先给这个地点起个名字');
    return;
  }
  const wi = worldInfoNow();
  if (!wi) {
    toast.error('当前没有地图数据，先从地图库导入一张');
    return;
  }
  const all = [
    ...(Array.isArray((wi as any).地点信息) ? (wi as any).地点信息 : []),
    ...(Array.isArray((wi as any).势力信息) ? (wi as any).势力信息 : []),
  ];
  if (all.some((l: any) => String(l?.名称 ?? l?.name ?? '').trim() === name)) {
    toast.error(`地图上已经有「${name}」了`);
    return;
  }

  const owner = ownerOptions.value.find((o) => o.value === draft.owner) ?? null;
  const raw = picked.value ?? autoPosition(owner);
  const cfg = map.mapRenderConfig.value;
  // 兜一层：算不出有限值就落回视野中心，绝不能让 {x:undefined} 进存档
  const safe = Number.isFinite(raw?.x) && Number.isFinite(raw?.y)
    ? raw
    : (manager?.getViewportState() ?? { x: cfg.width / 2, y: cfg.height / 2 });
  const coordinates = {
    x: Math.round(Math.max(0, Math.min(cfg.width, Number(safe.x) || cfg.width / 2))),
    y: Math.round(Math.max(0, Math.min(cfg.height, Number(safe.y) || cfg.height / 2))),
  };
  console.log('[地图] 手动添加地点落点', { owner: owner?.name ?? '(未指定)', raw, coordinates });

  const poi = {
    名称: name,
    类型: draft.type,
    描述: draft.desc.trim(),
    // 「位置」写区域名，地图页点开时靠它串出 大陆 → 区域 → 地点 这条链
    位置: owner?.kind === 'region' ? owner.name : '',
    所属大陆: owner?.continent || '',
    坐标: coordinates,
    来源: '手动添加',
  };
  const next = {
    ...(wi as any),
    地点信息: [...(Array.isArray((wi as any).地点信息) ? (wi as any).地点信息 : []), poi],
  };

  saving.value = true;
  try {
    // 用户改动过的地图另存为库里的新版本：XX世界 → XX世界V1 → XX世界V2 …
    // 原条目不动；存档跟着用新版名，下一次再改就从这一版往上加。
    const archivedName = archiveMap(next);
    if (!map.saveCurrentWorldInfo(next as any)) return;
    closeAdd();
    draft.name = '';
    draft.desc = '';
    picked.value = null;
    toast.success(archivedName
      ? `已把「${name}」加到地图上，另存为《${archivedName}》`
      : `已把「${name}」加到地图上`);
    // 落盘要走一次完整存档；这一步内部可能连带重算状态、重画地图，
    // 所以视角统一放到最后再落，避免被存档过程中的一次重绘顶回全图。
    try {
      const ok = await gs.saveGame();
      if (!ok) console.warn('[地图] 新增地点后落盘未确认，若重启后丢失请在游戏内手动保存');
    } catch (e) {
      console.warn('[地图] 新增地点后落盘失败（地图上已生效）:', e);
    }
    pendingFocus = coordinates;
    await nextTick();
    if (pendingFocus) {
      // watch 没触发（例如长度恰好没变）时兜底
      renderData(true, false);
      focusOn(coordinates);
    }
  } finally {
    saving.value = false;
  }
};
</script>

<style scoped>
.map-page {
  position: relative;
  height: 100%;
  min-height: 0;
  margin: 0.75rem 0 0;
  overflow: hidden;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--gm-block);
}

.canvas-wrap {
  position: absolute;
  inset: 0;
}

/* 载入遮罩：压住画布，等首帧落位再撤。z-index 高于画布、低于浮动工具条 */
.map-loading {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  background: var(--gm-paper-bg);
  color: var(--cc-text-3);
  font-size: 13px;
  letter-spacing: 0.1em;
  pointer-events: none;
}

.canvas-wrap canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.float {
  position: absolute;
  z-index: 10;
  border: 1px solid var(--cc-border-strong);
  border-radius: 8px;
  background: color-mix(in srgb, var(--cc-solid-bg) 90%, transparent);
  box-shadow: 0 10px 28px -12px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(6px);
}

.toolbar {
  top: 12px;
  left: 12px;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  max-width: min(520px, calc(100% - 24px));
  padding: 0.7rem 0.8rem;
}

/* 地图库抽屉：挂在工具条下方，独立滚动，别把画布撑变形 */
.map-lib {
  top: calc(12px + 148px);
  left: 12px;
  z-index: 11;
  width: min(430px, calc(100% - 24px));
  max-height: calc(100% - 190px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.7rem 0.8rem;
}

.map-lib-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 12.5px;
}

/* 添加地点：与地图库同一条竖线，两者互斥只开一个 */
.map-add {
  top: calc(12px + 148px);
  left: 12px;
  z-index: 11;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  width: min(360px, calc(100% - 24px));
  max-height: calc(100% - 190px);
  overflow-y: auto;
  padding: 0.7rem 0.8rem;
}

.ma-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.ma-row-area {
  align-items: flex-start;
}

.ma-label {
  flex: 0 0 40px;
  font-size: 12.5px;
  color: var(--cc-text-2);
}

.ma-label em {
  color: var(--cc-danger);
  font-style: normal;
}

.ma-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 5px;
  background: var(--cc-inset);
  color: var(--cc-text);
  font: inherit;
  font-size: 12.5px;
}

.ma-input:focus {
  outline: none;
  border-color: var(--cc-border-strong);
}

.ma-area {
  height: auto;
  padding: 0.4rem 0.5rem;
  line-height: 1.55;
  resize: vertical;
}

.ma-pos {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
}

.ma-coord {
  font-size: 12px;
  color: var(--cc-text-3);
  font-variant-numeric: tabular-nums;
}

.ma-tip {
  margin: 0;
  padding-left: 45px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--cc-text-3);
}

.ma-ops {
  display: flex;
  gap: 0.4rem;
  padding-top: 0.1rem;
}

/* 点选落点：盖在画布上吞掉这一次点击，面板（z-index 10+）仍在它上面可点 */
.pick-layer {
  position: absolute;
  inset: 0;
  z-index: 6;
  cursor: crosshair;
  background: color-mix(in srgb, var(--cc-solid-bg) 12%, transparent);
}

.world {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.world b {
  font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
  font-size: 22px;
  font-weight: 400;
  letter-spacing: 0.15em;
}

.world small {
  overflow: hidden;
  font-size: 12px;
  color: var(--cc-text-2);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.realm-row,
.tool-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

/* 定位状态提示条 */
.loc-tip {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  margin: 0;
  padding-top: 0.45rem;
  border-top: 1px solid var(--gm-line);
  font-size: 12px;
  line-height: 1.5;
  color: var(--cc-text-2);
}

/* 地图页是灰度场，提示靠图标与文案分辨，不再用琥珀/青绿去抢注意力 */
.loc-tip.warn {
  color: var(--ui-fg-2);
}

.loc-tip.ok {
  color: var(--ui-fg-2);
}

.loc-tip button {
  padding: 0;
  border: none;
  background: none;
  color: var(--ui-fg);
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.loc-tip button:hover {
  color: var(--cc-text);
}

.badge {
  top: 12px;
  right: 12px;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.45rem 0.8rem;
  color: var(--ui-fg-2);
  font-size: 13px;
  cursor: pointer;
}

.badge b {
  font-weight: 600;
}

.badge.active {
  border-color: var(--cc-warning);
}

.legend {
  right: 12px;
  bottom: 12px;
  min-width: 128px;
  padding: 0.4rem 0.7rem 0.55rem;
}

.legend.shut {
  padding-bottom: 0.4rem;
}

.legend-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  color: var(--cc-text-2);
  font-size: 12px;
  letter-spacing: 0.3em;
  cursor: pointer;
}

.legend-head svg {
  transition: transform 0.2s ease;
}

.legend-head svg.flip {
  transform: rotate(180deg);
}

.legend ul {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0.45rem 0 0;
  padding: 0;
  font-size: 12px;
  color: var(--cc-text);
  list-style: none;
}

.legend li {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.init {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(4, 8, 16, 0.25);
}

.init-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.7rem;
  width: min(420px, 100%);
  padding: 1.75rem 1.5rem;
  border: 1px solid var(--cc-border-strong);
  border-radius: 8px;
  background: var(--cc-solid-bg);
  text-align: center;
}

.init-glyph {
  font-family: var(--cc-calligraphy);
  font-size: 64px;
  line-height: 1;
  color: rgba(var(--cc-gold-rgb), 0.35);
}

.init-card h3 {
  margin: 0;
  font-size: 18px;
  letter-spacing: 0.15em;
}

.init-card p {
  margin: 0;
  font-size: 14px;
  line-height: 1.7;
  color: var(--cc-text-2);
}

/* ---------- 信息抽屉 ---------- */
.info {
  position: absolute;
  top: 12px;
  right: 12px;
  bottom: 12px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  width: min(380px, calc(100% - 24px));
  border: 1px solid var(--cc-border-strong);
  border-radius: 8px;
  background: var(--cc-solid-bg);
  box-shadow: -12px 0 32px -12px rgba(0, 0, 0, 0.45);
}

.info-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.7rem 0.6rem 0.6rem 1.1rem;
  border-bottom: 1px solid var(--gm-line);
}

.info-head h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
  font-size: 24px;
  font-weight: 400;
  letter-spacing: 0.12em;
}

.info-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.9rem 1.1rem;
}

.info-type {
  margin: 0 0 0.5rem;
  font-size: 13px;
  letter-spacing: 0.2em;
  color: var(--cc-gold);
}

.info-kv {
  margin-top: 0.9rem;
}

.info-kv small {
  color: var(--cc-text-2);
}

/* 抽屉里按层级铺开：大陆 → 区域 → 地点，越往下越具体 */
.chain-node + .chain-node {
  margin-top: 1.1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--gm-line);
}

.chain-name {
  margin: 0 0 0.4rem;
  font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
  font-size: 18px;
  font-weight: 400;
  letter-spacing: 0.1em;
}

/* 上级（大陆、区域）只是交代背景，正文压到几行，把版面留给真正点中的那一层 */
.chain-lead .gm-prose {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.8rem;
}

.unmapped {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin: 0.8rem 0 0;
  padding: 0;
  list-style: none;
}

.um {
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
}

.um-main {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.um-main b {
  font-size: 15px;
  font-weight: 600;
}

.um-main small {
  font-size: 12px;
  color: var(--cc-text-2);
}

.um-fallback {
  color: var(--cc-text-3) !important;
}

.um-ops {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  margin-top: 0.5rem;
}

.um-err {
  margin: 0.4rem 0 0;
  font-size: 12px;
  color: var(--cc-danger);
}

@media (max-width: 768px) {
  .map-page {
    margin-top: 0.5rem;
  }

  .toolbar {
    right: 12px;
    max-width: none;
  }

  .badge {
    top: auto;
    bottom: 12px;
    left: 12px;
    right: auto;
  }

  .legend {
    display: none;
  }

  .info {
    top: auto;
    left: 12px;
    width: auto;
    max-height: 60%;
  }
}
</style>
