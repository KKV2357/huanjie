/**
 * 玩家位置 AI 判定器
 *
 * 主流程里 AI 每回合会写 角色.位置 {描述,x,y}，但坐标常是自行估算的，
 * 一旦与地图数据对不上，世界地图就找不到玩家。这里用模型结合
 * 「当前位置描述 + 最近正文 + 玩家输入 + 地图已知地点」重新判定落点：
 *   - 命中已收录地点 → 直接取其坐标（不新造地点）
 *   - 只在地点附近/野外 → 在已知坐标基础上做小偏移
 *   - 信息不足 → 仍给最合理猜测，并标注低置信度
 */

import { getTavernHelper } from '@/engine/ai/tavern';
import { parseJsonSmart } from '@/engine/parse/jsonExtract';
import { promptStorage } from '@/engine/prompt/library/promptStorage';

// ─── 类型 ─────────────────────────────────────────────────────────────────

export interface KnownLocation {
  名称: string;
  类型?: string;
  描述?: string;
  x?: number;
  y?: number;
}

export interface KnownContinent {
  名称: string;
  描述?: string;
  边界?: { x: number; y: number }[];
}

export interface PlayerLocationResolveParams {
  /** 指令里写的当前位置描述，如「苍冥灵境·青石镇·某间客栈」 */
  currentDesc: string;
  /** 指令里已给的坐标（可能缺失或不准） */
  currentX?: number;
  currentY?: number;
  /** 最近几段正文（AI 叙事，按时间正序拼接） */
  recentStory: string;
  /** 最近几轮玩家输入 */
  recentInputs: string;
  /** 地图上的大陆清单 */
  continents: KnownContinent[];
  /** 地图上的地点清单（含坐标） */
  locations: KnownLocation[];
  /** 玩家境界，用于活动范围约束 */
  playerRealm?: string;
  /** 地图宽高 */
  mapSize: { width: number; height: number };
}

export interface PlayerLocationResolveResult {
  success: boolean;
  /** 命中的已收录地点名（野外/路上时为空） */
  matchedLocation?: string;
  /** 判定后的坐标 */
  coordinates?: { x: number; y: number };
  /** 规范化后的三层位置描述 */
  normalizedDesc?: string;
  /** 置信度：high=明确在某地点，medium=地点附近/推断，low=信息不足 */
  confidence?: 'high' | 'medium' | 'low';
  /** 一句话依据，用于界面提示 */
  reason?: string;
  error?: string;
}

// ─── 默认提示词 ───────────────────────────────────────────────────────────

const defaultPrompt = (mapSize: { width: number; height: number }) => `你是修仙世界的地理推演官。根据玩家当前位置描述、最近剧情正文和玩家指令，判定玩家此刻在世界地图上的落点。

【坐标规则】
- 地图范围为 0~${Math.round(mapSize.width)}（x）、0~${Math.round(mapSize.height)}（y）；向东 x 增大，向南 y 增大
- 若给出了所属大陆的范围，坐标必须落在该范围内

【判定优先级】（从高到低，命中即停）
1. 正文或指令明确提到某个已收录地点（城池/宗门/山脉/坊市等）→ 用该地点，坐标照抄它给出的坐标，不要重新估算
2. 只提到在某已收录地点「附近/城外/山门外/不远处」→ 取该地点坐标，再朝正文描述的方向偏移，偏移量不超过地图宽度的 2%
3. 完全在野外、路上、两地之间 → 取正文提到的最相关地点的坐标附近，地点名留空
4. 正文信息不足 → 结合玩家境界的活动范围给最合理的位置，置信度给 low

【硬性要求】
- 严禁凭空编造一个不在清单里的地名充当「地点」字段
- 坐标必须是整数，且落在给定范围内
- 描述字段写成「大陆·地点·建筑」三层，第三层可省略；大陆名必须来自给定的大陆清单

【严格输出】只输出一个 JSON 对象，不要代码块或解释文字：
{"地点":"已收录地点名，野外则留空字符串","描述":"大陆·地点·建筑","坐标":{"x":数字,"y":数字},"置信度":"high|medium|low","依据":"一句话说明判断依据"}`;

// ─── 工具 ─────────────────────────────────────────────────────────────────

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const boundsOf = (c: KnownContinent) => {
  const b = c.边界;
  if (!b?.length) return null;
  const xs = b.map((p) => p.x).filter((n) => Number.isFinite(n));
  const ys = b.map((p) => p.y).filter((n) => Number.isFinite(n));
  if (!xs.length || !ys.length) return null;
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};

/** 正文/输入里出现的地名，按长度倒序，便于优先匹配长名 */
const mentionedNames = (text: string, names: string[]): string[] =>
  names
    .filter((n) => n.length >= 2 && text.includes(n))
    .sort((a, b) => b.length - a.length);

// ─── 主函数 ───────────────────────────────────────────────────────────────

export async function resolvePlayerLocation(
  params: PlayerLocationResolveParams
): Promise<PlayerLocationResolveResult> {
  const tavern = getTavernHelper();
  if (!tavern) {
    return { success: false, error: 'AI 服务未初始化，请在设置中配置 AI 服务' };
  }

  const {
    currentDesc,
    currentX,
    currentY,
    recentStory,
    recentInputs,
    continents,
    locations,
    playerRealm,
    mapSize,
  } = params;

  const customBase = await promptStorage.get('playerLocation');
  const baseRule = customBase?.trim() || defaultPrompt(mapSize);

  // 大陆清单 + 范围
  const continentLines = continents.slice(0, 12).map((c) => {
    const b = boundsOf(c);
    const range = b
      ? `x∈[${Math.round(b.minX)},${Math.round(b.maxX)}] y∈[${Math.round(b.minY)},${Math.round(b.maxY)}]`
      : '范围未知';
    return `- ${c.名称}${c.描述 ? `（${String(c.描述).slice(0, 40)}）` : ''} ${range}`;
  });

  // 地点清单：优先给有坐标的，正文提到的排在前面
  const storyText = `${recentStory}\n${recentInputs}\n${currentDesc}`;
  const withCoord = locations.filter((l) => Number.isFinite(l.x) && Number.isFinite(l.y));
  const mentioned = new Set(mentionedNames(storyText, withCoord.map((l) => l.名称)));
  const ordered = [
    ...withCoord.filter((l) => mentioned.has(l.名称)),
    ...withCoord.filter((l) => !mentioned.has(l.名称)),
  ].slice(0, 60);
  const locationLines = ordered.map(
    (l) => `- ${l.名称}${l.类型 ? `（${l.类型}）` : ''} (${Math.round(l.x as number)},${Math.round(l.y as number)})`
  );

  const contextPrompt = `
【地图范围】${mapSize.width} × ${mapSize.height}
【大陆清单】
${continentLines.join('\n') || '（无大陆数据）'}

【已收录地点（名称（类型）(x,y)）】
${locationLines.join('\n') || '（无地点数据）'}

【玩家境界】${playerRealm || '未知'}
【指令里写的当前位置描述】${currentDesc || '（空）'}
${Number.isFinite(currentX) && Number.isFinite(currentY) ? `【指令里写的坐标】(${Math.round(currentX as number)},${Math.round(currentY as number)})（仅供参考，可能是估算值，与正文冲突时以正文为准）` : '【指令里写的坐标】（缺失）'}

【最近玩家指令（由远及近）】
${recentInputs || '（无）'}

【最近剧情正文（由远及近）】
${recentStory || '（无）'}

请判定玩家此刻的落点，按要求的 JSON 输出。`;

  try {
    const response = await tavern.generateRaw({
      ordered_prompts: [
        { role: 'user', content: `${baseRule}\n${contextPrompt}` },
        { role: 'user', content: '请直接输出 JSON，不要有任何其他文字。' },
      ],
      should_stream: false,
      usageType: 'location_lookup',
      overrides: { world_info_before: '', world_info_after: '' },
    });

    let responseText: string;
    if (response && typeof response === 'object' && 'text' in response) {
      responseText = (response as { text: string }).text;
    } else if (typeof response === 'string') {
      responseText = response;
    } else {
      responseText = String(response);
    }

    const cleaned = responseText
      .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
      .replace(/<thinking>[\s\S]*/gi, '')
      .trim();

    const raw = parseJsonSmart<{
      地点?: string;
      描述?: string;
      坐标?: { x: number; y: number };
      置信度?: string;
      依据?: string;
    }>(cleaned);

    const cx = Number(raw?.坐标?.x);
    const cy = Number(raw?.坐标?.y);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      return { success: false, error: 'AI 返回的数据缺少坐标' };
    }

    // 优先用「命中的已收录地点」的真实坐标，避免模型把坐标写偏
    const hitName = String(raw.地点 || '')
      .trim()
      .replace(/^[「『"'《]/, '')
      .replace(/[」』"'》]$/, '')
      .trim();
    const hit = hitName && !/^(无|空|野外|路上|未知)$/.test(hitName)
      ? withCoord.find((l) => l.名称 === hitName)
      : undefined;

    let x = hit ? (hit.x as number) : cx;
    let y = hit ? (hit.y as number) : cy;

    // 若命中了某大陆，把坐标夹进该大陆范围
    const descText = String(raw.描述 || '');
    const hitContinent = continents.find((c) => descText.includes(c.名称));
    const b = hitContinent ? boundsOf(hitContinent) : null;
    if (b) {
      const mx = Math.max(10, (b.maxX - b.minX) * 0.02);
      const my = Math.max(10, (b.maxY - b.minY) * 0.02);
      x = clamp(x, b.minX + mx, b.maxX - mx);
      y = clamp(y, b.minY + my, b.maxY - my);
    } else {
      x = clamp(x, 100, mapSize.width - 100);
      y = clamp(y, 100, mapSize.height - 100);
    }

    const confRaw = String(raw.置信度 || '').toLowerCase();
    const confidence: 'high' | 'medium' | 'low' =
      confRaw === 'high' || confRaw === 'medium' || confRaw === 'low'
        ? confRaw
        : hit
          ? 'high'
          : 'medium';

    return {
      success: true,
      matchedLocation: hit?.名称 || undefined,
      coordinates: { x: Math.round(x), y: Math.round(y) },
      normalizedDesc: descText || currentDesc || '',
      confidence,
      reason: String(raw.依据 || '').trim() || undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[玩家定位] 失败:', message);
    return { success: false, error: message };
  }
}
