<template>
  <div class="rvp">
    <header class="rvp-head">
      <div>
        <h3 class="rvp-title">提示词链路</h3>
        <p class="rvp-sub">
          一条链路 = 一次真实请求。这里按「层」看每回合到底发了什么：契约、规则、文风、方法、格式、世界、预设、兼容。
          层顺序就是下发顺序，文风层在导入外部预设并开启覆盖时会整层让位，程序契约不会被顶掉。
        </p>
      </div>
      <div class="rvp-actions">
        <button type="button" class="cc-btn small" @click="reload">
          <RefreshCw :size="14" /><span>重新读取</span>
        </button>
        <button type="button" class="cc-btn small" @click="copyText(text)">
          <Copy :size="14" /><span>复制实际请求</span>
        </button>
      </div>
    </header>

    <ul v-if="problems.length" class="rvp-warn">
      <li v-for="p in problems" :key="p">{{ p }}</li>
    </ul>

    <section class="rvp-section">
      <h4 class="rvp-section-title">
        主流程（回合）实际分层
        <span class="rvp-count">{{ sections.length }} 段 · 约 {{ tokenEstimate }} tokens</span>
      </h4>
      <p class="rvp-hint">
        按普通回合预演（含行动选项与世界事件）。下面每段都是从「提示词管理」里读出来的**当前生效版本**，
        包括玩家改过的内容；不是代码里的默认值。
      </p>

      <div class="rvp-layers">
        <div v-for="group in groups" :key="group.layer" class="rvp-layer">
          <div class="rvp-layer-head">
            <span class="rvp-layer-name">{{ group.meta.label }}</span>
            <span class="rvp-layer-hint">{{ group.meta.hint }}</span>
            <span class="rvp-layer-meta">
              {{ group.sections.length }} 段 ·
              {{ group.sections.reduce((n, s) => n + s.content.trim().length, 0) }} 字
            </span>
          </div>
          <ul class="rvp-segs">
            <li v-for="seg in group.sections" :key="seg.id" class="rvp-seg">
              <button type="button" class="rvp-seg-head" @click="toggle(seg.id)">
                <span class="rvp-seg-id">{{ seg.id }}</span>
                <span class="rvp-seg-note">{{ seg.note || '' }}</span>
                <span class="rvp-seg-chars">{{ seg.content.trim().length }} 字</span>
              </button>
              <pre v-if="expanded.includes(seg.id)" class="rvp-pre">{{ seg.content.trim() }}</pre>
            </li>
          </ul>
        </div>
      </div>

      <div v-if="skipped.length" class="rvp-skipped">
        <h5>本次没有下发</h5>
        <ul>
          <li v-for="s in skipped" :key="s.id + s.reason">
            <code>{{ s.id }}</code><span>{{ s.reason }}</span>
          </li>
        </ul>
      </div>
    </section>

    <section class="rvp-section">
      <h4 class="rvp-section-title">全部链路<span class="rvp-count">{{ chains.length }}</span></h4>
      <p class="rvp-hint">
        标着「只读」的链路，实际拼装发生在各自的调用点（分步生成、开局、记忆总结），这里只列出它带了哪些段，
        不在面板里复刻一份会漂移的拼装逻辑。
      </p>
      <ul class="rvp-chains">
        <li v-for="c in chains" :key="c.id" class="rvp-chain">
          <div class="rvp-chain-main">
            <span class="rvp-chain-label">{{ c.label }}</span>
            <span v-if="c.previewOnly" class="rvp-tag">只读</span>
            <span v-if="c.usageType" class="rvp-tag ghost">{{ c.usageType }}</span>
          </div>
          <p class="rvp-chain-desc">{{ c.description }}</p>
          <p class="rvp-chain-keys">
            <span v-for="s in c.sections" :key="s.key" class="rvp-key" :title="s.note || s.when || ''">
              {{ s.key }}<em>{{ layerLabel(s.layer) }}</em>
            </span>
          </p>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Copy, RefreshCw } from 'lucide-vue-next';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useUIStore } from '@/app/stores/uiStore';
import { toast } from '@/shared/utils/toast';
import { buildSystemPromptSections } from '@/engine/prompt/assembly/promptAssembler';
import {
  PROMPT_CHAINS,
  validateChainRegistry,
  type PromptChain,
} from '@/engine/prompt/library/chains';
import {
  PROMPT_LAYERS,
  estimateTokens,
  groupSectionsByLayer,
  type LayeredSection,
  type PromptLayer,
  type SkippedSection,
} from '@/engine/prompt/library/layers';

const store = useGameStateStore();
const ui = useUIStore();

const chains: PromptChain[] = PROMPT_CHAINS;
const sections = ref<LayeredSection[]>([]);
const skipped = ref<SkippedSection[]>([]);
const text = ref('');
const problems = ref<string[]>([]);
const expanded = ref<string[]>([]);

const groups = computed(() => groupSectionsByLayer(sections.value));
const tokenEstimate = computed(() => estimateTokens(text.value));

function layerLabel(layer: PromptLayer): string {
  return PROMPT_LAYERS[layer].label;
}

function toggle(id: string) {
  expanded.value = expanded.value.includes(id)
    ? expanded.value.filter((x) => x !== id)
    : [...expanded.value, id];
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success('已复制');
  } catch {
    toast.error('复制失败');
  }
}

/** 预演用的状态：尽量用当前存档，没有就留空（装配器对空状态有兜底） */
function previewState(): Record<string, unknown> {
  const state = store.$state as unknown as Record<string, unknown>;
  return {
    角色: state.character || {},
    世界: state.worldInfo || {},
    社交: { 关系: state.relationships || {} },
    系统: { 配置: {} },
  };
}

async function reload() {
  problems.value = validateChainRegistry();
  try {
    const built = await buildSystemPromptSections(
      ['actionOptions', 'eventSystem'],
      ui.actionOptionsPrompt,
      previewState(),
    );
    sections.value = built.sections;
    skipped.value = built.skipped;
    text.value = built.text;
  } catch (error) {
    console.error('[提示词链路] 装配失败', error);
    toast.error('读取提示词失败，看控制台');
  }
}

onMounted(reload);
</script>

<style scoped>
.rvp {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  /* 设置页 .cards 是 minmax(340px,1fr) 网格，本面板是直接子项，必须跨列 */
  grid-column: 1 / -1;
}

.rvp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding-bottom: 0.8rem;
  border-bottom: 1px solid var(--gm-line);
}

.rvp-title {
  margin: 0 0 0.25rem;
  font-family: var(--cc-calligraphy);
  font-size: 19px;
  letter-spacing: 0.04em;
  color: var(--cc-text);
}

.rvp-sub {
  margin: 0;
  max-width: 70ch;
  font-size: 12px;
  line-height: 1.65;
  color: var(--cc-text-3);
}

.rvp-actions {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.rvp-warn {
  margin: 0;
  padding: 0.5rem 0.75rem;
  border-radius: 6px;
  background: color-mix(in srgb, #c0392b 12%, transparent);
  color: var(--cc-danger, #d0645a);
  font-size: 12px;
  line-height: 1.6;
  list-style: none;
}

.rvp-section {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.rvp-section-title {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--cc-text);
}

.rvp-count {
  font-size: 11px;
  font-weight: 400;
  color: var(--cc-text-3);
}

.rvp-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.rvp-layers {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.rvp-layer {
  border: 1px solid var(--gm-line);
  border-radius: 8px;
  padding: 0.5rem 0.7rem;
  background: color-mix(in srgb, var(--cc-bg) 60%, transparent);
}

.rvp-layer-head {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.rvp-layer-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--cc-accent, #9db8ff);
}

.rvp-layer-hint {
  flex: 1;
  min-width: 12ch;
  font-size: 11.5px;
  color: var(--cc-text-3);
}

.rvp-layer-meta {
  font-size: 11px;
  color: var(--cc-text-3);
  font-variant-numeric: tabular-nums;
}

.rvp-segs {
  margin: 0.4rem 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.rvp-seg-head {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  width: 100%;
  padding: 0.2rem 0.3rem;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font-size: 12px;
}

.rvp-seg-head:hover {
  background: color-mix(in srgb, var(--cc-accent, #9db8ff) 10%, transparent);
}

.rvp-seg-id {
  font-family: var(--cc-mono, ui-monospace, monospace);
  color: var(--cc-text-2, #a9b2c3);
}

.rvp-seg-note {
  flex: 1;
  color: var(--cc-text-3);
  font-size: 11.5px;
}

.rvp-seg-chars {
  color: var(--cc-text-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.rvp-pre {
  margin: 0.2rem 0 0.5rem;
  padding: 0.5rem 0.6rem;
  max-height: 260px;
  overflow: auto;
  border-radius: 6px;
  background: color-mix(in srgb, #000 22%, transparent);
  color: var(--cc-text-2, #a9b2c3);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.rvp-skipped h5 {
  margin: 0 0 0.3rem;
  font-size: 12px;
  color: var(--cc-text-2, #a9b2c3);
}

.rvp-skipped ul {
  margin: 0;
  padding-left: 1rem;
  font-size: 11.5px;
  color: var(--cc-text-3);
  line-height: 1.7;
}

.rvp-skipped code {
  margin-right: 0.4rem;
  color: var(--cc-text-2, #a9b2c3);
}

.rvp-chains {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.rvp-chain {
  border: 1px solid var(--gm-line);
  border-radius: 8px;
  padding: 0.5rem 0.7rem;
}

.rvp-chain-main {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.rvp-chain-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--cc-text);
}

.rvp-tag {
  padding: 0 0.3rem;
  border-radius: 3px;
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--cc-bg);
  background: var(--cc-accent, #9db8ff);
}

.rvp-tag.ghost {
  color: var(--cc-text-3);
  background: transparent;
  border: 1px solid var(--gm-line);
}

.rvp-chain-desc {
  margin: 0.25rem 0 0.35rem;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.rvp-chain-keys {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}

.rvp-key {
  display: inline-flex;
  align-items: baseline;
  gap: 0.25rem;
  padding: 0.05rem 0.35rem;
  border: 1px solid var(--gm-line);
  border-radius: 4px;
  font-size: 11px;
  font-family: var(--cc-mono, ui-monospace, monospace);
  color: var(--cc-text-2, #a9b2c3);
}

.rvp-key em {
  font-style: normal;
  font-family: inherit;
  font-size: 10px;
  color: var(--cc-text-3);
}
</style>
