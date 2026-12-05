/**
 * 此文件定义了与 AI Game Master (游戏主控) 交互的核心数据结构。
 * 它是整个动态交互系统的“天道法则”。
 * 基于《幻界·AI交互完全参考书》 v1.0.0 天道定稿
 */

// =======================================================================
//                           核心：天道指令
// =======================================================================

/**
 * 定义单条酒馆变量操作指令的结构。
 */
export interface TavernCommand {
  action: "set" | "add" | "delete" | "push" | "pull";
  key: string; // 支持点状路径, e.g., "character.identity.age"
  value?: unknown;
  scope?: "global" | "chat" | "character" | "message"; // 可选字段，实际不使用
}

// =======================================================================
//                           核心：角色与物品定义
// =======================================================================


/**
 * 角色/NPC 完整数据结构 (Ultimate Version)
 * 根据《参考书》第二章定义
 */
export interface GameCharacter {
  // ==================== 基础信息 ====================
  identity: {
    name: string;
    title?: string;
    age: number;
    apparent_age: number;
    gender: string;
    description: string;
  };

  // ==================== 修为境界 ====================
  cultivation: {
    realm: string;
    realm_progress: number;
    lifespan_remaining: number;
    breakthrough_bottleneck?: string;
  };

  // ==================== 六维根骨 ====================
  attributes: {
    STR: number; // 力量
    CON: number; // 体质
    DEX: number; // 身法
    INT: number; // 悟性
    SPI: number; // 神魂
    LUK: number; // 气运
  };

  // ==================== 三大资源 ====================
  resources: {
    qi: { current: number; max: number };   // 血量
    ling: { current: number; max: number }; // 法力
    shen: { current: number; max: number }; // 神识
  };

  // ==================== 天赋资质 ====================
  qualities: {
    origin: {
      name: string;
      effects: string[];
    };
    spiritRoot: {
      name: string;
      quality: string;
      attributes: string[];
    };
    physique?: {
      name: string;
      effects: string[];
    };
    talents: Array<{
      name: string;
      type: string;
      effects: string[];
    }>;
  };

  // ==================== 修仙百艺 ====================
  skills: {
    [key: string]: { // 动态支持多种技艺
      level: number;
      rank: string;
      [key: string]: any;
    };
  };

  // ==================== 功法装备 ====================
  cultivation_arts: {
    main_technique?: {
      name: string;
      rank: string;
      proficiency: number;
      special_effects: string[];
    };
    combat_techniques?: Array<{
      name: string;
      type: string;
      cost: number;
      cooldown: number;
    }>;
    auxiliary_techniques?: string[];
  };

  equipment: {
    weapon?: Item;
    armor?: Item;
    accessories: Item[];
    treasures: Item[];
    consumables: Item[];
  };

  // ==================== 社交关系 ====================
  social: {
    faction?: string;
    职位?: string;
    master?: string;
    disciples?: string[];
    dao_companion?: string;
    relationships: Record<string, {
      value: number;
      type: string;
    }>;
    声望: Record<string, number>;
  };

  // ==================== 隐藏状态 ====================
  hidden_state: {
    karma: {
      righteous: number;
      demonic: number;
      heavenly_favor: number;
    };
    dao_heart: {
      stability: number;
      demons: string[];
      enlightenment: number;
    };
    special_marks: string[];
  };

  // ==================== 当前状态 ====================
  status: {
    conditions: string[];
    location: string;
    activity: string;
    mood?: string; // 心情，可选
  };
}


// =======================================================================
//                           核心：AI请求与响应
// =======================================================================

/**
 * 发送给 AI Game Master 的结构化请求对象 (天道请求)。
 * 它现在直接使用完整的角色数据结构。
 */
export interface GM_Request {
  /** 完整的角色数据 */
  character: GameCharacter;
  /** 完整的世界状态 */
  world: {
    lorebook: string;
    mapInfo: any;
    time: string;
  };
  /** 记忆模块 */
  memory: {
    short_term: string[];
    mid_term: string[];
    long_term: string[];
  };
}

/**
 * AI Game Master 返回的结构化响应对象 (天道响应)。
 */
export interface GM_Response {
  /** AI生成的主要叙事内容，用于展示给用户。也作为短期记忆存储 */
  text: string;
  /**
   * 一个包含所有状态变更指令的数组。
   * 前端需要解析并执行这些指令。
   */
  tavern_commands?: TavernCommand[];
  /** 新增：用于承载关键记忆的烙印，将被注入到中期记忆中。 */
  mid_term_memory?: string;
  /**
   * AI 补录清单：正文里明确出现、但 `tavern_commands` 没有写进状态的实体。
   * 只收 NPC / 物品 / 势力 三类，由 `dbEntityBackfill.recordBackfillEntities` 校验后并入剧情数据库。
   * 原始值不做假设（模型输出不可信），一律逐项校验。
   */
  new_entities?: unknown[];
  /** 短期记忆（别名，指向text字段） */
  short_term_memory?: string;
  /** 新增：用于承载AI返回的结构化数据，例如生成的物品、角色等。 */
  json?: any;
  /** 处理后的具体出身（从随机出身转化而来） */
  processedOrigin?: string;
  /** 处理后的具体灵根（从随机灵根转化而来） */
  processedSpiritRoot?: string;
  /** AI缓存的世界数据 */
  cachedWorldData?: any;
  /** 可选：当触发【判定】时，返回本次判定的结构化结果 */
  judgement?: {
    type: string;
    dc: number;
    roll: number; // 1-100
    success_rate: number; // 0-100
    grade: '天眷' | '完胜' | '险胜' | '失手' | '反噬' | string;
    details?: any;
  };
  stateChanges?: import('@/schema/game').StateChangeLog;
  system_messages?: string[];
  /** 行动选项（必填，3-5个选项） */
  action_options: string[];
  /**
   * [本地改造] 本轮生成失败时，上游抛出的真实错误原文。
   * 存在这个字段说明「模型根本没回复」，不是「回复的格式不对」。
   * 界面据此直接展示 401 / 断网 / Key 失效等原因，而不是笼统报「格式不正确」。
   */
  error?: string;
  /**
   * [本地改造] 本回合是「降级提交」：正文有效，但模型没按约定给出结构化字段。
   * - `no-json`：模型回了纯正文、没有 JSON 外壳，mid_term_memory 由系统从正文截取兜底，
   *   tavern_commands 为空。
   * - `salvaged`：本回合请求中断/取消，正文是从流式缓冲里抢救回来的，状态没有更新；
   * - `salvaged-backfilled`：同上，但数值与物品已由副模型按抢救回来的正文补录。
   * - `step3-backfilled`：分步生成的第 2 步没拿到指令，已由第 3 步（换一个模型）补录。
   * 界面据此提示玩家「数值本回合没有变化 / 已补录」，而不是让玩家以为状态正常更新了。
   */
  degraded?: {
    kind: 'no-json' | 'salvaged' | 'salvaged-backfilled' | 'step3-backfilled';
    message: string;
  };
}
