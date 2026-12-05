/**
 * [地图渲染] roads 可见性 + 地图配色回归
 *
 * 背景（2026-11-24 用户反馈）：
 *   1. 「给 subregion 加了 road（就是 roads），识别程序没生效」——
 *      实际是三个问题叠加：只导入到地图库没「应用到存档」；道路画在 TERRAIN 层
 *      被大陆/区域填充整片盖住；道路用的是大陆边界的淡色，在米色底图上等于隐形。
 *   2. 「地图都是灰色的，JSON 里明明设了颜色」——
 *      neutralize() 把 R/G/B 压成同一个值，数据里的 #4f8fc0 全变成灰。
 *
 * 这里锁住「修复不能被改回去」的关键点。渲染结果本身靠截图验证
 * （.preview/_shot-worldmap.mjs），这里锁的是接线与参数。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const mgr = read('src/engine/rules/world/gameMapManager.ts');
const page = read('src/ui/views/game/WorldMapPage.vue');

console.log('\n[一] 道路必须画在「区域之上、地点之下」');

{
  // addRoad 要能指定图层，否则调用方永远只能画到 TERRAIN(1)
  ok('addRoad 接受图层参数', /addRoad\(\s*road:[^)]*layerId:\s*number\s*=\s*1/s.test(mgr));
  ok('addRoad 用参数取图层', /this\.layers\.get\(layerId\)/.test(mgr));

  // 调用点：必须传 4（LOCATION），并且排在地点循环之前
  const roadLoop = page.indexOf('for (const r of wi.道路信息');
  const locLoop = page.indexOf('for (const l of normalizeLocationsData(wi.地点信息');
  const regionLoop = page.indexOf('const rawRegions = (wi as any).区域信息');
  ok('道路上屏有独立循环', roadLoop > 0);
  ok('道路循环传 LOCATION 层(4)', /for \(const r of wi\.道路信息[\s\S]{0,220}addRoad\(r,\s*4\)/.test(page));
  ok('道路在区域之后', regionLoop > 0 && roadLoop > regionLoop);
  ok('道路在地点之前', locLoop > 0 && roadLoop < locLoop);
  ok('地形层不再画道路（会被大陆/区域盖住）', !/for \(const r of wi\.道路信息[\s\S]{0,200}addRoad\(r\)/.test(page));
}

console.log('\n[二] 道路要有自己的颜色与不透明度');

{
  ok('调色板新增 roadLine', /roadLine:\s*0x[0-9a-f]{6}/i.test(mgr));
  const roadLines = mgr.match(/roadLine:\s*0x[0-9a-f]{6}/gi) || [];
  ok('两套主题都配了 roadLine', roadLines.length >= 2, `实际 ${roadLines.length}`);
  ok('addRoad 用 roadLine 而不是大陆边界色', /const lineColor = this\.palette\.roadLine/.test(mgr));
  ok('道路不透明度足够（≥0.4）', /lineStyle\(lineWidth, lineColor, roadClass\.includes\('highway'\) \? 0\.6\d : 0\.5\d\)/.test(mgr));
}

console.log('\n[三] 地图配色必须尊重 JSON 里的颜色');

{
  ok('存在「使用数据色」开关', /USE_MAP_DATA_COLORS\s*=\s*true/.test(mgr));
  ok('有统一的取色入口 resolveMapColor', /const resolveMapColor = \(color: number, dark: boolean\): number =>/.test(mgr));
  ok('resolveMapColor 默认不去色', /USE_MAP_DATA_COLORS \? color : neutralize\(color, dark\)/.test(mgr));
  // 区域填充与地点图标都必须走 resolveMapColor
  const territory = mgr.slice(mgr.indexOf('addTerritory(location'), mgr.indexOf('addTerritory(location') + 1200);
  ok('区域色块走 resolveMapColor', territory.includes('resolveMapColor'));
  const locStart = mgr.indexOf('addLocation(location');
  // 切片要够长：取色在图标创建处，离函数头有几十行
  const loc = mgr.slice(locStart, locStart + 3000);
  ok('地点图标走 resolveMapColor', /const tone = resolveMapColor\(/.test(loc));
  // 区域填充浓度：0.3 太淡，实测看不出色相
  ok('区域填充浓度 ≥0.5', /beginFill\(color, isRegion \? 0\.5\d : /.test(mgr));
}

console.log('\n[四] 导入 → 应用的最后一公里不能悄悄失效');

{
  // 地图库「应用到存档」写的就是 worldInfo / realmMapCollection，缺一个就会「导入了但地图没变」
  const lib = read('src/ui/components/dashboard/WorldMapLibraryPanel.vue');
  ok('库面板有「应用到存档」', lib.includes('应用到存档'));
  ok('应用时写 worldInfo', /applyMapToSave[\s\S]{0,900}updateState\('worldInfo'/.test(lib));
  ok('分层地图时同步写当前境界', /realmMapCollection = \{ \.\.\.collection/.test(lib));
  // 导入后要明确告诉用户「入库 ≠ 生效」
  ok('导入提示要求点「应用到存档」', lib.includes('点「应用到存档」生效'));
  // 「导入了但没生效」要常驻提醒：靠一次性的 mapMsg 提醒不住（会被下一次操作覆盖）
  ok('库面板有未应用提示', /notAppliedHint/.test(lib));
  ok('提示比对的是存档里的世界名称', /世界名称[\s\S]{0,120}notAppliedHint|notAppliedHint[\s\S]{0,400}世界名称/.test(lib));
}

console.log('\n[五] 两处 SVG 预览必须共用同一个组件');

{
  // 2026-11-24：游戏内调通了 roads 与配色，创角页却还是灰的、也没有道路 ——
  // 因为两处各写了一份 SVG 预览。这里锁住「只有一份实现」。
  const shared = read('src/ui/components/map/WorldMapPreview.vue');
  const step = read('src/ui/components/character-creation/Step_WorldMapSelection.vue');
  const lib = read('src/ui/components/dashboard/WorldMapLibraryPanel.vue');

  ok('共享预览组件存在', shared.length > 3000);
  ok('创角页引用共享组件', /import WorldMapPreview from '@\/ui\/components\/map\/WorldMapPreview\.vue'/.test(step));
  ok('创角页把 info 交给共享组件', /<WorldMapPreview[\s\S]{0,400}:info="selectedMap\.info"/.test(step));
  ok('库面板引用共享组件', /import WorldMapPreview from '@\/ui\/components\/map\/WorldMapPreview\.vue'/.test(lib));
  ok('库面板把 info 交给共享组件', /<WorldMapPreview[\s\S]{0,200}:info="activeMap\?\.info"/.test(lib));

  // 宿主里不能再出现自己画的 SVG（发现 <svg + polygon 就说明又写了一套）
  for (const [name, text] of [['创角页', step], ['库面板', lib]]) {
    const tpl = text.slice(0, text.indexOf('<script'));
    ok(`${name}不再手写地图 <svg>`, !/<svg[\s\S]{0,400}polygon/.test(tpl));
  }

  // 五层都要画，而且顺序是 地形 → 大陆 → 区域 → 道路 → 地点
  const order = ['terrains', 'regions', 'subRegions', 'roads', 'pois'].map((k) => shared.indexOf(`in ${k}"`));
  ok('五层都渲染', order.every((i) => i > 0), JSON.stringify(order));
  ok('图层顺序：地形<大陆<区域<道路<地点', order.every((v, i) => i === 0 || v > order[i - 1]), JSON.stringify(order));

  // 配色：不能再把颜色折成灰
  ok('共享组件尊重 JSON 配色', /function fillOf[\s\S]{0,320}return raw/.test(shared));
  ok('共享组件没有折灰实现', !/lum\s*\*\s*64|neutralize/.test(shared));

  // 命中检测：放大后 pointer capture 会吃掉 click，只能自己在 pointerup 里算
  ok('共享组件在 pointerup 做命中检测', /function onPointerUp[\s\S]{0,600}hitTest\(/.test(shared));
  ok('共享组件有点选结果事件', /'pick-location'/.test(shared) && /'pick-region'/.test(shared));
  ok('地图图形上不再挂 @click（会被 pointer capture 屏蔽）', !/@click="pickable/.test(shared));

  // 出生点标记靠 overlay 插槽拿坐标换算函数，不能直接画在 SVG 里（会跟着放大十几倍）
  ok('共享组件提供 overlay 插槽并暴露 toScreen', /<slot name="overlay" :to-screen="toScreen"/.test(shared));
  ok('创角页用 overlay 画出生点标记', /#overlay="\{ toScreen \}"/.test(step));
}

console.log('\n[六] 道路不能跟着地点图标反向缩放');

{
  // 道路与地点同在 layer 4，但道路顶点就是世界坐标；
  // 一旦被 applyPlaceScale 按原点缩放，就会整张越出街区（创角 SVG 预览没有这个问题）。
  ok('同步缩放只处理带 labelSprite 的地点', /if \(\(child as any\)\.labelSprite\) this\.applyPlaceScale/.test(mgr));
  ok('applyPlaceScale 对无 labelSprite 的对象提前返回', /const label = \(container as any\)\.labelSprite[\s\S]{0,120}if \(!label\) return;[\s\S]{0,160}container\.scale\.set/.test(mgr));
}

console.log('\n[七] 出生点只由点击移动，划出地图不能改点');

{
  const preview = read('src/ui/components/map/WorldMapPreview.vue');
  // 2026-12-03：pointerleave / pointercancel 原来直接挂 onPointerUp，
  // 鼠标划出地图（去右侧改选项）时拿「离开那一刻的坐标」跑一次命中检测，
  // 出生点就被改到边缘 —— 看起来像「点位跟着鼠标跑」。
  ok('离开/取消走专门的收尾函数', /@pointerleave="onPointerAbort"/.test(preview) && /@pointercancel="onPointerAbort"/.test(preview));
  ok('离开/取消不再触发点选', !/@pointerleave="onPointerUp"/.test(preview) && !/@pointercancel="onPointerUp"/.test(preview));
  ok('收尾函数不碰 hitTest', /function onPointerAbort\(\)[\s\S]{0,300}?\n\}/.test(preview) && !/function onPointerAbort\(\)[\s\S]{0,200}hitTest/.test(preview));
  ok('只有在图上按下过才算点选', /let downOnStage = false/.test(preview) && /if \(!downOnStage\) return/.test(preview));
}

console.log(`\n地图渲染回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
