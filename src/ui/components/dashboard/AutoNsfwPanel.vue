<template>
  <section class="ans" :class="{ on: cfg.enabled }">
    <!-- 总开关：挂在正文 API 行下面，属于「正文」的一个小功能 -->
    <div class="gm-form-row">
      <div class="gm-form-info">
        <span class="gm-form-name">
          <Flame :size="14" />
          自动 NSFW 切换
          <span class="ans-mode" :class="state.mode">{{ state.mode === 'nsfw' ? '当前使用 NSFW 通道' : (state.sceneNsfw ? '已判定 NSFW · 仍用常态通道' : '当前使用常态通道') }}</span>
        </span>
        <span class="gm-form-desc">
          正文 API1 用审核严的模型，API2 用审核松的模型。每回合由 Jev 判一次，但<b>判到也不会立刻换通道</b>：只有这一回合判为露骨、且 API1 的输出失败或报错，重试时才改走 API2；情节收束后切回 API1。两条通道各绑一份预设，预设是按具体模型调的，混用会让风格和判定都不稳。
        </span>
      </div>
      <label class="gm-switch" :title="cfg.enabled ? '已开启' : '已关闭'">
        <input type="checkbox" :checked="cfg.enabled" aria-label="自动 NSFW 切换" @change="toggle(($event.target as HTMLInputElement).checked)" />
        <span></span>
      </label>
    </div>

    <template v-if="cfg.enabled">
      <!-- API2 选择 -->
      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">NSFW 通道 API（正文 API2）</span>
          <span class="gm-form-desc">
            <template v-if="currentMain">常态通道现在是「{{ currentMain.name }}」；露骨情节且常态通道报错时，才改用此处选择的 API。</template>
            <template v-else>尚未为主流程分配 API。</template>
          </span>
        </div>
        <div class="inline">
          <select class="gm-field" :value="cfg.nsfwApiId" aria-label="NSFW 通道 API" @change="pickApi(($event.target as HTMLSelectElement).value)">
            <option value="">请选择</option>
            <option v-for="api in chatApis" :key="api.id" :value="api.id" :disabled="!api.enabled">
              {{ api.name }} · {{ api.model }}{{ api.enabled ? '' : '（已停用）' }}
            </option>
          </select>
        </div>
      </div>

      <!-- 两套预设 -->
      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">常态通道预设（API1）</span>
          <span class="gm-form-desc">调用 API1 时使用的提示词预设。选择「跟随激活」时，沿用「预设」页面中当前激活的预设。</span>
        </div>
        <div class="inline">
          <select class="gm-field" :value="cfg.normalPresetId" aria-label="常态通道预设" @change="pickPreset('normalPresetId', ($event.target as HTMLSelectElement).value)">
            <option value="">跟随激活预设（{{ activePresetName }}）</option>
            <option v-for="p in presets" :key="p.id" :value="p.id">
              {{ p.name }}{{ p.enabled ? '' : '（已停用）' }}
            </option>
          </select>
        </div>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">NSFW 通道预设（API2）</span>
          <span class="gm-form-desc">调用 API2 时使用的提示词预设，与 API1 的预设相互独立。</span>
        </div>
        <div class="inline">
          <select class="gm-field" :value="cfg.nsfwPresetId" aria-label="NSFW 通道预设" @change="pickPreset('nsfwPresetId', ($event.target as HTMLSelectElement).value)">
            <option value="">跟随激活预设（{{ activePresetName }}）</option>
            <option v-for="p in presets" :key="p.id" :value="p.id">
              {{ p.name }}{{ p.enabled ? '' : '（已停用）' }}
            </option>
          </select>
        </div>
      </div>

      <p v-if="presetHint" class="ans-hint">{{ presetHint }}</p>

      <!-- 判定参数 -->
      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">判定阈值</span>
          <span class="gm-form-desc">Jev 给出 0 至 1 的概率，达到这个值就判为露骨情节。只有这时正文失败，重试才改走 API2。数值调低更敏感，调高更保守；判定本身不会换通道。</span>
        </div>
        <div class="inline">
          <input
            class="gm-field num"
            type="number"
            min="0.1"
            max="0.95"
            step="0.05"
            :value="cfg.threshold"
            aria-label="判定阈值"
            @change="setNum('threshold', ($event.target as HTMLInputElement).value)"
          />
          <span>{{ cfg.threshold.toFixed(2) }}</span>
        </div>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">回落回合数</span>
          <span class="gm-form-desc">连续这么多回合都判「无露骨内容」，才切回常态通道。设成 2 可避免情节中途停一下就被切回去。</span>
        </div>
        <div class="inline">
          <input
            class="gm-field num"
            type="number"
            min="1"
            max="10"
            step="1"
            :value="cfg.exitAfterIdleTurns"
            aria-label="回落回合数"
            @change="setNum('exitAfterIdleTurns', ($event.target as HTMLInputElement).value)"
          />
          <span>回合</span>
        </div>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">Jev 不可用时退回关键词判定</span>
          <span class="gm-form-desc">
            {{ jevReady ? '决策模型已配置，正常走 Jev。' : '决策模型尚未开启或未填密钥，此时只能靠关键词粗判。' }}
          </span>
        </div>
        <label class="gm-switch">
          <input type="checkbox" :checked="cfg.keywordFallback" aria-label="关键词兜底" @change="setBool('keywordFallback', ($event.target as HTMLInputElement).checked)" />
          <span></span>
        </label>
      </div>

      <!-- 运行状态 -->
      <div class="ans-status">
        <div class="ans-status-head">
          <span class="ans-status-title">运行状态</span>
          <div class="ans-status-ops">
            <button type="button" class="cc-btn small" @click="refresh"><RefreshCw :size="13" /><span>刷新</span></button>
            <button type="button" class="cc-btn small" @click="force('normal')">切回常态</button>
            <button type="button" class="cc-btn small" @click="force('nsfw')">强制 NSFW</button>
          </div>
        </div>
        <dl class="ans-kv">
          <dt>通道</dt>
          <dd>{{ state.mode === 'nsfw' ? `NSFW · ${nsfwApiName || '未选择 API2'}` : `常态 · ${currentMain?.name || '主流程 API'}` }}</dd>
          <dt>最近判定</dt>
          <dd>
            {{ state.lastReason }}
            <span v-if="state.lastScore >= 0" class="ans-score">（{{ (state.lastScore * 100).toFixed(0) }}% · {{ sourceText }}）</span>
          </dd>
          <dt>兜底原因</dt>
          <dd>{{ state.fallbackReason || '本轮未触发（需判定 NSFW 且正文报错）' }}</dd>
          <dt>累计切换</dt>
          <dd>{{ state.switches }} 次</dd>
        </dl>
        <p v-if="!cfg.nsfwApiId" class="ans-warn">尚未选择 NSFW 通道 API，本功能暂不生效。</p>
        <p v-else-if="!jevReady && !cfg.keywordFallback" class="ans-warn">决策模型未开启，关键词兜底亦处于关闭状态，判定将持续失败；此时按「保持当前通道」处理，不会自动切换。</p>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Flame, RefreshCw } from 'lucide-vue-next';
import { useAPIManagementStore } from '@/app/stores/apiManagementStore';
import { isEmbeddingProvider, isImageProvider } from '@/shared/data/apiProviders';
import { getActiveId, getPresetById, listPresets } from '@/engine/prompt/library/stPresetLibrary';
import { loadDecisionConfig } from '@/platform/native/decisionService';
import {
  forceNsfwMode,
  loadAutoNsfwConfig,
  loadNsfwState,
  saveAutoNsfwConfig,
  type AutoNsfwConfig,
  type NsfwMode,
  type NsfwRuntimeState,
} from '@/engine/prompt/autoNsfwSwitch';

defineOptions({ name: 'AutoNsfwPanel' });

const store = useAPIManagementStore();

const cfg = ref<AutoNsfwConfig>(loadAutoNsfwConfig());
const state = ref<NsfwRuntimeState>(loadNsfwState());
const presetTick = ref(0);

const chatApis = computed(() =>
  store.apiConfigs.filter((a) => !isEmbeddingProvider(a.provider) && !isImageProvider(a.provider))
);

/** listPresets 读的是 localStorage，用一个 tick 触发重算 */
const presets = computed(() => {
  void presetTick.value;
  return listPresets();
});
const activePresetName = computed(() => {
  void presetTick.value;
  const id = getActiveId();
  return (id && getPresetById(id)?.name) || '未选择';
});

const jevReady = computed(() => {
  const d = loadDecisionConfig();
  return !!d.enabled && !!d.apiKey;
});

const currentMain = computed(() => store.getAPIForType('main'));
const nsfwApiName = computed(() => {
  const api = store.apiConfigs.find((a) => a.id === cfg.value.nsfwApiId);
  return api ? api.name : '';
});

const sourceText = computed(() => {
  switch (state.value.lastSource) {
    case 'jev': return 'Jev';
    case 'keyword': return '关键词';
    case 'fail': return '判定失败';
    default: return '未判定';
  }
});

/** 两套预设选了同一份时提醒一句 —— 多数情况下那是没配 */
const presetHint = computed(() => {
  const c = cfg.value;
  if (!c.normalPresetId || !c.nsfwPresetId) return '';
  if (c.normalPresetId !== c.nsfwPresetId) return '';
  return '两条通道用了同一份预设。这份预设是按某个模型调的，换到另一个模型上可能不稳。';
});

const refreshStatus = () => {
  cfg.value = loadAutoNsfwConfig();
  state.value = loadNsfwState();
};

const patch = (p: Partial<AutoNsfwConfig>) => {
  cfg.value = saveAutoNsfwConfig(p);
  presetTick.value += 1;
};

const toggle = (on: boolean) => patch({ enabled: on });
const pickApi = (id: string) => patch({ nsfwApiId: id });
const pickPreset = (key: 'normalPresetId' | 'nsfwPresetId', id: string) => patch({ [key]: id } as Partial<AutoNsfwConfig>);
const setBool = (key: 'keywordFallback', value: boolean) => patch({ [key]: value } as Partial<AutoNsfwConfig>);
const setNum = (key: 'threshold' | 'exitAfterIdleTurns', raw: string) => {
  const n = Number(raw);
  if (!Number.isFinite(n)) return;
  patch({ [key]: n } as Partial<AutoNsfwConfig>);
};

const refresh = () => {
  refreshStatus();
  presetTick.value += 1;
};
const force = (mode: NsfwMode) => {
  state.value = forceNsfwMode(mode);
};

onMounted(refresh);
</script>

<style scoped>
.ans {
  padding: 0.2rem 0 0;
}

.ans-mode {
  padding: 0 0.4rem;
  border-radius: 3px;
  font-size: 11px;
  letter-spacing: 0.04em;
  font-weight: 400;
  color: var(--cc-text-3);
  background: var(--cc-inset);
}

.ans-mode.nsfw {
  color: var(--cc-danger);
  background: rgba(184, 64, 47, 0.12);
  box-shadow: inset 0 0 0 1px rgba(184, 64, 47, 0.3);
}

.ans-hint {
  margin: -0.2rem 0 0.6rem;
  padding-left: 0.2rem;
  font-size: 12px;
  color: var(--cc-warning);
}

.ans-status {
  margin: 0.7rem 0 0.2rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--gm-line);
  border-radius: 6px;
  background: var(--cc-inset);
}

.ans-status-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  flex-wrap: wrap;
}

.ans-status-title {
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--cc-text-3);
}

.ans-status-ops {
  display: flex;
  gap: 0.35rem;
}

.ans-kv {
  display: grid;
  grid-template-columns: 5.2rem minmax(0, 1fr);
  gap: 0.3rem 0.6rem;
  margin: 0.6rem 0 0;
  font-size: 13px;
}

.ans-kv dt {
  color: var(--cc-text-3);
}

.ans-kv dd {
  margin: 0;
  color: var(--cc-text);
  overflow-wrap: anywhere;
}

.ans-score {
  color: var(--cc-text-3);
}

.ans-warn {
  margin: 0.6rem 0 0;
  font-size: 12px;
  color: var(--cc-warning);
}

.inline {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex: 0 1 280px;
  min-width: 0;
  max-width: 100%;
  font-size: 13px;
  color: var(--cc-text-2);
}

.inline select.gm-field {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gm-field.num {
  width: 70px;
  text-align: center;
}
</style>
