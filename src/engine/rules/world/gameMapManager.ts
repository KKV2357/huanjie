// Pixi.js 游戏地图管理器（不使用 pixi-viewport，手动实现交互）
import * as PIXI from 'pixi.js';
import type { GameMapConfig, GameCoordinates, MapTheme, ViewportState } from '@/schema/gameMap';
import type { WorldLocation } from '@/schema/location';
import type { CultivationContinent } from '@/schema/worldMap';
// [诊断] 非调试模式下 console.warn/log 会被 consolePatch 吞掉，地图绘制这类
// 「数据有但画不出来」的排查必须用 diagLog 才落得了盘。
import { diagLog } from '@/platform/native/consolePatch';

/**
 * 地图配色（仙侠风）：暗色「墨夜描金」/ 亮色「宣纸淡墨」，与 styles/game-theme.css 的令牌同源。
 * 只影响画面样式，不影响坐标与交互。
 */
interface MapPalette {
  bg: number;
  grid: number;
  gridAlpha: number;
  frame: number;
  continentFill: number;
  continentFillAlpha: number;
  continentLine: number;
  continentLabel: number;
  continentLabelAlpha: number;
  /**
   * 道路线颜色。
   *
   * 不能复用 continentLine：那是给「大陆边界」用的淡线，浅色主题下是 0x9e9e9e，
   * 叠在米色城市底图上（#eae6d9）几乎同色 —— 实测 163 条道路一条都看不出来，
   * 玩家会以为 roads 数据没生效。道路要的是「一眼能看见的细线」，所以单独给色。
   */
  roadLine: number;
  text: string;
  halo: string;
  inner: number;
  npc: number;
  player: number;
  playerRing: number;
  playerText: string;
  types: Record<string, number>;
}

// 地图上的文字统一用系统黑体：书法字体在小字号下笔画糊成一团，也压不住地名这种需要快读的信息
const MAP_FONT = "'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', sans-serif";

const PALETTES: Record<MapTheme, MapPalette> = {
  dark: {
    bg: 0x111111,
    grid: 0x8a8a8a,
    gridAlpha: 0.07,
    frame: 0x3a3a3a,
    continentFill: 0xffffff,
    continentFillAlpha: 0.03,
    continentLine: 0x6a6a6a,
    roadLine: 0xb4b4b4,
    continentLabel: 0xe0e0e0,
    continentLabelAlpha: 0.12,
    text: '#eaeaea',
    halo: '#111111',
    inner: 0xf5f5f5,
    npc: 0xa8a8a8,
    player: 0xf2f2f2,
    playerRing: 0x111111,
    playerText: '#f2f2f2',
    types: {
      名山大川: 0xbdbdbd, 宗门势力: 0xe0e0e0, 城镇坊市: 0xf2f2f2, 洞天福地: 0xa0a0a0, 奇珍异地: 0x8a8a8a, 凶险之地: 0xdedede, 其他特殊: 0xcccccc,
    },
  },
  light: {
    bg: 0xfafafa,
    grid: 0x9a9a9a,
    gridAlpha: 0.07,
    frame: 0xbcbcbc,
    continentFill: 0x000000,
    continentFillAlpha: 0.035,
    continentLine: 0x9e9e9e,
    roadLine: 0x4a4a4a,
    continentLabel: 0x1f1f1f,
    continentLabelAlpha: 0.1,
    text: '#1f1f1f',
    halo: '#fafafa',
    inner: 0xffffff,
    npc: 0x5a5a5a,
    player: 0x1f1f1f,
    playerRing: 0xffffff,
    playerText: '#1f1f1f',
    types: {
      名山大川: 0x4d4d4d, 宗门势力: 0x2e2e2e, 城镇坊市: 0x1f1f1f, 洞天福地: 0x6a6a6a, 奇珍异地: 0x808080, 凶险之地: 0x1f1f1f, 其他特殊: 0x5c5c5c,
    },
  },
  // 青瓷：与 styles/theme-xianxia.css 同一套色 —— 浅青纸面、深青绿、赭金
  // 底比 0x808080 亮，themeReadable 会按浅底处理（描边加深、halo 用纸色）
  xianxia: {
    bg: 0xeef5f3,
    grid: 0x2f7d75,
    gridAlpha: 0.06,
    frame: 0xa9c9c3,
    continentFill: 0x2f7d75,
    continentFillAlpha: 0.045,
    continentLine: 0x8bb3ad,
    roadLine: 0x8a6a33,
    continentLabel: 0x172a29,
    continentLabelAlpha: 0.1,
    text: '#172a29',
    halo: '#eef5f3',
    inner: 0xffffff,
    npc: 0x3f5854,
    player: 0x2f7d75,
    playerRing: 0xeef5f3,
    playerText: '#f5fbfa',
    types: {
      名山大川: 0x2f7d75, 宗门势力: 0x8a6a33, 城镇坊市: 0x172a29, 洞天福地: 0x2f7d4f, 奇珍异地: 0x5d4a8f, 凶险之地: 0xa8342a, 其他特殊: 0x5f7772,
    },
  },
  // 素笺：与 styles/theme-archive.css 同一套色 —— 暖米纸、金棕、赭红
  archive: {
    bg: 0xfbf9f4,
    grid: 0xa37f2c,
    gridAlpha: 0.06,
    frame: 0xcbbfa6,
    continentFill: 0xa37f2c,
    continentFillAlpha: 0.045,
    continentLine: 0xbfae8d,
    roadLine: 0x8d6d22,
    continentLabel: 0x2b2620,
    continentLabelAlpha: 0.1,
    text: '#2b2620',
    halo: '#fbf9f4',
    inner: 0xffffff,
    npc: 0x574e42,
    player: 0xa37f2c,
    playerRing: 0xfbf9f4,
    playerText: '#fdfbf6',
    types: {
      名山大川: 0x5f6f63, 宗门势力: 0x8d6d22, 城镇坊市: 0x2b2620, 洞天福地: 0x4b7a3f, 奇珍异地: 0x6a5391, 凶险之地: 0xa83a2e, 其他特殊: 0x7c7263,
    },
  },
};

const toHexColor = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/**
 * 图例取色口：返回某主题下每类地点、人物与玩家位置实际使用的颜色。
 *
 * 图例以前自己写死了一套灰阶，和这里的 PALETTES 是两份数据 ——
 * 换主题后图例上的颜色跟地图上的点完全对不上，图例就成了装饰。
 * 现在图例直接读这里，颜色只有一处来源。
 */
export function mapLegendColors(theme: MapTheme) {
  const palette = PALETTES[theme] ?? PALETTES.dark;
  const types: Record<string, string> = {};
  Object.entries(palette.types).forEach(([key, value]) => {
    types[key] = toHexColor(value);
  });
  return {
    types,
    npc: toHexColor(palette.npc),
    player: toHexColor(palette.player),
  };
}

const TYPE_ALIAS: Record<string, string> = {
  natural_landmark: '名山大川', sect_power: '宗门势力', city_town: '城镇坊市', blessed_land: '洞天福地',
  treasure_land: '奇珍异地', dangerous_area: '凶险之地', special_other: '其他特殊',
  // 现代城市地图类型 → 修仙图标体系
  campus: '其他特殊', school: '其他特殊', university: '其他特殊',
  hospital: '洞天福地', pharmacy: '洞天福地', clinic: '洞天福地',
  market: '城镇坊市', mall: '城镇坊市', store: '城镇坊市', shop: '城镇坊市',
  convenience: '城镇坊市', supermarket: '城镇坊市', restaurant: '城镇坊市',
  warehouse: '其他特殊', factory: '其他特殊', industrial: '其他特殊',
  station: '城镇坊市', port: '城镇坊市', airport: '城镇坊市', parking: '其他特殊',
  park: '名山大川', plaza: '城镇坊市', stadium: '其他特殊',
  library: '洞天福地', museum: '洞天福地',
  police: '宗门势力', government: '宗门势力', office: '其他特殊',
  residential: '城镇坊市', community: '城镇坊市', apartment: '城镇坊市',
  temple: '洞天福地', church: '洞天福地', mosque: '洞天福地',
  farm: '名山大川', forest: '名山大川', garden: '名山大川',
  water: '名山大川', river: '名山大川', lake: '名山大川',
  ruin: '凶险之地', abandoned: '凶险之地',
};

const hexNum = (c: string | undefined, fallback: number) => {
  const n = parseInt(String(c || '').replace('#', ''), 16);
  return Number.isFinite(n) ? n : fallback;
};

/** 势力色在墨夜底上偏暗、宣纸底上过亮时，沿原色相拉开亮度，避免范围融进底色。 */
const themeReadable = (color: number, dark: boolean) => {
  let r = (color >> 16) & 255;
  let g = (color >> 8) & 255;
  let b = color & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (dark && lum < 0.55) {
    const t = ((0.55 - lum) / 0.55) * 0.7;
    r = Math.round(r + (255 - r) * t);
    g = Math.round(g + (255 - g) * t);
    b = Math.round(b + (255 - b) * t);
  } else if (!dark && lum > 0.7) {
    const t = ((lum - 0.7) / 0.3) * 0.4;
    r = Math.round(r * (1 - t));
    g = Math.round(g * (1 - t));
    b = Math.round(b * (1 - t));
  }
  return (r << 16) | (g << 8) | b;
};

/**
 * 把地图数据里带来的颜色压成灰阶。
 * 界面整体走黑白灰，区块之间靠明度差和描边区分，不再靠色相；
 * 导入的彩色地图（绿省、蓝州）也能落进同一套底色里。
 *
 * 注意：这是**旧的水墨风**行为，默认可关（见 USE_MAP_DATA_COLORS）。
 */
const neutralize = (color: number, dark: boolean) => {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const v = dark ? Math.round(118 + lum * 110) : Math.round(88 + lum * 112);
  return (v << 16) | (v << 8) | v;
};

/**
 * [地图配色] 是否使用地图 JSON 自带的颜色。
 *
 * true  —— 尊重数据里的 color / 颜色：城市地图的街区色块、区域的绿省蓝州都按原色画，
 *          只做「别太亮/别太暗」的明度微调（themeReadable），不动色相。
 * false —— 旧的水墨风：一律压成灰阶，只靠明度与描边区分。
 *
 * 2026-11-24 用户反馈「地图都是灰色的，JSON 里明明设了颜色」：
 * 原因是 neutralize() 把 R/G/B 压成了同一个值，导入时读到的 #4f8fc0 全变成了灰。
 * 默认改为尊重数据色 —— 没有配色的地图仍然按主题色兜底，不会因此变花。
 */
const USE_MAP_DATA_COLORS = true;

/** 数据色 → 实际绘制色：按开关决定是否去色 */
const resolveMapColor = (color: number, dark: boolean): number =>
  USE_MAP_DATA_COLORS ? color : neutralize(color, dark);

/**
 * 游戏地图管理器
 * 负责管理Pixi.js应用、容器、图层和地图元素
 */
export class GameMapManager {
  private app: PIXI.Application;
  private worldContainer: PIXI.Container; // 替代 viewport
  private layers: Map<number, PIXI.Container>;
  private config: GameMapConfig;
  private palette: MapPalette;
  private locationSprites: Map<string, PIXI.Container> = new Map();
  private eventCallbacks: Map<string, ((data?: unknown) => void)[]> = new Map();
  private continentBounds: Map<string, {
    bounds: { x: number; y: number }[];
    data: {
      id: string;
      name?: string;
      description?: string;
      特点?: string;
      主要势力?: string[]
    }
  }> = new Map();

  // 手动实现的交互状态
  private isDragging = false;
  private dragStart = { x: 0, y: 0 };
  private lastPosition = { x: 0, y: 0 };
  private dragDistance = 0;

  // 双指缩放状态
  private isPinching = false;
  private initialPinchDistance = 0;
  private initialPinchScale = 1;
  private pinchCenter = { x: 0, y: 0 };

  /** 构造时传入的画布。Pixi 销毁后 app.view 会变空，卸载监听必须用这份引用。 */
  private canvas: HTMLCanvasElement;
  private destroyed = false;

  // 保存绑定的事件处理函数引用，用于正确移除监听器
  private boundOnDragStart: (e: MouseEvent) => void;
  private boundOnDragMove: (e: MouseEvent) => void;
  private boundOnDragEnd: () => void;
  private boundOnTouchStart: (e: TouchEvent) => void;
  private boundOnTouchMove: (e: TouchEvent) => void;
  private boundOnTouchEnd: (e: TouchEvent) => void;
  private boundOnWheel: (e: WheelEvent) => void;

  constructor(canvas: HTMLCanvasElement, config: GameMapConfig) {
    this.canvas = canvas;
    this.config = config;
    // 没传主题就跟着 <html data-theme> 走：三套主题各有自己的调色板
    const domTheme = document.documentElement.getAttribute('data-theme');
    const theme: MapTheme = config.theme ?? (domTheme === 'light' || domTheme === 'xianxia' ? domTheme : 'dark');
    this.palette = PALETTES[theme];

    // 绑定事件处理函数
    this.boundOnDragStart = this.onDragStart.bind(this);
    this.boundOnDragMove = this.onDragMove.bind(this);
    this.boundOnDragEnd = this.onDragEnd.bind(this);
    this.boundOnTouchStart = this.onTouchStart.bind(this);
    this.boundOnTouchMove = this.onTouchMove.bind(this);
    this.boundOnTouchEnd = this.onTouchEnd.bind(this);
    this.boundOnWheel = this.onWheel.bind(this);

    // 用布局像素，不用 getBoundingClientRect：
    // Electron 窗口缩放时后者是物理像素，拿它设 canvas.style 会让画布比容器小一圈。
    const canvasWidth = canvas.clientWidth || canvas.parentElement?.clientWidth || 800;
    const canvasHeight = canvas.clientHeight || canvas.parentElement?.clientHeight || 600;

    // 初始化Pixi应用（Pixi.js v7 同步方式）
    // 添加错误处理，避免shader相关错误
    try {
      this.app = new PIXI.Application({
        view: canvas,
        width: canvasWidth,
        height: canvasHeight,
        backgroundColor: config.backgroundColor ?? this.palette.bg,
        // 抗锯齿是这块画布上最贵的一项：满屏 MSAA 叠加 resolution 倍率，集显首帧能吃掉几百毫秒。
        // 地图全是矢量多边形与描边，高分屏（dpr≥1.5）本来就看不出锯齿，只在 1x 屏上开。
        antialias: (window.devicePixelRatio || 1) <= 1,
        resolution: Math.min(window.devicePixelRatio || 1, 2), // 限制最大分辨率避免shader问题
        autoDensity: true,
        eventMode: 'none', // 禁用 PixiJS 内置事件系统
        // 添加WebGL选项以提高兼容性
        powerPreference: 'high-performance',
      });
    } catch (error) {
      console.error('[地图管理器] Pixi初始化失败，尝试降级方案:', error);
      // 降级方案：使用更保守的配置
      this.app = new PIXI.Application({
        view: canvas,
        width: canvasWidth,
        height: canvasHeight,
        backgroundColor: config.backgroundColor ?? this.palette.bg,
        antialias: false, // 禁用抗锯齿
        resolution: 1, // 使用标准分辨率
        autoDensity: true,
        eventMode: 'none',
        powerPreference: 'low-power',
      });
    }

    // 画布是 document.createElement 动态插入的，页面里的 scoped CSS 不会命中它。
    // 不显式设 display:block 会在底部多出一行 inline 基线空白。
    this.canvas.style.display = 'block';

    try {
      // 卸掉 Pixi 的 DOM 监听，避免和下面手写的拖拽/缩放抢事件。
      // 不能调用 events.destroy()：那会拆掉事件系统，随后 Application.destroy() 再拆一次时会读到空对象。
      this.app.renderer.events?.setTargetElement(null as unknown as HTMLElement);

      console.log('[地图管理器] Pixi应用初始化完成');

      // 创建世界容器替代 viewport
      this.worldContainer = new PIXI.Container();
      this.worldContainer.sortableChildren = true;
      this.worldContainer.eventMode = 'none';
      this.worldContainer.interactiveChildren = false;
      this.app.stage.addChild(this.worldContainer);

      // 初始化图层
      this.layers = new Map();
      this.initLayers();

      // 绘制背景
      this.drawBackground();

      // 设置交互功能
      this.setupDragInteraction();

      // 初始化视图：整张地图装进画布（先缩放，再居中，顺序很重要）
      const fit = Math.min(canvasWidth / config.width, canvasHeight / config.height) * 0.92;
      this.setZoom(Math.max(config.minZoom || 0.02, fit), false);
      this.centerTo(config.width / 2, config.height / 2, false);
    } catch (error) {
      this.destroy();
      throw error;
    }

    console.log('[地图管理器] 初始化完成', {
      worldSize: `${config.width}x${config.height}`,
      screenSize: `${canvasWidth}x${canvasHeight}`,
      initialZoom: 0.5,
      initialCenter: { x: config.width / 2, y: config.height / 2 },
    });
  }

  /**
   * 视口坐标 → 渲染画布坐标。
   * Electron 窗口缩放时 getBoundingClientRect 是物理像素，Pixi 用的是布局像素，
   * 差值会随缩放累积成点击/滚轮锚点的偏移。
   */
  private toCanvasPoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const sx = this.app.screen.width / (rect.width || 1);
    const sy = this.app.screen.height / (rect.height || 1);
    return { x: (clientX - rect.left) * sx, y: (clientY - rect.top) * sy };
  }

  /**
   * 设置拖拽和缩放交互
   */
  private setupDragInteraction() {
    const canvas = this.canvas;

    // 鼠标拖拽事件
    canvas.addEventListener('mousedown', this.boundOnDragStart);
    canvas.addEventListener('mousemove', this.boundOnDragMove);
    canvas.addEventListener('mouseup', this.boundOnDragEnd);
    canvas.addEventListener('mouseleave', this.boundOnDragEnd);

    // 触摸事件
    canvas.addEventListener('touchstart', this.boundOnTouchStart, { passive: false });
    canvas.addEventListener('touchmove', this.boundOnTouchMove, { passive: false });
    canvas.addEventListener('touchend', this.boundOnTouchEnd);

    // 滚轮缩放事件
    canvas.addEventListener('wheel', this.boundOnWheel, { passive: false });
  }

  /**
   * 鼠标按下开始拖拽
   */
  private onDragStart(e: MouseEvent) {
    this.isDragging = true;
    this.dragStart = this.toCanvasPoint(e.clientX, e.clientY);
    this.lastPosition = { x: this.worldContainer.x, y: this.worldContainer.y };
    this.dragDistance = 0;
    this.canvas.style.cursor = 'grabbing';

    // 记录点击位置，用于后续判断是否为点击事件
    this.clickStartPos = { x: e.clientX, y: e.clientY };
    this.clickStartTime = Date.now();
  }

  private clickStartPos = { x: 0, y: 0 };
  private clickStartTime = 0;

  /**
   * 鼠标移动拖拽
   */
  private onDragMove(e: MouseEvent) {
    if (!this.isDragging) return;
    const p = this.toCanvasPoint(e.clientX, e.clientY);
    const dx = p.x - this.dragStart.x;
    const dy = p.y - this.dragStart.y;

    // 累计拖拽距离
    this.dragDistance += Math.abs(dx - (this.worldContainer.x - this.lastPosition.x)) +
                         Math.abs(dy - (this.worldContainer.y - this.lastPosition.y));

    this.worldContainer.x = this.lastPosition.x + dx;
    this.worldContainer.y = this.lastPosition.y + dy;
  }

  /**
   * 鼠标松开结束拖拽
   */
  private onDragEnd(e?: MouseEvent) {
    // 判断是否为点击事件（拖拽距离小于10px且时间小于500ms）
    if (e && this.isDragging) {
      const dt = Date.now() - this.clickStartTime;

      console.log('[地图管理器] 拖拽结束:', { dragDistance: this.dragDistance, time: dt });

      if (this.dragDistance < 10 && dt < 500) {
        // 这是一个点击事件，进行手动点击检测
        console.log('[地图管理器] 判定为点击事件');
        this.handleClick(e);
      } else {
        console.log('[地图管理器] 判定为拖拽事件，不触发点击');
      }
    }

    this.isDragging = false;
    this.dragDistance = 0;
    this.canvas.style.cursor = 'grab';
  }

  /**
   * 手动处理点击事件
   */
  private handleClick(e: MouseEvent) {
    // 获取鼠标在渲染画布上的位置（已换算窗口缩放）
    const { x: mouseX, y: mouseY } = this.toCanvasPoint(e.clientX, e.clientY);

    // 转换为世界坐标
    const scale = this.worldContainer.scale.x;
    const worldX = (mouseX - this.worldContainer.x) / scale;
    const worldY = (mouseY - this.worldContainer.y) / scale;

    // 优先检测地点：图标连同地名的实际屏幕包围盒都算命中，点到名字也能选中。
    // 早先用的是「指针离圆心多少像素」，而地名贴在图标下方二十多像素处，
    // 放大之后点名字刚好落在射程之外 —— 玩家看着名字点反而没反应。
    // 另外再给圆心留 12 像素的宽容度，免得擦着边点不到。
    const locationLayer = this.layers.get(4);
    if (locationLayer) {
      const pad = 6;
      const slack = 12;
      let hit: any = null;
      let hitDistance = Infinity;

      locationLayer.children.forEach((child) => {
        if (!(child instanceof PIXI.Container)) return;
        const userData = (child as any).userData;
        if (!userData) return;

        const center = child.getGlobalPosition();
        const d = Math.hypot(mouseX - center.x, mouseY - center.y);
        const b = child.getBounds();
        const inBox =
          mouseX >= b.x - pad && mouseX <= b.x + b.width + pad &&
          mouseY >= b.y - pad && mouseY <= b.y + b.height + pad;
        if (!inBox && d > slack) return;

        // 密集处几个标记的包围盒会叠在一起，取离圆心最近的那个
        if (d < hitDistance) {
          hitDistance = d;
          hit = userData;
        }
      });

      if (hit) {
        console.log(`[地图] 点击地点: ${hit.data.name}`);
        this.emit('locationClick', {
          ...hit.data,
          clickPosition: { x: mouseX, y: mouseY },
          worldPosition: { x: worldX, y: worldY }
        });
        return;
      }
    }

    // 如果没有点击到地点，检测势力范围
    const territoryLayer = this.layers.get(3);
    if (territoryLayer) {
      for (const child of territoryLayer.children) {
        if (child instanceof PIXI.Graphics) {
          const userData = (child as any).userData;
          if (userData && userData.type === 'location') {
            // 检测点是否在势力范围内
            const bounds = (child as any).territoryBounds;
            if (bounds && this.isPointInPolygon(worldX, worldY, bounds)) {
              console.log(`[地图] 点击势力范围: ${userData.data.name}`);
              this.emit('locationClick', {
                ...userData.data,
                clickPosition: { x: mouseX, y: mouseY },
                worldPosition: { x: worldX, y: worldY }
              });
              return;
            }
          }
        }
      }
    }

    // 如果没有点击到势力，检测大陆（使用自定义算法）
    console.log(`[地图] 检测大陆点击，世界坐标: (${worldX.toFixed(0)}, ${worldY.toFixed(0)})，共有${this.continentBounds.size}个大陆`);

    const matchedContinents: Array<{
      id: string;
      data: {
        id: string;
        name?: string;
        description?: string;
        特点?: string;
        主要势力?: string[]
      };
      area: number
    }> = [];

    this.continentBounds.forEach((continent, id) => {
      const isInside = this.isPointInPolygon(worldX, worldY, continent.bounds);
      console.log(`[地图] 检测大陆 "${continent.data.name}":`, {
        isInside,
        bounds: continent.bounds,
        boundsCount: continent.bounds.length
      });

      if (isInside) {
        // 计算多边形面积（用于找到最小的匹配区域）
        const area = this.calculatePolygonArea(continent.bounds);
        matchedContinents.push({ id, data: continent.data, area });
      }
    });

    // 如果有多个匹配，选择面积最小的（最精确的）
    if (matchedContinents.length > 0) {
      matchedContinents.sort((a, b) => a.area - b.area);
      const matched = matchedContinents[0];
      console.log(`[地图] 点击大陆: ${matched.data.name}（共匹配${matchedContinents.length}个大陆，选择最小的）`);
      this.emit('continentClick', {
        ...matched.data,
        clickPosition: { x: mouseX, y: mouseY },
        worldPosition: { x: worldX, y: worldY }
      });
      return;
    }

    console.log('[地图] 点击空白区域');
  }

  /**
   * 触发点击事件
   */
  private emitClickEvent(userData: any) {
    if (userData.type === 'location') {
      this.emit('locationClick', userData.data);
    } else if (userData.type === 'continent') {
      this.emit('continentClick', userData.data);
    }
  }


  /**
   * 计算两个触摸点之间的距离
   */
  private getTouchDistance(touches: TouchList): number {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * 计算两个触摸点的中心点
   */
  private getTouchCenter(touches: TouchList): { x: number; y: number } {
    return {
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2
    };
  }

  /**
   * 触摸开始
   */
  private onTouchStart(e: TouchEvent) {
    e.preventDefault();

    if (e.touches.length === 2) {
      // 双指触摸 - 开始缩放
      this.isDragging = false;
      this.isPinching = true;
      this.initialPinchDistance = this.getTouchDistance(e.touches);
      this.initialPinchScale = this.worldContainer.scale.x;
      const c = this.getTouchCenter(e.touches);
      this.pinchCenter = this.toCanvasPoint(c.x, c.y);
      this.lastPosition = { x: this.worldContainer.x, y: this.worldContainer.y };
    } else if (e.touches.length === 1) {
      // 单指触摸 - 开始拖拽
      this.isPinching = false;
      const touch = e.touches[0];
      this.isDragging = true;
      this.dragStart = this.toCanvasPoint(touch.clientX, touch.clientY);
      this.lastPosition = { x: this.worldContainer.x, y: this.worldContainer.y };
      this.dragDistance = 0;
    }
  }

  /**
   * 触摸移动
   */
  private onTouchMove(e: TouchEvent) {
    e.preventDefault();

    if (e.touches.length === 2 && this.isPinching) {
      // 双指缩放
      const currentDistance = this.getTouchDistance(e.touches);
      const center = this.getTouchCenter(e.touches);
      const currentCenter = this.toCanvasPoint(center.x, center.y);

      // 计算缩放比例
      const scale = (currentDistance / this.initialPinchDistance) * this.initialPinchScale;

      // 限制缩放范围
      const minScale = this.config.minZoom || 0.1;
      const maxScale = this.config.maxZoom || 4;
      const clampedScale = Math.max(minScale, Math.min(maxScale, scale));

      // 计算缩放中心点在世界坐标系中的位置
      const worldPosX = (this.pinchCenter.x - this.lastPosition.x) / this.initialPinchScale;
      const worldPosY = (this.pinchCenter.y - this.lastPosition.y) / this.initialPinchScale;

      // 应用缩放
      this.worldContainer.scale.set(clampedScale);
      this.syncMarkerScale();

      // 调整位置，使缩放中心点保持不变，同时支持平移
      const centerDx = currentCenter.x - this.pinchCenter.x;
      const centerDy = currentCenter.y - this.pinchCenter.y;
      this.worldContainer.x = this.pinchCenter.x - worldPosX * clampedScale + centerDx;
      this.worldContainer.y = this.pinchCenter.y - worldPosY * clampedScale + centerDy;
    } else if (e.touches.length === 1 && this.isDragging && !this.isPinching) {
      // 单指拖拽
      const touch = e.touches[0];
      const p = this.toCanvasPoint(touch.clientX, touch.clientY);
      const dx = p.x - this.dragStart.x;
      const dy = p.y - this.dragStart.y;

      // 累计拖拽距离
      this.dragDistance += Math.abs(dx - (this.worldContainer.x - this.lastPosition.x)) +
                           Math.abs(dy - (this.worldContainer.y - this.lastPosition.y));

      this.worldContainer.x = this.lastPosition.x + dx;
      this.worldContainer.y = this.lastPosition.y + dy;
    }
  }

  /**
   * 触摸结束
   */
  private onTouchEnd(e: TouchEvent) {
    // 如果还有触摸点，可能是从双指变为单指
    if (e.touches.length === 1 && this.isPinching) {
      // 从双指缩放切换到单指拖拽
      this.isPinching = false;
      this.isDragging = true;
      const touch = e.touches[0];
      this.dragStart = this.toCanvasPoint(touch.clientX, touch.clientY);
      this.lastPosition = { x: this.worldContainer.x, y: this.worldContainer.y };
      this.dragDistance = 0;
    } else if (e.touches.length === 0) {
      // 所有触摸结束
      this.isDragging = false;
      this.isPinching = false;
    }
  }

  /**
   * 滚轮缩放
   */
  private onWheel(e: WheelEvent) {
    e.preventDefault();

    // 计算缩放增量
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    const newScale = this.worldContainer.scale.x * delta;

    // 限制缩放范围
    const minScale = this.config.minZoom || 0.1;
    const maxScale = this.config.maxZoom || 4;
    const clampedScale = Math.max(minScale, Math.min(maxScale, newScale));

    // 鼠标在画布内的位置（视口坐标 → 渲染画布坐标，含窗口缩放换算）
    const { x: mouseX, y: mouseY } = this.toCanvasPoint(e.clientX, e.clientY);

    // 计算鼠标在世界容器中的位置（缩放前）
    const worldPosX = (mouseX - this.worldContainer.x) / this.worldContainer.scale.x;
    const worldPosY = (mouseY - this.worldContainer.y) / this.worldContainer.scale.y;

    // 应用新的缩放
    this.worldContainer.scale.set(clampedScale);
    this.syncMarkerScale();

    // 调整位置，使鼠标指向的世界坐标保持不变
    this.worldContainer.x = mouseX - worldPosX * clampedScale;
    this.worldContainer.y = mouseY - worldPosY * clampedScale;
  }

  /**
   * 初始化所有图层
   */
  private initLayers() {
    // 创建各个图层容器
    const layerOrder = [0, 1, 2, 3, 4, 5, 6]; // MapLayer枚举值
    layerOrder.forEach((layer) => {
      const container = new PIXI.Container();
      container.sortableChildren = true;
      this.layers.set(layer, container);
      this.worldContainer.addChild(container);
    });

    console.log('[地图管理器] 图层初始化完成，共', this.layers.size, '个图层');
  }

  /**
   * 绘制背景：底色 + 稀疏经纬线 + 描金双线外框（像摊开的舆图）
   */
  private drawBackground() {
    const bgLayer = this.layers.get(0); // MapLayer.BACKGROUND
    if (!bgLayer) return;
    const P = this.palette;
    const { width: W, height: H } = this.config;

    const bg = new PIXI.Graphics();
    bg.beginFill(P.bg);
    bg.drawRect(0, 0, W, H);
    bg.endFill();
    bgLayer.addChild(bg);

    // 经纬线：每 5 格一条，避免满屏细网格
    const grid = new PIXI.Graphics();
    const step = this.config.tileSize * 5;
    grid.lineStyle(Math.max(2, W / 2500), P.grid, P.gridAlpha);
    for (let x = step; x < W; x += step) {
      grid.moveTo(x, 0);
      grid.lineTo(x, H);
    }
    for (let y = step; y < H; y += step) {
      grid.moveTo(0, y);
      grid.lineTo(W, y);
    }
    bgLayer.addChild(grid);

    const frame = new PIXI.Graphics();
    const t = Math.max(6, W / 800);
    frame.lineStyle(t, P.frame, 0.45);
    frame.drawRect(t, t, W - t * 2, H - t * 2);
    frame.lineStyle(t / 3, P.frame, 0.3);
    frame.drawRect(t * 4, t * 4, W - t * 8, H - t * 8);
    bgLayer.addChild(frame);
  }

  /**
   * 添加地形底图（城市轮廓、河流等）：画在背景层之上、大陆层之下。
   * 地形是多边形填充，颜色取自数据，不经过灰阶处理 —— 城市地图的底色
   * 本身就是设计好的配色（米黄底、浅蓝河），转灰阶反而认不出来。
   */
  addTerrain(terrain: { 名称?: string; 类型?: string; 颜色?: string; 边界?: { x: number; y: number }[] }) {
    const terrainLayer = this.layers.get(1); // MapLayer.TERRAIN
    if (!terrainLayer) return;
    const bounds = terrain.边界;
    if (!bounds || bounds.length < 3) return;

    const trace = (g: PIXI.Graphics) => {
      g.moveTo(bounds[0].x, bounds[0].y);
      for (let i = 1; i < bounds.length; i++) g.lineTo(bounds[i].x, bounds[i].y);
      g.closePath();
    };

    const fillNum = hexNum(terrain.颜色, this.palette.continentFill);
    const isWater = String(terrain.类型 || '').includes('water') || String(terrain.名称 || '').includes('河');

    const polygon = new PIXI.Graphics();
    polygon.beginFill(fillNum, isWater ? 0.5 : 0.4);
    trace(polygon);
    polygon.endFill();
    // 水体加细描边，陆地不加 —— 陆地轮廓由上面的大陆/区域层负责
    if (isWater) {
      polygon.lineStyle(3, fillNum, 0.7);
      trace(polygon);
    }
    polygon.eventMode = 'none';
    terrainLayer.addChild(polygon);
  }

  /**
   * 添加道路：用细线连接路径点。
   * 道路等级决定线宽：highway 粗、road 中、path 细。
   *
   * [图层] 默认仍然画在地形层（TERRAIN=1），但**城市地图不能这么做**：
   * 地形层在 0 背景之上、2 大陆之下，大陆和区域都带不透明填充，
   * 于是道路被整片盖住 —— 数据里有 163 条道路，地图上一条都看不见。
   * 调用方（WorldMapPage）现在把道路画到 LOCATION 层，且在 addLocation 之前调用，
   * 这样道路在区域色块之上、地点标记之下。
   */
  addRoad(
    road: { 名称?: string; 等级?: string; 宽度?: number; 路径?: { x: number; y: number }[] },
    layerId: number = 1
  ) {
    const terrainLayer = this.layers.get(layerId); // 默认 MapLayer.TERRAIN
    if (!terrainLayer) return;
    const pts = road.路径;
    if (!pts || pts.length < 2) return;

    const roadClass = String(road.等级 || 'road');
    const baseWidth = Number(road.宽度) || 0;
    let lineWidth: number;
    if (baseWidth > 0) {
      // 城市地图自带宽度数据，直接用（但限制在合理范围内）
      lineWidth = Math.max(2, Math.min(20, baseWidth));
    } else if (roadClass.includes('highway')) {
      lineWidth = 8;
    } else if (roadClass.includes('main') || roadClass.includes('road')) {
      lineWidth = 5;
    } else {
      lineWidth = 3;
    }

    const g = new PIXI.Graphics();
    // 道路要「看得见」：原来用大陆边界的淡色 + alpha 0.35，在米色城市底图上几乎同色，
    // 实测 163 条道路一条都看不出。改用专门的路面色，并把不透明度提到能辨认的程度。
    const lineColor = this.palette.roadLine;
    g.lineStyle(lineWidth, lineColor, roadClass.includes('highway') ? 0.66 : 0.54);
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      g.lineTo(pts[i].x, pts[i].y);
    }
    // 高速公路加一条更细的亮线在中间，像双线公路
    if (roadClass.includes('highway')) {
      g.lineStyle(Math.max(1, lineWidth * 0.3), this.palette.frame, 0.25);
      g.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        g.lineTo(pts[i].x, pts[i].y);
      }
    }
    g.lineStyle(0);
    g.eventMode = 'none';
    terrainLayer.addChild(g);

    // 只打第一条：163 条路全打会把日志刷爆，但「点了却看不见」必须能一眼判断
    // 是「没画」还是「画了看不见」——层号、线宽、颜色、点数都要有。
    if (!(this as any).__roadLogged) {
      (this as any).__roadLogged = true;
      diagLog(
        `[地图] 道路绘制：首条「${road.名称 || '未命名'}」${pts.length} 点，层=${layerId}，` +
          `线宽=${lineWidth}，颜色=#${lineColor.toString(16).padStart(6, '0')}，` +
          `alpha=${roadClass.includes('highway') ? 0.66 : 0.54}，图层子元素=${terrainLayer.children.length}`
      );
    }
  }

  /**
   * 添加大陆：淡色填充 + 宽晕边 + 描金细边，大字书法水印
   */
  addContinent(continent: CultivationContinent) {
    const continentLayer = this.layers.get(2); // MapLayer.CONTINENT
    if (!continentLayer) return;
    const P = this.palette;

    const bounds = continent.continent_bounds || continent.大洲边界;
    if (!bounds || bounds.length < 3) return;

    const trace = (g: PIXI.Graphics) => {
      g.moveTo(bounds[0].x, bounds[0].y);
      for (let i = 1; i < bounds.length; i++) g.lineTo(bounds[i].x, bounds[i].y);
      g.closePath();
    };

    const polygon = new PIXI.Graphics();
    polygon.beginFill(P.continentFill, P.continentFillAlpha);
    trace(polygon);
    polygon.endFill();
    polygon.lineStyle(40, P.continentLine, 0.06);
    trace(polygon);
    polygon.lineStyle(5, P.continentLine, 0.55);
    trace(polygon);
    polygon.eventMode = 'none';

    const continentData = {
      id: continent.id,
      name: continent.name || continent.名称,
      description: continent.description || continent.描述,
      特点: continent.特点,
      主要势力: continent.主要势力,
    };
    (polygon as any).userData = { type: 'continent', data: continentData };

    const continentId = continent.id || `continent_${Date.now()}_${Math.random()}`;
    this.continentBounds.set(continentId, { bounds, data: continentData });
    continentLayer.addChild(polygon);

    const center = this.calculatePolygonCenter(bounds);
    const label = new PIXI.Text(continent.name || continent.名称 || '未知大陆', {
      fontFamily: MAP_FONT,
      fontSize: 320,
      fill: P.continentLabel,
      align: 'center',
      letterSpacing: 40,
    });
    label.anchor.set(0.5);
    label.x = center.x;
    label.y = center.y;
    label.alpha = P.continentLabelAlpha;
    label.eventMode = 'none';
    // 水印文字画在世界坐标里，放大后会跟着涨；记下基准字号，缩放时按屏幕上限压住
    (label as any).baseFontSize = 320;
    (label as any).labelCap = 46;
    this.applyTerritoryLabelScale(label);
    continentLayer.addChild(label);
  }

  /**
   * 添加地点标记
   */
  addLocation(location: WorldLocation) {
    const locationLayer = this.layers.get(4); // MapLayer.LOCATION
    if (!locationLayer) return;

    const clampToMap = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

    // 位置就按数据给的坐标落点，不许为了「不重叠」把标记挤开：
    // 之前按 44×缩放 的最小间距做黄金角散点，结果玩家看到的地点和真实坐标差了
    // 一截（放大后尤其明显），地图就不可信了。现在只 clamp 到图内。
    const rawX = Number(location.coordinates?.x);
    const rawY = Number(location.coordinates?.y);
    location.coordinates = {
      x: clampToMap(Number.isFinite(rawX) ? rawX : this.config.width / 2, 0, this.config.width),
      y: clampToMap(Number.isFinite(rawY) ? rawY : this.config.height / 2, 0, this.config.height),
    };

    // 势力等级决定图标大小（同一片区域里等级高的略大一点）
    // 缩放系数整体压小：一张图上常有几百个地点，原来的尺寸铺满屏都是实心块，
    // 相互压住之后既看不出分布也点不准。名字字号独立设定，不跟着图标一起缩，
    // 保证点变小之后地名仍然读得清。
    const levelText = String(location.等级 || (location as any).level || '').toLowerCase();
    let scale = 1.55;
    if (levelText.includes('超')) scale = 1.95;
    else if (levelText.includes('一')) scale = 1.8;
    else if (levelText.includes('二')) scale = 1.68;


    // 创建地点容器
    const locationContainer = new PIXI.Container();
    locationContainer.x = location.coordinates?.x || 0;
    locationContainer.y = location.coordinates?.y || 0;
    // 禁用交互，使用手动点击检测
    locationContainer.eventMode = 'none';

    // 图标：按类型取主题色；没有类型色时用数据里的颜色（同样尊重原色）
    const typeKey = TYPE_ALIAS[location.type] || location.type;
    const tone = resolveMapColor(
      this.palette.types[typeKey] ?? hexNum(location.iconColor, this.palette.types.其他特殊),
      this.palette.bg < 0x808080,
    );
    const icon = this.createLocationIcon(location.type, tone);
    icon.scale.set(scale);
    locationContainer.addChild(icon);

    // 名称：正文色 + 底色描边，任何底色上都清楚。
    // 字号与间距都写死，不乘图标缩放 —— 图标压小之后地名不能跟着一起缩
    const label = new PIXI.Text(location.name, {
      fontFamily: MAP_FONT,
      fontSize: 100,
      fill: this.palette.text,
      fontWeight: '400',
      align: 'center',
      letterSpacing: 4,
      stroke: this.palette.halo,
      strokeThickness: 8,
    });
    label.anchor.set(0.5, 0);
    label.y = 62;
    label.eventMode = 'none';
    locationContainer.addChild(label);
    // 缩放时由 applyPlaceScale 统一处理图标与地名的相对大小
    (locationContainer as any).labelSprite = label;

    // 存储用户数据，用于点击检测
    (locationContainer as any).userData = {
      type: 'location',
      data: {
        id: location.id,
        name: location.name,
        coordinates: location.coordinates || { x: 0, y: 0 },
        location: location,
      },
    };

    locationLayer.addChild(locationContainer);
    this.applyPlaceScale(locationContainer);
    this.locationSprites.set(location.id, locationContainer);

    console.log('[地图管理器] 添加地点:', location.name, `(${location.coordinates?.x}, ${location.coordinates?.y})`);
  }

  /**
   * 地点图标：外圈柔光 + 底色描边的形状，内部符号用暖白
   */
  private createLocationIcon(type: string, color: number): PIXI.Graphics {
    const P = this.palette;
    const halo = hexNum(P.halo, P.bg);
    const g = new PIXI.Graphics();

    g.beginFill(color, 0.1);
    g.drawCircle(0, 0, 22);
    g.endFill();

    const shape = (draw: () => void) => {
      g.lineStyle(4, halo, 1);
      g.beginFill(color, 0.95);
      draw();
      g.endFill();
      g.lineStyle(0);
    };

    switch (TYPE_ALIAS[type] || type) {
      case '名山大川':
        shape(() => {
          g.moveTo(-18, 14);
          g.lineTo(-6, -8);
          g.lineTo(0, 0);
          g.lineTo(8, -18);
          g.lineTo(20, 14);
          g.closePath();
        });
        g.beginFill(P.inner, 0.9);
        g.moveTo(8, -18);
        g.lineTo(12, -10);
        g.lineTo(4, -10);
        g.closePath();
        g.endFill();
        break;
      case '宗门势力':
        shape(() => g.drawRoundedRect(-17, -12, 34, 28, 3));
        g.beginFill(color, 0.95);
        g.moveTo(-22, -12);
        g.lineTo(0, -26);
        g.lineTo(22, -12);
        g.closePath();
        g.endFill();
        g.beginFill(P.inner, 0.9);
        g.drawRect(-5, 2, 10, 14);
        g.endFill();
        break;
      case '城镇坊市':
        shape(() => g.drawCircle(0, 0, 19));
        g.lineStyle(3, P.inner, 0.9);
        g.drawCircle(0, 0, 9);
        g.moveTo(-19, 0);
        g.lineTo(19, 0);
        g.lineStyle(0);
        break;
      case '洞天福地': {
        shape(() => g.drawCircle(0, 0, 19));
        g.beginFill(P.inner, 0.95);
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? 12 : 5;
          const a = (Math.PI / 5) * i - Math.PI / 2;
          if (i === 0) g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        g.closePath();
        g.endFill();
        break;
      }
      case '奇珍异地':
        shape(() => {
          g.moveTo(0, -21);
          g.lineTo(17, 0);
          g.lineTo(0, 21);
          g.lineTo(-17, 0);
          g.closePath();
        });
        g.beginFill(P.inner, 0.85);
        g.moveTo(0, -9);
        g.lineTo(7, 0);
        g.lineTo(0, 9);
        g.lineTo(-7, 0);
        g.closePath();
        g.endFill();
        break;
      case '凶险之地':
        shape(() => {
          g.moveTo(0, -21);
          g.lineTo(20, 16);
          g.lineTo(-20, 16);
          g.closePath();
        });
        g.beginFill(P.inner, 0.95);
        g.drawRoundedRect(-2.5, -9, 5, 14, 2);
        g.drawCircle(0, 10, 2.8);
        g.endFill();
        break;
      default:
        shape(() => g.drawCircle(0, 0, 16));
        g.beginFill(P.inner, 0.9);
        g.drawCircle(0, 0, 5);
        g.endFill();
    }

    return g;
  }

  /**
   * 添加势力范围：势力色淡填充 + 细边 + 书法水印
   *
   * 地理区域（国/省/州，类型「地区」）走同一套画法，但在大陆与地点之间要看得见，
   * 所以填充更实一点、字略大一点；势力范围仍保持原来的淡填充。
   */
  addTerritory(location: WorldLocation) {
    if (!location.territoryBounds || location.territoryBounds.length < 3) return;

    const territoryLayer = this.layers.get(3); // MapLayer.TERRITORY
    if (!territoryLayer) return;

    const isRegion = String((location as any).类型 || (location as any).type || '') === '地区';
    const bounds = location.territoryBounds;
    // 区域色块：用地图自带的颜色（JSON 的 color / 颜色），只做明度微调
    const color = resolveMapColor(
      themeReadable(hexNum(location.color, this.palette.types.宗门势力), this.palette.bg < 0x808080),
      this.palette.bg < 0x808080
    );
    const trace = (g: PIXI.Graphics) => {
      g.moveTo(bounds[0].x, bounds[0].y);
      for (let i = 1; i < bounds.length; i++) g.lineTo(bounds[i].x, bounds[i].y);
      g.closePath();
    };

    const polygon = new PIXI.Graphics();
    // 填充浓度：区域 0.3 太淡，彩色在地图底图上几乎看不出（用户 2026-11-24 反馈「都是灰色」）。
    // 提到 0.58 后色相清晰可辨，同时仍能看清下面的地形与文字。
    polygon.beginFill(color, isRegion ? 0.58 : 0.24);
    trace(polygon);
    polygon.endFill();
    polygon.lineStyle(isRegion ? 6 : 4, color, isRegion ? 0.95 : 0.9);
    trace(polygon);
    polygon.eventMode = 'none';

    (polygon as any).userData = {
      type: 'location',
      data: { id: location.id, name: location.name, coordinates: location.coordinates || { x: 0, y: 0 }, location },
    };
    (polygon as any).territoryBounds = bounds;
    territoryLayer.addChild(polygon);

    const center = this.calculatePolygonCenter(bounds);
    const label = new PIXI.Text(location.name, {
      fontFamily: MAP_FONT,
      // 区域比势力多得多（一张图上常有上百个），字号压到势力的一多半，
      // 否则中间那层名字会压过地点名，整张图看着全是字
      fontSize: isRegion ? 108 : 120,
      fill: color,
      align: 'center',
      letterSpacing: isRegion ? 8 : 12,
      stroke: this.palette.halo,
      strokeThickness: isRegion ? 7 : 10,
    });
    label.anchor.set(0.5);
    label.x = center.x;
    label.y = center.y;
    label.alpha = isRegion ? 0.6 : 0.5;
    label.eventMode = 'none';
    (label as any).baseFontSize = isRegion ? 108 : 120;
    (label as any).labelCap = 20;
    this.applyTerritoryLabelScale(label);
    territoryLayer.addChild(label);
  }

  /**
   * 清除玩家标记（保留 NPC）
   */
  clearPlayerMarker() {
    const playerLayer = this.layers.get(5); // MapLayer.PLAYER
    if (!playerLayer) return;
    [...playerLayer.children].forEach((child) => {
      if ((child as any).userData?.type !== 'npc') playerLayer.removeChild(child);
    });
  }

  /**
   * 更新 NPC 位置：立在地点上方的「旗签」——圆牌（名字首字）+ 细杆 + 落点，名字写在圆牌上方。
   * 同一处的多人左右排开，与玩家同处时整体让到右侧，避免盖住地点图标和地名。
   */
  updateNPCPositions(npcs: Array<{ name: string; coordinates: GameCoordinates }>) {
    const playerLayer = this.layers.get(5); // NPC 与玩家同层
    if (!playerLayer) return;
    const P = this.palette;
    const halo = hexNum(P.halo, P.bg);

    [...playerLayer.children].forEach((child) => {
      if ((child as any).userData?.type !== 'npc') return;
      playerLayer.removeChild(child);
      try {
        child.destroy({ children: true, texture: false, baseTexture: false });
      } catch {
        // 忽略销毁错误
      }
    });

    const valid = npcs.filter((n) => Number.isFinite(n.coordinates?.x) && Number.isFinite(n.coordinates?.y));
    const keyOf = (c: GameCoordinates) => `${Math.round(c.x / 20)}:${Math.round(c.y / 20)}`;
    const groups = new Map<string, typeof valid>();
    valid.forEach((n) => groups.set(keyOf(n.coordinates), [...(groups.get(keyOf(n.coordinates)) || []), n]));

    groups.forEach((members, key) => {
      const withPlayer = this.playerKey === key;
      members.forEach((npc, i) => {
        const box = new PIXI.Container();
        box.x = npc.coordinates.x;
        box.y = npc.coordinates.y;
        (box as any).userData = { type: 'npc', name: npc.name };

        // 旗签相对落点的水平偏移（局部单位，随标记一起缩放）
        const dx = (withPlayer ? 96 : 0) + (i - (withPlayer ? 0 : (members.length - 1) / 2)) * 60;
        const top = -52;

        const g = new PIXI.Graphics();
        g.lineStyle(2.5, P.npc, 0.75);
        g.moveTo(0, -4);
        g.lineTo(dx, top + 22);
        g.lineStyle(0);
        g.beginFill(P.npc, 0.9);
        g.drawCircle(0, 0, 4);
        g.endFill();
        g.lineStyle(4, halo, 1);
        g.beginFill(P.npc, 0.95);
        g.drawCircle(dx, top, 22);
        g.endFill();
        box.addChild(g);

        const glyph = new PIXI.Text(npc.name.charAt(0), { fontFamily: MAP_FONT, fontSize: 26, fill: P.halo });
        glyph.anchor.set(0.5);
        glyph.x = dx;
        glyph.y = top;
        box.addChild(glyph);

        const label = new PIXI.Text(npc.name, {
          fontFamily: MAP_FONT,
          fontSize: 30,
          fill: P.text,
          fontWeight: '400',
          align: 'center',
          stroke: P.halo,
          strokeThickness: 7,
        });
        label.anchor.set(0.5, 1);
        label.x = dx;
        label.y = top - 26;
        (label as any).isNameLabel = true;
        box.addChild(label);

        box.scale.set(this.markerScale('people'));
        playerLayer.addChild(box);
      });
    });
  }

  /** 玩家所在的聚合键（NPC 与玩家同处时让位） */
  private playerKey = '';

  /**
   * 更新玩家位置：朱砂方印「我」立在落点上方，金圈柔光，名字在印上方
   */
  updatePlayerPosition(position: GameCoordinates, playerName: string = '玩家') {
    const playerLayer = this.layers.get(5); // MapLayer.PLAYER
    if (!playerLayer) return;
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      this.clearPlayerMarker();
      return;
    }
    const P = this.palette;
    this.playerKey = `${Math.round(position.x / 20)}:${Math.round(position.y / 20)}`;

    [...playerLayer.children].forEach((child) => {
      if ((child as any).userData?.type === 'npc') return;
      playerLayer.removeChild(child);
    });

    const box = new PIXI.Container();
    box.x = position.x;
    box.y = position.y;
    box.zIndex = 10;
    (box as any).userData = { type: 'player' };
    const top = -60;

    const g = new PIXI.Graphics();
    // 落点：金圈
    g.beginFill(P.player, 0.16);
    g.drawCircle(0, 0, 26);
    g.endFill();
    g.lineStyle(2.5, P.playerRing, 0.85);
    g.drawCircle(0, 0, 12);
    g.lineStyle(3, P.playerRing, 0.9);
    g.moveTo(0, -10);
    g.lineTo(0, top + 24);
    g.lineStyle(0);
    // 印
    g.beginFill(P.player, 0.18);
    g.drawCircle(0, top, 40);
    g.endFill();
    g.lineStyle(4, hexNum(P.halo, P.bg), 1);
    g.beginFill(P.player, 1);
    g.drawRoundedRect(-24, top - 24, 48, 48, 6);
    g.endFill();
    box.addChild(g);

    const glyph = new PIXI.Text('我', { fontFamily: MAP_FONT, fontSize: 32, fill: '#fbe9dc' });
    glyph.anchor.set(0.5);
    glyph.y = top;
    box.addChild(glyph);

    const label = new PIXI.Text(playerName, {
      fontFamily: MAP_FONT,
      fontSize: 34,
      fill: P.playerText,
      fontWeight: '400',
      align: 'center',
      letterSpacing: 4,
      stroke: P.halo,
      strokeThickness: 8,
    });
    label.anchor.set(0.5, 1);
    label.y = top - 30;
    (label as any).isNameLabel = true;
    box.addChild(label);

    box.scale.set(this.markerScale('people'));
    playerLayer.addChild(box);
  }

  /**
   * 居中到指定坐标
   */
  centerTo(x: number, y: number, animate: boolean = true) {
    const targetX = this.app.screen.width / 2 - x * this.worldContainer.scale.x;
    const targetY = this.app.screen.height / 2 - y * this.worldContainer.scale.y;

    if (animate) {
      // 简单的动画实现
      const startX = this.worldContainer.x;
      const startY = this.worldContainer.y;
      const duration = 500; // 毫秒
      const startTime = Date.now();

      const animateStep = () => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);

        // 使用 easeInOutQuad 缓动函数
        const easeProgress = progress < 0.5
          ? 2 * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 2) / 2;

        this.worldContainer.x = startX + (targetX - startX) * easeProgress;
        this.worldContainer.y = startY + (targetY - startY) * easeProgress;

        if (progress < 1) {
          requestAnimationFrame(animateStep);
        }
      };

      requestAnimationFrame(animateStep);
    } else {
      this.worldContainer.x = targetX;
      this.worldContainer.y = targetY;
    }
  }

  /**
   * 按地图数据的真实范围铺满画布。
   *
   * 以前只按 config.width/height 适配：城市地图的配置常是 10000×10000，
   * 而轮廓与道路只占 6800×5200，整张图被缩到画布的一半，右下留一大片空白，
   * 道路看起来就像伸到了图外。这里改成按实际几何范围取景。
   */
  fitToBounds(bounds: { minX: number; minY: number; maxX: number; maxY: number }, margin = 0.08) {
    if (this.destroyed || !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.minY)) return;
    const w = Math.max(1, bounds.maxX - bounds.minX);
    const h = Math.max(1, bounds.maxY - bounds.minY);
    const fit = Math.min(
      this.app.screen.width / (w * (1 + margin)),
      this.app.screen.height / (h * (1 + margin)),
    );
    // 大地图的 fit 可能低于配置的 minZoom，小地图则可能高于 maxZoom；
    // 先把边界放开，否则「适配」会被夹回去，地图又缩成一小块。
    this.config.minZoom = Math.min(this.config.minZoom || 0.02, fit / 2);
    this.config.maxZoom = Math.max(this.config.maxZoom || 4, fit * 2);
    this.setZoom(fit, false);
    this.centerTo(bounds.minX + w / 2, bounds.minY + h / 2, false);
  }

  /**
   * 视口坐标 → 世界坐标。
   * 手动落点（「添加地点」里点图选位置）要用：玩家点的是屏幕，存的是世界坐标。
   * 换算口径与 handleClick 里一致，别在这里另起一套。
   */
  clientToWorld(clientX: number, clientY: number): GameCoordinates {
    const { x, y } = this.toCanvasPoint(clientX, clientY);
    const scale = this.worldContainer.scale.x || 1;
    return {
      x: (x - this.worldContainer.x) / scale,
      y: (y - this.worldContainer.y) / scale,
    };
  }

  /**
   * 获取视口状态
   */
  getViewportState(): ViewportState {
    // 计算中心点在世界坐标系中的位置
    const centerX = (this.app.screen.width / 2 - this.worldContainer.x) / this.worldContainer.scale.x;
    const centerY = (this.app.screen.height / 2 - this.worldContainer.y) / this.worldContainer.scale.y;

    return {
      x: centerX,
      y: centerY,
      scale: this.worldContainer.scale.x,
      screenWidth: this.app.screen.width,
      screenHeight: this.app.screen.height,
    };
  }

  /**
   * 设置缩放级别
   */
  setZoom(scale: number, animate: boolean = true) {
    // 限制缩放范围
    const minScale = this.config.minZoom || 0.1;
    const maxScale = this.config.maxZoom || 4;
    const clampedScale = Math.max(minScale, Math.min(maxScale, scale));

    // 获取当前中心点在世界坐标系中的位置
    const centerX = (this.app.screen.width / 2 - this.worldContainer.x) / this.worldContainer.scale.x;
    const centerY = (this.app.screen.height / 2 - this.worldContainer.y) / this.worldContainer.scale.y;

    if (animate) {
      // 简单的缩放动画
      const startScale = this.worldContainer.scale.x;
      const duration = 300; // 毫秒
      const startTime = Date.now();

      const animateStep = () => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);

        // 使用 easeInOutQuad 缓动函数
        const easeProgress = progress < 0.5
          ? 2 * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 2) / 2;

        const currentScale = startScale + (clampedScale - startScale) * easeProgress;
        this.worldContainer.scale.set(currentScale);
        this.syncMarkerScale();

        // 调整位置，保持中心点不变
        this.worldContainer.x = this.app.screen.width / 2 - centerX * currentScale;
        this.worldContainer.y = this.app.screen.height / 2 - centerY * currentScale;

        if (progress < 1) {
          requestAnimationFrame(animateStep);
        }
      };

      requestAnimationFrame(animateStep);
    } else {
      this.worldContainer.scale.set(clampedScale);
      this.syncMarkerScale();
      // 调整位置，保持中心点不变
      this.worldContainer.x = this.app.screen.width / 2 - centerX * clampedScale;
      this.worldContainer.y = this.app.screen.height / 2 - centerY * clampedScale;
    }
  }

  /**
   * 缩放变化后重排标记：地点图标跟着地图一起放大，人物标记保持固定的屏幕尺寸。
   * 大陆、势力、区域的多边形本来就是世界坐标，不需要另外处理。
   */
  private syncMarkerScale() {
    // 第 4 层里除了地点容器，还有道路 Graphics。
    // 道路顶点是世界坐标，绝不能跟着地点图标做反向缩放，否则会整体放大并越出街区。
    this.layers.get(4)?.children.forEach((child) => {
      if ((child as any).labelSprite) this.applyPlaceScale(child as PIXI.Container);
    });
    this.layers.get(5)?.children.forEach((child) => child.scale.set(this.markerScale('people')));
    // 大陆水印与区域名同样随缩放变化，但需固定屏幕字号，否则放大后整屏皆为文字
    for (const layer of [2, 3]) {
      this.layers.get(layer)?.children.forEach((child) => {
        if (child instanceof PIXI.Text) this.applyTerritoryLabelScale(child);
      });
    }
    this.declutterLabels();
  }

  /** 数据刚灌完时重算标记比例与标签遮挡（addLocation 只做了单个图标的比例） */
  refreshMarkers() {
    if (this.destroyed) return;
    this.syncMarkerScale();
  }

  /**
   * 标签遮挡剔除：城市地图动辄几百个地点，字号恒定 13px 时全量显示会糊成一片。
   * 这里按屏幕包围盒做一次贪心筛选，人物 > 地点 > 区域优先；图标始终保留，
   * 只是被挡住的文字暂时不画，放大后自然会有更多名字露出来。
   */
  private declutterLabels() {
    interface LabelBox { text: PIXI.Text; box: PIXI.Rectangle; priority: number }
    const items: LabelBox[] = [];
    const pad = 2;

    const addLabel = (text: PIXI.Text | undefined, priority: number) => {
      if (!text) return;
      text.visible = true;
      const box = text.getBounds();
      if (!box.width || !box.height) return;
      items.push({ text, box, priority });
    };

    // 大陆水印（layer 2）优先级最低：有地点名压上来时让位，别抢视觉
    this.layers.get(2)?.children.forEach((child) => {
      if (child instanceof PIXI.Text) addLabel(child, 0);
    });
    // 区域名（layer 3）：直接挂在图层下的 Text
    this.layers.get(3)?.children.forEach((child) => {
      if (child instanceof PIXI.Text) addLabel(child, 1);
    });
    // 地点名（layer 4）：挂在地点容器里的 labelSprite
    this.layers.get(4)?.children.forEach((child) => {
      if (child instanceof PIXI.Container) addLabel((child as any).labelSprite as PIXI.Text | undefined, 2);
    });
    // 人物与玩家（layer 5）：名字写在圆牌上方，优先级最高
    this.layers.get(5)?.children.forEach((child) => {
      if (!(child instanceof PIXI.Container)) return;
      const nameLabel = child.children.find((c) => (c as any).isNameLabel) as PIXI.Text | undefined;
      addLabel(nameLabel, 3);
    });

    items.sort((a, b) => b.priority - a.priority);
    const placed: PIXI.Rectangle[] = [];
    for (const item of items) {
      const collides = placed.some((r) =>
        item.box.x < r.x + r.width + pad &&
        item.box.x + item.box.width + pad > r.x &&
        item.box.y < r.y + r.height + pad &&
        item.box.y + item.box.height + pad > r.y
      );
      if (collides) item.text.visible = false;
      else placed.push(item.box);
    }
  }

  /**
   * 水印文字的屏幕字号封顶：字号跟着地图一起变，但不超过 labelCap 指定的屏幕像素。
   * 大陆、区域这类名字画在世界坐标里，不设上限的话放到两倍就成了一屏一个字。
   */
  private applyTerritoryLabelScale(label: PIXI.Text) {
    const base = Number((label as any).baseFontSize);
    const cap = Number((label as any).labelCap);
    if (!base || !cap) return;
    const zoom = this.worldContainer.scale.x || 1;
    const screen = Math.min(cap, Math.max(9, base * zoom));
    label.scale.set(screen / (base * zoom));
  }

  /**
   * 地点标记的缩放：图标与地图同比放大，地名反向补偿。
   *
   * 图标以前按「屏幕尺寸恒定」处理，放大地图时点位还是那几个像素，
   * 一片地点挤在一起根本挑不中。现在图标随地图同比例放大（和大陆、区域一个比例），
   * 放到屏幕上半径约 16 像素后不再变大 —— 再放大就成一个个色块了；
   * 地名反过来按缩放补偿，始终维持约 13 像素的字号，紧贴图标下方。
   */
  private applyPlaceScale(container: PIXI.Container) {
    const label = (container as any).labelSprite as PIXI.Text | undefined;
    // 只处理地点标记；道路等 Graphics 没有 labelSprite，保持世界坐标原样。
    if (!label) return;
    const zoom = this.worldContainer.scale.x || 1;
    const scale = this.markerScale('place');
    container.scale.set(scale);
    const shrink = 13 / (100 * scale * zoom);
    label.scale.set(Number.isFinite(shrink) && shrink > 0 ? shrink : 1);
    // 图标基准半径 22 × 1.55 是多数图标的实际外沿，留 4px 屏幕间距
    label.y = 34 + 4 / (scale * zoom);
  }

  /**
   * 标记的缩放系数。
   *
   * place：先按地图同比（系数固定 1.45），屏幕半径涨到 16px 后转为反比补偿，
   * 于是「放大看得更清楚」和「别大到盖住半张图」两头都占住；
   * people：玩家与 NPC 始终维持固定的屏幕尺寸，任何缩放下都找得到自己。
   */
  private markerScale(kind: 'place' | 'people') {
    const zoom = this.worldContainer.scale.x || 1;
    if (kind === 'people') return Math.max(0.05, Math.min(8, 0.38 / zoom));
    // 34 是图标的外沿半径（22 × 1.55）：34 × 系数 × 缩放 = 屏幕半径
    return Math.max(0.02, Math.min(1.45, 16 / (34 * zoom)));
  }

  /**
   * 计算多边形中心点
   */
  private calculatePolygonCenter(points: { x: number; y: number }[]): { x: number; y: number } {
    if (points.length === 0) return { x: 0, y: 0 };

    const sumX = points.reduce((sum, point) => sum + point.x, 0);
    const sumY = points.reduce((sum, point) => sum + point.y, 0);

    return {
      x: sumX / points.length,
      y: sumY / points.length,
    };
  }

  /**
   * 判断点是否在多边形内（射线法）
   */
  private isPointInPolygon(x: number, y: number, polygon: { x: number; y: number }[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x;
      const yi = polygon[i].y;
      const xj = polygon[j].x;
      const yj = polygon[j].y;

      const intersect = ((yi > y) !== (yj > y)) &&
        (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /**
   * 计算多边形面积（Shoelace公式）
   */
  private calculatePolygonArea(polygon: { x: number; y: number }[]): number {
    let area = 0;
    for (let i = 0; i < polygon.length; i++) {
      const j = (i + 1) % polygon.length;
      area += polygon[i].x * polygon[j].y;
      area -= polygon[j].x * polygon[i].y;
    }
    return Math.abs(area / 2);
  }

  /**
   * 事件监听
   */
  on(event: string, callback: (data?: unknown) => void) {
    if (!this.eventCallbacks.has(event)) {
      this.eventCallbacks.set(event, []);
    }
    this.eventCallbacks.get(event)!.push(callback);
  }

  /**
   * 触发事件
   */
  private emit(event: string, data?: unknown) {
    const callbacks = this.eventCallbacks.get(event);
    if (callbacks) {
      callbacks.forEach((callback) => callback(data));
    }
  }

  /**
   * 跟随页面主题换配色。不重建渲染器。
   */
  setTheme(theme: MapTheme) {
    if (this.destroyed) return;
    this.palette = PALETTES[theme];
    this.config.theme = theme;
    this.app.renderer.background.color = this.palette.bg;
  }

  /**
   * 清空地图
   */
  clear() {
    // 由于已禁用事件系统，直接清理即可
    this.layers.forEach((layer) => {
      const children = [...layer.children];
      layer.removeChildren();

      children.forEach((child) => {
        try {
          child.destroy({ children: true, texture: false, baseTexture: false });
        } catch {
          // 忽略销毁错误
        }
      });
    });

    this.locationSprites.clear();
    this.continentBounds.clear();
    this.drawBackground();

    console.log('[地图管理器] 地图已清空');
  }

  /**
   * 调整大小
   */
  resize(width: number, height: number) {
    if (this.destroyed || !this.app.renderer || width <= 0 || height <= 0) return;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.app.screen.width === w && this.app.screen.height === h) return;

    // 缩放/侧栏变化后保持世界中心，别让地图跳回角落。
    const center = this.getViewportState();
    this.app.renderer.resize(w, h);
    // autoDensity 会写 style，但容器尺寸变化时外部未必走到这里；显式写死更稳。
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.style.display = 'block';
    this.centerTo(center.x, center.y, false);
  }

  /**
   * 销毁。可重复调用：主题切换和页面卸载都会走到这里。
   */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;

    // Pixi 销毁后 app.renderer 会被置空，app.view 随之变成 undefined。
    // 监听绑在构造时的 canvas 上，这里也从它上面卸。
    const canvas = this.canvas;
    canvas.removeEventListener('mousedown', this.boundOnDragStart);
    canvas.removeEventListener('mousemove', this.boundOnDragMove);
    canvas.removeEventListener('mouseup', this.boundOnDragEnd);
    canvas.removeEventListener('mouseleave', this.boundOnDragEnd);
    canvas.removeEventListener('touchstart', this.boundOnTouchStart);
    canvas.removeEventListener('touchmove', this.boundOnTouchMove);
    canvas.removeEventListener('touchend', this.boundOnTouchEnd);
    canvas.removeEventListener('wheel', this.boundOnWheel);

    try {
      this.app.ticker?.stop();
    } catch {
      // ticker 可能已经停过
    }

    try {
      this.worldContainer?.destroy({ children: true });
    } catch {
      // 忽略销毁错误
    }

    try {
      // removeView 必须为 false：画布节点属于 Vue，摘掉后下次初始化会拿到已脱离文档的元素。
      if (this.app.renderer) this.app.destroy(false, { children: true, texture: true, baseTexture: true });
    } catch {
      // 忽略销毁错误
    }

    // 4. 清理引用
    this.layers?.clear();
    this.locationSprites.clear();
    this.eventCallbacks.clear();
    this.continentBounds.clear();

    console.log('[地图管理器] 已销毁');
  }
}
