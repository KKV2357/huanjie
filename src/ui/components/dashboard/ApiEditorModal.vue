<template>
  <Teleport to="body">
    <div v-if="open" class="cc-modal-overlay editor-layer" @click.self="emit('close')">
      <div ref="shell" class="cc-modal wide solid editor" role="dialog" aria-modal="true" aria-labelledby="api-editor-title" tabindex="-1" @keydown.esc="emit('close')">
        <header class="cc-modal-head">
          <span class="p-icon lg">
            <img v-if="PROVIDER_ICONS[draft.provider as APIProvider]" :src="PROVIDER_ICONS[draft.provider as APIProvider]" alt="" />
            <Server v-else :size="22" />
          </span>
          <div class="e-title">
            <h3 id="api-editor-title" class="cc-modal-title">{{ title }}</h3>
            <small>{{ providerName(draft.provider as APIProvider) }} · {{ channelKind(draft.provider as APIProvider) }}</small>
          </div>
          <button type="button" class="cc-modal-close" aria-label="关闭" @click="emit('close')"><X :size="18" /></button>
        </header>
        <div class="cc-modal-body">
          <label class="cc-field"><span class="cc-field-label">配置名称</span><input v-model="draft.name" class="cc-input" :placeholder="mode === 'image' ? '例如：NAI 主号 / GPT 生图' : '例如：主力 API'" /></label>

          <div class="cc-field">
            <span class="cc-field-label">服务商</span>
            <div class="provider-groups">
              <div v-if="mode === 'all'">
                <span class="pg-label">对话</span>
                <div class="providers" role="radiogroup" aria-label="对话服务商">
                  <button v-for="p in CHAT_PROVIDER_OPTIONS" :key="p.value" type="button" role="radio" class="provider" :class="{ active: draft.provider === p.value }" :aria-checked="draft.provider === p.value" @click="pickProvider(p.value)">
                    <img v-if="PROVIDER_ICONS[p.value]" :src="PROVIDER_ICONS[p.value]" alt="" />
                    <Server v-else :size="18" />
                    <span>{{ p.label }}</span>
                  </button>
                </div>
              </div>
              <div v-if="mode === 'all'">
                <span class="pg-label">向量</span>
                <div class="providers" role="radiogroup" aria-label="嵌入模型">
                  <button v-for="p in EMBEDDING_PROVIDER_OPTIONS" :key="p.value" type="button" role="radio" class="provider" :class="{ active: draft.provider === p.value }" :aria-checked="draft.provider === p.value" @click="pickProvider(p.value)">
                    <img v-if="PROVIDER_ICONS[p.value]" :src="PROVIDER_ICONS[p.value]" alt="" />
                    <Server v-else :size="18" />
                    <span>{{ p.label }}</span>
                  </button>
                </div>
              </div>
              <div>
                <span class="pg-label">{{ mode === 'image' ? '生图接口' : '生图' }}</span>
                <div class="providers" role="radiogroup" aria-label="生图渠道">
                  <button v-for="p in IMAGE_PROVIDER_OPTIONS" :key="p.value" type="button" role="radio" class="provider" :class="{ active: draft.provider === p.value }" :aria-checked="draft.provider === p.value" @click="pickProvider(p.value)">
                    <img v-if="PROVIDER_ICONS[p.value]" :src="PROVIDER_ICONS[p.value]" alt="" />
                    <Server v-else :size="18" />
                    <span>{{ p.label }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <label class="cc-field"><span class="cc-field-label">API 地址</span><input v-model="draft.url" class="cc-input" :placeholder="providerPreset(draft.provider as APIProvider)?.url" />
            <em v-if="isLocalHttpUrl" class="tip local-tip">
              本地 / 局域网地址：手机需与服务所在电脑连同一个网络；若提示 Cleartext HTTP traffic not permitted，说明 App 版本过旧，请重新安装已放行本地地址的新版。
            </em>
          </label>

          <div v-if="showImageFields && draft.provider !== 'comfyui'" class="cc-field path-fields">
            <span class="cc-field-label">
              接口后缀
              <small>一般不用填。中转站接口路径不同才改；清空两个框表示地址栏已是完整接口</small>
            </span>
            <div class="two">
              <label class="cc-field">
                <span class="cc-field-label">生图路径<small>{{ draft.provider === 'nai' ? '默认 /ai/generate-image' : '默认 /v1/images/generations' }}</small></span>
                <input v-model="draft.generatePath" class="cc-input" :placeholder="draft.provider === 'nai' ? '/ai/generate-image' : '/v1/images/generations'" spellcheck="false" />
              </label>
              <label class="cc-field">
                <span class="cc-field-label">模型列表路径<small>{{ draft.provider === 'nai' ? '默认 /models' : '默认 /v1/models' }}</small></span>
                <input v-model="draft.modelsPath" class="cc-input" :placeholder="draft.provider === 'nai' ? '/models' : '/v1/models'" spellcheck="false" />
              </label>
            </div>
            <p class="path-note">
              {{ draftEndpoint.base || '（填写地址）' }}<b class="ep-path">{{ draftEndpoint.path || '（不再追加后缀）' }}</b>
              <span>·</span>模型 {{ draftEndpoint.modelsPath || '（不再追加后缀）' }}
            </p>
          </div>

          <div class="endpoint-preview" aria-live="polite">
            <div class="ep-row">
              <span class="ep-method">POST</span>
              <code class="ep-url"><span class="ep-base">{{ draftEndpoint.base || '（填写上面的地址）' }}</span><span class="ep-path">{{ draftEndpoint.path }}</span></code>
            </div>
            <p class="ep-format">{{ draftEndpoint.format }}。金色部分是程序拼在地址后面的路径。</p>
            <div v-if="draftEndpoint.streamPath" class="ep-row sub">
              <span class="ep-method">流式</span>
              <code class="ep-url"><span class="ep-base">{{ draftEndpoint.base || '（地址）' }}</span><span class="ep-path">{{ draftEndpoint.streamPath }}</span></code>
            </div>
            <div v-if="draftEndpoint.modelsPath" class="ep-row sub">
              <span class="ep-method">GET</span>
              <code class="ep-url"><span class="ep-base">{{ draftEndpoint.base || '（地址）' }}</span><span class="ep-path">{{ draftEndpoint.modelsPath }}</span></code>
              <span class="ep-hint">获取模型</span>
            </div>
            <p v-if="draftEndpoint.warning" class="ep-warn">{{ draftEndpoint.warning }}</p>
          </div>
          <label class="cc-field"><span class="cc-field-label">API 密钥</span><input v-model="draft.apiKey" class="cc-input" type="password" placeholder="sk-..." autocomplete="off" /></label>

          <div class="cc-field model-field">
            <span class="cc-field-label">
              模型
              <small>{{ modelListHint }}</small>
            </span>
            <div class="model-input">
              <input ref="modelInputRef" v-model="draft.model" class="cc-input" :placeholder="modelPlaceholder" @focus="dropdown = true" @blur="hideDropdown" @input="dropdown = true" />
              <button type="button" class="cc-icon-btn caret" title="展开模型列表" aria-label="展开模型列表" @mousedown.prevent="openModelList">
                <ChevronDown :size="15" />
              </button>
              <button type="button" class="cc-icon-btn fetch" title="获取模型列表" aria-label="获取模型列表" :disabled="fetching" @click="loadModels">
                <RefreshCw :size="15" :class="{ 'cc-spin': fetching }" />
              </button>
              <ul v-if="dropdown && modelMatches.length" class="dropdown">
                <li v-for="mm in modelMatches" :key="mm"><button type="button" :class="{ active: draft.model === mm }" @mousedown.prevent="draft.model = mm; dropdown = false">{{ mm }}</button></li>
              </ul>
            </div>
            <div v-if="presets.length" class="presets">
              <button v-for="p in presets" :key="p.id" type="button" class="preset" :class="{ active: draft.model === p.id }" @click="applyPreset(p)">
                <b>{{ p.name }}</b><small>{{ p.context }}</small>
              </button>
            </div>
            <p v-if="currentPreset" class="preset-desc">{{ currentPreset.description }} · 最大输出 {{ currentPreset.maxOutput }}</p>
          </div>

          <template v-if="showImageFields">
            <div class="two">
              <label class="cc-field"><span class="cc-field-label">尺寸 · 宽</span><input v-model.number="draft.imageWidth" class="cc-input" type="number" min="256" max="4096" step="16" /></label>
              <label class="cc-field"><span class="cc-field-label">尺寸 · 高</span><input v-model.number="draft.imageHeight" class="cc-input" type="number" min="256" max="4096" step="16" /></label>
            </div>
            <label v-if="draft.provider === 'gpt-image'" class="cc-field"><span class="cc-field-label">质量（GPT 图片接口）</span>
              <select v-model="draft.imageQuality" class="cc-input">
                <option value="auto">auto（默认）</option>
                <option value="low">low（低，最快）</option>
                <option value="medium">medium（中）</option>
                <option value="high">high（高，最慢）</option>
              </select>
            </label>
            <div class="two">
              <label class="cc-field"><span class="cc-field-label">超时（秒）</span><input v-model.number="draft.imageTimeout" class="cc-input" type="number" min="0" placeholder="默认" /></label>
              <label class="cc-field"><span class="cc-field-label">RPM 上限</span><input v-model.number="draft.imageRpm" class="cc-input" type="number" min="0" placeholder="不限" /></label>
            </div>
          </template>

          <template v-if="draft.provider === 'nai'">
            <div class="two">
              <label class="cc-field"><span class="cc-field-label">步数</span><input v-model.number="draft.imageSteps" class="cc-input" type="number" min="1" max="28" /></label>
              <label class="cc-field"><span class="cc-field-label">提示词强度</span><input v-model.number="draft.imageScale" class="cc-input" type="number" min="0" max="10" step="0.5" /></label>
            </div>
            <label class="cc-field">
              <span class="cc-field-label">
                画师串
                <small>可选，只填 1 个日系漫画画师（如 ask）；不用写 artist: 前缀，程序会补</small>
              </span>
              <textarea
                v-model="draft.artistPrompt"
                class="cc-input artist-area"
                rows="3"
                spellcheck="false"
                placeholder="artist:ask"
              ></textarea>
              <em class="tip artist-tip">
                <b class="warn-line">画师串会改变题材，不只是笔触。</b>
                实测同一个角色换画师串能变成古风男性油画：填多个画师互相拉扯，或选古风 / 写实厚涂方向的画师，都会把角色带偏。
                建议只填 1 个日系漫画画师；程序已把身份锚点放在画师串之前、负面词里加了防跑偏保护。
                这一串计入 NAI 的 512 个 T5 token 上限：当前占用
                <b>{{ artistTokenState.tokens }}</b> token，固定词约占
                <b>{{ artistTokenState.baseline }}</b>，留给角色描述与场景的额度还有
                <b :class="{ over: artistTokenState.over }">{{ artistTokenState.remaining }}</b> token。
                <template v-if="artistTokenState.over">
                  已经超出 512，出图时会被截断，建议精简画师串。
                </template>
              </em>
            </label>
            <label class="cc-field"><span class="cc-field-label">负面提示词</span><input v-model="draft.negativePrompt" class="cc-input" placeholder="low quality, blurry" /></label>
          </template>

          <template v-if="draft.provider === 'comfyui'">
            <div class="cc-field">
              <span class="cc-field-label">
                工作流 JSON
                <small>直接粘 ComfyUI「导出（API 格式）」的 JSON；界面「保存」出来的 UI 格式也能自动转</small>
              </span>
              <textarea v-model="draft.comfyWorkflow" class="cc-input comfy-json" spellcheck="false" placeholder="点下面「填入示例工作流」可直接生成一份 SD1.5 文生图工作流"></textarea>
              <div class="comfy-actions">
                <button type="button" class="cc-btn small" @click="fillSampleWorkflow">填入示例工作流</button>
                <button type="button" class="cc-btn small" :disabled="!draft.comfyWorkflow" @click="checkWorkflow">检查工作流</button>
                <span v-if="comfyCheck" class="comfy-check">{{ comfyCheck }}</span>
              </div>
            </div>
            <div class="two">
              <label class="cc-field"><span class="cc-field-label">正向提示词节点 id<small>留空自动找</small></span><input v-model="draft.comfyPositiveNode" class="cc-input" placeholder="例如 6" /></label>
              <label class="cc-field"><span class="cc-field-label">负向提示词节点 id<small>留空自动找</small></span><input v-model="draft.comfyNegativeNode" class="cc-input" placeholder="例如 7" /></label>
            </div>
            <div class="two">
              <label class="cc-field"><span class="cc-field-label">采样器</span><input v-model="draft.comfySampler" class="cc-input" placeholder="euler_ancestral" /></label>
              <label class="cc-field"><span class="cc-field-label">调度器</span><input v-model="draft.comfyScheduler" class="cc-input" placeholder="normal / karras" /></label>
            </div>
            <div class="two">
              <label class="cc-field"><span class="cc-field-label">步数</span><input v-model.number="draft.imageSteps" class="cc-input" type="number" min="1" max="150" placeholder="沿用工作流" /></label>
              <label class="cc-field"><span class="cc-field-label">CFG（提示词强度）</span><input v-model.number="draft.comfyCfg" class="cc-input" type="number" min="0" max="30" step="0.5" placeholder="沿用工作流" /></label>
            </div>
            <label class="cc-field"><span class="cc-field-label">负面提示词<small>填了才会覆盖工作流里那段</small></span><input v-model="draft.negativePrompt" class="cc-input" placeholder="low quality, blurry, watermark" /></label>
            <p class="comfy-note">提示词、宽高、步数、CFG、底模只覆盖工作流里本来就有的字段；缺什么就沿用工作流自己的设置，不会把节点改坏。</p>
          </template>

          <div v-if="mode === 'all' && isChatProvider(draft.provider as APIProvider)" class="two">
            <label class="cc-field"><span class="cc-field-label">温度</span><input v-model.number="draft.temperature" class="cc-input" type="number" min="0" max="2" step="0.1" /></label>
            <label class="cc-field"><span class="cc-field-label">最大 Token</span><input v-model.number="draft.maxTokens" class="cc-input" type="number" min="100" :max="providerPreset(draft.provider as APIProvider)?.maxOutputTokens || 384000" /></label>
          </div>

          <div v-if="mode === 'all' && JSON_CAPABLE.includes(draft.provider as APIProvider)" class="gm-form-row json-row">
            <div class="gm-form-info"><span class="gm-form-name">强制 JSON 输出</span></div>
            <label class="gm-switch"><input v-model="draft.forceJsonOutput" type="checkbox" /><span></span></label>
          </div>
        </div>
        <footer class="cc-modal-foot">
          <button type="button" class="cc-btn" @click="emit('close')">取消</button>
          <button v-if="mode === 'image' && typeof test === 'function'" type="button" class="cc-btn" :disabled="testing" @click="testDraft">{{ testing ? '测试中…' : '测试连接' }}</button>
          <button type="button" class="cc-btn primary" @click="saveEditor">保存</button>
          <span v-if="testMessage" class="test-msg">{{ testMessage }}</span>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ChevronDown, RefreshCw, Server, X } from 'lucide-vue-next';
import type { APIConfig } from '@/app/stores/apiManagementStore';
import type { APIProvider } from '@/engine/ai/aiService';
import {
  CHAT_PROVIDER_OPTIONS, EMBEDDING_PROVIDER_OPTIONS, IMAGE_PROVIDER_OPTIONS, JSON_CAPABLE, MODEL_PRESETS,
  PROVIDER_ICONS, isEmbeddingProvider, isImageProvider, type ModelPreset,
} from '@/shared/data/apiProviders';
import { providerName, providerPreset } from '@/app/composables/useApiManager';
import { parseComfyWorkflow, resolvePromptNodes, sampleComfyWorkflow } from '@/engine/rules/image/comfyWorkflow';
import { estimateNaiBaseline, estimateT5Tokens, NAI_T5_TOKEN_LIMIT, parseArtistTags } from '@/engine/rules/image/naiPrompt';
import { previewApiRequest } from '@/engine/ai/apiEndpoint';
import { isLocalHttpApiUrl } from '@/shared/utils/localAddress';
import { toast } from '@/shared/utils/toast';

defineOptions({ name: 'ApiEditorModal' });

const props = withDefaults(defineProps<{
  open: boolean;
  initial?: APIConfig | null;
  mode?: 'all' | 'image';
  fetchModels: (draft: Partial<APIConfig>) => Promise<string[]>;
  save: (editingId: string | null, draft: Partial<APIConfig>) => void;
  test?: (draft: Partial<APIConfig>) => Promise<string>;
}>(), { initial: null, mode: 'all' });

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved'): void;
}>();

const blank = (): Partial<APIConfig> => props.mode === 'image'
  ? {
      name: '', provider: 'gpt-image', url: '', apiKey: '', model: '', enabled: true,
      imageWidth: 1024, imageHeight: 1024, imageQuality: 'auto', imageTimeout: 0, imageRpm: 0,
    }
  : {
      name: '', provider: 'openai', url: providerPreset('openai')?.url || '', apiKey: '', model: 'gpt-6-astra',
      temperature: 0.7, maxTokens: providerPreset('openai')?.defaultMaxTokens || 16000, enabled: true, forceJsonOutput: false,
    };

const shell = ref<HTMLElement | null>(null);
const draft = ref<Partial<APIConfig>>(blank());
const editingId = ref<string | null>(null);
const fetched = ref<string[]>([]);
const fetching = ref(false);
const dropdown = ref(false);
const testing = ref(false);
const testMessage = ref('');
/** ComfyUI 工作流检查结果（提示文案，不参与保存） */
const comfyCheck = ref('');

/** 每次打开递增，用来作废上一次会话遗留的异步结果 */
let session = 0;
watch(() => props.open, (open) => {
  if (!open) return;
  session += 1;
  editingId.value = props.initial?.id ?? null;
  draft.value = props.initial ? { ...props.initial } : blank();
  fetched.value = [];
  testMessage.value = '';
  comfyCheck.value = '';
  dropdown.value = false;
  // 上一次关窗时若还在请求，这里必须复位，否则新弹窗会卡在「测试中… / 获取中」
  fetching.value = false;
  testing.value = false;
  // 焦点移进弹窗，Esc 才能不依赖用户先点输入框
  void nextTick(() => shell.value?.focus());
}, { immediate: true });

const title = computed(() => editingId.value
  ? (props.mode === 'image' ? '编辑生图渠道' : '编辑 API')
  : (props.mode === 'image' ? '新增生图渠道' : '新增 API'));

/**
 * 画师串的 token 占用提示。
 * NAI 的 512 个 T5 token 是「画质 + 画师 + 渲染 + 画风 + 构图 + 角色 + 场景」的总和，
 * 所以这里同时给出画师串自身占用和固定基线占用，让玩家知道还剩多少额度留给角色描述。
 * 基线由 naiPrompt 现算，不在这里另抄一份标签字符串。
 */
const artistTokenState = computed(() => {
  const tags = parseArtistTags(String(draft.value.artistPrompt || ''))
  const tokens = estimateT5Tokens(tags.join(', '))
  const baseline = estimateNaiBaseline()
  const remaining = Math.max(0, NAI_T5_TOKEN_LIMIT - baseline - tokens)
  return { tokens, baseline, remaining, over: tokens + baseline > NAI_T5_TOKEN_LIMIT }
})

const isChatProvider = (provider?: APIProvider) => !isEmbeddingProvider(provider) && !isImageProvider(provider);
const channelKind = (provider?: APIProvider) => (isImageProvider(provider) ? '生图渠道' : isEmbeddingProvider(provider) ? '向量模型' : '对话模型');
const showImageFields = computed(() => props.mode === 'image' || isImageProvider(draft.value.provider as APIProvider));
/** 本地 / 局域网 http 地址：提前告诉玩家要同网段，以及旧版 App 会被明文策略拦 */
const isLocalHttpUrl = computed(() => isLocalHttpApiUrl(String(draft.value.url || '')));

// ---------- ComfyUI 工作流 ----------
const fillSampleWorkflow = () => {
  const ckpt = String(draft.value.model || '').trim() || 'v1-5-pruned-emaonly.safetensors'
  draft.value.comfyWorkflow = sampleComfyWorkflow(ckpt)
  comfyCheck.value = `已填入示例工作流（底模 ${ckpt}，可在上面点刷新读出本机实际安装的底模）`
  toast.success('已填入示例工作流')
}
const checkWorkflow = () => {
  try {
    const graph = parseComfyWorkflow(String(draft.value.comfyWorkflow || ''))
    const found = resolvePromptNodes(graph, {
      positive: draft.value.comfyPositiveNode,
      negative: draft.value.comfyNegativeNode,
    })
    // 换过工作流后手填的节点 id 可能已经指向别的节点：清掉让它自动识别，
    // 不然保存后出图时提示词根本注入不进去（写不进节点会被静默跳过）。
    if (found.stalePositive) draft.value.comfyPositiveNode = ''
    if (found.staleNegative) draft.value.comfyNegativeNode = ''
    const staleNote = found.stalePositive || found.staleNegative
      ? '；原先填的节点 id 已失效，已清空并改为自动识别' : ''
    comfyCheck.value = `解析通过：${Object.keys(graph).length} 个节点，采样节点 ${found.samplerId || '未找到'}，正向提示词节点 ${found.positiveNodeId || '未找到'}${staleNote}`
    toast.success('工作流解析通过')
  } catch (e) {
    comfyCheck.value = (e as Error).message
    toast.error(comfyCheck.value)
  }
}

const pickProvider = (p: APIProvider) => {
  const changed = draft.value.provider !== p;
  draft.value.provider = p;
  if (!JSON_CAPABLE.includes(p)) draft.value.forceJsonOutput = false;
  const pre = providerPreset(p);
  // 只有真正切换、且预设地址非空时才覆盖。否则点一下已选中的「自定义」会把用户手填的地址清空，
  // 保存时再被兜底成 api.openai.com。
  if (pre && changed && pre.url) {
    draft.value.url = pre.url;
    draft.value.model = pre.defaultModel;
    draft.value.maxTokens = pre.defaultMaxTokens || 16000;
  }
  if (changed) {
    // 生图接口后缀是各服务商专属的（NAI /ai/generate-image、GPT /v1/images/generations），
    // 换服务商时清掉让它回退到新渠道的默认值，避免带着上一家的路径。
    delete draft.value.generatePath;
    delete draft.value.modelsPath;
    // 切换类型时清掉对家的专有字段，避免 GPT 渠道带着 NAI 的负面词 / 步数
    if (p !== 'nai' && p !== 'comfyui') {
      delete draft.value.imageSteps;
      delete draft.value.imageScale;
      delete draft.value.negativePrompt;
    }
    if (p !== 'gpt-image') delete draft.value.imageQuality;
    // 画师串只对 NAI 生效，别让 GPT / ComfyUI 渠道带着它（ComfyUI 的画风走工作流）
    if (p !== 'nai') delete draft.value.artistPrompt;
    if (p !== 'comfyui') {
      delete draft.value.comfyWorkflow;
      delete draft.value.comfyPositiveNode;
      delete draft.value.comfyNegativeNode;
      delete draft.value.comfySampler;
      delete draft.value.comfyCfg;
      delete draft.value.comfyScheduler;
    }
  }
  if (p === 'nai') {
    draft.value.imageSteps = draft.value.imageSteps || 23;
    draft.value.imageScale = draft.value.imageScale || 5;
    draft.value.negativePrompt = draft.value.negativePrompt || 'low quality, blurry';
  }
  if (p === 'comfyui') {
    // 竖图是肖像的默认形态，横图由正文生图那边按渠道配置覆盖
    draft.value.imageWidth = draft.value.imageWidth || 832;
    draft.value.imageHeight = draft.value.imageHeight || 1216;
    draft.value.imageSteps = draft.value.imageSteps || 24;
    if (draft.value.comfyCfg === undefined) draft.value.comfyCfg = 7;
    draft.value.comfySampler = draft.value.comfySampler || 'euler_ancestral';
    draft.value.comfyScheduler = draft.value.comfyScheduler || 'normal';
  }
};

const presets = computed(() => MODEL_PRESETS[draft.value.provider as APIProvider] || []);
/** ComfyUI 的「模型」是底模文件名，留空表示沿用工作流里的 ckpt_name，所以给个提示而不是空白 */
const modelPlaceholder = computed(() => providerPreset(draft.value.provider as APIProvider)?.defaultModel
  || (draft.value.provider === 'comfyui' ? '（留空则沿用工作流里的底模）' : ''));
const currentPreset = computed(() => presets.value.find((p) => p.id === draft.value.model?.trim()));
const draftEndpoint = computed(() => previewApiRequest(
  (draft.value.provider || 'openai') as APIProvider,
  draft.value.url || '',
  draft.value.model,
  { generatePath: draft.value.generatePath, modelsPath: draft.value.modelsPath },
));
const applyPreset = (p: ModelPreset) => {
  draft.value.model = p.id;
  draft.value.maxTokens = p.maxTokens;
  if (p.temperature !== undefined) draft.value.temperature = p.temperature;
};
/** 下拉候选 = 接口真拉到的列表 + 该服务商的内置模型清单。
 *  NAI / 部分中转站没有 /models，真列表永远是空的，只靠输入联想等于没有下拉，
 *  所以内置清单要一起进候选；有真列表时排在前面，用户一眼看到的是线上实际可用的。 */
const modelCandidates = computed(() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...fetched.value, ...presets.value.map((p) => p.id)]) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
});
const modelMatches = computed(() => {
  const q = (draft.value.model || '').toLowerCase().trim();
  const list = q ? modelCandidates.value.filter((x) => x.toLowerCase().includes(q)) : modelCandidates.value;
  return list.slice(0, 80);
});
const hideDropdown = () => setTimeout(() => (dropdown.value = false), 120);

const modelInputRef = ref<HTMLInputElement | null>(null);
/** 点箭头展开列表：顺手把焦点放回输入框，之后点别处才走 blur 关掉列表（否则会悬着不关） */
const openModelList = () => {
  dropdown.value = true;
  modelInputRef.value?.focus();
};
const modelListHint = computed(() => {
  if (fetched.value.length) return `已从当前 API 获取 ${fetched.value.length} 个模型`;
  if (modelCandidates.value.length) return '点右侧箭头展开可选，也可直接输入';
  return '点右侧按钮读取当前 API 的最新模型';
});

const loadModels = async () => {
  const s = session;
  fetching.value = true;
  try {
    const list = await props.fetchModels(draft.value);
    if (s !== session) return;
    fetched.value = list;
    dropdown.value = true;
    toast.success(`获取到 ${list.length} 个模型`);
  } catch (e) {
    if (s !== session) return;
    fetched.value = [];
    // NAI 类网关（含第三方公益站）多数不提供 OpenAI 式模型列表，接口直接 404。
    // 把网关返回的「你不是 OpenAI 格式」原样弹出来只会让人以为填错了格式，
    // 这里直接给可执行的结论：手填模型名。
    if (draft.value.provider === 'nai') {
      toast.error('NAI 网关一般没有模型列表接口，直接在模型栏手填，如 nai-diffusion-4-5-full');
    } else {
      toast.error(`获取模型列表失败：${(e as Error).message}`);
    }
  } finally {
    if (s === session) fetching.value = false;
  }
};

const testDraft = async () => {
  if (!props.test) return;
  const s = session;
  testing.value = true;
  testMessage.value = '';
  try {
    const message = await props.test(draft.value);
    if (s !== session) return;
    testMessage.value = message;
    toast.success(message);
  } catch (e) {
    if (s !== session) return;
    testMessage.value = (e as Error).message;
    toast.error(testMessage.value);
  } finally {
    if (s === session) testing.value = false;
  }
};

const saveEditor = () => {
  try {
    props.save(editingId.value, draft.value);
    emit('saved');
    emit('close');
  } catch (e) {
    toast.warning((e as Error).message);
  }
};
</script>

<style scoped>
.editor-layer { z-index: 2600; }
.editor .cc-modal-head { justify-content: flex-start; }
.e-title { flex: 1; min-width: 0; }
.e-title small { font-size: 12px; color: var(--cc-text-2); }

/* 本弹窗经 Teleport 挂到 body，而且是独立组件，拿不到 ApiPage.vue 里 scoped 的
   .p-icon 尺寸样式。服务商图标原图是 1024×1024，不约束就会在弹窗头部被放大到
   撑满整屏，把下面的表单全部挤出可视区 —— 移动端表现为「点新增 API 只见一个大图标，
   填不了也不能保存」。这里在弹窗内自带一份尺寸约束，顺带 max-* 兜底防外部样式干扰。 */
.p-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 36px; height: 36px; border-radius: 8px; background: #fff; box-shadow: 0 0 0 1px var(--cc-border); overflow: hidden; }
.p-icon img { width: 24px; height: 24px; max-width: 24px; max-height: 24px; object-fit: contain; }
.p-icon.lg { width: 48px; height: 48px; }
.p-icon.lg img { width: 32px; height: 32px; max-width: 32px; max-height: 32px; }
.providers { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.4rem; }
.provider-groups { display: flex; flex-direction: column; gap: 0.75rem; }
.pg-label { display: block; margin-bottom: 0.35rem; font-size: 12px; color: var(--cc-text-3); }
.json-row { margin-top: 0.2rem; }
.provider { display: flex; font-family: inherit; align-items: center; gap: 0.45rem; padding: 0.5rem 0.6rem; border: 1px solid var(--cc-border); border-radius: 6px; background: var(--cc-inset); color: var(--cc-text-2); font-size: 13px; cursor: pointer; }
.provider img { width: 20px; height: 20px; padding: 2px; border-radius: 4px; background: #fff; object-fit: contain; }
.provider.active { border-color: rgba(var(--cc-gold-rgb), 0.7); background: rgba(var(--cc-gold-rgb), 0.14); color: var(--cc-text); }
.model-field .cc-field-label small { margin-left: 0.4rem; font-size: 12px; letter-spacing: 0; color: var(--cc-text-3); }
.model-input { position: relative; display: flex; gap: 0.4rem; }
.model-input .fetch, .model-input .caret { width: 38px; height: auto; flex: none; }
.dropdown { position: absolute; top: calc(100% + 4px); left: 0; right: 88px; z-index: 5; max-height: 240px; margin: 0; padding: 4px; overflow-y: auto; border: 1px solid var(--cc-border-strong); border-radius: 6px; background: var(--cc-solid-bg); list-style: none; }
.dropdown button { width: 100%; padding: 0.35rem 0.6rem; border: none; border-radius: 4px; background: none; color: var(--cc-text); font-size: 13px; text-align: left; cursor: pointer; }
.dropdown button:hover, .dropdown button.active { background: rgba(var(--cc-gold-rgb), 0.14); }
.presets { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.5rem; }
.preset { display: flex; font-family: inherit; flex-direction: column; align-items: flex-start; padding: 0.35rem 0.6rem; border: 1px solid var(--cc-border); border-radius: 6px; background: var(--cc-inset); color: var(--cc-text); cursor: pointer; }
.preset b { font-size: 13px; font-weight: 500; }
.preset small { font-size: 11px; color: var(--cc-text-3); }
.preset.active { border-color: rgba(var(--cc-gold-rgb), 0.7); background: rgba(var(--cc-gold-rgb), 0.14); }
.preset-desc { margin: 0.4rem 0 0; font-size: 12px; color: var(--cc-text-2); }
.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.8rem; }
.path-fields { padding: 0.65rem 0.75rem; border: 1px dashed var(--cc-border); border-radius: 6px; background: var(--cc-inset); }
.path-fields .cc-field-label small { margin-left: 0.3rem; }
.path-fields .two .cc-field-label small { display: block; margin: 0; font-size: 11px; color: var(--cc-text-3); }
.path-note { margin: 0.5rem 0 0; font-family: ui-monospace, Consolas, monospace; font-size: 11px; line-height: 1.6; color: var(--cc-text-3); word-break: break-all; }
.endpoint-preview { margin: -0.15rem 0 0.15rem; padding: 0.65rem 0.75rem; border: 1px dashed var(--cc-border); border-radius: 6px; background: var(--cc-inset); }
.ep-row { display: flex; align-items: flex-start; gap: 0.45rem; }
.ep-row.sub { margin-top: 0.35rem; }
.ep-method, .ep-hint { flex: none; font-size: 11px; line-height: 1.55; color: var(--cc-text-3); }
.ep-method { min-width: 2.2rem; letter-spacing: 0.04em; }
.ep-url { font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.55; word-break: break-all; }
.ep-format, .ep-warn { margin: 0.4rem 0 0; font-size: 12px; line-height: 1.55; color: var(--cc-text-3); }
.ep-warn { color: var(--cc-warning); }
.test-msg { align-self: center; font-size: 12px; color: var(--cc-text-2); }
.cc-field-label small { margin-left: 0.35rem; font-size: 11px; letter-spacing: 0; color: var(--cc-text-3); }
.comfy-json { width: 100%; min-height: 132px; padding: 0.55rem 0.65rem; font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.5; white-space: pre; resize: vertical; overflow: auto; }
.comfy-actions { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.45rem; flex-wrap: wrap; }
.comfy-check { font-size: 12px; color: var(--cc-text-2); word-break: break-all; }
.comfy-note { margin: 0; font-size: 12px; line-height: 1.55; color: var(--cc-text-3); }
.artist-area { width: 100%; min-height: 64px; padding: 0.5rem 0.65rem; font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.6; resize: vertical; }
.artist-tip { display: block; margin-top: 0.35rem; font-size: 11px; font-style: normal; line-height: 1.6; color: var(--cc-text-3); }
.artist-tip b { font-weight: 600; color: var(--cc-text-2); }
.artist-tip b.over { color: var(--cc-warning); }
.artist-tip b.warn-line { color: var(--cc-warning); font-weight: 600; }
.local-tip { display: block; margin-top: 0.35rem; font-size: 11px; font-style: normal; line-height: 1.6; color: var(--cc-text-3); }
@media (max-width: 768px) {
  .providers { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .two { grid-template-columns: minmax(0, 1fr); }
}
</style>
