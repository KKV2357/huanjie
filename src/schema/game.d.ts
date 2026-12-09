// src/types/game.d.ts

/**
 * @fileoverview
 * 坤舆图志 - 游戏核心数据结构天规
 * 此文件定义了整个游戏存档、角色、NPC等核心数据的TypeScript类型。
 * 所有数据结构均基于道友提供的最新《大道坤舆图》。
 */

import type { QualityType, GradeType } from '@/shared/data/itemQuality';
import type { World, TalentTier, Origin, SpiritRoot, Talent, BirthPlaceSelection } from '@/schema';
export type { WorldMapConfig } from '@/schema/worldMap';

// --- AI 元数据通用接口 ---
// 注意：存档落盘结构不允许出现 `_AI说明/_AI修改规则/_AI重要提醒` 等字段；
// 这些提示仅允许存在于提示词/代码内部，不进入 SaveData。
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface AIMetadata {}

// --- 系统与规则（可嵌入提示与限制） ---
export interface AttributeLimitConfig {
  先天八司?: {
    每项上限: number; // 先天八司共 8 项，单项最大值（默认20）
  };
}

export interface SystemConfig extends AIMetadata {
  初始年龄?: number; // 开局年龄，用于自动计算寿命
  开局时间?: GameTime; // 开局游戏时间，用于自动计算寿命
  规则?: {
    属性上限?: AttributeLimitConfig;
    装备系统?: string;
    品质控制?: string;
  };
  提示?: string | string[]; // 可放置给AI的约束提示，随存档一并注入
  nsfwMode?: boolean; // 是否开启NSFW模式
  nsfwGenderFilter?: 'all' | 'male' | 'female'; // NSFW性别过滤
  isTavernEnv?: boolean; // 是否为酒馆环境（用于判断是否需要生成法身数据）
}

// --- 状态变更日志接口 ---
export type StateChange = {
  key: string;
  action: string;
  oldValue: unknown;
  newValue: unknown;
};

export interface StateChangeLog {
  before?: any;
  after?: any;
  changes: StateChange[];
  timestamp?: string;
}

// --- 记忆条目接口 ---
export interface MemoryEntry {
  id: string;
  content: string;
  timestamp: Date;
  importance: number; // 1-10
  tags: string[];
  type: 'user_action' | 'ai_response' | 'system_event' | 'summary' | 'short' | 'mid' | 'long';
  hidden?: boolean; // 是否为隐藏记忆
  convertedFrom?: 'short' | 'mid' | 'long'; // 转换来源
  category: 'combat' | 'social' | 'cultivation' | 'exploration' | 'other';
  metadata?: {
    location?: string;
    npcs?: string[];
    items?: string[];
    skills?: string[];
  };
}

// --- 处理响应接口 ---
export interface ProcessedResponse {
  content: string;
  metadata: {
    confidence: number;
    reasoning: string[];
    memoryUpdates: MemoryEntry[];
    suggestedActions: string[];
    memoryStats?: {
      shortTermCount: number;
      midTermCount: number;
      longTermCount: number;
      hiddenMidTermCount: number;
      lastConversion?: Date;
    };
  };
}

// --- 天道系统相关类型 ---
export interface HeavenlyCalculation {
  天道值: number;
  修正因子: number;
  基础计算: any;
  [key: string]: any;
}

// 简化的核心属性类型（仅用于天道系统内部计算）
export interface CoreAttributes {
  攻击力: number;
  防御力: number;
  灵识: number;
  敏捷: number;
  气运: number;
  境界加成: number;
}

// 简化的死亡状态类型（仅用于天道系统内部判定）
export interface DeathState {
  已死亡: boolean;
  死亡时间?: string;
  死亡原因?: string;
}

// 简化的天道系统类型（仅用于内部计算，不存储到 PlayerStatus）
export interface HeavenlySystem {
  版本: string;
  角色名称: string;
  境界等级: number;
  核心属性: CoreAttributes;
  死亡状态: DeathState;
  更新时间: string;
}

// --- 基础与通用类型 ---

export interface Vector2 {
  X: number;
  Y: number;
}

export interface ValuePair<T> {
  当前: T;
  上限: T;
}

/** 英文字段名的ValuePair（用于vitals字段） */
export interface EnglishValuePair<T> {
  current: T;
  max: T;
}

/** 物品品质信息 - 新版本 */

export interface ItemQuality {
  quality: QualityType; // 品质等级：神、仙、天、地、玄、黄、凡
  grade: GradeType; // 品级：0-10
}


// --- 先天八司 ---

export interface InnateAttributes {
  气血: number;
  体魄: number;
  身法: number;
  灵性: number;
  悟性: number;
  气运: number;
  魅力: number;
  精神: number;
}

/** 英文键名的先天八司，用于组件传参 */

export interface InnateAttributesEnglish {
  vitality: number;
  physique: number;
  agility: number;
  spirituality: number;
  comprehension: number;
  fortune: number;
  charm: number;
  temperament: number;
}

export type AttributeKey = keyof InnateAttributesEnglish;

// --- 物品与背包 ---

/** 装备增幅或功法属性加成 */
export interface AttributeBonus {
  血量上限?: number;
  法力上限?: number;
  神识上限?: number;
  后天八司?: Partial<InnateAttributes>;
  /**
   * 服饰类魅力加成（见 constants/charmClothing.ts）
   * - 外套类用「魅力加算」：**-1.0 ~ +1.0**，穿得寒酸是负数（破衣 -1.0 / 不合身 -0.3），
   *   穿得体面才正（皮夹克 +0.5 / 豪华礼服 +0.8 / 精美皇帝服装 +0.9 / 天帝仙后服装 +1.0）
   * - 内衣类用「魅力乘算」：0.05 = +5%，0.07 = +7%（可正可负，范围 ±10%，粗劣破旧的是负数）
   * 两类互斥，外套优先（外套为负也照样屏蔽内衣）；这两个字段不落库，现算现用
   */
  魅力加算?: number;
  魅力乘算?: number;
  /** 防御值（直接加在九项的「防御」上，不折成体魄，也不动减伤） */
  防御值?: number;
  /** 修炼速度，百分比。与「道具加成」分别封顶，见 constants/equipmentSlots.ts */
  修炼速度?: number;
  /** 饰品魅力（面具、戒指这类非服饰件），等价于 魅力加算 */
  魅力?: number;
  [key: string]: any; // 允许其他动态属性
}

/** 功法技能（背包中功法物品的技能数组）—— 这里的「技能」即法术 */
export interface TechniqueSkill {
  技能名称: string;
  /** 招式：动作 + 对象（「以木行生机缠缚对手」）。不写「贵在无声」这类评价 */
  技能描述: string;
  消耗?: string;
  /** 伤害 / 控制 / 治疗 / 增益 / 遁走 */
  效果类型?: '伤害' | '控制' | '治疗' | '增益' | '遁走';
  /** 单次伤害点数 */
  伤害?: number;
  /** 持续秒数，瞬发不写 */
  持续?: number;
  /** 治疗点数 */
  治疗?: number;
  /** 遁走距离（丈） */
  距离?: number;
  /** 法术大阶：低阶（炼气筑基）/ 中阶（金丹元婴）/ 高阶（化神炼虚）/ 上阶（合体渡劫） */
  阶?: '低阶' | '中阶' | '高阶' | '上阶';
  熟练度要求?: number; // [R66] 只作强度档：老档没写 阶 时用它推阶与耗法，不再参与解锁
  /** [功法分层] 需要功法修到第几层才解锁（1~总层数-1）；缺省按 1 算（学会即解锁） */
  解锁层?: number;
  /** 五行属性标签（金/木/水/火/土）：法术与功法共用同一套标签，用于灵根准入与元素抗性结算 */
  属性标签?: string[];
  [key: string]: any; // 允许其他动态属性
}

/** 功法效果 */
export interface TechniqueEffects {
  修炼速度加成?: number;
  属性加成?: Partial<InnateAttributes & { [key: string]: number }>;
  特殊能力?: string[];
}

/** 物品类型 */
export type ItemType = '装备' | '功法' | '丹药' | '材料' | '符篆' | '其他';

/** 基础物品接口 */
export interface BaseItem {
  物品ID: string;
  名称: string;
  类型: ItemType;
  品质: ItemQuality;
  数量: number;
  已装备?: boolean; // true表示装备中/修炼中，false表示未装备
  描述: string;
  可叠加?: boolean;
}

/** 装备类型物品 */
export interface EquipmentItem extends BaseItem {
  类型: '装备';
  /** 合并增幅。新物品建议按「法宝 / 装饰」拆成两块写，这里作为兼容与兜底 */
  装备增幅?: AttributeBonus;
  特殊效果?: string | AttributeBonus;
  /**
   * 穿戴部位：外套 / 内衣 两类会参与魅力结算（外套加算、内衣乘算、互斥）；
   * 也可直接写槽位名（头部 / 上身外 / 左指 / 法宝1 …），见 constants/equipmentSlots.ts。
   */
  部位?: string;
  /** 可穿戴的槽位，写一个或几个。缺省时按名称关键词推断 */
  装备部位?: string | string[];
  /**
   * 物品类别标签，可同时挂两个：
   *   法宝 → 能进 3 个法宝栏；装饰 → 能进 14 个身体槽。
   * 例：戒指是「法宝 + 装饰」，面具是「法宝 + 装饰」，外袍只是「装饰」。
   */
  类别标签?: Array<'法宝' | '装饰'>;
  /** 法宝属性（如 +2% 修炼速度、+10 防御值） */
  法宝增幅?: AttributeBonus;
  /** 装饰属性（如 +0.1 魅力、-0.8 魅力） */
  装饰增幅?: AttributeBonus;
  /**
   * 系统给 NPC 补的默认行头（灰布短褐 / 灰布长裤 / 布鞋）。
   * 这类物品只占槽：不进物品栏列表，不参与增幅、防御、魅力任何结算。
   */
  默认填充?: boolean;
}

/** 功法类型物品 */
export interface TechniqueItem extends BaseItem {
  类型: '功法';
  功法效果?: TechniqueEffects;
  功法技能?: TechniqueSkill[]; // 改为数组格式
  /** 旧字段：0-100 的百分比进度，现为 经验值 折算出的镜像，读档时也会用它折算一次 */
  修炼进度?: number;
  /** 累计经验值（权威进度）：修满的总额 = techniqueExperience.totalExperienceOf(book) */
  经验值?: number;
  修炼中?: boolean; // 是否正在修炼（兼容旧代码）
  已解锁技能?: string[]; // 已解锁的技能名称列表
  /** 五行属性标签（金/木/水/火/土）：灵根属性与之有交集才可修炼 */
  属性标签?: string[];
  /** 通用功法（如《炼气诀》）：任何灵根皆可修，通常只用于低阶入门功法 */
  通用?: boolean;
  /** [功法分层] 总层数（2-10，**含修满才进的大成层**）。越高深的功法层数越多；缺省按 4 层推导 */
  总层数?: number;
  /** [功法分层] 已修到第几层（1 ~ 总层数）；第 总层数 层就是大成 */
  当前层?: number;
  /** [功法分层] 每层的加成与解锁法术（旧档的 境界 门槛已不再生效） */
  层级?: TechniqueLayerDef[];
  // 注意：新代码应使用 已装备 字段，修炼中 仅为向后兼容
}

/** 消耗品/材料类型物品（丹药、材料、其他） */
export interface ConsumableItem extends BaseItem {
  类型: '丹药' | '材料' | '其他';
  使用效果?: string;
}

/**
 * 符篆：把一门法术用符墨画在符纸上存起来，撕开即发。
 *
 * 效果字段与《掌握技能》同一套（招式 / 效果类型 / 伤害 / 持续 / 治疗 / 距离），
 * 因为画符时数值就照那门法术的登记值抄下来了 —— 释放的是封着的那一击，不是临场再算。
 * 释放不耗法力：法力在画符时已经灌进去了。
 */
export interface TalismanItem extends BaseItem {
  类型: '符篆';
  /** 封着的法术名，如「火球术」 */
  封印法术?: string;
  /** 符篆的大阶：与封着的法术同阶，低阶/中阶/高阶/上阶 */
  法术阶?: '低阶' | '中阶' | '高阶' | '上阶';
  /** 小阶：上品与原法术等同，中品九成、下品八成，精品强一成，极品强两成 */
  符品?: '下品' | '中品' | '上品' | '精品' | '极品';
  /** 画符时那门法术练到哪一档，记下来只为看，不参与结算 */
  绘制等级?: SpellGrade;
  /** 小阶折算后的威力系数：上品不写，下品 0.8、中品 0.9、精品 1.1、极品 1.2 */
  威力系数?: number;
  /** 画这一张时的成功率（0-100），只为看 */
  成功率?: number;
  /** 符纸：黄符纸（低阶）/ 青符纸（中阶）/ 银符纸（高阶）/ 金符纸（上阶） */
  符纸?: string;
  /** 符墨：低阶妖兽血、灵矿粉末、赤砂一类，随法术属性与阶位而定 */
  符墨?: string;
  /** 释放时做什么（动作 + 对象） */
  招式?: string;
  效果类型?: '伤害' | '控制' | '治疗' | '增益' | '遁走';
  伤害?: number;
  持续?: number;
  治疗?: number;
  距离?: number;
  /** 一句话写清撕开之后发生什么 */
  使用效果?: string;
}

/** 物品的联合类型 */
export type Item = EquipmentItem | TechniqueItem | ConsumableItem | TalismanItem;


/** 修炼功法引用（只存储引用，不存储完整数据） */
export interface CultivationTechniqueReference {
  物品ID: string;    // 引用背包中的功法ID
  名称: string;      // 功法名称（用于快速显示）
}

/** 功法一层的属性加成（每层 1~3 种，按品阶定数量；同书主题统一） */
export interface TechniqueLayerBonus {
  /** 加成类型：法术威力 / 法力上限 / 血量上限 / 防御 / 速度 / 神识 / 寿命 / 悟性 */
  类型: string;
  /** 只对「法术威力」有意义：金/木/水/火/土；留空表示全部法术 */
  目标?: string;
  数值: number;
  单位?: '%' | '年' | '点';
}

/** 功法的一层：修炼速度加成、该层加成、该层解锁的法术（境界门槛已废弃，不再生效） */
export interface TechniqueLayerDef {
  层: number;
  /** 修此层所需最低境界（如「练气」「筑基」「金丹」）；留空表示第 1 层即可修 */
  境界?: string;
  /** 修成此层增加的修炼速度（百分比，逐层累加） */
  修炼速度加成?: number;
  /**
   * [功法分层] 该层给的 1~3 种属性加成（不含解锁法术 —— 那是 解锁技能 的事）。
   * 同一本功法的所有层必须用同一套加成类型（侧重养生的每层都是寿命/血量上限）。
   */
  加成?: TechniqueLayerBonus[];
  /** 到达此层时解锁的法术名 */
  解锁技能?: string[];
  说明?: string;
}

/** 法术掌握等级：初识（用不满 30 次）→ 掌握（30 次）→ 精通（130 次）→ 化境（630 次） */
export type SpellGrade = '初识' | '掌握' | '精通' | '化境';

/** 掌握的技能（技能数据+进度合并）—— 这里是「法术」 */
export interface MasteredSkill {
  技能名称: string;
  技能描述: string;
  来源: string; // 来源功法名称
  消耗?: string; // 消耗说明
  /** 伤害 / 控制 / 治疗 / 增益 / 遁走 */
  效果类型?: '伤害' | '控制' | '治疗' | '增益' | '遁走';
  /** 招式：动作 + 对象，不含评价 */
  招式?: string;
  /** 单次伤害点数 */
  伤害?: number;
  /** 持续秒数，瞬发不写 */
  持续?: number;
  /** 治疗点数 */
  治疗?: number;
  /** 遁走距离（丈） */
  距离?: number;
  /** 法术大阶：低阶/中阶/高阶/上阶（由功法登记的阶带过来） */
  阶?: '低阶' | '中阶' | '高阶' | '上阶';
  /** 五行属性标签（法术与功法共用） */
  属性标签?: string[];
  /** 掌握等级：初识/掌握/精通/化境（由施展次数推导：30/130/630，写入时同步） */
  等级?: SpellGrade;
  /**
   * 锁定：功法已学会、法术已登记，但还没修到解锁层（或熟练度不够）。
   * 列表里要显示出来（让玩家知道这本书后面有什么），但不能施展、不进 AI 上下文。
   */
  锁定?: boolean;
  /** 来源功法里这条法术要求的层数 */
  解锁层?: number;

  // 进度数据（与技能数据合并）
  熟练度: number; // 技能熟练度
  使用次数: number; // 使用次数统计
}

export interface Inventory extends AIMetadata {
  灵石: {
    下品: number;
    中品: number;
    上品: number;
    极品: number;
  };
  /**
   * 新货币系统（可选，兼容旧存档）
   * - key = 币种ID（建议：无点号`.`，例如：灵石_下品 / 铜币 / 银两 / 金锭）
   * - value = 币种结构体（包含价值度/数量/描述等）
   */
  货币?: Record<string, CurrencyAsset>;
  货币设置?: CurrencySettings;
  物品: Record<string, Item>; // 物品现在是对象结构，key为物品ID，value为Item对象
}

export interface CurrencyAsset extends AIMetadata {
  币种: string; // 币种ID（建议与 key 一致）
  名称: string; // 展示名称
  数量: number; // 余额（整数为主，允许小数但建议避免）
  价值度: number; // 相对“基准币种”的价值（默认以 1 下品灵石为 1）
  描述?: string;
  图标?: string; // lucide 图标名，如：Gem / Coins / HandCoins / BadgeDollarSign
  /** 分组：'现金' = 现代纸币（人民币/美元…），与灵石、古币分开显示、不参与折算 */
  分组?: string;
}

export interface CurrencySettings extends AIMetadata {
  禁用币种: string[]; // 用户删除过的币种ID（避免数据修复再次自动补回）
  基准币种?: string; // 默认：灵石_下品
}

/** 功法中的技能信息 */
export interface SkillInfo {
  name: string;
  description: string;
  type: string; // 简化：统一为字符串类型
  unlockCondition: string;
  unlocked: boolean;
}

// --- 宗门系统相关类型 ---

/** 宗门类型 */
export type SectType = '正道宗门' | '魔道宗门' | '中立宗门' | '商会' | '世家' | '散修联盟';

/** 宗门职位 */
export type SectPosition =
  | '散修'
  | '外门弟子'
  | '内门弟子'
  | '核心弟子'
  | '传承弟子'
  | '执事'
  | '长老'
  | '太上长老'
  | '副掌门'
  | '掌门'
  // 兼容：部分存档/叙事会使用“宗主/副宗主”
  | '副宗主'
  | '宗主';

/** 宗门关系 */
export type SectRelationship = '仇敌' | '敌对' | '冷淡' | '中立' | '友好' | '盟友' | '附庸';

/** 修为境界等级 */
export type RealmLevel = '练气' | '筑基' | '金丹' | '元婴' | '化神' | '炼虚' | '合体' | '渡劫';

/** 宗门成员信息 */
export interface SectMemberInfo {
  宗门名称: string;
  宗门类型: SectType;
  职位: SectPosition;
  贡献: number;
  关系: SectRelationship;
  声望: number;
  加入日期: string;
  描述?: string;
}

/** 宗门基础信息 */
export interface SectInfo {
  名称: string; // 宗门名称
  类型: SectType; // 宗门类型
  等级: '一流' | '二流' | '三流' | '末流'; // 宗门等级
  位置?: string; // 总部位置
  描述: string; // 宗门描述
  特色: string[]; // 宗门特色
  成员数量: SectMemberCount; // 成员数量统计
  与玩家关系: SectRelationship; // 与玩家的关系
  声望: number; // 玩家在该宗门的声望
  可否加入: boolean; // 是否可以加入
  加入条件?: string[]; // 加入条件
  加入好处?: string[]; // 加入后的好处
  // 新增：宗门领导和实力展示
  领导层?: {
    宗主: string; // 宗主姓名
    宗主修为: string; // 如"元婴后期"
    副宗主?: string; // 副宗主姓名（如有）
    长老数量: number; // 长老总数
    最强修为: string; // 宗门内最强修为
  };
  // 新增：简化的势力范围信息
  势力范围?: {
    控制区域: string[]; // 控制的区域，如：["主城", "附属镇", "资源点"]
    影响范围: string; // 影响范围的简单描述，如："方圆百里"
    战略价值: number; // 战略价值 (1-10)
  };
}

/** 宗门成员数量统计 */
export interface SectMemberCount {
  总数?: number; // 总成员数
  total?: number; // 英文字段名兼容
  按境界?: Record<RealmLevel, number>; // 按境界统计
  byRealm?: Record<string, number>; // 英文字段名兼容
  按职位?: Record<SectPosition, number>; // 按职位统计
  byPosition?: Record<string, number>; // 英文字段名兼容
}

/** 宗门系统数据 */
export interface SectSystemData extends AIMetadata {
  availableSects: SectInfo[]; // 可用的宗门列表
  sectRelationships: Record<string, number>; // 与各宗门的关系值
  sectHistory: string[]; // 宗门历史记录 (修复拼写错误)
}

/** 宗门系统迁移记录 */
export interface SectMigrationRecord {
  来源版本: number;
  目标版本: number;
  时间: string;
  说明?: string;
}

/** 宗门系统数据 - V2 */
export interface SectSystemV2 extends AIMetadata {
  版本: number;
  当前宗门?: string | null;
  宗门档案: Record<string, WorldFaction>;
  宗门成员?: Record<string, string[]>;
  宗门藏经阁?: Record<string, any[]>;
  宗门贡献商店?: Record<string, any[]>;
  宗门任务?: Record<string, SectTaskItem[]>;
  宗门任务状态?: Record<string, SectTaskStatus>;
  迁移记录?: SectMigrationRecord;
  内容状态?: Record<string, SectContentStatus>; // 宗门内容初始化状态
  /** 宗门轻度经营（宗主面板） */
  宗门经营?: Record<string, SectManagementState>;
}

/** 宗门内容初始化状态 */
export interface SectContentStatus {
  藏经阁已初始化: boolean;
  贡献商店已初始化: boolean;
  最后更新时间?: string;
  演变次数: number; // AI随机增加内容的次数
}

// --- 宗门经营 ---

export interface SectManagementState extends AIMetadata {
  宗门名称: string;
  战力?: number; // 0-100（默认与 宗门档案.领导层.综合战力 同口径）
  安定?: number; // 0-100
  外门训练度?: number; // 0-100（用于战力与战损修正）
  府库?: {
    灵石?: number;
    灵材?: number;
    丹药?: number;
    阵材?: number;
  };
  设施?: Record<string, number>; // e.g. 练功房/藏经阁/炼丹房/护山大阵 -> level
  最近结算?: string; // ISO时间或游戏时间字符串
  月报?: Array<{
    时间: string;
    摘要: string;
    变化?: Record<string, number>;
  }>;
}

/** 宗门藏经阁功法 - 扩展版本 */
export interface SectLibraryTechniqueExtended {
  id: string;
  name: string;
  quality: string;
  qualityTier: string;
  cost: number;
  description: string;
  功法效果?: string;
  境界要求?: string;
  职位要求?: string; // 外门弟子/内门弟子/核心弟子等
  已被兑换?: boolean;
  剩余数量?: number;
}

/** 宗门贡献商店物品 - 扩展版本 */
export interface SectShopItemExtended {
  id: string;
  name: string;
  icon: string;
  type: string;
  quality: string;
  description: string;
  cost: number;
  stock?: number;
  使用效果?: string;
  限购数量?: number;
  职位要求?: string;
  稀有度?: '普通' | '稀有' | '珍贵' | '极品';
}

export interface SectTaskItem {
  任务ID: string;
  任务名称: string;
  任务描述: string;
  任务类型: string;
  难度: string;
  贡献奖励: number;
  额外奖励?: string;
  状态: string;
  期限?: string;
  发布人?: string;
  要求?: string;
}

export interface SectTaskStatus {
  已初始化: boolean;
  最后更新时间?: string;
  演变次数: number;
}

// --- 装备 ---

/** 装备槽类型 */
export interface EquipmentSlot {
  名称: string;
  物品ID: string;
  装备特效?: string[];
  装备增幅?: {
    血量上限?: number;
    法力上限?: number;
    神识上限?: number;
    后天八司?: Partial<InnateAttributes>;
  };
  耐久度?: ValuePair<number>;
  品质?: ItemQuality;
}

export interface Equipment extends AIMetadata {
  /** 旧版 6 个匿名槽，保留读写兼容；新角色按下面的具名槽存 */
  装备1?: string | null;
  装备2?: string | null;
  装备3?: string | null;
  装备4?: string | null;
  装备5?: string | null;
  装备6?: string | null;
  头部?: string | null;
  面部?: string | null;
  耳环?: string | null;
  颈部?: string | null;
  上身外?: string | null;
  上身内?: string | null;
  外套?: string | null;
  左手?: string | null;
  右手?: string | null;
  左指?: string | null;
  右指?: string | null;
  下身外?: string | null;
  下身内?: string | null;
  足部?: string | null;
  法宝1?: string | null;
  法宝2?: string | null;
  法宝3?: string | null;
}

// --- 生图锚点 ---

/**
 * 出图锚点：把「每次出图都必须一致」的视觉特征固化下来，避免同一角色换张图就变脸。
 * - 锚点句：直接拼进生图提示词的一句
 * - 字段：结构化版本，面板展示与逐字段比对用
 * - 指纹：抽取时角色档案的指纹，档案改过而指纹没变过，就说明锚点该重抽了
 * 见 utils/imageAnchorRecord.ts（纯逻辑）与 services/imageAnchorService.ts（模型抽取 + 落库）
 */
export interface ImageAnchorRecord {
  版本: number;
  锚点句: string;
  字段: Record<string, string>;
  来源: '规则' | 'AI';
  抽取于: string;
  指纹: string;
  备注?: string;
}

// --- 状态效果 ---

export type StatusEffectType = 'buff' | 'debuff'; // 统一小写

export interface StatusEffect {
  状态名称: string;
  类型: 'buff' | 'debuff';
  生成时间: {
    年: number;
    月: number;
    日: number;
    小时: number;
    分钟: number;
  };
  持续时间分钟: number;
  状态描述: string;
  强度?: number;
  来源?: string;
  时间?: string; // 可选：时间描述（如"3天"、"1个月"）
  剩余时间?: string; // 可选：剩余时间描述
}

// --- 角色实时状态 ---

export interface Realm {
  名称: string;        // 境界名称，如"练气"、"筑基"
  阶段: string;        // 境界阶段，如"初期"、"中期"、"后期"、"圆满"
  当前进度: number;    // 当前修炼进度
  下一级所需: number;  // 突破到下一阶段所需进度
  突破描述: string;    // 突破到下一阶段的描述
}
// 境界子阶段类型
export type RealmStage = '初期' | '中期' | '后期' | '圆满' | '极境';

// 境界子阶段定义
export interface RealmStageDefinition {
  stage: RealmStage;
  title: string;
  breakthrough_difficulty: '简单' | '普通' | '困难' | '极难' | '逆天';
  resource_multiplier: number; // 资源倍数（血量、法力、神识）
  lifespan_bonus: number; // 寿命加成
  special_abilities: string[]; // 特殊能力
  can_cross_realm_battle?: boolean; // 是否可越阶战斗
}

export interface RealmDefinition {
  level: number;
  name: string;
  title: string;
  coreFeature: string;
  lifespan: string;
  activityScope: string;
  gapDescription: string;
  stages?: RealmStageDefinition[]; // 境界子阶段，凡人境界没有子阶段
}



export interface PlayerStatus extends AIMetadata {
  境界: Realm; // 境界包含了修为进度（当前进度 = 修为当前，下一级所需 = 修为最大）
  声望: number;
  位置: {
    描述: string;
    x?: number; // 世界地图 x 坐标 (0-10000)
    y?: number; // 世界地图 y 坐标 (0-10000)
    灵气浓度?: number; // 当前位置的最终灵气浓度 0-200（修仙世界基准 30、古代 20、现代 10；城市×0.7、乡村×1.3、聚灵阵最多+30%），直接决定修炼速度
  };
  血量: ValuePair<number>;
  法力: ValuePair<number>;
  神识: ValuePair<number>;
  /**
   * 寿元。[R57] 上限 = 凡人基准 + 该境界累计加成。
   * `凡人基准` 是这个人作为凡人本来能活多少（一经确定终身不变，修仙 120 / 古代 80 / 现代 100，
   * 天花板 150）；老存档没有这个字段时按世界类型或 150 兜底，见 constants/lifespan。
   */
  寿命: ValuePair<number> & { 凡人基准?: number };
  状态效果?: StatusEffect[];
  宗门信息?: SectMemberInfo;
  事件系统?: EventSystem;
  // 注意: 玩家的NSFW数据存储在 SaveData.身体部位开发 中，不使用 PrivacyProfile
}

// --- MECE短路径：拆分“属性/位置/效果” ---
// 属性：动态数值（境界/血量/法力/神识/寿命/声望等）
export type PlayerAttributes = Pick<PlayerStatus, '境界' | '声望' | '血量' | '法力' | '神识' | '寿命'>;
// 位置：空间信息（从 PlayerStatus.位置 提取）
export type PlayerLocation = PlayerStatus['位置'];

/** 用于UI组件显示的角色状态信息 */
export interface CharacterStatusForDisplay {
  name: string;
  realm: Realm;
  age: number; // 来自寿命的当前值
  hp: string;
  mana: string;
  spirit: string;
  lifespan: ValuePair<number>;
  声望: number;
  cultivation_exp: number;
  cultivation_exp_max: number;
  vitality: number;
  physique: number;
  agility: number;
  spirituality: number;
  comprehension: number;
  fortune: number;
  charm: number;
  temperament: number;
}

// --- 世界数据类型定义 ---

/** 世界大陆信息 */
export interface WorldContinent {
  名称: string;
  name?: string; // 兼容英文名
  描述: string;
  /** 世界生成器给的配色，地图上按它上色；缺省用主题色 */
  颜色?: string;
  地理特征?: string[];
  修真环境?: string;
  气候?: string;
  天然屏障?: string[];
  大洲边界?: { x: number; y: number }[];
  主要势力?: (string | number)[]; // 兼容id和名称
  factions?: (string | number)[]; // 兼容英文名
}

/** 世界势力信息 - 统一的宗门/势力数据结构 */
export interface WorldFaction {
  id?: string | number; // 增加可选的id字段
  名称: string;
  类型: '修仙宗门' | '魔道宗门' | '中立宗门' | '修仙世家' | '魔道势力' | '商会组织' | '散修联盟' | string;
  等级: '超级' | '一流' | '二流' | '三流' | string;
  所在大洲?: string; // 增加可选的所在大洲字段
  位置?: string | { x: number; y: number }; // 支持字符串描述或坐标
  势力范围?: string[] | { x: number; y: number }[]; // 支持字符串数组或坐标数组
  描述: string;
  特色: string | string[]; // 支持字符串或字符串数组
  与玩家关系?: '敌对' | '中立' | '友好' | '盟友' | string;
  声望值?: number;

  // 宗门系统扩展字段 - 只对宗门类型势力有效
  特色列表?: string[]; // 宗门特色列表，替代 特色 字符串

  // 宗门成员统计
  成员数量?: SectMemberCount;

  // 宗门领导层 - 新增必需字段
  领导层?: {
    宗主: string;
    宗主修为: string; // 如"化神中期"、"元婴后期"等
    副宗主?: string;
    圣女?: string;
    圣子?: string;
    太上长老?: string;
    太上长老修为?: string;
    长老数量?: number; // 宗门长老数量
    最强修为: string; // 宗门内最高修为境界
    综合战力?: number; // 1-100的综合战力评估
    核心弟子数?: number;
    内门弟子数?: number;
    外门弟子数?: number;
  };

  // 势力范围详情
  势力范围详情?: {
    控制区域?: string[]; // 替代 势力范围 字符串数组
    影响范围?: string;
    战略价值?: number; // 1-10
  };

  // 加入相关
  可否加入?: boolean;
  加入条件?: string[];
  加入好处?: string[];

  // [本地增强] 势力人员名册 —— 从剧情中自动登记的已知成员
  // 姓名/职位/修为 未透露的字段填「未知」；只登记剧情中实际出现或被提及的成员
  人员名册?: Array<{
    姓名: string;
    职位: string;
    修为: string;
    备注?: string;
  }>;
}

/**
 * 世界地理区域（国/省/州/地方…）
 *
 * 它**不是势力**：只用于地图上画区域边界、给地点做归属。
 * 旧版导入会把这类数据塞进 势力信息，势力页因此长出一堆行政区。
 */
export interface WorldRegion {
  名称: string;
  类型?: string;
  所在大陆?: string;
  描述?: string;
  /** 世界生成器给的配色，地图上按它上色；缺省用主题色 */
  颜色?: string;
  区域边界?: { x: number; y: number }[];
}

/** 世界地点信息 */
export interface WorldLocation {
  名称: string;
  类型: '城池' | '宗门' | '秘境' | '险地' | '商会' | '坊市' | '洞府' | string;
  位置: string;
  coordinates?: { x: number; y: number }; // 原始坐标数据
  描述: string;
  特色: string;
  安全等级: '安全' | '较安全' | '危险' | '极危险' | string;
  开放状态: '开放' | '限制' | '封闭' | '未发现' | string;
  相关势力?: string[];
  特殊功能?: string[];
  /** 【境界地图集】该地点所属的境界地图名称（与 世界.地图集 的 key 对应） */
  targetRealm?: string;
}

/** 世界生成信息 */
export interface WorldGenerationInfo {
  生成时间: string;
  世界背景: string;
  世界纪元: string;
  特殊设定: string[];
  版本: string;
}

/** 完整的世界信息数据结构 */
export interface WorldInfo {
  世界名称: string;
  大陆信息: WorldContinent[];
  continents?: WorldContinent[]; // 兼容旧数据
  势力信息: WorldFaction[];
  /** 地理区域（国/省/州/地方）。不是势力，只供地图绘制区域边界 */
  区域信息?: WorldRegion[];
  地点信息: WorldLocation[];
  地图配置?: WorldMapConfig; // 新增地图配置
  经济?: EconomyState; // 可选：经济/货币波动（用于动态汇率、地区差异）
  /** 【境界地图集】该 WorldInfo 所属的境界名称（如 "练气期"），仅在地图集模式下使用 */
  targetRealm?: string;
  // 从 WorldGenerationInfo 扁平化
  生成时间: string;
  世界背景: string;
  世界纪元: string;
  特殊设定: string[];
  版本: string;
}

export interface EconomyState extends AIMetadata {
  /**
   * 全局货币波动系数（1=基准，建议范围 0.6~1.6）
   * key = 币种ID（如：灵石_下品 / 铜币）
   */
  货币波动?: Record<string, number>;
  /**
   * 地区货币波动（按 角色.位置.描述 作为 key，简单但直观）
   */
  地区波动?: Record<string, { 货币波动?: Record<string, number> }>;
  最后更新时间?: string;
}

// --- 事件系统 ---

/** 事件类型（可扩展） */
export type EventType =
  | '宗门变动'
  | '世界变革'
  | '异宝降世'
  | '秘境现世'
  | '人物风波'
  | '势力变动'
  | '天灾人祸'
  | string;

/** 事件记录 */
export interface GameEvent {
  事件ID: string;
  事件名称: string;
  事件类型: EventType;
  事件描述: string;
  影响等级?: '轻微' | '中等' | '重大' | '灾难' | string;
  影响范围?: string;
  相关人物?: string[];
  相关势力?: string[];
  事件来源: '随机' | '玩家影响' | '系统' | string;
  发生时间: GameTime;
}

/** 自定义事件模板 */
export interface CustomEventTemplate {
  id: string;
  名称: string;
  类型: EventType;
  描述模板: string; // 支持占位符如 {玩家名}、{位置}
  影响等级: '轻微' | '中等' | '重大' | '灾难';
  启用: boolean;
}

/** 事件系统配置 */
export interface EventSystemConfig {
  启用随机事件: boolean;
  最小间隔年: number;
  最大间隔年: number;
  事件提示词: string;
  // 事件类型开关
  启用事件类型?: {
    宗门变动?: boolean;
    世界变革?: boolean;
    异宝降世?: boolean;
    秘境现世?: boolean;
    人物风波?: boolean;
    势力变动?: boolean;
    天灾人祸?: boolean;
    特殊NPC?: boolean;
  };
  // 特殊NPC事件触发概率 (0-100)
  特殊NPC概率?: number;
  // 自定义事件模板
  自定义事件?: CustomEventTemplate[];
}

/** 事件系统（统一管理世界事件） */
export interface EventSystem {
  配置: EventSystemConfig;
  下次事件时间: GameTime | null;
  事件记录: GameEvent[];
}

// --- 世界地图 ---

// --- NPC 模块 ---

// TavernCommand is now imported from AIGameMaster.d.ts to avoid conflicts

/** 身体部位开发数据 */
export interface BodyPartDevelopment {
  部位名称: string; // 如：胸部、小穴、菊穴、嘴唇、耳朵等
  敏感度: number; // 0-100
  开发度: number; // 0-100（统一使用"开发度"，与AI提示词保持一致）
  特殊印记?: string; // 如：「已调教」「极度敏感」「可喷奶」、「合欢莲印」等
  特征描述: string; // 部位的详细描述，如："娇小粉嫩，轻触即颤"、"紧致温润，吸附感强"
  反应描述?: string; // 触发时的反应描述
  偏好刺激?: string; // 偏好的刺激方式
  禁忌?: string; // 不接受的刺激或触碰
}

/** 玩家身体部位开发数据 - 简化结构 */
export interface PlayerBodyPart {
  特征描述: string;
}

/** 酒馆端风华仪容。写可见的容貌、体态、衣着与气质，不写性行为。 */
export interface SplendorProfile {
  品题?: string;
  评分?: number;
  概述?: string;
  眉眼?: string;
  发型?: string;
  面部?: string;
  感官?: string;
  三围?: { 胸围?: number; 腰围?: number; 臀围?: number };
  罩杯?: string;
  气质?: Partial<Record<'清纯' | '妖媚' | '性感' | '端庄' | '冷艳' | '灵动', number>>;
  衣着?: Array<string | { 名称?: string; 描述?: string }>;
  穿搭?: string;
  身材体态?: string;
  肤色?: string;
  发色?: string;
  瞳色?: string;
}

/** 旧存档兼容类型：隐私生图已下线，字段只用于读取历史存档 */
export type IntimatePartKey = '胸部' | '小穴' | '肉棒' | '菊花';

/** 旧存档兼容类型：单个私密部位的出图记录：两层文字 + 图像库编号 */
export interface IntimatePartPortrait {
  /** 常规形态：尺寸、形状、颜色、质地等稳定特征 */
  常规描述?: string;
  /** 当前状态：勃起、湿润、红肿等会随场景变化的状态 */
  当前状态?: string;
  /** 旧版单层描述，读取时并入常规描述 */
  描述?: string;
  图像ID?: string;
  画风?: string;
  生成时间?: number;
}

export type IntimatePortraitMap = Partial<Record<IntimatePartKey, IntimatePartPortrait>>;

/** 玩家身体详细数据 (NSFW/Tavern Only) */
export interface BodyStats {
  // 基础体格
  身高: number; // cm
  体重: number; // kg
  体脂率?: number; // %

  // 三围数据
  三围: {
    胸围: number; // cm
    腰围: number; // cm
    臀围: number; // cm
  };

  // 性征描述
  胸部描述?: string; // 罩杯、形状等
  私处描述?: string; // 女性私处/特殊部位
  生殖器描述?: string; // 尺寸、形状、特征

  // 外观细节
  肤色?: string;
  发色?: string;
  瞳色?: string;
  纹身与印记?: string[];
  穿刺?: string[];

  // 敏感与开发
  敏感点?: string[];
  开发度?: Record<string, number>; // 部位 -> 0-100

  /** [本地增强][已停用] 旧存档里的私密部位出图记录，新版不再生成 */
  部位生图?: IntimatePortraitMap;

  // 其他
  其它?: Record<string, any>;
  罩杯?: string;
  仪容?: SplendorProfile;
}

/** 统一的私密信息模块 (NSFW) */
export interface FertilityStatus {
  是否可孕: boolean;
  当前状态: string; // 如：未怀孕/备孕/已怀孕/不具备
  妊娠月数?: number;
  预计分娩时间?: string;
  妊娠状态?: {
    是否怀孕: boolean;
    怀孕月数?: number;
    预计分娩时间?: string;
  };
}

export interface PrivacyProfile {
  是否为处女: boolean;
  身体部位: BodyPartDevelopment[];
  性格倾向: string;
  性取向: string;
  性癖好: string[];
  性渴望程度: number;
  当前性状态: string;
  体液分泌状态: string;
  性交总次数: number;
  性伴侣名单: string[];
  最近一次性行为时间: string;
  特殊体质: string[];
  性经验等级: string;
  亲密偏好: string[];
  亲密节奏: string;
  亲密需求: string;
  禁忌清单: string[];
  安全偏好: string;
  避孕措施: string;
  生育状态: FertilityStatus;
}

/** 一条关系：这个角色与某个对象之间的社交条目（人物页「关系」栏手动维护） */
export interface NpcRelationEntry {
  对象: string;
  关系: string;
  好感: number;
  知姓名: boolean;
  /** 外人面前/正式场合怎么称对方，如「陆先生」「柳师姐」 */
  正式称呼?: string;
  /** 私下、亲密或独处时怎么称对方，如「清羽」「宝宝」 */
  私下称呼?: string;
  /** 旧字段，只用于读老存档；读到就当作私下称呼 */
  本角色称对方?: string;
  备注?: string;
}

/** NPC核心档案 - 精简高效的数据结构 */
export interface NpcProfile {
  // === 核心身份 ===
  名字: string;
  // === 玩家已知度（认知渐进：未探明的信息不在 UI 露出）===
  本名?: string; // AI 预设的真名，玩家未探明前只存不显示
  姓名已公开?: boolean; // false = 名录显示「未知」
  已知称呼?: string; // 玩家怎么叫他，如「门外的老人」
  已知身份?: string; // 逐级丰富，如「学生」→「第一中学学生」→「初一学生」
  已知年龄?: number; // 玩家问出/推断出年龄后才写
  /**
   * 关系录：这个角色对谁的什么关系，一人可有多条（对照对象的名字）。
   * 纯手动维护的社交台账，AI 建档不写它；只有「对象 = 玩家」的那条在保存时会
   * 同步回 与玩家关系 / 好感度 / 姓名已公开，好让别人物页与正文口径一致。
   */
  关系录?: NpcRelationEntry[];
  /**
   * 这个角色怎么称呼玩家，分两层：正式（外人面前/正式场合）与私下（独处、亲密时）。
   * AI 建档时自行为有互动的 NPC 生成，随关系与身份推移改写；正文按场合挑，不硬替换。
   * 「对象 = 玩家」那条关系卡编辑的就是这两个值。
   */
  对玩家称呼?: { 正式?: string; 私下?: string };
  性别: '男' | '女' | '扶他' | '伪娘' | '其他';
  出生日期: { 年: number; 月: number; 日: number; 小时?: number; 分钟?: number }; // 出生日期（用于自动计算年龄）
  种族?: string; // 如：人族、妖族、魔族
  出生: string | { 名称?: string; 描述?: string }; // 出生背景，如："焚天林氏遗孤"（必填）
  /** 世家背景：从正文/记忆中整理出的家世、亲族、身份与家境，随记忆更新 */
  世家背景?: string;
  外貌描述: string; // AI生成的外貌描述，必填
  性格特征: string[]; // 如：['冷静', '谨慎', '好色']

  // === 修炼属性 ===
  境界: Realm;
  灵根: CharacterBaseInfo['灵根'];
  天赋: CharacterBaseInfo['天赋']; // 天赋列表
  先天八司: InnateAttributes; // NPC只有一个八司字段，不分先天/最终

  // === 核心数值（整合为属性对象）===
  属性: {
    血量: ValuePair<number>; // HP，生命值
    法力: ValuePair<number>; // MP/真元，法力值
    神识: ValuePair<number>; // 精神力
    寿元上限: number; // 最大寿命（当前年龄由出生日期自动计算）
    /** 该 NPC 的凡人底子（80~150），与玩家的 寿命.凡人基准 同义；缺了按姓名+出生日期稳定推导 */
    寿元基准?: number;
  };

  // === 社交关系 ===
  与玩家关系: string; // 如：道侣、师徒、朋友、敌人、陌生人
  好感度: number; // -100 到 100
  当前位置: {
    描述: string;
    x?: number; // 世界地图 x 坐标 (0-10000)
    y?: number; // 世界地图 y 坐标 (0-10000)
    灵气浓度?: number; // 当前位置的灵气浓度 0-200（口径同玩家）
  };
  势力归属?: string;

  // === 人格系统 ===
  人格底线: string[] | string; // 如：['背叛信任', '伤害亲友', '公开侮辱', '强迫违背意愿']，触犯后好感度断崖式下跌

  // === 记忆系统 ===
  记忆: Array<{ 时间: string; 地点?: string; 事件: string } | string>; // 兼容新旧格式：对象或纯字符串。正文一律第三人称客观叙述（句首主语为该NPC名字，不出现「我」），由提示词在写入时决定，见 dataDefinitions 的 [NPC记忆人称]
  记忆总结?: string[];

  // === 实时状态（用 set 直接替换）===
  当前外貌状态: string; // 如："脸颊微红，眼神迷离" / "衣衫整洁，神态自然"
  当前内心想法: string; // 心理活动：第一人称的一段内心独白（80~150 字），不是一句话标签

  // === 资产物品 ===
  背包: {
    灵石: { 下品: number; 中品: number; 上品: number; 极品: number };
    货币?: Record<string, CurrencyAsset>;
    货币设置?: CurrencySettings;
    物品: Record<string, Item>;
  };

  /** 装备栏（17 个具名槽，槽里存物品ID）。玩家替好感度 ≥ 90 的人整装时写这里 */
  装备?: Equipment;

  /** [本地增强] 肖像图片 id（图片本体在全局图像库 huanjie_image_library） */
  肖像?: string;

  /** [本地增强] 出图锚点：稳定视觉特征，见 ImageAnchorRecord */
  图像锚点?: ImageAnchorRecord;

  // === 可选模块 ===

  /** [本地增强][已停用] 旧存档里的私密部位出图记录，新版不再生成 */
  部位生图?: IntimatePortraitMap;
  仪容?: SplendorProfile; // 酒馆端风华，与私密信息分开
  私密信息?: PrivacyProfile; // 仅NSFW模式下存在
  实时关注: boolean; // 标记为关注的NPC会在AI回合中主动更新（即使离场也随回合推演）
  在场状态?: '在场' | '离场' | '已故' | string; // [本地增强] 人物分类：在场=每回合更新；离场=不上场不更新，上场时一次性补更；已故=数据冻结。未填视为"在场"（兼容旧存档）

  // === 扩展字段（用于“特殊NPC/定制人物”等业务标记，不影响核心生成）===
  扩展?: {
    specialNpc?: boolean;
    specialNpcId?: string;
    specialNpcTags?: string[];
  };

  // === 旧数据兼容字段 ===
  外貌?: string;
  性格?: string;
}


// --- 记忆模块 ---

export interface Memory extends AIMetadata {
  /**
   * 短期记忆：**每回合正文的略缩**，一条一回合，单条 ≤100 中文字（不含标点）。
   * 列表满 12 条时，最老的 10 条被压成 1 条中期记忆并从本列表删除，剩 2 条继续滚动。
   */
  短期记忆?: string[];
  /** 中期记忆：几次短期的总结，单条 ≤200 中文字；满 12 条时最老的 10 条压成 1 条长期。 */
  中期记忆: string[];
  /** 长期记忆：核心人设、世界观、重大事件的固化记忆，单条 ≤300 中文字，不设条数上限。 */
  长期记忆: string[];
  /**
   * 隐式中期记忆：旧版本用来存每回合 `mid_term_memory` 的副本，本质上是短期记忆的镜像。
   * @deprecated 现在 `mid_term_memory` 直接就是短期记忆本身，不再产生镜像。保留字段只为读老存档。
   */
  隐式中期记忆?: string[];
}

// --- 游戏时间 ---

export interface GameTime extends AIMetadata {
  年: number;
  月: number;
  日: number;
  小时: number;
  分钟: number;
}

// --- 存档数据核心 ---

export interface GameMessage {
  type: 'user' | 'ai' | 'system' | 'player' | 'gm';
  content: string;
  time: string;
  /**
   * 本回合玩家实际发送的输入。
   * 叙事历史只存 AI 正文，导出 HTML 需要把用户输入与这一条正文配对；
   * 旧存档没有这个字段，只能从新回合开始记录。
   */
  playerInput?: string;
  /**
   * 正文生图挂在这一回合上的插图 id（图片本体在全局图像库）。
   * 旧存档没有这个字段；生成成功后按叙事下标回填。
   */
  imageId?: string;
  stateChanges?: StateChangeLog; // 状态变更记录
  actionOptions: string[]; // 行动选项（必填）
  metadata?: {
    commands?: any[];
  };
}

// 保持人物关系为严格的字典，键为NPC名称/ID，值为NpcProfile

export interface SaveData {
  [key: string]: any;
}


// --- 单个存档槽位 ---

export interface SaveSlot {
  id?: string;
  存档名: string;
  保存时间: string | null;
  最后保存时间?: string | null; // 新增：最后保存时间
  游戏内时间?: string;
  游戏时长?: number; // 游戏时长（秒）
  角色名字?: string; // 角色名字
  境界?: string; // 当前境界
  位置?: string; // 当前位置
  修为进度?: number; // 修为进度
  世界地图?: WorldMap;
  存档数据?: SaveData | null;
  // 角色级共享槽位（如"上次对话"/"时间点存档"）写入时，记录数据原属哪个存档槽位。
  // 缺了它，回滚时无法判断这份备份能不能套用到当前存档上。
  来源存档槽位?: string;
}

// --- 角色基础信息 (静态) ---

export interface CharacterBaseInfo extends AIMetadata {
  名字: string;
  性别: '男' | '女' | '扶他' | '伪娘' | '其他' | string;
  出生日期: { 年: number; 月: number; 日: number; 小时?: number; 分钟?: number }; // 出生日期（用于自动计算年龄）
  种族?: string; // 添加种族字段
  境界?: string; // NPC当前境界
  世界: World;
  天资: TalentTier;
  出生: Origin | string;
  灵根: SpiritRoot | string;
  天赋: Talent[];
  /** 玩家自填外貌，开局由 AI 润色后写回 角色.外貌 */
  外貌?: string;
  /** 玩家自填性格，开局由 AI 润色后写回 角色.性格 */
  性格?: string;
  /** 玩家指定的开局场景，首幕正文据此展开 */
  开局场景?: string;
  /** 玩家填写的主角详细世家背景，开局整理后写入 角色.身份.世家背景 */
  开局背景?: string;
  /** 玩家在世界地图上选定的出生点（大陆 / 势力 / 具体地点），首幕正文须据此落点 */
  出生地?: BirthPlaceSelection | null;
  /**
   * 玩家指定的开局时间（仙道历）。出生年份由「开局年 - 年龄」反推，
   * 未指定时沿用旧口径（年 = 年龄）。
   */
  开局时间?: { 年: number; 月: number; 日: number; 小时?: number; 分钟?: number };

  // === 创角扩展选择（只读，开局写入后不再变动）===
  /** 开局身份：正数点数为返还，负数为额外消耗 */
  开局身份?: {
    名称: string;
    分类?: string;
    点数调整?: number;
    描述?: string;
    /** 玩家在开局信息里显式填写的宗门名；留空则开局按世界势力随机分配 */
    宗门名称?: string;
  } | null;
  /** 命格词条（特质） */
  特质?: Array<{
    名称: string;
    品级: string;
    点数: number;
    描述?: string;
    效果?: string;
    属性?: string[];
  }>;
  /** 开局伙伴，初始化时写入 社交.关系 */
  开局伙伴?: {
    名称: string;
    种族?: string;
    修为?: string;
    身份?: string;
    性别?: string;
    好感度?: number;
    背景?: string;
    是否自定义?: boolean;
    点数?: number;
  } | null;

  先天八司: InnateAttributes;
  后天八司: InnateAttributes; // 后天获得的八司加成（装备、大道等），开局默认全为0
  创建时间?: string; // 添加创建时间字段
  描述?: string; // 添加描述字段
  /** 装备栏（17 个具名槽，槽里存物品ID）。玩家替好感度 ≥ 90 的人整装时写这里 */
  装备?: Equipment;

  /** [本地增强] 肖像图片 id（图片本体在全局图像库 huanjie_image_library） */
  肖像?: string;

  /** [本地增强] 出图锚点：稳定视觉特征，见 ImageAnchorRecord */
  图像锚点?: ImageAnchorRecord;
}


// --- 角色档案 (动静合一) ---

export interface CharacterProfile {
  // 角色身份（静态信息，用于列表展示/导出）
  角色: CharacterBaseInfo;
  // 存档列表：'存档1'、'存档2'…；早期联机版用过的 '云端修行' / '存档' 现在就是普通槽位名
  存档列表: Record<string, SaveSlot>;

  // 废弃字段：为了兼容旧数据，保留但标记为废弃
  /** @deprecated 请使用存档列表，此字段仅用于兼容更早的扁平存档结构 */
  存档?: SaveSlot;
}

// --- 动作队列系统 ---

/** 动作类型 */
export type QueueActionType =
  | 'item_use'      // 使用物品
  | 'item_equip'    // 装备物品
  | 'item_discard'  // 丢弃物品
  | 'item_practice' // 修炼功法
  | 'npc_interact'  // NPC互动
  | 'custom';       // 自定义动作

/** 动作撤回数据 */
export interface ActionUndoData {
  type: QueueActionType;
  itemId?: string;
  itemName?: string;
  quantity?: number;
  originalQuantity?: number;
  [key: string]: any; // 其他撤回需要的数据
}

/** 单个动作项 */
export interface QueueActionItem {
  id: string;
  text: string; // 显示给用户的文本
  type: QueueActionType;
  canUndo: boolean; // 是否可以撤回
  undoData?: ActionUndoData; // 撤回时需要的数据
  timestamp: number;
}

/** 动作队列 - 用于收集用户操作的文本描述 */
export interface ActionQueue {
  actions: QueueActionItem[]; // 动作列表
}

// --- 顶层本地存储结构 ---

export interface LocalStorageRoot {
  当前激活存档: {
    角色ID: string;
    存档槽位: string; // e.g., "存档1" for single player, or a default key for online
  } | null;
  角色列表: Record<string, CharacterProfile>; // 以角色唯一ID (char_1001) 为key
}

export type Continent = WorldContinent;
export type Location = WorldLocation;

// --- 修炼速度系统 ---

/**
 * 修为获取影响因子。
 * 唯一公式：修为获取 = 1.0 × 悟性系数 × 灵根系数 × 功法系数 × 灵气系数 × 时辰系数 × 辅助系数
 * 实现见 utils/cultivationSpeedCalculator.ts，口径见 constants/spiritualQi.ts。
 */
export interface CultivationSpeedFactors {
  悟性系数: number;        // 悟性 ÷ 10（悟性 10 → 1.0、20 → 2.0）
  灵根系数: number;        // 所修功法对应五行点数取档：10 点 = 1.0，每 +10 点 +0.1，封顶 1.9；不足 10 点为 0
  功法系数: number;        // 1 + min(20%, 功法自带 + 已修各层之和)；与品级无关
  灵气系数: number;        // 灵气浓度 ÷ 30（30 常蕴 = 1.0）
  时辰系数: number;        // 每日修炼时辰 ÷ 6，上限 6 时辰（12 小时）
  辅助系数: number;        // 1 + 丹药(≤20%) + 灵石灵物(≤10%)，最高 1.30
}

/** 修为获取计算结果 */
export interface CultivationSpeedResult {
  修为获取: number;        // 每天（每回合）获得的修为
  可否修炼: boolean;       // 灵根系数为 0（该系点数不足 10）时为 false
  明细: string;            // 「1.0 × 悟性1.2 × 灵根1.4 × 功法1.45 × 灵气1.0（30 点） × 时辰1.0（6/6）」
  因子详情: CultivationSpeedFactors;
}

/** 境界突破时间标准（游戏时间） */
export interface RealmBreakthroughTime {
  境界名称: string;
  阶段: string;
  最短月数: number;        // 最短突破时间（月）
  标准月数: number;        // 标准突破时间（月）
  最长月数: number;        // 最长突破时间（月）
  // 兼容旧格式
  最短时间?: string;       // 如 "1年"
  标准时间?: string;       // 如 "5年"
  最长时间?: string;       // 如 "20年"
  突破难度?: '简单' | '普通' | '困难' | '极难' | '逆天';
}

// --- 八司系统约束 ---

/** 八司约束配置 */
export interface EightSiConstraints {
  先天八司: {
    每项上限: 20;          // 固定值，不可修改（单项上限 20，八项合计 160）
    总分上限: 80;          // 8项 × 10（先天八司）
    对加成权重: 0.7;       // 占总加成的70%
  };
  后天八司: {
    每项上限: 20;          // 单项最大值
    单次增加上限: 3;       // 每次最多增加1-3点（极稀有机缘可达5点）
    单次减少上限: 5;       // 每次最多减少1-5点（惩罚）
    对加成权重: 0.3;       // 占总加成的30%
    获取方式: string[];    // ['装备', '天赋', '丹药', '机缘']
  };
}

/** 八司加成结果 */
export interface EightSiBonus {
  修炼速度加成: number;    // 百分比 0-100
  战斗力加成: number;      // 百分比 0-100
  感知范围加成: number;    // 百分比 0-100
  交际能力加成: number;    // 百分比 0-100
  机缘概率加成: number;    // 百分比 0-100
}

/** 八司权重配置 */
export interface EightSiWeights {
  气血: number;
  体魄: number;
  身法: number;
  灵性: number;
  悟性: number;
  精神: number;
  气运: number;
  魅力: number;
}

