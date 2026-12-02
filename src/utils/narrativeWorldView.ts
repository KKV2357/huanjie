/**
 * [省 token · A1] 世界分支的「叙事视图」。
 *
 * 病灶：`世界.信息` 里塞着整张地图的几何 —— 大洲边界多边形、上百个地点的 coordinates、
 * 上百个区域的多边形。当初实测单回合这一块 84,126 字符，占整个系统提示词的 72%，
 * 而模型写正文根本用不到坐标，它只需要「这是哪、附近有什么、这片区域叫什么」。
 *
 * 做法：只改「发给模型的那一份」，存档与地图页渲染完全不动（它们读的是原始存档）。
 * 保留：世界名 / 背景 / 纪元 / 当前所在 / 本区域地点（带描述）/ 最近的地点名 /
 *       区域名录（只留名字，供模型知道地理名词怎么写）/ 势力名。
 * 删除：大洲边界、区域多边形、所有 coordinates、整本「境界地图集」。
 *
 * 目标体量：从 8 万字符降到 2~3 千字符。
 *
 * 独立成模块是为了可测：这里全是纯函数，不碰 store / 不碰 localStorage，
 * 可以直接用合成数据断言「该删的真的删了、该留的没丢」。
 */

/** 一个地点里只留这四样：名字、类型、描述（截断）、安全等级 */
const LOCAL_PLACE_LIMIT = 12;
const NEARBY_LIMIT = 8;
const FACTION_LIMIT = 40;
const DESC_CLIP = 60;
const CONTINENT_DESC_CLIP = 100;
const WORLD_BACKGROUND_CLIP = 400;

export function buildNarrativeWorldView(world: any, playerLocation: any): Record<string, unknown> {
  if (!world || typeof world !== 'object') return world;

  const info = (world as any).信息 || {};
  const clip = (v: unknown, n: number): string => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    return s.length > n ? `${s.slice(0, n)}…` : s;
  };

  // 当前所在：位置描述形如「日本·长野县·木曾山居」，也兼容结构化字段
  const loc = playerLocation || {};
  const parts = String(loc.描述 || '')
    .split(/[·・>＞/]/)
    .map((s: string) => s.trim())
    .filter(Boolean);
  const curContinent = String(loc.大陆 || loc.洲 || parts[0] || '');
  const curRegion = String(loc.区域 || parts[1] || '');
  const curPlace = String(loc.地点 || parts[2] || '');
  const curX = Number(loc.x);
  const curY = Number(loc.y);

  // ========== [境界地图集] 整本图集不发，但要从里面挑出「当前那张」当数据源 ==========
  //
  // 开了「境界分层地图」之后，真正在用的地图是 `地图集[当前境界]`，
  // 而 `世界.信息` 可能只是个旧壳（地点表是空的）。原来的写法把整本图集原样塞进提示词，
  // 一本图集 = 每个境界一张完整世界（大洲边界 + 区域边界 + 全部坐标），
  // 份量是单张地图的 N 倍，而模型**根本用不到**：
  // 提示词规则里没有「世界.地图集」这个路径，指令白名单里也只有「世界.地图」，
  // 所以它对模型来说是纯噪声。这里改成「挑一张用，其余丢掉」。
  const atlas = (world as any).地图集;
  const atlasMaps: any[] = atlas && typeof atlas === 'object' && !Array.isArray(atlas) ? Object.values(atlas) : [];
  let source: any = info;
  if (!(Array.isArray(info?.地点信息) && info.地点信息.length) && atlasMaps.length) {
    const found =
      atlasMaps.find(
        (m) =>
          Array.isArray(m?.信息?.地点信息) &&
          m.信息.地点信息.some((l: any) => curPlace && String(l?.名称 || '') === curPlace)
      ) ||
      atlasMaps.find(
        (m) =>
          Array.isArray(m?.信息?.区域信息) &&
          m.信息.区域信息.some((r: any) => curRegion && String(r?.名称 || '') === curRegion)
      ) ||
      atlasMaps[0];
    if (found?.信息) source = found.信息;
  }

  const continents: any[] = Array.isArray(source?.大陆信息) ? source.大陆信息 : [];
  const locations: any[] = Array.isArray(source?.地点信息) ? source.地点信息 : [];
  const regions: any[] = Array.isArray(source?.区域信息) ? source.区域信息 : [];
  const factions: any[] = Array.isArray(source?.势力信息) ? source.势力信息 : [];

  // 本区域地点：要带去描述，正文写到这片地方时得知道它长什么样
  const sameRegion = locations.filter((l) => curRegion && String(l?.位置 || '') === curRegion);
  const sameRegionNames = new Set(sameRegion.map((l) => String(l?.名称 || '')));
  const localPlaces = sameRegion.slice(0, LOCAL_PLACE_LIMIT).map((l) => ({
    名称: l?.名称,
    类型: l?.类型,
    ...(l?.描述 ? { 描述: clip(l.描述, DESC_CLIP) } : {}),
    ...(l?.安全等级 ? { 安全等级: l.安全等级 } : {}),
  }));

  // 附近地点：按坐标取最近的 8 个（仅名字，用来支撑「往东走是哪儿」这类叙述）
  let nearby: string[] = [];
  if (Number.isFinite(curX) && Number.isFinite(curY)) {
    nearby = locations
      .filter((l) => {
        const c = l?.coordinates;
        return (
          c &&
          Number.isFinite(Number(c.x)) &&
          Number.isFinite(Number(c.y)) &&
          !sameRegionNames.has(String(l?.名称 || ''))
        );
      })
      .map((l) => ({
        name: String(l?.名称 || ''),
        d: Math.hypot(Number(l.coordinates.x) - curX, Number(l.coordinates.y) - curY)
      }))
      .filter((x) => x.name)
      .sort((a, b) => a.d - b.d)
      .slice(0, NEARBY_LIMIT)
      .map((x) => x.name);
  }

  // 区域名录：只留名字并按大洲分组，模型只需要知道「有哪些地方」
  //
  // 分组字段叫 `所在大陆`（见 types/game.d.ts WorldRegion）。早期这里只认
  // `所在大洲` / `大陆`，两个都对不上真实数据，于是所有区域全被塞进「其它」，
  // 分组等于失效，模型只看到一坨没有归属的地名。三个名字都试一遍。
  const regionIndex: Record<string, string[]> = {};
  for (const r of regions) {
    const continent = String(r?.所在大陆 || r?.所在大洲 || r?.大陆 || '其它');
    if (!regionIndex[continent]) regionIndex[continent] = [];
    if (r?.名称) regionIndex[continent].push(String(r.名称));
  }

  // 世界名/纪元/背景取「当前那张图」的，取不到再回落 世界.信息（图集模式下它可能是旧壳）
  const meta = { ...(info || {}), ...(source && source !== info ? source : {}) };
  const slimInfo: Record<string, unknown> = {
    世界名称: meta.世界名称,
    世界纪元: meta.世界纪元,
    ...(meta.世界背景 ? { 世界背景: clip(meta.世界背景, WORLD_BACKGROUND_CLIP) } : {}),
    当前所在: {
      ...(curContinent ? { 大陆: curContinent } : {}),
      ...(curRegion ? { 区域: curRegion } : {}),
      ...(curPlace ? { 地点: curPlace } : {}),
      ...(loc.灵气浓度 != null ? { 灵气浓度: loc.灵气浓度 } : {})
    },
    ...(localPlaces.length ? { 本区域地点: localPlaces } : {}),
    ...(nearby.length ? { 附近地点: nearby } : {}),
    ...(Object.keys(regionIndex).length ? { 区域名录: regionIndex } : {}),
    ...(continents.length
      ? {
          大陆: continents
            .map((c) => ({ 名称: c?.名称, ...(c?.描述 ? { 描述: clip(c.描述, CONTINENT_DESC_CLIP) } : {}) }))
            .filter((c) => c.名称)
        }
      : {}),
    ...(factions.length
      ? { 势力: factions.slice(0, FACTION_LIMIT).map((f) => ({ 名称: f?.名称, ...(f?.类型 ? { 类型: f.类型 } : {}) })) }
      : {})
  };

  // 地图集只挑当前那张用，整本不再下发 —— 见上面 [境界地图集] 的说明
  const slimWorld: Record<string, unknown> = { ...(world as Record<string, unknown>) };
  delete slimWorld.地图集;
  return {
    ...slimWorld,
    信息: slimInfo
  };
}
