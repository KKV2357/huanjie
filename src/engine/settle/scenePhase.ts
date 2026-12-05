/**
 * 「当前环节」——一个枚举，决定界面上这一屏是什么场景。
 *
 * 为什么要有：正文里「他拔剑」「他潜入后院」全靠模型叙述，数据和界面都不知道
 * 现在是打起来了还是在挑布料。于是顶栏永远显示同一套东西，玩家要点开背包/技能
 * 自己判断「现在能不能用」。参考那套做法是给世界加一个 `当前环节`，
 * 界面按它切换（战斗时露血条与先手，潜行时露隐蔽度），判定也只留相关的几类。
 *
 * 这里的口径尽量窄：只做**状态标签**，不接管任何结算。
 *   · 模型在场景真的转换时改一次 `角色.当前环节`，不要每回合重写；
 *   · 程序只做归一（认不出的回落到「平时」），并在状态摘要里提示一句该写什么；
 *   · 界面拿它显示一个标签，不因为标签去锁死玩家的操作。
 *
 * 宁可少一个功能，也不要多一个「标签说在战斗、其实在被审问」的假状态。
 */

export const SCENE_PHASES = ['平时', '战斗', '潜行', '赶路', '入定', '炼制', '研习', '交谈', '疗伤', '交易'] as const;

export type ScenePhase = (typeof SCENE_PHASES)[number];

/** 模型常见的同义写法收敛到枚举 */
const PHASE_ALIASES: Record<string, ScenePhase> = {
  日常: '平时',
  无事: '平时',
  平常: '平时',
  休整: '平时',
  交手: '战斗',
  厮杀: '战斗',
  激战: '战斗',
  战斗状态: '战斗',
  潜入: '潜行',
  隐匿: '潜行',
  潜行状态: '潜行',
  行进: '赶路',
  移动: '赶路',
  赶路中: '赶路',
  打坐: '入定',
  入定修炼: '入定',
  修炼: '入定',
  炼丹: '炼制',
  炼药: '炼制',
  炼器: '炼制',
  制作: '炼制',
  读书: '研习',
  参悟: '研习',
  研习中: '研习',
  对话: '交谈',
  社交: '交谈',
  谈判: '交谈',
  疗伤: '疗伤',
  治疗: '疗伤',
  恢复: '疗伤',
  买卖: '交易',
  坊市: '交易',
  购物: '交易',
};

/** 认不出的返回空串（调用方据此当作「没写」而不是「平时」） */
export function normalizeScenePhase(raw: unknown): ScenePhase | '' {
  const text = typeof raw === 'string'
    ? raw.trim()
    : raw && typeof raw === 'object'
      ? String((raw as Record<string, unknown>).名称 ?? '').trim()
      : '';
  if (!text) return '';
  if ((SCENE_PHASES as readonly string[]).includes(text)) return text as ScenePhase;
  const hit = PHASE_ALIASES[text];
  if (hit) return hit;
  // 「战斗中」「潜行(夜)」这类带修饰的，按包含关系认一次，长的先匹配
  for (const phase of SCENE_PHASES) {
    if (phase !== '平时' && text.includes(phase)) return phase;
  }
  for (const [alias, phase] of Object.entries(PHASE_ALIASES)) {
    if (alias.length >= 2 && text.includes(alias)) return phase;
  }
  return '';
}

export function scenePhaseOf(saveData: unknown): ScenePhase | '' {
  if (!saveData || typeof saveData !== 'object') return '';
  const raw = (saveData as Record<string, any>).角色?.当前环节;
  return normalizeScenePhase(raw);
}

/** 每个环节在该写什么上的一句话提示；没写就不提示，别拿「平时」去套 */
export function scenePhaseHint(phase: ScenePhase | ''): string {
  switch (phase) {
    case '战斗':
      return '战斗：只写战斗攻/战斗防/闪避/逃跑四类判定；对手强弱按难度档位体现，基础不变。打完把环节改回 平时。';
    case '潜行':
      return '潜行：判定偏 闪避/感知/逃跑；被发现的代价写清楚。脱身或暴露后把环节改回 平时。';
    case '赶路':
      return '赶路：普通赶路不判定，只有追击、脱身、恶劣地形或硬性时限才写赶路判定。到达后改回 平时。';
    case '入定':
      return '入定：修炼/突破判定；打坐期间外界的打扰要写进来。出定后改回 平时。';
    case '炼制':
      return '炼制：炼制判定；火候、材料、成色按材料与熟练度写，别每炉都成功。收炉后改回 平时。';
    case '研习':
      return '研习：以 悟性/灵性 为主，失败写「没参透」而不是受伤。';
    case '交谈':
      return '交谈：有利益冲突或需要说服才写社交判定，日常闲聊不判。';
    case '疗伤':
      return '疗伤：按境界的回血速率推进，不要一觉满血。';
    case '交易':
      return '交易：讲价、验货这类有得失的才判定。';
    default:
      return '';
  }
}

/** 静态规则：进 businessRules，随核心规则每次发送。 */
export const SCENE_PHASE_RULE = `
[当前环节](角色.当前环节)
- 取值只能用这几个:平时|战斗|潜行|赶路|入定|炼制|研习|交谈|疗伤|交易
- **只在场景真的转换时改一次**,不要每回合重写、不要拿它当状态栏:拔剑对上=战斗,脱身/收手=平时,坐下打坐=入定,起身=平时,潜入宅院=潜行,被发现=战斗
- 它只决定「这一屏是什么场景」,不替你结算任何东西:伤害、气血、物品照旧走指令
- 没有明确场景就写 平时,不要为了显得紧张随手写 战斗
`.trim();
