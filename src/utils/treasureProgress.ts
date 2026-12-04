/**
 * 「服用奇珍异宝涨修为」的识别（2026-12-04，玩家口径第三条）。
 *
 * 规则：打坐修炼时功法与境界的点数同步涨；但玩家**吃药、吞丹、服奇珍**换来的修为
 * 属于外物催出来的，不该算成功法熟练 —— 所以这一回合的境界增量不记到功法书上。
 *
 * 判断只在「这一回合的指令批」层面做：
 *   - 指令里真的消耗了一件丹药 / 灵物 / 奇珍（delete、数量 -N、从清单 pull 掉）
 *   - 且这件东西的性质与「涨修为」有关（类型是丹药，或名称/描述/使用效果里提到修为、境界、灵力）
 * 宁可漏判也别误判：识别不出来就还是照常双记。
 *
 * 本模块不依赖 Vue，能进冒烟测试的单文件编译。
 */

/** 奇珍异宝类的类型关键词（游戏里 类型 只有 丹药/材料/其他 三档，靠名称与描述兜底） */
const TREASURE_TYPE_RE = /丹药|丹|灵药|灵物|灵材|灵果|灵草|灵芝|奇珍|异宝|宝物|天材|地宝|药材|仙丹|宝药/;

/** 物品文本里出现这些字样，就认为它是奔着修为去的 */
const PROGRESS_HINT_RE = /修为|境界|功力|真气|突破/;

/** 丹药里常见的「涨修为」取名（没有使用效果字段时兜底） */
const PROGRESS_PILL_NAME_RE = /聚气|聚灵|培元|凝元|凝神|冲窍|洗髓|易筋|筑基丹|大还|还元|养元|固本|开元|通脉/;

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * 这件东西像不像「吃了能涨修为」的天材地宝。
 *
 * 注意：`类型 === '丹药'` **不能**直接算数 —— 疗伤丹、清心散这类吃了不涨修为的
 * 也在这一类里，一律当珍宝会让「吃颗疗伤丹 + 打坐」的回合整份修为不记功法
 * （2026-12-04 筛查报告 P1-1）。所以丹药也要过语义：效果/描述里提到修为境界，
 * 或者名字本身就是聚气、培元这类。
 */
export function isProgressTreasure(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  if (item.类型 === '功法') return false;

  const type = asText(item.类型);
  const name = asText(item.名称);
  const effect = `${asText(item.使用效果)}${asText(item.效果)}${asText(item.描述)}`;
  const text = `${name}${effect}`;

  if (PROGRESS_HINT_RE.test(text)) return true;
  if (type === '丹药' || TREASURE_TYPE_RE.test(type) || TREASURE_TYPE_RE.test(name)) {
    return PROGRESS_PILL_NAME_RE.test(name);
  }
  return false;
}

const isItemPath = (p: string) => /^角色\.背包\.物品\.[^\.]+(\.|$)/.test(p);

/** 从 `角色.背包.物品.goods_1.数量` 取物品 ID */
const itemIdOf = (p: string): string => {
  const m = p.match(/^角色\.背包\.物品\.([^\.]+)/);
  return m ? m[1] : '';
};

export interface TreasureConsumption {
  consumed: boolean;
  names: string[];
}

/**
 * 这一批指令里有没有「吃掉一件能涨修为的珍宝」。
 * 必须在执行前调用 —— 指令跑完物品可能已经不在存档里了。
 */
export function turnConsumesTreasure(commands: any[], saveData: any): TreasureConsumption {
  const bag = saveData?.角色?.背包?.物品;
  const items = bag && typeof bag === 'object' ? bag : {};
  const names: string[] = [];

  for (const cmd of Array.isArray(commands) ? commands : []) {
    if (!cmd || typeof cmd !== 'object') continue;
    const action = String((cmd as any).action ?? '');
    const key = String((cmd as any).key ?? '');
    if (!key || !isItemPath(key)) continue;

    const item = items[itemIdOf(key)];
    if (!isProgressTreasure(item)) continue;

    const value = (cmd as any).value;
    let consumed = false;
    if (action === 'delete') consumed = true;
    else if (action === 'pull') consumed = true;
    else if (action === 'add' && Number(value) < 0) consumed = true;
    else if (action === 'set' && key.endsWith('.数量') && Number(value) <= 0) consumed = true;

    if (consumed) {
      const name = asText(item?.名称) || itemIdOf(key);
      if (!names.includes(name)) names.push(name);
    }
  }

  return { consumed: names.length > 0, names };
}
