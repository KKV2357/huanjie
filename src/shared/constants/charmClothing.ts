/**
 * 服饰道具对魅力的加成。
 *
 * 两条路径互斥：
 *   外套加算，范围 -1.0 ~ +1.0。寒酸会扣分（破衣烂衫 -1.0、沾泥旧衣 -0.6、不合身短打 -0.3），
 *   体面才加（皮夹克 +0.5、豪华礼服 +0.8、皇帝服装 +0.9、天帝仙后 +1.0）。
 *   内衣乘算，范围 ±10%。黑丝蕾丝 +5%、黑丝连裤袜 +7%，破洞起球的照样扣分。
 * 身上有外套类魅力道具就不计内衣，两样都穿时以外套为准。
 *
 * 单开字段是因为服装加成带小数，而八司那条管线是整数且会写进存档，
 * 混在一起会双重计入，也会把 ±0.5 抹掉。所以走 装备增幅.魅力加算 / 魅力乘算，
 * 由 computeCharmClothingBonus 现算，不落库。
 *
 * 八司与派生点数展示一律截断取整（fateDisplayInt），魅力 12.749 显示 12；
 * 判定与提示词里仍用带小数的真值。
 */

import {
  CHARM_BASE_AVERAGE, CHARM_MAX, charmAtRealm,
} from '@/shared/constants/realmProgression';
import { bonusBlocksOf, EQUIP_CHARM_TRINKET_CAP, normalizeSlotKey } from '@/shared/constants/equipmentSlots';

/** 服饰部位的两大类 */
export type CharmClothKind = '外套' | '内衣';
export const CHARM_CLOTH_KINDS: readonly CharmClothKind[] = ['外套', '内衣'] as const;

/** 外套类加算的上下限：一件外套最多值 ±1 点魅力 */
export const CHARM_OUTER_CAP = 1;
/** 内衣类乘算的上下限：合计最多 ±10% */
export const CHARM_INNER_CAP = 0.1;

/**
 * 部位 / 名称里出现这些词，就归到哪一类。
 * 内衣的词更specific，判定时先扫内衣再扫外套（「黑丝连裤袜」不会被「长」字误判成外套）。
 */
const KIND_WORDS: Record<CharmClothKind, string[]> = {
  内衣: ['内衣', '内衬', '内裳', '亵衣', '肚兜', '抹胸', '吊带', '丝袜', '裤袜', '连裤袜', '内裤', '衬裙', '贴身'],
  外套: [
    '外套', '外衣', '外袍', '外裳', '外搭', '大衣', '长袍', '罩袍', '披风', '斗篷', '大氅', '氅',
    '礼服', '华服', '朝服', '法袍', '道袍', '锦袍', '长衫', '夹克', '风衣', '长裙', '罗裙',
    '麻衣', '布衣', '短打', '旧衣', '破衣', '蓑衣',
  ],
};

/** 外套类参考值（用户给定，-1.0 ~ +1.0，量级刻意小；穿得差会掉魅力） */
export const CHARM_OUTER_REFERENCES: ReadonlyArray<{ 名称: string; 加成: number }> = [
  { 名称: '破烂不堪的麻衣', 加成: -1.0 },
  { 名称: '沾满污泥、打满补丁的旧衣', 加成: -0.6 },
  { 名称: '不合身的粗布短打', 加成: -0.3 },
  { 名称: '皮夹克', 加成: 0.5 },
  { 名称: '豪华礼服', 加成: 0.8 },
  { 名称: '花纹繁复、精美的皇帝服装', 加成: 0.9 },
  { 名称: '精美的天帝、仙后服装', 加成: 1.0 },
];

/** 内衣类参考值（乘算，用户给定；与外套一样可正可负 —— 粗劣破旧的是负的） */
export const CHARM_INNER_REFERENCES: ReadonlyArray<{ 名称: string; 加成: number }> = [
  { 名称: '粗劣破洞的蕾丝内衣', 加成: -0.07 },
  { 名称: '起了球的旧丝袜', 加成: -0.05 },
  { 名称: '黑丝镂空蕾丝内衣', 加成: 0.05 },
  { 名称: '黑丝连裤袜', 加成: 0.07 },
];

/** 一句话口径，提示词与界面共用 */
export const CHARM_CLOTHING_RULE =
  '外套类加算、范围-1.0~+1.0(破衣烂衫会拉低魅力:-1.0/-0.6/-0.3;体面才加:+0.5皮夹克/+0.8豪华礼服/+0.9精美皇帝服装/+1.0天帝仙后服装)，' +
  '内衣类乘算、范围-10%~+10%(黑丝镂空蕾丝内衣+5%/黑丝连裤袜+7%，粗劣破旧的-5%/-7%)；' +
  '两类互斥：计了外套就不再计内衣';

/**
 * 装备槽位 → 服饰类别。外套格与上身/下身的「外」是外套类，「内」是内衣类，
 * 其余部位（头部、足部、手、指、装备栏）不属于这两类，走饰品的魅力加算。
 */
const SLOT_TO_KIND: Record<string, CharmClothKind> = {
  外套: '外套',
  上身外: '外套',
  下身外: '外套',
  上身内: '内衣',
  下身内: '内衣',
};

/** 把 `部位` 或名称认成「外套 / 内衣」；认不出返回空串 */
export function charmClothKindOf(item: unknown): CharmClothKind | '' {
  if (!item || typeof item !== 'object') return '';
  const row = item as Record<string, any>;
  const explicitSlot = Array.isArray(row.装备部位) ? row.装备部位[0] : row.装备部位;
  for (const raw of [row.部位, explicitSlot]) {
    const key = String(raw ?? '').replace(/[（）()·・\s]/g, '').trim();
    if (key && SLOT_TO_KIND[key]) return SLOT_TO_KIND[key];
  }
  const slot = String(row.部位 ?? row.装备部位 ?? '').trim();
  for (const kind of CHARM_CLOTH_KINDS) {
    if (slot === kind) return kind;
    // 「外套·上身」这类写法
    if (slot && KIND_WORDS[kind].some((w) => slot.includes(w))) return kind;
  }
  const name = String(row.名称 ?? '');
  for (const kind of CHARM_CLOTH_KINDS) {
    if (KIND_WORDS[kind].some((w) => name.includes(w))) return kind;
  }
  return '';
}

/** 一件装备给出多少「外套加算」点数（可正可负，含 0；三块增幅里先写先用） */
function outerAddOf(item: Record<string, any>): number {
  // 默认行头（系统给 NPC 补的那三件）不算魅力
  if (item.默认填充 === true) return 0;
  for (const bonus of bonusBlocksOf(item)) {
    const direct = Number(bonus.魅力加算);
    if (Number.isFinite(direct) && direct !== 0) {
      return Math.max(-CHARM_OUTER_CAP, Math.min(CHARM_OUTER_CAP, direct));
    }
    // 兼容 AI 直接写在后天八司.魅力 上的写法（小数加算也认）
    const fate = Number(bonus.后天八司?.魅力);
    if (Number.isFinite(fate) && fate !== 0) {
      return Math.max(-CHARM_OUTER_CAP, Math.min(CHARM_OUTER_CAP, fate));
    }
  }
  return 0;
}

/** 一件装备给出多少「内衣乘算」比例（0.05 = +5%；写 5 也按 5% 处理；允许为负） */
function innerPctOf(item: Record<string, any>): number {
  if (item.默认填充 === true) return 0;
  for (const bonus of bonusBlocksOf(item)) {
    let pct = Number(bonus.魅力乘算);
    if (!Number.isFinite(pct) || pct === 0) {
      // 老写法：后天八司.魅力 当比例用时只认小数（0.05），整数点数属于加算口径，这里不认
      const fate = Number(bonus.后天八司?.魅力);
      pct = Number.isFinite(fate) && Math.abs(fate) <= 1 ? fate : 0;
    }
    if (Number.isFinite(pct) && pct !== 0) return Math.abs(pct) > 1 ? pct / 100 : pct;
  }
  return 0;
}

export interface CharmClothingBonus {
  /** 外套类累计加算点数（-1.0 ~ +1.0，负数表示掉魅力） */
  加算: number;
  /** 内衣类累计乘算比例（0.05 = +5%） */
  乘算: number;
  /** 实际生效的是哪一类（互斥）；空串 = 身上没有服饰类魅力道具 */
  来源: '' | CharmClothKind;
  /** 明细文案，界面「作用」列与提示词直接用 */
  明细: string[];
  /** 被互斥掉的那一类（有值说明「穿着但没算」），便于界面提示 */
  被忽略: '' | CharmClothKind;
}

const EMPTY_CHARM_CLOTHING: CharmClothingBonus = {
  加算: 0, 乘算: 0, 来源: '', 明细: [], 被忽略: '',
};

/**
 * 从装备栏里收集身上的物品与所在格，按物品ID 去重。
 *
 * 只认槽位：背包里的 `已装备` 标记会和槽位脱节（换装只改槽、AI 直接改槽都会），
 * 拿它兜底会把脱下来的外套继续算魅力。带上格子是为了后面判服饰类别 ——
 * 名字认不出的东西，只要塞在 外套/上身外 这几格里，照样按服饰算。
 */
function wornEntries(equipment: unknown, inventory: unknown): Array<{ item: Record<string, any>; slot: string }> {
  const bag = (inventory ?? {}) as Record<string, any>;
  const pool = (bag.物品 ?? {}) as Record<string, any>;
  const out: Array<{ item: Record<string, any>; slot: string }> = [];
  const seen = new Set<string>();

  const slots = (equipment ?? {}) as Record<string, any>;
  for (const [slotKey, value] of Object.entries(slots)) {
    const id = typeof value === 'string'
      ? value.trim()
      : value && typeof value === 'object'
        ? String((value as Record<string, any>).物品ID ?? '').trim()
        : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = pool[id];
    if (!item || typeof item !== 'object') continue;
    out.push({ item, slot: normalizeSlotKey(slotKey) });
  }

  return out;
}

/**
 * 结算身上的服饰类魅力加成。**外套优先、内衣让位**（互斥）。
 * - 外套合计封顶 ±1 点（一件外套穿不出更多花样）
 * - 内衣合计封顶 ±10%
 * - 外套给了非 0 加算（哪怕是负数）就不再计内衣
 * - 只认「装备」类型；同一件物品只算一次（数量不参与乘算）
 */
export function computeCharmClothingBonus(
  equipment: unknown,
  inventory: unknown,
): CharmClothingBonus {
  const items = wornEntries(equipment, inventory);
  let 加算 = 0;
  let 乘算 = 0;
  const outerDetail: string[] = [];
  const innerDetail: string[] = [];

  for (const { item, slot } of items) {
    if (item.类型 !== '装备') continue;
    // 先看名字和 部位，认不出来再看它塞在哪一格
    const kind = charmClothKindOf(item) || (SLOT_TO_KIND[slot] ?? '');
    if (!kind) continue;
    const name = String(item.名称 ?? '服饰');
    if (kind === '外套') {
      const add = outerAddOf(item);
      if (add !== 0) {
        加算 += add;
        outerDetail.push(`${name} ${add > 0 ? '+' : ''}${Math.round(add * 100) / 100}`);
      }
    } else {
      const pct = innerPctOf(item);
      if (pct !== 0) {
        乘算 += pct;
        innerDetail.push(`${name} ${pct > 0 ? '+' : ''}${Math.round(pct * 1000) / 10}%`);
      }
    }
  }

  const clamped = Math.max(-CHARM_OUTER_CAP, Math.min(CHARM_OUTER_CAP, 加算));
  if (outerDetail.length && clamped !== 0) {
    return {
      加算: Math.round(clamped * 1000) / 1000,
      乘算: 0,
      来源: '外套',
      明细: outerDetail,
      被忽略: innerDetail.length ? '内衣' : '',
    };
  }
  if (innerDetail.length && 乘算 !== 0) {
    const innerClamped = Math.max(-CHARM_INNER_CAP, Math.min(CHARM_INNER_CAP, 乘算));
    return {
      加算: 0,
      乘算: Math.round(innerClamped * 10000) / 10000,
      来源: '内衣',
      明细: innerDetail,
      被忽略: '',
    };
  }
  return { ...EMPTY_CHARM_CLOTHING, 明细: [] };
}

/**
 * 便捷：直接从存档算。
 * 入参故意写成 unknown（只认「角色.装备 / 角色.背包」两个位置），
 * 这样本模块不依赖 types/game，单测能直接编译、也不会被存档类型改来改去牵动。
 */
export function charmClothingBonusFromSave(saveData: unknown): CharmClothingBonus {
  const anySave = (saveData ?? {}) as Record<string, any>;
  const character = (anySave.角色 ?? {}) as Record<string, any>;
  return computeCharmClothingBonus(character.装备, character.背包 ?? anySave.背包);
}

/**
 * 魅力的最终值（保留小数）：
 *   天赋基数 → 大境界乘算链 → 加后天/天赋/功法的扁平加成 → 饰品（面具、戒指）→ 服饰类
 * 结果不封顶 20：凡俗上限管的是凡人长相，服饰与奇遇可以把它顶过去（也能把它踩下去，最低 0）。
 */
export function charmFinalOf(options: {
  先天?: unknown;
  境界?: unknown;
  /** 后天八司 + 天赋 + 功法里加在魅力上的点数（不含服饰与饰品） */
  后天?: unknown;
  /** 饰品给的魅力加算，取 equipmentAggregate().魅力加算，合计封顶 ±2 */
  饰品?: unknown;
  服装?: CharmClothingBonus | null;
}): number {
  const 先天 = Math.max(0, Number(options.先天) || 0);
  const 后天 = Number(options.后天) || 0;
  const 饰品 = Math.max(-EQUIP_CHARM_TRINKET_CAP, Math.min(EQUIP_CHARM_TRINKET_CAP, Number(options.饰品) || 0));
  const cloth = options.服装 ?? EMPTY_CHARM_CLOTHING;
  let v = charmAtRealm(先天, options.境界) + 后天 + 饰品;
  if (cloth.来源 === '外套') v += cloth.加算;
  else if (cloth.来源 === '内衣') v *= 1 + cloth.乘算;
  return Math.max(0, v);
}

/** 服饰加成的一句话摘要（界面/提示词共用）；没有服饰返回空串 */
export function charmClothingSummary(cloth: CharmClothingBonus | null | undefined): string {
  if (!cloth || !cloth.来源) return '';
  if (cloth.来源 === '外套') {
    const v = Math.round(cloth.加算 * 100) / 100;
    return `外套 ${v > 0 ? '+' : ''}${v}`;
  }
  const pct = Math.round(cloth.乘算 * 1000) / 10;
  return `内衣 ${pct > 0 ? '+' : ''}${pct}%`;
}

/** 魅力的一条完整口径文案（角色页脚注、提示词引用） */
export function charmRuleText(): string {
  return (
    `普通人(凡人)长相平均${CHARM_BASE_AVERAGE}点、凡俗上限${CHARM_MAX}点(只管凡人,修士乘算可越过)；` +
    '修仙者只在跨大境界时按 8%/7%/6%/5%/4%/3%/2%/1% 逐境递减乘算，小境界不涨；' +
    '饰品(面具、戒指、项链这类非服饰件)的加算单独计，合计封顶±2点(凶恶面具-0.8、戒指+0.1)；' +
    CHARM_CLOTHING_RULE
  );
}
