/**
 * 开局身份 → 宗门归属
 *
 * 背景：创角选的「外门弟子」「真传弟子」等身份只写进 角色.身份.开局身份，
 * 从不写 社交.宗门，于是势力页的 joined 永远是 false，身份栏与成员/藏经等
 * 标签全部隐藏。这里把「身份」翻成「宗门归属」，在世界铺好之后、开场剧情
 * 之前调用一次，落库到 社交.宗门。
 *
 * 口径（docs/势力口径改造-2026-11-17.md）：
 *   · 「弟子」是职位，不是势力名；必须有一个具体宗门名才算势力
 *   · 宗门名优先级：玩家在开局信息里填的 > 世界已有势力随机一个 > 按身份派生一个
 *   · 派生出来的宗门同时登记进 世界.信息.势力信息，保证势力页 baseSects 找得到档案
 */
import type { WorldFaction, WorldInfo } from '@/schema/game';
import { isRealFaction } from '@/engine/rules/sect/factionIdentity';
import { SECT_SYSTEM_VERSION } from '@/engine/rules/sect/sectMigration';

/** 开局身份的精简形状（与 CharacterBaseInfo.开局身份 对齐） */
type OpeningIdentity = {
  名称?: string;
  分类?: string;
  点数调整?: number;
  描述?: string;
  /** 玩家在开局信息里显式填写的宗门名；旧存档没有该字段 */
  宗门名称?: string;
  /** 是否由玩家明确指定宗门（没填则随机） */
  指定宗门?: boolean;
};

/** 解析结果 */
export interface IdentitySectPlan {
  /** 宗门类身份才需要落库 */
  shouldJoin: boolean;
  /** 最终宗门名 */
  sectName: string;
  /** 职位（外门弟子 / 内门弟子 / 真传弟子…） */
  position: string;
  /** 宗门名来源，便于日志与提示词说明 */
  source: 'input' | 'world' | 'derived';
  /** 需要新登记进世界势力表的势力（世界已有则 null） */
  newFaction: WorldFaction | null;
}

/** 宗门类身份的分类：修真门第 / 江湖门派 都算 */
const SECT_CATEGORY = /修真门第|江湖门派|宗门|门派/;

/** 明确不属于「当前仍属某宗门」的身份：弃徒 / 散修之类不自动落库 */
const NON_JOIN_IDENTITY = /弃徒|逐出|叛出|散修|无门无派|还俗|还乡|凡人|平民|孤儿|乞丐|奴仆|书生|医者|商贾|猎户|农户|矿工|江湖游侠|浪人/;

/** 职位判定：越靠前优先级越高 */
const POSITION_RULES: Array<[RegExp, string]> = [
  [/掌门亲传|入室弟子|真传|亲传/, '真传弟子'],
  [/长老独子|剑庐记名|内门/, '内门弟子'],
  [/外门|武童|学徒|抄录生|杂役/, '外门弟子'],
  [/记名弟子/, '记名弟子'],
];

/** 派生的宗门名：按世界观给一组稳定候选，避免每次开局都一个样 */
const DERIVED_NAMES: Record<string, string[]> = {
  仙侠: ['青云宗', '玄清门', '太虚剑派', '丹霞宗', '御剑阁', '碧游宫'],
  武侠: ['武当派', '少林寺', '峨眉派', '丐帮', '天鹰教', '神刀门'],
  都市: ['龙华集团', '天衡武馆', '玄门研究会', '九鼎资本', '青木武道社'],
  默认: ['青云宗', '玄清门', '太虚剑派', '丹霞宗', '万象阁'],
};

function asString(value: unknown): string {
  return String(value ?? '').trim();
}

/** 身份是否属于「开局已经在某宗门」这一类 */
export function isSectIdentity(identity: OpeningIdentity | null | undefined): boolean {
  if (!identity) return false;
  const name = asString(identity.名称);
  const category = asString(identity.分类);
  if (!name) return false;
  if (NON_JOIN_IDENTITY.test(name)) return false;
  return SECT_CATEGORY.test(category) || /(弟子|杂役|学徒|亲传|武童|记名|抄录生)/.test(name);
}

/** 从身份名推导职位 */
function resolvePosition(identity: OpeningIdentity): string {
  const name = asString(identity.名称);
  for (const [re, position] of POSITION_RULES) {
    if (re.test(name)) return position;
  }
  return '外门弟子';
}

/** 世界观 → 派生名候选 */
function namePool(genre: string): string[] {
  if (/武侠|江湖/.test(genre)) return DERIVED_NAMES.武侠;
  if (/都市|现代|科幻/.test(genre)) return DERIVED_NAMES.都市;
  if (/仙侠|修仙|玄幻|神话/.test(genre)) return DERIVED_NAMES.仙侠;
  return DERIVED_NAMES.默认;
}

/** 稳定伪随机：同一身份+世界不至于每次都同一个名字，但可复现 */
function pickRandom<T>(items: T[], seedText: string): T {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const idx = Math.abs(hash) % items.length;
  return items[idx];
}

/**
 * 生成落库计划。不改动入参，由调用方决定何时写入。
 *
 * @param identity 开局身份
 * @param worldInfo 已铺好的世界信息（会读它的 势力信息）
 * @param genre 世界观（仙侠 / 武侠 / 都市…）
 * @param seed 随机种子（角色名 + 身份名，保证可复现）
 */
export function planIdentitySect(
  identity: OpeningIdentity | null | undefined,
  worldInfo: WorldInfo | null | undefined,
  genre: string,
  seed: string,
): IdentitySectPlan {
  const empty: IdentitySectPlan = {
    shouldJoin: false,
    sectName: '',
    position: '',
    source: 'derived',
    newFaction: null,
  };
  if (!isSectIdentity(identity)) return empty;

  const position = resolvePosition(identity!);
  const raw = worldInfo as any;
  const factionList: any[] = Array.isArray(raw?.势力信息) ? raw.势力信息 : [];

  // 1) 玩家在开局信息里填了明确宗门名：优先照用
  const inputName = asString(identity!.宗门名称);
  if (inputName) {
    const existing = factionList.find((f) => asString(f?.名称) === inputName);
    return {
      shouldJoin: true,
      sectName: inputName,
      position,
      source: 'input',
      newFaction: existing ? null : makeFaction(inputName, position, genre),
    };
  }

  // 2) 世界已有真实势力：随机挑一个当本宗，避免凭空造势力
  const candidates = factionList.filter((f) => isRealFaction(f) && asString(f?.名称));
  if (candidates.length) {
    const picked = pickRandom(candidates, seed);
    return {
      shouldJoin: true,
      sectName: asString(picked.名称),
      position,
      source: 'world',
      newFaction: null,
    };
  }

  // 3) 世界没有可用势力：按世界观派生一个，并让调用方登记进世界势力表
  const derived = pickRandom(namePool(genre), seed);
  return {
    shouldJoin: true,
    sectName: derived,
    position,
    source: 'derived',
    newFaction: makeFaction(derived, position, genre),
  };
}

function makeFaction(name: string, position: string, genre: string): WorldFaction {
  const type = /武侠|江湖/.test(genre) ? '武林门派' : '修仙宗门';
  return {
    名称: name,
    类型: type,
    等级: '三流',
    描述: `主角开局所属${type}，身份为${position}。`,
    特色: '沿用开局身份设定',
    与玩家关系: '友好',
    声望值: 0,
  } as WorldFaction;
}

/**
 * 把计划落进存档：世界势力表 + 社交.宗门（当前宗门 / 成员信息 / 宗门档案）。
 * 已存在 社交.宗门 时不覆盖 —— 老存档或 AI 已写过就不动。
 */
export function applyIdentitySectToSave(
  saveData: any,
  plan: IdentitySectPlan,
  nowIso: string,
): boolean {
  if (!plan.shouldJoin || !plan.sectName || !saveData) return false;
  if (asString(saveData?.社交?.宗门?.当前宗门)) return false;

  // 新派生的宗门登记进世界势力，保证势力页 baseSects 能找到档案
  if (plan.newFaction) {
    if (!Array.isArray(saveData?.世界?.信息?.势力信息)) {
      if (!saveData.世界) saveData.世界 = {};
      if (!saveData.世界.信息) saveData.世界.信息 = {};
      saveData.世界.信息.势力信息 = [];
    }
    const exists = saveData.世界.信息.势力信息.some(
      (f: any) => asString(f?.名称) === plan.sectName,
    );
    if (!exists) saveData.世界.信息.势力信息.push(plan.newFaction);
  }

  const faction =
    (saveData?.世界?.信息?.势力信息 || []).find((f: any) => asString(f?.名称) === plan.sectName) ||
    plan.newFaction;

  if (!saveData.社交) saveData.社交 = {};
  saveData.社交.宗门 = {
    版本: SECT_SYSTEM_VERSION,
    当前宗门: plan.sectName,
    宗门档案: { [plan.sectName]: faction || plan.newFaction },
    成员信息: {
      宗门名称: plan.sectName,
      宗门类型: asString((faction as any)?.类型) || '修仙宗门',
      职位: plan.position,
      贡献: 0,
      关系: '友好',
      声望: 0,
      加入日期: nowIso,
      描述: asString((faction as any)?.描述),
    },
    宗门成员: {},
    宗门藏经阁: {},
    宗门贡献商店: {},
    宗门任务: {},
    宗门任务状态: {},
    内容状态: {
      [plan.sectName]: { 藏经阁已初始化: false, 贡献商店已初始化: false, 演变次数: 0 },
    },
  };
  return true;
}
