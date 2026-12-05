/**
 * 符篆的口径：把一门法术用符墨画在符纸上存起来，激发即发。
 *
 * 画符要三样：学会的法术、承得住那门法术的符纸、合得上法术路子的符墨。
 * 纸墨都按四阶定档，纸压不住、墨留不住就画不成；同一档里墨料越精，落笔越稳。
 * 拿高一阶的纸墨去画低阶法术，气机溢出纸面，反倒养出一张极品符。
 * 法力在画符时一次性灌进去（按法术原价的三倍），激发时只需一丝法力引动
 * （1 点，实战里忽略不计），所以符篆不挑人 —— 谁激发都是同一记。
 *
 * 数值照那门法术的登记值抄下来，封进纸里就是死的：
 * 不随施符者的法术威力加成、也不随那门法术后来练到哪一档而变。
 * 这里只算纯数据，不碰存档；界面与提示词共用这一套口径。
 */
import { costPointsOf } from '@/engine/rules/technique/spellEffect';
import type { CostVitals } from '@/engine/rules/technique/spellCost';
import { rankIndexOf, rankOf } from '@/engine/rules/technique/spellRank';

/** 激发一张符只消一丝法力：1 点，不必真扣 */
export const TALISMAN_ACTIVATE_COST = 1;

/** 激发那句的起头：符不撕不烧，法力一激便应手而出 */
export const TALISMAN_ACTIVATE_TEXT = '法力一激';

/**
 * 一档符纸：纸越讲究，压得住越高阶的法术。
 * 四档正对法术的四个大阶，纸与阶错配就画不成 —— 拿黄符纸去封上阶法术，纸先烧了。
 *
 * 黄、青、银、金说的是纸料自己呈现的颜色，不是纸的质地：
 * 黄符纸是黄麻，青符纸是青檀皮，银符纸掺了银丝草，金符纸上浮一层金色纸茸。
 */
export interface TalismanPaper {
  名: string;
  /** 能承住的大阶：1 低阶、2 中阶、3 高阶、4 上阶 */
  阶: 1 | 2 | 3 | 4;
  /** 画成之后的品质 */
  品质: '常见' | '精良' | '稀世' | '史诗';
  说明: string;
}

export const TALISMAN_PAPERS: TalismanPaper[] = [
  { 名: '黄符纸', 阶: 1, 品质: '常见', 说明: '黄麻纸，纸色土黄，边口毛糙，封得住低阶法术' },
  { 名: '青符纸', 阶: 2, 品质: '精良', 说明: '青檀皮纸，纸色泛青，吃墨，压得住中阶法术的气机' },
  { 名: '银符纸', 阶: 3, 品质: '稀世', 说明: '掺银丝草的厚纸，纸面泛银灰，高阶法术也撑得住' },
  { 名: '金符纸', 阶: 4, 品质: '史诗', 说明: '纸上浮一层金色纸茸，上阶法术一落笔便见雷光' },
];

/** 符墨的五行归属；「无」是杂料，哪一系都能蘸，气机却对不上 */
export type InkElement = '金' | '木' | '水' | '火' | '土' | '无';

/**
 * 一味符墨。同一阶里材质分粗料、正料、精料：粗料落笔发滞、失手多，
 * 精料吃得住气机，同一张纸画出来也稳。
 * 画符要用与法术同系的墨 —— 拿木性墨去画火符，气机拧着，十张里成不了一张。
 */
export interface TalismanInk {
  名: string;
  /** 这一味墨承得住的大阶 */
  阶: 1 | 2 | 3 | 4;
  属性: InkElement;
  /** 材质档次：1 粗料、2 正料、3 精料 */
  档次: 1 | 2 | 3;
  说明: string;
}

export const TALISMAN_INKS: TalismanInk[] = [
  // 低阶：坊市里论斤卖的粗料，炼气弟子用得起的就这几味
  { 名: '低阶妖兽血', 阶: 1, 属性: '无', 档次: 1, 说明: '杂兽放的血，哪一系都蘸得，气机却贴不上' },
  { 名: '灵矿粉末', 阶: 1, 属性: '金', 档次: 2, 说明: '灵矿磨下的细粉，沉，落笔发滞但压得住锋' },
  { 名: '草木青汁', 阶: 1, 属性: '木', 档次: 1, 说明: '青草榨的汁，色淡，隔日就褪成灰' },
  { 名: '百年藤汁', 阶: 1, 属性: '木', 档次: 2, 说明: '老藤断口渗的汁，黏，走笔时略拖' },
  { 名: '寒潭水', 阶: 1, 属性: '水', 档次: 1, 说明: '潭底舀的水，清得没半点杂色，干得慢' },
  { 名: '寒潭精', 阶: 1, 属性: '水', 档次: 2, 说明: '潭心沉下的一层精气，兑开色白，落纸不散' },
  { 名: '灶心炭', 阶: 1, 属性: '火', 档次: 1, 说明: '烧透的炭研成的黑，性燥，蘸多了会炸星' },
  { 名: '赤砂', 阶: 1, 属性: '火', 档次: 2, 说明: '赤色矿砂调开的墨，火性足，落纸就烫手' },
  { 名: '黄土浆', 阶: 1, 属性: '土', 档次: 1, 说明: '黄泥调水，稠，干后容易起裂' },
  { 名: '陈土膏', 阶: 1, 属性: '土', 档次: 2, 说明: '陈年黄土调成的膏，稠而不裂，土符的底子' },

  // 中阶：金丹往上的铺子才拿得出手，一味就够买一炉丹
  { 名: '妖兽心头血', 阶: 2, 属性: '无', 档次: 1, 说明: '二阶妖兽心口那一捧血，性杂，勉强通用' },
  { 名: '玄铁精粉', 阶: 2, 属性: '金', 档次: 2, 说明: '玄铁磨出的精粉，入墨后纸面微微发亮' },
  { 名: '百年藤髓', 阶: 2, 属性: '木', 档次: 2, 说明: '百年老藤心取出的髓，色碧，两个月内要用完' },
  { 名: '寒泉精', 阶: 2, 属性: '水', 档次: 2, 说明: '寒泉底结的一层精，兑开之后遇热不散' },
  { 名: '赤炎砂', 阶: 2, 属性: '火', 档次: 2, 说明: '火山口拣的砂，研开有火星，火符最认它' },
  { 名: '厚土膏', 阶: 2, 属性: '土', 档次: 2, 说明: '千年沉积的土膏，沉得压手，土符的底子' },

  // 高阶：这几种墨本身就要元婴以上才采得到
  { 名: '妖丹血', 阶: 3, 属性: '无', 档次: 2, 说明: '三阶妖丹里那点血气，什么符都能蘸一蘸' },
  { 名: '太白精金粉', 阶: 3, 属性: '金', 档次: 3, 说明: '太白精金研到极细，入纸不见粉，只见锋' },
  { 名: '万年木心膏', 阶: 3, 属性: '木', 档次: 3, 说明: '万年古木心榨的膏，开罐满室草木气' },
  { 名: '玄冰髓', 阶: 3, 属性: '水', 档次: 3, 说明: '万载玄冰化成的水，离冰一炷香就散' },
  { 名: '地心火砂', 阶: 3, 属性: '火', 档次: 3, 说明: '地火口收的砂，入墨后整张纸透着热气' },
  { 名: '九幽土精', 阶: 3, 属性: '土', 档次: 3, 说明: '幽土里凝出的精，沉到底，拂不开' },

  // 上阶：只在传说里流通，一斗墨换半座灵矿
  { 名: '化形妖血', 阶: 4, 属性: '无', 档次: 3, 说明: '化形妖兽的一碗血，性极杂，却能容下上阶气机' },
  { 名: '庚金之精', 阶: 4, 属性: '金', 档次: 3, 说明: '五金本源里析出的一点精，触之割指' },
  { 名: '建木灵髓', 阶: 4, 属性: '木', 档次: 3, 说明: '建木上取的一点髓，见风不凝' },
  { 名: '太阴真水', 阶: 4, 属性: '水', 档次: 3, 说明: '月华凝成的水，一滴落地即润三尺' },
  { 名: '太阳真火砂', 阶: 4, 属性: '火', 档次: 3, 说明: '日精炼成的砂，盛在玉匣里仍烫' },
  { 名: '山河土母', 阶: 4, 属性: '土', 档次: 3, 说明: '一山一河的土脉凝成的母土，重逾千斤' },
];

/** 符篆的小阶：同一大阶里也分画得成、画得差，纸墨溢档才出极品 */
export type TalismanGrade = '下品' | '中品' | '上品' | '精品' | '极品';

export const TALISMAN_GRADES: TalismanGrade[] = ['下品', '中品', '上品', '精品', '极品'];

/**
 * 小阶的威力按档定死：下品八成、中品九成、上品与原法术等同。
 * 精品要墨料极好、又赶上画符人那一下状态极佳，添一成；
 * 极品只有一条路：纸与墨都比法术高一阶，气机溢出纸面，添两成。
 */
export const TALISMAN_GRADE_FACTOR: Record<TalismanGrade, number> = {
  下品: 0.8,
  中品: 0.9,
  上品: 1,
  精品: 1.1,
  极品: 1.2,
};

export const TALISMAN_GRADE_TEXT: Record<TalismanGrade, string> = {
  下品: '比原法术弱两成',
  中品: '比原法术弱一成',
  上品: '与原法术等同',
  精品: '比原法术强一成',
  极品: '比原法术强两成',
};


const obj = (v: unknown): Record<string, any> =>
  (v && typeof v === 'object' ? (v as Record<string, any>) : {});

const int = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
};

/** 这门法术的原价消耗（点数）：决定画一次灌多少法力 */
export function spellCostPointsOf(spell: unknown, vitals?: CostVitals): number {
  const s = obj(spell);
  return costPointsOf(s.消耗 ?? obj(s.效果).消耗, vitals);
}

/** 大阶对应的纸档：低阶 1、中阶 2、高阶 3、上阶 4 */
export function paperTierOf(rank: unknown): 1 | 2 | 3 | 4 {
  return (rankIndexOf(rank) + 1) as 1 | 2 | 3 | 4;
}

/** 这门法术该用哪一档纸 */
export function paperOf(spell: unknown): TalismanPaper {
  const tier = paperTierOf(rankOf(spell));
  return TALISMAN_PAPERS.find((p) => p.阶 === tier) || TALISMAN_PAPERS[0];
}

/** 这一阶里最好的一档料是几档：低阶、中阶的顶尖就是正料，高阶往上才有精料 */
export function bestInkRankOf(tier: number): number {
  const pool = inksForTier(tier);
  return pool.length ? Math.max(...pool.map((i) => i.档次)) : 1;
}

/**
 * 这一味墨算不算好墨：在它自己那一阶里，已经是最讲究的一档。
 * 越阶的墨当然也算好墨 —— 只是没人舍得拿它画低一阶的符，出来的符还没那点墨值钱。
 */
export function isFineInk(ink: TalismanInk): boolean {
  return ink.档次 >= bestInkRankOf(ink.阶);
}

/** 这一档有哪几味墨 */
export function inksForTier(tier: number): TalismanInk[] {
  return TALISMAN_INKS.filter((i) => i.阶 === tier);
}

/** 按名字找纸：不认得就是 undefined */
export function paperByName(name: unknown): TalismanPaper | undefined {
  const n = String(name ?? '').trim();
  return n ? TALISMAN_PAPERS.find((p) => p.名 === n) : undefined;
}

/** 按名字找墨：不认得就是 undefined */
export function inkByName(name: unknown): TalismanInk | undefined {
  const n = String(name ?? '').trim();
  return n ? TALISMAN_INKS.find((i) => i.名 === n) : undefined;
}

/** 这门法术带哪几系 */
function spellElements(spell: unknown): string[] {
  const s = obj(spell);
  const raw = s.属性标签 ?? s.元素 ?? obj(s.效果).属性标签;
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[、，,;；\s]+/) : [];
  return list.map((e) => String(e).trim()).filter((e) => ELEMENT_KEYS.includes(e));
}

/** 墨与法术合不合：match 同系、plain 杂料、wrong 逆性 */
export type InkFit = 'match' | 'plain' | 'wrong';

export function inkFitOf(spell: unknown, ink: TalismanInk): InkFit {
  const tags = spellElements(spell);
  if (!tags.length) return 'match'; // 法术没标属性，就不拿属性难为人
  if (ink.属性 === '无') return 'plain';
  return tags.includes(ink.属性) ? 'match' : 'wrong';
}

/** 这门法术的默认配墨：同阶、同系、档次最高的那一味 */
export function defaultInkOf(spell: unknown): TalismanInk {
  const pool = inksForTier(paperTierOf(rankOf(spell)));
  const tags = spellElements(spell);
  const hit = pool.filter((i) => tags.includes(i.属性)).sort((a, b) => b.档次 - a.档次)[0];
  return hit || pool.find((i) => i.属性 === '无') || pool[0] || TALISMAN_INKS[0];
}

/** 这门法术该配什么墨（默认那一味） */
export function inkOf(spell: unknown): string {
  return defaultInkOf(spell).名;
}

/** 画符的选项：纸墨可以不写，不写就按这门法术该配的来 */
export interface DrawOptions {
  名称?: string;
  物品ID?: string;
  绘制等级?: string;
  数量?: number;
  /** 用哪一档纸，写纸名 */
  符纸?: string;
  /** 用哪一味墨，写墨名 */
  符墨?: string;
  /** 这一张的运气（0-100）：给了才判成没成，不给就按手上功夫给个稳妥结果 */
  掷点?: number;
}

/**
 * 画符的基础成功率只看那门法术练到哪一档 —— 熟不熟才是根子。
 * 初识还没摸熟，落笔就是废纸；掌握两成；精通五成；化境八成。没写等级的按初识算。
 */
export const DRAW_BASE_RATE: Record<string, number> = { 初识: 0, 掌握: 20, 精通: 50, 化境: 80 };

/** 那门法术练到哪一档，基础成功率就是多少 */
export function drawBaseRateOf(drawGrade: unknown): number {
  return DRAW_BASE_RATE[String(drawGrade ?? '').trim()] ?? 0;
}

/**
 * 纸墨的加减：纸越阶要多费气力（每阶 -22），墨越阶反倒好落笔（每阶 +8），
 * 墨料粗一级 -8，墨性不搭 -32，杂料 -12。
 * 纸墨压不住法术时直接是 0 —— 那不是难，是根本画不成。
 */
export const DRAW_RATE = {
  纸越阶: -22,
  墨越阶: 8,
  档次一级: 8,
  杂料: -12,
  逆性: -32,
  下限: 0,
  上限: 96,
};

function resolvePaper(spell: unknown, pick?: string): TalismanPaper {
  return paperByName(pick) || paperOf(spell);
}

function resolveInk(spell: unknown, pick?: string): TalismanInk {
  return inkByName(pick) || defaultInkOf(spell);
}

export function drawSuccessRate(spell: unknown, options?: DrawOptions): number {
  const tier = paperTierOf(rankOf(spell));
  const paper = resolvePaper(spell, options?.符纸);
  const ink = resolveInk(spell, options?.符墨);
  if (paper.阶 < tier || ink.阶 < tier) return 0;

  let rate = drawBaseRateOf(options?.绘制等级);
  if (paper.阶 > tier) rate += DRAW_RATE.纸越阶 * (paper.阶 - tier);
  if (ink.阶 > tier) rate += DRAW_RATE.墨越阶 * (ink.阶 - tier);
  rate += (ink.档次 - 2) * DRAW_RATE.档次一级;
  const fit = inkFitOf(spell, ink);
  if (fit === 'wrong') rate += DRAW_RATE.逆性;
  else if (fit === 'plain') rate += DRAW_RATE.杂料;
  return Math.max(DRAW_RATE.下限, Math.min(DRAW_RATE.上限, Math.round(rate)));
}

/** 这一笔画成什么样 */
export interface DrawOutcome {
  成功: boolean;
  成功率: number;
  符品?: TalismanGrade;
  威力系数?: number;
  /** 没画成的原因，一句话 */
  原因?: string;
}

/** 纸墨压不住的两句话：纸先烧，墨留不住气机 */
function unfitReason(spell: unknown, paper: TalismanPaper, ink: TalismanInk): string {
  const rank = rankOf(spell);
  const tier = paperTierOf(rank);
  if (paper.阶 < tier) return `${paper.名}压不住${rank}法术，纸先烧了`;
  return `${ink.名}太轻，留不住${rank}法术的气机`;
}

/**
 * 成符之后的成色。
 *
 * 成功率保的是「至少一张下品」；中品、上品都要靠偶然 —— 手感顺、墨料好些，
 * 才有两三成的机会往上走一档。墨料越精、墨越比法术讲究，这两成机会越大，封顶三成。
 * 够好的墨（在它自己那一阶里是最讲究的一档），再赶上掷点落在最前头那一小段，才出精品；
 * 纸墨都比法术高一阶，直接是极品 —— 规矩上出得来，只是没人会拿贵纸贵墨去画贱符。
 */
export const GRADE_CHANCE = {
  上品: { 基础: 0.12, 料加: 0.12, 越阶加: 0.05 },
  中品: { 基础: 0.2, 料加: 0.06, 越阶加: 0.03 },
  /** 上品、中品各封顶三成，剩下的全归下品 */
  上限: 0.3,
  /** 精料出手要挤进最前头这一段，才是精品 */
  精品线: 0.08,
};

/** 这一味墨能给出多少上品、中品的机会 */
export function gradeChanceOf(ink: TalismanInk, tier: number, fit: InkFit): { 上品: number; 中品: number } {
  if (fit === 'wrong') return { 上品: 0, 中品: 0 };
  const 料 = ink.档次 === 1 ? 0 : ink.档次 === 2 ? 0.5 : 1;
  const 越阶 = Math.max(0, ink.阶 - tier);
  const 上品 = Math.min(GRADE_CHANCE.上限, GRADE_CHANCE.上品.基础 + GRADE_CHANCE.上品.料加 * 料 + GRADE_CHANCE.上品.越阶加 * 越阶);
  const 中品 = Math.min(GRADE_CHANCE.上限, GRADE_CHANCE.中品.基础 + GRADE_CHANCE.中品.料加 * 料 + GRADE_CHANCE.中品.越阶加 * 越阶);
  // 杂料气机不贴，上品的门直接关死，只剩中品与下品
  return fit === 'plain' ? { 上品: 0, 中品 } : { 上品, 中品 };
}

function gradeOfDraw(args: {
  双越阶: boolean;
  精料: boolean;
  成功率: number;
  掷点: number;
  fit: InkFit;
  ink: TalismanInk;
  tier: number;
}): TalismanGrade {
  if (args.双越阶) return '极品';
  if (args.fit === 'wrong') return '下品';
  // 不掷点就当没有偶然：成功率只保下品
  if (args.掷点 < 0) return '下品';
  const 位置 = args.掷点 / Math.max(1, args.成功率);
  const { 上品, 中品 } = gradeChanceOf(args.ink, args.tier, args.fit);
  if (args.精料 && 位置 < GRADE_CHANCE.精品线) return '精品';
  if (位置 < 上品) return '上品';
  if (位置 < 上品 + 中品) return '中品';
  return '下品';
}

/**
 * 画这一张的结果。
 *
 * 先看纸墨压不压得住，再看掷点过不过成功线；跳过这两关才谈这一笔的成色。
 * 不给掷点就是平顺的一笔，成色按墨性给，偶然的那两档（精品）不出现。
 */
export function drawOutcome(spell: unknown, options?: DrawOptions): DrawOutcome {
  const tier = paperTierOf(rankOf(spell));
  const paper = resolvePaper(spell, options?.符纸);
  const ink = resolveInk(spell, options?.符墨);
  if (paper.阶 < tier || ink.阶 < tier) {
    return { 成功: false, 成功率: 0, 原因: unfitReason(spell, paper, ink) };
  }

  const 成功率 = drawSuccessRate(spell, options);
  if (成功率 <= 0) {
    return { 成功: false, 成功率, 原因: '手上没这个准头，落笔就是废纸' };
  }
  const roll = Number(options?.掷点);
  const hasRoll = Number.isFinite(roll);
  if (hasRoll && roll >= 成功率) {
    return { 成功: false, 成功率, 原因: '走笔失手，这张符废了' };
  }

  const 符品 = gradeOfDraw({
    双越阶: paper.阶 > tier && ink.阶 > tier,
    精料: isFineInk(ink),
    成功率,
    掷点: hasRoll ? roll : -1,
    fit: inkFitOf(spell, ink),
    ink,
    tier,
  });
  return { 成功: true, 成功率, 符品, 威力系数: TALISMAN_GRADE_FACTOR[符品] };
}

/** 画一张符要灌进去的法力：原价 ×3（一记封存，两记烧在纸上），最少 3 点 */
export function drawCostPoints(spell: unknown, vitals?: CostVitals): number {
  return Math.max(3, Math.round(spellCostPointsOf(spell, vitals) * 3));
}

/** 这一张是不是符篆 */
export function isTalisman(item: unknown): boolean {
  return String(obj(item).类型 ?? '').trim() === '符篆';
}

/**
 * 激发之后发生什么，一句话。
 * 没写招式就用封印的法术名兜底，没写数值就只写招式 —— 不替它编数。
 */
export function talismanEffectLine(item: unknown): string {
  const it = obj(item);
  const move = String(
    it.招式 || it.技能描述 || (it.封印法术 ? `放出封存的「${it.封印法术}」` : '') || it.使用效果 || '',
  ).trim();
  const 持续 = int(it.持续);
  const 伤害 = int(it.伤害);
  const 治疗 = int(it.治疗);
  const 距离 = int(it.距离);

  let line = move || '封着的法术应声而出';
  if (持续 > 0) line += ` ${持续} 秒`;
  if (伤害 > 0) line += `，造成 ${伤害} 点伤害`;
  if (治疗 > 0) line += `，恢复 ${治疗} 点血量`;
  if (距离 > 0) line += `，退出 ${距离} 丈`;
  return `${line}。`;
}

/** 完整一句：法力一激，后面接效果 */
export function talismanSentence(item: unknown): string {
  return `${TALISMAN_ACTIVATE_TEXT}，${talismanEffectLine(item)}`;
}

/** 一行小字：封着哪门法术、几阶几品（纸墨与画符人的手生不手生，详情里不摆） */
export function talismanSummary(item: unknown): string {
  const it = obj(item);
  const spell = String(it.封印法术 || '').trim();
  const rank = String(it.法术阶 || '').trim();
  const small = String(it.符品 || '').trim();
  const head = spell ? `封着「${spell}」` : '封着一记法术';
  const tier = [rank, small].filter(Boolean).join('');
  return tier ? `${head}（${tier}）` : head;
}

/**
 * 只有不是上品才提一句：上品与原法术等同，不必说；
 * 中品、下品各弱多少，极品强多少，写清省得玩家拿符当法术使。
 */
export function talismanTierText(item: unknown): string {
  const grade = String(obj(item).符品 || '').trim() as TalismanGrade;
  if (!grade || grade === '上品' || !TALISMAN_GRADE_TEXT[grade]) return '';
  return `这符${grade}，${TALISMAN_GRADE_TEXT[grade]}`;
}

/** 结算要看的目标：对方的五行点数与减伤 */
export interface TalismanTarget {
  /** 目标五行点数（灵根），只取符篆那几系的抗性 */
  元素点数?: Record<string, number>;
  /** 符篆封着的法术带哪几系；不写就按目标最厚的两系算，免得白送 */
  元素?: string[];
  /** 目标的防御减伤（0-90 的百分数） */
  减伤?: number;
}

export interface TalismanDamage {
  /** 抗性之后、减伤之前的伤害 */
  抗后: number;
  /** 抗性百分比：100 − 对方该系点数，下限 10 */
  抗性百分比: number;
  /** 防御减伤百分比（0-90） */
  减伤: number;
  /** 最终落到血量上的点数 */
  最终: number;
}

const ELEMENT_KEYS = ['金', '木', '水', '火', '土'];
const clampNum = (v: unknown, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : 0;
};

/**
 * 符篆的伤害结算。
 *
 * 只挨两刀，不加一分：对方同系灵根点数当抗性（100 − 点数额），再按防御减伤打折。
 * 施法者的灵根、功法加成、法术威力加成都不进这条式子 —— 力气在画符时定死了。
 * 例：登记 180 点，对方火 20、减伤 10% → 180 × 80% = 144，再 ×90% = 130。
 */
export function talismanDamage(raw: number, target?: TalismanTarget): TalismanDamage {
  const base = Math.max(0, Math.round(Number(raw) || 0));
  const points = (target?.元素点数 || {}) as Record<string, number>;
  const tags = (target?.元素 || []).filter((e) => ELEMENT_KEYS.includes(e));
  // 没标属性就取对方最厚的两系：符篆不带属性时也得挨一下针对
  const use = tags.length
    ? tags
    : [...ELEMENT_KEYS].sort((a, b) => (Number(points[b]) || 0) - (Number(points[a]) || 0)).slice(0, 2);

  const percentEach = use.map((e) => 100 - clampNum(points[e], 0, 100));
  const 抗性百分比 = Math.max(10, Math.round(percentEach.reduce((s, x) => s + x, 0) / (percentEach.length || 1)));
  const 抗后 = Math.max(1, Math.round(base * (抗性百分比 / 100)));
  const 减伤 = clampNum(target?.减伤, 0, 90);
  const 最终 = Math.max(1, Math.round(抗后 * (1 - 减伤 / 100)));
  return { 抗后, 抗性百分比, 减伤, 最终 };
}

/** 结算写成一句话，提示词与详情页共用 */
export function talismanDamageText(raw: number, target?: TalismanTarget): string {
  const d = talismanDamage(raw, target);
  return `${raw} 点 × 灵根抗性 ${d.抗性百分比}% × 防御减伤 ${100 - d.减伤}% = ${d.最终} 点`;
}

/** 极品符的纸墨都高一阶，成色自然抬一档 */
const QUALITY_LIFT: Record<string, { quality: string; grade: number }> = {
  常见: { quality: '精良', grade: 3 },
  精良: { quality: '稀世', grade: 5 },
  稀世: { quality: '史诗', grade: 6 },
  史诗: { quality: '传说', grade: 7 },
};

/** 画符时笔下的偏差，写成一句人话 */
const STROKE_TEXT: Record<TalismanGrade, string> = {
  下品: '起笔就虚了一分，符脚压得发飘',
  中品: '笔画略偏，尾锋收得不够利',
  上品: '笔画收得干净，边角没有洇开',
  精品: '墨色匀得像一层薄釉，笔笔都落在该落的地方',
  极品: '笔锋一收，纸面浮起一层极淡的光，这一笔已越过原法术',
};

/**
 * 画符：把一门法术抄成一件符篆物品（物品ID 由调用方按背包现状发）。
 * 纸墨压不住、或掷点没过成功线时返回 `{ 绘制失败: true }`，调用方别当物品塞进背包。
 */
export function drawTalisman(spell: unknown, options?: DrawOptions): Record<string, any> {
  const s = obj(spell);
  const outcome = drawOutcome(s, options);
  if (!outcome.成功) {
    return { 绘制失败: true, 原因: outcome.原因, 成功率: outcome.成功率 };
  }

  const 名称 = String(s.技能名称 || s.名称 || '法').trim();
  // 「火球术」画成符就叫火球符：术、咒一类尾字去掉，剩下的才是这门手法的名字
  const 符名 = 名称.replace(/[术咒法]$/, '') || 名称;
  const paper = resolvePaper(s, options?.符纸);
  const ink = resolveInk(s, options?.符墨);
  const rank = rankOf(s);
  const 符品 = outcome.符品 || '上品';
  const factor = TALISMAN_GRADE_FACTOR[符品];
  const qualityGrade: Record<string, number> = { 常见: 2, 精良: 3, 稀世: 5, 史诗: 6 };
  const baseQuality = 符品 === '极品' ? QUALITY_LIFT[paper.品质] || null : null;
  const 品质 = baseQuality || { quality: paper.品质, grade: qualityGrade[paper.品质] || 2 };
  const item: Record<string, any> = {
    名称: options?.名称 || `${符名}符`,
    类型: '符篆',
    品质,
    数量: Math.max(1, int(options?.数量 ?? 1)),
    描述: `${paper.名}上以${ink.名}画就的一道${名称}，${STROKE_TEXT[符品]}。`,
    封印法术: 名称,
    法术阶: rank,
    符品,
    成功率: outcome.成功率,
    符纸: paper.名,
    符墨: ink.名,
    使用效果: '',
  };
  if (factor !== 1) item.威力系数 = factor;
  if (options?.绘制等级) item.绘制等级 = options.绘制等级;
  if (options?.物品ID) item.物品ID = options.物品ID;
  // 属性标签照搬：结算时要拿它去对对方同系灵根
  if (Array.isArray(s.属性标签) && s.属性标签.length) item.属性标签 = [...s.属性标签];

  // 效果字段照抄登记值；只抄显式写了的，不在这里现算
  const box = obj(s.效果);
  const 招式 = String(s.招式 ?? box.招式 ?? '').trim();
  if (招式) item.招式 = 招式.split(/[，,；;。]/)[0].trim();
  const 类型 = String(box.类型 ?? s.效果类型 ?? '').trim();
  if (类型) item.效果类型 = 类型;
  // 伤害与治疗按小阶折：上品照抄，中品、下品要打折，极品添两成（持续与距离不折）
  for (const key of ['伤害', '治疗', '距离'] as const) {
    const n = int(box[key] ?? s[key]);
    if (n > 0) item[key] = factor !== 1 ? Math.max(1, Math.round(n * factor)) : n;
  }
  const 持续 = int(box.持续 ?? s.持续);
  if (持续 > 0) item.持续 = 持续;
  item.使用效果 = talismanSentence(item);
  return item;
}
