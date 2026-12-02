/**
 * 图名 → 图片地址。
 *
 * 图片是那套线描插画，已经去过底色、裁过边、统一成 256×256 的方格，
 * 只剩白色线条与透明底，所以界面上当作遮罩用：底下的背景色是什么，线就是什么色。
 *
 * 单独一个文件，不跟 itemGlyphs 混，是为了让离线测试只引口径、不引 png。
 */
import hat from '@/assets/item-glyphs/hat.png';
import mask from '@/assets/item-glyphs/mask.png';
import earring from '@/assets/item-glyphs/earring.png';
import necklace from '@/assets/item-glyphs/necklace.png';
import tee from '@/assets/item-glyphs/tee.png';
import bra from '@/assets/item-glyphs/bra.png';
import jacket from '@/assets/item-glyphs/jacket.png';
import bracerL from '@/assets/item-glyphs/bracer-l.png';
import bracerR from '@/assets/item-glyphs/bracer-r.png';
import ring from '@/assets/item-glyphs/ring.png';
import pants from '@/assets/item-glyphs/pants.png';
import briefs from '@/assets/item-glyphs/briefs.png';
import boots from '@/assets/item-glyphs/boots.png';
import sword from '@/assets/item-glyphs/sword.png';
import pistol from '@/assets/item-glyphs/pistol.png';
import pill from '@/assets/item-glyphs/pill.png';
import talisman from '@/assets/item-glyphs/talisman.png';
import { glyphKeyOfItem } from './itemGlyphs';

const GLYPH_IMAGES: Record<string, string> = {
  头部: hat,
  面部: mask,
  耳环: earring,
  颈部: necklace,
  上身外: tee,
  上身内: bra,
  外套: jacket,
  左手: bracerL,
  右手: bracerR,
  指: ring,
  下身外: pants,
  下身内: briefs,
  足部: boots,
  法宝: sword,
  手枪: pistol,
  丹药: pill,
  符篆: talisman,
};

/** 取某个槽（或某类物品）的图；没配图时给空串，调用方自己决定怎么兜 */
export function glyphImageOf(slot: unknown, name = '', type = ''): string {
  return GLYPH_IMAGES[glyphKeyOfItem(type, slot, name)] ?? '';
}
