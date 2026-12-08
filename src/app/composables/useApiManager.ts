/**
 * API 管理：生成方式设置（流式 / 分步 / 重试 / 成人内容）、连接测试、模型列表、增改删与同步主流程 API。
 */
import { ref, watch } from 'vue';
import { useAPIManagementStore, type APIConfig, type APIUsageType } from '@/app/stores/apiManagementStore';
import { aiService, API_PROVIDER_PRESETS, type APIProvider } from '@/engine/ai/aiService';
import { useUIStore } from '@/app/stores/uiStore';
import { getNsfwSettingsFromStorage, type NsfwGenderFilter } from '@/engine/prompt/nsfw';
import { isTavernEnv } from '@/engine/ai/tavern';
import { AUX_FUNCTIONS, FUNCTION_NAMES, JSON_CAPABLE, isEmbeddingProvider, isImageProvider } from '@/shared/data/apiProviders';
import { narrativeRagService } from '@/engine/memory/narrativeRagService';
import { testEmbeddingConnection } from '@/engine/memory/embeddingService';
import { listImageModels, testImageConnection } from '@/engine/rules/image/imageGenerationService';
import { toast } from '@/shared/utils/toast';

const readGameSettings = (): Record<string, unknown> => {
  try {
    const p = JSON.parse(localStorage.getItem('dad_game_settings') || '{}');
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch {
    return {};
  }
};
const saveGameSettings = (patch: Record<string, unknown>) =>
  localStorage.setItem('dad_game_settings', JSON.stringify({ ...readGameSettings(), ...patch }));

/** 去掉手滑粘进去的 Bearer 前缀和首尾空白，避免后续 Authorization 变成 Bearer Bearer xxx。 */
const normalizeKey = (raw: string | undefined): string =>
  String(raw || '').trim().replace(/^bearer\s+/i, '').trim();

export const providerName = (p: APIProvider | undefined) => (p ? API_PROVIDER_PRESETS[p]?.name || p : '');
export const providerPreset = (p: APIProvider) => API_PROVIDER_PRESETS[p];

export function useApiManager() {
  const store = useAPIManagementStore();
  const ui = useUIStore();

  const inTavern = ref(isTavernEnv());
  const streaming = ref(true);
  const split = ref(false);
  const retry = ref(1);
  const nsfw = ref(true);
  const nsfwGender = ref<NsfwGenderFilter>('female');

  const load = async () => {
    store.loadFromStorage();
    inTavern.value = isTavernEnv();
    streaming.value = aiService.getConfig().streaming !== false;
    const gs = readGameSettings();
    split.value = gs.splitResponseGeneration === true;
    retry.value = typeof gs.retryCount === 'number' && gs.retryCount >= 0 && gs.retryCount <= 5 ? gs.retryCount : 1;
    const n = getNsfwSettingsFromStorage();
    nsfw.value = n.nsfwMode;
    nsfwGender.value = n.nsfwGenderFilter;
  };

  watch(streaming, (v) => {
    aiService.saveConfig({ streaming: v });
    ui.useStreaming = v;
  });
  const saveSplit = () => saveGameSettings({ splitResponseGeneration: split.value });
  const saveRetry = (n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > 5) {
      toast.error('重试次数必须在 0–5 之间');
      return;
    }
    retry.value = n;
    saveGameSettings({ retryCount: n });
    aiService.saveConfig({ ...aiService.getConfig(), maxRetries: n });
  };
  const saveNsfw = () => saveGameSettings({ enableNsfwMode: nsfw.value, nsfwGenderFilter: nsfwGender.value });

  /** 酒馆模式下没有独立渠道时显示为「酒馆 API」 */
  const displayName = (api: APIConfig) => (inTavern.value && api.id === 'default' ? '酒馆 API' : api.name);

  /** 可开关的功能关掉时不算「已分配」。叙事检索还要求有可用的向量渠道，聊天模型不能顶替。 */
  const isActive = (type: APIUsageType) => {
    if (type === 'instruction_generation') return split.value;
    if (type === 'text_optimization') return store.isFunctionEnabled('text_optimization');
    // 2.0.0 起「未指定」会自动挑第一条向量渠道，所以这里问的是「有没有」，不是「有没有手动指定」
    if (type === 'embedding') return store.isFunctionEnabled('embedding') && !!store.getAPIForType('embedding');
    return true;
  };
  const assignmentApiId = (type: APIUsageType) => store.apiAssignments.find((a) => a.type === type)?.apiId ?? 'default';
  const assignedTo = (apiId: string) => store.apiAssignments.filter((a) => a.apiId === apiId && isActive(a.type)).map((a) => a.type);
  const assignmentOf = (type: APIUsageType) => assignmentApiId(type);

  /** 叙事检索默认关闭。开关同时写入功能启用状态和记忆档案里的检索配置。 */
  const setEmbeddingEnabled = (on: boolean) => {
    store.setFunctionEnabled('embedding', on);
    narrativeRagService.saveConfig({ enabled: on });
    toast.success(on ? '叙事检索已开启，请指定 Embedding 模型' : '叙事检索已关闭');
  };

  const assign = (type: APIUsageType, apiId: string) => {
    store.assignAPI(type, apiId);
    if (type === 'embedding' && apiId === 'default') {
      toast.success('已取消向量模型，叙事检索不会调用');
      return;
    }
    // 指令生成指定独立 API 时需要分步模式
    if (type === 'instruction_generation' && apiId !== 'default' && !split.value) {
      split.value = true;
      saveSplit();
      toast.success('已自动开启分步生成（指令生成需要分步模式）');
    }
    const target = apiId === 'default'
      ? '未指定（自动挑选）'
      : displayName(store.apiConfigs.find((a) => a.id === apiId) || ({ name: 'API' } as APIConfig));
    toast.success(`${FUNCTION_NAMES[type]} 已分配到 ${target}`);
  };

  /** 把对话切到这个 API。沿用主流程的功能会跟着走；叙事检索仍用单独的向量模型。 */
  const useForChat = (api: APIConfig) => {
    if (isEmbeddingProvider(api.provider)) {
      toast.error('向量模型不能用作主流程');
      return;
    }
    if (isImageProvider(api.provider)) {
      toast.error('生图渠道不能用作主流程');
      return;
    }
    if (!api.enabled) store.toggleAPI(api.id);
    if (inTavern.value) {
      for (const type of AUX_FUNCTIONS) store.assignAPI(type, api.id);
      toast.success(`辅助功能已切换至 ${displayName(api)}。主流程仍使用酒馆。`);
      return;
    }
    store.assignAPI('main', api.id);
    toast.success(`主流程已切换到 ${displayName(api)}。沿用主流程的功能会一起走它。`);
  };

  /**
   * 把主流程实际使用的 API 同步给 aiService（网页端「一条都没分配」时的兜底配置）。
   *
   * 2.0.0 之前这里读的是 id='default' 那条内置占位条目；现在没有这条了，
   * 直接问 store 主流程此刻用谁（未指定时会自动挑一条可用渠道）。
   */
  const syncMainApi = () => {
    const d = store.getAPIForType('main');
    if (!d) return;
    aiService.saveConfig({
      mode: 'custom',
      customAPI: { provider: d.provider, url: d.url, apiKey: d.apiKey, model: d.model, temperature: d.temperature, maxTokens: d.maxTokens, forceJsonOutput: d.forceJsonOutput },
    });
  };

  // ─── 测试 ───
  const testing = ref('');
  const testResults = ref<Record<string, 'success' | 'fail'>>({});
  const test = async (api: APIConfig) => {
    if (testing.value) return;
    testing.value = api.id;
    const prompt = api.forceJsonOutput
      ? '你正在进行API连通性测试。请按照以下JSON格式输出测试结果：\n\n示例JSON格式：\n{"status": "ok", "message": "幻界-连通测试-OK"}\n\n请严格按照上述JSON格式输出。'
      : '你正在进行API连通性测试。请仅输出：幻界-连通测试-OK';
    try {
      // 向量渠道没有对话接口。聊天体（messages / temperature）打到 /v1/embeddings 会被拒成 400 code 20015。
      if (isEmbeddingProvider(api.provider)) {
        const dim = await testEmbeddingConnection({
          provider: api.provider,
          url: api.url,
          apiKey: api.apiKey,
          model: api.model,
        });
        testResults.value = { ...testResults.value, [api.id]: 'success' };
        toast.success(`${api.name} 连接成功（向量维度 ${dim}）`);
        return;
      }
      if (isImageProvider(api.provider)) {
        const models = await testImageConnection(api);
        testResults.value = { ...testResults.value, [api.id]: 'success' };
        toast.success(`${api.name} 连接成功（${models.length} 个生图模型，未触发生图）`);
        return;
      }
      const res = await aiService.testAPIDirectly(
        { provider: api.provider, url: api.url, apiKey: api.apiKey, model: api.model, temperature: api.temperature, maxTokens: 1000, forceJsonOutput: api.forceJsonOutput },
        prompt,
      );
      const text = String(res || '').toLowerCase();
      let ok = text.includes('幻界-连通测试') || text.includes('ok');
      if (api.forceJsonOutput) {
        try {
          const j = JSON.parse(res);
          ok = j.status === 'ok' || String(j.message || '').includes('幻界-连通测试') || ok;
        } catch {
          /* 退回文本匹配 */
        }
      }
      testResults.value = { ...testResults.value, [api.id]: ok ? 'success' : 'fail' };
      if (ok) toast.success(`${api.name} 连接成功`);
      else toast.warning(`${api.name} 响应异常`);
    } catch (e) {
      testResults.value = { ...testResults.value, [api.id]: 'fail' };
      toast.error(`${api.name} 连接失败：${e instanceof Error ? e.message : '未知错误'}`);
    } finally {
      testing.value = '';
    }
  };

  /** 用编辑中的地址和密钥临时切换配置去拉模型列表，完成后恢复 */
  const fetchModels = async (draft: Partial<APIConfig>): Promise<string[]> => {
    const url = String(draft.url || '').trim();
    const apiKey = normalizeKey(draft.apiKey);
    // 本地 ComfyUI 不需要密钥
    if (!url || (!apiKey && draft.provider !== 'comfyui')) throw new Error('请先填写 API 地址和密钥');
    if (isImageProvider(draft.provider as APIProvider)) {
      // 生图渠道拉模型也要遵守用户自定义的后缀（编辑弹窗里还没保存的草稿）
      return listImageModels({ provider: draft.provider as APIProvider, url, apiKey, modelsPath: draft.modelsPath });
    }
    const saved = aiService.getConfig();
    try {
      aiService.saveConfig({
        mode: 'custom',
        customAPI: {
          provider: draft.provider as APIProvider,
          url,
          apiKey,
          model: draft.model || 'gpt-6-astra',
          temperature: draft.temperature ?? 0.7,
          maxTokens: draft.maxTokens || 16000,
        },
      });
      return await aiService.fetchModels();
    } finally {
      aiService.saveConfig(saved);
    }
  };

  /** 输入框清空时 v-model.number 给的是空字符串，存进存档前统一转成 undefined */
  const numOrUndef = (value: unknown): number | undefined => {
    if (value === '' || value == null) return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  };

  const save = (id: string | null, draft: Partial<APIConfig>) => {
    if (!draft.name?.trim()) throw new Error('请填写配置名称');
    const p = (draft.provider || 'openai') as APIProvider;
    const forceJson = JSON_CAPABLE.includes(p) && !!draft.forceJsonOutput;
    // 预设厂商有默认地址；「自定义」必须自己填，不能静默兜底成官方地址
    const url = String(draft.url || API_PROVIDER_PRESETS[p]?.url || '').trim();
    if (!url) throw new Error('请填写 API 地址');
    const apiKey = normalizeKey(draft.apiKey);
    const imageNumbers = {
      imageWidth: numOrUndef(draft.imageWidth),
      imageHeight: numOrUndef(draft.imageHeight),
      imageSteps: numOrUndef(draft.imageSteps),
      imageScale: numOrUndef(draft.imageScale),
      imageTimeout: numOrUndef(draft.imageTimeout),
      imageRpm: numOrUndef(draft.imageRpm),
    };
    // ComfyUI 专属字段：工作流原文 + 节点覆盖项。空字符串要清成 undefined，
    // 否则「留空自动找」会被一个空字符串顶掉，反而变成找不到节点。
    // 非 ComfyUI 渠道要显式写 undefined —— updateAPI 是 {...current, ...updates}，
    // 只在 draft 里删掉键的话旧值会从 current 里原样复活。
    const comfyKeys = ['comfyWorkflow', 'comfyPositiveNode', 'comfyNegativeNode', 'comfySampler', 'comfyScheduler', 'comfyCfg'] as const
    const comfyFields: Pick<Partial<APIConfig>, typeof comfyKeys[number]> = {}
    for (const key of comfyKeys) comfyFields[key] = undefined
    if (p === 'comfyui') {
      comfyFields.comfyWorkflow = String(draft.comfyWorkflow || '').trim() || undefined
      comfyFields.comfyPositiveNode = String(draft.comfyPositiveNode || '').trim() || undefined
      comfyFields.comfyNegativeNode = String(draft.comfyNegativeNode || '').trim() || undefined
      comfyFields.comfySampler = String(draft.comfySampler || '').trim() || undefined
      comfyFields.comfyScheduler = String(draft.comfyScheduler || '').trim() || undefined
      comfyFields.comfyCfg = numOrUndef(draft.comfyCfg)
    }
    // generatePath / modelsPath 必须显式写入：pickProvider 切换服务商时用 delete 删了草稿上的键，
    // 而 updateAPI 是 {...current, ...updates} 浅合并 —— 不在 updates 里旧值就会从 current 复活，
    // 新渠道会带着上一家的接口后缀请求到错误地址。写 undefined 才是「回退默认后缀」。
    // 画师串同理，而且只对 NAI 有意义：换成别家要写 undefined，否则切回 NAI 时旧画师串会突然生效。
    const artistPrompt = p === 'nai' ? (String(draft.artistPrompt || '').trim() || undefined) : undefined;
    if (id) store.updateAPI(id, {
      ...draft,
      generatePath: draft.generatePath,
      modelsPath: draft.modelsPath,
      ...imageNumbers,
      ...comfyFields,
      artistPrompt,
      url,
      apiKey,
      forceJsonOutput: forceJson,
    });
    else {
      store.addAPI({
        name: draft.name.trim(),
        provider: p,
        url,
        apiKey,
        // 生图渠道没有「对话模型」的概念，别把 fallback 的 gpt-6-astra 写进去
        model: draft.model || API_PROVIDER_PRESETS[p]?.defaultModel || (isImageProvider(p) ? '' : 'gpt-6-astra'),
        temperature: draft.temperature ?? 0.7,
        maxTokens: draft.maxTokens || API_PROVIDER_PRESETS[p]?.defaultMaxTokens || 16000,
        enabled: true,
        forceJsonOutput: forceJson,
        ...imageNumbers,
        ...comfyFields,
        negativePrompt: draft.negativePrompt,
        imageQuality: draft.imageQuality,
        artistPrompt,
        // 生图接口后缀：用户填了就用；没填（undefined）不写键，走默认后缀
        ...(draft.generatePath !== undefined ? { generatePath: draft.generatePath } : {}),
        ...(draft.modelsPath !== undefined ? { modelsPath: draft.modelsPath } : {}),
      });
    }
    syncMainApi();
  };

  const remove = (id: string) => {
    // 没有「默认 API」这种删不掉的条目了，任何一条都能删；用到它的功能改回「未指定」
    store.deleteAPI(id);
  };

  return {
    store, inTavern, streaming, split, retry, nsfw, nsfwGender, load, saveSplit, saveRetry, saveNsfw,
    displayName, isActive, assignedTo, assignmentOf, assign, useForChat, setEmbeddingEnabled, syncMainApi, testing, testResults, test, fetchModels, save, remove,
  };
}
