/**
 * 物品简图的口径。
 *
 * 用的是画好的那套线描插画（assets/item-glyphs 下的 png），这里只负责「哪个槽该出哪张」：
 * 头部出宽檐帽、面部出面具、指上出指环、法宝出剑、名字里带「枪」的出手枪；
 * 不是装备的东西按类出图，丹药出药盒、符篆出符纸。
 * 左右手各有一张护腕，左右指共用一张戒指。
 *
 * 图片本身不在这里引：这个文件要被测试编译，混进 png 会拖垮那套离线的 tsc。
 * 要取图片地址走 constants/itemGlyphImages。
 */

/** 全部图名，一件不多一件不少 */
export const GLYPH_KEYS = [
  '头部', '面部', '耳环', '颈部',
  '上身外', '上身内', '外套',
  '左手', '右手', '指',
  '下身外', '下身内', '足部',
  '法宝', '手枪',
  '丹药', '符篆',
] as const;

export type GlyphKey = (typeof GLYPH_KEYS)[number];

/** 槽位键 → 图名；取不到时给空串 */
export function glyphKeyOfSlot(slot: unknown, name = ''): string {
  const key = String(slot ?? '');
  if (!key) return '';
  if (key === '左手') return '左手';
  if (key === '右手') return '右手';
  if (key === '左指' || key === '右指') return '指';
  if (key.startsWith('法宝')) return /枪/.test(name) ? '手枪' : '法宝';
  return key;
}

/** 这个槽有没有配图 */
export function hasGlyph(key: string): boolean {
  return (GLYPH_KEYS as readonly string[]).includes(key);
}

/**
 * 一件物品该出哪张图：装备看部位，丹药 / 符篆看类型，其余类型没有图（返回空串）。
 * 调用方拿到空串就退回自己的类型图标。
 */
export function glyphKeyOfItem(type: unknown, slot: unknown, name = ''): string {
  const bySlot = glyphKeyOfSlot(slot, name);
  if (hasGlyph(bySlot)) return bySlot;
  const t = String(type ?? '');
  return t === '丹药' || t === '符篆' ? t : '';
}
