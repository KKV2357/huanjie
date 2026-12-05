/**
 * 先天八司，属性体系的唯一数据源。
 *
 * 顺序固定，界面、提示词、雷达图都按这个来：
 *   气血 · 体魄 · 灵性 · 精神 · 身法 │ 悟性 · 气运 · 魅力
 * 前五项是五维，随境界成长链增长；后三项是三命，先天注定，小境界不涨。
 * 魅力例外：每跨一个大境界按 8%/7%/6%/5%/4%/3%/2%/1% 递减乘一次
 * （凡人 10 → 练气 10.8 → 筑基 11.556 → 金丹 12.249），小境界仍不涨。
 *
 * 每项只主一件事，换算见 utils/fateDerived.ts：
 *   气血→血量｜体魄→防御值与减伤%｜灵性→法力｜精神→神识｜身法→移速
 *   悟性→修炼速度｜气运、魅力→事件判定
 *   三条恢复不归八司管，由境界决定（上限 × 5% × 恢复倍率）。
 *
 * 原名「根骨」拆成气血与体魄，另增身法。第 8 项原名「心性」，就是精神力的本体，
 * 凡人也有（恒为天赋值，不吃年龄线；修士每满 5 岁 +1），旧档的「心性」键由 FATE_ATTRIBUTE_ALIASES 继承；
 * 英文键沿用 temperament，只为不动创角组件与雷达图接口。
 * 存档字段是 先天八司 / 后天八司，旧档由 utils/eightSiMigration.ts 在载入时改写。
 * 只有「根骨」的老档，normalizeFateAttributes 会把该值同时给气血、体魄、身法，
 * 免得老角色的判定强度突变。
 */

export const FATE_ATTRIBUTES = [
  '气血', '体魄', '灵性', '精神', '身法', '悟性', '气运', '魅力',
] as const;
export type FateAttribute = (typeof FATE_ATTRIBUTES)[number];

/** 八项的统称（存字段名、提示词、界面标题共用） */
export const EIGHT_SI_NAME = '先天八司';

/** 前五项 = 五维（随境界成长链增长） */
export const FATE_WU_WEI = ['气血', '体魄', '灵性', '精神', '身法'] as const;
/** 后三项 = 三命（天定，进阶不增长） */
export const FATE_SAN_MING = ['悟性', '气运', '魅力'] as const;

export const FATE_GROUP_NAMES = ['五维', '三命'] as const;
export type FateGroupName = (typeof FATE_GROUP_NAMES)[number];

/** 两组的说明（提示词与界面提示共用） */
export const FATE_GROUP_DESCRIPTIONS: Record<FateGroupName, string> = {
  五维: '气血、体魄、灵性、精神、身法。肉身与灵性五项，随境界成长链（小境界 +增量、大境界 ×乘量）增长。',
  三命: '悟性、气运、魅力。先天注定，只能靠逆天宝材 / 道具 / 服饰类功法改动；其中魅力会随大境界跃升按比例微涨，小境界不涨。',
};

/** 某一项属于哪一组（五维 / 三命） */
export function fateGroupOf(attr: FateAttribute | string): FateGroupName {
  return (FATE_SAN_MING as readonly string[]).includes(String(attr)) ? '三命' : '五维';
}

export const FATE_ATTRIBUTES_EN = [
  'vitality', 'physique', 'spirituality', 'temperament', 'agility', 'comprehension', 'fortune', 'charm',
] as const;
export type FateAttributeEn = (typeof FATE_ATTRIBUTES_EN)[number];

export const FATE_CN_TO_EN: Record<FateAttribute, FateAttributeEn> = {
  气血: 'vitality',
  体魄: 'physique',
  灵性: 'spirituality',
  精神: 'temperament',
  身法: 'agility',
  悟性: 'comprehension',
  气运: 'fortune',
  魅力: 'charm',
};

export const FATE_EN_TO_CN: Record<FateAttributeEn, FateAttribute> = {
  vitality: '气血',
  physique: '体魄',
  spirituality: '灵性',
  temperament: '精神',
  agility: '身法',
  comprehension: '悟性',
  fortune: '气运',
  charm: '魅力',
};

/**
 * 面向玩家的八司作用说明（创角页、判定帮助、提示词共用）
 *
 * 口径以「一项管一件事」为准，不要写成「什么都沾一点」：
 * 气血管血，体魄管防与回血，身法管跑，灵性管蓝，悟性管修炼，
 * 气运/魅力/精神三条走事件判定（精神另管神识那条「第二条命」）。
 */
export const FATE_ATTRIBUTE_DESCRIPTIONS: Record<FateAttribute, string> = {
  气血: '决定血量。血量 = 气血刻度 × 10（刻度 = 天赋基数走境界成长链：凡人×2 入练气，小境界加增量、大境界乘倍率），气血越厚血量上限越高。',
  体魄: '决定防御值与减伤%。防御值 = 体魄 × 2，减伤% = 100×7×体魄÷(7×体魄+3000)，体魄 1000 时减伤 70%。',
  灵性: '决定法力值。法力 = 灵性 × 10；凡人灵性再高也开不了法力槽。回法速度交给境界，不看灵性。',
  精神: '决定神识，兼管事件判定。神识 = 精神 × 10，它就是「精力」，也是「第二条命」：凡人也有，但只能内用（脑内思考、专注、记性），出不了体；修士能把神识外放成一件无形无质的探头，人在屋里也能看清门外，外放半径上限（米）= 精神值（精神 10 → 10 米），消耗按**实际盯住的距离**算（每米每秒 1 点），可以收窄，不必一直全开。分档：跌破 60% 疲惫、50% 困倦、40% 站着都能睡着、30% 倒头就睡（一放松即睡，但还能靠意志强撑）、10% 强制关机（大脑断电，意志再强也挡不住），归零即死——凡人与修士一律身死。恢复：休息一小时回「5% + (精神−10)×0.1%」的神识总量，精神 10 睡满 8 小时正好回 40%。另有年龄线（只对修士）：每满 5 岁 +1 点，额外值、不参与倍率、不封顶；凡人恒为天赋值。',
  身法: '决定移速。移速 = 身法 × 2，实际速度 = 移速 ÷ 4 = 身法 ÷ 2。这个速度是「持续全速」：凡人身法 10 → 移速 20 → 5 m/s 是长跑级的全力奔跑（不是散步，也不是 50m 爆发）；修士则是向双腿灌注灵力后的全速奔跑或御空飞行，渡劫后期身法 1000 → 移速 2000 → 500 m/s。追击、脱身、长途赶路、抢先后手的快慢都看身法。',
  悟性: '决定修炼速度。悟性天定，非逆天宝材不可增，进阶不会提升。',
  气运: '决定事件判定。机缘、掉落、遇险、贵人相助等一切带随机性的事都受气运左右。',
  魅力: '决定事件判定。初见观感、说服、议价、招揽等社交类判定受魅力左右。普通人（凡人）长相平均 10 点、凡俗上限 20 点（那是凡人尺度，修士乘算会越过 20）；修仙者每跨一次大境界按 8%/7%/6%/5%/4%/3%/2%/1% 逐境递减乘算（小境界不涨），凡人 10 → 练气 10.8 → 筑基 11.556 → 金丹 12.249……。服饰类道具在此基础上浮动：外套类加算 -1.0~+1.0（破衣烂衫会拉低魅力，体面华服才加），内衣类乘算 -10%~+10%（粗劣破旧的同样扣分）；两者互斥、外套优先。',
};

/**
 * 八司与派生点数一律「截断取整」展示，**不做四舍五入**（用户 2026-11-18 定）。
 *
 * 内部仍保留小数（魅力 10.8 → 11.556 的递推、服饰 +0.5 都要用），只在显示层截断：
 * 12.749 → 12、9.999 → 9、0.4 → 0。
 */
export function fateDisplayInt(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

/**
 * 历史属性 / 战斗属性 → 先天八司。
 * 词条属性串、装备增幅、天赋效果的旧键都经此归一，避免同一语义散落多处。
 */
export const FATE_ATTRIBUTE_ALIASES: Record<string, FateAttribute> = {
  // 旧根骨以血量寿命为主，作为单点兜底归入气血；旧存档拆分见 normalizeFateAttributes
  根骨: '气血', root_bone: '气血',
  // 气血
  气血: '气血', 血量上限: '气血', 恢复: '气血', 寿命: '气血', vitality: '气血',
  // 体魄
  体魄: '体魄', 体质: '体魄', 物防: '体魄', 物攻: '体魄', 物理穿透: '体魄',
  防御: '体魄', 抗毒: '体魄', 抗打击: '体魄', 护甲: '体魄', 减伤: '体魄',
  STR: '体魄', CON: '体魄', physique: '体魄',
  // 身法
  身法: '身法', 脚力: '身法', 敏捷: '身法', 闪避: '身法', 逃遁: '身法',
  赶路: '身法', 逃跑: '身法', 速度: '身法', DEX: '身法', agility: '身法',
  // 灵性
  灵性: '灵性', 法力: '灵性', 法攻: '灵性', 法术穿透: '灵性', 灵气: '灵性', spirituality: '灵性',
  // 悟性（「神识」不再是悟性的别名：神识是精神派生出来的独立数值，见 fateDerived.ts）
  悟性: '悟性', 惟性: '悟性', INT: '悟性', SPI: '悟性', comprehension: '悟性',
  // 精神（第 8 项，原名「心性」，旧档键必须继续认）
  心性: '精神', 精神: '精神', 法防: '精神', 法术防御: '精神', 意志: '精神',
  精神力: '精神', temperament: '精神',
  // 气运 / 魅力
  气运: '气运', 运气: '气运', LUK: '气运', fortune: '气运',
  魅力: '魅力', charm: '魅力',
};

/**
 * 先天八司单项上限：**20 点**（用户 2026-11-18 定，原为 10）。
 * 凡人平均 10 点是「标准人」，练满 20 就是天赋异禀；创建角色时单项也只能加到 20。
 * 后天八司同样是 20，两者从此同尺度。
 */
export const FATE_MAX_PER_ITEM = 20;
export const FATE_TOTAL_MAX = FATE_ATTRIBUTES.length * FATE_MAX_PER_ITEM; // 160
export const FATE_ACQUIRED_MAX_PER_ITEM = 20;
export const FATE_ACQUIRED_TOTAL_MAX = FATE_ATTRIBUTES.length * FATE_ACQUIRED_MAX_PER_ITEM; // 160

export type FateAttributes = Record<FateAttribute, number>;
export type FateAttributesEnglish = Record<FateAttributeEn, number>;

/** 生成 8 项齐全的属性对象 */
export function createFateAttributes(value = 0): FateAttributes {
  return Object.fromEntries(FATE_ATTRIBUTES.map(k => [k, value])) as FateAttributes;
}

export function createFateAttributesEnglish(value = 0): FateAttributesEnglish {
  return Object.fromEntries(FATE_ATTRIBUTES_EN.map(k => [k, value])) as FateAttributesEnglish;
}

/**
 * 读取任意来源的八司/八司对象，补齐 8 项并兼容旧档。
 * - 缺失项取 fallback
 * - 旧「根骨」同时继承给 气血 / 体魄 / 身法
 * - 旧英文键 root_bone 同上
 * - 历史战斗属性别名按 FATE_ATTRIBUTE_ALIASES 累加
 */
export function normalizeFateAttributes(raw: unknown, fallback = 0): FateAttributes {
  const out = createFateAttributes(fallback);
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;

  const read = (key: string): number | null => {
    const v = src[key];
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  for (const key of FATE_ATTRIBUTES) {
    const n = read(key);
    if (n !== null) out[key] = n;
  }

  // 旧档根骨拆分：三项都继承原值，避免老角色判定强度突变
  const legacy = read('根骨') ?? read('root_bone');
  if (legacy !== null) {
    for (const key of ['气血', '体魄', '身法'] as const) {
      if (read(key) === null) out[key] = legacy;
    }
  }

  // 历史战斗属性别名（只在存在时累加，不覆盖上面已读到的正式键）
  for (const [alias, key] of Object.entries(FATE_ATTRIBUTE_ALIASES)) {
    if (alias === '根骨' || alias === 'root_bone' || (FATE_ATTRIBUTES as readonly string[]).includes(alias)) continue;
    if (read(alias) === null) continue;
    out[key] += read(alias)!;
  }

  return out;
}

/** 中文八司 → 英文八司（创角组件 / 雷达图等旧接口） */
export function convertFateToEnglish(raw: unknown): FateAttributesEnglish {
  const cn = normalizeFateAttributes(raw, 0);
  return Object.fromEntries(
    FATE_ATTRIBUTES.map(k => [FATE_CN_TO_EN[k], cn[k]]),
  ) as FateAttributesEnglish;
}

/** 英文八司 → 中文八司 */
export function convertFateToChinese(raw: unknown): FateAttributes {
  const out = createFateAttributes(0);
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const en of FATE_ATTRIBUTES_EN) {
    const v = src[en];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) out[FATE_EN_TO_CN[en]] = n;
  }
  // 旧预设的 root_bone
  const legacy = src.root_bone;
  if (legacy !== undefined && legacy !== null && legacy !== '') {
    const n = Number(legacy);
    if (Number.isFinite(n)) {
      for (const key of ['气血', '体魄', '身法'] as const) {
        if (src[FATE_CN_TO_EN[key]] === undefined) out[key] = n;
      }
    }
  }
  return out;
}
