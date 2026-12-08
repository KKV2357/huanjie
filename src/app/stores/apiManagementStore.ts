/**
 * API管理Store - 支持多个API配置
 *
 * 双模式架构：
 * - 酒馆端（Tavern）：主API（main）永远通过酒馆TavernHelper调用，辅助功能可配置独立API
 * - 网页端（Web）：所有功能都通过配置的自定义API调用
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { API_PROVIDER_PRESETS, type APIProvider, type ThinkingLevel } from '@/engine/ai/aiService';
import { apiKindOfUsage, pickApiByKind } from '@/engine/ai/apiSelection';
import { isImageProvider } from '@/shared/data/apiProviderKinds';

export interface APIConfig {
  id: string;
  name: string;
  provider: APIProvider;
  url: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  thinkingLevel?: ThinkingLevel;
  enabled: boolean;
  forceJsonOutput?: boolean;  // 仅 DeepSeek、Gemini 会在请求里打开 JSON 模式
  /** 生图默认宽。回合标记里的 size 优先。 */
  imageWidth?: number;
  imageHeight?: number;
  imageSteps?: number;
  imageScale?: number;
  negativePrompt?: string;
  /**
   * [NAI] 画师串：玩家自己写的 `artist:xxx, artist:yyy` 标签。
   *
   * NAI 的画风主要由画师标签决定，不同画师串出来的完全是两种画面，
   * 这件事没法用「内置模板」覆盖——所以给一个自由输入口。
   * 生图时拼在提示词前部（画质词之后），并且计入 512 个 T5 token 的预算。
   */
  artistPrompt?: string;
  /** 生图质量档位（GPT 图片接口使用：low / medium / high / auto） */
  imageQuality?: string;
  /** 单次生图请求超时（秒），留空用接口默认超时 */
  imageTimeout?: number;
  /** 每分钟最多请求次数，留空不限制 */
  imageRpm?: number;
  /**
   * [NAI / GPT 生图] 用户自定义接口后缀。位于「API 地址」之后程序拼的路径，
   * 如 `/ai/generate-image`、`/my/generate`。留空（undefined）= 用默认后缀；
   * 显式空串 = 地址栏本身就是完整接口地址，不再追加。
   */
  generatePath?: string;
  /** [NAI / GPT 生图] 用户自定义模型列表后缀，语义同 generatePath。 */
  modelsPath?: string;
  /**
   * [ComfyUI] 工作流 JSON（API 格式）。存原文而不是解析后的图，
   * 一是用户随时能改，二是解析失败时原样回显便于排查。
   */
  comfyWorkflow?: string;
  /** [ComfyUI] 正向提示词节点 id；留空自动从采样节点的 positive 连线上找 */
  comfyPositiveNode?: string;
  /** [ComfyUI] 负向提示词节点 id；留空自动找 */
  comfyNegativeNode?: string;
  /** [ComfyUI] 采样器名（euler / euler_ancestral / dpmpp_2m / dpmpp_2m_sde …） */
  comfySampler?: string;
  /** [ComfyUI] CFG（提示词强度），留空沿用工作流里的值 */
  comfyCfg?: number;
  /** [ComfyUI] 调度器（normal / karras / exponential …），留空沿用工作流 */
  comfyScheduler?: string;
}

/** 分步生成第 2 步的思考模式（见 aiGenerationSettings.splitStep2Thinking） */
export type Step2ThinkingMode = 'off' | 'low' | 'follow';

export type APIUsageType =
  | 'main'  // 主游戏流程
  | 'memory_summary'  // 记忆总结（包括NPC记忆）
  | 'embedding'  // 向量/语义检索用 Embedding
  | 'text_optimization'  // 文本优化
  | 'instruction_generation'  // 指令生成（含思维链推理）
  /**
   * 第 2 步失败时的兜底指令生成（分步生成的「第 3 步」）。
   *
   * 分步生成里第 2 步负责把正文翻译成 tavern_commands。这一步最容易出问题：
   * 模型不给 JSON、JSON 写坏、或者干脆空手而归。那时正文已经写好了，
   * 不能因为它一家之言就让数值/物品原地不动 —— 换一个模型再问一次，
   * 往往就成了（不同模型对 JSON 的服从度差很多）。
   * `apiId === 'default'` 表示不指定：由系统自动挑一个与第 2 步不同的模型。
   */
  | 'instruction_fallback'
  | 'event_generation'  // 世界事件生成（随机事件/世界变革等）
  | 'sect_generation'  // 宗门内容生成（藏经阁、贡献商店等）
  | 'location_lookup'  // 位置判定（结合正文推断玩家在世界地图上的落点）
  /** 回合后变量一致性审查：核对正文与存档的缺口，只出建议指令，不直接改档 */
  | 'variable_review'
  /** 生图锚点抽取：从角色档案反解稳定的视觉特征，供肖像出图复用 */
  | 'image_anchor'
  /**
   * 数据助手：玩家用自然语言改存档（角色、功法、记忆、属性等）。
   * 只在玩家点发送时调用，不参与回合流程，所以没写进「每回合多一次调用」那批。
   */
  | 'assistant'
  /** 肖像生图（NAI / GPT 图片，不走对话） */
  | 'image_portrait'
  /** 正文生图：每回合正文落库后后台出插图 */
  | 'image_scene'
  /** 隐私生图：私密部位特写，受成人向开关约束 */
  | 'image_private';

/**
 * 辅助功能的生成模式（仅酒馆端可选）
 * - raw: 仅使用提示词和必要上下文，不包含完整角色卡和聊天历史
 * - standard: 包含完整角色卡、聊天历史和游戏状态
 */
export type GenerationMode = 'raw' | 'standard';

export interface FunctionModeConfig {
  type: APIUsageType;
  mode: GenerationMode;  // 仅酒馆端有效，网页端强制raw
}

/**
 * 功能启用状态配置
 * 用于控制某些可选功能是否启用（如文本优化、记忆总结等）
 */
export interface FunctionEnabledConfig {
  type: APIUsageType;
  enabled: boolean;
}

export interface APIAssignment {
  type: APIUsageType;
  apiId: string;  // 对应API配置的ID
}

/**
 * 运行模式
 * - tavern: 酒馆端，主API通过TavernHelper，辅助功能可用独立API
 * - web: 网页端，所有功能都通过自定义API
 */
export type RunMode = 'tavern' | 'web';

export const useAPIManagementStore = defineStore('apiManagement', () => {
  const normalizeDeepSeekConfig = (config: APIConfig): APIConfig => {
    const isDeepSeek = config.provider === 'deepseek' || (config.url || '').toLowerCase().includes('deepseek.com');
    if (!isDeepSeek) return config;

    const preset = API_PROVIDER_PRESETS.deepseek;
    const normalized: APIConfig = { ...config };
    const model = (normalized.model || '').trim();
    if (!model || model === 'deepseek-chat' || model === 'deepseek-reasoner' || model === 'deepseek-v4-flash' || model === 'deepseek-v4-flash-vision-exp') {
      normalized.model = preset.defaultModel;
    }
    if (!normalized.url) {
      normalized.url = preset.url;
    }
    if (!Number.isFinite(normalized.maxTokens) || normalized.maxTokens < 100) {
      normalized.maxTokens = preset.defaultMaxTokens || 64000;
    } else if (preset.maxOutputTokens && normalized.maxTokens > preset.maxOutputTokens) {
      normalized.maxTokens = preset.maxOutputTokens;
    }

    return normalized;
  };

  const normalizeOpenAIConfig = (config: APIConfig): APIConfig => {
    if (config.provider !== 'openai' || config.model !== 'gpt-5.6') return config;
    return { ...config, model: API_PROVIDER_PRESETS.openai.defaultModel };
  };

  /**
   * 「未指定」的哨兵值。
   *
   * 2.0.0 之前，store 会在首次加载时 push 一条 id='default' 的「默认API」占位条目
   * （openai 地址、空 Key、不能删、不能停用），所有功能默认指向它。它其实没有任何
   * 实际配置，只是让「没选过 API」有个落点，于是列表里永远多出一条点开是空的卡片。
   *
   * 现在这条占位条目不再创建，'default' 只作为**分配表里的字符串**表示「不指定」：
   * 未指定时由 getAPIForType 自动挑一个同类可用渠道。配置列表里可以有零条 API。
   */
  const DEFAULT_API_ASSIGNMENTS: APIAssignment[] = [
    { type: 'main', apiId: 'default' },
    { type: 'memory_summary', apiId: 'default' },
    { type: 'embedding', apiId: 'default' },
    { type: 'text_optimization', apiId: 'default' },
    { type: 'instruction_generation', apiId: 'default' },
    { type: 'instruction_fallback', apiId: 'default' },
    { type: 'event_generation', apiId: 'default' },
    { type: 'sect_generation', apiId: 'default' },
    { type: 'location_lookup', apiId: 'default' },
    { type: 'variable_review', apiId: 'default' },
    { type: 'image_anchor', apiId: 'default' },
    { type: 'assistant', apiId: 'default' },
    { type: 'image_portrait', apiId: 'default' },
    { type: 'image_scene', apiId: 'default' },
    { type: 'image_private', apiId: 'default' }
  ];

  const DEFAULT_FUNCTION_MODES: FunctionModeConfig[] = [
    { type: 'memory_summary', mode: 'raw' },
    { type: 'text_optimization', mode: 'raw' },
    { type: 'event_generation', mode: 'raw' },
    { type: 'sect_generation', mode: 'raw' },
    { type: 'location_lookup', mode: 'raw' },
    { type: 'variable_review', mode: 'raw' },
    { type: 'image_anchor', mode: 'raw' },
    { type: 'assistant', mode: 'raw' },
  ];

  // 默认功能启用状态（可选功能默认关闭，核心功能默认开启）
  const DEFAULT_FUNCTION_ENABLED: FunctionEnabledConfig[] = [
    { type: 'memory_summary', enabled: true },
    { type: 'text_optimization', enabled: false },
    { type: 'embedding', enabled: false },  // 向量检索默认关闭，需要用户明确启用
    { type: 'event_generation', enabled: true },
    { type: 'sect_generation', enabled: true },
    { type: 'location_lookup', enabled: true },
    { type: 'variable_review', enabled: false },  // 回合后审查默认关闭：多一次调用，玩家自己开
    { type: 'image_anchor', enabled: false },  // 锚点抽取默认走规则版，交给模型要额外调用
    // 三类生图都能各自选渠道。肖像/隐私是玩家主动点按钮，默认开；
    // 正文是每回合自动出图，默认关，避免一上来就烧额度。
    { type: 'image_portrait', enabled: true },
    { type: 'image_scene', enabled: false },
    { type: 'image_private', enabled: true },
    // 数据助手：玩家主动发消息才调用，默认开着（不配 API 时页面会引导去配）
    { type: 'assistant', enabled: true }
  ];

  /**
   * 老存档里那条内置占位条目是不是「出厂空壳」。
   * 判据：没有 Key，且地址与模型都还是 openai 预设的出厂值。
   * 只要填过 Key（哪怕地址没改），就当作用户真在用的配置 —— 迁移成普通条目，绝不丢。
   */
  const isFactoryPlaceholder = (c: APIConfig): boolean => {
    if (String(c.apiKey || '').trim()) return false;
    const preset = API_PROVIDER_PRESETS[c.provider] || API_PROVIDER_PRESETS.openai;
    const sameUrl = String(c.url || '').trim() === String(preset.url || '').trim();
    const sameModel = String(c.model || '').trim() === String(preset.defaultModel || '').trim();
    return sameUrl && sameModel;
  };

  /**
   * 迁移老存档里的「默认API」占位条目。
   * - 出厂空壳：直接丢掉（这就是本次要删的东西）
   * - 填过配置：改成普通条目（新 id），主流程原先指向它，一并改过去
   * @returns 迁移后的新 id；没有迁移则 null
   */
  const migrateLegacyDefaultEntry = (): string | null => {
    const legacy = apiConfigs.value.find((c) => c.id === 'default');
    if (!legacy) return null;

    if (isFactoryPlaceholder(legacy)) {
      apiConfigs.value = apiConfigs.value.filter((c) => c.id !== 'default');
      return null;
    }

    // 沿用旧 id 会让后续「不能删默认」之类的判断继续误伤它，所以换一个普通 id。
    // 名称里的「默认API」也一并去掉，否则列表里仍像一条特殊条目。
    const newId = `api_${Date.now()}_legacy`;
    const name = String(legacy.name || '').trim();
    apiConfigs.value = apiConfigs.value.map((c) =>
      c.id === 'default'
        ? { ...c, id: newId, name: !name || name === '默认API' ? '原默认渠道' : name }
        : c,
    );
    return newId;
  };

  // API配置列表
  const apiConfigs = ref<APIConfig[]>([]);

  // API分配：不同功能使用哪个API
  const apiAssignments = ref<APIAssignment[]>([...DEFAULT_API_ASSIGNMENTS]);

  // 功能模式配置：辅助功能使用raw还是standard模式（仅酒馆端有效）
  const functionModes = ref<FunctionModeConfig[]>([...DEFAULT_FUNCTION_MODES]);

  // 功能启用状态配置
  const functionEnabled = ref<FunctionEnabledConfig[]>([...DEFAULT_FUNCTION_ENABLED]);

  // AI生成设置
  const aiGenerationSettings = ref({
    splitStep2Streaming: false, // 分步生成第2步是否使用流式传输（默认关闭）
    /**
     * 分步生成第2步的思考模式。
     * 'off'    关掉思考（默认）：第 2 步只做「把正文翻译成 JSON」，不需要推理，
     *          而 DeepSeek 官方 API 默认思考开启 + high effort，白等几十秒。
     * 'low'    浅思考：指令量大、模型老是把数值改错时再用。
     * 'follow' 跟随模型默认：完全不加思考参数，由供应商决定。
     */
    splitStep2Thinking: 'off' as Step2ThinkingMode,
  });

  // 计算属性：获取所有已启用的API
  const enabledAPIs = computed(() => {
    return apiConfigs.value.filter(api => api.enabled);
  });

  // 计算属性：提示“指令生成”是否配置了独立API
  // 说明：真正是否分步生成由“分步生成”开关控制（dad_game_settings.splitResponseGeneration）。
  // 这里仅用于UI提示：当指令生成绑定到非 default API 时，表示你希望第2步可单独调用独立API/模型。
  const shouldEnableSplitGeneration = computed(() => {
    const instructionAssignment = apiAssignments.value.find(a => a.type === 'instruction_generation');

    return !!(instructionAssignment?.apiId && instructionAssignment.apiId !== 'default');
  });

  // 初始化：从localStorage加载
  const loadFromStorage = () => {
    try {
      const saved = localStorage.getItem('api_management_config');
      if (saved) {
        const data = JSON.parse(saved);

        // 加载AI生成设置
        if (data.aiGenerationSettings) {
          aiGenerationSettings.value = {
            ...aiGenerationSettings.value,
            ...data.aiGenerationSettings
          };
        }
        // 老存档里可能混进 null / 字符串之类的脏成员，一旦让 normalize* 抛错，
        // 整个 loadFromStorage 会从中间断掉，apiConfigs 留在空数组，
        // 之后任何一次 saveToStorage 都会把「没有渠道」永久写回去。
        apiConfigs.value = (Array.isArray(data.apiConfigs) ? data.apiConfigs : [])
          .filter((config: unknown): config is APIConfig => !!config && typeof config === 'object')
          .map((config: APIConfig) => normalizeOpenAIConfig(normalizeDeepSeekConfig(config)))
          .filter((config: APIConfig) => typeof config?.id === 'string' && config.id.length > 0);

        // 清掉老存档里的「默认API」占位条目；填过配置的转成普通条目
        const migratedDefaultId = migrateLegacyDefaultEntry();

        const knownTypes = new Set(DEFAULT_API_ASSIGNMENTS.map(a => a.type));
        const mergedAssignments = new Map<APIUsageType, APIAssignment>();
        DEFAULT_API_ASSIGNMENTS.forEach(a => mergedAssignments.set(a.type, { ...a }));

        const savedAssignments = Array.isArray(data.apiAssignments) ? data.apiAssignments : [];
        for (const a of savedAssignments) {
          // 2.0.0 只有一个笼统的 'image' 指派；现在按肖像 / 正文 / 隐私拆开，
          // 老的指派原样继承给肖像生图，其余两类落回「未指定」各自挑渠道。
          const type = (a?.type === 'image' ? 'image_portrait' : a?.type) as APIUsageType;
          const apiId = typeof a?.apiId === 'string' ? a.apiId : 'default';
          if (!type || !knownTypes.has(type)) continue;
          mergedAssignments.set(type, { type, apiId });
        }

        // 如果保存的apiId不存在，回退 default（= 未指定，由 getAPIForType 自动挑）
        const existingApiIds = new Set((apiConfigs.value || []).map((c: any) => c?.id).filter(Boolean));
        const normalizedAssignments = DEFAULT_API_ASSIGNMENTS.map(a => {
          const current = mergedAssignments.get(a.type) || a;
          let apiId = existingApiIds.has(current.apiId) ? current.apiId : 'default';
          // 老存档的主流程原先就是那条内置占位条目，迁移后要跟着指过去，
          // 否则主流程会突然变成「未指定」。
          if (apiId === 'default' && a.type === 'main' && migratedDefaultId) apiId = migratedDefaultId;
          return { type: a.type, apiId };
        });
        apiAssignments.value = normalizedAssignments;

        const knownModeTypes = new Set(DEFAULT_FUNCTION_MODES.map(m => m.type));
        const mergedModes = new Map<APIUsageType, FunctionModeConfig>();
        DEFAULT_FUNCTION_MODES.forEach(m => mergedModes.set(m.type, { ...m }));

        const savedModes = Array.isArray(data.functionModes) ? data.functionModes : [];
        for (const m of savedModes) {
          const type = m?.type as APIUsageType;
          const mode = m?.mode === 'standard' ? 'standard' : 'raw';
          if (!type || !knownModeTypes.has(type)) continue;
          mergedModes.set(type, { type, mode });
        }
        functionModes.value = DEFAULT_FUNCTION_MODES.map(m => mergedModes.get(m.type) || m);

        // 加载功能启用状态
        const knownEnabledTypes = new Set(DEFAULT_FUNCTION_ENABLED.map(e => e.type));
        const mergedEnabled = new Map<APIUsageType, FunctionEnabledConfig>();
        DEFAULT_FUNCTION_ENABLED.forEach(e => mergedEnabled.set(e.type, { ...e }));

        const savedEnabled = Array.isArray(data.functionEnabled) ? data.functionEnabled : [];
        for (const e of savedEnabled) {
          const type = e?.type as APIUsageType;
          const enabled = e?.enabled === true;
          if (!type || !knownEnabledTypes.has(type)) continue;
          mergedEnabled.set(type, { type, enabled });
        }
        functionEnabled.value = DEFAULT_FUNCTION_ENABLED.map(e => mergedEnabled.get(e.type) || e);

        // 清理旧版本/非法配置（如未知 type：npc_generation），并补齐新功能的默认项（如 embedding）
        // 这里直接回写一次，避免下次加载又出现脏数据
        saveToStorage();
      }

      // 注意：这里不再自动塞一条「默认API」占位条目。
      // 没有配置就是空列表 —— 界面显示「还没有配置任何 API」，由玩家自己加。
      // 未指定（'default'）时怎么跑，交给 getAPIForType 自动挑一个可用渠道。
    } catch (error) {
      console.error('[API管理] 加载配置失败:', error);
    }
  };

  // 保存到localStorage
  const saveToStorage = () => {
    try {
      const data = {
        apiConfigs: apiConfigs.value,
        apiAssignments: apiAssignments.value,
        functionModes: functionModes.value,
        functionEnabled: functionEnabled.value,
        aiGenerationSettings: aiGenerationSettings.value
      };
      localStorage.setItem('api_management_config', JSON.stringify(data));
    } catch (error) {
      console.error('[API管理] 保存配置失败:', error);
    }
  };

  // 添加API配置
  const addAPI = (config: Omit<APIConfig, 'id'>) => {
    const newAPI: APIConfig = {
      ...config,
      id: `api_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    };
    apiConfigs.value.push(newAPI);
    saveToStorage();
    return newAPI.id;
  };

  // 更新API配置
  const updateAPI = (id: string, updates: Partial<APIConfig>) => {
    const index = apiConfigs.value.findIndex(api => api.id === id);
    // 不要静默 no-op：调用方会提示「保存成功」然后关窗，改动全丢
    if (index === -1) throw new Error('这条 API 已被删除，请关闭后刷新列表');
    const current = apiConfigs.value[index];
    apiConfigs.value[index] = { ...current, ...updates };
    saveToStorage();
  };

  /** 主流程（main）当前绑定的 API id；'default' 表示用内置默认配置 */
  const mainApiId = computed(() => apiAssignments.value.find((a) => a.type === 'main')?.apiId ?? 'default');

  const deleteAPI = (id: string) => {
    // 2.0.0 起没有「默认API」这条不可删的条目了，任何一条都能删。
    // 用到它的功能改回「未指定」，由 getAPIForType 自动挑一条可用渠道。
    apiAssignments.value.forEach(assignment => {
      if (assignment.apiId === id) {
        assignment.apiId = 'default';
      }
    });

    apiConfigs.value = apiConfigs.value.filter(api => api.id !== id);

    // 删掉最后一条可用生图渠道后，三类生图开关一并关掉：
    // 否则正文生图会每回合派发一个必然失败的任务，一直刷错误提示。
    const hasImageChannel = apiConfigs.value.some(
      api => api.enabled && isImageProvider(api.provider),
    );
    if (!hasImageChannel) {
      for (const type of ['image_portrait', 'image_scene', 'image_private'] as APIUsageType[]) {
        const config = functionEnabled.value.find(c => c.type === type);
        if (config) config.enabled = false;
      }
    }

    saveToStorage();
  };

  // 设置功能使用的API
  const assignAPI = (type: APIUsageType, apiId: string) => {
    const assignment = apiAssignments.value.find(a => a.type === type);
    if (assignment) {
      assignment.apiId = apiId;
    } else {
      apiAssignments.value.push({ type, apiId });
    }
    saveToStorage();
  };

  /**
   * 某功能实际用哪条 API。界面显示与 aiService 路由共用这一个判定。
   *
   * 顺序：
   * 1. 分配表指定了某条、且它还在且启用 → 就用它
   * 2. 没指定（'default'）或所指条目已删/停用 → 对话类功能跟随主流程
   * 3. 主流程也没指定 → 按用途挑第一条可用的同类渠道（对话类优先挑有 Key 的）
   * 4. 池子里没有同类渠道 → null，由调用方提示「还没配置 API」
   *
   * 之所以要第 3 步：2.0.0 起不再内置「默认API」占位条目，
   * 「没指定」必须有个可用的落点，否则只加了一条 API、没手动分配就连不上。
   */
  const getAPIForType = (type: APIUsageType): APIConfig | null => {
    const id = apiAssignments.value.find(a => a.type === type)?.apiId;
    const assigned = id && id !== 'default'
      ? apiConfigs.value.find(a => a.id === id && a.enabled)
      : undefined;
    if (assigned) return assigned;

    const kind = apiKindOfUsage(type);

    // 对话类未指定：跟随主流程
    if (type !== 'main' && kind === 'chat') {
      const main = getAPIForType('main');
      if (main) return main;
    }

    return pickApiByKind(apiConfigs.value, kind);
  };

  // 切换API启用状态
  const toggleAPI = (id: string) => {
    const api = apiConfigs.value.find(a => a.id === id);
    if (api) {
      api.enabled = !api.enabled;
      saveToStorage();
    }
  };

  // 设置功能的生成模式（仅酒馆端有效）
  const setFunctionMode = (type: APIUsageType, mode: GenerationMode) => {
    const config = functionModes.value.find(c => c.type === type);
    if (config) {
      config.mode = mode;
    } else {
      functionModes.value.push({ type, mode });
    }
    saveToStorage();
  };

  // 获取功能的生成模式
  const getFunctionMode = (type: APIUsageType): GenerationMode => {
    const config = functionModes.value.find(c => c.type === type);
    return config?.mode || 'raw';
  };

  // 设置功能的启用状态
  const setFunctionEnabled = (type: APIUsageType, enabled: boolean) => {
    const config = functionEnabled.value.find(c => c.type === type);
    if (config) {
      config.enabled = enabled;
    } else {
      functionEnabled.value.push({ type, enabled });
    }
    saveToStorage();
  };

  // 获取功能的启用状态
  const isFunctionEnabled = (type: APIUsageType): boolean => {
    const config = functionEnabled.value.find(c => c.type === type);
    // 可选功能默认关；没写进配置时不要当成开着
    // 只有正文生图是「每回合自动花钱」的可选功能，必须显式开启；
    // 肖像/隐私是玩家点按钮才触发，缺省视为开，老存档不受影响。
    if (type === 'image_scene' || type === 'embedding' || type === 'text_optimization'
      || type === 'variable_review' || type === 'image_anchor') {
      return config?.enabled === true;
    }
    return config?.enabled ?? true;
  };

  // 更新 AI 生成设置
  const updateAIGenerationSettings = (settings: Partial<typeof aiGenerationSettings.value>) => {
    aiGenerationSettings.value = { ...aiGenerationSettings.value, ...settings };
    saveToStorage();
  };

  // 导出配置
  const exportConfig = () => {
    return {
      apiConfigs: apiConfigs.value,
      apiAssignments: apiAssignments.value,
      functionModes: functionModes.value,
      functionEnabled: functionEnabled.value,
      aiGenerationSettings: aiGenerationSettings.value,
      exportTime: new Date().toISOString()
    };
  };

  // 导出用于云端同步的配置：API Key 不得离开本机，导入时保留本机已有 Key
  const exportConfigForCloud = () => {
    const data = exportConfig();
    return {
      ...data,
      apiConfigs: data.apiConfigs.map(({ apiKey: _apiKey, ...rest }) => ({ ...rest, apiKey: '' })),
    };
  };

  // 导入配置
  const importConfig = (data: any) => {
    try {
      let importedLegacyId: string | null = null;
      if (data.apiConfigs && Array.isArray(data.apiConfigs)) {
        // 不含 Key 的配置（如云端同步来的）沿用本机同 ID 配置的 Key
        const localKeys = new Map(apiConfigs.value.map(c => [c.id, c.apiKey]));
        apiConfigs.value = data.apiConfigs
          .map((c: APIConfig) => ({
            ...c,
            apiKey: c.apiKey || localKeys.get(c.id) || '',
          }));
        // 导入的如果是旧版本导出的配置，里面还带着「默认API」占位条目，同样迁移掉
        importedLegacyId = migrateLegacyDefaultEntry();
      }
      if (data.apiAssignments && Array.isArray(data.apiAssignments)) {
        apiAssignments.value = data.apiAssignments
          .map((a: APIAssignment) =>
            importedLegacyId && a?.type === 'main' && a?.apiId === 'default'
              ? { ...a, apiId: importedLegacyId }
              : a,
          )
          // 老配置里的 'image' 归到肖像生图；已知类型之外的脏数据在 saveToStorage 时会被清掉。
          .map((a: APIAssignment) => String(a?.type) === 'image' ? { ...a, type: 'image_portrait' as APIUsageType } : a);
      }
      if (data.functionModes && Array.isArray(data.functionModes)) {
        functionModes.value = data.functionModes;
      }
      if (data.functionEnabled && Array.isArray(data.functionEnabled)) {
        functionEnabled.value = data.functionEnabled;
      }
      if (data.aiGenerationSettings) {
        aiGenerationSettings.value = {
          ...aiGenerationSettings.value,
          ...data.aiGenerationSettings
        };
      }
      saveToStorage();
    } catch (error) {
      console.error('[API管理] 导入配置失败:', error);
      throw error;
    }
  };

  loadFromStorage();

  return {
    apiConfigs,
    apiAssignments,
    functionModes,
    functionEnabled,
    aiGenerationSettings,
    enabledAPIs,
    shouldEnableSplitGeneration,
    loadFromStorage,
    saveToStorage,
    mainApiId,
    addAPI,
    updateAPI,
    deleteAPI,
    assignAPI,
    getAPIForType,
    toggleAPI,
    setFunctionMode,
    getFunctionMode,
    setFunctionEnabled,
    isFunctionEnabled,
    updateAIGenerationSettings,
    exportConfig,
    exportConfigForCloud,
    importConfig
  };
});
