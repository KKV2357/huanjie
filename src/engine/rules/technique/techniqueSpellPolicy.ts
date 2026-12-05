/**
 * 功法附带法术的口径：品级定招法，层数只管特例。
 *
 * 【玩家口径】
 *   1. 一本功法附带 1~5 个法术，数量不固定；**品级越低，带得越多**——
 *      常见/普通 4~5 个、精良 3~4 个、优秀/稀世 2~3 个、史诗 2~3 个、传说/神话 1~2 个。
 *      不是硬刻度，剧情需要可以上下浮动一个，但「入门功法招多、镇派绝学招少」这个方向不能反。
 *   2. 附带法术**默认第一层就全部解锁**（解锁层=1）；只有极特殊的一个压轴大术
 *      才允许写到后面某层，且只有优秀及以上的功法有资格留这个压轴。
 *   3. 精良及以下：附带的是**本属性的普通五行法术**——火弹、冰锥、金刃、土刺、缠藤
 *      这类大路货。常见级的《炼气诀》就是典型：五个法术、五行各一，天下散修人手一本。
 *   4. 优秀及以上：附带**特殊或威力大的法术**，不写基础五行招式。
 *
 * 【为什么阶改由品级定】
 *   旧口径把阶绑在解锁层上（1-2 层只出低阶、3-4 层中阶…7 层以上才上阶）。但新口径下法术
 *   默认第一层全解锁，再按层卡阶就会在解锁那一刻把 8 层书的镇派绝学压成低阶火球——
 *   品级本来就有境界天花板（常见练气…神话渡劫），用它定阶才对得上：
 *   书能修到合体，它的招自然是上阶。
 *   于是阶上限 = 品级对应境界的阶（spellRank.rankForRealm）：
 *     常见/普通 低阶｜精良/优秀 中阶｜稀世/史诗 高阶｜传说/神话 上阶。
 *
 * 只读结构、不碰存档；提示词、修复层、测试都读这一份，免得两边各写一套数字。
 */
import {
  techniqueTierOfLayers,
  techniqueTierByName,
  type TechniqueTierKey,
  type TechniqueTierMeta,
} from '@/shared/data/techniqueTiers';
import { clampRank, rankForRealm, type SpellRank } from '@/engine/rules/technique/spellRank';

/** 精良是「大路货」与「独门绝学」的分水岭：这一档及以下只带普通五行法术 */
export const BASIC_SPELL_MAX_TIER_ORDER = 3;

/** 每档功法通常带几个法术（下限、上限）；数量随品级递减，不是硬刻度 */
export const SPELL_COUNT_BY_TIER: Record<TechniqueTierKey, [number, number]> = {
  常见: [4, 5],
  普通: [4, 5],
  精良: [3, 4],
  优秀: [2, 3],
  稀世: [2, 3],
  史诗: [2, 3],
  传说: [1, 2],
  神话: [1, 2],
};

/** 基础五行法术的现成名字：写法最省事，也最像「大路货」 */
const BASIC_SPELL_NAME: Record<string, string> = {
  金: '金刃术',
  木: '缠藤术',
  水: '冰锥术',
  火: '火弹术',
  土: '土刺术',
 };

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

/** 功法总层数（含修满才进的大成层），与 techniqueLayers 同一口径：2~10，缺省 4 */
export function totalLayersOfBook(book: unknown): number {
  const b = (book && typeof book === 'object' ? book : {}) as Record<string, any>;
  const explicit = num(b.总层数);
  if (explicit >= 2) return Math.max(2, Math.min(10, Math.floor(explicit)));
  const list = Array.isArray(b.层级) ? b.层级.length : 0;
  if (list >= 1) return Math.max(2, Math.min(10, Math.floor(list) + 1));
  return 4;
}

/** 数据层数 = 总层数 - 1（`层级[]` 里真实写了几条，也就是「延后解锁」的层数上限） */
export function dataLayersOfBook(book: unknown): number {
  return Math.max(1, totalLayersOfBook(book) - 1);
}

/**
 * 这本书的品级。**以总层数为准**（品级是层数的读数，见 techniqueTiers）；
 * 没有层数信息时才退回读 `品质.quality`，再没有就按精良兜底。
 */
export function techniqueTierOfBook(book: unknown): TechniqueTierMeta {
  const b = (book && typeof book === 'object' ? book : {}) as Record<string, any>;
  const explicit = num(b.总层数);
  const list = Array.isArray(b.层级) ? b.层级.length : 0;
  if (explicit >= 2) return techniqueTierOfLayers(explicit);
  if (list >= 1) return techniqueTierOfLayers(list + 1);
  const byQuality = techniqueTierByName(
    (b.品质 && typeof b.品质 === 'object' ? b.品质.quality : b.品质) ?? b.品质名,
  );
  return byQuality ?? techniqueTierOfLayers(4);
}

/** 这一档只带普通五行法术吗（常见/普通/精良 → 是） */
export function isBasicSpellTier(tier: TechniqueTierMeta | TechniqueTierKey | string): boolean {
  const t = typeof tier === 'string' ? techniqueTierByName(tier) : tier;
  return (t ?? techniqueTierOfLayers(4)).序 <= BASIC_SPELL_MAX_TIER_ORDER;
}

/** 这本书只带普通五行法术吗 */
export function isBasicSpellBook(book: unknown): boolean {
  return isBasicSpellTier(techniqueTierOfBook(book));
}

/** 品级的法术阶上限：书的天花板在哪一境，招就是那一阶 */
export function spellRankCapOfTier(tier: TechniqueTierMeta | TechniqueTierKey | string): SpellRank {
  const t = typeof tier === 'string' ? techniqueTierByName(tier) : tier;
  return rankForRealm((t ?? techniqueTierOfLayers(4)).境界);
}

/** 这本书的法术阶上限 */
export function spellRankCapOfBook(book: unknown): SpellRank {
  return spellRankCapOfTier(techniqueTierOfBook(book));
}

/** 越了品级的阶就压回上限，别硬留着（上阶绝学塞进四层书，打出来的数字对不上耗法） */
export function clampRankToBook(rank: unknown, book: unknown): SpellRank {
  return clampRank(rank, spellRankCapOfBook(book));
}

/** 这本书通常带几个法术（[下限, 上限]） */
export function spellCountRangeOfBook(book: unknown): [number, number] {
  return SPELL_COUNT_BY_TIER[techniqueTierOfBook(book).key];
}

/** 精良及以下不许延后，优秀以上最多留 1 个压轴 */
export function deferredSpellAllowanceOfBook(book: unknown): number {
  return isBasicSpellBook(book) ? 0 : 1;
}

/** 某个属性最基础的那个法术名（金刃术/缠藤术/…），通用功法按五行随机般各给一个 */
export function basicSpellNameOf(element?: unknown): string {
  const key = String(element ?? '').trim();
  return BASIC_SPELL_NAME[key] ?? (key ? `${key}刃术` : '五行弹');
}

/**
 * 归一「解锁层」：默认 1（第一层全解）。
 *
 * 只保留 allowance 个延后解锁的法术 —— 取解锁层最高的那些（也就是真正的压轴），
 * 其余一律压回第 1 层。精良及以下 allowance=0，全部第一层解锁。
 * 顺带把超过数据层数的解锁层夹回来，否则那招永远拿不到。
 */
export function normalizeSpellUnlockLayers<T extends Record<string, any>>(book: unknown, skills: T[]): T[] {
  if (!Array.isArray(skills) || skills.length === 0) return skills;
  const dataLayers = dataLayersOfBook(book);
  const allowance = deferredSpellAllowanceOfBook(book);
  const deferred = skills
    .map((s, i) => ({ i, layer: Math.min(dataLayers, Math.max(1, Math.floor(num(s?.解锁层) || 1))) }))
    .filter((x) => x.layer > 1)
    .sort((a, b) => b.layer - a.layer)
    .slice(0, allowance);
  const keep = new Map(deferred.map((d) => [d.i, d.layer]));
  return skills.map((s, i) => ({ ...s, 解锁层: keep.get(i) ?? 1 }));
}

/**
 * [R67] 一次性放行：把一本书附带的法术**全部**解锁（连压轴也不压了）。
 *
 * 只给「历史存档迁移」用：玩家要求把现有存档里被压在后面层的法术一次放出来。
 * 新写的书仍按上面的口径走（优秀以上允许留 1 个压轴），所以调用方必须保证只跑一次，
 * 否则新书刚写的「压轴延后」会在下一次读档时被抹平。
 *
 * 顺带清掉 层级.解锁技能 —— 全书第一层全解之后，那句「第 N 层解锁某术」就是错的。
 * 返回新对象，不改原引用：读档修复层正在遍历背包，就地改容易踩到同一对象的镜像。
 */
export function unlockAllSpellLayers<T extends Record<string, any>>(book: T): { book: T; released: number } {
  const skills = Array.isArray(book?.功法技能) ? (book.功法技能 as Record<string, any>[]) : [];
  let released = 0;
  const next = skills.map((s): Record<string, any> => {
    if (Math.floor(num(s?.解锁层) || 1) > 1) released += 1;
    return { ...s, 解锁层: 1 };
  });
  const names = next
    .map((s) => (typeof s?.技能名称 === 'string' ? s.技能名称.trim() : ''))
    .filter((v) => v.length > 0);
  const layers = Array.isArray(book?.层级)
    ? (book.层级 as Record<string, any>[]).map((l) => {
        const row = { ...l };
        if (Array.isArray(row.解锁技能)) row.解锁技能 = [];
        return row;
      })
    : book?.层级;
  return { book: { ...book, 功法技能: next, 已解锁技能: names, 层级: layers }, released };
}
