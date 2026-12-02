/**
 * 图像锚点 —— 让同一个角色每次出图都长一个样
 *
 * [本地改造] 原先肖像变量里的体型、发型是写死的通用描述：
 *   figure: '匀称、肩颈线条自然，符合角色的年龄与身份'
 *   hair_style: '外貌描述中的发型与发色（未注明则取自然束发）'
 * 这两句等于没给模型任何具体信息，于是同一角色换个场景出图，
 * 发型、脸型、身高都可能变，玩家会觉得「这不是同一个人」。
 *
 * 锚点的做法：从角色档案里把「不会随剧情变的视觉特征」抽出来，
 * 拼成一段固定文本，每次出图都带上。剧情中变化的（伤势、妆造、衣着）
 * 不进锚点，只进当前状态，这样锚点才是稳定的。
 */

/** 从任意字段里取文本：兼容字符串、对象（取全部值拼起来）、数组 */
function readText(value: unknown, depth = 0): string {
  if (value == null || depth > 3) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((v) => readText(v, depth + 1))
      .filter(Boolean)
      .join('、');
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => {
        const text = readText(v, depth + 1);
        return text ? `${k}${text}` : '';
      })
      .filter(Boolean)
      .join('，');
  }
  return '';
}

/** 按优先级取第一个非空字段 */
function firstText(...values: unknown[]): string {
  for (const v of values) {
    const text = readText(v);
    if (text) return text;
  }
  return '';
}

export interface CharacterVisualAnchor {
  /** 可直接拼进生图提示词的锚点句 */
  text: string;
  /** 命中的字段名，便于排查「为什么锚点是空的」 */
  fields: string[];
  /** 是否拿到了足够的具体信息 */
  hasData: boolean;
}

/** 去掉会随时间变化的描述，避免锚点被伤势、临时妆造污染 */
function stripTransient(text: string): string {
  return text
    .replace(/(受伤|流血|血迹|伤口|淤青|狼狈|湿透|凌乱|衣衫不整|虚弱|昏迷|气色不佳)/g, '')
    .replace(/[，,]{2,}/g, '，')
    .trim();
}

/**
 * 构造角色视觉锚点。
 * 只取稳定特征：身高、体型、肤色、发色发型、瞳色、面容、体态、标志性饰物。
 */
export function buildCharacterAnchor(holder: unknown): CharacterVisualAnchor {
  const h = (holder || {}) as Record<string, unknown>;
  const body = (h.身体 || {}) as Record<string, unknown>;
  const splendor = (h.仪容 || body.仪容 || {}) as Record<string, unknown>;
  const fields: string[] = [];

  const height = firstText(body.身高, h.身高);
  const build = firstText(body.体型, body.身材, splendor.体态, h.体型);
  const skin = firstText(body.肤色, splendor.肤色, h.肤色);
  const hair = firstText(body.发色, splendor.发型, splendor.发色, h.发色, h.发型);
  const eyes = firstText(body.瞳色, splendor.瞳色, h.瞳色);
  const face = firstText(splendor.面容, splendor.眉眼, body.面容, h.面容);
  const marks = firstText(body.标志, body.饰物, h.标志性饰物, splendor.饰物);
  const look = firstText(h.外貌描述, h.外貌, h.描述);

  if (height) fields.push('身高');
  if (build) fields.push('体型');
  if (skin) fields.push('肤色');
  if (hair) fields.push('发型发色');
  if (eyes) fields.push('瞳色');
  if (face) fields.push('面容');
  if (marks) fields.push('标志饰物');
  if (look) fields.push('外貌');

  const parts: string[] = [];
  if (height) parts.push(`身高${height.includes('cm') || height.includes('厘米') ? height : `${height}厘米左右`}`);
  if (build) parts.push(`体型${build}`);
  if (skin) parts.push(`肤色${skin}`);
  if (hair) parts.push(`发型与发色：${hair}`);
  if (eyes) parts.push(`瞳色${eyes}`);
  if (face) parts.push(`面容特征：${face}`);
  if (marks) parts.push(`标志性特征：${marks}`);
  // 外貌描述通常最完整，放最后兜底，不与前面重复
  if (look && !parts.some((p) => p.includes(look.slice(0, 8)))) parts.push(`整体外貌：${look}`);

  const text = stripTransient(parts.join('；'));
  return { text, fields, hasData: fields.length >= 2 };
}

/**
 * 判断两次出图的锚点是否一致（用于提示玩家「这个角色换过形象」）。
 * 只比较锚点文本，不涉及生图本身。
 */
export function isSameAnchor(a: CharacterVisualAnchor, b: CharacterVisualAnchor): boolean {
  if (!a.hasData || !b.hasData) return false;
  return a.text === b.text;
}
