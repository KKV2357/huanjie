/**
 * 宗门页各标签共用的上下文：玩家名、世界宗门、领导地位、当前宗门、职位、贡献……
 * 取代旧版 6 个子组件各抄一遍的 computed（docs/功能页重写规格.md 8.3）。
 */
import { computed } from 'vue';
import type { NpcProfile, WorldFaction } from '@/schema/game';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { detectPlayerSectLeadership, isLeaderPosition } from '@/engine/rules/sect/sectLeadershipUtils';
import { validateAndFixSectDataList } from '@/engine/rules/world/generators/sectDataValidator';
import { formatRealmWithStage } from '@/engine/rules/technique/realmUtils';
import { loadWorldBook } from '@/engine/rules/world/worldBookService';
import { isRealFaction, looksLikeFactionName, normalizeFactionName } from '@/engine/rules/sect/factionIdentity';

/** 职位等级：决定藏经阁可进入的层 */
export const POSITION_LEVELS: Record<string, number> = {
  记名弟子: 0, 外门弟子: 1, 内门弟子: 2, 真传弟子: 3, 核心弟子: 4, 长老: 5, 太上长老: 6,
  副宗主: 6, 副掌门: 6, 宗主: 7, 掌门: 7,
};

export function positionLevel(pos: string): number {
  if (POSITION_LEVELS[pos] !== undefined) return POSITION_LEVELS[pos];
  const sorted = Object.entries(POSITION_LEVELS).sort((a, b) => b[1] - a[1]);
  for (const [k, lv] of sorted) if (pos.includes(k)) return lv;
  return -1;
}

/** 成员分组：高层 / 真传 / 内门 / 外门 */
export function memberCategory(position: string | undefined): '高层' | '真传' | '内门' | '外门' {
  const p = position || '';
  if (/宗主|掌门|长老|太上|堂主|峰主|殿主|执事|职事|护法|执法|上人|尊者|使者|督统|统领/.test(p)) return '高层';
  if (/真传|核心/.test(p)) return '真传';
  if (p.includes('内门')) return '内门';
  return '外门';
}

/**
 * 归一化宗门名：散修/无门派/路人一律返回空串。
 *
 * 判定口径统一在 utils/factionIdentity —— 那里还负责「村民/百姓/路人甲」这类
 * 压根没有门派的称呼，避免界面把普通 NPC 当成同门。
 */
export function normalizeSectName(raw: unknown): string {
  return normalizeFactionName(raw);
}

/**
 * 从当前世界书里挑出「势力」条目。
 *
 * 玩家口径：势力名单只能来自世界书 + 主角所属 + 正文提及，地图里的国家/地理点不算。
 * 这里只负责「世界书里有哪些势力」，是否显示由「有没有被提到」另行判定。
 */
function collectWorldBookFactions(): WorldFaction[] {
  let entries: any[] = [];
  try {
    entries = loadWorldBook()?.entries || [];
  } catch {
    return [];
  }
  const out: WorldFaction[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (!e || e.disable) continue;
    const name = normalizeFactionName(String(e.comment || '').trim() || String(e.key?.[0] || '').trim());
    if (!name || seen.has(name)) continue;
    if (!looksLikeFactionName(name)) continue;
    seen.add(name);
    out.push({
      名称: name,
      类型: '势力',
      描述: String(e.content || '').replace(/\s+/g, ' ').slice(0, 240),
      来源: '世界书',
    } as unknown as WorldFaction);
  }
  return out;
}

export function useSectContext() {
  const gs = useGameStateStore();

  const playerName = computed(() => String((gs.character as any)?.名字 || ''));
  const memberInfo = computed(() => gs.sectMemberInfo);
  const sectSystem = computed(() => gs.sectSystem as any);

  /**
   * 候选势力：世界势力表（已剔除国家/地理点）+ 世界书里识别出的势力。
   *
   * 这里**不做**「有没有被提到」的过滤，因为领导层检测（detectPlayerSectLeadership）
   * 需要看到完整名单；真正的可见列表在下面的 allSects。
   */
  const baseSects = computed<WorldFaction[]>(() => {
    const list = (gs.worldInfo as any)?.势力信息;
    const raw: any[] = Array.isArray(list) ? list : [];
    // 地图导入曾把 sub_regions（国家/省/州）逐条写成「势力」，老存档里可能还剩着 100 多条。
    // 这里在读取时剔除，不动存档数据 —— 玩家不该为历史导入行为被迫清档。
    const real = raw.filter((f) => isRealFaction(f));
    const fixed = validateAndFixSectDataList(real) as WorldFaction[];
    const seen = new Set(fixed.map((f) => normalizeFactionName((f as any).名称)));
    const merged = [...fixed];
    // 世界书里识别出的势力
    for (const wb of collectWorldBookFactions()) {
      const name = normalizeFactionName((wb as any).名称);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      merged.push(wb);
    }
    // 宗门档案：只有剧情真的提到过才会被 AI 建进来，属于「正文提及」这条来源
    const archives = sectSystem.value?.宗门档案;
    if (archives && typeof archives === 'object') {
      for (const [key, raw] of Object.entries(archives as Record<string, any>)) {
        const name = normalizeFactionName((raw as any)?.名称 || key);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        merged.push({
          ...(raw && typeof raw === 'object' ? raw : {}),
          名称: name,
          类型: String((raw as any)?.类型 || '势力'),
        } as WorldFaction);
      }
    }
    const order = ['超级', '一流', '二流', '三流', '末流'];
    const rank = (lv?: string) => {
      const i = order.findIndex((k) => (lv || '').includes(k));
      return i < 0 ? 999 : i;
    };
    return merged.sort((a, b) => rank(a.等级) - rank(b.等级));
  });

  const leader = computed(() => detectPlayerSectLeadership(playerName.value, baseSects.value, memberInfo.value));

  /**
   * 记忆 / 正文语料：用来判断某个势力「有没有被提到过」。
   * 只取最近若干条，避免每回合把整份存档拼成大字符串。
   */
  const recallCorpus = computed(() => {
    const parts: string[] = [];
    const mem = (gs as any).memory || {};
    for (const key of ['短期记忆', '中期记忆', '长期记忆', '隐式中期记忆']) {
      const arr = mem[key];
      if (!Array.isArray(arr)) continue;
      for (const item of arr.slice(-80)) {
        if (typeof item === 'string') parts.push(item);
        else if (item && typeof item === 'object') {
          parts.push(String((item as any).内容 ?? (item as any).摘要 ?? (item as any).正文 ?? ''));
        }
      }
    }
    const history = (gs as any).system?.历史?.叙事;
    if (Array.isArray(history)) {
      for (const msg of history.slice(-40)) {
        if (msg && typeof msg === 'object') parts.push(String((msg as any).内容 ?? ''));
      }
    }
    return parts.join('\n');
  });

  /** NPC 归属 / 宗门档案里出现过的势力名：这些势力必然「被提到过」 */
  const mentionedFactionNames = computed(() => {
    const set = new Set<string>();
    const add = (v: unknown) => {
      const n = normalizeFactionName(v);
      if (n) set.add(n);
    };
    for (const npc of Object.values((gs.relationships || {}) as Record<string, any>)) {
      add(npc?.势力归属);
      add(npc?.宗门);
    }
    const archives = sectSystem.value?.宗门档案;
    if (archives && typeof archives === 'object') {
      for (const key of Object.keys(archives)) add(key);
    }
    add(sectSystem.value?.当前宗门);
    return set;
  });

  /**
   * 当前宗门名。
   * 归一化很关键：存档里「无宗门」常被写成「无」或「散修」，
   * 之前直接拿它去和 NPC 的 势力归属 比对，会让所有同样写成「无」的路人
   * 都被当成同门列进势力事务。
   */
  const sectName = computed(() =>
    normalizeSectName(memberInfo.value?.宗门名称 || leader.value.sectName || sectSystem.value?.当前宗门),
  );
  const joined = computed(() => !!sectName.value);

  /**
   * 势力页真正显示的名单。
   *
   * 玩家的要求：不要凭空列一堆势力。只有「主角所属」「NPC 归属/宗门档案里出现过」
   * 「记忆或正文里提到过」的才算数；世界里存在但谁都没提过的势力不显示。
   * 这样既满足「世界书里有的才算势力」，也满足「主动提到才显示」。
   */
  const allSects = computed<WorldFaction[]>(() => {
    const own = sectName.value;
    const mentioned = mentionedFactionNames.value;
    const corpus = recallCorpus.value;
    return baseSects.value.filter((f) => {
      const name = normalizeFactionName((f as any).名称);
      if (!name) return false;
      if (own && name === own) return true;
      if (mentioned.has(name)) return true;
      return corpus.includes(name);
    });
  });

  const position = computed(() => String(leader.value.position || memberInfo.value?.职位 || '散修'));
  const contribution = computed(() => Number(memberInfo.value?.贡献 ?? 0) || 0);
  const reputation = computed(() => Number(memberInfo.value?.声望 ?? 0) || 0);
  const joinDate = computed(() => String(memberInfo.value?.加入日期 || ''));
  const isLeader = computed(() => leader.value.isLeader || isLeaderPosition(position.value));
  const level = computed(() => positionLevel(position.value));

  /** 当前宗门档案：优先宗门系统里的档案，其次世界势力 */
  const profile = computed<any>(() => {
    if (!sectName.value) return null;
    return sectSystem.value?.宗门档案?.[sectName.value] ?? allSects.value.find((f) => f.名称 === sectName.value) ?? null;
  });

  const leadership = computed<any>(() => {
    const l = profile.value?.领导层;
    return l && typeof l === 'object' && String(l.宗主 || '').trim() ? l : null;
  });

  const playerRealm = computed(() => {
    const r = (gs.attributes as any)?.境界;
    if (!r) return '未知';
    if (typeof r === 'string') return r;
    return `${r.名称 || ''}${r.阶段 || ''}`.trim() || '未知';
  });

  /** 同门：人物关系里势力归属为本宗的 NPC + 宗门成员名单里的名字 */
  const members = computed(() => {
    if (!sectName.value) return [];
    const rel = (gs.relationships || {}) as Record<string, NpcProfile & { 职位?: string; 宗门?: string }>;
    const list = Object.entries(rel)
      // NPC 侧也要归一化：写成「无」「散修」的散修、路人永远不算同门
      .filter(([, n]) => n && (normalizeSectName(n.势力归属) === sectName.value || normalizeSectName(n.宗门) === sectName.value))
      .map(([key, n]) => ({
        key,
        name: n.名字 || key,
        gender: String(n.性别 || '男'),
        position: n.职位 || '弟子',
        realm: formatRealmWithStage(n.境界),
        favor: Number(n.好感度 ?? 0),
        category: memberCategory(n.职位),
        known: true,
      }));
    const names = new Set(list.map((m) => m.name));
    const roster = sectSystem.value?.宗门成员?.[sectName.value];
    if (Array.isArray(roster)) {
      for (const raw of roster) {
        const name = String(typeof raw === 'string' ? raw : raw?.名字 || '').trim();
        if (!name || names.has(name)) continue;
        names.add(name);
        list.push({ key: name, name, gender: '', position: '同门', realm: '', favor: 0, category: '外门', known: false });
      }
    }
    return list;
  });

  const worldContext = computed(() => {
    const w = gs.worldInfo as any;
    return w ? { 世界名称: w.世界名称, 世界背景: w.世界背景, 世界纪元: w.世界纪元 } : null;
  });

  return {
    playerName, memberInfo, sectSystem, baseSects, allSects, leader, sectName, joined, position, contribution, reputation,
    joinDate, isLeader, level, profile, leadership, playerRealm, members, worldContext,
  };
}

export type SectContext = ReturnType<typeof useSectContext>;
