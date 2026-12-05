/**
 * 五行灵根体系 —— 全项目唯一的权威定义。
 *
 * 设计要点（第十三轮重构，删除「灵体 / 体质」，改为纯评级）：
 *   1. 每人天生具五行（金木水火土），各有一份点数，五者之和不得超过 100 点（底层硬规则）。
 *   2. 能否修仙只看「单项最高点数」：须有某一项 ≥10 点方可引气入体；
 *      即使 金9/木9/水9/火9/土9 共 45 点，因无一项满十，仍是凡人，无法修仙。
 *   3. 修炼速度与评级无关，按「所修功法对应元素点数」取档：10 点 = 1.0x、每多十点 +0.1x、100 点 = 1.9x；
 *      通用 / 无属性功法取最高元素速度（cultivationSpeedForTechnique / elementCultivationSpeed）。
 *   4. 修仙界评级（仅评价，不含机制加成）：单项 ≥10 废灵根、≥30 伪灵根、≥50 中灵根、≥70 地灵根、≥90 天灵根；
 *      皆不足十为无灵根（凡人）。评级只用于叙事与展示，不改变修炼速度。
 *   5. 五行点数合计上限 100，各点 1:1 计入总点数消耗（无免费点数）：如 金80/木10/水5/火2/土3 = 100 点（合法）。
 *   6. 功法 / 法术带五行属性标签，单项 ≥10 的元素与标签有交集即可修炼（canPractice）。
 *   7. 元素作抗性结算（不设相克）：某系法术伤害% = 100 + 施法者该元素点数 − 目标该元素点数，
 *      如 A 水18 打 B 水28 → 90%（elementResistance）。
 *   8. 世界分布：约 95% 的人五行总点数不足 10，约 99% 的人单项不足 10 无法修仙，仅约 1% 能踏上仙路。
 *
 * 本文件不依赖任何业务代码；data / store / service / prompt 都从这里取规则。
 */

/** 五行属性 */
export type ElementKey = '金' | '木' | '水' | '火' | '土';

/** 固定顺序：所有组合、命名、排序都按这个次序，保证「金木」不会写成「木金」 */
export const ELEMENT_ORDER: ElementKey[] = ['金', '木', '水', '火', '土'];

export interface ElementMeta {
  key: ElementKey;
  /** 相性说明（写进提示词与 UI） */
  flavor: string;
  color: string;
}

export const ELEMENT_META: Record<ElementKey, ElementMeta> = {
  金: { key: '金', flavor: '锋锐无匹，长于攻伐、御器、破坚', color: '#d4af37' },
  木: { key: '木', flavor: '生机盎然，长于疗愈、缠缚、催生', color: '#3fae6c' },
  水: { key: '水', flavor: '绵延不绝，长于变化、久战、渗透', color: '#3f7fd4' },
  火: { key: '火', flavor: '焚尽八荒，长于爆发、灼烧、熔炼', color: '#d9534f' },
  土: { key: '土', flavor: '厚德载物，长于防御、镇压、承载', color: '#a9773f' },
};

export const ELEMENT_KEYS: ElementKey[] = [...ELEMENT_ORDER];

export const isElementKey = (v: unknown): v is ElementKey =>
  typeof v === 'string' && (ELEMENT_ORDER as string[]).includes(v);

/** 五行相克（仅备查/展示，伤害结算已改为同元素抗性，不再使用此表） */
export const ELEMENT_COUNTER: Record<ElementKey, ElementKey> = {
  金: '木',
  木: '土',
  土: '水',
  水: '火',
  火: '金',
};

/** 五行相生：金生水、水生木、木生火、火生土、土生金（备查，用于文案与未来扩展） */
export const ELEMENT_GENERATES: Record<ElementKey, ElementKey> = {
  金: '水',
  水: '木',
  木: '火',
  火: '土',
  土: '金',
};

/** 被谁克（反查表） */
export const ELEMENT_COUNTERED_BY: Record<ElementKey, ElementKey> = (() => {
  const out = {} as Record<ElementKey, ElementKey>;
  for (const a of ELEMENT_ORDER) out[ELEMENT_COUNTER[a]] = a;
  return out;
})();

// ============================================================================
//                       复合属性（风 / 雷 / 光 / 暗 / 血）
// ============================================================================

/**
 * 复合属性：**不是第六种元素**，是「两种五行同时具备才成立」的衍生态。
 *
 * 玩家口径（2026-11-18）：
 *   风 = 水 + 金｜雷 = 火 + 金｜光 = 木 + 火｜血 = 木 + 土｜暗 = 水 + 土
 *   「风系功法就要同时具备水灵根和金灵根」——注意是**同时具备**，不是任选其一。
 *   还可以更复合：光暗诀需木水火土四种、风雷诀需水金火三种、五行诀需五种俱全。
 *
 * 所以判定从「标签与灵根有交集」（OR）改成「所需五行**全部**具备」（AND）。
 * 单元素功法的结论不变（只要那一样），双元素 / 复合功法才真正变严格。
 */
export type CompositeElementKey = '风' | '雷' | '光' | '暗' | '血';

/** 复合属性的固定展示顺序（与五行分开排：五行在前，复合在后） */
export const COMPOSITE_ORDER: CompositeElementKey[] = ['风', '雷', '光', '血', '暗'];

export interface CompositeElementMeta {
  key: CompositeElementKey;
  /** 必须**同时**具备的五行灵根 */
  所需: ElementKey[];
  /** 五行机理（写进提示词，让模型讲得出为什么） */
  机理: string;
  /** 相性说明 */
  flavor: string;
  color: string;
}

export const COMPOSITE_ELEMENTS: Record<CompositeElementKey, CompositeElementMeta> = {
  风: {
    key: '风',
    所需: ['金', '水'],
    机理: '金生水、金主气；「金风」即秋风，清气与水汽激荡成风',
    flavor: '轻捷多变，长于疾行、闪避、绵密切割',
    color: '#4fb8a8',
  },
  雷: {
    key: '雷',
    所需: ['金', '火'],
    机理: '火克金，剧烈碰撞迸发雷霆',
    flavor: '至刚至烈，长于破防、镇邪、瞬杀',
    color: '#8b6fd6',
  },
  光: {
    key: '光',
    所需: ['木', '火'],
    机理: '木生火，薪火相传、光耀四方',
    flavor: '堂皇正大，长于净化、疗愈、驱邪',
    color: '#e3c25c',
  },
  血: {
    key: '血',
    所需: ['木', '土'],
    机理: '肝木藏血、脾土统血，血肉之躯',
    flavor: '以血养功，长于续命、淬体、燃血爆发',
    color: '#b04a4a',
  },
  暗: {
    key: '暗',
    所需: ['水', '土'],
    机理: '水土浑浊下沉，幽冥无光',
    flavor: '幽深难测，长于隐遁、侵蚀、噬魂',
    color: '#5b5f7a',
  },
};

/** 功法 / 法术可用的全部属性标签：五行 + 复合 */
export type TechniqueElementKey = ElementKey | CompositeElementKey;

export const TECHNIQUE_ELEMENT_KEYS: TechniqueElementKey[] = [...ELEMENT_ORDER, ...COMPOSITE_ORDER];

export const isCompositeElementKey = (v: unknown): v is CompositeElementKey =>
  typeof v === 'string' && (COMPOSITE_ORDER as string[]).includes(v);

export const isTechniqueElementKey = (v: unknown): v is TechniqueElementKey =>
  isElementKey(v) || isCompositeElementKey(v);

/** 属性的展示色：五行取 ELEMENT_META，复合取 COMPOSITE_ELEMENTS */
export function elementColorOf(key: unknown): string {
  const k = String(key ?? '');
  if (isElementKey(k)) return ELEMENT_META[k].color;
  if (isCompositeElementKey(k)) return COMPOSITE_ELEMENTS[k].color;
  return '#8a8f98';
}

/**
 * 归一功法 / 法术的属性标签：五行与复合都认，按「五行在前、复合在后」的固定序去重。
 * 与 `normalizeElementTags`（只认五行）的区别：这里保留「风」「雷」「光」「血」「暗」。
 */
export function normalizeTechniqueTags(tags: unknown): TechniqueElementKey[] {
  const list = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(/[、,，/|\s]+/)
      : [];
  const found = new Set<TechniqueElementKey>();
  for (const raw of list) {
    const s = String(raw ?? '');
    if (!s) continue;
    for (const k of TECHNIQUE_ELEMENT_KEYS) if (s.includes(k)) found.add(k);
  }
  return TECHNIQUE_ELEMENT_KEYS.filter((k) => found.has(k));
}

/**
 * 一组标签「到底需要哪些五行灵根」。
 * 复合标签展开成它的两种五行，再与普通标签取并集。
 *   例：['风'] → ['金','水']；['风','火'] → ['金','水','火']；['水','金'] → ['金','水']
 */
export function requiredRootsOf(tags: unknown): {
  五行: ElementKey[];
  复合: CompositeElementKey[];
} {
  const keys = normalizeTechniqueTags(tags);
  const roots = new Set<ElementKey>();
  const composites: CompositeElementKey[] = [];
  for (const k of keys) {
    if (isCompositeElementKey(k)) {
      composites.push(k);
      for (const e of COMPOSITE_ELEMENTS[k].所需) roots.add(e);
    } else {
      roots.add(k);
    }
  }
  return { 五行: ELEMENT_ORDER.filter((e) => roots.has(e)), 复合: composites };
}

/** 缺哪几系灵根（都具备则返回空数组） */
export function missingRootsOf(rootElements: unknown, tags: unknown): ElementKey[] {
  const mine = new Set((Array.isArray(rootElements) ? rootElements : []).filter(isElementKey));
  return requiredRootsOf(tags).五行.filter((e) => !mine.has(e));
}

/**
 * 需求文案：「水、金」/「木、水、火、土」；带复合属性时补一句由来。
 * 例：['风'] → 「水、金（风）」；['风','雷'] → 「水、金、火（风雷）」
 */
export function elementRequirementText(tags: unknown): string {
  const req = requiredRootsOf(tags);
  if (!req.五行.length) return '无属性';
  const base = req.五行.join('、');
  return req.复合.length ? `${base}（${req.复合.join('')}）` : base;
}

/** 复合度 = 需要的五行样数（1 表示单元素，2 表示双系，3+ 表示多元素复合） */
export function compositeDegreeOf(tags: unknown): number {
  return requiredRootsOf(tags).五行.length;
}

/**
 * 复合功法的最低层数（→ 境界天花板，见 techniqueLayers.REALM_CAP_BY_LAYERS）。
 *
 * 玩家口径：「这种复合属性的功法通常都是高阶的功法，至少能修炼到金丹期；
 * 风雷复合、光暗复合、五行复合这种最低不会低于化神期。」
 *   · 单元素 → 1 层起（不设限）
 *   · 双系复合（风 / 雷 / 光 / 血 / 暗，或任意两个五行）→ ≥ 3 层（金丹）
 *   · 三系以上（风雷诀 / 光暗诀 / 五行诀）→ ≥ 5 层（化神）
 */
export function minLayersForTags(tags: unknown): number {
  const n = compositeDegreeOf(tags);
  if (n >= 3) return 5;
  if (n === 2) return 3;
  return 1;
}


// ============================================================================
//                          五行点数 / 评级模型
// ============================================================================

/**
 * 五行点数合计的硬上限。
 *
 * 这是角色的底层设定，不是「建议值」：任意两个角色比较灵根时，比的都是这 100 点怎么分。
 * 金80/木10/水5/火2/土3 = 100 合法；金30/木30/水30/火30/土30 = 150 非法。
 */
export const MAX_ROOT_TOTAL_POINTS = 100;

/** 单项上限：任一项最高 100 点（占满全部额度） */
export const MAX_ELEMENT_POINTS = 100;

/** 五行点数：每个元素 0~100，五者之和 ≤ 100（底层上限见 MAX_ROOT_TOTAL_POINTS） */
export type ElementPoints = Record<ElementKey, number>;

/** 全零点数（无灵根） */
export function zeroPoints(): ElementPoints {
  return { 金: 0, 木: 0, 水: 0, 火: 0, 土: 0 };
}

/** 五点之和（用于总点数 / 天道点消耗 / 上限校验） */
export function sumElementPoints(p: ElementPoints): number {
  return ELEMENT_ORDER.reduce((s, e) => s + Math.max(0, Math.min(MAX_ELEMENT_POINTS, p[e] || 0)), 0);
}

/**
 * 总额度是否已用完 —— 创角界面据此禁用「+」按钮。
 * @param p 当前点数
 * @param extra 打算再加多少（默认 1）
 */
export function exceedsRootBudget(p: ElementPoints, extra = 1): boolean {
  return sumElementPoints(p) + Math.max(0, extra) > MAX_ROOT_TOTAL_POINTS;
}

/**
 * 按总额度夹取：逐项保留，但合计不超过 MAX_ROOT_TOTAL_POINTS。
 * 用于 AI 回填 / 老存档读取 —— 万一模型或历史数据给出 150 点，这里会削到 100。
 */
export function clampPointsToBudget(p: ElementPoints): ElementPoints {
  const out = { ...p };
  let over = sumElementPoints(out) - MAX_ROOT_TOTAL_POINTS;
  // 从最高的那一项开始削，尽量保留灵根的形态（谁高谁仍然是主元素）
  while (over > 0) {
    const top = ELEMENT_ORDER.reduce((best, e) => (out[e] > out[best] ? e : best), ELEMENT_ORDER[0]);
    if (out[top] <= 0) break;
    const cut = Math.min(out[top], over);
    out[top] -= cut;
    over -= cut;
  }
  return out;
}

/** 把任意输入收敛为合法的 0~100 整数点数；越界即夹紧，非数按 0 处理 */
export function clampPoints(input: Partial<Record<ElementKey, number>> | null | undefined): ElementPoints {
  const out = zeroPoints();
  if (input && typeof input === 'object') {
    for (const e of ELEMENT_ORDER) {
      const v = (input as Record<string, unknown>)[e];
      const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
      out[e] = Math.max(0, Math.min(MAX_ELEMENT_POINTS, n));
    }
  }
  return out;
}

// ——— 灵根评级（仅修仙界评价，与修炼速度无关） ————————————————————

export type SpiritRootGrade = '天灵根' | '地灵根' | '中灵根' | '伪灵根' | '废灵根' | '无灵根';

export interface SpiritRootGradeMeta {
  name: SpiritRootGrade;
  /** 该评级要求的「单项最高点数」下限 */
  min: number;
  color: string;
  desc: string;
}

/**
 * 评级由「单项最高点数」决定（与总和无关，也不影响修炼速度）：
 *   ≥10 废灵根 → ≥30 伪灵根 → ≥50 中灵根 → ≥70 地灵根 → ≥90 天灵根；皆不足十为无灵根（凡人）。
 */
export const SPIRIT_ROOT_GRADES: SpiritRootGradeMeta[] = [
  { name: '天灵根', min: 90, color: '#f0c75e', desc: '单项满九十，万中无一的仙苗。' },
  { name: '地灵根', min: 70, color: '#9b8cf0', desc: '单项满七十，资质上佳。' },
  { name: '中灵根', min: 50, color: '#5aa9e6', desc: '单项满五十，可堪造就。' },
  { name: '伪灵根', min: 30, color: '#3fae6c', desc: '单项满三十，勉强可修。' },
  { name: '废灵根', min: 10, color: '#8a8f98', desc: '单项满十，聊胜于无。' },
  { name: '无灵根', min: 0, color: '#6b7280', desc: '单项皆不足十，凡人之资，无法修仙。' },
];

/** 单项最高点数 */
export function maxElementPoints(points: ElementPoints): number {
  return ELEMENT_ORDER.reduce((m, e) => Math.max(m, Math.max(0, Math.min(100, points[e] || 0))), 0);
}

/** 由点数推导灵根评级（只看单项最高点，不看总和） */
export function spiritRootGrade(points: ElementPoints): SpiritRootGrade {
  const m = maxElementPoints(points);
  if (m >= 90) return '天灵根';
  if (m >= 70) return '地灵根';
  if (m >= 50) return '中灵根';
  if (m >= 30) return '伪灵根';
  if (m >= 10) return '废灵根';
  return '无灵根';
}

export function spiritRootGradeMeta(grade: SpiritRootGrade): SpiritRootGradeMeta {
  return SPIRIT_ROOT_GRADES.find((g) => g.name === grade) ?? SPIRIT_ROOT_GRADES[SPIRIT_ROOT_GRADES.length - 1];
}

/**
 * 可修行的元素：单项点数 ≥ 10。
 * 注意是「单项」而非总和——金9/木9/水9/火9/土9 共 45 点仍无一项满十，无法修仙。
 */
export function practiceElements(points: ElementPoints): ElementKey[] {
  return ELEMENT_ORDER.filter((e) => (points[e] || 0) >= 10);
}

/** 别名：与 practiceElements 同义，供旧调用方使用 */
export const elementsFromPoints = practiceElements;

/**
 * 单元素修炼速度：10 点 = 1.0x，每多十点 +0.1x，封顶 1.9x（100 点）。
 * 不足 10 点（无法修行该系）返回 0。
 */
export function elementCultivationSpeed(points: number): number {
  const p = Math.max(0, Math.min(100, Math.floor(points)));
  if (p < 10) return 0;
  const tier = Math.floor(p / 10); // 10→1, 20→2, ... 100→10
  const speed = 1.0 + (tier - 1) * 0.1;
  return Math.min(1.9, Math.round(speed * 10) / 10);
}

/** 五系中最高修炼速度（仅计单项 ≥10 的可修元素；无则 0） */
export function maxCultivationSpeed(points: ElementPoints): number {
  return ELEMENT_ORDER.reduce((m, e) => {
    const p = points[e] || 0;
    return p >= 10 ? Math.max(m, elementCultivationSpeed(p)) : m;
  }, 0);
}

/**
 * 按「所修功法属性」计算修炼速度：
 *   · 功法带属性标签 → 取所需五行里**最高**的那一项点数对应速度（与通用功法同口径，
 *     这样复合功法不会因为多了一项要求就凭空变慢，也不会比单系更快）；
 *   · 通用 / 无标签功法 → 取五系中最高速度（同样只计 ≥10 者）
 * 例：水20/土10 —— 水功法 1.1x；土 10 点可修土系（1.0x）；通用功法按最高（水20）1.1x。
 * 复合：水50/金20 修「风」→ 取最高（水50）1.5x。
 */
export function cultivationSpeedForTechnique(points: ElementPoints, techniqueTags: unknown): number {
  const tags = requiredRootsOf(techniqueTags).五行;
  if (!tags.length) return maxCultivationSpeed(points);
  let best = 0;
  for (const t of tags) {
    // 复合功法要「全备」：缺任何一系就根本修不动，不能靠最强的那一系浑水摸鱼
    if ((points[t] || 0) < 10) return 0;
    best = Math.max(best, elementCultivationSpeed(points[t] || 0));
  }
  return best; // 0 表示该灵根无法修此系功法
}

/**
 * 创角总点数消耗：各元素每 1 点即消耗 1 点总点数（1:1），无免费点数。
 * 例：金80/木10/水5/火2/土3 → 消耗 100 点。上限 100（五行合计不可超过）。
 */
export function spiritRootPointsCost(totalPoints: number): number {
  return Math.max(0, Math.min(MAX_ROOT_TOTAL_POINTS, Math.floor(totalPoints)));
}

/** 评级稀有度（用于旧 rarity 字段） */
function gradeRarity(grade: SpiritRootGrade): number {
  switch (grade) {
    case '天灵根': return 5;
    case '地灵根': return 4;
    case '中灵根': return 3;
    case '伪灵根': return 2;
    case '废灵根': return 1;
    default: return 0;
  }
}

/** 主元素（点数最高者） */
function dominantElement(points: ElementPoints): ElementKey {
  return ELEMENT_ORDER.reduce((best, e) => ((points[e] || 0) > (points[best] || 0) ? e : best), ELEMENT_ORDER[0]);
}

/** 由点数生成灵根展示名：评级·主元素（无灵根则「无灵根」） */
export function rootNameFromPoints(points: ElementPoints, grade?: SpiritRootGrade): string {
  const g = grade ?? spiritRootGrade(points);
  if (g === '无灵根') return '无灵根';
  return `${g}·${dominantElement(points)}`;
}

/** 由点数生成灵根描述（评级仅为评价，不影响速度） */
export function rootDescriptionFromPoints(points: ElementPoints, grade: SpiritRootGrade, practice: ElementKey[]): string {
  const main = dominantElement(points);
  if (!practice.length) {
    return `五行单项最高仅 ${main}${points[main] ?? 0} 点，皆不足十，凡人之资，无法引气入体、踏入仙路。`;
  }
  const detail = ELEMENT_ORDER.filter((e) => (points[e] || 0) > 0)
    .map((e) => `${e}${points[e]}点`)
    .join('、');
  const meta = spiritRootGradeMeta(grade);
  // [本地改造] 不再向玩家解释「评级只是评价、与修炼速度无关」——
  // 那是底层规则（速度按所修功法对应元素点数算），界面只需要给结论，不需要教学。
  return `${detail}。单项最高 ${main}${points[main]} 点，评为「${grade}」，${meta.desc}` +
    `可修${practice.join('、')}系功法。`;
}

/**
 * 去掉灵根描述里「评级只是评价、与修炼速度无关」这类底层规则说明。
 *
 * 评级与修炼速度的关系是程序内部的换算口径（速度按所修功法对应元素点数取档），
 * 玩家只需要看到「金10点、评为废灵根、可修金木水系功法」这个结论。
 * 但早期提示词让模型把规则顺带写进了 描述，存档里因此长期带着这句教学话术；
 * 这里在展示前逐句过滤，老存档也一并干净。
 */
export function stripRootRuleNotes(raw: string): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  const kept = text
    .split(/(?<=[。；])/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((sentence) => {
      // 只针对「评级 / 修炼速度」这对关系的解释，其余句子一律保留
      const aboutGrade = /评级|评价/.test(sentence);
      const aboutSpeed = /修炼速度|修练速度/.test(sentence);
      const saysIrrelevant = /无关|不影响|不代表|仅作|只是|仅仅/.test(sentence);
      if (aboutGrade && aboutSpeed) return false;
      if (aboutSpeed && saysIrrelevant) return false;
      if (aboutGrade && saysIrrelevant && /速度/.test(sentence)) return false;
      return true;
    })
    .join('');
  return kept.trim();
}

/**
 * `pointsToSpiritRoot` 的返回结构。
 * 以前写成 `import('@/schema').SpiritRoot`，一句内联类型导入就把整个 types 图
 * （连带 apiProviders 这类带 .png 依赖的模块）拖进了任何引用本文件的编译单元；
 * 这里改用本文件自带的结构类型，字段与 SpiritRoot 完全一致，赋值时按结构化兼容即可。
 * 本文件因此保持「零依赖」，可以被纯逻辑测试单独编译。
 */
export interface SpiritRootView {
  id: number;
  name: string;
  tier: string;
  属性: ElementKey[];
  五行点数: ElementPoints;
  description: string;
  cultivation_speed: string;
  special_effects: string[];
  base_multiplier: number;
  talent_cost: number;
  rarity: number;
  /** 与 CreationDataSource 一致（本模块是纯数据叶子，不引入 types 依赖） */
  source: 'local' | 'custom';
}

/**
 * 把一份五行点数收敛为完整的 SpiritRoot 对象（供存档 / 展示 / 创角预算使用）。
 * 旧字段（tier / 属性 / base_multiplier / talent_cost / cultivation_speed）均由点数推导，
 * 保证下游读取这些字段的代码继续可用，而五行点数才是唯一权威来源。
 */
export function pointsToSpiritRoot(points: ElementPoints, opts?: { id?: number; name?: string }): SpiritRootView {
  // 单项夹 0~100 之后还要过一遍总额度：任何入口（AI 回填、随机兜底、老存档）
  // 都不允许产出「五项合计超过 100」的灵根。
  const p = clampPointsToBudget(clampPoints(points));
  const practice = practiceElements(p);
  const grade = spiritRootGrade(p);
  const sum = sumElementPoints(p);
  const speed = maxCultivationSpeed(p);
  const name = opts?.name || rootNameFromPoints(p, grade);
  return {
    id: opts?.id ?? 0,
    name,
    tier: grade,
    属性: [...practice],
    五行点数: p,
    description: rootDescriptionFromPoints(p, grade, practice),
    cultivation_speed: speed ? `${speed.toFixed(1)}x` : '—',
    special_effects: practice.map((e) => `${e}系亲和`),
    base_multiplier: speed || 1.0,
    talent_cost: spiritRootPointsCost(sum),
    rarity: gradeRarity(grade),
    source: 'local',
  };
}

/**
 * 旧 SpiritRoot（只有 属性、无 五行点数）反向合成点数：
 *   首个属性按旧层级给主值（天95/地75/中·三55/伪35/废20），其余属性给 20 点，
 *   确保旧档里能修仙的 NPC 至少保留「单项 ≥10」的可修资格。
 */
export function spiritRootToPoints(
  root: { 属性?: string[]; 五行点数?: ElementPoints; tier?: string | null } | null | undefined,
): ElementPoints {
  if (root?.五行点数) return clampPoints(root.五行点数);
  const p = zeroPoints();
  const els = ((root?.属性 as ElementKey[]) || []).filter(isElementKey);
  const tierMain: Record<string, number> = { 天灵根: 95, 地灵根: 75, 中灵根: 55, 三灵根: 55, 伪灵根: 35, 废灵根: 20 };
  const mainVal = tierMain[String(root?.tier ?? '').trim()] ?? 20;
  els.forEach((e, i) => {
    p[e] = i === 0 ? mainVal : Math.max(p[e], 20);
  });
  return p;
}

/** 随机一份可修仙的五行点数（总和 10~100，保证至少一项 ≥10） */
export function randomElementPoints(): ElementPoints {
  const total = 10 + Math.floor(Math.random() * 91); // 10..100
  const bins = [0, 0, 0, 0, 0];
  const main = 10 + Math.floor(Math.random() * (total - 9)); // 10..total（保证单项 ≥10）
  const mainIdx = Math.floor(Math.random() * 5);
  bins[mainIdx] = main;
  let remainder = total - main;
  let guard = 0;
  while (remainder > 0 && guard++ < 1000) {
    const j = Math.floor(Math.random() * 5);
    if (bins[j] < 100) {
      bins[j]++;
      remainder--;
    }
  }
  const p = {} as ElementPoints;
  ELEMENT_ORDER.forEach((e, i) => (p[e] = bins[i]));
  return p;
}

// ============================================================================
//                          组合与命名（兼容辅助）
// ============================================================================

/** 按五行固定次序排序 + 去重 */
export function sortElements(elements: unknown[]): ElementKey[] {
  const set = new Set(elements.filter(isElementKey));
  return ELEMENT_ORDER.filter((e) => set.has(e));
}

/** 枚举 n 个属性的全部组合（按五行次序） */
export function elementCombos(n: number): ElementKey[][] {
  const out: ElementKey[][] = [];
  const pick = (start: number, acc: ElementKey[]) => {
    if (acc.length === n) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < ELEMENT_ORDER.length; i++) {
      acc.push(ELEMENT_ORDER[i]);
      pick(i + 1, acc);
      acc.pop();
    }
  };
  pick(0, []);
  return out;
}

// ============================================================================
//                        属性反解（存档 / 旧数据兼容）
// ============================================================================

/**
 * 旧档 / AI 输出里只给了名字、没给点数的灵根，按此表反解为五行属性。
 * 涵盖旧版特殊灵根（血/光/暗/冰/雷/风）与若干异种灵根，使其不致变成「无灵根」。
 * [R53] 风改成「水+金」（原为木），与复合属性表统一；雷/光/血/暗本来就是对的。
 */
const ROOT_NAME_TO_ELEMENTS: Record<string, ElementKey[]> = {
  血灵根: ['木', '土'],
  光灵根: ['木', '火'],
  暗灵根: ['水', '土'],
  冰灵根: ['水', '金'],
  雷灵根: ['火', '金'],
  风灵根: ['水', '金'],
  毒灵根: ['木', '水'],
  骨灵根: ['土'],
  混沌灵根: ['金', '木', '水', '火', '土'],
  虚空灵根: ['水', '金'],
  时间灵根: ['金', '水'],
  星辰灵根: ['金', '火'],
  阴阳灵根: ['水', '火'],
  双生灵根: ['水', '火'],
  天妒之体: ['金', '木', '水', '火', '土'],
};

/**
 * 从任意形态的灵根数据里反解五行属性。
 * 依次尝试：数组 → 对象的 属性/五行/五行点数/elements → 字符串名字 → 特殊姓名表 → 逐字扫描。
 * 返回按五行次序排好的属性数组；解不出时返回 []。
 */
export function parseRootElements(input: unknown, depth = 0): ElementKey[] {
  if (!input || depth > 3) return [];

  if (Array.isArray(input)) return sortElements(input);

  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    // 新模型：直接给出五行点数
    if (obj.五行点数 && typeof obj.五行点数 === 'object') {
      return practiceElements(clampPoints(obj.五行点数 as ElementPoints));
    }
    for (const key of ['属性', '五行', 'elements', '属性标签', '灵根属性']) {
      const v = obj[key];
      if (Array.isArray(v) && v.length) return sortElements(v);
      if (typeof v === 'string' && v.trim()) return parseRootElements(v, depth + 1);
    }
    for (const key of ['名称', 'name', '灵根', '灵根名称']) {
      if (obj[key]) {
        const els = parseRootElements(obj[key], depth + 1);
        if (els.length) return els;
      }
    }
    return [];
  }

  const text = String(input).trim();
  if (!text) return [];
  if (text === '随机灵根' || text === '未知灵根' || text === '无灵根' || text === '无') return [];

  // 专名优先（血灵根 / 光灵根 …）
  const bare = text.replace(/[（(].*?[)）]/g, '').replace(/灵根$/, '').trim();
  for (const [name, els] of Object.entries(ROOT_NAME_TO_ELEMENTS)) {
    if (text.includes(name) || bare === name.replace(/灵根$/, '')) return sortElements(els);
  }

  // 「五行 / 杂灵根 / 五灵根」= 五行俱全
  if (/五行|五灵根|杂灵根/.test(text)) return [...ELEMENT_ORDER];

  // 逐字扫描（「金木火灵根」「金、木、火」都能认）
  const found = ELEMENT_ORDER.filter((e) => text.includes(e));
  if (found.length) return sortElements(found);

  return [];
}

// ============================================================================
//                          功法 / 法术 属性标签
// ============================================================================

/** 把「水系」「水属性」都归一成「水」 */
export function normalizeElementTag(tag: unknown): ElementKey | null {
  if (typeof tag !== 'string') return null;
  const t = tag.trim().replace(/[系属]$/, '').replace(/属性$/, '');
  return isElementKey(t) ? t : null;
}

/** 归一后去重排序；认不出的标签直接丢弃 */
export function normalizeElementTags(tags: unknown): ElementKey[] {
  const list = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(/[、,，/|\s]+/)
      : [];
  return sortElements(list.map(normalizeElementTag).filter(Boolean) as ElementKey[]);
}

/**
 * 能否修炼 / 施展。
 *
 * **[R53] 从「有交集」改成「全备」**：复合属性是「两种五行同时具备」才成立的衍生态，
 * 所以标签要求的那几系灵根必须**全部** ≥10 点，缺一样都修不了。
 *   · ['水'] → 只要有水；
 *   · ['风'] = ['水','金'] → 水、金都得有；
 *   · ['木','水','火','土']（光暗诀）→ 四系俱全；
 *   · 通用功法（《炼气诀》这类）任何灵根都能修。
 *
 * 对单元素功法结论与旧规则完全一致，只有多标签 / 复合功法变严。
 */
export function canPractice(
  rootElements: ElementKey[],
  techniqueTags: unknown,
  options: { universal?: boolean } = {},
): boolean {
  if (options.universal) return true;
  const need = requiredRootsOf(techniqueTags).五行;
  if (!need.length) return true;
  if (!rootElements.length) return false;
  return need.every((e) => rootElements.includes(e));
}

// ============================================================================
//                              元素抗性结算
// ============================================================================

export interface ElementResistanceDetail {
  element: ElementKey;
  /** 施法者该元素点数 */
  attackPoints: number;
  /** 目标该元素点数（抗性） */
  resistPoints: number;
  /** 该元素的伤害百分比（100 + 攻 − 抗） */
  percent: number;
}

export interface ElementResistanceResult {
  /** 最终伤害倍率（0.9 = 90%） */
  multiplier: number;
  details: ElementResistanceDetail[];
  /** 一句话结论，可直接写进提示词或 UI */
  summary: string;
}

/**
 * 元素抗性结算（取消五行相克，改为「同元素点数对抗」）：
 *   某系法术伤害% = 100 + 施法者该元素点数 − 目标该元素点数。
 *   例：修士A 水18 打 修士B 水28 → 100 + 18 − 28 = 90%。
 *   多属性法术取各元素百分比的平均；下限 10%（元素不足 10 点不可修该系，通常不计入）。
 */
export function elementResistance(
  techniqueElements: unknown,
  attackerPoints: ElementPoints,
  defenderPoints: ElementPoints,
): ElementResistanceResult {
  const a = clampPoints(attackerPoints);
  const d = clampPoints(defenderPoints);
  const tags = normalizeElementTags(techniqueElements);
  const els = tags.length ? tags : ELEMENT_ORDER.filter((e) => (a[e] || 0) >= 10);

  if (!els.length) {
    return { multiplier: 1, details: [], summary: '无属性法术，按 100% 结算' };
  }

  const details: ElementResistanceDetail[] = els.map((e) => {
    const ap = a[e] || 0;
    const rp = d[e] || 0;
    return { element: e, attackPoints: ap, resistPoints: rp, percent: 100 + ap - rp };
  });

  const avg = details.reduce((s, x) => s + x.percent, 0) / details.length;
  const percent = Math.max(10, Math.round(avg));
  const multiplier = percent / 100;

  const base = details
    .map((x) => `${x.element}：100 + ${x.attackPoints} − ${x.resistPoints} = ${x.percent}%`)
    .join('；');
  const summary = details.length > 1 ? `${base}（取均 ${percent}%）` : base;

  return { multiplier, details, summary };
}

/** 按抗性倍率取整伤害（四舍五入，最少 1 点） */
export function applyElementResistance(damage: number, result: ElementResistanceResult): number {
  const n = Number(damage);
  if (!Number.isFinite(n)) return damage;
  return Math.max(1, Math.round(n * result.multiplier));
}

// ============================================================================
//                          给提示词用的规则文本
// ============================================================================

/** 灵根体系说明（创角 / 初始化 / 状态注入共用） */
export const SPIRIT_ROOT_RULE_TEXT =
  '灵根即五行点数：每人天生具金木水火土五种元素，各有一份点数，五者之和不得超过 100 点（各点 1:1，无免费点数；金80/木10/水5/火2/土3=100 合法，五项各30=150 非法）。' +
  '能否修仙只看「单项最高点数」：须有某一项 ≥10 点方可引气入体；即使 金9/木9/水9/火9/土9 共 45 点，因无一项满十，仍是凡人，无法修仙。' +
  '修仙界按单项最高点数评级（仅作评价，与修炼速度无关）：≥10 为废灵根、≥30 为伪灵根、≥50 为中灵根、≥70 为地灵根、≥90 为天灵根；皆不足十为无灵根。' +
  '修炼速度与评级无关，按所修功法对应元素点数取档（该系须 ≥10 方可修；10-19 点为 1.0 倍，每多十点 +0.1 倍，100 点为 1.9 倍），通用功法取最高元素速度。' +
  '世人绝大多数是凡人：约 95% 的人五行总点数不足 10，约 99% 的人单项不足 10、无法修仙，仅约 1% 有某一项满十而踏入仙路。';

/** 功法 / 法术属性标签规则 */
export const TECHNIQUE_ELEMENT_RULE_TEXT =
  '每本功法与每道法术都至少带 1 个属性标签，取值只能来自「金木水火土」与「风雷光血暗」；' +
  '法术的属性必须与所属功法相适配，只能取功法已有的属性，不得出现功法之外的属性' +
  '（如《长虹剑诀》标「金」，其「长虹贯日」「剑气决」只能标「金」或「金+火」这类功法已含的组合）。' +
  '**判据是「全备」而不是「有交集」**：功法要求哪几系灵根，修士就必须**同时**具备哪几系（各 ≥10 点）。' +
  '单标签如《寒冰诀》标「水」，只有水满十者能修；标「水、火」的双系功法，水火**都要**满十，缺一不可修；' +
  '五行皆不足十者，连最低级的单系功法也修不了。只有《炼气诀》这类入门功法可标「通用」，任何灵根皆可修（其法术可不带属性）。' +
  '修士强修灵根不全的功法，应当走火入魔、经脉受损，不可视为成功。';

/**
 * 复合属性规则文本（风雷光血暗 + 多元素复合）。
 * 说明「为什么是这两系」比列结论更重要 —— 模型据此才能在正文里讲得通。
 */
export const COMPOSITE_ELEMENT_RULE_TEXT =
  '复合属性不是第六种元素，而是「两种五行同时具备」才成立的衍生态，功法可标这类属性：' +
  '风 = 水 + 金（金生水、金主气，「金风」即秋风，清气与水汽激荡成风）；' +
  '雷 = 火 + 金（火克金，剧烈碰撞迸发雷霆）；' +
  '光 = 木 + 火（木生火，薪火相传、光耀四方）；' +
  '血 = 木 + 土（肝木藏血、脾土统血，血肉之躯）；' +
  '暗 = 水 + 土（水土浑浊下沉，幽冥无光）。' +
  '还可以更复合：风雷诀 = 水 + 金 + 火（三种），光暗诀 = 木 + 火 + 水 + 土（四种），五行诀 = 五种俱全；' +
  '这种写法直接列五行标签即可（如 属性标签:["木","水","火","土"]），系统按「全备」判定，缺一系皆不可修。' +
  '复合功法都是高阶功法，层数不能太低：双系复合（风雷光血暗或任意两系）至少 3 层（可修到金丹），' +
  '三系及以上复合（风雷诀 / 光暗诀 / 五行诀）至少 5 层（可修到化神）。写一本 2 层的「风系功法」是错的。';

/** 元素抗性战斗规则（取消五行相克） */
export const ELEMENT_RESISTANCE_RULE_TEXT =
  '元素作抗性结算，不设相克：某系法术伤害% = 100 + 施法者该元素点数 − 目标该元素点数。' +
  '例：修士A 水18 打 修士B 水28 → 100 + 18 − 28 = 90%。' +
  '多属性法术取各元素百分比的平均；下限 10%。该倍率只作用于法术威力，不改变减伤与血量上限。';

/** 汇总：一次性注入提示词的完整规则块 */
export const ELEMENT_SYSTEM_RULE_TEXT = [
  `【灵根】${SPIRIT_ROOT_RULE_TEXT}`,
  `【功法与法术】${TECHNIQUE_ELEMENT_RULE_TEXT}`,
  `【复合属性】${COMPOSITE_ELEMENT_RULE_TEXT}`,
  `【元素抗性】${ELEMENT_RESISTANCE_RULE_TEXT}`,
].join('\n');
