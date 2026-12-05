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
  /** 生图质量档位（GPT 图片接口使用：low / medium / high / auto） */
  imageQuality?: string;
  /** 单次生图请求超时（秒），留空用接口默认超时 */
  imageTimeout?: number;
  /** 每分钟最多请求次数，留空不限制 */
  imageRpm?: number;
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
  | 'image';  // 剧情生图（NAI / GPT 图片，不走对话）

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
    { type: 'image', apiId: 'default' }
  ];

  const DEFAULT_FUNCTION_MODES: FunctionModeConfig[] = [
    { type: 'memory_summary', mode: 'raw' },
    { type: 'text_optimization', mode: 'raw' },
    { type: 'event_generation', mode: 'raw' },
    { type: 'sect_generation', mode: 'raw' },
    { type: 'location_lookup', mode: 'raw' },
    { type: 'variable_review', mode: 'raw' },
    { type: 'image_anchor', mode: 'raw' },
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
    { type: 'image', enabled: false }
  ];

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
        apiConfigs.value = (data.apiConfigs || []).map((config: APIConfig) => normalizeOpenAIConfig(normalizeDeepSeekConfig(config)));

        const knownTypes = new Set(DEFAULT_API_ASSIGNMENTS.map(a => a.type));
        const mergedAssignments = new Map<APIUsageType, APIAssignment>();
        DEFAULT_API_ASSIGNMENTS.forEach(a => mergedAssignments.set(a.type, { ...a }));

        const savedAssignments = Array.isArray(data.apiAssignments) ? data.apiAssignments : [];
        for (const a of savedAssignments) {
          const type = a?.type as APIUsageType;
          const apiId = typeof a?.apiId === 'string' ? a.apiId : 'default';
          if (!type || !knownTypes.has(type)) continue;
          mergedAssignments.set(type, { type, apiId });
        }

        // 如果保存的apiId不存在，回退default
        const existingApiIds = new Set((apiConfigs.value || []).map((c: any) => c?.id).filter(Boolean));
        const normalizedAssignments = DEFAULT_API_ASSIGNMENTS.map(a => {
          const current = mergedAssignments.get(a.type) || a;
          const apiId = existingApiIds.has(current.apiId) ? current.apiId : 'default';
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

      // 如果没有配置，添加默认配置
      if (apiConfigs.value.length === 0) {
        apiConfigs.value.push({
          id: 'default',
          name: '默认API',
          provider: 'openai',
          url: 'https://api.openai.com',
          apiKey: '',
          model: API_PROVIDER_PRESETS.openai.defaultModel,
          temperature: 0.7,
          maxTokens: API_PROVIDER_PRESETS.openai.defaultMaxTokens || 16000,
          thinkingLevel: 'default',
          enabled: true
        });
      }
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
    if (index === -1) return;
    const current = apiConfigs.value[index];
    apiConfigs.value[index] = { ...current, ...updates };
    saveToStorage();
  };

  /** 主流程（main）当前绑定的 API id；'default' 表示用内置默认配置 */
  const mainApiId = computed(() => apiAssignments.value.find((a) => a.type === 'main')?.apiId ?? 'default');

  const deleteAPI = (id: string) => {
    // 不能删除默认API
    if (id === 'default') {
      throw new Error('不能删除默认API配置');
    }
    // 如果有功能使用了这个API，将它们改回默认API
    apiAssignments.value.forEach(assignment => {
      if (assignment.apiId === id) {
        assignment.apiId = 'default';
      }
    });

    apiConfigs.value = apiConfigs.value.filter(api => api.id !== id);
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

  // 获取功能使用的API配置
  const getAPIForType = (type: APIUsageType): APIConfig | null => {
    const assignment = apiAssignments.value.find(a => a.type === type);
    if (!assignment) return null;

    const api = apiConfigs.value.find(a => a.id === assignment.apiId && a.enabled);
    if (!api) {
      // 如果找不到或未启用，返回默认API
      return apiConfigs.value.find(a => a.id === 'default') || null;
    }

    return api;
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
    if (type === 'image' || type === 'embedding' || type === 'text_optimization'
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
      if (data.apiConfigs && Array.isArray(data.apiConfigs)) {
        // 不含 Key 的配置（如云端同步来的）沿用本机同 ID 配置的 Key
        const localKeys = new Map(apiConfigs.value.map(c => [c.id, c.apiKey]));
        apiConfigs.value = data.apiConfigs
          .map((c: APIConfig) => ({
            ...c,
            apiKey: c.apiKey || localKeys.get(c.id) || '',
          }));
      }
      if (data.apiAssignments && Array.isArray(data.apiAssignments)) {
        apiAssignments.value = data.apiAssignments;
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
