/**
 * 生图锚点的「记录」层 —— 纯函数，不碰 store、不调模型
 *
 * 为什么单独抽出来：
 * - portraitService 只要一句稳定的锚点文本，不该连带把 store / aiService 拖进来（会成环）；
 * - 锚点要落进存档（角色.图像锚点 / NPC.图像锚点），落进去之后就得有指纹，
 *   否则玩家改了外貌、锚点还停在旧版本，出图会一直是旧脸。
 *
 * 两条来源合并顺序：存档里的锚点 > 规则抽取（imageAnchor.ts）。
 * 规则抽取永远可跑（零成本），存档锚点优先（可能是模型抽的更完整）。
 */

import type { ImageAnchorRecord } from '@/schema/game';
import { buildCharacterAnchor } from '@/engine/rules/npc/imageAnchor';

/** 结构化锚点字段：与 imageAnchorRules 提示词里的字段名一一对应 */
export interface AnchorFields {
  gender?: string;
  age_range?: string;
  race?: string;
  build?: string;
  skin?: string;
  hair?: string;
  eyes?: string;
  face?: string;
  marks?: string;
  attire?: string;
  props?: string;
}

/** 字段中文名：面板与提示词展示用 */
export const ANCHOR_FIELD_LABELS: Record<keyof AnchorFields, string> = {
  gender: '性别',
  age_range: '年龄段',
  race: '种族',
  build: '身高体型',
  skin: '肤色',
  hair: '发型发色',
  eyes: '瞳色',
  face: '面容',
  marks: '标志性特征',
  attire: '服饰体系',
  props: '随身器物',
};

export const ANCHOR_FIELD_ORDER: Array<keyof AnchorFields> = [
  'gender',
  'age_range',
  'race',
  'build',
  'skin',
  'hair',
  'eyes',
  'face',
  'marks',
  'attire',
  'props',
];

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

function firstText(...values: unknown[]): string {
  for (const v of values) {
    const text = readText(v);
    if (text) return text;
  }
  return '';
}

/** 把档案里能拿到的稳定字段摊成结构化锚点（规则版，零成本） */
export function fieldsFromHolder(holder: unknown): AnchorFields {
  const h = (holder || {}) as Record<string, any>;
  const body = (h.身体 || {}) as Record<string, any>;
  const splendor = (h.仪容 || body.仪容 || {}) as Record<string, any>;
  const realmName = String((h.境界 as any)?.名称 ?? h.境界 ?? '').trim();
  return {
    gender: firstText(h.性别),
    age_range: firstText(h.年龄) ? `${firstText(h.年龄)}岁` : '',
    race: firstText(h.种族) || (realmName ? '人族修士' : ''),
    build: firstText(body.身高, h.身高),
    skin: firstText(body.肤色, splendor.肤色, h.肤色),
    hair: firstText(body.发色, splendor.发型, splendor.发色, h.发色, h.发型),
    eyes: firstText(body.瞳色, splendor.瞳色, h.瞳色),
    face: firstText(splendor.面容, splendor.眉眼, body.面容, h.面容),
    marks: firstText(body.标志, body.饰物, h.标志性饰物, splendor.饰物),
    attire: firstText(splendor.衣着, splendor.服饰, h.仪容?.衣着),
    props: '',
  };
}

/** 字段值 → 一句锚点（与 imageAnchor.ts 的拼法保持一致：分号分隔、去空） */
export function composeAnchorSentence(fields: AnchorFields): string {
  const parts: string[] = [];
  const push = (label: string, value?: string) => {
    const v = String(value || '').trim();
    if (v) parts.push(`${label}${label.endsWith('：') ? '' : '：'}${v}`);
  };
  push('性别', fields.gender);
  push('年龄段', fields.age_range);
  push('种族', fields.race);
  push('身高体型', fields.build);
  push('肤色', fields.skin);
  push('发型发色', fields.hair);
  push('瞳色', fields.eyes);
  push('面容', fields.face);
  push('标志性特征', fields.marks);
  push('服饰体系', fields.attire);
  push('随身器物', fields.props);
  return parts.join('；');
}

/** 档案指纹：变了就说明该重抽锚点，没变就不必再花钱 */
export function fingerprintOf(holder: unknown): string {
  const h = (holder || {}) as Record<string, any>;
  const parts = [
    h.性别,
    h.种族,
    h.年龄,
    firstText(h.身体),
    firstText(h.仪容),
    firstText(h.外貌描述, h.外貌, h.描述),
  ].map((x) => String(x ?? ''));
  const raw = parts.join('|');
  // 轻量 hash（FNV-1a 变体）：只为比较，不做安全用途
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fp_${(hash >>> 0).toString(36)}`;
}

/** 读出存档里的锚点（旧版可能被写成纯字符串） */
export function readStoredAnchor(holder: unknown): ImageAnchorRecord | null {
  const h = (holder || {}) as Record<string, any>;
  const raw = h.图像锚点;
  if (!raw) return null;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    return {
      版本: 1,
      锚点句: text,
      字段: {},
      来源: '规则',
      抽取于: '',
      指纹: '',
    };
  }
  if (typeof raw !== 'object') return null;
  const rec = raw as Partial<ImageAnchorRecord>;
  const text = String(rec.锚点句 || '').trim();
  if (!text) return null;
  return {
    版本: Number(rec.版本) || 1,
    锚点句: text,
    字段: (rec.字段 && typeof rec.字段 === 'object' ? rec.字段 : {}) as Record<string, string>,
    来源: rec.来源 === 'AI' ? 'AI' : '规则',
    抽取于: String(rec.抽取于 || ''),
    指纹: String(rec.指纹 || ''),
    备注: rec.备注,
  };
}

export interface ResolvedAnchor {
  text: string;
  fields: string[];
  hasData: boolean;
  source: 'stored' | 'rule' | 'none';
  /** 存档锚点是否已过期（档案改过但锚点没重抽） */
  stale: boolean;
  record: ImageAnchorRecord | null;
}

/**
 * 出图时取锚点：存档锚点优先，没有就现算规则版。
 * 返回结构刻意与 utils/imageAnchor.ts 的 CharacterVisualAnchor 兼容（text/fields/hasData）。
 */
export function resolveAnchorForPrompt(holder: unknown): ResolvedAnchor {
  const stored = readStoredAnchor(holder);
  const ruleAnchor = buildCharacterAnchor(holder);
  if (stored) {
    const keys = Object.keys(stored.字段 || {}).filter((k) => String(stored.字段[k] || '').trim());
    // 存档里存的是英文字段名，转成中文标签：下游（portraitService）按「发型发色」这类中文名判断
    const labels = (ANCHOR_FIELD_LABELS as Record<string, string>);
    return {
      text: stored.锚点句,
      fields: keys.length ? keys.map((k) => labels[k] || k) : ['锚点句'],
      hasData: true,
      source: 'stored',
      stale: !!stored.指纹 && stored.指纹 !== fingerprintOf(holder),
      record: stored,
    };
  }
  return {
    text: ruleAnchor.text,
    fields: ruleAnchor.fields,
    hasData: ruleAnchor.hasData,
    source: ruleAnchor.hasData ? 'rule' : 'none',
    stale: false,
    record: null,
  };
}

/** 新锚点相对旧锚点变了哪些字段（面板确认用） */
export function diffAnchorFields(
  before: Record<string, string> | undefined,
  after: Record<string, string> | undefined,
): Array<{ field: keyof AnchorFields; label: string; from: string; to: string }> {
  const a = before || {};
  const b = after || {};
  const out: Array<{ field: keyof AnchorFields; label: string; from: string; to: string }> = [];
  for (const field of ANCHOR_FIELD_ORDER) {
    const from = String(a[field] || '').trim();
    const to = String(b[field] || '').trim();
    if (from === to) continue;
    out.push({ field, label: ANCHOR_FIELD_LABELS[field], from, to });
  }
  return out;
}

/** 规则字段 + 模型字段合并：模型优先，空位用规则补 */
export function mergeAnchorFields(rule: AnchorFields, ai: AnchorFields): AnchorFields {
  const out: AnchorFields = { ...rule };
  for (const field of ANCHOR_FIELD_ORDER) {
    const value = String(ai[field] || '').trim();
    if (value) out[field] = value;
  }
  return out;
}
