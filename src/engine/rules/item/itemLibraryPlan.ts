/**
 * 本地物品库的「匹配与取用」纯计算。
 *
 * 目的：模型每次要造一件东西时，先看库里有没有能用的。
 * 同名同类的直接取（可改名），同名不同品级的按品级差否决，免得把神话品当凡品发。
 *
 * 匹配先看类型，装备不能顶丹药；再看品质名次，差三级直接否决，差两级扣分；
 * 最后在余下的候选里按部位一致、标签重合、名字相似与使用次数打分，取最高。
 *
 * 这里不碰 IndexedDB 与 store，能进冒烟测试的单文件编译。
 */
import type { LibItemEntry, LibItemType, ItemLibBonus } from '@/shared/data/itemLibrarySeed';
import { getQualityInfo } from '@/shared/data/itemQuality';
import { normalizeItemCode } from '@/engine/rules/item/itemCodes';
import { canPlaceAt, itemTagsOf, slotOfItem } from '@/shared/constants/equipmentSlots';

/** 库里收的类型；功法不进这张表 */
const LIB_TYPES: LibItemType[] = ['装备', '丹药', '材料', '符篆', '其他'];

export interface ItemLibQuery {
  类型?: LibItemType;
  /** 想要的槽位，如 左指 / 法宝2 */
  部位?: string;
  标签?: Array<'法宝' | '装饰'>;
  /** 品质名，如 精良 */
  品质?: string;
  名称?: string;
  /** 描述或名称里的词 */
  关键词?: string;
  excludeNames?: string[];
}

/** 稳定 id：类型 + 名称。同一件东西在不同存档里落到同一条 */
export function itemLibKeyOf(type: unknown, name: unknown): string {
  return `${String(type ?? '').trim()}@${String(name ?? '').trim()}`;
}

const stripName = (v: unknown): string => String(v ?? '').replace(/[《》\s·・]/g, '');

/** 名字相似度：共有字占比，《铁剑》与《铁刀》共享一个「铁」 */
export function nameSimilarity(a: unknown, b: unknown): number {
  const sa = new Set(stripName(a));
  const sb = new Set(stripName(b));
  if (!sa.size || !sb.size) return 0;
  let hit = 0;
  for (const ch of sa) if (sb.has(ch)) hit += 1;
  return hit / Math.max(sa.size, sb.size);
}

/** 品质名次（常见 1 … 神话 8） */
export function qualityRankOf(quality: unknown): number {
  return getQualityInfo(quality).rank;
}

/** 三块增幅合成一块，只留数值键，给打分与展示用 */
export function mergedBonusOfEntry(entry: LibItemEntry): ItemLibBonus {
  const out: ItemLibBonus = {};
  const blocks = [entry.装备增幅, entry.法宝增幅, entry.装饰增幅];
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    for (const key of ['血量上限', '法力上限', '神识上限', '防御值', '修炼速度', '魅力加算', '魅力乘算'] as const) {
      const v = Number((block as any)[key]);
      if (Number.isFinite(v) && v !== 0) out[key] = (out[key] ?? 0) + v;
    }
    const si = (block as any).后天八司;
    if (si && typeof si === 'object') {
      const merged: Record<string, number> = { ...(out.后天八司 ?? {}) };
      for (const [k, v] of Object.entries(si)) {
        const n = Number(v);
        if (Number.isFinite(n) && n !== 0) merged[k] = (merged[k] ?? 0) + n;
      }
      out.后天八司 = merged;
    }
  }
  return out;
}

/** 增幅写成一行短句，抽屉与提示词清单共用 */
export function bonusSummaryOfEntry(entry: LibItemEntry): string {
  const b = mergedBonusOfEntry(entry);
  const bits: string[] = [];
  if (b.防御值) bits.push(`防御${b.防御值 > 0 ? '+' : ''}${b.防御值}`);
  if (b.修炼速度) bits.push(`修炼${b.修炼速度 > 0 ? '+' : ''}${b.修炼速度}%`);
  if (b.魅力加算) bits.push(`魅力${b.魅力加算 > 0 ? '+' : ''}${b.魅力加算}`);
  if (b.魅力乘算) bits.push(`魅力${b.魅力乘算 > 0 ? '+' : ''}${Math.round(b.魅力乘算 * 100)}%`);
  if (b.血量上限) bits.push(`气血${b.血量上限 > 0 ? '+' : ''}${b.血量上限}`);
  if (b.法力上限) bits.push(`法力${b.法力上限 > 0 ? '+' : ''}${b.法力上限}`);
  if (b.神识上限) bits.push(`神识${b.神识上限 > 0 ? '+' : ''}${b.神识上限}`);
  const si = b.后天八司 ?? {};
  for (const [k, v] of Object.entries(si)) bits.push(`${k}${v > 0 ? '+' : ''}${v}`);
  return bits.join(' ');
}

/**
 * 从存档里的一件物品抽成库条目。
 *
 * 实例字段（物品ID、数量、已装备）一律不带，库记的是「这件东西怎么写」，
 * 不是「某人包里有几个」。功法另有世界功法库，这里跳过。
 */
export function buildEntryFromItem(
  item: unknown,
  meta?: { 出处?: '内置' | '存档'; now?: string },
): LibItemEntry | null {
  const it = (item ?? {}) as Record<string, any>;
  const 名称 = String(it.名称 ?? '').trim();
  const 类型 = String(it.类型 ?? '').trim() as LibItemType;
  if (!名称 || !LIB_TYPES.includes(类型)) return null;
  // 系统给 NPC 补的默认行头不进库：它只是占位，不构成「一种物品」
  if (it.默认填充 === true) return null;

  const now = meta?.now || new Date().toISOString();
  const quality = it.品质?.quality ?? it.品质;
  const entry: LibItemEntry = {
    id: itemLibKeyOf(类型, 名称),
    名称,
    类型,
    品质: { quality: getQualityInfo(quality).name, grade: Number(it.品质?.grade) || getQualityInfo(quality).rank },
    描述: String(it.描述 ?? '').trim(),
    出处: meta?.出处 ?? '存档',
    使用次数: 1,
    首次记录: now,
    最近记录: now,
  };
  if (Array.isArray(it.类别标签) && it.类别标签.length) entry.类别标签 = it.类别标签;
  const 部位 = it.装备部位 ?? it.部位;
  if (部位) entry.装备部位 = Array.isArray(部位) ? String(部位[0]) : String(部位);
  for (const key of ['装备增幅', '法宝增幅', '装饰增幅'] as const) {
    const block = it[key];
    if (block && typeof block === 'object') entry[key] = JSON.parse(JSON.stringify(block)) as ItemLibBonus;
  }
  if (it.特殊效果) entry.特殊效果 = String(it.特殊效果);
  if (it.使用效果) entry.使用效果 = String(it.使用效果);
  // 符篆的效果是画符时抄下来的，入库要一起带走，否则下次从库里取只剩一张空纸
  for (const key of ['封印法术', '法术阶', '符品', '绘制等级', '符纸', '符墨', '招式', '效果类型'] as const) {
    if (it[key]) entry[key] = String(it[key]);
  }
  if (Number(it.威力系数) > 0 && Number(it.威力系数) !== 1) entry.威力系数 = Number(it.威力系数)
  if (Number(it.成功率) > 0) entry.成功率 = Math.round(Number(it.成功率));
  for (const key of ['伤害', '持续', '治疗', '距离'] as const) {
    const n = Number(it[key]);
    if (Number.isFinite(n) && n > 0) entry[key] = Math.round(n);
  }
  if (Array.isArray(it.属性标签) && it.属性标签.length) entry.属性标签 = it.属性标签.map(String);
  // 实例上已经带着型编号（从库里取出来的那件）就沿用，免得同一款东西在库里落两条号
  const code = normalizeItemCode(it.原型编号 ?? it.编号);
  if (code) entry.编号 = code;
  return entry;
}

/** 库里这条该落到哪个槽（认不出为空串） */
export function entrySlotOf(entry: LibItemEntry): string {
  return slotOfItem(entry as any);
}

/** 给候选打分。0 表示不能用（类型不符 / 品质差太远 / 部位对不上） */
export function scoreItemCandidate(entry: LibItemEntry, query: ItemLibQuery): number {
  if (query.类型 && entry.类型 !== query.类型) return 0;

  const wantRank = query.品质 ? qualityRankOf(query.品质) : 0;
  const diff = wantRank ? Math.abs(qualityRankOf(entry.品质.quality) - wantRank) : 0;
  if (diff >= 3) return 0;

  // 部位：写明要放哪一格时，放不进去的就不算候选（左右手、左右指互换由 canPlaceAt 认）
  const wantSlot = String(query.部位 ?? '').trim();
  if (wantSlot) {
    const own = entrySlotOf(entry);
    if (own && !canPlaceAt(entry as any, wantSlot)) return 0;
  }

  let score = 100;
  score -= diff * 12;

  const wantTags = (query.标签 ?? []).filter(Boolean);
  if (wantTags.length) {
    const tags = itemTagsOf(entry as any);
    const shared = wantTags.filter((t) => tags.includes(t)).length;
    if (!shared) return 0;
    score += shared * 8;
  }

  if (query.名称) score += nameSimilarity(entry.名称, query.名称) * 25;

  const kw = String(query.关键词 ?? '').trim();
  if (kw && (entry.名称.includes(kw) || entry.描述.includes(kw) || String(entry.特殊效果 ?? '').includes(kw))) score += 8;

  score += Math.min(8, Math.max(0, (entry.使用次数 || 1) - 1) * 2);
  return Math.round(score);
}

export interface ScoredItem {
  entry: LibItemEntry;
  分数: number;
}

/** 排出可用候选（分数降序） */
export function rankItemCandidates(entries: LibItemEntry[], query: ItemLibQuery): ScoredItem[] {
  const exclude = new Set((query.excludeNames ?? []).map((n) => String(n).trim()));
  return entries
    .filter((e) => e.名称 && !exclude.has(e.名称))
    .map((entry) => ({ entry, 分数: scoreItemCandidate(entry, query) }))
    .filter((x) => x.分数 > 0)
    .sort((a, b) => b.分数 - a.分数 || (b.entry.使用次数 || 0) - (a.entry.使用次数 || 0));
}

/** 取最合适的一件；低于阈值就当库里没有，让调用方另想 */
export function findBestReusableItem(
  entries: LibItemEntry[],
  query: ItemLibQuery,
  minScore = 60,
): ScoredItem | null {
  const ranked = rankItemCandidates(entries, query);
  return ranked.length && ranked[0].分数 >= minScore ? ranked[0] : null;
}

/** 提示词里的紧凑清单：一件一行，约 10~18 字 */
export function digestLines(entries: LibItemEntry[], limit = 8): string[] {
  return entries.slice(0, Math.max(1, limit)).map((e) => {
    const slot = entrySlotOf(e) || e.类型;
    const bonus = bonusSummaryOfEntry(e);
    const head = e.编号 ? `${e.编号}｜${e.名称}` : e.名称;
    return `${head}｜${slot}｜${e.品质.quality}${bonus ? `｜${bonus}` : ''}`;
  });
}

/** 新物品ID：取用时换一个，免得与原存档里的那件撞 key */
export function newItemId(类型: LibItemType, seed = Date.now()): string {
  const prefix = 类型 === '装备' ? 'equip'
    : 类型 === '丹药' ? 'pill'
      : 类型 === '材料' ? 'mat'
        : 类型 === '符篆' ? 'talis' : 'item';
  return `${prefix}_${seed}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 从库条目取出一件可放进背包的物品。
 *
 * 数量、已装备、物品ID 都是新的；允许改名与改品质，其余（部位、标签、三块增幅、效果）照抄。
 */
export function instantiateItem(
  entry: LibItemEntry,
  options?: { 名称?: string; 品质?: string; 数量?: number; 物品ID?: string },
): Record<string, any> {
  const 名称 = String(options?.名称 || entry.名称).trim() || entry.名称;
  const quality = options?.品质 ? getQualityInfo(options.品质) : getQualityInfo(entry.品质.quality);
  const item: Record<string, any> = {
    物品ID: options?.物品ID || newItemId(entry.类型),
    名称,
    类型: entry.类型,
    品质: { quality: quality.name, grade: quality.rank },
    数量: Math.max(1, Number(options?.数量) || 1),
    已装备: false,
    描述: entry.描述,
  };
  if (entry.类别标签?.length) item.类别标签 = [...entry.类别标签];
  if (entry.装备部位) item.装备部位 = entry.装备部位;
  for (const key of ['装备增幅', '法宝增幅', '装饰增幅'] as const) {
    if (entry[key]) item[key] = JSON.parse(JSON.stringify(entry[key]));
  }
  if (entry.特殊效果) item.特殊效果 = entry.特殊效果;
  if (entry.使用效果) item.使用效果 = entry.使用效果;
  // 符篆：封着的法术与抄下来的效果跟着实例走，撕开时不必回法术栏再算一遍
  for (const key of ['封印法术', '法术阶', '符品', '绘制等级', '符纸', '符墨', '招式', '效果类型'] as const) {
    if (entry[key] !== undefined && entry[key] !== '') item[key] = entry[key];
  }
  if (Number(entry.威力系数) > 0 && Number(entry.威力系数) !== 1) item.威力系数 = Number(entry.威力系数)
  if (Number(entry.成功率) > 0) item.成功率 = entry.成功率;
  for (const key of ['伤害', '持续', '治疗', '距离'] as const) {
    if (entry[key] !== undefined) item[key] = entry[key];
  }
  if (Array.isArray(entry.属性标签) && entry.属性标签.length) item.属性标签 = [...entry.属性标签];
  // 型编号跟着实例走：以后要「再拿一件同款的」，按这个号回库取，不用重新编属性
  if (entry.编号) item.原型编号 = entry.编号;
  return item;
}
