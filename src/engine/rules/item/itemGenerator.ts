/**
 * 装备生成器 —— 「数值漂移」的总闸门。
 *
 * 为什么要有这一层：
 *   现在模型写一件东西是「名称 + 品质 + 增幅」全部自己编。同一句「精良护腕」，
 *   这次写 防御+8，下次写 防御+2；两件都叫「青锋护腕」，面板上却不是一个东西。
 *   参考的万象 App 把物品拆成 `itemContract`（分域合同）+ 库编号，
 *   模型只说「我要一柄精良的护腕」，具体数值从表里取。霍格沃茨那边也是同一路子：
 *   模型输出 `<判定 属性=… dc=…>` 这种**参数**，数值由程序算。
 *
 * 这里的做法：
 *   - 表驱动。名称 =（品阶定语）+ 材质 + 物名，材质按物名尾字分 fabric/jade/metal/…
 *     再按世界观取词池；增幅按部位取向（armor/trinket/treasure）× 品质名次出区间。
 *   - **确定性**。同一份 spec 永远生成同一件东西（哈希播种），所以「同名同强度」
 *     是天然成立的，不需要事后对账。要另一件就换个 `意向` 或给个 `seed`。
 *   - **只管造实例，不管编号**。型编号（C5001）由 services/itemLibrary 落库时发，
 *     这样库里「同类型同名 = 同一个号」的口径不用在这里再抄一遍。
 *
 * 用法（模型侧只需给出意图）：
 *   { "action": "give", "key": "角色",
 *     "value": { "类型": "装备", "品质": "精良", "部位": "左手", "意向": "护腕" } }
 *   → 程序补成一件完整的、可进背包可占槽的物品。
 */

import { getQualityInfo, type QualityType } from '@/shared/data/itemQuality';
import {
  equipSlotMeta,
  normalizeSlotKey,
  slotOfItem,
  FATE_KEYS,
} from '@/shared/constants/equipmentSlots';
import { inferWorldGenre, normalizeWorldGenre, resolveWorldGenre, type WorldGenre } from '@/shared/data/worldGenres';

// -----------------------------------------------------------------------
// 一、确定性随机
// -----------------------------------------------------------------------

/** FNV-1a：把 spec 拍成一个 32 位种子 */
function hashSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32：同一个种子永远给同一串数，测试可断言 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (v: number, digits: number): number => {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
};

// -----------------------------------------------------------------------
// 二、物名与材质
// -----------------------------------------------------------------------

type MaterialKind = 'fabric' | 'jade' | 'metal' | 'leather' | 'wood';

/** 物名尾字 → 材质类。先长后短，避免「护腕」被「腕」以外的规则抢走 */
const TAIL_MATERIAL: ReadonlyArray<[RegExp, MaterialKind]> = [
  [/甲|盔|剑|刀|刃|针|钉|扣|锁|镜|鼎|钟|铃|印|幡|牌|盘|戟|矛|锤|斧/, 'metal'],
  [/冠|簪|钗|珠|玉|璧|珞|环|链|戒|指|镯|坠|简|圈/, 'jade'],
  [/靴|鞋|履|屐|鞍|鞘|囊|袋|包|革|腕|鞲|套|带|具/, 'leather'],
  [/杖|笛|箫|琴|扇|匣|盒|案|几/, 'wood'],
  [/衫|袍|衣|裳|裙|裤|巾|纱|氅|篷|帔|袜|兜|襦/, 'fabric'],
];

function materialKindOf(noun: string): MaterialKind {
  for (const [re, kind] of TAIL_MATERIAL) {
    if (re.test(noun)) return kind;
  }
  return 'fabric';
}

/** 材质词池：按「材质类 × 世界观」取。修仙那套词进现代世界会串味，所以分开列。 */
const MATERIALS: Record<MaterialKind, Record<WorldGenre, string[]>> = {
  fabric: {
    古代: ['素绸', '桑蚕', '细麻', '蜀锦', '云锦'],
    修仙: ['流云纱', '冰蚕丝', '鲛绡', '火浣布'],
    现代: ['纯棉', '帆布', '羊毛', '尼龙'],
  },
  jade: {
    古代: ['和田', '青玉', '羊脂', '墨玉'],
    修仙: ['寒玉', '灵玉', '紫髓', '暖玉'],
    现代: ['琉璃', '亚克力', '人造晶', '树脂'],
  },
  metal: {
    古代: ['精钢', '镔铁', '青铜', '乌金', '百炼'],
    修仙: ['玄铁', '寒铁', '星陨', '赤精', '紫金'],
    现代: ['航空铝', '钛合金', '高碳钢', '不锈钢'],
  },
  leather: {
    古代: ['牛皮', '鹿皮', '犀革'],
    修仙: ['蛟皮', '云兽革', '鳞皮'],
    现代: ['头层牛皮', '翻毛皮', '合成革'],
  },
  wood: {
    古代: ['乌木', '紫檀', '花梨'],
    修仙: ['灵竹', '雷击木', '沉香'],
    现代: ['胡桃木', '碳纤维', '竹节'],
  },
};

/** 部位取向决定增幅取向与物名词池 */
type Profile = 'armor' | 'trinket' | 'treasure';

interface SlotStyle {
  nouns: string[];
  profile: Profile;
}

const TREASURE_NOUNS = ['飞剑', '玉简', '宝珠', '铜镜', '小鼎', '阵盘', '铃'];

const SLOT_STYLE: Record<string, SlotStyle> = {
  头部: { nouns: ['发冠', '束发带', '软巾', '斗笠', '玉簪'], profile: 'armor' },
  面部: { nouns: ['面具', '面纱', '护面', '眼罩'], profile: 'trinket' },
  耳环: { nouns: ['耳坠', '耳钉', '耳珰'], profile: 'trinket' },
  颈部: { nouns: ['项链', '项圈', '璎珞', '颈环'], profile: 'trinket' },
  上身外: { nouns: ['长衫', '外袍', '锦衣', '短打', '道袍'], profile: 'armor' },
  上身内: { nouns: ['里衣', '内衬', '肚兜', '汗衫'], profile: 'armor' },
  下身外: { nouns: ['长裤', '下裳', '褶裙'], profile: 'armor' },
  下身内: { nouns: ['亵裤', '衬裤'], profile: 'armor' },
  左手: { nouns: ['护腕', '手套', '手甲', '臂鞲'], profile: 'trinket' },
  右手: { nouns: ['护腕', '手套', '手甲', '臂鞲'], profile: 'trinket' },
  左指: { nouns: ['戒指', '扳指', '指环'], profile: 'trinket' },
  右指: { nouns: ['戒指', '扳指', '指环'], profile: 'trinket' },
  足部: { nouns: ['长靴', '布鞋', '软履', '云履'], profile: 'armor' },
  外套: { nouns: ['披风', '斗篷', '大氅', '风衣'], profile: 'armor' },
  法宝1: { nouns: TREASURE_NOUNS, profile: 'treasure' },
  法宝2: { nouns: TREASURE_NOUNS, profile: 'treasure' },
  法宝3: { nouns: TREASURE_NOUNS, profile: 'treasure' },
};

/** 品阶定语：稀世以上才戴帽子，低品加帽子会显得名不副实 */
const QUALITY_EPITHET: Partial<Record<QualityType, string[]>> = {
  稀世: ['流云', '听雪', '照夜', '沉水'],
  史诗: ['九幽', '玄天', '太虚', '赤霄'],
  传说: ['昆吾', '太阿', '烛龙', '鲲鹏'],
  神话: ['鸿蒙', '混元', '开天', '造化'],
};

// -----------------------------------------------------------------------
// 三、增幅区间
// -----------------------------------------------------------------------

type BonusKey = '防御值' | '血量上限' | '修炼速度' | '魅力加算';

interface BonusRule {
  key: BonusKey;
  /** 常见品（rank 1）的取值区间 */
  min: number;
  max: number;
  /** 每上一级的加法增量。用加法不用乘法：乘法到神话会翻十倍，加法收得住 */
  perRank: number;
  digits: number;
}

const PROFILE_RULES: Record<Profile, BonusRule[]> = {
  // 衣裳：防御是主项，血量上限当陪衬（内衣也算衣裳，只是薄一些）
  armor: [
    { key: '防御值', min: 1, max: 3, perRank: 1.1, digits: 0 },
    { key: '血量上限', min: 4, max: 10, perRank: 5, digits: 0 },
  ],
  // 饰品：魅力加算量级刻意压小（合计上限见 EQUIP_CHARM_TRINKET_CAP），防御只给一点
  trinket: [
    { key: '防御值', min: 0.5, max: 1.5, perRank: 0.7, digits: 0 },
    { key: '魅力加算', min: 0.02, max: 0.06, perRank: 0.035, digits: 2 },
  ],
  // 法宝：防御 + 修炼速度。修炼速度合计有 EQUIP_SPEED_CAP(30%) 兜底
  treasure: [
    { key: '防御值', min: 1, max: 2, perRank: 0.9, digits: 0 },
    { key: '修炼速度', min: 0.5, max: 1.2, perRank: 0.8, digits: 1 },
  ],
};

/** 后天八司只给高品，且一件最多 2 点：八司是永久点数，最容易失控的地方 */
const EIGHT_SI_POOL = FATE_KEYS.filter((k) => k !== '魅力');

// -----------------------------------------------------------------------
// 四、spec 与生成
// -----------------------------------------------------------------------

export interface ItemGenSpec {
  /** 装备 / 丹药 / 材料 / 符篆 / 其他；缺省按部位推 */
  类型?: string;
  /** 品质名（常见…神话）或颜色别名（紫/金/橙…） */
  品质?: string;
  /** 部位：槽名（左手 / 法宝1）或自由描述（护腕 / 护心镜） */
  部位?: string;
  装备部位?: string;
  槽位?: string;
  /** 核心物名意图：「护腕」「藏锋」。决定物名与种子，同一个意向出同一件 */
  意向?: string;
  /** 已定名。给了就直接用，不再拼 */
  名称?: string;
  /** 世界基调：现代 / 古代 / 修仙，或整份世界对象 */
  世界基调?: unknown;
  /** 模型给的一句描述，优先采用 */
  描述?: string;
  数量?: number;
  /** 想换一件同类型的东西时给个别的种子 */
  seed?: string | number;
}

export interface ItemGenResult {
  item: Record<string, any>;
  /** 生成器补了哪些字段，供日志与本回合回执 */
  notes: string[];
}

function str(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

/** 这条 value 是不是「只给了意图、没给成品」的 spec */
export function isItemSpec(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const o = raw as Record<string, unknown>;
  // 已经有名字 / 物品ID 的，是成品，不是 spec，交给原流程
  if (str(o.名称) || str(o.name) || str(o.物品名) || str(o.物品ID) || str(o.id)) return false;
  // 至少要有「造什么」的线索，否则不猜
  return !!(str(o.类型) || str(o.type) || str(o.意向) || str(o.部位) || str(o.装备部位) || str(o.槽位));
}

function genreOf(raw: unknown): WorldGenre {
  const direct = normalizeWorldGenre(raw);
  if (direct) return direct;
  if (raw && typeof raw === 'object') return resolveWorldGenre(raw as Record<string, unknown>);
  const text = str(raw);
  if (text) return inferWorldGenre({ name: text });
  return '修仙';
}

/** 部位：先认槽名，再拿自由文本去推，最后按类型兜底到法宝栏 */
function resolveSlot(spec: ItemGenSpec): string {
  const raw = str(spec.部位) || str(spec.装备部位) || str(spec.槽位);
  const norm = normalizeSlotKey(raw);
  if (raw && equipSlotMeta(norm)) return norm;
  for (const probe of [raw, str(spec.意向), str(spec.名称)]) {
    if (!probe) continue;
    const hit = slotOfItem({ 名称: probe });
    if (hit) return hit;
  }
  if (/法宝|法器|兵刃|武器|刀剑/.test(str(spec.类型))) return '法宝1';
  return '';
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

/**
 * 按 spec 造一件物品。
 *
 * 返回 null 只在「连类型都推不出来」时——那种情况宁可让上游照旧拒绝，
 * 也不要在背包里塞一个「未知物品」。
 */
export function generateItemFromSpec(spec: unknown): ItemGenResult | null {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
  const req = spec as ItemGenSpec;
  const notes: string[] = [];

  const slot = resolveSlot(req);
  const style = slot ? SLOT_STYLE[slot] : undefined;
  const 类型 = str(req.类型) || (style ? '装备' : '其他');
  const genre = genreOf(req.世界基调);

  // 品质：认不出按「常见」，和 repairItemValue 的口径一致
  const quality = getQualityInfo(req.品质);
  const rank = quality.rank;

  // 种子：同 spec 同结果。意向参与播种，所以「护腕」和「护心镜」是两件东西
  const seedText = [
    类型, quality.name, slot || '-', str(req.意向) || '-', str(req.名称) || '-', genre, str(req.seed),
  ].join('|');
  const rng = mulberry32(hashSeed(seedText));

  // ─── 物名 ───
  let 名称 = str(req.名称);
  if (!名称) {
    const noun = str(req.意向) || (style ? pick(rng, style.nouns) : '物件');
    // 意向本身已经带了「材质 + 物名」的样子（四个字以上）就不再拼材质，免得「玄铁护腕护腕」
    const alreadyNamed = noun.length >= 4 && /[冠簪钗珠环戒镯坠甲剑刀衣袍衫裙裤靴鞋履篷氅巾带]/.test(noun);
    // 只有装备才拼材质：丹药叫「素绸回春丹」、符叫「玄铁火球符」都说不通
    const material = 类型 === '装备' && !alreadyNamed
      ? pick(rng, MATERIALS[materialKindOf(noun)][genre])
      : '';
    名称 = material ? `${material}${noun}` : noun;
    const epithets = QUALITY_EPITHET[quality.name];
    if (epithets && epithets.length) 名称 = `${pick(rng, epithets)}${名称}`;
    notes.push('名称');
  }

  // ─── 增幅 ───
  const profile: Profile = style?.profile ?? (类型 === '装备' ? 'trinket' : 'armor');
  const bonus: Record<string, number> = {};
  if (类型 === '装备') {
    for (const rule of PROFILE_RULES[profile]) {
      const span = rule.max - rule.min;
      const value = round(rule.min + rng() * span + (rank - 1) * rule.perRank, rule.digits);
      if (value > 0) bonus[rule.key] = value;
    }
    // 八司：只有史诗以上才给，一件最多 2 点，且不给魅力（服饰魅力另有 charmClothing 管线）
    if (rank >= 6) {
      const attr = pick(rng, EIGHT_SI_POOL);
      bonus[attr] = rank >= 8 ? 2 : 1;
    }
  }

  const bonusText = Object.entries(bonus)
    .map(([k, v]) => {
      const shown = Math.round(v * 100) / 100;
      return `${k}${shown > 0 ? '+' : ''}${shown}`;
    })
    .join(' ');

  // ─── 描述 ───
  const 描述 = str(req.描述) || (() => {
    const material = pick(rng, MATERIALS[materialKindOf(名称)][genre]);
    const head = 类型 === '装备' ? `${material}打造的${名称}` : 名称;
    return `${head}。${quality.rarity}`;
  })();

  const tags = equipSlotMeta(slot)?.tags ?? (类型 === '装备' ? ['装饰'] : []);

  const item: Record<string, any> = {
    物品ID: `${类型 === '装备' ? 'equip' : 'item'}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    名称,
    类型,
    品质: { quality: quality.name, grade: rank },
    数量: Math.max(1, Math.floor(Number(req.数量) || 1)),
    已装备: false,
    描述,
  };
  if (slot) item.装备部位 = slot;
  if (tags.length) item.类别标签 = [...tags];
  if (Object.keys(bonus).length) item.装备增幅 = bonus;
  // 让日志/回执能看出这件是生成的，而不是模型编的
  item.生成方式 = '装备生成器';

  if (bonusText) notes.push(`增幅=${bonusText}`);
  if (slot) notes.push(`部位=${slot}`);

  return { item, notes };
}

/** 回执里的一行短说明：这一件是怎么补出来的 */
export function itemGenSummary(result: ItemGenResult): string {
  const it = result.item;
  const bonus = it.装备增幅 && typeof it.装备增幅 === 'object'
    ? Object.entries(it.装备增幅 as Record<string, number>)
      .map(([k, v]) => `${k}${v > 0 ? '+' : ''}${Math.round(Number(v) * 100) / 100}`)
      .join(' ')
    : '';
  return `${it.名称}（${it.品质?.quality ?? ''}${it.装备部位 ? `·${it.装备部位}` : ''}${bonus ? `｜${bonus}` : ''}）`;
}
