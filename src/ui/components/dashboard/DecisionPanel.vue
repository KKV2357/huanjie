<template>
  <div class="dm-panel" :class="{ open }">
    <!-- 收起时只留这一行摘要：状态 / 模型 / 密钥 / 两个子开关 -->
    <header
      class="dm-head"
      role="button"
      tabindex="0"
      :aria-expanded="open"
      :title="open ? '收起设置' : '展开设置'"
      @click="open = !open"
      @keydown.enter.prevent="open = !open"
      @keydown.space.prevent="open = !open"
    >
      <div class="dm-title">
        <BrainCircuit :size="16" />
        <h3 v-if="!embedded">决策模型 · Jev</h3>
        <span class="dm-badge" :class="{ on: cfg.enabled }">{{ cfg.enabled ? '已启用' : '已关闭' }}</span>
        <span class="dm-sum mono">{{ cfg.model || DEFAULT_DECISION_MODEL }}</span>
        <span class="dm-sum" :class="{ bad: !hasKey }">{{ hasKey ? '密钥已配置' : '未填密钥' }}</span>
        <span class="dm-sum dim">门控{{ cfg.gateEnabled ? '开' : '关' }} · 质检{{ cfg.qualityEnabled ? '开' : '关' }}</span>
      </div>
      <div class="dm-actions" @click.stop>
        <button v-if="open" type="button" class="cc-btn small" :disabled="testing" @click="runTest">
          <Loader2 v-if="testing" :size="14" class="dm-spin" /><Plug v-else :size="14" />
          <span>测试连接</span>
        </button>
        <button v-if="closable" type="button" class="cc-btn small ghost" @click="emit('close')">关闭</button>
        <button type="button" class="dm-chev" :aria-label="open ? '收起' : '展开'" @click="open = !open">
          <ChevronDown :size="16" class="dm-chev-icon" :class="{ up: open }" />
        </button>
      </div>
    </header>

    <div v-if="open" class="dm-body">
      <p class="dm-hint">
        Jev 是 TypeSafe 的「System One」决策模型，经 OpenRouter 的 Decisions API 调用。它不输出任何文本，只回答结构化问题并给出概率，因此仅用于<b>门控</b>和<b>质检</b>，不参与叙事。调用失败时静默跳过，不影响正常游玩。
      </p>

      <p v-if="autoOff" class="dm-hint dm-hint-warn">
        <b>已被自动关闭</b><span v-if="autoOffAt">（{{ autoOffAt }}）</span>：{{ autoOff.reason }}。
        排查后重新打开下面的总开关即可恢复；只要接口正常，它就会一直保持开启，不会自己关。
      </p>

      <section class="dm-card">
        <div class="dm-row">
          <label class="dm-switch-label">
            <span class="dm-switch-name">总开关</span>
            <span class="dm-switch-desc">关闭后，所有判定直接采用默认分支</span>
          </label>
          <label class="gm-switch">
            <input type="checkbox" v-model="cfg.enabled" @change="persist" /><span></span>
          </label>
        </div>

        <div class="dm-field">
          <label>接口地址</label>
          <input v-model="cfg.endpoint" class="cc-input" :placeholder="DEFAULT_DECISION_ENDPOINT" @change="persist" />
          <span class="dm-field-hint">
            TeamoRouter 填写 <code>https://api.teamorouter.com</code>（填写至域名即可，系统会自动补全
            <code>/v1/systemone</code>）；OpenRouter 填写
            <code>https://openrouter.ai/api/alpha/decisions</code>。
          </span>
        </div>

        <div class="dm-field">
          <label>API 密钥</label>
          <input
            v-model="cfg.apiKey"
            class="cc-input"
            type="password"
            placeholder="sk-teamo-..."
            autocomplete="off"
            @change="persist"
          />
        </div>

        <div class="dm-field">
          <label>模型 ID</label>
          <input v-model="cfg.model" class="cc-input" :placeholder="DEFAULT_DECISION_MODEL" @change="persist" />
          <span class="dm-field-hint">
            TeamoRouter 填写 <code>jev-1.14.0</code> 或 <code>jev-1.13.0</code>；OpenRouter 填写 <code>typesafe/jev-1.13</code>。
          </span>
        </div>

        <div class="dm-field">
          <label>请求超时 <b>{{ (cfg.timeoutMs / 1000).toFixed(0) }}s</b></label>
          <input v-model.number="cfg.timeoutMs" type="range" min="5000" max="30000" step="1000" @change="persist" />
          <span class="dm-field-hint">
            单次决策请求的等待上限。首轮请求常遇冷启动，设置过短会被误判为失败；失败时仅采用保守分支，不会阻塞游戏。
          </span>
        </div>

        <p v-if="testResult" class="dm-test" :class="{ bad: testResult.startsWith('✗') }">{{ testResult }}</p>
      </section>

      <section class="dm-card">
        <h4 class="dm-card-title">检索门控</h4>
        <div class="dm-row">
          <label class="dm-switch-label">
            <span class="dm-switch-name">启用</span>
            <span class="dm-switch-desc">先判断本回合是否需要检索历史，无需检索时跳过向量检索</span>
          </label>
          <label class="gm-switch">
            <input type="checkbox" v-model="cfg.gateEnabled" @change="persist" /><span></span>
          </label>
        </div>
        <div class="dm-field">
          <label>检索阈值 <b>{{ cfg.gateThreshold.toFixed(2) }}</b></label>
          <input v-model.number="cfg.gateThreshold" type="range" min="0.3" max="0.95" step="0.05" @change="persist" />
          <span class="dm-field-hint">判定「是否需要检索」的概率不低于这个值时才去检索。调低检索更勤（更稳），调高更省额度</span>
        </div>
      </section>

      <section class="dm-card">
        <h4 class="dm-card-title">输出质检</h4>
        <div class="dm-row">
          <label class="dm-switch-label">
            <span class="dm-switch-name">启用</span>
            <span class="dm-switch-desc">正文生成后检查格式损坏与人物出戏，命中后重新生成一次</span>
          </label>
          <label class="gm-switch">
            <input type="checkbox" v-model="cfg.qualityEnabled" @change="persist" /><span></span>
          </label>
        </div>
        <div class="dm-field">
          <label>判定阈值 <b>{{ cfg.qualityThreshold.toFixed(2) }}</b></label>
          <input v-model.number="cfg.qualityThreshold" type="range" min="0.5" max="0.95" step="0.05" @change="persist" />
          <span class="dm-field-hint">问题概率不低于该值时判定为异常。数值调高则判定更宽松</span>
        </div>
      </section>

      <section class="dm-card">
        <div class="dm-row">
          <h4 class="dm-card-title" style="margin: 0">调用日志（{{ logs.length }}）</h4>
          <div class="dm-actions">
            <button type="button" class="cc-btn small ghost" @click="showLogs = !showLogs">
              {{ showLogs ? '收起' : '展开' }}
            </button>
            <button type="button" class="cc-btn small danger" :disabled="!logs.length" @click="clearLogs">
              <Trash2 :size="13" /><span>清空</span>
            </button>
          </div>
        </div>
        <div v-if="showLogs" class="dm-logs">
          <p v-if="!logs.length" class="dm-empty">还没有调用记录</p>
          <div v-for="(l, i) in logs" :key="i" class="dm-log" :class="{ bad: !l.ok }">
            <span class="dm-log-time">{{ l.at.slice(11, 19) }}</span>
            <span class="dm-log-kind">{{ l.kind }}</span>
            <span class="dm-log-latency">{{ l.latencyMs }}ms</span>
            <span class="dm-log-body">{{ l.ok ? formatAnswers(l) : l.error }}</span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed } from 'vue'
import { BrainCircuit, Plug, Trash2, Loader2, ChevronDown } from 'lucide-vue-next'
import { toast } from '@/shared/utils/toast'
import {
  loadDecisionConfig,
  saveDecisionConfig,
  testDecision,
  loadDecisionLog,
  clearDecisionLog,
  loadAutoDisabledInfo,
  clearAutoDisabledInfo,
  DEFAULT_DECISION_MODEL,
  DEFAULT_DECISION_ENDPOINT,
  type AutoDisabledInfo,
  type DecisionConfig,
  type DecisionLogItem
} from '@/platform/native/decisionService'

// embedded：被放进「设置区块」里时（区块已有自己的标题），不再重复渲染标题
const props = withDefaults(defineProps<{ closable?: boolean; embedded?: boolean }>(), {
  closable: false,
  embedded: false
})
const emit = defineEmits<{ close: [] }>()

const cfg = reactive<DecisionConfig>(loadDecisionConfig())
const testing = ref(false)
const testResult = ref('')
const logs = ref<DecisionLogItem[]>(loadDecisionLog())
const showLogs = ref(false)
// 作为弹窗（用户主动点击打开）时默认展开；作为页面区块时默认收起，与「其他 API」一致折叠
const open = ref(props.closable)

const hasKey = computed(() => !!cfg.apiKey.trim())

// 「失效自动关闭」留下的标记：让用户知道这次不是自己关的，以及为什么关
const autoOff = ref<AutoDisabledInfo | null>(loadAutoDisabledInfo())
const autoOffAt = computed(() => {
  const raw = autoOff.value?.at
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
})

const persist = () => {
  saveDecisionConfig({ ...cfg })
  // 用户主动打开 = 想继续用，清掉上次自动关闭的标记与失败计数
  if (cfg.enabled) {
    clearAutoDisabledInfo()
    autoOff.value = null
  }
  toast.success('决策模型配置已保存')
}

const runTest = async () => {
  if (!cfg.apiKey.trim()) {
    toast.warning('先填写 OpenRouter API Key')
    return
  }
  testing.value = true
  testResult.value = ''
  try {
    const r = await testDecision()
    if (r.ok) {
      testResult.value = `✓ 连接正常，${r.latencyMs}ms · ${r.raw || ''}`
      toast.success(`Jev 连接正常（${r.latencyMs}ms）`)
    } else {
      testResult.value = `✗ ${r.error || '未知错误'}`
      toast.error('连接失败：' + (r.error || '未知错误'))
    }
    logs.value = loadDecisionLog()
  } finally {
    testing.value = false
  }
}

const clearLogs = () => {
  clearDecisionLog()
  logs.value = []
  toast.success('日志已清空')
}

const formatAnswers = (l: DecisionLogItem): string => {
  return Object.entries(l.answers)
    .map(([k, v]) => {
      const val = typeof v.value === 'number' ? v.value.toFixed(2) : v.value
      return `${k}=${val}${v.confidence != null ? `(${v.confidence.toFixed(2)})` : ''}`
    })
    .join('  ')
}
</script>

<style scoped>
/* 整个面板就是一个可折叠卡片：收起时只有一行摘要 */
.dm-panel {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  border: 1px solid rgba(128, 128, 128, 0.22);
  border-radius: 10px;
  background: rgba(128, 128, 128, 0.05);
  padding: 0.6rem 0.8rem;
  color: var(--cc-text, #e8eaed);
}

.dm-panel.open {
  padding: 0.85rem 1rem 1.1rem;
}

.dm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  cursor: pointer;
  border-radius: 8px;
  margin: -0.15rem;
  padding: 0.15rem;
  transition: background 0.15s ease;
}

.dm-head:hover {
  background: rgba(128, 128, 128, 0.08);
}

.dm-head:focus-visible {
  outline: 2px solid rgba(var(--cc-gold-rgb, 124, 140, 255), 0.6);
  outline-offset: 2px;
}

.dm-title {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
  min-width: 0;
}

.dm-title h3 {
  margin: 0;
  font-size: 0.92rem;
  font-weight: 600;
  white-space: nowrap;
}

.dm-badge {
  font-size: 0.72rem;
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 128, 0.4);
  color: var(--cc-text-3, #8a8f98);
  white-space: nowrap;
}

.dm-badge.on {
  border-color: rgba(37, 106, 103, 0.6);
  color: #2f9e93;
}

/* 收起时的一行摘要 */
.dm-sum {
  font-size: 0.74rem;
  color: var(--cc-text-3, #8a8f98);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 12rem;
}

.dm-sum.mono {
  font-family: var(--cc-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}

.dm-sum.dim {
  opacity: 0.85;
}

.dm-sum.bad {
  color: #ff9a94;
}

.dm-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.dm-chev {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid rgba(128, 128, 128, 0.3);
  border-radius: 7px;
  background: transparent;
  color: var(--cc-text-3, #8a8f98);
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.dm-chev:hover {
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.6);
  color: var(--cc-text, #e8eaed);
}

.dm-chev-icon {
  transition: transform 0.2s ease;
}

.dm-chev-icon.up {
  transform: rotate(180deg);
}

.dm-body {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.dm-hint {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.75;
  color: var(--cc-text-3, #8a8f98);
}

.dm-hint b {
  color: var(--cc-text-2, #b8bcc4);
}

/* 自动关闭提示：比普通说明更显眼，但不用红色吓人（功能是「降级」不是「坏了」） */
.dm-hint-warn {
  margin-top: 0.55rem;
  padding: 0.55rem 0.7rem;
  border-radius: 8px;
  border-left: 3px solid #d4a04a;
  background: rgba(212, 160, 74, 0.1);
  color: var(--cc-text-2, #b8bcc4);
  word-break: break-word;
}

.dm-hint-warn b {
  color: #d4a04a;
}

.dm-card {
  border: 1px solid rgba(128, 128, 128, 0.22);
  border-radius: 10px;
  padding: 0.8rem 0.9rem;
  background: rgba(128, 128, 128, 0.05);
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.dm-card-title {
  margin: 0;
  font-size: 0.88rem;
  font-weight: 600;
}

.dm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.dm-switch-label {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.dm-switch-name {
  font-size: 0.88rem;
}

.dm-switch-desc {
  font-size: 0.76rem;
  color: var(--cc-text-3, #8a8f98);
  line-height: 1.5;
}

.dm-field {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.dm-field label {
  font-size: 0.8rem;
  color: var(--cc-text-2, #b8bcc4);
}

.dm-field label b {
  color: #2f9e93;
}

.dm-field input[type='range'] {
  width: 100%;
  accent-color: #2f7774;
}

.dm-field-hint {
  font-size: 0.74rem;
  color: var(--cc-text-3, #8a8f98);
  line-height: 1.6;
}

.dm-field-hint code {
  padding: 0.05rem 0.28rem;
  border-radius: 4px;
  background: rgba(128, 128, 128, 0.16);
  font-size: 0.92em;
  word-break: break-all;
}

.dm-test {
  margin: 0;
  font-size: 0.78rem;
  color: #2f9e93;
  word-break: break-all;
}

.dm-test.bad {
  color: #ff7b72;
}

.dm-logs {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  max-height: 16rem;
  overflow-y: auto;
}

.dm-log {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  font-size: 0.75rem;
  padding: 0.3rem 0.45rem;
  border-radius: 6px;
  background: rgba(128, 128, 128, 0.08);
  color: var(--cc-text-2, #b8bcc4);
}

.dm-log.bad {
  background: rgba(255, 123, 114, 0.1);
  color: #ff9a94;
}

.dm-log-time {
  color: var(--cc-text-3, #8a8f98);
  font-variant-numeric: tabular-nums;
}

.dm-log-kind {
  padding: 0 0.3rem;
  border-radius: 4px;
  background: rgba(124, 140, 255, 0.16);
  color: #9aa5ff;
}

.dm-log-latency {
  color: var(--cc-text-3, #8a8f98);
  font-variant-numeric: tabular-nums;
}

.dm-log-body {
  flex: 1;
  word-break: break-all;
}

.dm-empty {
  margin: 0;
  font-size: 0.8rem;
  color: var(--cc-text-3, #8a8f98);
}

.dm-spin {
  animation: dm-rotate 1s linear infinite;
}

@keyframes dm-rotate {
  to {
    transform: rotate(360deg);
  }
}
</style>
