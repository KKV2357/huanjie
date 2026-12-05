<template>
  <section class="gen-panel" aria-label="生成方式">
    <h4 class="gen-title">生成方式 <small>归属于主流程</small></h4>

    <div class="gm-form-row">
      <div class="gm-form-info">
        <span class="gm-form-name">流式输出</span>
        <span class="gm-form-desc">AI 回复边生成边显示，不用等整段写完</span>
      </div>
      <label class="gm-switch"><input v-model="m.streaming.value" type="checkbox" /><span></span></label>
    </div>

    <div class="gm-form-row">
      <div class="gm-form-info">
        <span class="gm-form-name">分步生成</span>
        <span class="gm-form-desc">
          {{ m.split.value ? '每回合调用两次：第 1 步写正文和行动选项，第 2 步单独生成游戏指令' : '每回合调用一次，正文和指令一起生成。开启后更稳定，但多一次调用' }}
        </span>
      </div>
      <label class="gm-switch"><input v-model="m.split.value" type="checkbox" @change="m.saveSplit" /><span></span></label>
    </div>

    <template v-if="m.split.value">
      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">第 2 步使用的 API</span>
          <span class="gm-form-desc">负责输出结构化指令（JSON），可选更擅长 JSON 的模型</span>
        </div>
        <select class="gm-field" :value="m.assignmentOf('instruction_generation')" @change="m.assign('instruction_generation', ($event.target as HTMLSelectElement).value)">
          <option value="default">沿用主流程 API</option>
          <optgroup v-if="ownChatOthers.length" label="我的 API">
            <option v-for="api in ownChatOthers" :key="api.id" :value="api.id" :disabled="!api.enabled">{{ m.displayName(api) }}{{ api.enabled ? '' : '（未启用）' }}</option>
          </optgroup>
        </select>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">第 2 步流式传输</span>
          <span class="gm-form-desc">部分 API 不支持，第 2 步报错时请关闭</span>
        </div>
        <label class="gm-switch">
          <input type="checkbox" :checked="m.store.aiGenerationSettings.splitStep2Streaming" @change="m.store.updateAIGenerationSettings({ splitStep2Streaming: ($event.target as HTMLInputElement).checked })" />
          <span></span>
        </label>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">第 2 步思考模式</span>
          <span class="gm-form-desc">
            指令生成只是把正文翻译成 JSON，不需要推理。DeepSeek 官方 API 默认「思考开启 + high effort」，
            关掉通常能省几十秒。仅对 DeepSeek / 豆包生效。
          </span>
        </div>
        <select class="gm-field" :value="m.store.aiGenerationSettings.splitStep2Thinking" @change="setStep2Thinking(($event.target as HTMLSelectElement).value)">
          <option value="off">关闭（推荐，最快）</option>
          <option value="low">浅思考（指令老出错时用）</option>
          <option value="follow">跟随模型默认</option>
        </select>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">正文先出，指令后台结算</span>
          <span class="gm-form-desc">
            第 1 步正文一写完就落库并解锁输入框，第 2 步的指令放到后台结算。
            你打下一句话的十几秒，正好把结算时间吃掉；点发送时会自动等结算落完再走。
          </span>
        </div>
        <label class="gm-switch">
          <input type="checkbox" :checked="pipelineOn" @change="setPipeline(($event.target as HTMLInputElement).checked)" />
          <span></span>
        </label>
      </div>

      <div class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">第 2 步失败时改用</span>
          <span class="gm-form-desc">
            第 2 步一条指令都没拿到时，换个模型再问一次（正文不会重写）。
            只有在「第 2 步之外还有别的已启用对话模型」时才会真的多调一次，否则自动跳过。
          </span>
        </div>
        <select class="gm-field" :value="m.assignmentOf('instruction_fallback')" @change="m.assign('instruction_fallback', ($event.target as HTMLSelectElement).value)">
          <option value="default">自动（换一个与第 2 步不同的模型）</option>
          <optgroup v-if="ownChatOthers.length" label="我的 API">
            <option v-for="api in ownChatOthers" :key="api.id" :value="api.id" :disabled="!api.enabled">{{ m.displayName(api) }}{{ api.enabled ? '' : '（未启用）' }}</option>
          </optgroup>
        </select>
      </div>
    </template>

    <div class="gm-form-row">
      <div class="gm-form-info">
        <span class="gm-form-name">失败重试</span>
        <span class="gm-form-desc">API 调用失败后自动重试的次数，0 为不重试</span>
      </div>
      <div class="inline">
        <input class="gm-field num" type="number" min="0" max="5" :value="m.retry.value" aria-label="重试次数" @change="m.saveRetry(Number(($event.target as HTMLInputElement).value))" />
        <span>次</span>
      </div>
    </div>

    <template v-if="m.inTavern.value">
      <div class="gm-form-row">
        <div class="gm-form-info">
          <span class="gm-form-name">成人内容模式</span>
          <span class="gm-form-desc">启用后 NPC 可能产生成人向互动内容</span>
        </div>
        <label class="gm-switch"><input v-model="m.nsfw.value" type="checkbox" @change="m.saveNsfw" /><span></span></label>
      </div>
      <div v-if="m.nsfw.value" class="gm-form-row nested">
        <div class="gm-form-info">
          <span class="gm-form-name">性别偏好</span>
          <span class="gm-form-desc">只让所选性别的 NPC 参与成人互动</span>
        </div>
        <select v-model="m.nsfwGender.value" class="gm-field" @change="m.saveNsfw">
          <option value="female">仅女性</option>
          <option value="male">仅男性</option>
          <option value="all">不限性别</option>
        </select>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { isEmbeddingProvider, isImageProvider } from '@/shared/data/apiProviders';
import type { APIProvider } from '@/engine/ai/aiService';
import type { Step2ThinkingMode } from '@/app/stores/apiManagementStore';
import type { useApiManager } from '@/app/composables/useApiManager';
import { toast } from '@/shared/utils/toast';

defineOptions({ name: 'GenerationSettingsPanel' });

const props = defineProps<{ manager: ReturnType<typeof useApiManager> }>();
const m = props.manager;

const isChatProvider = (provider?: APIProvider) => !isEmbeddingProvider(provider) && !isImageProvider(provider);
const others = computed(() => m.store.apiConfigs.filter((a) => a.id !== 'default'));
const ownChatOthers = computed(() => others.value.filter((a) => isChatProvider(a.provider)));

/**
 * [流水线] 正文先出、指令后台结算。
 * 存在 localStorage（由 AIBidirectionalSystem.isPipelineSettlementEnabled 读取），
 * 属于「体验开关」而非存档内容，所以不进 settings 存档结构。
 */
function readPipelineFlag(): boolean {
  try {
    return localStorage.getItem('pipelineSettlement') !== 'false';
  } catch {
    return true;
  }
}
const pipelineOn = ref(readPipelineFlag());
const setPipeline = (on: boolean) => {
  pipelineOn.value = on;
  try {
    localStorage.setItem('pipelineSettlement', on ? 'true' : 'false');
  } catch {
    /* 隐私模式下写不了，本次会话内仍然生效 */
  }
  toast.success(on ? '已开启：正文先出，指令后台结算' : '已关闭：等指令结算完才显示正文');
};

/** 第 2 步思考模式（存进 API 设置，跟着存档/导入导出走） */
const setStep2Thinking = (value: string) => {
  const mode = (value === 'low' || value === 'follow' ? value : 'off') as Step2ThinkingMode;
  m.store.updateAIGenerationSettings({ splitStep2Thinking: mode });
  toast.success(
    mode === 'off'
      ? '第 2 步已关闭思考：指令生成会明显变快'
      : mode === 'low'
        ? '第 2 步改用浅思考：更稳，但会慢一些'
        : '第 2 步跟随模型默认（DeepSeek 默认思考全开，最慢）'
  );
};
</script>

<style scoped>
.gen-panel {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.7rem 0.8rem 0.55rem;
  border: 1px solid var(--gm-line);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--cc-inset);
}

.gen-title {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin: 0 0 0.35rem;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--cc-text-2);
}

.gen-title small {
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: var(--cc-text-3);
}

.inline {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex: 0 1 280px;
  min-width: 0;
  max-width: 100%;
  font-size: 14px;
  color: var(--cc-text-2);
}

.gm-field.num {
  width: 70px;
  text-align: center;
}

@media (max-width: 900px) {
  .inline {
    flex-basis: 100%;
  }
}
</style>
