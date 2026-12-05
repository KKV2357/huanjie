/**
 * 默认提示词集合 - 完整版
 *
 * 分类说明：
 * 1. 核心请求提示词 - 正常游戏请求时按顺序发送
 * 2. 总结请求提示词 - 记忆总结时使用
 * 3. 生成类提示词 - 世界/NPC/任务等生成
 * 4. 角色初始化提示词 - 创建角色时使用
 */
import { getSaveDataStructureForEnv } from '@/engine/prompt/assembly/definitions/dataDefinitions';
import { CHARACTER_INIT_TASK_PROMPT } from '@/engine/prompt/assembly/tasks/characterInitializationPrompts';
import { promptStorage } from '@/engine/prompt/library/promptStorage';
import { isAdultContentAllowed } from '@/engine/ai/tavern';
// 核心规则
import { JSON_OUTPUT_RULES, RESPONSE_FORMAT_RULES, DATA_STRUCTURE_STRICTNESS } from '@/engine/prompt/assembly/definitions/coreRules';
// 业务规则
import {
  REALM_SYSTEM_RULES,
  LOCATION_UPDATE_RULES,
  COMMAND_PATH_CONSTRUCTION_RULES,
  TECHNIQUE_SYSTEM_RULES,
  PLAYER_AUTONOMY_RULES,
  RATIONALITY_AUDIT_RULES,
  PROFESSION_MASTERY_RULES,
  ANTI_SYCOPHANCY_RULES,
  JUDGMENT_TRACEABILITY_RULES,
  DUAL_REALM_NARRATIVE_RULES,
  DIFFICULTY_ENHANCEMENT_RULES,
  SECT_SYSTEM_RULES,
  COMBAT_ALCHEMY_RISK_RULES,
  CULTIVATION_PRACTICE_RULES,
  CULTIVATION_SPEED_RULES,
  EIGHT_SI_ACQUISITION_RULES,
  SECT_DYNAMIC_GENERATION_RULES,
  COMBAT_TURN_BASED_RULES,
  NPC_RULES,
  GRAND_CONCEPT_CONSTRAINTS,
  SKILL_AND_SPELL_USAGE_RULES,
  SPIRIT_ROOT_AND_ELEMENT_RULES,
  ECONOMY_AND_PRICING_RULES,
  CULTIVATION_DETAIL_RULES
} from '@/engine/prompt/assembly/definitions/businessRules';
// 文本格式
import { TEXT_FORMAT_MARKERS, DICE_ROLLING_RULES, COMBAT_DAMAGE_RULES, NAMING_CONVENTIONS } from '@/engine/prompt/assembly/definitions/textFormats';
// 场景环节
import { SCENE_PHASE_RULE } from '@/engine/settle/scenePhase';
// 世界标准
import { REALM_ATTRIBUTE_STANDARDS, QUALITY_SYSTEM, REPUTATION_GUIDE } from '@/engine/prompt/assembly/definitions/worldStandards';
import { ACTION_OPTIONS_RULES } from '@/engine/prompt/assembly/definitions/actionOptions';
import { EVENT_SYSTEM_RULES } from '@/engine/prompt/assembly/definitions/eventSystemRules';
import { PLAYER_PERSONALITY_RULES } from '@/engine/prompt/assembly/definitions/playerPersonality';
import { NARRATIVE_PRESETS } from '@/shared/data/stylePresets';
import { NPC_RELATION_NETWORK_RULES, NPC_RELATION_COMMANDS, NPC_FACTION_RULES } from '@/engine/prompt/assembly/definitions/npcRelationRules';
// [本地改造] 写作约束与模型兼容拆成独立条目，可在设置页逐条开关
import {
  ANTI_OMNISCIENT_RULES,
  NO_PLAYER_CONTROL_RULES,
  EMOTION_GUARD_RULES,
  CONFLICT_PACING_RULES,
  PERSPECTIVE_THIRD,
  PERSPECTIVE_FIRST,
  PERSPECTIVE_SECOND,
} from '@/engine/prompt/assembly/definitions/writingRules';
import {
  DEEPSEEK_LOCK_FORMAT_COMPAT,
  DEEPSEEK_STANDARD_COMPAT,
  GEMINI_COMPAT,
  GENERIC_COMPAT,
} from '@/engine/prompt/assembly/definitions/providerCompat';
import { COMBAT_COT_RULES, JUDGE_COT_RULES } from '@/engine/prompt/assembly/definitions/sceneCot';
// [本地改造] 链路专用提示词：变量审查、生图锚点（见 services/prompts/chains）
import { VARIABLE_REVIEW_PROMPT } from '@/engine/prompt/assembly/definitions/variableReviewRules';
import { IMAGE_ANCHOR_PROMPT } from '@/engine/prompt/assembly/definitions/imageAnchorRules';

export interface PromptDefinition {
  name: string;
  content: string;
  category: string;
  description?: string;
  order?: number;
  weight?: number; // 权重 1-10，越高越重要
  condition?: 'onlineMode' | 'splitGeneration' | 'eventSystem' | 'always'; // 显示条件
  /** 默认是否启用（缺省为启用）；用户在提示词管理中手动切换后以用户设置为准 */
  defaultEnabled?: boolean;
}

/**
 * 提示词分类定义
 */
export const PROMPT_CATEGORIES = {
  style: {
    name: '文风与人设',
    description: '文风与主角性格，可选预设或自定义',
    icon: '文'
  },
  coreRequest: {
    name: '核心请求提示词',
    description: '正常游戏请求时按顺序发送的提示词',
    icon: '📨'
  },
  summary: {
    name: '总结请求提示词',
    description: '记忆总结时使用的提示词',
    icon: '📝'
  },
  initialization: {
    name: '开局初始化提示词',
    description: '开局时铺设世界与角色初始化的提示词',
    icon: '🚀'
  },
  generation: {
    name: '动态生成提示词',
    description: '游戏中动态生成世界事件的提示词',
    icon: '🎨'
  },
  // [本地改造] 新增两类：写作约束与模型兼容
  writing: {
    name: '写作约束',
    description: '防全知、玩家主导权、情绪分量、冲突节奏、人称。可逐条开关',
    icon: '✍'
  },
  provider: {
    name: '模型兼容',
    description: '针对不同上游模型的特性差异单独下发的约束。换模型后按需调整',
    icon: '🔌'
  },
  // [本地改造] 链路专用：只服务某一条链路（不是每回合都发）
  chain: {
    name: '链路专用',
    description: '只在特定链路里下发的提示词：回合后变量审查、生图锚点抽取',
    icon: '⛓'
  }
};

// 合并核心输出规则：只保留程序契约（解析 / 路径 / 指令类型）。
// 字数、文风、视角、画面感、收尾、认知边界等写作层已统一交给外部预设，
// 未导入预设时由「文风 / 主角性格 / 写作约束」等可编辑条目自行决定。
const CORE_OUTPUT_RULES = [JSON_OUTPUT_RULES, RESPONSE_FORMAT_RULES, DATA_STRUCTURE_STRICTNESS].join('\n\n');

/**
 * [预设覆盖] 兼容旧引用：现在 CORE_OUTPUT_RULES 本身就是契约版，两者同义。
 * 覆盖模式下装配器会整段跳过，不再把本地契约追加到正文规范后面。
 */
export const CORE_OUTPUT_RULES_CONTRACT_ONLY = CORE_OUTPUT_RULES;

// 合并业务规则（每次请求都发送）
// 注：NPC / 大概念约束 / 技能法术 / 修炼细节 / 状态效果 / 位置更新 在 2026-01-07（fdcef06）
// 被移入「扩展规则」，而扩展规则当时并未接入请求，导致这些规则长期未发给 AI；现已恢复到核心。
const BUSINESS_RULES = [
  RATIONALITY_AUDIT_RULES,
  ANTI_SYCOPHANCY_RULES,
  JUDGMENT_TRACEABILITY_RULES,
  PROFESSION_MASTERY_RULES,
  DUAL_REALM_NARRATIVE_RULES,
  DIFFICULTY_ENHANCEMENT_RULES,
  REALM_SYSTEM_RULES,
  NPC_RULES,
  GRAND_CONCEPT_CONSTRAINTS,
  SKILL_AND_SPELL_USAGE_RULES,
  SPIRIT_ROOT_AND_ELEMENT_RULES,
  CULTIVATION_DETAIL_RULES,
  LOCATION_UPDATE_RULES,
  COMMAND_PATH_CONSTRUCTION_RULES,
  TECHNIQUE_SYSTEM_RULES,
  COMBAT_ALCHEMY_RISK_RULES,
  COMBAT_TURN_BASED_RULES,
  PLAYER_AUTONOMY_RULES
].join('\n\n');

// 扩展业务规则（默认关闭，可在提示词管理中开启；开启后随核心规则一起发送）
const EXTENDED_BUSINESS_RULES = [
  SECT_SYSTEM_RULES,
  SECT_DYNAMIC_GENERATION_RULES,
  CULTIVATION_PRACTICE_RULES,
  CULTIVATION_SPEED_RULES,
  EIGHT_SI_ACQUISITION_RULES,
  NPC_RELATION_NETWORK_RULES,
  NPC_RELATION_COMMANDS,
  NPC_FACTION_RULES,
  ECONOMY_AND_PRICING_RULES
].join('\n\n');

// 合并文本格式规范
const TEXT_FORMAT_RULES = [TEXT_FORMAT_MARKERS, DICE_ROLLING_RULES, COMBAT_DAMAGE_RULES, NAMING_CONVENTIONS, SCENE_PHASE_RULE].join('\n\n');

// 合并世界观标准
const WORLD_STANDARDS = [REALM_ATTRIBUTE_STANDARDS, QUALITY_SYSTEM, REPUTATION_GUIDE].join('\n\n');

// ==================== 分步生成 / 总结 / 事件 / 润色 提示词正文 ====================

const SPLIT_GENERATION_STEP1_PROMPT = `
# 分步生成 1/2：只写正文

本步骤只负责叙事正文；数据指令、摘要与行动选项由第2步生成。

## 程序封装
只输出一个JSON对象：{"text":"叙事正文"}
- 不要代码块，不要JSON前后的任何文字，不要 <thinking> 等标签
- 正文换行写 \\n，不要在字符串里直接回车
- 不输出 text 以外的字段（mid_term_memory / tavern_commands / action_options）

正文怎么写，以「文风 / 主角性格 / 写作约束」与下方【判定系统】为准。
`.trim();

/**
 * [预设覆盖] 分步第 1 步的「纯正文版」。
 * 预设接管正文时连 JSON 封装都不要：代码能直接收纯文本，避免再用本地格式
 * 去框外部预设的文风。判定与状态解析由代码层处理，不再写进正文规范。
 */
export const SPLIT_STEP1_PROMPT_OVERRIDDEN = `
# 分步生成 1/2：只写正文

只输出正文本身（纯文本）：不要 JSON、代码块、解释或标签。
数据指令、摘要与行动选项由第2步生成，本步不要输出。
正文怎么写，以【本局正文规范】为唯一依据。
`.trim();

const SPLIT_GENERATION_STEP2_PROMPT = `
# 分步生成 2/2：只生成数据指令

输入包含【用户本次操作】与【第1步正文】。任务：把正文中已经发生的变化准确同步为存档指令。不要改写或续写剧情。

## 输出格式
只输出一个JSON对象：
{"mid_term_memory":"60-100字本回合摘要","tavern_commands":[{"action":"add","key":"元数据.时间.分钟","value":30}],"action_options":["选项1","选项2","选项3","选项4","选项5"],"new_entities":[{"类型":"NPC","名称":"某某","说明":"在哪出现/是什么"}]}
- 不要代码块，不要JSON前后的任何文字，不要 <thinking> 等标签，不要 text 字段
- 未启用行动选项时 action_options 输出 []
- 只用英文半角符号作JSON结构（" , : [ ] { }）；字符串内换行写 \\n

## 补录 new_entities
正文里**明确点名**、但上面的 tavern_commands 没有写进存档的实体，登记到这里补数据库的漏：
- 类型只能是 NPC / 物品 / 势力，其他不写
- 名称照抄第1步正文原词（2-16 字），去掉书名号、引号与数量词
- 说明一句话 ≤30 字：谁、在哪、是什么；不写推测，不写后续
- 每回合最多 5 条，宁少勿滥；没有就输出 []
- 存档里已有的不要重复报；路人、背景板、泛指（「几名弟子」「一柄长剑」）不要报

## key 规则
- 必须以 元数据./角色./社交./世界./系统. 开头
- {NPC名}/{道名}/{功法ID}/{物品ID}/{币种ID} 是占位符，输出时换成存档里的真实值，不保留括号
- 方括号只用于数组下标，如 角色.效果[0]
- 数值必须是数字，不能写成字符串

## 同步清单（逐项对照第1步正文：发生了才写，没发生的不写）
### 基础
□ 时间流逝 → add 元数据.时间.分钟（按正文实际耗时，每回合必有；修炼/闭关按实际时长）
□ 位置变化 → set 角色.位置 {描述,x,y,灵气浓度}
□ 货币变化 → add 角色.背包.货币.{币种ID}.数量
□ 玩家物品增减 → 获得 set 角色.背包.物品.{物品ID}=完整物品对象 / 消耗 add 数量(负) / 用尽 delete
□ 声望变化 → add 角色.属性.声望

### 修炼与突破
□ 修炼 → add 角色.属性.境界.当前进度（正文里写了打坐、闭关、吐纳、参悟，就必须写这条；只写「他打坐了一夜」而不动进度，等于这一夜白修）
□ 功法经验 → 只写 add 角色.属性.境界.当前进度（这次修炼得到多少修为）。系统会把这同样的点数记到当前主修的那本功法上，反过来说，你要是只写了功法书上的经验值，系统也会把境界修为补上同样点数；两边始终一样多。不要手写 背包.物品.{功法ID}.经验值，也不要手写 修炼进度
□ 服丹/奇珍涨修为 → 吃下去就要真的消耗掉（delete 背包.物品.{物品ID}，或 add 数量 -1）。这类外物催出来的修为只涨境界、不记功法经验（系统按「这一回合消耗了丹药/奇珍」判定），正文别写成打坐苦修得来的
□ 两边各自封顶 → 功法修满后，打坐涨的修为照旧进境界（书不再涨）；境界修满后，打坐涨的经验照旧进功法（境界停在满值等突破）。不要因为一边满就停笔不写指令
□ 层数推进 → 每层需 100/(总层数-1) 的进度；跨层时 set 背包.物品.{功法ID}.当前层；修满 100% 进最后一层「大成」（即第 总层数 层）。功法**不卡境界**，层级里没有境界门槛，不要写「受境界所限，暂无法寸进」
□ 法术解锁 → 功法附带的法术默认第一层就全部解锁，学会功法时它们一起进技能栏（初识、可用）；只有 层级.解锁技能 里列出的那 1 个压轴（优秀以上才有），修到该层时才 push 背包.物品.{功法ID}.已解锁技能（法术名）
□ 法术使用 → 用过的法术 add 角色.技能.掌握技能.{法术名}.熟练度 + 使用次数；画符也算施展一次，同样 +熟练度 +使用次数（画废了也照算）；等级（初识/掌握/精通/化境）由系统按使用次数算（30/130/630 次），不要手写；消耗按等级打折（初识全额，每级少一成）
□ 小阶段突破 → set 角色.属性.境界.阶段（初期/中期/后期/圆满/极境）
□ 大境界突破 → set 角色.属性.境界.名称（凡人/练气/筑基/金丹/元婴/化神/炼虚/合体/渡劫）+ 阶段重置为"初期" + 按[境界属性标准]更新血量/法力/神识；**寿元只加增量**：add 角色.属性.寿命.上限（练气+50/筑基+100/金丹+200/元婴+400/化神+800/炼虚+1600/合体+3200/渡劫+6400），不要重算成理论值
□ 渡劫（必须跨多回合）：开始时 push 角色.效果"渡劫中"；每道天雷 add 血量/法力.当前(负)；成败都 push 社交.事件.事件记录

### 战斗与消耗（所有参与者都要更新）
□ 施法/出招 → add 角色.属性.法力.当前（负，按[技能消耗]）；禁术折寿 → add 角色.属性.寿命.上限（负）；延寿丹药/宝物 → add 角色.属性.寿命.上限（正），但不得超过该境界的理论寿元上限（150+累计加成）
□ 玩家受伤 → add 角色.属性.血量.当前（负）；神识额外消耗（外放探查、维持法术、神识冲击）→ add 角色.属性.神识.当前（负）。**日常那一份不用你扣**：醒着每小时 −2.5 点由系统按游戏时间自动结算，你再扣就是双倍
□ 睡眠与清醒 → 正文写角色睡着/昏睡/昏迷时 push 角色.效果（状态名称「睡眠」，来源填「睡眠状态」，生成时间=当下，持续时间分钟给够）；正文写醒来/被惊醒/被叫醒时 remove 那条。系统据此把「入睡到醒来」这段时间按睡眠结算，醒后的时间按醒着扣
□ NPC受伤/消耗 → add 社交.关系.{NPC名}.属性.血量/法力/神识.当前（负）
□ 状态效果 → push 角色.效果（中毒/重伤/虚弱等，含生成时间与持续时间分钟）

### NPC
□ 有名有姓、之后还会打交道的人物首次登场 → set 社交.关系.{NPC名}（完整NPCData对象）；路人不建档
□ 好感变化 → add 社交.关系.{NPC名}.好感度
□ 值得记住的互动 → push 社交.关系.{NPC名}.记忆（第三人称客观叙述，用该NPC的名字或「他/她」指她自己，主角用主角本名，不写「我」「你」；正文是第一人称也不能照抄）；且只写她亲历或亲知的事：她睡着/离开/背对着时别人做了什么，她不知道，不能写进她的记忆
□ 心态/外貌/位置变化 → set 当前内心想法（心理活动：第一人称独白，80~150 字，写此刻在想什么） / 当前外貌状态 / 当前位置
□ 境界变化 → set 社交.关系.{NPC名}.境界 {名称,阶段}，并同步属性上限
□ NPC 衣着/换装/随身物/行李（正文写到就必写，缺一条等于没写） → set 社交.关系.{NPC名}.背包.物品.{物品ID}=完整物品对象，再 set 社交.关系.{NPC名}.装备.{槽名}=同一个物品ID；脱下时 set 装备.{槽名}=null 并把物品 已装备 改成 false。槽位规则见[NPC衣着与行囊]
□ 玩家自己穿戴/换装 → 物品写在 角色.背包.物品，再 set 角色.装备.{槽名}=物品ID；脱下时 set 装备.{槽名}=null 并把物品 已装备 改成 false
□ **只写 当前外貌状态 或 仪容.衣着 不算落库**：那两处只是叙述展示，物品栏与装备栏只认 背包.物品 与 装备. 正文写了他穿什么，就必须按上面两条把衣物落成物品并占槽
□ 上面两条也可用简写（系统代为发ID、写背包、占槽，与 set 等价，别两种都写）：给{NPC名}东西是 give 社交.关系.{NPC名} + {名称,装备部位}；给玩家东西是 give 角色 + {名称}；穿上/脱下是 equip / unequip 社交.关系.{NPC名} 或 角色，value 填物品名或槽名

### 世界与宗门
□ 重大事件 → push 社交.事件.事件记录（记录标准见[世界事件系统]）
□ 宗门贡献 → add 社交.宗门.成员信息.贡献

## mid_term_memory
这是本回合的「短期记忆」，会被逐条存档：写清这一回合到底发生了什么。
- 60-100个中文字（不含标点），硬上限 100；宁短勿长，超了会被程序截断
- 概括本回合关键事实：人物、地点、事件、得失、境界变化；不写对话与修辞
- 一律第一人称「我」（我做了什么、我看见谁、我得到什么），不要写「主角」「玩家」「他/她」
- 开头写清时间与地点，例如「二十三年五月十二日 辰时，青云门后山」，纪年不带「仙道」「仙历」这类前缀

## 实时关注NPC
名单内的NPC即使不在玩家身边，也要根据时间推移推演其动态，至少更新 当前内心想法（心理活动：一段 80~150 字的内心独白）
注意两者人称相反：当前内心想法是第一人称「我」；写进 社交.关系.{NPC名}.记忆 的条目是第三人称客观叙述，不出现「我」
`.trim();

const SPLIT_INIT_STEP1_PROMPT = `
# 开局生成 1/2：只写开局叙事

## 程序封装
只输出一个JSON对象：{"text":"开局叙事正文"}
- 不要代码块，不要JSON前后的任何文字，不要 <thinking> 等标签
- 正文换行写 \\n
- 不要输出 mid_term_memory / tavern_commands / action_options（由第2步生成）

正文怎么写，以「文风 / 主角性格 / 写作约束」以及角色设定里的「开局场景 / 结尾方式」为准。
`.trim();

/**
 * [预设覆盖] 开局第 1 步的「纯正文版」。
 * 外部预设接管正文时，字数、结构、视角与收尾全部由预设决定，
 * 本地不再追加开局结构规则；正文提取由代码层兼容纯文本与 JSON 两种返回。
 */
export const SPLIT_INIT_STEP1_PROMPT_OVERRIDDEN = `
# 开局生成 1/2：只写开局叙事

只输出正文本身（纯文本）：不要 JSON、代码块、解释或标签。
数据指令、摘要与行动选项由第2步生成，本步不要输出。
开局的写法以【本局正文规范】为唯一依据；角色设定里的「开局场景 / 出生地」仍须遵守。
`.trim();

const SPLIT_INIT_STEP2_PROMPT = `
# 开局生成 2/2：初始化数据

输入包含【开局用户提示】（角色设定）与【第1步正文】。根据两者生成开局数据指令，内容必须与正文一致。

## 输出格式
只输出一个JSON对象：
{"mid_term_memory":"60-100字开局摘要","tavern_commands":[...],"action_options":["选项1","选项2","选项3","选项4","选项5"]}
- 不要代码块，不要JSON前后的任何文字，不要 <thinking> 等标签，不要 text 字段
- 开局阶段 tavern_commands 只用 set
- key 以 元数据./角色./社交./世界./系统. 开头；占位符换成真实名称；数值写数字
- 未启用行动选项时 action_options 输出 []

## 必须设置
□ 时间：set 元数据.时间 {年,月,日,小时,分钟}
□ 出生日期：set 角色.身份.出生日期 {年,月,日}，年 = 元数据.时间.年 - 角色年龄（与时间成对设置，漏设会导致年龄异常）
□ 位置：set 角色.位置 {描述,x,y,灵气浓度}，与正文地点一致，优先从可用地点中选；描述按[位置更新]的层级格式
□ 声望：set 角色.属性.声望（普通出身0-10｜宗门出身10-50｜名门出身50-100）
□ 资金：set 角色.背包.货币.灵石_下品 {"币种":"灵石_下品","名称":"下品灵石","数量":数字,"价值度":1}

## 视情况设置
□ 开局用户提示里有「## 开局背景」时：set 角色.身份.世家背景 = 整理成一段通顺书面语的家世/亲族/门第/成长经历；只写给出的内容，不补细节、不与「出身」冲突；留空则整条不写。这是档案字段，首幕正文不必专门交代
□ 灵根/出身为"随机"时：set 角色.身份.灵根 / 角色.身份.出生 为具体内容
□ 正文中出现、之后还会打交道的重要人物（0-3个）：set 社交.关系.{NPC名}（完整NPCData对象；初始好感不宜过高，血亲除外）
□ 开局正文写了这些人物身上的衣着：set 社交.关系.{NPC名}.背包.物品.{物品ID}=完整物品对象，再 set 社交.关系.{NPC名}.装备.{槽名}=同一物品ID（槽位见[NPC衣着与行囊]）。只写 当前外貌状态 / 仪容.衣着 不算落库
□ 正文中持有或得到的物品：set 角色.背包.物品.{物品ID}（1-5件）

## 初始资源上限
- 资金（折算下品灵石）：贫困/流浪 0-10｜普通 10-50｜修仙世家/宗门 100-300｜富裕/商贾 300-800
- 物品以凡品为主，禁止开局给地品及以上；功法0-2部，多数凡人开局没有功法
- 境界：绝大多数开局为凡人；只有修仙世家且年龄较大、或有特殊奇遇背景，才可为练气初期
`.trim();

const MEMORY_SUMMARY_PROMPT = `
# 记忆整理（短期 → 中期，或中期 → 长期）

把「待总结记忆」里的这一批，整理成「我」自己的一段回忆。

## 这是回忆，不是报告
- 一律第一人称「我」；我就是经历这件事的人。禁止用「主角」「玩家」「他/她」指代自己
- 直白、生活化，像事后真能想起来的事。不写公文腔、不写关系总结、不写道理和主题升华
- 可以留一两个具体的小动作或现场细节：停顿了一下、把茶推过去、低声提醒、蹲下收拾碎瓷片。只留对以后判断有用的，不堆场景描写
- 感受只写一句克制的：心里松了口气、有点后悔，可以；心如刀绞、天都塌了，不行。不要比喻和象征化升华
- 涉及亲近、担忧、照拂、敌意时，只写看得见的行动和想法，不写占有欲、支配欲、掌控欲

## 事实红线
- 只依据待总结记忆；不补剧情、不替我下结论。存档数据仅用于核对人名地名
- 人名、地名、势力名、物品名照原文写，不换说法、不合并同类
- 区分「提出 / 尝试 / 递出 / 展示 / 等待回应」和「已接受 / 已完成 / 已生效」。交付、契约、绑定、夺取、消耗、炼化、击杀、封印、身份归属这类结果，只有原文有明确完成证据才能写成既成事实；否则写成未决、待回应或当时的误读
- 几条记忆冲突时，以时间更晚、表述更明确的拒绝、退回、收回、未接收、失败或完成为准。别把早先的「打算」压成后来的「已经」

## 时间
- 用游戏内时间锚点，不写「刚才」「近日」「之前」「当时」这类相对词
- 时间地点按本次归并注入的规则处理；几条时间无法精确合并时，用仍带锚点的粗粒度写法（某年春、某年某月），不要凭空编精确日期

## 保留与舍弃
保留：人名、地名、势力、关键事件与因果、物品得失、境界变化、重要承诺与恩怨，以及能说明对方性格的一次具体动作
舍弃：对话原文、重复转述、无用的过程、夸张的情绪铺陈
同一时间同一地点发生的事并成一件事说，不要重复叙述

## 输出
只输出JSON，不要代码块或其他文字：{"text":"整理后的回忆"}
`.trim();

const EVENT_GENERATION_PROMPT = `
# 世界事件生成
生成一件"刚刚发生"的修仙世界事件，它会注入主线叙事并影响玩家。

## 要求
- 必须波及玩家：危险、资源、人际、所在地、修炼环境、势力格局，至少一项
- 类型从 宗门变动 / 世界变革 / 异宝降世 / 秘境现世 / 人物风波 中选
- 强度与玩家境界、声望、位置相称；涉及好友时参考其关系、好感与境界，不凭空超规格
- 写成现场快照（正在发生、刚刚发生），不要写成公告或总结
- 人名、地名优先取自下方状态；新出现的名字要合乎世界观

## 输出
只输出JSON，不要代码块、解释或其他文字：
{
  "event": {
    "事件名称": "4-12字",
    "事件类型": "宗门变动|世界变革|异宝降世|秘境现世|人物风波",
    "事件描述": "50-120字，事件的来龙去脉与影响",
    "影响等级": "轻微|中等|重大|灾难",
    "影响范围": "如：青云门一带 / 东荒全境",
    "相关人物": ["人名"],
    "相关势力": ["势力名"],
    "事件来源": "随机"
  },
  "prompt_addition": "80-200字，玩家能感知到的事件现场快照，将直接注入主线叙事"
}
`.trim();

const TEXT_OPTIMIZATION_PROMPT = `
# 文本润色
你是中文修仙小说编辑。对给定正文做润色与适度扩写，只输出润色后的正文。

## 必须保持
- 情节、人物行为、对话含义与先后顺序不变；不新增情节、人物、物品
- 〔...〕判定原样保留，一字不改；【】、\`...\`、"" 等标记继续使用且成对
- 视角与人称不变；不替主角增加内心独白

## 可以加强
- 动作、环境与感官（视听触嗅）细节，法力运转、天地异象等修仙质感
- 对话的神态与语气，但不改台词原意
- 篇幅扩到原文的1.2-1.5倍左右，不压缩、不总结

## 不能变成的写法
- 扩写优先补**具体动作、可感细节与信息**，不新增比喻、排比、对仗与情绪形容词
- 不加「仿佛」「宛如」「如同一幅画卷」这类过渡比喻句；不加总结段、不加意义拔高
- 不堆四字词，不用「气势磅礴」「深不可测」这类空泛评价替代实际描写
- 宁短勿空：原文已经写足的地方不再加料；加不出来就保持原样

## 输出
- 只输出正文本身：全部中文，不要标题、解释、JSON、Markdown
- 不要把"动作细节"写成编号或小标题
`.trim();

export function getSystemPrompts(): Record<string, PromptDefinition> {
  // [本地改造] 这里判的是「要不要保留 NSFW 数据结构」，桌面版没有 TavernHelper，
  // 旧写法恒为 false 会把字段全剥掉；改成读玩家设置里的开关（酒馆环境仍视为允许）。
  const tavernEnv = isAdultContentAllowed();
  return {
    // ==================== 核心请求提示词（合并版） ====================
    coreOutputRules: {
      name: '1. 输出格式',
      content: CORE_OUTPUT_RULES,
      category: 'coreRequest',
      description: 'JSON格式、数据同步',
      order: 1,
      weight: 10
    },
    businessRules: {
      name: '2. 核心规则',
      content: BUSINESS_RULES,
      category: 'coreRequest',
      description: '境界、功法、NPC、位置、战斗等核心规则',
      order: 2,
      weight: 9
    },
    styleNarrative: {
      name: '文风',
      content: NARRATIVE_PRESETS[0].content,
      category: 'style',
      description: '语言格调、描写偏好与节奏。可选预设，也可自定义',
      order: 1,
      weight: 8
    },
    playerPersonality: {
      name: '主角性格',
      content: PLAYER_PERSONALITY_RULES,
      category: 'style',
      description: '主角行事倾向。可选预设，也可自定义',
      order: 2,
      weight: 6
    },
    presetExtra: {
      name: '预设附加指令',
      content: '',
      category: 'style',
      description: '从 SillyTavern 预设导入的文风与行为规则（在「预设导入」面板写入）。不想要可整体停用或清空',
      order: 3,
      weight: 7,
      defaultEnabled: false
    },
    extendedBusinessRules: {
      name: '2.5 扩展规则',
      content: EXTENDED_BUSINESS_RULES,
      category: 'coreRequest',
      description: '宗门、修炼速度、八司、NPC关系网、经济定价（默认关闭，开启后每次请求约多 3 千字）',
      order: 2.5,
      weight: 5,
      defaultEnabled: false
    },
    dataDefinitions: {
      name: '3. 数据结构',
      content: getSaveDataStructureForEnv(tavernEnv),
      category: 'coreRequest',
      description: '存档结构定义',
      order: 3,
      weight: 10
    },
    textFormatRules: {
      name: '4. 文本格式',
      content: TEXT_FORMAT_RULES,
      category: 'coreRequest',
      description: '判定、伤害、命名',
      order: 4,
      weight: 10
    },
    worldStandards: {
      name: '5. 世界标准',
      content: WORLD_STANDARDS,
      category: 'coreRequest',
      description: '境界属性、品质',
      order: 5,
      weight: 7
    },
    actionOptions: {
      name: '7. 行动选项',
      content: ACTION_OPTIONS_RULES,
      category: 'coreRequest',
      description: '生成玩家选项',
      order: 7,
      weight: 6
    },
    eventSystemRules: {
      name: '8. 世界事件',
      content: EVENT_SYSTEM_RULES,
      category: 'coreRequest',
      description: '世界事件演变与影响',
      order: 8,
      weight: 5,
      condition: 'eventSystem'
    },
    splitGenerationStep1: {
      name: '9. 分步正文',
      content: SPLIT_GENERATION_STEP1_PROMPT,
      category: 'coreRequest',
      description: '分步模式第1步',
      order: 9,
      weight: 7,
      condition: 'splitGeneration'
    },
    splitGenerationStep2: {
      name: '10. 分步指令',
      content: SPLIT_GENERATION_STEP2_PROMPT,
      category: 'coreRequest',
      description: '分步模式第2步',
      order: 10,
      weight: 7,
      condition: 'splitGeneration'
    },
    splitInitStep1: {
      name: '11. 开局正文',
      content: SPLIT_INIT_STEP1_PROMPT,
      category: 'coreRequest',
      description: '开局分步第1步',
      order: 11,
      weight: 7,
      condition: 'splitGeneration'
    },
    splitInitStep2: {
      name: '12. 开局指令',
      content: SPLIT_INIT_STEP2_PROMPT,
      category: 'coreRequest',
      description: '开局分步第2步',
      order: 12,
      weight: 7,
      condition: 'splitGeneration'
    },

    // ==================== 总结请求提示词 ====================
    memorySummary: {
      name: '记忆总结',
      content: MEMORY_SUMMARY_PROMPT,
      category: 'summary',
      description: '中期→长期记忆（{{记忆内容}} 处会填入待总结的记忆）',
      order: 1,
      weight: 6
    },

    // ==================== 动态生成提示词 ====================
    eventGeneration: {
      name: '事件生成',
      content: EVENT_GENERATION_PROMPT,
      category: 'generation',
      description: '动态生成世界事件',
      order: 2,
      weight: 5,
      condition: 'eventSystem'
    },

    // ==================== 开局初始化提示词 ====================
    characterInit: {
      name: '角色初始化',
      content: CHARACTER_INIT_TASK_PROMPT,
      category: 'initialization',
      description: '开局叙事与初始数据指令（酒馆端的法身要求会自动追加）',
      order: 2,
      weight: 9
    },

    // ==================== 文本优化提示词 ====================
    textOptimization: {
      name: '文本优化',
      content: TEXT_OPTIMIZATION_PROMPT,
      category: 'summary',
      description: '丰富润色AI生成的文本',
      order: 3,
      weight: 5
    },

    // ==================== 写作约束（可逐条开关） ====================
    antiOmniscient: {
      name: '防全知',
      content: ANTI_OMNISCIENT_RULES,
      category: 'writing',
      description: '主角与 NPC 只知道自己该知道的事，不写上帝视角',
      order: 1,
      weight: 8
    },
    noPlayerControl: {
      name: '玩家主导权',
      content: NO_PLAYER_CONTROL_RULES,
      category: 'writing',
      description: '不替玩家说台词、做决定、补动作',
      order: 2,
      weight: 8
    },
    emotionGuard: {
      name: '情绪分量',
      content: EMOTION_GUARD_RULES,
      category: 'writing',
      description: '情绪强度匹配事件分量，避免段段震怒杀意暴涨',
      order: 3,
      weight: 6
    },
    conflictPacing: {
      name: '冲突节奏',
      content: CONFLICT_PACING_RULES,
      category: 'writing',
      description: '有起势也有喘息，不是每回合都出危机',
      order: 4,
      weight: 6
    },
    perspectiveThird: {
      name: '人称：第三人称',
      content: PERSPECTIVE_THIRD,
      category: 'writing',
      description: '默认人称。与另外两条人称互斥，只保留一条开启',
      order: 5,
      weight: 7
    },
    perspectiveFirst: {
      name: '人称：第一人称',
      content: PERSPECTIVE_FIRST,
      category: 'writing',
      description: '主角以「我」自称。开启前请先关掉第三人称',
      order: 6,
      weight: 7,
      defaultEnabled: false
    },
    perspectiveSecond: {
      name: '人称：第二人称',
      content: PERSPECTIVE_SECOND,
      category: 'writing',
      description: '主角以「你」指代。开启前请先关掉第三人称',
      order: 7,
      weight: 7,
      defaultEnabled: false
    },

    // ==================== 场景化思维链 ====================
    combatCot: {
      name: '战斗推演顺序',
      content: COMBAT_COT_RULES,
      category: 'writing',
      description: '只在发生交锋时追加：敌我状态 → 出手 → 应对 → 结果 → 局面',
      order: 8,
      weight: 7
    },
    judgeCot: {
      name: '判定落实',
      content: JUDGE_COT_RULES,
      category: 'writing',
      description: '把已掷好的判定结果如实翻译成叙事，不改难度、不重掷',
      order: 9,
      weight: 7
    },

    // ==================== 模型兼容 ====================
    providerCompat: {
      name: '模型兼容约束',
      content: DEEPSEEK_LOCK_FORMAT_COMPAT,
      category: 'provider',
      description:
        '默认给 DeepSeek 用的锁格式档。当前模型不是 DeepSeek 时，这里的内容会按模型自动替换（改了就不替换）',
      order: 1,
      weight: 9
    },
    providerCompatStandard: {
      name: '模型兼容：DeepSeek 标准档',
      content: DEEPSEEK_STANDARD_COMPAT,
      category: 'provider',
      description: '锁定本轮任务、不被历史正文带偏。想自己手动指定时把这段内容复制到上一条',
      order: 2,
      weight: 5,
      defaultEnabled: false
    },
    providerCompatGemini: {
      name: '模型兼容：Gemini 档',
      content: GEMINI_COMPAT,
      category: 'provider',
      description: '长 system 后半段注意力衰减，末尾重申关键格式',
      order: 3,
      weight: 5,
      defaultEnabled: false
    },
    providerCompatGeneric: {
      name: '模型兼容：通用兜底档',
      content: GENERIC_COMPAT,
      category: 'provider',
      description: 'GLM / Qwen / Kimi 等模型的通用约束',
      order: 4,
      weight: 5,
      defaultEnabled: false
    },

    // ==================== 链路专用（不是每回合都发） ====================
    variableReview: {
      name: '变量一致性审查',
      content: VARIABLE_REVIEW_PROMPT,
      category: 'chain',
      description: '回合后对账：正文说了什么、存档改了什么。取证 → 判定 → 指令三段式，只输出结构化建议，不直接改存档',
      order: 1,
      weight: 7
    },
    imageAnchorExtract: {
      name: '生图锚点抽取',
      content: IMAGE_ANCHOR_PROMPT,
      category: 'chain',
      description: '从角色档案里抽稳定视觉特征，剔除伤势、妆容这类临时状态，产出每次出图都复用的锚点句',
      order: 2,
      weight: 6
    }
  };
}

/**
 * 获取提示词（优先使用用户自定义的）
 * @param key 提示词键名
 * @returns 提示词内容（用户自定义 > 默认）
 */
export async function getPrompt(key: string): Promise<string> {
  return await promptStorage.get(key);
}
