/**
 * 天赋数据库（Talent DB）—— AI 造的天赋从「一句话」变成「库里的条目」的唯一通道。
 *
 * 为什么要有这一层：
 *   原先 NPC 的 天赋 是 AI 每回合现编的 `{名称,描述,加成}`，同一句「天籁之声」
 *   这次写 魅力+3、下次写 魅力+1，同名的天赋在不同 NPC 身上强度不同；而且这些
 *   天赋用完就散在存档里，玩家创角时一个都选不到。
 *
 * 现在的口径（玩家 2026-11-20 定）：
 *   - 内置条目（creationExtras 的 TRAIT_LIBRARY）就是库的底座，创角时全部列出
 *   - 新 NPC 由 AI 给 **3 个**天赋，先从库里挑现成的，名字照抄、加成由系统按库补全
 *   - 库里确实没有，才允许新造；新造必须带加成，落库前由 clampTraitBonuses 压进
 *     「单项 ≤±3、合计 ≤5」，之后所有角色都能在创角里选到，按属性净增减扣天道点
 *
 * 存储沿用「跨存档库」的既有范式（见 services/techniqueLibrary）：IndexedDB 一份，
 * 启动时读进内存，写入防抖合并。库不属于任何存档——删档不清库，AI 造天赋的成本
 * 不该随玩家重开一次就白费。
 *
 * 本模块只做规范化与提示词文本，不碰 I/O；落盘在 services/talentLibrary。
 */

import {
  TRAIT_LIBRARY,
  findTraitByName,
  listAiTraits,
  registerAiTrait,
  restoreAiTraits,
  type TraitEntry,
  type TraitTierKey,
} from '@/shared/data/creationExtras';
import type { ContentGenre, WorldGenre } from '@/shared/data/worldGenres';
import { isGenreCompatible, resolveWorldGenre } from '@/shared/data/worldGenres';

/**
 * 每个角色（玩家与 NPC 同一口径）的特质/天赋条数：最少 1 条、最多 3 条。
 * 用户 2026-11-26 定：不写 0 条，也不许堆一堆。
 */
export const TRAIT_COUNT_MIN = 1;
export const TRAIT_COUNT_MAX = 3;

/** 每个新 NPC 的天赋上限（提示词与代码共用这一个数）——就是上面那个上限 */
export const TALENTS_PER_NPC = TRAIT_COUNT_MAX;

/** 存档里的天赋结构：字段名与 NPC 档案一致，界面直接读 */
export interface NpcTalent {
  名称: string;
  描述: string;
  加成: string;
}

/** 落盘用的最小结构（TraitEntry 的字段名是英文，存档里换成可读的也行，这里保持原字段便于回灌） */
export interface StoredAiTrait {
  id: string;
  name: string;
  description: string;
  effect: string;
  bonuses: string[];
  genre: ContentGenre;
  tier: TraitTierKey;
}

// -----------------------------------------------------------------------
// 一、落盘快照（I/O 在 services/talentLibrary）
// -----------------------------------------------------------------------

/** 只导出 AI 造的条目——内置条目来自代码，不必存 */
export function snapshotAiTraits(): StoredAiTrait[] {
  return listAiTraits().map(t => ({
    id: t.id,
    name: t.name,
    description: t.description,
    effect: t.effect,
    bonuses: t.bonuses,
    genre: t.genre,
    tier: t.tier,
  }));
}

/** 把库里存的条目灌回 TRAIT_LIBRARY（旧存档里已选的 trait_id 由 id 保活） */
export function restoreTalentDb(entries: unknown): number {
  if (!Array.isArray(entries)) return 0;
  restoreAiTraits(entries as Partial<TraitEntry>[]);
  return listAiTraits().length;
}


// -----------------------------------------------------------------------
// 二、NPC 天赋规范化
// -----------------------------------------------------------------------

function talentNameOf(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const name = o.名称 ?? o.name ?? o.名字;
    return typeof name === 'string' ? name.trim() : '';
  }
  return '';
}

function talentDescOf(raw: unknown): string {
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const desc = o.描述 ?? o.description ?? o.效果;
    return typeof desc === 'string' ? desc.trim() : '';
  }
  return '';
}

function talentBonusTextOf(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const o = raw as Record<string, unknown>;
  const raw2 = o.加成 ?? o.bonus ?? o.bonuses ?? o.属性;
  if (Array.isArray(raw2)) return raw2.map(v => String(v));
  if (typeof raw2 === 'string') return raw2.split(/[,，、]/).map(v => v.trim());
  // 有些模型会直接给 effects 数组
  if (Array.isArray(o.effects)) {
    return (o.effects as Array<Record<string, unknown>>)
      .map(e => {
        const target = e?.目标 ?? e?.名称;
        const value = Number(e?.数值);
        if (typeof target !== 'string' || !Number.isFinite(value) || value === 0) return '';
        return `${target}${value > 0 ? '+' : ''}${value}`;
      })
      .filter(Boolean);
  }
  return [];
}

export interface CanonicalizeOptions {
  /** 新造天赋要记到哪个世界观名下（决定它以后在哪些世界的创角列表里出现） */
  genre?: ContentGenre | WorldGenre;
}

export interface CanonicalizeResult {
  list: NpcTalent[];
  /** 本次新收进库的天赋名（调用方据此决定要不要落盘） */
  added: string[];
  /** 因为没名字被丢掉的数量 */
  dropped: number;
}

function resolveGenre(genre: ContentGenre | WorldGenre | undefined): ContentGenre {
  if (!genre) return '通用';
  return genre;
}

/**
 * 单条规范化：库里同名 → 用库里的描述与加成（库是唯一权威，防止同名不同强度）；
 * 库里没有 → 补全后入库，从此所有角色都能选到。
 *
 * 纯字符串条目（旧存档里的 `天赋: ["剑术"]`）不入库：它没有加成，也就无从「补完」，
 * 收进去只会在创角列表里堆一批 0 点的名字。
 */
export function canonicalizeNpcTalent(
  raw: unknown,
  options: CanonicalizeOptions = {},
): { talent: NpcTalent | null; added: string | null } {
  const name = talentNameOf(raw);
  if (!name) return { talent: null, added: null };

  const existed = findTraitByName(name);
  if (existed) {
    return {
      talent: {
        名称: existed.name,
        描述: existed.description || talentDescOf(raw),
        // 库里的加成是权威：AI 这次写「魅力+1」也按库里的「魅力+3」算
        加成: existed.bonuses.join(','),
      },
      added: null,
    };
  }

  if (!raw || typeof raw !== 'object') {
    return { talent: { 名称: name, 描述: '', 加成: '' }, added: null };
  }

  const bonusLabels = talentBonusTextOf(raw);
  const registered = registerAiTrait({
    name,
    description: talentDescOf(raw),
    bonusText: bonusLabels,
    genre: resolveGenre(options.genre),
  });
  if (!registered) return { talent: null, added: null };

  return {
    talent: {
      名称: registered.name,
      描述: registered.description,
      加成: registered.bonuses.join(','),
    },
    added: registered.name,
  };
}

/**
 * 整份 NPC 天赋列表规范化。input 可以是数组，也可以是 AI 常见的
 * 「天籁之声、过目不忘」这种字符串；重复名字只留第一条。
 * 超过 TRAIT_COUNT_MAX 条的按顺序截断（第 4 条起计入 dropped）。
 */
export function canonicalizeNpcTalents(
  input: unknown,
  options: CanonicalizeOptions = {},
): CanonicalizeResult {
  const items: unknown[] = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,，、;；]/).map(s => s.trim()).filter(Boolean)
      : [];

  const list: NpcTalent[] = [];
  const added: string[] = [];
  const seen = new Set<string>();
  let dropped = 0;

  for (const item of items) {
    if (list.length >= TRAIT_COUNT_MAX) {
      dropped += 1;
      continue;
    }
    const { talent, added: newName } = canonicalizeNpcTalent(item, options);
    if (!talent) {
      dropped += 1;
      continue;
    }
    const key = talent.名称.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(talent);
    if (newName) added.push(newName);
  }

  return { list, added, dropped };
}

// -----------------------------------------------------------------------
// 三、给提示词用的两块文本
// -----------------------------------------------------------------------

/**
 * 静态规则（进 businessRules，随核心规则每次发送）。
 * 这里不列名字——名字是动态的，见 talentDbPromptBlock。
 */
export const TALENT_DB_RULE_TEXT = `
[天赋库]
天赋不是随手写的标签,是一份越用越厚的库:同名天赋,加成必须一样。
- 每个新 NPC 给 ${TRAIT_COUNT_MIN}~${TRAIT_COUNT_MAX} 个天赋,伪随机:按身份/性格/出身挑最贴的,不要同一个方向(别三条全是打架或全是读书);超过 ${TRAIT_COUNT_MAX} 条的一律只留前 ${TRAIT_COUNT_MAX} 条
- **先查库**:下面「天赋库」里列出的名字可以直接用,名字照抄别改,加成与描述由系统按库补全,你不要另编一套
- **库里没有才新造**:新造必须同时给 名称 / 描述 / 加成(单项不超过 ±3、单条合计不超过 5,如"魅力+3,灵性+2"),系统会把新造的收进库,之后所有角色都能选到
- 已经出场的老 NPC 不要重排天赋;只有他显露了新本事,才追加一条
- 给不出具体加成的,不算天赋:写进 描述 或 性格特征
`.trim();

const TIER_ORDER: TraitTierKey[] = ['平庸', '普通', '稀有', '史诗', '传说'];

/**
 * 动态名字表（进每回合的状态速览）。只给名字不给加成：
 * 加成由 canonicalizeNpcTalents 按库补全，AI 没必要为此多花 token。
 */
export function talentDbPromptBlock(genre?: WorldGenre): string {
  const pool = listTalentDbEntries(genre);
  if (pool.length === 0) return '';

  const lines: string[] = [
    `# 天赋库（可直接选用，共 ${pool.length} 条；名字照抄，加成由系统按库补全）`,
  ];
  for (const tier of TIER_ORDER) {
    const names = pool.filter(t => t.tier === tier).map(t => t.name);
    if (names.length === 0) continue;
    lines.push(`${tier}: ${names.join('、')}`);
  }
  return lines.join('\n');
}

/**
 * 库里可出现在某世界观下的条目。
 * 不传 genre 时返回全部（创角页之外的场景，例如后台统计）。
 */
export function listTalentDbEntries(genre?: WorldGenre): TraitEntry[] {
  return genre ? TRAIT_LIBRARY.filter(t => isGenreCompatible(t.genre, genre)) : [...TRAIT_LIBRARY];
}

/** AI 新增条目的条数，供创角「AI 生成」分组与自检使用 */
export function aiTalentCount(): number {
  return listAiTraits().length;
}

/**
 * 从存档的 `世界` 对象推断世界观三分类。
 * 存档里的字段是 世界名称 / 世界纪元 / 世界背景，与 worldGenres 的口径不同名，
 * 这里做一次映射；推断不出时 resolveWorldGenre 会回落到「修仙」。
 */
export function genreOfSaveWorld(world: unknown): WorldGenre {
  const w = (world ?? {}) as Record<string, unknown>;
  const pick = (...keys: string[]): string | null => {
    for (const key of keys) {
      const v = w[key];
      if (typeof v === 'string' && v.trim()) return v;
    }
    return null;
  };
  return resolveWorldGenre({
    genre: w.genre,
    name: pick('世界名称', 'name', '名称'),
    era: pick('世界纪元', 'era', '纪元'),
    description: pick('世界背景', 'description', '背景'),
  });
}
