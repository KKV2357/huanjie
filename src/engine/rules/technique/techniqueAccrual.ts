/**
 * 功法经验的双记与镜像（正文推进 ⇄ 功法进度）。
 *
 * 口径（玩家定稿）：以某本书修炼时，**境界涨多少修为，这本书就涨多少经验**；
 * 没在修的书停滞。两个方向都记，谁先动都行：
 *
 *   1. `accrueTechniqueExperience(saveData, 修为增量)` —— 正文里境界推进后调用，
 *      正增量才记，突破重置（负增量）不记。
 *   2. `addRealmProgress(saveData, 增量)` —— AI 直接写给功法书涨经验时反向补境界，
 *      两边的点数必须一样（打坐修炼时功法 +N，境界也 +N）。
 *   3. `syncTechniqueExperienceFromPct(saveData, 书ID, 百分比)` —— AI 仍按老口径
 *      写 `熟练度`（0-100）时，把百分比折成经验点数写到权威字段上，并且**只升不降**，
 *      免得模型随手写个 0 就把攒下的经验抹掉。
 *
 * 为什么需要这个模块：`经验值` 是权威字段，`修炼进度` 只是 0-100 的镜像；
 * 以前 AI 只写 `熟练度`、镜像只回写 `修炼进度`，功法页读的却是 `经验值`，
 * 于是「正文更新了、功法页一直 0」。
 *
 * 本模块只改传进来的存档对象，不依赖 Vue / pinia，能进冒烟测试的单文件编译。
 */
import { experienceOf, progressPctOf, totalExperienceOf } from '@/engine/rules/technique/techniqueExperience';
import { layerFromProgress } from '@/engine/rules/technique/techniqueLayers';
import { requiredProgressFor, isKnownRealmStage } from '@/shared/constants/cultivationRequirement';

const asNum = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

const asId = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 背包物品表：`角色.背包.物品` */
export function bagOf(saveData: any): Record<string, any> {
  const bag = saveData?.角色?.背包?.物品;
  return bag && typeof bag === 'object' ? bag : {};
}

/** 取一本书；不是功法就返回 null */
export function bookOf(saveData: any, bookId: unknown): any | null {
  const id = asId(bookId);
  if (!id) return null;
  const book = bagOf(saveData)[id];
  return book && typeof book === 'object' && book.类型 === '功法' ? book : null;
}

/**
 * 此刻在修的是哪本书。
 *
 * 存档里有四个等价说法：`功法套装.主修`、`功法.当前功法ID`、`修炼.修炼功法.物品ID`，
 * 以及物品自己的 `已装备 / 修炼中`。按可信度依次读，前一个指向的书不存在就继续往下找 ——
 * 只认第一个「真的指向一本功法」的指针，避免指针过时导致经验记不进去。
 */
export function resolveCultivatingBookId(saveData: any): string | null {
  const tech = saveData?.角色?.功法 ?? {};
  const bag = bagOf(saveData);

  const pointers = [
    tech?.功法套装?.主修,
    tech?.当前功法ID,
    saveData?.角色?.修炼?.修炼功法?.物品ID,
  ];
  for (const p of pointers) {
    const id = asId(p);
    if (id && bookOf(saveData, id)) return id;
  }

  const keys = Object.keys(bag);
  const equipped = keys.find((k) => bag[k]?.类型 === '功法' && bag[k]?.已装备 === true);
  if (equipped) return equipped;
  const cultivating = keys.find((k) => bag[k]?.类型 === '功法' && bag[k]?.修炼中 === true);
  return cultivating ?? null;
}

/** 百分比 → 经验点数（按这本书的总经验折算） */
export function experienceFromPct(book: any, pct: unknown): number {
  const total = totalExperienceOf(book);
  const p = Math.max(0, Math.min(100, asNum(pct, 0)));
  return Math.round((p / 100) * total);
}

/**
 * 把「累计经验」写进存档，并且把所有镜像字段一次写齐：
 * `经验值`（权威）/ `修炼进度`（0-100）/ `当前层` / `功法.功法进度.<id>.熟练度`。
 */
export function applyTechniqueExperience(
  saveData: any,
  book: any,
  bookId: string,
  experience: unknown,
): { experience: number; pct: number; layer: number } {
  const total = totalExperienceOf(book);
  const xp = Math.max(0, Math.min(total, asNum(experience, 0)));
  const pct = progressPctOf(xp, total);
  const layer = layerFromProgress(book, pct);

  book.经验值 = xp;
  book.修炼进度 = pct;
  book.当前层 = layer;

  const tech = saveData?.角色?.功法;
  if (tech && typeof tech === 'object') {
    if (!tech.功法进度 || typeof tech.功法进度 !== 'object') tech.功法进度 = {};
    const entry = tech.功法进度[bookId] && typeof tech.功法进度[bookId] === 'object'
      ? tech.功法进度[bookId]
      : {};
    entry.熟练度 = pct;
    if (!Array.isArray(entry.已解锁技能)) entry.已解锁技能 = [];
    tech.功法进度[bookId] = entry;
  }

  return { experience: xp, pct, layer };
}

export interface AccrualResult {
  bookId: string | null;
  /** 实际记进去的点数（书练满后可能小于增量） */
  applied: number;
  before: number;
  after: number;
  total: number;
  pct: number;
}

/**
 * 境界修为涨了 `gain` 点 → 正在修的那本书同样涨 `gain` 点经验。
 * 书练满即止，多出来的只留在境界上。
 */
export function accrueTechniqueExperience(saveData: any, gain: unknown): AccrualResult {
  const g = asNum(gain, 0);
  const empty: AccrualResult = { bookId: null, applied: 0, before: 0, after: 0, total: 0, pct: 0 };
  if (!(g > 0)) return empty;

  const bookId = resolveCultivatingBookId(saveData);
  const book = bookOf(saveData, bookId);
  if (!bookId || !book) return empty;

  const total = totalExperienceOf(book);
  const before = experienceOf(book);
  const after = Math.min(total, before + g);
  if (after === before) {
    return { bookId, applied: 0, before, after, total, pct: bookProgressOf(book) };
  }
  const written = applyTechniqueExperience(saveData, book, bookId, after);
  return {
    bookId,
    applied: written.experience - before,
    before,
    after: written.experience,
    total,
    pct: written.pct,
  };
}

/** 读百分比（与功法页同一口径，老档只有 修炼进度 时自动折算） */
function bookProgressOf(book: any): number {
  return progressPctOf(experienceOf(book), totalExperienceOf(book));
}

/**
 * AI 直接写了经验点数时用它：按点数重算百分比与层数，三处字段一次写齐。
 * 同样只升不降。
 */export function syncTechniqueExperienceFromPoints(
  saveData: any,
  bookId: unknown,
  experience: unknown,
): { experience: number; pct: number; raised: boolean } | null {
  const id = asId(bookId);
  const book = bookOf(saveData, id);
  if (!book) return null;

  const current = experienceOf(book);
  const target = Math.round(Math.max(0, asNum(experience, 0)));
  if (target <= current) {
    return { experience: current, pct: bookProgressOf(book), raised: false };
  }
  const written = applyTechniqueExperience(saveData, book, id, target);
  return { experience: written.experience, pct: written.pct, raised: true };
}

/**
 * AI 写了 `熟练度`（0-100 百分比）时用它：折成经验点数写进权威字段。
 * **只升不降** —— 模型经常把没改过的字段照抄成旧值甚至 0，降档会把攒下的经验抹掉。
 */
export function syncTechniqueExperienceFromPct(
  saveData: any,
  bookId: unknown,
  pct: unknown,
): { experience: number; pct: number; raised: boolean } | null {
  const id = asId(bookId);
  const book = bookOf(saveData, id);
  if (!book) return null;

  const current = experienceOf(book);
  const target = experienceFromPct(book, pct);
  if (target <= current) {
    return { experience: current, pct: bookProgressOf(book), raised: false };
  }
  const written = applyTechniqueExperience(saveData, book, id, target);
  return { experience: written.experience, pct: written.pct, raised: true };
}

// ───────────────────────── 反方向：功法涨 → 境界涨 ─────────────────────────

/** 境界对象（`角色.属性.境界`） */
export function realmOf(saveData: any): any {
  const realm = saveData?.角色?.属性?.境界;
  return realm && typeof realm === 'object' ? realm : null;
}

/** 当前修为（点数） */
export function realmProgressOf(saveData: any): number {
  return Math.max(0, asNum(realmOf(saveData)?.当前进度, 0));
}

/**
 * 这一小步的上限：`{ need, reliable }`。
 *
 * `reliable = false` 表示「按常量表算不出可信值」（境界名或阶段认不出），此时
 * 调用方一律不要夹取、也不要封顶 —— 早期版本认不出就回退到凡人 100，把「引气」
 * 「大乘」这类非标准写法的进度整段砍掉（2026-12-04 筛查报告 P0-1）。
 *
 * 能认出来时取 `max(表值, 存档里的 下一级所需)`：AI 按「整境」写上限（如筑基
 * 写 16650 而不是小步 3700）时不会把进度截断，只有真的越过上限才夹。
 */
export function realmNeedInfo(saveData: any): { need: number; reliable: boolean } {
  const realm = realmOf(saveData);
  if (!realm) return { need: 0, reliable: false };

  const saved = Math.max(0, asNum(realm.下一级所需, 0));
  if (!isKnownRealmStage(realm.名称, realm.阶段)) {
    return { need: saved, reliable: false };
  }
  const fromTable = Number(requiredProgressFor(realm.名称, realm.阶段)) || 0;
  return { need: Math.max(fromTable, saved), reliable: fromTable > 0 };
}

/** 这一小步还差多少（不可信时返回存档值或 0，调用方需先看 `realmNeedInfo`） */
export function realmNeedOf(saveData: any): number {
  return realmNeedInfo(saveData).need;
}

/** 正在修的那本书现在累计了多少经验；没有功法则 null */
export function cultivatingBookExperience(saveData: any): number | null {
  const bookId = resolveCultivatingBookId(saveData);
  const book = bookOf(saveData, bookId);
  if (!bookId || !book) return null;
  return experienceOf(book);
}

export interface RealmAccrualResult {
  applied: number;
  before: number;
  after: number;
  /** 是否被「下一级所需」夹住（再多要等突破） */
  capped: boolean;
}

/**
 * 功法经验涨了 `gain` 点 → 境界修为也涨同样多。
 *
 * 玩家定的规矩是「打坐修炼时，功法涨多少经验，境界就涨多少」；AI 有时只写
 * 功法书上的 `经验值 / 熟练度`，没写境界，境界就一直不动。这里反向补齐，
 * 让两边点数始终一致。上限是 `下一级所需`（到顶就该突破，不能自动跨阶）。
 */
export function addRealmProgress(saveData: any, gain: unknown): RealmAccrualResult {
  const g = Math.round(asNum(gain, 0));
  const realm = realmOf(saveData);
  const before = realmProgressOf(saveData);
  const empty: RealmAccrualResult = { applied: 0, before, after: before, capped: false };
  if (!realm || !(g > 0)) return empty;

  const { need, reliable } = realmNeedInfo(saveData);
  let after = before + g;
  let capped = false;
  if (reliable && need > 0 && after > need) {
    after = need;
    capped = true;
  }
  realm.当前进度 = after;
  return { applied: after - before, before, after, capped };
}

/**
 * 境界修为封顶：`当前进度` 不该超过 `下一级所需`（满了就该突破）。
 *
 * 与「功法单方增加」配合用 —— 打坐时境界早已修满、功法还没满，这一回合的修为
 * 只往书上记，境界停在满值，别再堆出 130/100 这种数字。
 *
 * 只在上限可信时动手：境界名/阶段认不出（`reliable=false`）一律不夹，
 * 老存档里「引气」「大乘」这类写法不会因为一次点击就掉回 100。
 */
export function clampRealmProgress(saveData: any): { before: number; after: number; clamped: boolean } {
  const realm = realmOf(saveData);
  const before = realmProgressOf(saveData);
  const { need, reliable } = realmNeedInfo(saveData);
  if (!realm || !reliable || need <= 0 || before <= need) return { before, after: before, clamped: false };
  realm.当前进度 = need;
  return { before, after: need, clamped: true };
}
