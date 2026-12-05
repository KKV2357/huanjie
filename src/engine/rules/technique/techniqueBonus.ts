/**
 * 功法每层加成的口径（`层级[].加成`）。
 *
 * 每层除修炼速度、解锁法术外，再给 1~3 种属性加成，数量按稀有度定
 * （下品 1 种、中品 1-2 种、上品 2 种、极品 3 种）。
 * 类型有法术威力、法力上限、血量上限、防御、速度、神识、寿命、悟性，
 * 同一本书必须统一：养生类的《长生诀》全篇都是寿命 / 血量上限。
 * 层级里的 `解锁技能` 是附带的法术，不占这 1~3 个加成位。
 *
 * 单独成模块是因为提示词、存档修复、功法页、AI 状态注入四处都要这条规则，
 * 各写一遍迟早出现「页面 +2%、状态 +3%」。这里只做纯计算，能进冒烟测试。
 */

// 八品表在 data/techniqueTiers（零依赖），相对路径以便进 .tmp-test 直接跑
import {
  TECHNIQUE_TIERS,
  gradeOfTier,
  techniqueTierByName,
  techniqueTierOfGrade,
  techniqueTierOfLayers,
  type TechniqueTierKey,
  type TechniqueTierMeta,
} from '@/shared/data/techniqueTiers';
import { firstLayerHeavyCurve } from '@/engine/rules/technique/techniqueCurve';

/** 允许的加成类型（顺序固定，用于稳定展示与主题推断） */
export const LAYER_BONUS_TYPES = [
  '法术威力',
  '法力上限',
  '血量上限',
  '防御',
  '速度',
  '神识',
  '寿命',
  '悟性',
] as const;

export type LayerBonusType = (typeof LAYER_BONUS_TYPES)[number];

/** 每种类型的默认单位：寿命按年、悟性按点，其余一律百分比 */
export const LAYER_BONUS_UNIT: Record<LayerBonusType, '%' | '年' | '点'> = {
  法术威力: '%',
  法力上限: '%',
  血量上限: '%',
  防御: '%',
  速度: '%',
  神识: '%',
  寿命: '年',
  悟性: '点',
};

/** 只有「法术威力」需要指明是哪个属性的法术（金法术威力 +5%） */
export const LAYER_BONUS_NEEDS_ELEMENT: Record<LayerBonusType, boolean> = {
  法术威力: true,
  法力上限: false,
  血量上限: false,
  防御: false,
  速度: false,
  神识: false,
  寿命: false,
  悟性: false,
};

/**
 * 单样属性的额度上限是 20%，含基础层与后续各层累加。
 *
 * 这是玩家定的口径：最顶的功法能加成三样属性，每样都能到 20% 额度，总计 60%，
 * 且这个总额包含每层所增加的属性。一本最顶级的十层功法，基础给 12% 法力值、
 * 每层再加 1%，最高正好 20%，不超上限。
 *
 * 因此 20% 是硬顶，无论几层、无论基础给多少，累计到 20% 就停。
 * 寿命与悟性不是百分比，按凡人尺度的两成折算成绝对值：凡人寿元 96 年、悟性
 * 10 点，即 19 年与 2 点，取整成 20 年与 2 点，量级与大境界增幅相当。
 */
export const TECHNIQUE_ATTR_CAP_PCT = 20;

export const TECHNIQUE_ATTR_CAP: Record<LayerBonusType, number> = {
  法术威力: TECHNIQUE_ATTR_CAP_PCT,
  法力上限: TECHNIQUE_ATTR_CAP_PCT,
  血量上限: TECHNIQUE_ATTR_CAP_PCT,
  防御: TECHNIQUE_ATTR_CAP_PCT,
  速度: TECHNIQUE_ATTR_CAP_PCT,
  神识: TECHNIQUE_ATTR_CAP_PCT,
  寿命: 20,
  悟性: 2,
};

/** 某样属性累计能到多少 */
export function attrCapOf(type: string): number {
  return TECHNIQUE_ATTR_CAP[type as LayerBonusType] ?? TECHNIQUE_ATTR_CAP_PCT;
}


export interface LayerBonus {
  类型: LayerBonusType;
  /** 只对「法术威力」有意义：金/木/水/火/土；留空表示全部法术 */
  目标?: string;
  数值: number;
  单位?: '%' | '年' | '点';
}

/** 结构类型：只描述本模块真正读的字段，方便被 TechniqueItem / 旧档对象直接喂进来 */
export interface TechniqueBonusSource {
  名称?: string;
  通用?: boolean;
  属性标签?: string[];
  品质?: { quality?: string; grade?: number } | string;
  总层数?: number;
  层级?: Array<{ 层?: number; 加成?: unknown; 解锁技能?: string[] }>;
  /**
   * 显式指定这本书的加成主题（覆盖按书名推断）。
   * 用在「功法结构是我们自己生成的」场合：世界功法库里取用的功法、修复层补出来的功法。
   * 这类书没有 AI 写的书名可猜，靠正则推断会把《静心咒》判成「法术威力」，必须能直接指定。
   */
  加成主题?: LayerBonusType[];
}

/**
 * 「法术威力」可指的属性：五行 + [R53] 复合属性。
 * 复合属性的法术威力（如「风法术威力 +8%」）一样要能写、能显示，
 * 但判定是否可修仍走灵根体系的「全备」规则，与这里只是标签集合。
 */
const ELEMENTS = ['金', '木', '水', '火', '土', '风', '雷', '光', '血', '暗'];

const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * 这本书的品级（八品）。
 *
 * 品级以层数为准：1 层常见、2 层普通、3 层精良……8 层以上神话（见 data/techniqueTiers）。
 * 层数本来就决定境界天花板，品级只是它的读数，所以两者永远不会打架。
 * 只有在「完全没有层数信息」时才退回按 品质 / 品阶名 反查（世界功法库按品阶查询会走这条）。
 */
export function techniqueTierOfBook(book: TechniqueBonusSource | null | undefined): TechniqueTierMeta {
  const explicit = num((book as any)?.总层数, 0) ||
    (Array.isArray((book as any)?.层级) ? (book as any).层级.length : 0);
  if (explicit > 0) return techniqueTierOfLayers(explicit);
  const rawQuality = (book as any)?.品质;
  // 优先级：层数 > grade 数值 > quality 中文名。
  // grade 是量化值，旧逻辑（R52）一直以它为驱动；而 quality 那个中文字模型最爱随手写「普通」，
  // 不能让它盖掉 grade，否则 10 分（神话 3 槽）会被一句「普通」压成普通 1 槽。
  const g = num(typeof rawQuality === 'object' && rawQuality ? (rawQuality as any).grade : NaN, NaN);
  if (Number.isFinite(g)) return techniqueTierOfGrade(g);
  const byName = techniqueTierByName((rawQuality as any)?.quality ?? rawQuality ?? (book as any)?.品阶);
  if (byName) return byName;
  // 什么线索都没有：按老档兜底的 4 层（精良）算
  return techniqueTierOfLayers(4);
}

/** 品阶分档：八品（凡→道），另带一个 0-10 的 grade 供旧的世界功法库匹配 */
export function tierOf(book: TechniqueBonusSource | null | undefined): {
  key: TechniqueTierKey;
  grade: number;
} {
  const meta = techniqueTierOfBook(book);
  return { key: meta.key, grade: gradeOfTier(meta) };
}

/**
 * 【R52/R54】品级 → 这本功法能有「几个属性槽位」。
 *
 * 玩家口径：「**功法的品级只决定加成的数量以及加成的幅度**」——
 * 最顶的 3 样 × 20% = 60%，中等的一本只把 20% 全压在修炼速度上，
 * 法术威力与前缀属性自然就弱。
 *
 * 于是本模块的口径是单样硬顶 20%，槽位数按八品，
 * 整本书的加成总额度自然被夹在 `槽位 × 20%` 之内（1 槽 ≤ 20%、2 槽 ≤ 40%、3 槽 ≤ 60%）。
 * 槽位是「最多能占几样」，不是「必须占满」：专精一本书完全可以只吃一样。
 */
export const SLOTS_BY_TIER: Record<TechniqueTierKey, number> = TECHNIQUE_TIERS.reduce(
  (acc, t) => ({ ...acc, [t.key]: t.槽位 }),
  {} as Record<TechniqueTierKey, number>,
);

/** 按品级决定「整本书最多几样属性」 */
export function bonusSlotCountOf(book: TechniqueBonusSource | null | undefined): number {
  return techniqueTierOfBook(book).槽位;
}

/** 按稀有度决定「每层给几种加成」（不会超过槽位数） */
export function bonusCountPerLayer(book: TechniqueBonusSource | null | undefined): number {
  return bonusSlotCountOf(book);
}

/** 这本书的加成总额度（槽位 × 20%）：极品 60%、上品 40%、下品 20% */
export function bonusBudgetOf(book: TechniqueBonusSource | null | undefined): number {
  return round1(bonusSlotCountOf(book) * TECHNIQUE_ATTR_CAP_PCT);
}

/** 每层加成的数值区间（下限、上限），直接取八品表里的 幅度 */
function bonusRangeOf(book: TechniqueBonusSource | null | undefined): [number, number] {
  return techniqueTierOfBook(book).幅度;
}

/**
 * 由功法名推断「这本功法偏什么」→ 加成主题。
 * 顺序有意义：先判养生/长寿，再判攻伐，再判体修……最后才落到属性默认值。
 */
const THEME_RULES: Array<{ test: RegExp; types: LayerBonusType[] }> = [
  { test: /(长生|养生|驻颜|延寿|龟息|长春|不老|药王|青木|回春|续命|固元)/, types: ['寿命', '血量上限'] },
  { test: /(体|身|金刚|不坏|护体|玄龟|铁布|镇岳|山|盾)/, types: ['血量上限', '防御'] },
  { test: /(风|影|疾|踏云|凌波|身法|轻身|游龙)/, types: ['速度'] },
  { test: /(神|识|念|魂|灵台|观想|寂灭|明镜)/, types: ['神识', '悟性'] },
  { test: /(真元|灵海|聚气|纳灵|吐纳|归元|洗髓)/, types: ['法力上限'] },
  { test: /(剑|刀|枪|锋|刃|杀|斩|雷|火|炎|焰|焚|虹|光|金|战|斗|破)/, types: ['法术威力'] },
];

/** 功法的加成主题：同一次返回的 types 就是这本书每一层都该用的类型集合 */
export function bonusThemeOf(book: TechniqueBonusSource | null | undefined): LayerBonusType[] {
  // 显式主题优先：世界功法库里我们自己造的书，主题是写死的，不该再被书名正则改写
  const explicit = Array.isArray((book as any)?.加成主题)
    ? ((book as any).加成主题 as unknown[])
        .map((t) => LAYER_BONUS_TYPES.find((k) => k === String(t)))
        .filter((t): t is LayerBonusType => !!t)
    : [];
  if (explicit.length) return sanitizeTheme([...new Set(explicit)], book);

  const name = String(book?.名称 ?? '');
  for (const rule of THEME_RULES) {
    if (rule.test.test(name)) return sanitizeTheme(rule.types, book);
  }
  // 名字看不出门道时按属性兜底：有属性的功法默认攻伐（法术威力打自己那一系）
  const els = Array.isArray(book?.属性标签) ? book.属性标签.filter((e) => ELEMENTS.includes(String(e))) : [];
  if (els.length) return ['法术威力'];
  return ['法力上限', '悟性'];
}

/** 通用功法不该出现「金法术威力」这种带属性的主题 */
function sanitizeTheme(types: LayerBonusType[], book: TechniqueBonusSource | null | undefined): LayerBonusType[] {
  const isCommon = (book as any)?.通用 === true;
  if (!isCommon) return types;
  const out = types.filter((t) => !LAYER_BONUS_NEEDS_ELEMENT[t]);
  return out.length ? out : ['法力上限'];
}

/** 归一一条加成：类型必须合法，数值必须为正，单位按类型补默认值 */
export function normalizeBonus(raw: unknown, fallbackElement?: string): LayerBonus | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as any;
  const typeRaw = String(o.类型 ?? o.type ?? '').trim();
  // 容忍「威力」「法术威力+2%」这类写法
  const hit = LAYER_BONUS_TYPES.find((t) => typeRaw.includes(t) || (t === '法术威力' && typeRaw.includes('威力')));
  if (!hit) return null;
  const value = num(o.数值 ?? o.value ?? o.加成, NaN);
  if (!Number.isFinite(value) || value <= 0) return null;
  const bonus: LayerBonus = {
    类型: hit,
    数值: round1(Math.min(50, value)),
    单位: (o.单位 as LayerBonus['单位']) || LAYER_BONUS_UNIT[hit],
  };
  if (LAYER_BONUS_NEEDS_ELEMENT[hit]) {
    const target = String(o.目标 ?? o.element ?? '');
    const el = ELEMENTS.find((e) => target.includes(e)) || (fallbackElement && ELEMENTS.includes(fallbackElement) ? fallbackElement : '');
    if (el) bonus.目标 = el;
  }
  return bonus;
}

/** 一层最多几种加成（按品阶），多写的截掉 */
export function trimBonuses(list: LayerBonus[], max: number): LayerBonus[] {
  return list.slice(0, Math.max(1, Math.min(3, max)));
}

/**
 * 把任意来源的 `加成` 字段归一成 `LayerBonus[]`。
 * 兼容两种写法：
 *   [{类型:'法术威力',目标:'金',数值:2}]
 *   {"法术威力":2}（对象字典，键是类型）
 */
export function normalizeBonuses(raw: unknown, fallbackElement?: string): LayerBonus[] {
  if (!raw) return [];
  const out: LayerBonus[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const b = normalizeBonus(item, fallbackElement);
      if (b) out.push(b);
    }
  } else if (typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const b = normalizeBonus({ 类型: key, 数值: value }, fallbackElement);
      if (b) out.push(b);
    }
  } else if (typeof raw === 'string') {
    // 「金法术威力+2%、法力上限+3%」这种整串写法
    for (const seg of raw.split(/[、,，;；]/)) {
      const m = /([\u4e00-\u9fff]{2,6}?)\s*\+?\s*(\d+(?:\.\d+)?)/.exec(seg);
      if (!m) continue;
      const b = normalizeBonus({ 类型: m[1], 数值: Number(m[2]), 目标: seg }, fallbackElement);
      if (b) out.push(b);
    }
  }
  // 同类型同目标只留一条（取较大值）
  const dedup: LayerBonus[] = [];
  for (const b of out) {
    const key = `${b.类型}|${b.目标 ?? ''}`;
    const i = dedup.findIndex((x) => `${x.类型}|${x.目标 ?? ''}` === key);
    if (i < 0) dedup.push(b);
    else if (b.数值 > dedup[i].数值) dedup[i] = b;
  }
  return dedup;
}

/**
 * 总层数（含修满才进的大成层，2~10）。本模块自己的兜底，不依赖 techniqueLayers，避免循环 import。
 */
function totalLayerNodesOf(book: TechniqueBonusSource | null | undefined): number {
  const explicit = num((book as any)?.总层数, 0);
  if (explicit > 0) return Math.max(2, Math.min(10, Math.floor(explicit)));
  const list = (book as any)?.层级;
  // 数据里只有 N-1 条层级，总层数比它多一（大成）
  if (Array.isArray(list) && list.length) return Math.max(2, Math.min(10, list.length + 1));
  return 4;
}

/** **数据层数** = 总层数 - 1：`层级[]` 里真实写了几条（写回存档时只能用这个数） */
function layerCountOf(book: TechniqueBonusSource | null | undefined): number {
  return Math.max(1, totalLayerNodesOf(book) - 1);
}

/**
 * 层级节点数 = 总层数（含大成层）。
 *
 * 加成按这 N 份摊（第一层 30%、其余平分 70%），
 * 所以归一化与累计都必须覆盖到大成那一层，否则那一份永远发不出去。
 */
function nodeCountOf(book: TechniqueBonusSource | null | undefined): number {
  return totalLayerNodesOf(book);
}

/**
 * 兜底生成一本功法「应有的」每层加成。
 * 只在原数据缺失/非法时使用：主题由书名推断，数值按品阶递增。
 */
export function synthesizeBonuses(
  book: TechniqueBonusSource | null | undefined,
): Array<{ 层: number; 加成: LayerBonus[] }> {
  const total = layerCountOf(book);
  const theme = bonusThemeOf(book);
  const perLayer = Math.min(bonusCountPerLayer(book), theme.length || 1);
  const [lo, hi] = bonusRangeOf(book);
  const els = Array.isArray(book?.属性标签) ? book.属性标签.filter((e) => ELEMENTS.includes(String(e))) : [];
  const element = els[0];

  const out: Array<{ 层: number; 加成: LayerBonus[] }> = [];
  for (let layer = 1; layer <= total; layer += 1) {
    const ratio = total <= 1 ? 1 : (layer - 1) / (total - 1); // 0 → 1，越往上越强
    const 加成: LayerBonus[] = [];
    for (let i = 0; i < perLayer; i += 1) {
      const type = theme[i % theme.length];
      const value = lo + (hi - lo) * ratio;
      const bonus: LayerBonus = {
        类型: type,
        数值: round1(Number.isFinite(value) ? value : lo),
        单位: LAYER_BONUS_UNIT[type],
      };
      if (LAYER_BONUS_NEEDS_ELEMENT[type] && element) bonus.目标 = element;
      加成.push(bonus);
    }
    out.push({ 层: layer, 加成 });
  }
  // [R52] 兜底生成也要守 20% 额度，否则「按品阶递增」会一路涨到 40%+
  const clamped = clampCumulativeLayers(out.map((x) => x.加成));
  return out.map((x, i) => ({ 层: x.层, 加成: clamped[i] ?? [] }));
}

/**
 * 把一本书的层级加成整体归一化（存档修复用）。
 *
 * 归一化依次做四件事。
 * 第一件，每层的 加成 收成合法 LayerBonus，并按品阶截断（下品 1 / 中品上品 2 / 极品 3）。
 * 第二件，属性样数封顶：整本最多用 槽位 种属性，取书里第一次出现的那几种，多出来的
 * 类型丢掉。早期按全书统一主题过滤，但顶级功法本就该有三样不同的属性，例如法力上限、
 * 防御与神识，按主题过滤会把它们削成一样，后来才改成只看出现顺序。
 * 第三件，每样属性的累计额度由 clampCumulativeLayers 夹到 20%（含基础层）。
 * 第四件，某层一条都没有时按主题补一条，不能让某一层空着。
 *
 * 返回的是「层号 → 加成」，交给调用方写回 `层级[i].加成`（不直接改入参，方便测试）。
 */
export function normalizeBookBonuses(
  book: TechniqueBonusSource | null | undefined,
): Map<number, LayerBonus[]> {
  const total = nodeCountOf(book);
  const theme = bonusThemeOf(book);
  const max = Math.min(3, bonusSlotCountOf(book));
  const els = Array.isArray(book?.属性标签) ? book.属性标签.filter((e) => ELEMENTS.includes(String(e))) : [];
  const element = els[0];
  const rawLayers = Array.isArray((book as any)?.层级) ? ((book as any).层级 as any[]) : [];
  const [lo] = bonusRangeOf(book);

  // 第一遍：把每层解析出来，同时按「第一次出现」的顺序记下这本书实际用了哪几样属性
  const parsedLayers: LayerBonus[][] = [];
  const seen: LayerBonusType[] = [];
  for (let layer = 1; layer <= total; layer += 1) {
    const hit = rawLayers.find((l) => num(l?.层, 0) === layer) || rawLayers[layer - 1];
    const parsed = normalizeBonuses((hit as any)?.加成, element);
    parsedLayers.push(parsed);
    for (const b of parsed) {
      if (!seen.includes(b.类型)) seen.push(b.类型);
    }
  }

  /**
   * 要不要给空层补一条？
   *   · 书里一条属性加成都读不出来、但**写了修炼速度** → 这是「只加修炼速度」的专精书
   *     （R52 明确允许：把额度全压在速度上，属性加成自然就弱），**不能凭空补**；
   *   · 书里一条加成都没有、也没有速度 → 老存档/残缺数据，按主题补上更友好。
   */
  const hasSpeed = ((book as any)?.层级 ?? []).some?.((l: any) => num(l?.修炼速度加成, 0) > 0);
  const fillEmpty = seen.length > 0 || !hasSpeed;

  // 书里一样都读不出来时，退回按主题推断；否则只认书里真实用到的前 `槽位` 种
  const allowed = (seen.length ? seen : theme).slice(0, max);

  const out = new Map<number, LayerBonus[]>();
  for (let layer = 1; layer <= total; layer += 1) {
    const kept: LayerBonus[] = [];
    for (const b of parsedLayers[layer - 1]) {
      if (!allowed.includes(b.类型)) continue;
      // 法术威力以外的类型没有目标，清掉目标字段；单位一律按类型重置（防止「寿命 12%」）
      const fixed: LayerBonus = { 类型: b.类型, 数值: b.数值, 单位: LAYER_BONUS_UNIT[b.类型] };
      if (LAYER_BONUS_NEEDS_ELEMENT[b.类型]) {
        const el = b.目标 && ELEMENTS.includes(b.目标) ? b.目标 : element;
        if (el) fixed.目标 = el;
      }
      kept.push(fixed);
    }

    // 最后一层是「大成」：数据里本来就没有它，不能凭空补一条——
    // 它的份额由 redistributeFirstLayerHeavy 从总量里分过来，补了反而把总量抬高。
    if (!kept.length && fillEmpty && layer < total) {
      // 这层没有可用加成 → 按本书第一样属性补一条（数值走该品阶的下限）
      const type = allowed[0] ?? theme[0];
      const filler: LayerBonus = { 类型: type, 数值: round1(lo), 单位: LAYER_BONUS_UNIT[type] };
      if (LAYER_BONUS_NEEDS_ELEMENT[type] && element) filler.目标 = element;
      kept.push(filler);
    }
    out.set(layer, trimBonuses(kept, max));
  }
  // [R52] 归一之后还要过一遍额度：逐层累加，每样属性顶到 20% 就不再涨，
  // 否则页面上的逐层 chip 加起来会是 27%、而计算器只按 20% 算，两处对不上。
  const layerNos = [...out.keys()].sort((a, b) => a - b);
  const clamped = clampCumulativeLayers(layerNos.map((n) => out.get(n) ?? []));
  const capped = new Map<number, LayerBonus[]>();
  layerNos.forEach((n, i) => capped.set(n, clamped[i] ?? []));
  return redistributeFirstLayerHeavy(capped, layerNos);
}

/**
 * 【R56】把每一样属性的总量重排成「第一层 30%、其余各层平分 70%」。
 *
 * 为什么要重排而不是照抄模型写的逐层数值：
 *   模型经常把每一层都写成一样（各层都 +2%），页面看下来毫无层次；
 *   而玩家口径是「第 1 层是根基、吃掉三成，后面各层平分剩下的七成」。
 *   重排只改**分布**，不改**总量**，所以额度上限（每样 20%）仍然成立。
 *
 * 份数是 总层数（含大成层）：4 层书 → 6 / 4.6 / 4.6 / 4.8（总量 20% 时）。
 * 两层书是 6 / 14（总量分给第 1 层与大成层两份）。
 */
function redistributeFirstLayerHeavy(
  table: Map<number, LayerBonus[]>,
  layerNos: number[],
): Map<number, LayerBonus[]> {
  const n = layerNos.length;
  if (!n) return table;
  // 先按「类型 + 目标」汇总全书总量，并留一条原型（样式/单位/目标照它写）
  const totals = new Map<string, { proto: LayerBonus; sum: number }>();
  for (const no of layerNos) {
    for (const b of table.get(no) ?? []) {
      const key = `${b.类型}|${b.目标 ?? ''}`;
      const hit = totals.get(key);
      if (hit) hit.sum = round1(hit.sum + b.数值);
      else totals.set(key, { proto: b, sum: b.数值 });
    }
  }
  const out = new Map<number, LayerBonus[]>();
  for (const no of layerNos) out.set(no, []);
  for (const { proto, sum } of totals.values()) {
    const curve = firstLayerHeavyCurve(sum, n);
    layerNos.forEach((no, i) => {
      const v = curve[i] ?? 0;
      if (v > 0) out.get(no)!.push({ ...proto, 数值: v });
    });
  }
  return out;
}

/** 某条加成的展示文案：「金法术威力 +5%」「寿命 +12 年」 */
export function bonusText(bonus: LayerBonus): string {
  const sign = bonus.数值 >= 0 ? '+' : '';
  const unit = bonus.单位 || LAYER_BONUS_UNIT[bonus.类型];
  const head = bonus.类型 === '法术威力' && bonus.目标 ? `${bonus.目标}法术威力` : bonus.类型;
  const gap = unit === '%' ? '' : ' ';
  return `${head} ${sign}${bonus.数值}${gap}${unit}`;
}

/**
 * 【R52】按「类型 + 目标」逐层累加，并把**每样属性的累计值**夹到 20%。
 *
 * 入参是「每层的加成数组」，返回同样形状、但**已经削过**的每层数组：
 * 某层若要加的量会让累计超过额度，只保留「还能加的那部分」，再往上直接略过。
 * 这样 9 层 × 每层 +3% 的书，页面上逐层看到的合计不会超过 20%，
 * 计算器里拿到的也是同一份数，不会出现「页面 27%、实际按 20% 算」。
 */
export function clampCumulativeLayers(perLayer: LayerBonus[][]): LayerBonus[][] {
  const running = new Map<string, number>();
  return perLayer.map((list) => {
    const out: LayerBonus[] = [];
    for (const b of list) {
      const key = `${b.类型}|${b.目标 ?? ''}`;
      const cap = attrCapOf(b.类型);
      const already = running.get(key) ?? 0;
      if (already >= cap) continue;
      const allow = round1(Math.min(b.数值, cap - already));
      if (!(allow > 0)) continue;
      running.set(key, round1(already + allow));
      out.push({ ...b, 数值: allow });
    }
    return out;
  });
}

/**
 * 修到第 `layer` 层时累计生效的加成（按「类型 + 目标」求和，并受 20% 额度约束）。
 * 这是功法实际给玩家的东西，页面与 AI 状态都用它，别各算一套。
 */
export function bonusesAtLayer(
  book: TechniqueBonusSource | null | undefined,
  layer: number,
): LayerBonus[] {
  const cap = Math.max(1, Math.min(nodeCountOf(book), Math.floor(num(layer, 1)) || 1));
  // [R56] 直接读归一后的那张表，保证「页面显示」与「实际结算」是同一份数
  // （旧实现自己再摊一遍原始逐层值，会和页面的 30/70 曲线对不上）。
  const table = normalizeBookBonuses(book);
  const sum = new Map<string, LayerBonus>();
  for (let i = 1; i <= cap; i += 1) {
    for (const b of table.get(i) ?? []) {
      const key = `${b.类型}|${b.目标 ?? ''}`;
      const prev = sum.get(key);
      if (prev) prev.数值 = round1(prev.数值 + b.数值);
      else sum.set(key, { ...b });
    }
  }
  return [...sum.values()];
}

/** 累计加成的展示文案数组（页面上直接 v-for） */
export function bonusLinesAtLayer(book: TechniqueBonusSource | null | undefined, layer: number): string[] {
  return bonusesAtLayer(book, layer).map(bonusText);
}

/**
 * 把「大成层」那一份并回最后一层，用于**写回存档**。
 *
 * 数据层只有 N-1 条 `层级[]`，而加成是按 N 份摊的（多出的是修满才进的大成）。
 * 写回时若直接把第 N 份丢掉，总量就会少一截；下次读档再按 N 份重排，
 * 又少一截 —— 反复读档后一本 20% 的书会慢慢缩水。所以这里把大成那份
 * 合并进第 N-1 层：**总量守恒，分布仍是 30/70 重排的结果**。
 */
export function mergeCapstoneIntoLastLayer(
  table: Map<number, LayerBonus[]>,
  dataLayers: number,
): Map<number, LayerBonus[]> {
  // dataLayers = 总层数 - 1（1~9）；表里第 dataLayers+1 份是「大成」那一份
  const n = Math.max(1, Math.min(9, Math.floor(num(dataLayers, 3)) || 3));
  const out = new Map<number, LayerBonus[]>();
  for (let i = 1; i <= n; i += 1) out.set(i, [...(table.get(i) ?? [])]);
  const capstone = table.get(n + 1) ?? [];
  if (capstone.length) {
    const last = out.get(n) ?? [];
    for (const b of capstone) {
      const key = `${b.类型}|${b.目标 ?? ''}`;
      const hit = last.find((x) => `${x.类型}|${x.目标 ?? ''}` === key);
      if (hit) hit.数值 = round1(hit.数值 + b.数值);
      else last.push({ ...b });
    }
    out.set(n, last);
  }
  return out;
}
