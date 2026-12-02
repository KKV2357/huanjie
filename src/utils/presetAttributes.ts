/**
 * 预设属性层级换算。
 *
 * 背景（2026-11-25 玩家报告）：
 *   「保存开局预设时正好 200 点，重新读取每次都会超出 10 点。」
 *
 * 原因：旧版「存储预设」把 `innateAttributes` 存进了 `baseAttributes`。
 *   innateAttributes = 玩家分配值 + 出身属性修正 + 词条属性修正（逐项 clamp 到 20），
 *   是「最终属性」；而载入时它被直接当成「玩家分配的原始值」写回 payload。
 *   于是出身与词条的加被算了两次 —— 每读一次预设，就多扣一遍点数。
 *   玩家那份数据里「魅力超凡（10 点）」给了 +10 属性，所以每次正好差 10 点。
 *
 * 处理办法：新预设标记 `attributeBasis: 'allocated'`（存分配值，直接可用）；
 *   旧预设没有标记，一律视为 innate，载入时先把加成剥掉再写回。
 *
 * 这个函数只做减法与 clamp，不猜语义：修正为 0 就原样返回，不会把 0 改成正数。
 */

/** 先天八司的英文键，顺序与创角滑条一致 */
export const PRESET_ATTRIBUTE_KEYS = [
  'vitality',
  'physique',
  'spirituality',
  'temperament',
  'agility',
  'comprehension',
  'fortune',
  'charm',
] as const;

/** 先天八司单项上限（创角滑条与 store 都按 20 收） */
export const PRESET_ATTRIBUTE_MAX = 20;

export interface StripResult {
  /** 剥掉加成后的分配值 */
  attrs: Record<string, number>;
  /** 实际改动过的项，形如 `charm 15→10`；空数组表示没有任何加成需要剥 */
  detail: string[];
}

/**
 * 从「最终属性」里减去出身与词条的修正，得到玩家原本分配的值。
 *
 * @param attrs     预设里存的属性（innate 层级）
 * @param modifiers 需要剥掉的修正合计，键与 attrs 相同
 */
export function stripInnateBonuses(
  attrs: Record<string, number | undefined>,
  modifiers: Record<string, number | undefined>,
): StripResult {
  const out: Record<string, number> = {};
  for (const key of PRESET_ATTRIBUTE_KEYS) {
    out[key] = Number(attrs?.[key]) || 0;
  }

  const detail: string[] = [];
  for (const key of PRESET_ATTRIBUTE_KEYS) {
    const bonus = Number(modifiers?.[key]) || 0;
    if (!bonus) continue;
    const current = out[key];
    // 分配值不能是负数：出身/词条给了 +2 而玩家只分了 0，剥完就是 0 而不是 -2
    const next = Math.max(0, Math.min(PRESET_ATTRIBUTE_MAX, current - bonus));
    if (next !== current) {
      out[key] = next;
      detail.push(`${key} ${current}→${next}`);
    }
  }

  return { attrs: out, detail };
}

/** 把两个修正表合并成一张（出身 + 词条），供 stripInnateBonuses 使用 */
export function mergeAttributeModifiers(
  ...tables: Array<Record<string, number | undefined> | null | undefined>
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const table of tables) {
    if (!table) continue;
    for (const [key, value] of Object.entries(table)) {
      const n = Number(value) || 0;
      if (!n) continue;
      out[key] = (out[key] || 0) + n;
    }
  }
  return out;
}
