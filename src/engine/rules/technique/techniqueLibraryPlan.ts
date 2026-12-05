/**
 * 世界功法库 / 技能库的匹配与取用纯计算。
 *
 * 各存档生成过的功法、法术在后台都留一份。某个存档要生成新功法时，先看库里
 * 有没有合适的。库里的书必须是该角色此刻用得上的：练气期的小角色不能拿木属性
 * 上品功法当入门；同阶同属性的《烈焰诀》则可以改名成《燎原诀》直接取用。
 *
 * 匹配先看属性是否相交，五行不搭的一律不用；再看品阶差，同阶最优先，差一阶
 * 扣分，差两阶直接否决；最后在余下的候选里按属性重合、品阶接近、层数接近、
 * 主题一致与名字相似度打分，取最高的一条。
 *
 * 本模块只做纯函数，结构类型自足，不碰 IndexedDB 与 store，因此能进单文件编译
 * 的冒烟测试。
 */
import { tierOf, bonusThemeOf, techniqueTierOfBook, type TechniqueBonusSource } from '@/engine/rules/technique/techniqueBonus';
import { normalizeElementTags } from '@/engine/rules/technique/techniqueLayers';
import { gradeOfTier, techniqueTierByName } from '@/shared/data/techniqueTiers';

export interface LibTechniqueLike {
  名称: string;
  属性标签?: string[];
  品质?: { quality?: string; grade?: number } | string;
  总层数?: number;
  层级?: Array<{ 层?: number; 加成?: unknown; 解锁技能?: string[] }>;
  功法技能?: Array<{ 技能名称?: string; 技能描述?: string; 属性标签?: string[]; 解锁层?: number }>;
  描述?: string;
  功法效果?: unknown;
}

export interface LibEntry {
  /** 稳定 id：名称 + 属性 + 品阶，同一本书在不同存档里得到同一个 id */
  id: string;
  /** 型编号（G0001）：认的是这一本书，谁修都是这本 */
  编号?: string;
  名称: string;
  属性标签: string[];
  /** 品阶文字：残缺/下品/中品/上品/极品 */
  品阶: string;
  /** 0-10 */
  grade: number;
  总层数: number;
  主题: string[];
  附带法术: string[];
  快照: {
    层级?: unknown;
    功法技能?: unknown;
    描述?: string;
    功法效果?: unknown;
  };
  出处?: string;
  使用次数: number;
  首次记录: string;
  最近记录: string;
}

/** 用户提出「要造一本新功法」时的诉求 */
export interface LibQuery {
  属性标签?: string[];
  品阶?: string;
  grade?: number;
  总层数?: number;
  主题?: string[];
  /** 期望的名字（用于算名字相似度；《燎原诀》vs《烈焰诀》） */
  名称?: string;
  /** 排除这些名字（避免给同一个角色重复发同一本） */
  excludeNames?: string[];
}

const clampGrade = (n: number): number => Math.max(0, Math.min(10, Math.round(n)));

/** 由功法算出一条库记录（不含使用次数与时间，那两个由服务层维护） */
export function buildEntryFromTechnique(
  book: LibTechniqueLike,
  meta?: { 出处?: string; now?: string },
): LibEntry {
  const tier = tierOf(book as TechniqueBonusSource);
  const 属性标签 = normalizeElementTags(book.属性标签 ?? (book as any).属性);
  const 附带法术 = (Array.isArray(book.功法技能) ? book.功法技能 : [])
    .map((s) => String(s?.技能名称 ?? '').trim())
    .filter(Boolean);
  const now = meta?.now || new Date().toISOString();
  return {
    id: libKeyOf(book.名称, 属性标签, tier.key),
    名称: String(book.名称 || '').trim(),
    属性标签,
    品阶: tier.key,
    grade: clampGrade(tier.grade),
    总层数: Math.max(1, Math.min(9, Number((book as any).总层数) || (book.层级?.length ?? 3) || 3)),
    主题: themeOfBook(book),
    附带法术,
    快照: {
      层级: book.层级,
      功法技能: book.功法技能,
      描述: book.描述,
      功法效果: book.功法效果,
    },
    出处: meta?.出处,
    使用次数: 1,
    首次记录: now,
    最近记录: now,
  };
}

/** 稳定 id：同名同属性同品阶视为「同一本书」 */
export function libKeyOf(name: unknown, elements: string[], tierKey: string): string {
  const n = String(name ?? '').trim();
  const els = [...elements].sort().join('');
  return `${n}@${els}@${tierKey}`;
}

/** 功法主题：直接借 techniqueBonus 的推断（那边是纯函数、无依赖） */
export function themeOfBook(book: TechniqueBonusSource): string[] {
  return bonusThemeOf(book);
}

/** 名字相似度：共有汉字占比（《烈焰诀》vs《燎原诀》共享「诀」） */
export function nameSimilarity(a: unknown, b: unknown): number {
  const sa = new Set(String(a ?? '').replace(/[《》\s]/g, ''));
  const sb = new Set(String(b ?? '').replace(/[《》\s]/g, ''));
  if (!sa.size || !sb.size) return 0;
  let hit = 0;
  for (const ch of sa) if (sb.has(ch)) hit += 1;
  return hit / Math.max(sa.size, sb.size);
}

/**
 * 给候选打分。返回 0 表示「不能用」（属性不相交或品阶差太大）。
 * 阈值由调用方定：`findBestReusable` 用 55 分。
 */
export function scoreCandidate(entry: LibEntry, query: LibQuery): number {
  const wantEls = normalizeElementTags(query.属性标签 ?? []);
  const entryEls = normalizeElementTags(entry.属性标签 ?? []);

  // 属性：有诉求时必须相交；诉求为空（通用功法）时不卡
  if (wantEls.length) {
    const shared = entryEls.filter((e) => wantEls.includes(e));
    if (!shared.length) return 0;
  }

  // 品阶：差 ≤1 才考虑；差 0 满分
  const wantGrade = Number.isFinite(Number(query.grade))
    ? clampGrade(Number(query.grade))
    : query.品阶
      ? clampGrade(tierOf({ 品质: { quality: query.品阶 } } as any).grade)
      : entry.grade;
  const diff = Math.abs(entry.grade - wantGrade);
  if (diff > 1) return 0;

  // 剩下就是打分
  let score = 100;
  score -= diff * 25; // 同阶 100、差一阶 75

  const wantElsList = normalizeElementTags(query.属性标签 ?? []);
  if (wantElsList.length) {
    const shared = entryEls.filter((e) => wantEls.includes(e)).length;
    score += shared * 8;
    if (shared === wantElsList.length && entryEls.length === wantElsList.length) score += 8; // 属性集合完全一致
  }

  if (Number.isFinite(Number(query.总层数)) && Number(query.总层数) > 0) {
    score -= Math.min(15, Math.abs(entry.总层数 - Number(query.总层数)) * 3);
  }

  const wantTheme = Array.isArray(query.主题) ? query.主题.filter(Boolean) : [];
  if (wantTheme.length) {
    const sharedTheme = entry.主题.filter((t) => wantTheme.includes(t)).length;
    score += sharedTheme * 10;
  }

  if (query.名称) score += nameSimilarity(entry.名称, query.名称) * 20;

  // 使用次数越多优先级越高（同一本书反复出现，说明是本世界的常用设定）
  score += Math.min(10, Math.max(0, entry.使用次数 - 1) * 2);
  return Math.round(score);
}

export interface ScoredEntry {
  entry: LibEntry;
  分数: number;
}

/** 排出可用候选（分数降序），调用方自己决定要不要用 */
export function rankCandidates(entries: LibEntry[], query: LibQuery): ScoredEntry[] {
  const exclude = new Set((query.excludeNames || []).map((n) => String(n).trim()));
  return entries
    .filter((e) => e.名称 && !exclude.has(e.名称))
    .map((entry) => ({ entry, 分数: scoreCandidate(entry, query) }))
    .filter((x) => x.分数 > 0)
    .sort((a, b) => b.分数 - a.分数 || b.entry.使用次数 - a.entry.使用次数);
}

/** 取最合适的一本；低于阈值视为「库里没有合适的，老老实实新写一本」 */
export function findBestReusable(
  entries: LibEntry[],
  query: LibQuery,
  minScore = 55,
): ScoredEntry | null {
  const ranked = rankCandidates(entries, query);
  return ranked.length && ranked[0].分数 >= minScore ? ranked[0] : null;
}

/** 给提示词的紧凑清单：只写「书名（属性·品阶·层数·附带几术）」 */
export function digestLines(entries: LibEntry[], limit = 5): string[] {
  return entries.slice(0, Math.max(1, limit)).map((e) => {
    const els = e.属性标签.length ? e.属性标签.join('') : '通用';
    const spells = e.附带法术.length ? `·${e.附带法术.length}术` : '';
    const head = e.编号 ? `${e.编号} 《${e.名称}》` : `《${e.名称}》`;
    return `${head}${els}/${e.品阶}/${e.总层数}层${spells}`;
  });
}

/** 生成新物品ID（取用时用，避免与原有功法撞 key） */
export function newTechniqueItemId(seed = Date.now()): string {
  return `gongfa_${seed}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 从库记录「取用」成一件可放进背包的功法。
 *
 * 关键点：
 *   · 换新物品ID（否则会和来源存档里的那本撞车）；
 *   · 修炼进度清零、卸下、已解锁技能清空 —— 取用的是「这本书的写法」，不是别人的修炼成果；
 *   · 允许改名：库里的《烈焰诀》可以取用成《燎原诀》，层级/加成/附带法术原样保留。
 */
export function instantiateFrom(
  entry: LibEntry,
  options?: { 名称?: string; 属性标签?: string[]; 数量?: number; 物品ID?: string },
): Record<string, any> {
  const 名称 = String(options?.名称 || entry.名称).trim() || entry.名称;
  const 属性标签 = normalizeElementTags(options?.属性标签 ?? entry.属性标签 ?? []);
  const snapshot: any = entry.快照 || {};
  // [R54] 品质必须跟着品级走：entry.品阶 现在存的就是八级品质名（常见…神话）。
  // 旧写法只认「极品/上品/中品」，八品名一律落到「普通」，取出来就成了灰书。
  const entryTier =
    techniqueTierByName(entry.品阶) || techniqueTierOfBook({ 总层数: entry.总层数 } as any);
  return {
    物品ID: options?.物品ID || newTechniqueItemId(),
    名称,
    类型: '功法',
    品质: { quality: entryTier.key, grade: gradeOfTier(entryTier) },
    数量: Math.max(1, Number(options?.数量) || 1),
    描述: String(snapshot.描述 || '').trim() || `${名称}，${entry.品阶}功法。`,
    已装备: false,
    属性标签,
    总层数: entry.总层数,
    当前层: 1,
    修炼进度: 0,
    层级: Array.isArray(snapshot.层级) ? JSON.parse(JSON.stringify(snapshot.层级)) : [],
    功法技能: Array.isArray(snapshot.功法技能) ? JSON.parse(JSON.stringify(snapshot.功法技能)) : [],
    已解锁技能: [],
    ...(snapshot.功法效果 ? { 功法效果: JSON.parse(JSON.stringify(snapshot.功法效果)) } : {}),
  };
}
