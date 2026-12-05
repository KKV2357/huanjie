/**
 * 功法每层加成的落地计算。
 *
 * 把「在修的功法 × 修到第几层」折算成一组加成，供角色面板、AI 状态摘要取用，不改存档。
 * 读时算而不是写时叠加：层数会涨、主修会换，写进存档再回滚就算错。
 *
 * 加成落点：
 *   血量上限 → 血量.上限｜法力上限 → 法力.上限｜神识 → 神识.上限｜寿命 → 寿命.上限
 *   防御 → 体魄（先天点数 × 百分比）｜速度 → 身法（先天点数 × 百分比）
 *   悟性 → 悟性（直接加点）｜法术威力 → 没有伤害公式，只汇总成文字给叙事用
 */

import {
  LAYER_BONUS_UNIT,
  TECHNIQUE_ATTR_CAP_PCT,
  attrCapOf,
  bonusBudgetOf,
  bonusSlotCountOf,
  bonusesAtLayer,
  techniqueTierOfBook,
} from '@/engine/rules/technique/techniqueBonus';
import { techniqueTierText, type TechniqueTierKey } from '@/shared/data/techniqueTiers';
import { currentLayerOf, speedBonusAtLayer, totalLayersOf } from '@/engine/rules/technique/techniqueLayers';
import { techniquePointersOf } from '@/engine/rules/technique/techniqueLearning';

/**
 * 一本书的属性槽位占用。极品功法 3 个槽、每槽 20%，共 60%；只吃修炼速度的书占 1 个槽。
 */
export interface TechniqueAttrUse {
  名称: string;
  累计: number;
  上限: number;
  单位: '%' | '年' | '点';
  已满: boolean;
}

export interface TechniqueSlotUsage {
  项: TechniqueAttrUse[];
  已用槽位: number;
  槽位: number;
  /** 已占用额度（每样按 累计 ÷ 上限 × 20 折算，加起来 0 ~ 槽位×20） */
  已占额度: number;
  总额度: number;
  /** 品级（常见…神话，与物品同一套），由层数决定 */
  品级: TechniqueTierKey;
  /** 该品级能修到的境界，如「金丹」 */
  境界: string;
  /** 「精良 · 可修至金丹」这句可直接展示 */
  品级文案: string;
}

/** 满层（或指定层）时的槽位占用；书名没有加成时返回空项 */
export function techniqueSlotUsageOf(
  book: any,
  layer?: number,
): TechniqueSlotUsage {
  // 「满层」= 总层数那一层（大成）：那里的加成才是这本书的全部本事
  const total = totalLayersOf(book);
  const at = Math.max(1, Math.min(total, Math.floor(Number(layer) || total)));
  const 项: TechniqueAttrUse[] = [];

  // 修炼速度单列：它存在 层级[].修炼速度加成，不在 加成 数组里
  const speed = Math.min(TECHNIQUE_ATTR_CAP_PCT, speedBonusAtLayer(book, at));
  if (speed > 0) {
    项.push({ 名称: '修炼速度', 累计: Math.round(speed * 10) / 10, 上限: TECHNIQUE_ATTR_CAP_PCT, 单位: '%', 已满: speed >= TECHNIQUE_ATTR_CAP_PCT });
  }

  for (const b of bonusesAtLayer(book, at)) {
    const cap = attrCapOf(b.类型);
    const value = Math.round(Number(b.数值) * 10) / 10;
    if (!(value > 0)) continue;
    项.push({
      名称: b.类型 === '法术威力' && b.目标 ? `${b.目标}法术威力` : b.类型,
      累计: value,
      上限: cap,
      单位: (b.单位 as TechniqueAttrUse['单位']) || LAYER_BONUS_UNIT[b.类型],
      已满: value >= cap,
    });
  }

  const 已占额度 = Math.round(
    项.reduce((sum, x) => sum + (x.上限 > 0 ? Math.min(20, (x.累计 / x.上限) * 20) : 0), 0) * 10,
  ) / 10;

  const tier = techniqueTierOfBook(book);
  const 槽位 = bonusSlotCountOf(book);

  return {
    项,
    已用槽位: 项.length,
    槽位,
    已占额度,
    总额度: bonusBudgetOf(book),
    品级: tier.key,
    境界: tier.境界,
    品级文案: techniqueTierText(tier),
  };
}

/**
 * 槽位占用的一句话：「精良 · 属性 1/2 项 · 额度 20/40%」
 * 品级放最前，因为它比占了几项更影响取舍。功法页横幅已有品级 chip，那里传 withTier:false。
 */
export function slotUsageText(
  usage: TechniqueSlotUsage | null | undefined,
  opts?: { withTier?: boolean },
): string {
  if (!usage) return '这本书没有属性加成';
  const withTier = opts?.withTier !== false;
  const tier = withTier && usage.品级文案 ? `${usage.品级文案} · ` : '';
  if (!usage.已用槽位) return `${tier}没有属性加成`;
  const head = `属性 ${usage.已用槽位}/${usage.槽位} 项`;
  const tail = `额度 ${usage.已占额度}/${usage.总额度}%`;
  return `${tier}${head} · ${tail}`;
}

/** 一本书一条，逐层累加后的总加成 */
export interface TechniqueLayerTotals {
  血量上限Pct: number;
  法力上限Pct: number;
  防御Pct: number;
  速度Pct: number;
  神识Pct: number;
  寿命年: number;
  悟性点: number;
  /** 「法术威力」按目标属性分开累计；目标缺省表示全属性 */
  法术威力: Array<{ 目标: string; 数值: number }>;
  /** 参与计算的功法名（文案用，不去重） */
  来源: string[];
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const round1 = (n: number): number => Math.round(n * 10) / 10;

export function emptyTechniqueTotals(): TechniqueLayerTotals {
  return {
    血量上限Pct: 0,
    法力上限Pct: 0,
    防御Pct: 0,
    速度Pct: 0,
    神识Pct: 0,
    寿命年: 0,
    悟性点: 0,
    法术威力: [],
    来源: [],
  };
}

/**
 * 此刻「正在起作用」的功法：主修 / 辅修 / 当前功法 / 已装备。
 * 只是躺在背包里没学的书不参与（与法术登记同一条口径，见 techniqueLearning）。
 */
export function activeTechniqueBooks(saveData: any): Array<{ id: string; book: any }> {
  const bag = saveData?.角色?.背包?.物品;
  if (!bag || typeof bag !== 'object') return [];
  const pointers = techniquePointersOf(saveData);
  const inUse = new Set<string>(
    [pointers.mainId, pointers.primaryId, ...pointers.minorIds].filter(Boolean),
  );
  const out: Array<{ id: string; book: any }> = [];
  for (const [id, book] of Object.entries(bag as Record<string, any>)) {
    if (!book || typeof book !== 'object') continue;
    if (book.类型 !== '功法') continue;
    if (inUse.has(id) || book.已装备 === true) out.push({ id, book });
  }
  return out;
}

/**
 * 汇总当前全部在修功法的累计加成。
 * 层数用 `currentLayerOf`（显式 当前层 优先，其次按经验值/进度推导；境界不参与夹取）。
 */
export function techniqueLayerTotals(saveData: any): TechniqueLayerTotals {
  const totals = emptyTechniqueTotals();
  const realm = saveData?.角色?.属性?.境界?.名称 ?? saveData?.角色?.境界?.名称 ?? '';
  const powerMap = new Map<string, number>();

  for (const { book } of activeTechniqueBooks(saveData)) {
    const layer = currentLayerOf(book, realm);
    if (layer <= 0) continue;
    const name = String(book?.名称 ?? '').trim();
    if (name) totals.来源.push(name);

    for (const bonus of bonusesAtLayer(book, layer)) {
      const value = num(bonus.数值);
      if (!(value > 0)) continue;
      // 旧存档里的类型名（气血上限 / 法力总量）继续认，新写法优先
      switch (String(bonus.类型)) {
        case '法术威力': {
          const key = String(bonus.目标 ?? '').trim() || '全部';
          powerMap.set(key, round1((powerMap.get(key) ?? 0) + value));
          break;
        }
        case '法力总量': totals.法力上限Pct = round1(totals.法力上限Pct + value); break;
        case '血量上限':
        case '气血上限': totals.血量上限Pct = round1(totals.血量上限Pct + value); break;
        case '防御': totals.防御Pct = round1(totals.防御Pct + value); break;
        case '速度': totals.速度Pct = round1(totals.速度Pct + value); break;
        case '神识': totals.神识Pct = round1(totals.神识Pct + value); break;
        case '寿命': totals.寿命年 = round1(totals.寿命年 + value); break;
        case '悟性': totals.悟性点 = round1(totals.悟性点 + value); break;
        default: break;
      }
    }
  }

  totals.法术威力 = [...powerMap.entries()]
    .map(([目标, 数值]) => ({ 目标, 数值 }))
    .sort((a, b) => b.数值 - a.数值);
  return totals;
}

/** 有没有任何一条加成（用于省掉「功法加成：无」这种废话） */
export function hasAnyTechniqueBonus(totals: TechniqueLayerTotals | null | undefined): boolean {
  if (!totals) return false;
  return (
    totals.血量上限Pct > 0 || totals.法力上限Pct > 0 || totals.防御Pct > 0 ||
    totals.速度Pct > 0 || totals.神识Pct > 0 || totals.寿命年 > 0 ||
    totals.悟性点 > 0 || totals.法术威力.length > 0
  );
}

/** 展示/提示词用的一行行文案 */
export function techniqueBonusLines(totals: TechniqueLayerTotals | null | undefined): string[] {
  if (!hasAnyTechniqueBonus(totals)) return [];
  const t = totals!;
  const lines: string[] = [];
  for (const p of t.法术威力) {
    lines.push(p.目标 === '全部' ? `法术威力 +${p.数值}%` : `${p.目标}法术威力 +${p.数值}%`);
  }
  if (t.法力上限Pct > 0) lines.push(`法力上限 +${t.法力上限Pct}%`);
  if (t.血量上限Pct > 0) lines.push(`血量上限 +${t.血量上限Pct}%`);
  if (t.防御Pct > 0) lines.push(`防御 +${t.防御Pct}%`);
  if (t.速度Pct > 0) lines.push(`速度 +${t.速度Pct}%`);
  if (t.神识Pct > 0) lines.push(`神识 +${t.神识Pct}%`);
  if (t.寿命年 > 0) lines.push(`寿命 +${t.寿命年} 年`);
  if (t.悟性点 > 0) lines.push(`悟性 +${t.悟性点} 点`);
  return lines;
}

/**
 * 把百分比上限类加成落到属性上。只提上限，当前值保持原样并夹进新上限，
 * 这样升一层不会瞬间回满血。
 */
export function applyTechniqueVitals<T extends Record<string, any>>(
  attributes: T,
  totals: TechniqueLayerTotals | null | undefined,
): T {
  if (!attributes || typeof attributes !== 'object') return attributes;
  if (!totals || !hasAnyTechniqueBonus(totals)) return attributes;

  const out: Record<string, any> = { ...attributes };

  const scaleNode = (node: unknown, pct: number) => {
    if (!pct || !node || typeof node !== 'object') return node;
    const max = num((node as any).上限);
    if (!(max > 0)) return node;
    const nextMax = Math.max(1, Math.round(max * (1 + pct / 100)));
    const cur = (node as any).当前;
    const next: Record<string, any> = { ...(node as any), 上限: nextMax };
    if (Number.isFinite(Number(cur))) next.当前 = Math.min(Number(cur), nextMax);
    return next;
  };

  out.血量 = scaleNode(attributes.血量 ?? (attributes as any).气血, totals.血量上限Pct);
  out.法力 = scaleNode(attributes.法力 ?? (attributes as any).灵气, totals.法力上限Pct);
  out.神识 = scaleNode(attributes.神识, totals.神识Pct);

  if (totals.寿命年 > 0) {
    const life = attributes.寿命;
    if (life && typeof life === 'object') {
      const max = num(life.上限);
      out.寿命 = { ...life, ...(max > 0 ? { 上限: Math.round(max + totals.寿命年) } : {}) };
    }
    // 兼容只写 寿元上限 的旧结构
    if (typeof (attributes as any).寿元上限 === 'number') {
      out.寿元上限 = Math.round(num((attributes as any).寿元上限) + totals.寿命年);
    }
  }

  return out as T;
}

/**
 * 把百分比加成折成先天八司点数：百分比 × 先天点数，这样「防御 +6%」在不同角色身上
 * 分量不同。悟性本来就用点，直接相加。
 */
export function techniqueFateBonuses(
  totals: TechniqueLayerTotals | null | undefined,
  baseFate: Record<string, any> | null | undefined,
): { 体魄: number; 身法: number; 悟性: number } {
  const base = baseFate && typeof baseFate === 'object' ? baseFate : {};
  const 体魄 = num((base as any).体魄);
  const 身法 = num((base as any).身法);
  if (!totals) return { 体魄: 0, 身法: 0, 悟性: 0 };
  return {
    体魄: Math.round((体魄 * totals.防御Pct) / 100),
    身法: Math.round((身法 * totals.速度Pct) / 100),
    悟性: Math.round(totals.悟性点),
  };
}
