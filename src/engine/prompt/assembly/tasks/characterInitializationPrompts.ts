/**
 * @fileoverview 角色初始化AI提示词
 *
 * 开局流程：铺设世界数据（导入世界书）→ 角色初始化（本文件）
 * - CHARACTER_INIT_TASK_PROMPT：开局任务说明，注册为提示词管理中的「角色初始化」（characterInit），用户可自定义
 * - TAVERN_BODY_RULES：酒馆端专属的玩家法身要求，按运行环境整块追加（不参与自定义，避免按行过滤残留半截规则）
 */

import type { World, TalentTier, Origin, SpiritRoot, Talent } from '@/schema';
import type { WorldInfo, WorldMapConfig, SystemConfig } from '@/schema/game';
import { clampPoints, practiceElements, spiritRootGrade } from '@/shared/data/spiritRoots';
import { stripNsfwContent } from '@/engine/prompt/assembly/definitions/dataDefinitions';
import { assembleSystemPrompt, wrapPresetExtra } from '@/engine/prompt/assembly/promptAssembler';
import { getPrompt } from '@/engine/prompt/library/defaultPrompts';
import { isAdultContentAllowed } from '@/engine/ai/tavern';
import { isPresetOverrideActive } from '@/engine/prompt/library/presetOverride';
import { getRuntimePresetExtraTextIfOverridden } from '@/engine/prompt/library/stPresetLibrary';
import { renderWithPersistedVars } from '@/engine/prompt/library/presetMacros';

// =====================================================================
// 开局任务说明（每条规则只写一处）
// =====================================================================

export const CHARACTER_INIT_TASK_PROMPT = `
# 当前任务：角色初始化

根据用户消息中的角色数据（姓名、性别、年龄、修为境界、出身、灵根、外貌、性格、开局场景等），一次完成：
1. 开局叙事（text）——写法以「文风 / 主角性格 / 写作约束」及下方角色设定里的「开局场景 / 结尾方式」为准
2. 用 tavern_commands 设置初始数据（时间、位置、资源、NPC 等）
3. 5 个行动选项（action_options）

## 输出格式（最高优先级）
只输出一个 JSON 对象，不要代码块、解释文字或 <thinking> 等标签。结构如下（数值须按角色实际情况填写，下面只是格式示意）：
{"text":"开局叙事正文","mid_term_memory":"50-100字开局摘要","tavern_commands":[
 {"action":"set","key":"元数据.时间","value":{"年":1050,"月":3,"日":12,"小时":8,"分钟":0}},
 {"action":"set","key":"角色.身份.出生日期","value":{"年":1034,"月":7,"日":2}},
 {"action":"set","key":"角色.位置","value":{"描述":"东荒大陆·青石村","x":3200,"y":4100,"灵气浓度":25}},
 {"action":"set","key":"角色.属性.声望","value":0},
 {"action":"set","key":"角色.背包.货币.灵石_下品","value":{"币种":"灵石_下品","名称":"下品灵石","数量":12,"价值度":1}}
],"action_options":["选项1","选项2","选项3","选项4","选项5"]}

- text：只写故事正文，不夹带游戏数据、JSON 或变量名
- mid_term_memory：必填，概括开局核心信息
- tavern_commands：开局只用 set（不用 add/push/delete）；key 以 元数据./角色./社交./世界./系统. 开头；数值写数字
- action_options：5 个贴合开局场景的选项

## 必须设置（缺一不可）
1. **时间与出生日期**（成对设置）：元数据.时间 {年,月,日,小时,分钟}；角色.身份.出生日期 {年,月,日}
   - 出生日期.年 = 元数据.时间.年 - 角色年龄（例：16岁、时间1050年 → 出生1034年）；漏设任一项会导致年龄显示异常
   - 出生日期.月/日 是角色的**生辰**，按人物设定给一个具体日子（不要一律 1 月 1 日）；若今年的生日还没到（月/日晚于元数据.时间），出生年再往前推一年，否则读出来的实岁会大一岁
2. **位置**：角色.位置 {描述,x,y,灵气浓度}，放在 tavern_commands 前4条内，与正文地点一致
   - 描述按[位置更新]：大陆·世界地图地点(·建筑)，优先从「可用地点」中选；宗门/城镇直接作第二层，不挂在山脉等地形下
   - 「## 开局场景」明确写出地点时，以开局场景为最高优先：把 角色.位置.描述 写成开局场景里的地点（可加 大陆· 前缀），正文也必须从那里开始，禁止换成「可用地点」列表里的其他地点
   - x/y 取 0-10000；灵气浓度 1-100（普通地点20-40，灵地50-70，洞天福地80+）
   - 禁止占位文本："位置生成失败"/"无名之地"/"待生成"/"暂无"/"unknown"/"undefined"/"null"
3. **声望**：角色.属性.声望（普通出身0-10｜宗门出身10-50｜名门出身50-100）
4. **初始资金（仅当开局场景写到钱）**：角色.背包.货币.灵石_下品（完整对象，见上例）
   - 场景没提钱、没提银两，就整条不写，**不要给默认值**；「一贫如洗」也不该有 1 块灵石
5. **随机项**：灵根/出身为"随机"时，set 角色.身份.灵根 或 角色.身份.出生 为具体内容
6. **境界**：set 角色.属性.境界 {名称,阶段,当前进度,下一级所需,突破描述}，必须与「## 修为境界」一致
   - 凡人 → {名称:"凡人",阶段:"",当前进度:0,下一级所需:100}
   - 练气后期 → {名称:"练气",阶段:"后期",当前进度:0-30,下一级所需:400}；筑基等以此类推，不得写成别的境界
7. **主修功法（仅当开局场景写了他在修某门功法）**：给了功法就必须把下面这组成对写上 —— 这是功法、法术、属性加成三者能连起来的唯一开关
   - set 角色.功法.当前功法ID = 该功法物品ID；set 角色.功法.功法套装.主修 = 同一 ID
   - set 角色.修炼.修炼功法 {物品ID,名称}；set 角色.背包.物品.{功法ID}.已装备 = true、.修炼中 = true
   - set 角色.功法.功法进度.{功法ID} {熟练度:0-100,已解锁技能:[]}（开局通常是 0-20）
   - 漏设这组字段的后果：功法页显示「未修炼」、功法效果与每层加成不进属性、法术栏空着
   - **场景没写功法（凡人、或还没接触修行）时全部留空**（当前功法ID:null、修炼功法:null、背包无功法），不要自作主张塞一本书给他

## 视情况设置
- **世家背景（玩家填写了「## 开局背景」时必写）**：set 角色.身份.世家背景 = 整理后的书面语段落
  - 写成一段连贯叙述，不要列点；篇幅与玩家给的详略相当，不要把一句话扩写成一篇
  - 只依据玩家给出的家世、亲族、门第、成长经历，没写的细节不补；不得与「## 出身」冲突
  - 玩家留空时整条不写，不要替他编造家世
  - 这是档案字段，首幕正文不必专门交代；但正文若自然提到家世身份，须与本字段一致
- **NPC**：只为正文中出现、之后还会打交道的重要人物建档（0-3个，路人不建），写入 社交.关系.{NPC名}
  - 完整 NPCData：出生(出身背景，不是年龄)/出生日期/先天八司(八项：五维气血/体魄/灵性/精神/身法 + 三命悟性/气运/魅力)/外貌描述(50字+)/性格特征(3个+)/天赋/记忆(2条+)/属性等；不输出"年龄"字段
  - 记忆的写法：第三人称客观叙述，句首主语写这个NPC的名字（如"王心语站在柜台后…"），叙述里不出现「我」「你」，主角写主角本名；这是档案不是日记。而且只写她本人亲历或亲知的事（她当时在场、看见或听见的；她不可能知道的事、别人的私下行为不要替她知道）
  - **认知字段**：档案键与 名字 用主角此刻能叫出口的称呼（"门外的老人""隔壁的女学生"），你真名写进 本名，并写 姓名已公开:false
  - **认知字段**：已知称呼/已知身份 只写主角已探明的程度（只见过面就是"女学生"，问出学校才写"第一中学学生"）；没问过年岁不要写 已知年龄
  - 开局正文与选项里禁止出现 本名：主角不知道的名字、身份、来历一个字都不能露
  - 初始好感不宜过高（血亲除外），体现人情冷暖
- **物品/功法**：只有「## 开局场景」里真实出现的才写入 角色.背包.物品.{物品ID}；场景没写到的，一件都不要加
  - 场景写到「半块麦饼」「一柄断刃」「袖里三枚铜钱」这类细节，就如实落成物品（1-3 件即可），不要漏写，也不要顺手加别的
  - 写功法物品时必须一次写全：属性标签(1~2个)、总层数、层级(每层带 1~3 种 加成)、功法技能(1~5 个法术，每个带 属性标签 与 解锁层；数量随品级递减——常见/普通 4~5 个、精良 3~4 个、优秀以上 2~3 个或更少)、修炼进度、已装备、修炼中
  - 只写「名称 + 描述」的半本书会让功法页的层级表和法术页一起空着
  - **法术不要另写一份**：法术栏由 功法技能 自动登记，禁止手动 set 角色.技能.掌握技能（那是只读镜像）

## 开局家底（唯一依据 = 「## 开局场景」）
**不按出身给、不按境界给、不按身份给。玩家在「## 开局场景」里写了什么，他就有什么；没写的，就当没有。**
- **只写场景里出现的**：钱、物品、功法、房产、仆从、法宝，一律以场景文字为准；场景没提到的，一条都不要 set
- **允许一无所有**：空背包、零货币、无功法是完全合法的开局，禁止为了「看起来合理」替他补齐家底
- **不得加戏多给**：场景写「一贫如洗」「两袖清风」，就一个铜板都不给；场景写「家传的《XX诀》只剩半卷」，就只给那一部（可标 残缺）
- **数值与场景相称**（仅用于把场景里的描述折算成数字）：怀里几枚铜钱/一袋碎银 → 下品灵石 1-50｜场景明说家资殷实 → 100-300｜场景明说腰缠万贯 → 300+；场景没提钱 → 不写货币字段
- 场景给的功法也必须写完整（下面是写法，不是数量上限）：
  - 属性标签必须与灵根可修元素有交集（灵根只能修火，就别发《寒潭真水诀》）；通用功法（《炼气诀》这类）写 通用:true、不带属性标签
  - **一面书=一本功法**：给功法就必须给全它附带的法术，写进 功法技能，每个法术独立命名（不允许拿书名当法术名），且都标 属性标签（取自功法属性）
  - **招法看品级**：精良及以下给本属性的普通五行法术（火弹、冰锥、金刃、土刺、缠藤这类大路货）；优秀及以上给特殊或威力大的法术（名字与效果都要有辨识度），不写基础五行招式。常见功法招最多（四五道），越往上越少（镇派绝学 1~2 道）
  - **解锁层默认 1，开局全可用**：功法附带的法术默认第一层就全部解锁，学会这本书就全部是「初识」可用；只有优秀以上的功法允许留 1 个压轴大术延后（解锁层 2~总层数-1），精良及以下一律 1，不要为了「显得有层次」把法术往后排
  - 熟练度要求一律写 0（只作强度档，不参与解锁）
  - 参考写法：《赤炎诀》火·精良·4层 → 功法技能 = 火弹术(解锁层1,低阶)｜火墙术(解锁层1,低阶)｜焰蛇缠(解锁层1,中阶)；《大日金光诀》金·传说·8层 → 光耀术(1,中阶)｜弧光刃(1,中阶)｜金虹术(6,上阶) —— 金虹术是全书唯一的压轴，才写到第6层
- **境界**：严格按「## 修为境界」执行，不得自行判定或改写；凡人写「凡人·未入道」，练气写「练气X期」，其余同理
`.trim();

/**
 * [预设覆盖] 开局一次性生成的「程序契约版」任务说明。
 *
 * 外部预设已经定义了正文怎么写，这里只保留程序解析需要的封装与必须落库的事实。
 * 时间 / 出生日期 / 位置 / 境界 / 核心属性在生成后还有本地代码兜底重写，
 * 所以这里不再写任何字数、文风、视角、结构类要求。
 */
export const CHARACTER_INIT_CONTRACT_TASK_PROMPT = `
# 当前任务：角色初始化（程序契约）

本局正文写法完全由【本局正文规范】决定。本段只定义程序要解析的数据封装与必须落库的事实，不是正文规则。

## 输出封装（程序解析用，与文风无关）
只输出一个 JSON 对象，不要代码块、解释文字或 <thinking> 等标签：
{"text":"开局叙事正文","mid_term_memory":"开局摘要","tavern_commands":[...],"action_options":["选项1","选项2","选项3","选项4","选项5"]}
- tavern_commands：开局只用 set；key 以 元数据./角色./社交./世界./系统. 开头；数值写数字
- 正文里发生的变化才写指令；没发生的不写；不确定的宁可不写
- 不输出 text / mid_term_memory / tavern_commands / action_options 以外的字段

## 必须落库的事实
- 元数据.时间 {年,月,日,小时,分钟}：按角色设定里的开局时间填写；漏填由程序兜底
- 角色.身份.出生日期 {年,月,日}：按年龄与时间反推；漏填由程序按年龄重算
- 角色.位置 {描述,x,y,灵气浓度}：以角色设定里的出生地 / 开局场景为准；漏填由程序从可用地点中补
- 角色.属性.境界：与「## 修为境界」一致；漏填由程序按创角选择重算
- 角色.身份.世家背景：角色设定里给了「## 开局背景」时，整理成一段书面语写入；留空则不写
- 社交.关系.{NPC名}：正文中出现且后续还要打交道的重要人物（含玩家选定的开局伙伴），不要重复建档
- 钱物 / 功法：按角色设定里「## 开局场景」写明的内容落库；没写的不要凭空补
`.trim();

/** 酒馆端专属：玩家法身数据（网页版整块不发送） */
const TAVERN_BODY_RULES = `
## 玩家法身（酒馆端必须执行）
set 角色.身体 {身高,体重,体脂率,三围:{胸围,腰围,臀围},肤色,发色,瞳色,纹身与印记:[],穿刺:[],敏感点:[],开发度:{},其它:{},仪容:{概述,眉眼,发型,面部,感官,衣着:[],穿搭,身材体态}}
- 按角色性别/年龄/种族生成具体数值：身高 男165-185cm、女155-170cm、儿童按年龄；体重与身高匹配；体脂率 男10-25%、女18-30%
- 纹身与印记/穿刺/敏感点为 []，开发度/其它为 {}
- 仪容写可见的容貌、体态与衣着。不写性行为
- 女性或有胸部特征时，可在角色.身体.罩杯写单字母
- 新NPC建档时同时 set 社交.关系.{NPC名}.仪容（结构同上，三围写在仪容里）
- nsfwMode=true 时额外生成：胸部描述/私处描述/生殖器描述。这些敏感字段不要塞进仪容
- 严禁占位文本（"待AI生成"/"暂无"/"空"），严禁照抄示例数值
`.trim();


// =====================================================================
// 构建函数
// =====================================================================

interface ContextItem {
  name?: string;
  名称?: string;
  description?: string;
  描述?: string;
  type?: string;
  类型?: string;
}

/**
 * 构建玩家选择摘要（作为开局请求的 user 消息）
 */
export function buildCharacterSelectionsSummary(
  userSelections: {
    name: string;
    gender: string;
    race: string;
    age: number;
    world: World;
    talentTier: TalentTier;
    origin: Origin | string;
    spiritRoot: SpiritRoot | string;
    talents: Talent[];
    attributes: Record<string, number>;
    /** 开局修为境界，如「练气后期」 */
    realm?: string;
    /** 玩家自填外貌（待润色） */
    appearance?: string;
    /** 玩家自填性格（待润色） */
    personality?: string;
    /** 玩家指定的开局场景 */
    openingScene?: string;
    /** 玩家填写的主角详细世家背景（整理后写入角色档案，不强制写进首幕） */
    openingBackground?: string;
    /** 玩家在世界地图上选定的出生点：大陆 / 势力 / 具体地点 */
    birthPlace?: {
      kind: 'continent' | 'faction' | 'location';
      name: string;
      continent?: string;
      faction?: string;
      type?: string;
      description?: string;
    } | null;
    /** 玩家指定的开局时间（仙道历），元数据.时间 必须照抄这个年月日 */
    openingTime?: { 年: number; 月: number; 日: number; 小时?: number; 分钟?: number } | null;
    /** 世界观三分类：决定全篇用词与设定边界 */
    worldGenre?: '现代' | '古代' | '修仙';
    /** 创角扩展：开局身份 */
    identity?: {
      名称: string; 分类?: string; 点数调整?: number; 描述?: string;
    } | null;
    /** 创角扩展：命格词条（特质） */
    traits?: Array<{
      名称: string; 品级: string; 点数: number; 描述?: string; 效果?: string; 属性?: string[];
    }>;
    /** 创角扩展：开局伙伴 */
    companion?: {
      名称: string; 种族?: string; 修为?: string; 身份?: string;
      性别?: string; 好感度?: number; 背景?: string; 是否自定义?: boolean;
    } | null;
    difficultyPrompt?: string; // 难度提示词
  },
  worldContext?: {
    worldInfo?: WorldInfo;
    availableContinents?: ContextItem[];
    availableLocations?: ContextItem[];
    mapConfig?: WorldMapConfig;
    systemSettings?: SystemConfig;
  }
): string {
  const { name, gender, race, age, world, origin, spiritRoot, talents, attributes, realm, appearance, personality, openingScene, openingBackground, worldGenre, identity, traits, companion, difficultyPrompt, birthPlace, openingTime } = userSelections;

  /** 世界观边界：防止 AI 把现代都市写成宗门，或往武侠里塞精灵与魔法 */
  const GENRE_RULES: Record<'现代' | '古代' | '修仙', string> = {
    现代: '现代 · 都市：只写当代或近未来的都市、科技、制度与日常生活；若该世界本身写明灵气复苏或义体修真，也必须落在现代框架内叙述。禁止出现宗门、飞剑、丹药、魔法学院等超时代设定。',
    古代: '古代 · 武侠：只写王朝、江湖、门派、内功、兵刃、镖行与市井生活。禁止出现法术、法宝、飞升、灵根，以及一切西方奇幻设定。',
    修仙: '修仙 · 仙侠：只写东方仙侠体系（宗门、灵气、境界、丹符阵器、妖兽）。禁止出现吸血鬼、精灵、矮人、元素法师、魔法学院等西方玄幻设定。',
  };
  const genreRuleText = worldGenre
    ? `${GENRE_RULES[worldGenre]}\n- 全书的人物身份、物品、势力、地名与称谓都必须严格贴合上述分类，不得混入其他世界观的名词。`
    : '';

  const originIsObj = typeof origin === 'object' && origin !== null;
  const spiritRootIsObj = typeof spiritRoot === 'object' && spiritRoot !== null;

  const talentsList = talents.length > 0
    ? talents.map(t => `- ${t.name}: ${t.description}`).join('\n')
    : '无';

  const attrList = Object.entries(attributes).map(([k, v]) => `${k}:${v}`).join(', ');

  // ---- 创角扩展设定 ----
  const identityText = identity?.名称
    ? `${identity.名称}${identity.分类 ? `（${identity.分类}）` : ''}${identity.描述 ? `：${identity.描述}` : ''}`
    : '非贵族平民（默认，无爵无禄，人身自由）';

  const traitsList = (traits ?? []).length > 0
    ? traits!.map(t =>
        `- 「${t.名称}」（${t.品级}·${t.点数 < 0 ? `返还 ${-t.点数} 点` : `${t.点数} 点`}）：${t.描述 ?? ''}${t.效果 ? ` 效果：${t.效果}` : ''}${(t.属性 ?? []).length > 0 ? ` 先天八司：${t.属性!.join('、')}` : ''}`,
      ).join('\n')
    : '（未选择特质词条，请勿虚构具体词条名称）';

  const companionText = companion?.名称
    ? [
        `- 姓名：${companion.名称}`,
        `- 种族：${companion.种族 ?? '人族'}｜修为：${companion.修为 ?? '凡人'}｜性别：${companion.性别 ?? '按身份设定'}`,
        `- 身份：${companion.身份 ?? '来历不明的同行者'}｜好感度：${companion.好感度 ?? 50}`,
        `- 背景：${companion.背景?.trim() || '（未填写，请依其身份与修为自然补一段简短来历，不得与其设定冲突）'}`,
        companion.性别 ? `- 该 NPC 的性别为「${companion.性别}」，正文须严格按此描写，不得改写或颠倒性别。` : '',
      ].filter(Boolean).join('\n')
    : '（独自开局，无同行伙伴）';

  const continents = worldContext?.availableContinents
    ?.map(c => `- ${c.name || c.名称}`)
    .join('\n') || '(未生成)';

  const locations = worldContext?.availableLocations
    ?.slice(0, 8)
    .map(l => `- ${l.name || l.名称} (${l.type || l.类型})`)
    .join('\n') || '(未生成)';

  const settings = worldContext?.systemSettings;
  const nsfwScope = settings?.nsfwGenderFilter === 'all' ? '所有NPC' : settings?.nsfwGenderFilter === 'female' ? '仅女性NPC' : '仅男性NPC';

  // 灵根摘要：优先展示五行点数 + 评级 + 可修元素，旧档仅有 属性 时回退到属性列表
  const srAny: any = spiritRootIsObj ? (spiritRoot as any) : null;
  const spiritRootSummary = srAny
    ? (() => {
        const p = srAny.五行点数;
        if (!p) return `${(spiritRoot as SpiritRoot).name}（五行：${(srAny.属性 || []).join('、') || '未载'}）`;
        const pts = clampPoints(p);
        const grade = spiritRootGrade(pts);
        const practice = practiceElements(pts);
        const detail = `五行点数：金${pts.金} 木${pts.木} 水${pts.水} 火${pts.火} 土${pts.土}`;
        const tail = practice.length ? `可修${practice.join('、')}系` : '无一项满十，无法修仙';
        return `${(spiritRoot as SpiritRoot).name}（${grade}｜${detail}｜${tail}）`;
      })()
    : spiritRoot;

  // ---- 出生点（玩家在世界地图上选定的落点）----
  const birthKindLabel = birthPlace
    ? (birthPlace.kind === 'continent' ? '大陆' : birthPlace.kind === 'faction' ? '势力' : '具体地点')
    : '';
  const birthPlaceText = birthPlace
    ? (() => {
        const desc = birthPlace.description?.trim() ? `：${birthPlace.description.trim()}` : '';
        const belong = [
          birthPlace.kind === 'location' && birthPlace.faction ? `隶属势力：${birthPlace.faction}` : '',
          birthPlace.kind !== 'continent' && birthPlace.continent ? `所在大陆：${birthPlace.continent}` : '',
        ].filter(Boolean).join('｜');
        const head = `${birthKindLabel}「${birthPlace.name}」${birthPlace.type ? `（${birthPlace.type}）` : ''}${desc}`;
        const rule = birthPlace.kind === 'continent'
          ? '玩家只圈定了大陆，未指定具体地点：请从该大陆的既有地点中挑一个与出身、修为相称的落脚处（城池、村落、山野皆可），不得写到别的大陆去。'
          : birthPlace.kind === 'faction'
            ? '玩家选定了势力：首幕必须发生在该势力的势力范围之内（山门、城郭、领地、据点任选其一），主角与该势力有天然的地缘关系，正文要把这层关系写出来。'
            : '玩家选定了具体地点：首幕必须就在此地开场，不得另换地方；若要离开，必须写出离开的过程。';
        return [head, belong, rule].filter(Boolean).join('\n');
      })()
    : '（玩家未指定出生点，请按出身与修为自行安排一个合理的落脚处）';

  return `
# 玩家角色数据

## 基础信息
姓名: ${name} | 性别: ${gender} | 种族: ${race} | 年龄: ${age}岁

## 开局时间（必须照抄）
${openingTime
  ? `${openingTime.年} 年 ${openingTime.月} 月 ${openingTime.日} 日${Number.isFinite(Number(openingTime.小时)) ? `，${String(openingTime.小时).padStart(2, '0')}:${String(openingTime.分钟 ?? 0).padStart(2, '0')}` : ''}
元数据.时间 必须写成这一组数，不得自行改年份；出生年份 = 开局年 − 年龄 = ${openingTime.年 - age} 年。`
  : `（玩家未指定，程序按「年 = 年龄、正月初一」兜底）`}

## 世界
${world.name} (${world.era})
${world.description}

## 世界观（强制约束，全篇必须遵守）
${genreRuleText || '（未指定分类，请严格按所选世界的描述展开，不得混入其他世界观的设定）'}

## 修为境界
${realm || '凡人'}
${(realm || '凡人') === '凡人'
  ? '（凡人之身，未入道途；本次叙事中不得让其引气入体或突破）'
  : '（开局即为此境界：言行、眼界、手段都要配得上这个修为，不得写成一无所知的凡人，也不得在本次叙事中突破到更高境界）'}

## 出身
${originIsObj ? (origin as Origin).name : origin}: ${originIsObj ? (origin as Origin).description : '(随机，需AI生成)'}

## 灵根
${spiritRootSummary}: ${spiritRootIsObj ? (spiritRoot as SpiritRoot).description : '(随机，需AI生成)'}
灵根只论五行点数：每人天生具金木水火土五种点数，五项合计不得超过 100 点（各点 1:1 计入，金80/木10/水5/火2/土3=100 合法，各30共150 非法）。能否修仙只看单项：须有一项 ≥10 点方可引气入体——即使 金9/木9/水9/火9/土9 共 45 点，也因无一项满十而仍是凡人。
修仙界按单项最高点数评级，仅为评价、与修炼速度无关：≥10 废灵根 | ≥30 伪灵根 | ≥50 中灵根 | ≥70 地灵根 | ≥90 天灵根 | 皆不足十 无灵根。禁止使用「XX体」「XX圣体」「XX体质」等旧命名。
修炼速度只看所修功法对应的元素点数（10点=1.0x，每多十点+0.1x，100点=1.9x），通用功法取最高元素。
世人多为凡人：约 95% 的人五行总点数不足 10，约 99% 的人单项不足 10、无法修仙，仅约 1% 能踏上仙路。
叙事中主角只能修单项 ≥10 的功法/法术；强修无对应属性的功法要写经脉逆行、走火入魔，不得写成学会。

## 天赋
${talents.length > 0 ? talentsList : '（创角时未选天赋，请勿虚构具体天赋名称，只从出身/灵根/修为里体现长短板）'}

## 先天八司（字段名就是「先天八司/后天八司」，共 8 项，不得写成 6 项或「根骨」）
${attrList}
八项顺序固定：五维（气血、体魄、灵性、精神、身法）在前，三命（悟性、气运、魅力）在后。
五维：气血主血量，体魄主防御，灵性主法力，精神主神识，身法主移速 —— 各自独立，禁止互相替代。
三命：悟性主修炼速度，气运/魅力主事件判定 —— 天定，进阶不增长。

## 开局身份
${identityText}

## 命格词条（玩家在创建角色时选定，必须如实体现在人物长短板上）
${traitsList}

## 开局伙伴（系统已写入 社交.关系，正文需让其合理登场或交代去向，禁止重复创建同名 NPC，也禁止删除或改写其设定）
${companionText}

## 外貌（玩家自述，需润色后使用）
${appearance?.trim() ? appearance.trim() : '（未填写，请结合出身、年龄、修为自行设计，50 字以上）'}

## 性格（玩家自述，需润色后使用）
${personality?.trim() ? personality.trim() : '（未填写，请结合出身与经历自行设计，3 个以上的性格侧面）'}

## 开局背景（主角详细世家背景，整理后写入角色档案）
${openingBackground?.trim() ? openingBackground.trim() : '（未填写，按出身自行安排，不要编造复杂家世）'}
- 这是**背景档案**，不是首幕剧本：整理成一段通顺的书面语，用 tavern_commands 写入 角色.身份.世家背景
- 只写玩家给出的家世、亲族、门第、成长经历；没写的不要补充细节，更不要和「## 出身」冲突
- **首幕正文不必专门交代这段背景**，只在人物言行、见识与处境里自然体现；禁止为了交代家世打断开局场景
- 若正文后续提及相关身份、家境（如「某某是大学教授」「她是大一学生」），可据实补进该字段

## 出生地（首幕落点，硬约束）
${birthPlaceText}
- 首幕正文的落点以出生地为准：与「开局场景」冲突时，场景描写要收进出生地之内。
- 指令中的 角色.位置 必须写成该地（或该地所属的既有地点），不得凭空换到别处。

## 开局场景（首幕正文必须在此展开，也是开局家底的唯一依据）
${openingScene?.trim() ? openingScene.trim() : '（未指定，请按出身与人物所在地自行安排一个有生活气息的场景）'}
- 主角此刻身上带着什么、有没有钱、在修什么功法、住在哪里，**全部按这段文字判断**，不得按出身或境界替他补
- 文中没提到的钱物与功法，一律当作没有；空着手开局同样是正常开局
${openingScene?.trim() ? `## 结尾方式（硬约束：玩家已指定开局场景）
玩家自己写好了开场，首幕写到这儿就收——**不留悬念**。
- 不写「忽然有人敲门」「就在这时」「门外传来异响」「一道目光落在背后」这类钩子
- 不用问句、选择题或半截动作催玩家回应
- 落点写清楚：他此刻站在哪里、手上有什么、正准备做什么，停在一个自然的静止处
- 上面若有「结尾留悬念」的通用要求，一律以本条为准` : ''}

---

## 可用地点（角色.位置 优先从这里选择）
**大陆**:
${continents}

**地点**:
${locations}

---

## 难度设置
${difficultyPrompt || '【难度模式：普通】\n- 世界遵循正常修仙规则，机缘与危险并存'}

---

## 系统设置
- **运行环境**: ${settings?.isTavernEnv ? '酒馆端（必须生成玩家法身 角色.身体，以及玩家与新NPC的仪容，见任务说明）' : '单机端（不需要生成法身数据）'}
${settings?.nsfwMode ? `- **NSFW模式**: 已开启，私密信息生成范围：${nsfwScope}
  - 创建NPC时，若NPC性别符合上述范围，必须生成完整的"私密信息(PrivacyProfile)"字段：性经验等级/亲密节奏/亲密需求/安全偏好/避孕措施/生育状态/亲密偏好/禁忌清单/身体部位反应-偏好-禁忌
  - 玩家法身除基础体格外，还需生成敏感字段（胸部描述/私处描述/生殖器描述/敏感点/开发度）` : '- **NSFW模式**: 已关闭（不生成私密信息/敏感字段）'}
`.trim();
}

/**
 * 构建角色初始化系统提示词。
 *
 * [预设覆盖] 导入外部预设且覆盖开启时，这里不再使用本地的「角色初始化」任务提示词，
 * 也不再叠加本地写作层 / 契约规则：正文规范只来自预设，本段只留程序解析封装。
 * 这一步同时修掉了「一次性生成开局」路径此前完全不读预设覆盖开关的问题。
 */
export async function buildCharacterInitializationPrompt(): Promise<string> {
  // [本地改造] 与主流程一致：按玩家 NSFW 开关决定是否保留法身/敏感字段
  const tavernEnv = isAdultContentAllowed();
  const overrideActive = isPresetOverrideActive();
  const [basePrompt, taskPrompt] = await Promise.all([
    assembleSystemPrompt([]),
    getPrompt('characterInit'),
  ]);

  const contractTask = overrideActive
    ? CHARACTER_INIT_CONTRACT_TASK_PROMPT
    : taskPrompt.trim() || CHARACTER_INIT_TASK_PROMPT;

  let presetSection = '';
  if (overrideActive) {
    const raw = (getRuntimePresetExtraTextIfOverridden() ?? (await getPrompt('presetExtra'))).trim();
    if (raw) {
      const rendered = renderWithPersistedVars(raw, { userName: '主角', charName: '角色' }).text;
      presetSection = wrapPresetExtra(rendered, 'override');
    }
  }

  const sections = [
    basePrompt,
    contractTask,
    presetSection,
    tavernEnv ? TAVERN_BODY_RULES : '',
  ].filter(Boolean);

  const prompt = sections.join('\n\n---\n\n');
  return tavernEnv ? prompt : stripNsfwContent(prompt);
}
