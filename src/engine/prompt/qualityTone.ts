/**
 * 品级 → 局内品级色令牌（见 styles/game-theme.css 的 --q-*）
 *
 * 八级：常见(灰) / 普通(黑) / 精良(绿) / 优秀(蓝) / 稀世(紫) / 史诗(金) / 传说(橙) / 神话(红)
 * 用法：:style="{ '--quality': qualityTone(item.品质) }"，样式里用 var(--quality)
 * 物品名、功法名统一按这个色走，所以名称的 color 直接写 var(--quality)。
 */
import { getQualityInfo } from '@/shared/data/itemQuality';

/** 取品级名（字符串 / { quality } / { 品质 } / { 品阶 }，兼容「紫品」这类写法），取不到回落「常见」 */
export function qualityKey(quality: unknown): string {
  let raw: unknown = quality;
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    raw = o.quality ?? o.品质 ?? o.品阶 ?? '';
  }
  return getQualityInfo(typeof raw === 'string' ? raw : String(raw ?? '')).name;
}

export function qualityTone(quality: unknown): string {
  return getQualityInfo(qualityKey(quality)).color;
}

/**
 * 灵根评级 → 色令牌（天/地/中/伪/废/无灵根）。
 * 评级不是物品品级，不能直接丢给八级品质，否则全部回落成灰色。
 * 旧档里的 三灵根/上品/极品/神品 等旧称一并映射，避免老角色徽章变灰。
 */
const SPIRIT_ROOT_TONE: Record<string, string> = {
  天灵根: 'var(--q-legend)',   // 橙
  地灵根: 'var(--q-rare)',     // 紫
  中灵根: 'var(--q-excellent)', // 蓝
  三灵根: 'var(--q-excellent)', // 蓝（旧档）
  伪灵根: 'var(--q-fine)',     // 绿
  废灵根: 'var(--q-common)',   // 灰
  无灵根: 'var(--q-common)',
  五行杂修: 'var(--q-common)',
  凡人: 'var(--q-common)',
  // 旧版品级（仅为兼容旧存档显示）
  凡品: 'var(--q-common)',
  下品: 'var(--q-common)',
  中品: 'var(--q-fine)',
  上品: 'var(--q-excellent)',
  极品: 'var(--q-rare)',
  仙品: 'var(--q-epic)',
  神品: 'var(--q-legend)',
  天品: 'var(--q-legend)',
  特殊: 'var(--q-epic)',
};

/**
 * 灵根评级色：按评级名取色；带主元素的组合名（如「地灵根·水」）会先拆出评级部分。
 */
export function spiritRootTone(grade: unknown): string {
  const key = String(grade ?? '').trim();
  if (SPIRIT_ROOT_TONE[key]) return SPIRIT_ROOT_TONE[key];
  if (SPIRIT_ROOT_TONE[`${key}品`]) return SPIRIT_ROOT_TONE[`${key}品`];
  // 「天灵根·水」这类组合名：取 · 前的评级
  const base = key.split(/[·・./(（]/)[0].trim();
  if (base && SPIRIT_ROOT_TONE[base]) return SPIRIT_ROOT_TONE[base];
  return 'var(--q-common)';
}

/** 灵根评级 → 稀有度序号（仅供旧代码取档；评级本身与修炼速度无关） */
export const ROOT_GRADE_RANK: Record<string, number> = {
  天灵根: 5,
  地灵根: 4,
  中灵根: 3,
  伪灵根: 2,
  废灵根: 1,
  无灵根: 0,
};
