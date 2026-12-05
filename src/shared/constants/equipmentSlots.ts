/**
 * 装备槽位与物品标签。
 *
 * 17 个槽：14 个身体部位（头部、面部、耳环、颈部、上身外、上身内、外套、左手、右手、左指、右指、下身外、下身内、足部）
 * 加 3 个法宝栏。身体槽收「装饰」类物品，法宝栏收「法宝」类物品。
 * 一件物品可以同时挂两个标签（戒指既是法宝也是装饰），但同一件只能占一个槽。
 *
 * 部位判定顺序：物品写明的 `装备部位` → 名称关键词 → 按标签兜底（法宝进法宝栏）。
 */

export type EquipSlotKey =
  | '头部' | '面部' | '耳环' | '颈部'
  | '上身外' | '上身内' | '外套'
  | '左手' | '右手' | '左指' | '右指'
  | '下身外' | '下身内' | '足部'
  | '法宝1' | '法宝2' | '法宝3';

export type EquipTag = '法宝' | '装饰';

export interface EquipSlotMeta {
  key: EquipSlotKey;
  /** 完整名，详情面板用 */
  label: string;
  /** 格子里的短名，装备面板用（上衣/内衣/下装/内裤） */
  short: string;
  group: 'body' | 'treasure';
  tags: EquipTag[];
  /** 装备面板里的格位（行/列从 1 起，span 是横跨几列），顺序与格子上标的序号一致 */
  row: number;
  col: number;
  span?: number;
}

/**
 * 17 个槽的排列照玩家画的那张格位图：
 *   1 头 2 面 3 颈 竖排在中间；4 上衣 5 内衣 并排；6 下装 7 内裤 并排在下一行；
 *   8 左手 9 左指 在左边，10 右手 11 右指 在右边；12/13/14 装备一/二/三 竖在右侧；15 足部 收在最下面；
 *   16 外套 单开一格，专门放外套、披风、斗篷、兜帽这类罩在外面的东西；
 *   17 耳环 单开一格，左右耳不分、一副算一套（两格都是后来加的，排在最后）。
 * 数组顺序就是格子上的序号，改顺序请连 row/col 一起改。
 */
export const EQUIP_SLOTS: readonly EquipSlotMeta[] = [
  { key: '头部', label: '头部', short: '头', group: 'body', tags: ['装饰'], row: 1, col: 2 },
  { key: '面部', label: '面部', short: '面', group: 'body', tags: ['装饰'], row: 2, col: 2 },
  { key: '颈部', label: '颈部', short: '颈', group: 'body', tags: ['装饰'], row: 3, col: 2 },
  { key: '上身外', label: '上衣', short: '上衣', group: 'body', tags: ['装饰'], row: 4, col: 2 },
  { key: '上身内', label: '内衣', short: '内衣', group: 'body', tags: ['装饰'], row: 4, col: 3 },
  { key: '下身外', label: '下装', short: '下装', group: 'body', tags: ['装饰'], row: 5, col: 2 },
  { key: '下身内', label: '内裤', short: '内裤', group: 'body', tags: ['装饰'], row: 5, col: 3 },
  { key: '左手', label: '左手', short: '左手', group: 'body', tags: ['装饰'], row: 4, col: 1 },
  { key: '左指', label: '左指', short: '左指', group: 'body', tags: ['装饰'], row: 5, col: 1 },
  { key: '右手', label: '右手', short: '右手', group: 'body', tags: ['装饰'], row: 4, col: 4 },
  { key: '右指', label: '右指', short: '右指', group: 'body', tags: ['装饰'], row: 5, col: 4 },
  { key: '法宝1', label: '装备一', short: '装备一', group: 'treasure', tags: ['法宝'], row: 1, col: 4 },
  { key: '法宝2', label: '装备二', short: '装备二', group: 'treasure', tags: ['法宝'], row: 2, col: 4 },
  { key: '法宝3', label: '装备三', short: '装备三', group: 'treasure', tags: ['法宝'], row: 3, col: 4 },
  { key: '足部', label: '足部', short: '足', group: 'body', tags: ['装饰'], row: 6, col: 2, span: 2 },
  { key: '外套', label: '外套', short: '外套', group: 'body', tags: ['装饰'], row: 3, col: 3 },
  { key: '耳环', label: '耳环', short: '耳环', group: 'body', tags: ['装饰'], row: 2, col: 3 },
] as const;

export const EQUIP_SLOT_KEYS: readonly EquipSlotKey[] = EQUIP_SLOTS.map((s) => s.key);

/** 旧存档的 6 个匿名槽，只在迁移时读 */
export const LEGACY_SLOT_KEYS = ['装备1', '装备2', '装备3', '装备4', '装备5', '装备6'] as const;

/** 一件装备最多给多少修炼速度（百分比），与「道具加成 10%」分开算 */
export const EQUIP_SPEED_CAP = 30;
/** 非服饰类饰品（面具、戒指、项链）的魅力加算合计上限 */
export const EQUIP_CHARM_TRINKET_CAP = 2;

export function equipSlotMeta(key: string): EquipSlotMeta | null {
  const k = normalizeSlotKey(key);
  return EQUIP_SLOTS.find((s) => s.key === k) ?? null;
}

/**
 * 老写法的别名。槽名早就改短了（上衣、下装、装备一），但存档、提示词旧版、
 * AI 随手写的长名字还会冒出来，按去掉括号后的字面认一次，免得落进「认不出的槽」。
 */
const SLOT_ALIASES: Record<string, EquipSlotKey> = {
  装备栏一: '法宝1', 装备栏二: '法宝2', 装备栏三: '法宝3',
  装备一: '法宝1', 装备二: '法宝2', 装备三: '法宝3',
  左腕: '左手', 右腕: '右手', 手腕: '左手', 手背: '左手', 拳: '左手',
  左手腕: '左手', 右手腕: '右手',
  '左手腕/拳': '左手', '右手腕/拳': '右手',
  耳环左右不分: '耳环',
  '外套披风/斗篷/兜帽': '外套',
  外袍: '外套', 披风: '外套', 斗篷: '外套', 兜帽: '外套',
  上衣: '上身外', 外衣: '上身外',
  内衣: '上身内', 内衬: '上身内',
  下装: '下身外', 裤: '下身外', 裙: '下身外',
  内裤: '下身内',
};

/** 「上衣」「上身（外）」「上身别外套」都收敛到同一个 key；旧槽位原样返回 */
export function normalizeSlotKey(key: unknown): string {
  const raw = String(key ?? '').trim();
  if (!raw) return '';
  if ((EQUIP_SLOT_KEYS as readonly string[]).includes(raw)) return raw;
  const slim = raw.replace(/[（）()·・\s]/g, '');
  const hit = EQUIP_SLOTS.find((s) => s.key === slim || s.label.replace(/[（）()]/g, '') === slim);
  if (hit) return hit.key;
  return SLOT_ALIASES[slim] ?? raw;
}

/** 该槽收哪类物品；认不出的槽返回空数组（视为不限制） */
export function tagsOfSlot(key: string): EquipTag[] {
  return equipSlotMeta(key)?.tags ?? [];
}

// ─── 物品侧 ──────────────────────────────────────────────

/** 部位关键词：先长词后短词，避免「裤袜」被「袜」抢走 */
const SLOT_WORDS: Array<[EquipSlotKey, string[]]> = [
  // 顺序即优先级，改之前先看这几处冲突：
  //   内裤、衬裤带「裤」，得排在下身外前头；
  //   「警服裤」「护士裙」带套装词，下装要排在套装前头，否则一条裤子被认成外套；
  //   「兜帽」带「帽」，外套要排在头部前头；
  //   「内衣」带「衣」，上身内要排在上身外前头。
  ['下身内', ['亵裤', '内裤', '衬裤']],
  ['下身外', ['裤', '裙', '下裳', '裈']],
  // 套装算一件外套：警服、护士服这类含上衣下衣的整套，都收在这一格
  [
    '外套',
    [
      '外套', '披风', '斗篷', '大氅', '氅', '风衣', '大衣', '大褂', '白袍', '蓑衣', '罩袍',
      '兜帽', '帽兜', '连帽', '外袍', '护士服', '手术衣', '隔离衣', '警服', '军服', '军装',
      '校服', '囚服', '病号服', '制服', '套装', '队服', '工装',
    ],
  ],
  ['耳环', ['耳环', '耳坠', '耳钉', '耳饰', '耳珰', '耳钩']],
  ['面部', ['面具', '面纱', '面甲', '面帘', '眼罩', '口罩', '护面']],
  ['颈部', ['项链', '项圈', '颈环', '颈链', '围巾', '披帛', '璎珞', '项坠', '颈饰']],
  ['左指', ['戒指', '指环', '扳指']],
  ['右指', ['戒指', '指环', '扳指']],
  ['头部', ['头冠', '发冠', '束发', '发簪', '簪', '发钗', '钗', '巾', '帽', '盔', '头饰', '额饰', '发带', '斗笠']],
  ['足部', ['靴', '鞋', '履', '袜', '屐']],
  ['上身内', ['内衣', '内衬', '内裳', '亵衣', '肚兜', '抹胸', '吊带', '汗衫', '里衣', '贴身']],
  ['左手', ['手套', '护腕', '手甲', '臂鞲', '袖箭', '护手']],
  ['右手', ['手套', '护腕', '手甲', '臂鞲', '袖箭', '护手']],
  ['上身外', ['外衣', '外搭', '长袍', '道袍', '法袍', '锦衣', '礼服', '华服', '朝服', '铠甲', '甲胄', '长衫', '短打', '夹克', '衫', '袍', '衣']],
];

/** 法宝类关键词：只在物品带「法宝」标签、又没推断出部位时用 */
const TREASURE_WORDS = [
  '法宝', '飞剑', '玉简', '宝珠', '葫芦', '幡', '宝印', '铜镜', '宝镜', '铃', '小鼎', '宝塔', '符箓', '阵盘',
  // 凡俗兵器：刀、剑、手枪这类也该进装备栏，不该被当成没部位的东西
  '手枪', '步枪', '长枪', '短枪', '枪', '刀', '剑', '匕首', '短棍', '长棍', '棍', '鞭', '弓', '弩',
  '箭', '锤', '斧', '戟', '矛', '叉', '钩', '铁扇', '折扇', '伞', '琴', '笛', '箫', '钟', '印', '旗',
  '杖', '拂尘', '拳套', '指虎',
];

/** 物品挂的标签：显式 `类别标签` 优先，没写就按部位/名称推 */
export function itemTagsOf(item: any): EquipTag[] {
  const explicit = item?.类别标签 ?? item?.标签;
  if (Array.isArray(explicit)) {
    const tags = explicit.filter((t: unknown): t is EquipTag => t === '法宝' || t === '装饰');
    if (tags.length) return [...new Set(tags)];
  }
  if (typeof explicit === 'string') {
    const tags = (['法宝', '装饰'] as EquipTag[]).filter((t) => explicit.includes(t));
    if (tags.length) return tags;
  }
  const slot = item?.装备部位 ?? item?.部位;
  if (slot) {
    const keys = Array.isArray(slot) ? slot : [slot];
    const body = keys.some((k) => tagsOfSlot(normalizeSlotKey(k)).includes('装饰'));
    if (body) return ['装饰'];
  }
  const name = String(item?.名称 ?? '');
  if (TREASURE_WORDS.some((w) => name.includes(w))) return ['法宝'];
  return ['装饰'];
}

/** 物品对应的装备槽位，推断不出返回空串 */
export function slotOfItem(item: any): EquipSlotKey | '' {
  const explicit = item?.装备部位 ?? item?.部位;
  if (explicit) {
    const keys = Array.isArray(explicit) ? explicit : [explicit];
    for (const k of keys) {
      const hit = equipSlotMeta(String(k));
      if (hit) return hit.key;
    }
  }
  const name = String(item?.名称 ?? '');
  if (!name) return '';
  for (const [slot, words] of SLOT_WORDS) {
    if (words.some((w) => name.includes(w))) return slot;
  }
  if (itemTagsOf(item).includes('法宝')) return '法宝1';
  return '';
}

/**
 * 能否放进这个槽。
 * 身体槽收「装饰」；法宝栏收「法宝」。双标签物品两处都能放，但同一件只占一个槽。
 */
export function canPlaceAt(item: any, slotKey: string): boolean {
  const meta = equipSlotMeta(slotKey);
  if (!meta) return false;
  const tags = itemTagsOf(item);
  if (!meta.tags.some((t) => tags.includes(t))) return false;
  if (meta.group === 'treasure') return true;
  // 身体槽：物品若写明了别的部位，就不许乱放
  const own = slotOfItem(item);
  if (!own || own.startsWith('法宝')) return tags.includes('装饰');
  return own === meta.key || own === '左手' && meta.key === '右手' || own === '右手' && meta.key === '左手'
    || own === '左指' && meta.key === '右指' || own === '右指' && meta.key === '左指';
}

// ─── 结算 ────────────────────────────────────────────────

/** 物品的三块增幅：兼容单块 `装备增幅` 与新的「法宝/装饰」分块 */
export function bonusBlocksOf(item: any): Array<Record<string, any>> {
  const out: Array<Record<string, any>> = [];
  for (const key of ['装备增幅', '法宝增幅', '装饰增幅']) {
    const block = item?.[key];
    if (block && typeof block === 'object') out.push(block as Record<string, any>);
  }
  return out;
}

/**
 * 取装备槽里所有物品（槽位值可能是 ID 字符串，也可能是 {物品ID}）。
 *
 * 只认槽位。背包里的 `已装备` 是个冗余标记，AI 直接改槽位、或者换装只改槽不改标记时，
 * 它会和槽位脱节；再拿它往回收物品，脱下来的衣裳会继续加防御、加速度。
 */
export function equippedItemsOf(equipment: unknown, inventory: unknown): Array<Record<string, any>> {
  const bag = ((inventory ?? {}) as Record<string, any>).物品 ?? {};
  const ids: string[] = [];
  const slots = (equipment ?? {}) as Record<string, any>;
  for (const value of Object.values(slots)) {
    const key = slotItemIdOf(value);
    if (key && !ids.includes(key)) ids.push(key);
  }
  return ids.map((id) => (bag as Record<string, any>)[id]).filter((i): i is Record<string, any> => !!i && typeof i === 'object');
}

/** 这五格算服饰：魅力走 constants/charmClothing 的外套加算 / 内衣乘算，不在这里计 */
const CLOTH_SLOT_KEYS: readonly string[] = ['外套', '上身外', '下身外', '上身内', '下身内'];

export interface EquipAggregate {
  /** 装备直接给的防御值（不进体魄，也不改减伤） */
  防御值: number;
  /** 装备给的修炼速度，百分比 */
  修炼速度: number;
  /** 非服饰类饰品（面具、戒指、项链）的魅力加算 */
  魅力加算: number;
  明细: string[];
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * 汇总装备里那些「不能写进后天八司」的数值：
 * 防御值、修炼速度、饰品魅力加算。现算不落库，与功法加成的处理一致。
 * 服饰（外套/内衣）的魅力不在这里算，走 constants/charmClothing.ts 的互斥管线。
 */
export function equipmentAggregate(equipment: unknown, inventory: unknown): EquipAggregate {
  const out: EquipAggregate = { 防御值: 0, 修炼速度: 0, 魅力加算: 0, 明细: [] };
  const bag = ((inventory ?? {}) as Record<string, any>).物品 ?? {};
  const slots = (equipment ?? {}) as Record<string, any>;
  const seen = new Set<string>();

  for (const [slotKey, value] of Object.entries(slots)) {
    const id = slotItemIdOf(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = bag[id] as Record<string, any> | undefined;
    if (!item || typeof item !== 'object') continue;
    if (item.类型 !== '装备') continue;
    // 系统给 NPC 补的默认行头只占槽，一点增幅都不算
    if (item.默认填充 === true) continue;
    // 服饰件的魅力走 charmClothing，这里再收一遍就成了双份
    const cloth = CLOTH_SLOT_KEYS.includes(normalizeSlotKey(slotKey));
    const name = String(item.名称 ?? '装备');
    for (const block of bonusBlocksOf(item)) {
      const def = num(block.防御值 ?? block.防御);
      if (def) {
        out.防御值 += def;
        out.明细.push(`${name} 防御 ${def > 0 ? '+' : ''}${def}`);
      }
      const speed = num(block.修炼速度);
      if (speed) {
        out.修炼速度 += speed;
        out.明细.push(`${name} 修炼速度 ${speed > 0 ? '+' : ''}${Math.round(speed * 10) / 10}%`);
      }
      const charm = num(block.魅力加算 ?? block.魅力);
      if (charm && !cloth) {
        out.魅力加算 += charm;
        out.明细.push(`${name} 魅力 ${charm > 0 ? '+' : ''}${Math.round(charm * 100) / 100}`);
      }
    }
  }
  out.防御值 = Math.round(out.防御值 * 10) / 10;
  out.修炼速度 = Math.max(-EQUIP_SPEED_CAP, Math.min(EQUIP_SPEED_CAP, Math.round(out.修炼速度 * 10) / 10));
  out.魅力加算 = Math.max(-EQUIP_CHARM_TRINKET_CAP, Math.min(EQUIP_CHARM_TRINKET_CAP, Math.round(out.魅力加算 * 100) / 100));
  return out;
}

/** 八项后天属性，顺序与界面一致 */
export const FATE_KEYS = ['气血', '体魄', '灵性', '精神', '身法', '悟性', '气运', '魅力'] as const;

/**
 * 身上穿着的装备能给的八司点数。
 *
 * 只按槽位现算，不落库。旧版穿上装备时把这份点数直接加进 角色.身份.后天八司，
 * 而结算时又调一次现算，面板上同一件东西加了两遍。现在存档里那八项只存永久加成，
 * 装备这一份走这里。默认行头零增幅，服饰的魅力归 charmClothing，都不在这里出。
 */
export function equipmentFateBonuses(equipment: unknown, inventory: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of FATE_KEYS) out[key] = 0;
  const bag = ((inventory ?? {}) as Record<string, any>).物品 ?? {};
  const slots = (equipment ?? {}) as Record<string, any>;
  const seen = new Set<string>();

  for (const [slotKey, value] of Object.entries(slots)) {
    const id = slotItemIdOf(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = bag[id] as Record<string, any> | undefined;
    if (!item || typeof item !== 'object') continue;
    if (item.类型 !== '装备') continue;
    if (item.默认填充 === true) continue;
    const cloth = CLOTH_SLOT_KEYS.includes(normalizeSlotKey(slotKey));
    for (const block of bonusBlocksOf(item)) {
      const sub = block.后天八司;
      if (!sub || typeof sub !== 'object') continue;
      for (const [attr, point] of Object.entries(sub)) {
        if (!(attr in out)) continue;
        if (attr === '魅力' && cloth) continue;
        out[attr] += num(point);
      }
    }
  }

  return out;
}

/**
 * 身上穿着的装备给的三项上限（血量 / 法力 / 神识）。
 *
 * 上限在存档里存的是绝对值，没法现算，所以穿脱时要落到 属性.血量.上限 上。
 * 但 AI 改槽、注入存档都不经过穿脱流程，落库那份会和槽位脱节，
 * 于是实际写进存档的数额记在 属性.__装备上限加计 里，每次读档对一次账。
 */
export function equipmentCapBonuses(
  equipment: unknown,
  inventory: unknown,
): { 血量上限: number; 法力上限: number; 神识上限: number } {
  const out = { 血量上限: 0, 法力上限: 0, 神识上限: 0 };
  const bag = ((inventory ?? {}) as Record<string, any>).物品 ?? {};
  const slots = (equipment ?? {}) as Record<string, any>;
  const seen = new Set<string>();

  for (const value of Object.values(slots)) {
    const id = slotItemIdOf(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = bag[id] as Record<string, any> | undefined;
    if (!item || typeof item !== 'object') continue;
    if (item.类型 !== '装备') continue;
    if (item.默认填充 === true) continue;
    for (const block of bonusBlocksOf(item)) {
      out.血量上限 += num(block.血量上限);
      out.法力上限 += num(block.法力上限);
      out.神识上限 += num(block.神识上限);
    }
  }
  return out;
}

/**
 * 把老档里「穿上装备时写进 后天八司」的那份减掉，只跑一次。
 *
 * 旧版穿上装备会把八司点数直接加进 角色.身份.后天八司，结算时又按槽位现算一遍，
 * 同一件东西在面板上算两次。现在只留现算，这里按当前槽位实际穿着的装备反算一次，
 * 把历史写进去的减掉。身份上盖 `装备增幅口径` 戳，减过就不再减 ——
 * 跑第二次会把天赋、奇遇那些永久加成一起削掉。返回有没有真的动过数。
 */
export function stripEquippedFateFromStored(character: unknown): boolean {
  const c = (character ?? {}) as Record<string, any>;
  const identity = c.身份;
  if (!identity || typeof identity !== 'object') return false;
  if (identity.装备增幅口径 === 'live') return false;
  identity.装备增幅口径 = 'live';

  const stored = identity.后天八司;
  if (!stored || typeof stored !== 'object') return false;

  const worn = equipmentFateBonuses(c.装备, c.背包);
  let changed = false;
  for (const key of FATE_KEYS) {
    const amount = Number(worn[key]) || 0;
    if (!amount) continue;
    const before = Number(stored[key]) || 0;
    const after = Math.max(0, Math.round((before - amount) * 100) / 100);
    if (after === before) continue;
    stored[key] = after;
    changed = true;
  }
  return changed;
}

// ─── 装备栏读写 ──────────────────────────────────────────

/** 槽位里存的是物品ID：可能是字符串，也可能是旧的 {物品ID}；读不出返回空串 */
export function slotItemIdOf(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const id = (value as Record<string, any>).物品ID;
    return typeof id === 'string' ? id.trim() : '';
  }
  return '';
}

/** 17 个具名槽的空装备栏 */
export function emptyEquipmentSlots(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of EQUIP_SLOT_KEYS) out[key] = null;
  return out;
}

/**
 * 一件物品能进哪几个槽，按优先级排。
 * 左右手、左右指可互换（写「手套」时先试左手，满了再用右手）；
 * 推不出部位的给全体 15 槽，让调用方挑第一个空位。
 */
export function candidateSlotsFor(item: any): EquipSlotKey[] {
  const own = slotOfItem(item);
  if (!own) return [...EQUIP_SLOT_KEYS];
  // 写了「法宝2」就先放法宝2，其余法宝栏当备用位
  if (own.startsWith('法宝')) {
    const rest = EQUIP_SLOT_KEYS.filter((k) => k.startsWith('法宝') && k !== own) as EquipSlotKey[];
    return [own as EquipSlotKey, ...rest];
  }
  const mirror: Record<string, EquipSlotKey> = {
    左手: '右手', 右手: '左手', 左指: '右指', 右指: '左指',
  };
  const pair = mirror[own];
  if (pair) return [own, pair];
  return [own];
}

/**
 * 给一件物品挑槽：候选里先找空位，全满就落在第一个候选上（换下原来那件）。
 * `prefer` 是玩家在人形图上点的那一格，能放就优先按他点的来。
 */
export function pickSlotFor(
  item: any,
  equipment: unknown,
  prefer?: string,
): { slot: EquipSlotKey | null; replacedId: string } {
  const slots = (equipment ?? {}) as Record<string, any>;
  const wanted = normalizeSlotKey(prefer);
  if (wanted && canPlaceAt(item, wanted)) {
    const hit = equipSlotMeta(wanted);
    if (hit) return { slot: hit.key, replacedId: slotItemIdOf(slots[hit.key]) };
  }
  const candidates = candidateSlotsFor(item).filter((k) => canPlaceAt(item, k));
  if (!candidates.length) return { slot: null, replacedId: '' };
  for (const key of candidates) {
    if (!slotItemIdOf(slots[key])) return { slot: key, replacedId: '' };
  }
  return { slot: candidates[0], replacedId: slotItemIdOf(slots[candidates[0]]) };
}

/**
 * 把存档里的装备栏收敛成 15 具名槽。
 *
 * 旧档只有 装备1-6 六个匿名槽，看不出哪件戴在哪：按物品名称/部位推一次。
 * 推出来的位置已经被占了就换下一个空位，实在没空位的留在背包里（清掉已装备标记）。
 * 返回的 slots 里只有 15 个具名键，旧键不再保留。
 */
export function normalizeEquipmentSlots(
  rawEquipment: unknown,
  inventory: unknown,
): { slots: Record<string, string | null>; changed: boolean } {
  const raw = (rawEquipment ?? {}) as Record<string, any>;
  const bag = (((inventory ?? {}) as Record<string, any>).物品 ?? {}) as Record<string, any>;
  const slots = emptyEquipmentSlots();
  const orphans: string[] = [];
  /** 存档里明写着空的格子。这几格是「确定没戴」，不是「没提到」 */
  const blankSlots: string[] = [];
  let changed = false;

  for (const [key, value] of Object.entries(raw)) {
    const id = slotItemIdOf(value);
    const named = equipSlotMeta(key);
    if (!id) {
      if (named) blankSlots.push(named.key);
      if (value !== null && value !== undefined && value !== '') changed = true;
      continue;
    }
    if (named && !slots[named.key]) slots[named.key] = id;
    else orphans.push(id);
    if (!named) changed = true;
  }

  // 旧槽里的物品按部位塞进具名槽。只填空位，不互相顶掉，避免来回换位死循环。
  const queue = [...orphans];
  let guard = queue.length + EQUIP_SLOT_KEYS.length;
  while (queue.length && guard-- > 0) {
    const id = queue.shift() as string;
    // 同一个 ID 被写进两个键时，它已经在格子上了，别再找空位重塞一遍
    if (Object.values(slots).includes(id)) continue;
    const item = bag[id];
    if (!item || typeof item !== 'object') continue;
    const free = candidateSlotsFor(item).find((k) => !slots[k]);
    if (!free) {
      // 一个空位都没有：东西留在背包，标记回未装备，玩家自己决定换哪件
      if (item.已装备 !== false) item.已装备 = false;
      changed = true;
      continue;
    }
    slots[free] = id;
    changed = true;
  }

  // 具名槽里填过东西没有。填过说明这份档已经在用槽位，背包那个 已装备 只是残留；
  // 一个都没填（R61 之前的老档、AI 漏写整段 装备）才拿标记把东西放回身上。
  const hasNamedFilled = Object.keys(raw).some((key) => {
    const meta = equipSlotMeta(key);
    return !!meta && !!slots[meta.key];
  });

  for (const id of Object.keys(bag)) {
    const item = bag[id];
    if (!item || typeof item !== 'object') continue;
    if (item.类型 !== '装备') continue;
    if (Object.values(slots).includes(id)) continue;
    if (hasNamedFilled) {
      // 槽位是准的：槽里没有这件，就是没穿在身上，标记跟着改成 false
      if (item.已装备 === true) {
        item.已装备 = false;
        changed = true;
      }
      continue;
    }
    if (item.已装备 !== true) continue;
    const { slot } = pickSlotFor(item, slots);
    if (!slot) {
      item.已装备 = false;
      changed = true;
      continue;
    }
    // 这一格在存档里明写着空：衣裳是换下来收进箱子了，别再自动给他穿回去
    if (blankSlots.includes(slot)) {
      item.已装备 = false;
      changed = true;
      continue;
    }
    slots[slot] = id;
    changed = true;
  }

  return { slots, changed };
}

/** 已装备件数（按槽位算，不看背包标记） */
export function equippedCountOf(equipment: unknown): number {
  const slots = (equipment ?? {}) as Record<string, any>;
  return Object.values(slots).filter((v) => {
    if (typeof v === 'string') return !!v.trim();
    return !!v && typeof v === 'object' && !!((v as Record<string, any>).物品ID);
  }).length;
}

/**
 * 一件装备的增幅写成一行行文案（装备面板与详情页共用）。
 * 三块增幅合并后展示，数值带正负号；百分比和点数的单位分开写，免得把 +2% 看成 +2 点。
 */
export function equipmentBonusLines(item: any): string[] {
  const lines: string[] = [];
  const signed = (v: number, digits = 0) => {
    const r = digits ? Math.round(v * 10 ** digits) / 10 ** digits : Math.round(v);
    return `${r > 0 ? '+' : ''}${r}`;
  };
  for (const block of bonusBlocksOf(item)) {
    for (const [key, label, suffix] of [
      ['血量上限', '血量上限', ''], ['法力上限', '法力上限', ''], ['神识上限', '神识上限', ''],
      ['防御值', '防御', ''], ['防御', '防御', ''],
      ['修炼速度', '修炼速度', '%'],
      ['魅力乘算', '魅力', '%'],
    ] as Array<[string, string, string]>) {
      const v = num(block[key]);
      if (!v) continue;
      lines.push(`${label} ${signed(v, suffix ? 1 : 0)}${suffix}`);
    }
    const charm = num(block.魅力加算 ?? block.魅力);
    if (charm) lines.push(`魅力 ${signed(charm, 2)}`);
    const eight = block.后天八司;
    if (eight && typeof eight === 'object') {
      for (const [attr, value] of Object.entries(eight)) {
        const v = num(value);
        if (v) lines.push(`${attr} ${signed(v, 1)}`);
      }
    }
  }
  return lines;
}
