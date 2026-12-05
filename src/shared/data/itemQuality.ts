/**
 * 物品 / 功法 品质系统
 *
 * 八级定级（低 → 高），颜色即品级标识（色令牌见 styles/game-theme.css 的 --q-*）：
 *   常见(灰) → 普通(黑) → 精良(绿) → 优秀(蓝)
 *   → 稀世(紫) → 史诗(金) → 传说(橙) → 神话(红)
 *
 * 旧的 凡/黄/玄/地/天/仙/神 七级体系已废弃（不兼容旧档，读到旧值一律回落「常见」）。
 *
 * 说明：`品级`（grade 0-10：残缺 / 下品 / 中品 / 上品 / 极品）仍作为品质之下的
 * 细分档保留，只影响文案，不影响名称颜色。
 */

/** 八级品质名（同时也是存档里的 quality 字段值） */
export type QualityType = '常见' | '普通' | '精良' | '优秀' | '稀世' | '史诗' | '传说' | '神话';

export interface QualityInfo {
  /** 品级名，如「稀世」 */
  name: QualityType;
  /** 名次，1 = 最低 */
  rank: number;
  /** 对应的颜色 CSS 变量，如 var(--q-rare) */
  color: string;
  /** 玩家可读的品质说明 */
  rarity: string;
}

/** 顺序即品级高低，UI 渲染品阶图例时也按此顺序 */
export const QUALITY_TIERS: QualityInfo[] = [
  { name: '常见', rank: 1, color: 'var(--q-common)', rarity: '随处可见的寻常之物，堪用而已。' },
  { name: '普通', rank: 2, color: 'var(--q-normal)', rarity: '做工尚可，比寻常之物略胜一筹。' },
  { name: '精良', rank: 3, color: 'var(--q-fine)', rarity: '选材讲究、做工扎实，已算精品。' },
  { name: '优秀', rank: 4, color: 'var(--q-excellent)', rarity: '出自好手，锋锐与灵性俱佳。' },
  { name: '稀世', rank: 5, color: 'var(--q-rare)', rarity: '世间罕有，得之可称机缘。' },
  { name: '史诗', rank: 6, color: 'var(--q-epic)', rarity: '足以载入一方史册的名物，威能赫赫。' },
  { name: '传说', rank: 7, color: 'var(--q-legend)', rarity: '传说中才有的至宝，一现便引风云。' },
  { name: '神话', rank: 8, color: 'var(--q-myth)', rarity: '近乎神话的存在，三界之内屈指可数。' },
];

export const QUALITY_NAMES: QualityType[] = QUALITY_TIERS.map((t) => t.name);

const QUALITY_BY_NAME = new Map<string, QualityInfo>(QUALITY_TIERS.map((t) => [t.name, t]));

/** 颜色简称别名 → 正式品级名，方便旧文案 / AI 偶尔写成「紫品」时也能认出来 */
const QUALITY_ALIAS: Record<string, QualityType> = {
  灰: '常见',
  黑: '普通',
  绿: '精良',
  蓝: '优秀',
  紫: '稀世',
  金: '史诗',
  橙: '传说',
  红: '神话',
};

/** 取某一级的完整信息；未知值一律按最低级「常见」处理 */
export function getQualityInfo(quality: unknown): QualityInfo {
  const raw = typeof quality === 'string' ? quality.trim() : '';
  const key = raw.replace(/品$/, '');
  const hit = QUALITY_BY_NAME.get(key) || (QUALITY_ALIAS[key] ? QUALITY_BY_NAME.get(QUALITY_ALIAS[key]) : undefined);
  return hit || QUALITY_TIERS[0];
}

/** 名称颜色（CSS 变量表达式，直接给 color / --quality 用） */
export function getItemColor(quality: unknown): string {
  return getQualityInfo(quality).color;
}

/** 「稀世·上品」这样的品质全称 */
export function getFullQualityDescription(quality: unknown, grade?: unknown): string {
  const info = getQualityInfo(quality);
  const g = getGradeInfo(grade);
  return [info.name, g?.name].filter(Boolean).join('·');
}

// ---------------- 品级细分（grade 0-10） ----------------

export interface GradeInfo {
  name: string; // 残缺/下品/中品/上品/极品
  description: string;
  effect: string;
}

const GRADES: Record<number, GradeInfo> = {
  0: { name: '残缺', description: '破损不堪', effect: '破损效果' },
  1: { name: '下品', description: '品质一般', effect: '淡色光效' },
  2: { name: '下品', description: '品质一般', effect: '淡色光效' },
  3: { name: '下品', description: '品质一般', effect: '淡色光效' },
  4: { name: '中品', description: '品质中等', effect: '中等光效' },
  5: { name: '中品', description: '品质中等', effect: '中等光效' },
  6: { name: '中品', description: '品质中等', effect: '中等光效' },
  7: { name: '上品', description: '品质上乘', effect: '强烈光效' },
  8: { name: '上品', description: '品质上乘', effect: '强烈光效' },
  9: { name: '上品', description: '品质上乘', effect: '强烈光效' },
  10: { name: '极品', description: '完美无瑕', effect: '炫目特效' },
};

export type GradeType = number;

export function getGradeInfo(grade: unknown): GradeInfo | null {
  const n = Number(grade);
  if (!Number.isFinite(n)) return null;
  return GRADES[Math.max(0, Math.min(10, Math.round(n)))] || null;
}

export function getGradeRange(grade: number): string {
  return getGradeInfo(grade)?.name || '未知';
}

/** 给 AI 的品质提示词（炼丹炼器已移除，这里只约束掉落/掉落物命名与品质选择） */
export function generateQualitySystemPrompt(): string {
  const lines = QUALITY_TIERS.map((t) => `- ${t.name}: ${t.rarity}`).join('\n');
  return `
## 物品与功法品质（八级）
由低到高共八级，品质写在 品质.quality 字段里，必须原样使用下列名称之一：
${lines}

### 品级细分（品质.quality 之下的 grade 0-10）
- 残缺 (0)：破损不堪，效果大减
- 下品 (1-3)：品质一般
- 中品 (4-6)：品质中等
- 上品 (7-9)：品质上乘
- 极品 (10)：完美无瑕

### 取舍建议
- 寻常商铺、路边摊：常见 / 普通
- 宗门发放、坊市好货：精良 / 优秀
- 秘境机缘、大能遗物：稀世 及以上
- 神话级极其罕见，非大机缘不得出现；同一批掉落里不要出现两个以上「传说」
`;
}
