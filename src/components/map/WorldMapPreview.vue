<!--
  世界地图预览（共享组件）

  为什么要有这个文件：
    创角第 2 步「勘定山河」和游戏内「地图库」抽屉，各写了一份几乎一样的 SVG 预览：
    地形 → 大陆 → 区域 → 道路 → 地点，外加 viewBox 缩放与拖拽。
    同一件事维护两遍，改一次颜色/加一层道路就要改两个文件，还容易只改一半
    （2026-11-24 就出现过：游戏内调通了 roads，创角页还是灰的、也没有道路）。

  职责边界：
    这里只画「静态预览」——给玩家看形状、认位置、点选地点。
    真正的游戏地图仍然是 WorldMapPage + gameMapManager(PIXI)：
    那边要点上百个可交互图元、跟着 NPC 移动、按主题重新着色，SVG 撑不住，不并入。

  数据约定：
    info 是 WorldInfo（大陆信息 / 区域信息 / 地点信息 / 地形信息 / 道路信息 / 地图配置）。
    没有配色时用内置的淡灰兜底，老地图观感不变。
-->
<template>
  <div ref="hostRef" class="wmp" :class="{ dragging }">
    <div
      class="wmp-stage"
      @wheel.prevent="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerAbort"
      @pointerleave="onPointerAbort"
    >
      <div class="wmp-zoom-layer" :style="layerStyle">
        <svg class="wmp-svg" :viewBox="svgViewBox" preserveAspectRatio="none" role="img" :aria-label="ariaLabel">
          <rect :width="canvas.w" :height="canvas.h" fill="transparent" />

          <!-- 底图：城市轮廓 / 河流，画在最下层 -->
          <polygon
            v-for="(t, ti) in terrains"
            :key="'t' + ti"
            :points="t.points"
            :fill="t.color || '#eae6d9'"
            :fill-opacity="t.type === 'water' ? 0.5 : 0.42"
            :stroke="t.type === 'water' ? t.color : 'none'"
            :stroke-width="strokeW * 0.5"
            stroke-linejoin="round"
          />

          <!-- 大陆 -->
          <polygon
            v-for="(r, ri) in regions"
            :key="'r' + ri"
            :points="r.points"
            :fill="fillOf(r.color, regionFallback(ri))"
            :fill-opacity="isHighlightRegion(r.name) ? 0.85 : 0.62"
            :stroke="isHighlightRegion(r.name) ? '#1f1f1f' : 'rgba(0, 0, 0, 0.28)'"
            :stroke-width="isHighlightRegion(r.name) ? strokeW * 2.2 : strokeW"
            stroke-linejoin="round"
            :class="{ 'wmp-pick': pickable }"
          />
          <text
            v-for="(r, ri) in regions"
            :key="'rt' + ri"
            :x="r.cx"
            :y="r.cy"
            text-anchor="middle"
            class="wmp-region-label"
            :style="{ fontSize: labelPx(2.8, 18, 5) + 'px' }"
          >{{ r.name }}</text>

          <!-- 地理分区（区/县/街区） -->
          <template v-if="subRegions.length">
            <polygon
              v-for="(s, si) in subRegions"
              :key="'s' + si"
              :points="s.points"
              :fill="fillOf(s.color, subRegionFallback(si))"
              fill-opacity="0.55"
              stroke="rgba(0, 0, 0, 0.2)"
              :stroke-width="strokeW * 0.6"
              stroke-linejoin="round"
            />
            <text
              v-for="(s, si) in subRegions"
              :key="'st' + si"
              :x="s.cx"
              :y="s.cy"
              text-anchor="middle"
              class="wmp-sub-label"
              :style="{ fontSize: labelPx(2.0, 14) + 'px' }"
            >{{ s.name }}</text>
          </template>

          <!-- 道路网：区域之上、地点之下（与游戏内 addRoad 的图层顺序一致） -->
          <polyline
            v-for="(rd, di) in roads"
            :key="'rd' + di"
            :points="rd.points"
            fill="none"
            :stroke="rd.isHighway ? 'rgba(20, 20, 20, 0.62)' : 'rgba(20, 20, 20, 0.45)'"
            :stroke-width="rd.width"
            stroke-linejoin="round"
            stroke-linecap="round"
          />

          <!-- 地点 -->
          <g v-for="(p, pi) in pois" :key="'p' + pi" class="wmp-poi">
            <circle
              :cx="p.x"
              :cy="p.y"
              :r="isHighlightLocation(p.name) ? poiR * 1.7 : poiR"
              :fill="isHighlightLocation(p.name) ? '#1f1f1f' : '#5c5c5c'"
              stroke="#ffffff"
              :stroke-width="poiR / 3.5"
              :class="{ 'wmp-pick': pickable }"
            />
            <text
              :x="p.x"
              :y="p.y - poiR * 2"
              text-anchor="middle"
              class="wmp-poi-label"
              :style="{ fontSize: labelPx(1.8, 12) + 'px' }"
            >{{ p.name }}</text>
          </g>
        </svg>
      </div>
    </div>

    <!-- 覆盖层：宿主要画「不随缩放变大」的标记（如出生点脉冲环）时用。
         插槽把画布坐标 → 容器像素的换算函数交出去，标记大小由宿主自己定。 -->
    <div v-if="$slots.overlay" class="wmp-overlay">
      <slot name="overlay" :to-screen="toScreen" />
    </div>

    <!-- 缩放控件（可选：地图库抽屉自带一套工具栏，创角页要这组按钮） -->
    <div v-if="showControls" class="wmp-controls">
      <button type="button" title="放大" @click.stop="zoomBy(1.45)">+</button>
      <button type="button" title="缩小" @click.stop="zoomBy(1 / 1.45)">−</button>
      <button type="button" title="重置" @click.stop="resetView">⟲</button>
    </div>

    <div v-if="showReadout" class="wmp-readout">{{ Math.round(scale * 100) }}%</div>

    <p v-if="empty" class="wmp-empty">这张地图没有坐标数据，无法渲染预览。</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

interface Props {
  /** WorldInfo（大陆信息 / 区域信息 / 地点信息 / 地形信息 / 道路信息 / 地图配置） */
  info: any;
  /** 要高亮的区域名（创角页用来标出生区域） */
  highlightRegions?: string[];
  /** 要高亮的地点名（创角页用来标出生点） */
  highlightLocations?: string[];
  /** 是否显示右下角缩放按钮 */
  showControls?: boolean;
  /** 是否显示缩放百分比 */
  showReadout?: boolean;
  /** 地点/区域是否可点击（点击后 emit 出去，由宿主决定选中逻辑） */
  pickable?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  highlightRegions: () => [],
  highlightLocations: () => [],
  showControls: true,
  showReadout: false,
  pickable: false,
});

const emit = defineEmits<{
  (e: 'pick-location', poi: PreviewPoi): void;
  (e: 'pick-region', name: string, at: { x: number; y: number }): void;
  (e: 'pick-miss'): void;
  (e: 'view-change', scale: number): void;
}>();

/* ---------------- 几何 + 配色 ---------------- */

const REGION_FALLBACK = ['#e6e6e6', '#dcdcdc', '#d2d2d2', '#ececec', '#e0e0e0', '#d6d6d6', '#eaeaea', '#cfcfcf'];
const SUB_FALLBACK = ['#f1f1f1', '#e9e9e9', '#e2e2e2', '#f4f4f4', '#ececec', '#e4e4e4', '#efefef', '#e7e7e7'];
const regionFallback = (i: number) => REGION_FALLBACK[i % REGION_FALLBACK.length];
const subRegionFallback = (i: number) => SUB_FALLBACK[i % SUB_FALLBACK.length];

/**
 * 填色：**尊重地图 JSON 自带的颜色**。
 *
 * 之前两个预览各有自己的「去色」实现（按亮度折成淡灰），理由是
 * 「暖棕青绿铺在白底上会显脏」。结果玩家看到的永远是灰块 ——
 * 用户 2026-11-24 明确要求按 JSON 里的颜色显示。没有配色时才用淡灰兜底。
 */
function fillOf(input: unknown, fallback: string): string {
  if (!input) return fallback;
  const raw = String(input).trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) return raw;
  if (/^rgba?\(/i.test(raw)) return raw;
  return fallback;
}

const canvas = computed(() => ({
  w: Number(props.info?.地图配置?.width) || 10000,
  h: Number(props.info?.地图配置?.height) || 10000,
}));

/** 线宽按画布尺寸缩放：5000 与 20000 的画布看起来才一样粗 */
const strokeW = computed(() => Math.max(4, Math.round(canvas.value.w / 700)));
/** 地点圆点半径：整张图常有几百个点，按原尺寸铺开就是一片实心圆 */
const poiR = computed(() => Math.max(7, Math.round(canvas.value.w / 960)));

const ariaLabel = computed(() => String(props.info?.世界名称 || '世界地图'));

const toPts = (raw: unknown) =>
  (Array.isArray(raw) ? raw : [])
    .map((p: any) => ({ x: Number(p?.x ?? p?.[0]), y: Number(p?.y ?? p?.[1]) }))
    .filter((p: { x: number; y: number }) => Number.isFinite(p.x) && Number.isFinite(p.y));

const centerOf = (pts: { x: number; y: number }[]) => ({
  cx: Math.round(pts.reduce((s, p) => s + p.x, 0) / pts.length),
  cy: Math.round(pts.reduce((s, p) => s + p.y, 0) / pts.length),
});

interface Shape {
  name: string;
  points: string;
  cx: number;
  cy: number;
  color: string;
  /** 原始坐标，供命中检测用（ploygon 的 points 字符串没法直接做射线判断） */
  pts: { x: number; y: number }[];
}

const terrains = computed(() => {
  const list = Array.isArray(props.info?.地形信息) ? props.info.地形信息 : [];
  return list
    .map((t: any) => {
      const pts = toPts(t?.边界 ?? t?.points);
      if (pts.length < 3) return null;
      return {
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        type: String(t?.类型 || t?.type || 'land'),
        color: String(t?.颜色 || t?.color || ''),
      };
    })
    .filter((t: any): t is { points: string; type: string; color: string } => !!t);
});

const regions = computed<Shape[]>(() => {
  const list = Array.isArray(props.info?.大陆信息) ? props.info.大陆信息 : [];
  return list
    .map((c: any) => {
      const pts = toPts(c?.大洲边界 ?? c?.continent_bounds);
      if (pts.length < 3) return null;
      return {
        name: String(c?.名称 || c?.name || ''),
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        ...centerOf(pts),
        color: String(c?.颜色 || c?.color || ''),
        pts,
      };
    })
    .filter((r: Shape | null): r is Shape => !!r);
});

const subRegions = computed<Shape[]>(() => {
  const list = Array.isArray(props.info?.区域信息) ? props.info.区域信息 : [];
  return list
    .map((r: any) => {
      const pts = toPts(r?.区域边界 ?? r?.territoryBounds);
      if (pts.length < 3) return null;
      return {
        name: String(r?.名称 || r?.name || ''),
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        ...centerOf(pts),
        color: String(r?.颜色 || r?.color || ''),
        pts,
      };
    })
    .filter((r: Shape | null): r is Shape => !!r);
});

interface RoadShape { points: string; width: number; isHighway: boolean }

/**
 * 道路网。
 *
 * 抽稀：城市地图常有上百条路、每条上百个点，原样塞进 SVG 会多出近两万个坐标，
 * 拖动手感会掉。每 3 点取 1 点（保留首尾），视觉上看不出差别。
 */
const roads = computed<RoadShape[]>(() => {
  const list = Array.isArray(props.info?.道路信息) ? props.info.道路信息 : [];
  return list
    .map((r: any) => {
      const pts = toPts(r?.路径 ?? r?.points);
      if (pts.length < 2) return null;
      const thin = pts.filter((_: unknown, i: number) => i % 3 === 0 || i === pts.length - 1);
      return {
        points: thin.map((p) => `${p.x},${p.y}`).join(' '),
        width: Math.max(5, Math.round((Number(r?.宽度) || 4) * 0.8)),
        isHighway: String(r?.等级 || r?.class || '').toLowerCase().includes('highway'),
      };
    })
    .filter((r: RoadShape | null): r is RoadShape => !!r);
});

/**
 * 地点。raw 是 JSON 里的原始条目 —— 宿主（地图库）要靠它取「类型 / 描述」
 * 做详情卡，组件本身不关心这些字段。
 */
interface PreviewPoi {
  name: string;
  x: number;
  y: number;
  raw: any;
}

const pois = computed<PreviewPoi[]>(() => {
  const list = Array.isArray(props.info?.地点信息) ? props.info.地点信息 : [];
  return list
    .map((l: any) => {
      const x = Number(l?.coordinates?.x ?? l?.坐标?.x);
      const y = Number(l?.coordinates?.y ?? l?.坐标?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { name: String(l?.名称 || l?.name || ''), x, y, raw: l };
    })
    .filter((p: PreviewPoi | null): p is PreviewPoi => !!p);
});

const empty = computed(() => !regions.value.length && !subRegions.value.length && !pois.value.length);

const isHighlightRegion = (name: string) => props.highlightRegions.includes(name);
const isHighlightLocation = (name: string) => props.highlightLocations.includes(name);

/* ---------------- 缩放 / 平移 ---------------- */
// 做法：图层尺寸固定为「画布适配预览框」后的像素尺寸，缩放平移全部通过改 viewBox 实现。
// 浏览器按当前视野重新栅格化矢量图，放多大都不糊（CSS scale 会拉糊位图）。
const hostRef = ref<HTMLElement>();
const MIN_SCALE = 1;
const MAX_SCALE = 14;
const scale = ref(1);
/** 视野左上角在画布坐标系里的位置 */
const vx = ref(0);
const vy = ref(0);
const dragging = ref(false);
/** 画布「适配预览框」后的基准像素尺寸 */
const base = ref({ w: 0, h: 0 });

const viewW = computed(() => canvas.value.w / scale.value);
const viewH = computed(() => canvas.value.h / scale.value);
const svgViewBox = computed(() => `${vx.value} ${vy.value} ${viewW.value} ${viewH.value}`);
const layerStyle = computed(() => ({ width: `${base.value.w || 1}px`, height: `${base.value.h || 1}px` }));

/** 一个画布单位对应多少屏幕像素（文字写在画布坐标系里，字号要自己换算） */
const screenPerUnit = computed(() => ((base.value.w || 0) * scale.value) / (canvas.value.w || 1));

/** 标签字号：以圆点为基准换算成屏幕像素，夹在 [下限, 上限] 之间 */
function labelPx(ratio: number, cap: number, floor = 3) {
  const world = poiR.value * ratio;
  const per = screenPerUnit.value;
  if (!per || !Number.isFinite(per)) return world;
  return Math.min(Math.max(world, floor / per), cap / per);
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function measure() {
  const el = hostRef.value;
  if (!el) return;
  const boxW = el.clientWidth || 0;
  const boxH = el.clientHeight || 0;
  if (!boxW || !boxH) return;
  const ratio = canvas.value.w / canvas.value.h;
  const fitW = Math.min(boxW, boxH * ratio);
  const fitH = fitW / ratio;
  base.value = { w: fitW, h: fitH };
  clampView();
}

function clampView() {
  const maxX = Math.max(0, canvas.value.w - viewW.value);
  const maxY = Math.max(0, canvas.value.h - viewH.value);
  vx.value = clamp(vx.value, 0, maxX);
  vy.value = clamp(vy.value, 0, maxY);
}

function zoomAt(px: number, py: number, factor: number) {
  const el = hostRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const before = viewW.value;
  const next = clamp(scale.value * factor, MIN_SCALE, MAX_SCALE);
  if (next === scale.value) return;
  // 以鼠标位置为锚点：锚点下的画布坐标在缩放前后保持不变
  const anchorX = vx.value + (px / (rect.width || 1)) * before;
  const anchorY = vy.value + (py / (rect.height || 1)) * viewH.value;
  scale.value = next;
  vx.value = anchorX - (px / (rect.width || 1)) * viewW.value;
  vy.value = anchorY - (py / (rect.height || 1)) * viewH.value;
  clampView();
}

function zoomBy(factor: number) {
  const el = hostRef.value;
  if (!el) return;
  zoomAt((el.clientWidth || 0) / 2, (el.clientHeight || 0) / 2, factor);
}

function resetView() {
  scale.value = 1;
  vx.value = 0;
  vy.value = 0;
  clampView();
}

/** 把某个画布坐标移到视野正中（宿主选中一个地点后自动聚焦） */
function focusOn(p: { x: number; y: number } | null | undefined, targetScale = 3) {
  if (!p) return;
  if (!base.value.w) return;
  scale.value = clamp(Math.max(scale.value, targetScale), MIN_SCALE, MAX_SCALE);
  vx.value = p.x - viewW.value / 2;
  vy.value = p.y - viewH.value / 2;
  clampView();
}

function onWheel(e: WheelEvent) {
  const el = hostRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
}

let dragStart = { x: 0, y: 0, vx: 0, vy: 0 };
/** 拖动过就不算点选，避免平移松手时误选一个地点 */
let movedSinceDown = false;
/**
 * 这一次按下是否发生在图上。
 *
 * 只有「在图上按下 → 在图上松开」才算一次点选。
 * 没有这个标记时，指针从外面划进来再松开（或 capture 丢失后的补偿事件）
 * 也会走命中检测，出生点会莫名其妙跳到鼠标停下的地方。
 */
let downOnStage = false;

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  downOnStage = true;
  movedSinceDown = false;
  // 未放大时没有可平移的空间，别抢指针，否则地点点击要绕一圈才生效
  if (scale.value <= MIN_SCALE) return;
  dragging.value = true;
  dragStart = { x: e.clientX, y: e.clientY, vx: vx.value, vy: vy.value };
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
}

function onPointerMove(e: PointerEvent) {
  if (!dragging.value) return;
  const el = hostRef.value;
  if (!el) return;
  if (Math.abs(e.clientX - dragStart.x) > 4 || Math.abs(e.clientY - dragStart.y) > 4) movedSinceDown = true;
  // 屏幕位移 → 画布位移：按 viewBox 与显示尺寸的比例换算
  const perX = viewW.value / (el.clientWidth || 1);
  const perY = viewH.value / (el.clientHeight || 1);
  vx.value = dragStart.vx - (e.clientX - dragStart.x) * perX;
  vy.value = dragStart.vy - (e.clientY - dragStart.y) * perY;
  clampView();
}

/* ---------------- 点选命中检测 ---------------- */

/**
 * 为什么不用 SVG 元素上的 @click：
 * 放大后会 setPointerCapture，click 被重定向到容器，多边形和圆点的 click 根本不触发。
 * 所以选址统一在 pointerup 里做几何判断，不依赖 DOM 事件冒泡。
 */
function inPolygon(x: number, y: number, pts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 屏幕坐标 → 画布坐标（toScreen 的逆运算） */
function toCanvas(clientX: number, clientY: number): { x: number; y: number } | null {
  const el = hostRef.value;
  if (!el || !base.value.w) return null;
  const rect = el.getBoundingClientRect();
  const left = ((rect.width || 0) - base.value.w) / 2;
  const top = ((rect.height || 0) - base.value.h) / 2;
  const x = vx.value + ((clientX - rect.left - left) / base.value.w) * viewW.value;
  const y = vy.value + ((clientY - rect.top - top) / base.value.h) * viewH.value;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function hitTest(pt: { x: number; y: number }): { kind: 'location'; poi: PreviewPoi } | { kind: 'region'; name: string } | null {
  // 地点优先：命中半径按屏幕 14px 折算，缩小时也好点
  const pad = Math.max(poiR.value * 1.8, (14 * viewW.value) / (base.value.w || 1));
  let best: { poi: PreviewPoi; d: number } | null = null;
  for (const p of pois.value) {
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d <= pad && (!best || d < best.d)) best = { poi: p, d };
  }
  if (best) return { kind: 'location', poi: best.poi };
  for (const r of regions.value) {
    if (inPolygon(pt.x, pt.y, r.pts)) return { kind: 'region', name: r.name };
  }
  return null;
}

function onPointerUp(e: PointerEvent) {
  // 只有在图上按下过才算点选：鼠标从外面划进来、松手在图上不该选点
  if (!downOnStage) return;
  downOnStage = false;
  const wasDragging = dragging.value;
  dragging.value = false;
  if (wasDragging && movedSinceDown) {
    movedSinceDown = false;
    return;
  }
  movedSinceDown = false;
  if (e.button !== 0) return;
  if (!props.pickable) return;
  const pt = toCanvas(e.clientX, e.clientY);
  if (!pt) return;
  const hit = hitTest(pt);
  if (!hit) {
    emit('pick-miss');
    return;
  }
  if (hit.kind === 'location') emit('pick-location', hit.poi);
  else emit('pick-region', hit.name, pt);
}

/**
 * 指针被系统收走（离开画布 / 触摸被取消）时只做「收尾」，绝不判定点选。
 *
 * 以前这里和 pointerup 是同一个函数：鼠标一旦划出地图（比如去右侧改选项），
 * 就会拿「离开那一刻的坐标」跑一次命中检测，把出生点改到边缘去——
 * 表现就是「点完地图，点位还跟着鼠标跑」。出生点只该由一次真正的点击移动。
 */
function onPointerAbort() {
  downOnStage = false;
  movedSinceDown = false;
  dragging.value = false;
}

let ro: ResizeObserver | null = null;

/**
 * 画布坐标 → 容器内像素坐标。
 *
 * 图层宽度固定为 base.w（居中摆放），viewBox 负责把画布映射进来，
 * 所以换算要先把「居中留白」加回去，否则标记会整体偏到左上角。
 * 供 overlay 插槽使用：出生点这类标记必须按屏幕坐标定位，
 * 直接画在 SVG 里会跟着缩放到十几倍、糊成一大片。
 */
function toScreen(p: { x: number; y: number }): { x: number; y: number } {
  const el = hostRef.value;
  if (!el || !base.value.w) return { x: 0, y: 0 };
  const cw = el.clientWidth || 0;
  const ch = el.clientHeight || 0;
  const left = (cw - base.value.w) / 2;
  const top = (ch - base.value.h) / 2;
  return {
    x: left + ((p.x - vx.value) / (viewW.value || 1)) * base.value.w,
    y: top + ((p.y - vy.value) / (viewH.value || 1)) * base.value.h,
  };
}

onMounted(() => {
  measure();
  if (typeof ResizeObserver !== 'undefined' && hostRef.value) {
    ro = new ResizeObserver(() => measure());
    ro.observe(hostRef.value);
  }
});
onBeforeUnmount(() => {
  ro?.disconnect();
  ro = null;
});

// 换地图：重置视野，避免停在上一张图的坐标上
watch(
  () => props.info,
  () => {
    resetView();
    measure();
  }
);

// 宿主要显示「320%」这种读数，但缩放状态在组件内部，只能往外播
watch(scale, (v) => emit('view-change', v));

defineExpose({ resetView, zoomBy, focusOn });
</script>

<style scoped>
.wmp {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 240px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: #ffffff;
}

.wmp-stage {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  touch-action: none;
}

.wmp.dragging .wmp-stage {
  cursor: grabbing;
}

.wmp-zoom-layer {
  position: relative;
  flex-shrink: 0;
}

/* 覆盖层：铺满容器但不吃指针事件，宿主自己给标记加 pointer-events */
.wmp-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}

.wmp-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.wmp-region-label {
  fill: rgba(31, 31, 31, 0.55);
  font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
  letter-spacing: 2px;
  pointer-events: none;
}

.wmp-sub-label {
  fill: rgba(31, 31, 31, 0.42);
  font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
  pointer-events: none;
}

.wmp-poi-label {
  fill: rgba(20, 20, 20, 0.72);
  font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.9);
  stroke-width: 2px;
  pointer-events: none;
}

.wmp-pick {
  cursor: pointer;
}

.wmp-controls {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  z-index: 2;
}

.wmp-controls button {
  width: 30px;
  height: 30px;
  border: 1px solid rgba(0, 0, 0, 0.14);
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.94);
  color: #1f1f1f;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.wmp-controls button:hover {
  border-color: rgba(0, 0, 0, 0.3);
}

.wmp-readout {
  position: absolute;
  right: 12px;
  top: 12px;
  padding: 2px 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.9);
  color: rgba(31, 31, 31, 0.6);
  font-size: 12px;
  z-index: 2;
}

.wmp-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  color: rgba(31, 31, 31, 0.45);
  font-size: 13px;
}
</style>
