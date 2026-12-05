/**
 * 生图锚点服务 —— 用模型把角色档案反解成「稳定的视觉特征」，并落进存档
 *
 * 和 utils/imageAnchorRecord.ts 的分工：
 *   那边是纯逻辑（字段摊平、指纹、取锚点），这边负责两件有副作用的事：
 *   ① 调模型（走 imageAnchor 链路提示词，API 槽位 image_anchor）
 *   ② 写回存档（角色.图像锚点 / 社交.关系.{名}.图像锚点）并落盘
 *
 * 为什么锚点要进存档而不是只算一次放内存：
 * 出图是异步任务（imageTaskCenter），排队时角色数据可能已经被卸载；
 * 锚点跟着存档走，任务拿到的是「当时定下的那张脸」，不会因为后续剧情改了外貌而漂移。
 *
 * 设计上的克制：
 * - 默认不花钱：ensureAnchor 只做规则抽取，除非调用方显式 allowAI 且玩家开了 image_anchor 槽位
 * - 已有锚点且档案指纹没变 → 直接返回，不重抽（这是锚点能「稳」的前提）
 * - 档案变了但锚点没重抽 → 返回 stale 标记，由界面提示玩家，不擅自改脸
 */

import type { ImageAnchorRecord } from '@/schema/game';
import type { PortraitHolder, PortraitTarget } from '@/engine/rules/image/portraitService';
import {
  ANCHOR_FIELD_ORDER,
  composeAnchorSentence,
  fingerprintOf,
  fieldsFromHolder,
  mergeAnchorFields,
  readStoredAnchor,
  type AnchorFields,
} from '@/engine/rules/npc/imageAnchorRecord';
import { aiService } from '@/engine/ai/aiService';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { useAPIManagementStore } from '@/app/stores/apiManagementStore';

/** 玩家有没有开「生图锚点抽取」这个 API 槽位 */
export function isAnchorAiEnabled(): boolean {
  try {
    return useAPIManagementStore().isFunctionEnabled('image_anchor');
  } catch {
    return false;
  }
}

/** 把档案整理成模型能读的输入（只给稳定字段 + 当前状态，让模型自己剔） */
function describeHolderForAnchor(holder: PortraitHolder): string {
  const h = holder as Record<string, any>;
  const body = (h.身体 || {}) as Record<string, any>;
  const splendor = (h.仪容 || body.仪容 || {}) as Record<string, any>;
  const lines: string[] = [];
  const push = (label: string, value: unknown) => {
    const text = typeof value === 'string' ? value.trim() : value == null ? '' : JSON.stringify(value);
    if (text) lines.push(`${label}：${text}`);
  };
  push('姓名', holder.名字);
  push('性别', holder.性别);
  push('种族', holder.种族);
  push('年龄', holder.年龄);
  push('境界', typeof holder.境界 === 'object' ? (holder.境界 as any)?.名称 : holder.境界);
  push('外貌描述', holder.外貌描述 || holder.外貌 || holder.描述);
  push('当前外貌状态（含临时状态，需要剔除）', holder.当前外貌状态);
  push('身体', body);
  push('仪容', splendor);
  return lines.join('\n');
}

/** 宽松解析模型返回的 JSON：去掉代码块、截首尾花括号 */
export function parseAnchorJson(raw: string): { fields: AnchorFields; sentence: string; dropped: string[] } | null {
  const text = String(raw || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: any;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const rawFields = (parsed?.字段 ?? parsed?.fields ?? {}) as Record<string, unknown>;
  const fields: AnchorFields = {};
  for (const key of ANCHOR_FIELD_ORDER) {
    const value = rawFields[key];
    if (typeof value === 'string' && value.trim()) fields[key] = value.trim().slice(0, 40);
  }
  const sentence = String(parsed?.锚点句 ?? parsed?.anchor ?? '').trim();
  const droppedRaw = parsed?.剔除 ?? parsed?.dropped ?? [];
  const dropped = Array.isArray(droppedRaw) ? droppedRaw.map((x: unknown) => String(x)).slice(0, 8) : [];
  return { fields, sentence, dropped };
}

/**
 * 抽取一次锚点（会花一次 API）。
 * 规则字段打底、模型字段覆盖：模型漏写的字段不至于空掉，模型写错的字段（编身高）也不会顶掉档案里真实的值
 * —— 所以这里只让模型补「规则抽不到的」，已有的真实字段以档案为准。
 */
export async function extractAnchorWithAI(holder: PortraitHolder): Promise<ImageAnchorRecord> {
  const { buildChainPrompt } = await import('@/engine/prompt/library/chains');
  const system = await buildChainPrompt('imageAnchor', {});
  const user = [
    '# 角色档案',
    describeHolderForAnchor(holder),
    '',
    '按【生图锚点抽取】的规则输出 JSON。档案里没有的字段留空，不要编。',
  ].join('\n');

  const raw = await aiService.generateRaw({
    ordered_prompts: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    usageType: 'image_anchor',
    should_stream: false,
    responseFormat: 'json_object',
  });

  const parsed = parseAnchorJson(raw);
  if (!parsed) throw new Error('锚点抽取返回的不是合法 JSON');

  const rule = fieldsFromHolder(holder);
  const filled: AnchorFields = {};
  for (const key of ANCHOR_FIELD_ORDER) {
    filled[key] = String(parsed.fields[key] || '').trim();
  }
  // 规则抽到的真实字段优先（档案原文 > 模型概括）；规则抽不到的（随身器物等）用模型的
  const merged = mergeAnchorFields(filled, rule);
  const sentence = (parsed.sentence || composeAnchorSentence(merged)).slice(0, 240);

  return {
    版本: 1,
    锚点句: sentence,
    字段: Object.fromEntries(
      ANCHOR_FIELD_ORDER.map((k) => [k, String(merged[k] || '').trim()]).filter(([, v]) => v),
    ) as Record<string, string>,
    来源: 'AI',
    抽取于: new Date().toISOString(),
    指纹: fingerprintOf(holder),
    备注: parsed.dropped.length ? `剔除：${parsed.dropped.join('、')}` : undefined,
  };
}

/** 规则版锚点（零成本）：档案字段够就够用，不够就是个半成品 */
export function ruleAnchorOf(holder: PortraitHolder): ImageAnchorRecord {
  const fields = fieldsFromHolder(holder);
  const sentence = composeAnchorSentence(fields);
  return {
    版本: 1,
    锚点句: sentence,
    字段: Object.fromEntries(ANCHOR_FIELD_ORDER.map((k) => [k, String(fields[k] || '').trim()]).filter(([, v]) => v)) as Record<
      string,
      string
    >,
    来源: '规则',
    抽取于: new Date().toISOString(),
    指纹: fingerprintOf(holder),
  };
}

/** 按归属取到真正的 store 对象 */
function resolveHolderFromStore(target: PortraitTarget): PortraitHolder | null {
  const gs = useGameStateStore();
  if (target.kind === 'player') return (gs.character as PortraitHolder | null) || null;
  const rel = (gs.relationships || {}) as Record<string, PortraitHolder>;
  if (rel[target.name]) return rel[target.name];
  const key = Object.keys(rel).find((k) => String(rel[k]?.名字 || '') === target.name);
  return key ? rel[key] : null;
}

/** 把锚点写回 store 并落盘 */
export async function persistAnchor(target: PortraitTarget, record: ImageAnchorRecord): Promise<void> {
  const gs = useGameStateStore();
  if (target.kind === 'player') {
    if (!gs.character) throw new Error('还没有角色');
    gs.updateState('character', { ...(gs.character as Record<string, any>), 图像锚点: record });
  } else {
    const rel = (gs.relationships || {}) as Record<string, any>;
    const key = rel[target.name]
      ? target.name
      : Object.keys(rel).find((k) => String(rel[k]?.名字 || '') === target.name);
    if (!key) throw new Error(`找不到人物「${target.name}」`);
    const next = { ...rel };
    next[key] = { ...next[key], 图像锚点: record };
    gs.updateState('relationships', next);
  }
  try {
    await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false });
  } catch (error) {
    console.warn('[图像锚点] 保存失败', error);
  }
}

export interface AnchorStatus {
  target: PortraitTarget;
  name: string;
  record: ImageAnchorRecord | null;
  /** 档案改过但锚点还是旧的 */
  stale: boolean;
  /** 能不能用模型重抽 */
  canUseAi: boolean;
  /** 规则版能抽出来的字段数：太少说明档案本身就薄 */
  ruleFieldCount: number;
}

/** 面板用：读一个归属当前的锚点状态 */
export function anchorStatusOf(target: PortraitTarget): AnchorStatus | null {
  const holder = resolveHolderFromStore(target);
  if (!holder) return null;
  const record = readStoredAnchor(holder);
  const rule = fieldsFromHolder(holder);
  const ruleFieldCount = ANCHOR_FIELD_ORDER.filter((k) => String(rule[k] || '').trim()).length;
  return {
    target,
    name: String(holder.名字 || (target.kind === 'player' ? '主角' : target.name)),
    record,
    stale: !!record && !!record.指纹 && record.指纹 !== fingerprintOf(holder),
    canUseAi: isAnchorAiEnabled(),
    ruleFieldCount,
  };
}

/**
 * 保证这个角色有一份锚点：
 * - 已有锚点且档案没改 → 直接返回（不花钱、不改脸）
 * - 没有锚点 → 有 AI 且允许时用模型抽，否则落规则版
 * - 档案改了但 force 未开 → 只在返回值里标 stale，不擅自覆盖
 */
export async function ensureAnchor(
  target: PortraitTarget,
  options: { allowAI?: boolean; force?: boolean } = {},
): Promise<ImageAnchorRecord | null> {
  const holder = resolveHolderFromStore(target);
  if (!holder) return null;
  const stored = readStoredAnchor(holder);
  const fp = fingerprintOf(holder);

  if (stored && !options.force) {
    if (!stored.指纹) {
      // 老记录没有指纹：补一次指纹，锚点不动（补指纹不算改脸）
      const patched: ImageAnchorRecord = { ...stored, 指纹: fp };
      await persistAnchor(target, patched);
      return patched;
    }
    if (stored.指纹 === fp) return stored;
    // 档案变了：不覆盖，交给界面提示
    return stored;
  }

  let record: ImageAnchorRecord;
  if (options.allowAI && isAnchorAiEnabled()) {
    try {
      record = await extractAnchorWithAI(holder);
    } catch (error) {
      console.warn('[图像锚点] 模型抽取失败，回落到规则版', error);
      record = ruleAnchorOf(holder);
    }
  } else {
    record = ruleAnchorOf(holder);
  }
  await persistAnchor(target, record);
  return record;
}

/** 面板用：强制重抽（模型优先） */
export async function refreshAnchor(target: PortraitTarget): Promise<ImageAnchorRecord | null> {
  return await ensureAnchor(target, { force: true, allowAI: true });
}
