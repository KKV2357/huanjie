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

          <label class="cc-field"><span class="cc-field-label">API 地址</span><input v-model="draft.url" class="cc-input" :placeholder="providerPreset(draft.provider as APIProvider)?.url" /></label>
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
              <small>{{ fetched.length ? `已从当前 API 获取 ${fetched.length} 个模型` : '点右侧按钮读取当前 API 的最新模型' }}</small>
            </span>
            <div class="model-input">
              <input v-model="draft.model" class="cc-input" :placeholder="providerPreset(draft.provider as APIProvider)?.defaultModel" @focus="dropdown = true" @blur="hideDropdown" @input="dropdown = true" />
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
            <label class="cc-field"><span class="cc-field-label">质量（GPT 图片接口）</span>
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
            <label class="cc-field"><span class="cc-field-label">负面提示词</span><input v-model="draft.negativePrompt" class="cc-input" placeholder="low quality, blurry" /></label>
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
import { RefreshCw, Server, X } from 'lucide-vue-next';
import type { APIConfig } from '@/app/stores/apiManagementStore';
import type { APIProvider } from '@/engine/ai/aiService';
import {
  CHAT_PROVIDER_OPTIONS, EMBEDDING_PROVIDER_OPTIONS, IMAGE_PROVIDER_OPTIONS, JSON_CAPABLE, MODEL_PRESETS,
  PROVIDER_ICONS, isEmbeddingProvider, isImageProvider, type ModelPreset,
} from '@/shared/data/apiProviders';
import { providerName, providerPreset } from '@/app/composables/useApiManager';
import { previewApiRequest } from '@/engine/ai/apiEndpoint';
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

/** 每次打开递增，用来作废上一次会话遗留的异步结果 */
let session = 0;
watch(() => props.open, (open) => {
  if (!open) return;
  session += 1;
  editingId.value = props.initial?.id ?? null;
  draft.value = props.initial ? { ...props.initial } : blank();
  fetched.value = [];
  testMessage.value = '';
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
const isChatProvider = (provider?: APIProvider) => !isEmbeddingProvider(provider) && !isImageProvider(provider);
const channelKind = (provider?: APIProvider) => (isImageProvider(provider) ? '生图渠道' : isEmbeddingProvider(provider) ? '向量模型' : '对话模型');
const showImageFields = computed(() => props.mode === 'image' || isImageProvider(draft.value.provider as APIProvider));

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
    // 切换类型时清掉对家的专有字段，避免 GPT 渠道带着 NAI 的负面词 / 步数
    if (p !== 'nai') {
      delete draft.value.imageSteps;
      delete draft.value.imageScale;
      delete draft.value.negativePrompt;
    }
    if (p !== 'gpt-image') delete draft.value.imageQuality;
  }
  if (p === 'nai') {
    draft.value.imageSteps = draft.value.imageSteps || 23;
    draft.value.imageScale = draft.value.imageScale || 5;
    draft.value.negativePrompt = draft.value.negativePrompt || 'low quality, blurry';
  }
};

const presets = computed(() => MODEL_PRESETS[draft.value.provider as APIProvider] || []);
const currentPreset = computed(() => presets.value.find((p) => p.id === draft.value.model?.trim()));
const draftEndpoint = computed(() => previewApiRequest((draft.value.provider || 'openai') as APIProvider, draft.value.url || '', draft.value.model));
const applyPreset = (p: ModelPreset) => {
  draft.value.model = p.id;
  draft.value.maxTokens = p.maxTokens;
  if (p.temperature !== undefined) draft.value.temperature = p.temperature;
};
const modelMatches = computed(() => {
  const q = (draft.value.model || '').toLowerCase();
  return (q ? fetched.value.filter((x) => x.toLowerCase().includes(q)) : fetched.value).slice(0, 80);
});
const hideDropdown = () => setTimeout(() => (dropdown.value = false), 120);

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
    toast.error(`获取模型列表失败：${(e as Error).message}`);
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
.e-title { flex: 1; }
.e-title small { font-size: 12px; color: var(--cc-text-2); }
.providers { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.4rem; }
.provider-groups { display: flex; flex-direction: column; gap: 0.75rem; }
.pg-label { display: block; margin-bottom: 0.35rem; font-size: 12px; color: var(--cc-text-3); }
.json-row { margin-top: 0.2rem; }
.provider { display: flex; font-family: inherit; align-items: center; gap: 0.45rem; padding: 0.5rem 0.6rem; border: 1px solid var(--cc-border); border-radius: 6px; background: var(--cc-inset); color: var(--cc-text-2); font-size: 13px; cursor: pointer; }
.provider img { width: 20px; height: 20px; padding: 2px; border-radius: 4px; background: #fff; object-fit: contain; }
.provider.active { border-color: rgba(var(--cc-gold-rgb), 0.7); background: rgba(var(--cc-gold-rgb), 0.14); color: var(--cc-text); }
.model-field .cc-field-label small { margin-left: 0.4rem; font-size: 12px; letter-spacing: 0; color: var(--cc-text-3); }
.model-input { position: relative; display: flex; gap: 0.4rem; }
.model-input .fetch { width: 38px; height: auto; }
.dropdown { position: absolute; top: calc(100% + 4px); left: 0; right: 44px; z-index: 5; max-height: 240px; margin: 0; padding: 4px; overflow-y: auto; border: 1px solid var(--cc-border-strong); border-radius: 6px; background: var(--cc-solid-bg); list-style: none; }
.dropdown button { width: 100%; padding: 0.35rem 0.6rem; border: none; border-radius: 4px; background: none; color: var(--cc-text); font-size: 13px; text-align: left; cursor: pointer; }
.dropdown button:hover, .dropdown button.active { background: rgba(var(--cc-gold-rgb), 0.14); }
.presets { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.5rem; }
.preset { display: flex; font-family: inherit; flex-direction: column; align-items: flex-start; padding: 0.35rem 0.6rem; border: 1px solid var(--cc-border); border-radius: 6px; background: var(--cc-inset); color: var(--cc-text); cursor: pointer; }
.preset b { font-size: 13px; font-weight: 500; }
.preset small { font-size: 11px; color: var(--cc-text-3); }
.preset.active { border-color: rgba(var(--cc-gold-rgb), 0.7); background: rgba(var(--cc-gold-rgb), 0.14); }
.preset-desc { margin: 0.4rem 0 0; font-size: 12px; color: var(--cc-text-2); }
.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.8rem; }
.endpoint-preview { margin: -0.15rem 0 0.15rem; padding: 0.65rem 0.75rem; border: 1px dashed var(--cc-border); border-radius: 6px; background: var(--cc-inset); }
.ep-row { display: flex; align-items: flex-start; gap: 0.45rem; }
.ep-row.sub { margin-top: 0.35rem; }
.ep-method, .ep-hint { flex: none; font-size: 11px; line-height: 1.55; color: var(--cc-text-3); }
.ep-method { min-width: 2.2rem; letter-spacing: 0.04em; }
.ep-url { font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.55; word-break: break-all; }
.ep-format, .ep-warn { margin: 0.4rem 0 0; font-size: 12px; line-height: 1.55; color: var(--cc-text-3); }
.ep-warn { color: var(--cc-warning); }
.test-msg { align-self: center; font-size: 12px; color: var(--cc-text-2); }
@media (max-width: 768px) {
  .providers { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .two { grid-template-columns: minmax(0, 1fr); }
}
</style>
