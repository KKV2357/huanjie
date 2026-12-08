<template>
  <div class="assistant-page">
    <header class="head">
      <div class="head-main">
        <h2 class="title"><Bot :size="18" /><span>数据助手</span></h2>
        <p class="sub">用一句话改存档：角色、属性、功法、记忆、背包、关系都行。助手只会提出改动，勾选确认后才真正写进存档。</p>
      </div>
      <div class="chan">
        <span class="chan-label">当前渠道</span>
        <span class="chan-value" :class="{ off: !ready }">{{ channel }}</span>
        <button type="button" class="btn btn-ghost btn-sm" @click="goApi">
          <Settings2 :size="14" /><span>配置</span>
        </button>
      </div>
    </header>

    <p v-if="!ready" class="warn">
      还没给助手配上 API。到「API 管理 → 数据助手」里指一个渠道就能用（可单独用便宜的模型，不占主流程额度）。
      <button type="button" class="link" @click="goApi">去配置</button>
    </p>

    <div ref="threadEl" class="thread">
      <div v-if="!turns.length" class="empty">
        <p class="empty-title">说一句要改什么</p>
        <ul class="empty-list">
          <li @click="fill('把气血和灵力都回满')">把气血和灵力都回满</li>
          <li @click="fill('删掉短期记忆里最后三条')">删掉短期记忆里最后三条</li>
          <li @click="fill('把长春功的层数改成第三层')">把长春功的层数改成第三层</li>
          <li @click="fill('给王心语的好感加 20')">给王心语的好感加 20</li>
        </ul>
      </div>

      <div v-for="(turn, index) in turns" :key="index" class="msg" :class="turn.role">
        <div v-if="turn.content" class="bubble">{{ turn.content }}</div>

        <div v-if="turn.changes && turn.changes.length" class="ops" :class="{ applied: turn.applied }">
          <div class="ops-head">
            <span>准备改动 {{ turn.changes.length }} 处</span>
            <span v-if="turn.rejected" class="ops-rejected">另有 {{ turn.rejected }} 处被拦下</span>
          </div>
          <label v-for="(change, ci) in turn.changes" :key="ci" class="op-row" :class="{ off: !change.picked, done: turn.applied }">
            <input v-model="change.picked" type="checkbox" :disabled="turn.applied" />
            <span class="op-desc">{{ describe(change) }}</span>
            <span class="op-vals">
              <span class="op-before">{{ preview(change.before) }}</span>
              <span class="op-arrow">→</span>
              <span class="op-after">{{ preview(change.after) }}</span>
            </span>
          </label>
          <p v-if="!turn.applied" class="ops-note">勾选的都是这次要落库的；应用前会再过一遍校验，有一条不过就整批不动。</p>
          <div class="ops-foot">
            <span v-if="turn.errors && turn.errors.length" class="ops-error">{{ turn.errors[0] }}</span>
            <button
              v-if="!turn.applied"
              type="button"
              class="btn btn-yes btn-sm"
              :disabled="!pickedCount(turn) || applying"
              @click="apply(turn)"
            >
              <Wrench :size="14" /><span>应用 {{ pickedCount(turn) }} 处改动</span>
            </button>
            <span v-else class="ops-done">已应用</span>
          </div>
        </div>
      </div>

      <div v-if="busy" class="msg assistant"><div class="bubble typing">正在翻存档…</div></div>
    </div>

    <footer class="composer">
      <textarea
        v-model="draft"
        class="input"
        rows="2"
        placeholder="例如：把长春功改成第三层，再删掉短期记忆最后两条"
        :disabled="busy"
        @keydown.enter.exact.prevent="send"
      />
      <button type="button" class="btn btn-yes send" :disabled="busy || !draft.trim()" @click="send">
        <Send :size="15" /><span>发送</span>
      </button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Bot, Send, Settings2, Wrench } from 'lucide-vue-next';
import { toast } from '@/shared/utils/toast';
import {
  assistantChannelLabel,
  isAssistantReady,
  requestAssistant,
  type AssistantTurn,
} from '@/engine/assistant/assistantAI';
import { describeAssistantOp, previewValue, type AssistantChange, type AssistantOp } from '@/engine/assistant/assistantOps';
import { applyAssistantToStore, readAssistantSave } from '@/engine/assistant/assistantBridge';

const router = useRouter();

interface Turn extends AssistantTurn {
  changes?: Array<AssistantChange & { picked: boolean }>;
  /** 与 changes 同序的原始操作，应用时原样回传（change 里没有 push 的值） */
  ops?: AssistantOp[];
  rejected?: number;
  errors?: string[];
  applied?: boolean;
}

const turns = ref<Turn[]>([]);
const draft = ref('');
const busy = ref(false);
const applying = ref(false);
const threadEl = ref<HTMLElement | null>(null);
const channel = ref('未配置');
const ready = ref(false);

onMounted(() => {
  refreshChannel();
});

function refreshChannel() {
  ready.value = isAssistantReady();
  channel.value = assistantChannelLabel();
}

const goApi = () => router.push('/game/api-management');

function fill(text: string) {
  draft.value = text;
}

const describe = (change: AssistantChange) => describeAssistantOp(change);
const preview = (value: unknown) => previewValue(value);
const pickedCount = (turn: Turn) => (turn.changes || []).filter((c) => c.picked).length;

async function scrollToBottom() {
  await nextTick();
  const el = threadEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}

function historyForApi(): AssistantTurn[] {
  return turns.value
    .filter((t) => t.content && (t.role === 'user' || t.role === 'assistant'))
    .map((t) => ({ role: t.role, content: t.content }));
}

async function send() {
  const text = draft.value.trim();
  if (!text || busy.value) return;

  if (!readAssistantSave()) {
    toast.error('还没有进行中的存档，助手只能改正在玩的这一档');
    return;
  }
  if (!isAssistantReady()) {
    toast.error('还没给助手配置 API');
    goApi();
    return;
  }

  const history = historyForApi();
  turns.value.push({ role: 'user', content: text });
  draft.value = '';
  busy.value = true;
  await scrollToBottom();

  try {
    const result = await requestAssistant({ history, userText: text });
    turns.value.push({
      role: 'assistant',
      content: result.reply,
      changes: result.ops.map((op) => ({
        op: op.op,
        path: op.path,
        note: op.note,
        before: undefined,
        after: op.op === 'del' ? undefined : op.value,
        picked: true,
      })),
      ops: result.ops,
      rejected: result.rejected,
      errors: result.errors,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '助手调用失败';
    turns.value.push({ role: 'assistant', content: `出了点问题：${message}` });
  } finally {
    busy.value = false;
    refreshChannel();
    await scrollToBottom();
  }
}

async function apply(turn: Turn) {
  if (applying.value || !turn.changes || !turn.ops) return;
  const pickedOps = turn.ops.filter((_, index) => turn.changes?.[index]?.picked);
  if (!pickedOps.length) return;

  applying.value = true;
  try {
    const outcome = await applyAssistantToStore(pickedOps);
    if (!outcome.ok) {
      turn.errors = outcome.errors;
      toast.error(outcome.errors[0] || '没有应用成功');
      return;
    }
    // 用落地后真实的前后值回填，让玩家看到的就是存进去的
    turn.changes = outcome.changes.map((change) => ({ ...change, picked: true }));
    turn.applied = true;
    turn.errors = [];
    toast.success(`已写入 ${outcome.changes.length} 处改动`);
  } catch (error) {
    turn.errors = [error instanceof Error ? error.message : '应用失败'];
    toast.error(turn.errors[0]);
  } finally {
    applying.value = false;
    await scrollToBottom();
  }
}
</script>

<style scoped>
.assistant-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 1.1rem 1.3rem 1rem;
  gap: 0.8rem;
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.title {
  margin: 0 0 0.3rem;
  font-size: 18px;
  letter-spacing: 0.16em;
  color: var(--cc-gold);
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.sub {
  margin: 0;
  max-width: 640px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--cc-text-3);
}

.chan {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 12px;
  color: var(--cc-text-3);
}

.chan-label {
  letter-spacing: 0.1em;
}

.chan-value {
  padding: 0.15rem 0.5rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.28);
  border-radius: 4px;
  color: var(--cc-text-2);
}

.chan-value.off {
  border-color: rgba(201, 106, 90, 0.5);
  color: #c96a5a;
}

.warn {
  margin: 0;
  padding: 0.55rem 0.8rem;
  border-left: 3px solid rgba(var(--cc-gold-rgb), 0.6);
  border-radius: 0 6px 6px 0;
  background: rgba(var(--cc-gold-rgb), 0.06);
  font-size: 13px;
  line-height: 1.8;
  color: var(--cc-text-2);
}

.link {
  border: none;
  background: none;
  padding: 0 0.2rem;
  color: var(--cc-gold);
  cursor: pointer;
  text-decoration: underline;
  font-size: 13px;
}

.thread {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  padding-right: 0.3rem;
}

.empty {
  margin: auto;
  text-align: center;
  color: var(--cc-text-3);
}

.empty-title {
  margin: 0 0 0.6rem;
  font-size: 14px;
  letter-spacing: 0.1em;
}

.empty-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  font-size: 13px;
}

.empty-list li {
  padding: 0.35rem 0.7rem;
  border: 1px dashed rgba(var(--cc-gold-rgb), 0.3);
  border-radius: 6px;
  cursor: pointer;
  transition: border-color 0.2s ease, color 0.2s ease;
}

.empty-list li:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.65);
  color: var(--cc-text);
}

.msg {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  max-width: 82%;
}

.msg.user {
  align-self: flex-end;
  align-items: flex-end;
}

.msg.assistant {
  align-self: flex-start;
}

.bubble {
  padding: 0.55rem 0.85rem;
  border-radius: 8px;
  font-size: 14px;
  line-height: 1.85;
  white-space: pre-wrap;
  word-break: break-word;
}

.msg.user .bubble {
  background: rgba(var(--cc-gold-rgb), 0.14);
  border: 1px solid rgba(var(--cc-gold-rgb), 0.28);
  color: var(--cc-text);
}

.msg.assistant .bubble {
  background: var(--gm-block, rgba(var(--cc-gold-rgb), 0.05));
  border: 1px solid var(--cc-border);
  color: var(--cc-text-2);
}

.bubble.typing {
  color: var(--cc-text-3);
  font-style: italic;
}

.ops {
  width: 100%;
  border: 1px solid var(--cc-border);
  border-left: 3px solid rgba(var(--cc-gold-rgb), 0.6);
  border-radius: 0 6px 6px 0;
  background: var(--gm-block, rgba(var(--cc-gold-rgb), 0.04));
  padding: 0.6rem 0.75rem;
}

.ops.applied {
  border-left-color: rgba(90, 160, 120, 0.7);
}

.ops-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.45rem;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--cc-text-3);
}

.ops-rejected {
  color: #c96a5a;
}

.op-row {
  display: grid;
  grid-template-columns: auto minmax(120px, 1fr) minmax(0, 1.4fr);
  align-items: center;
  gap: 0.5rem;
  padding: 0.28rem 0;
  font-size: 13px;
  cursor: pointer;
}

.op-row.off {
  opacity: 0.42;
}

.op-row.done {
  cursor: default;
}

.op-desc {
  color: var(--cc-text);
}

.op-vals {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 12px;
  color: var(--cc-text-3);
  overflow: hidden;
}

.op-before {
  text-decoration: line-through;
  opacity: 0.7;
}

.op-arrow {
  color: var(--cc-gold);
}

.op-after {
  color: var(--cc-text-2);
}

.ops-note {
  margin: 0.35rem 0 0.5rem;
  font-size: 12px;
  line-height: 1.7;
  color: var(--cc-text-3);
}

.ops-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.6rem;
}

.ops-error {
  margin-right: auto;
  font-size: 12px;
  color: #c96a5a;
}

.ops-done {
  font-size: 12px;
  color: #5aa078;
  letter-spacing: 0.1em;
}

.composer {
  display: flex;
  align-items: flex-end;
  gap: 0.6rem;
  border-top: 1px solid var(--cc-border);
  padding-top: 0.7rem;
}

.input {
  flex: 1;
  resize: none;
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--gm-block, rgba(0, 0, 0, 0.02));
  color: var(--cc-text);
  font-size: 14px;
  line-height: 1.7;
  font-family: inherit;
}

.input:focus {
  outline: none;
  border-color: rgba(var(--cc-gold-rgb), 0.6);
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.45rem 0.9rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.4);
  border-radius: 6px;
  background: transparent;
  color: var(--cc-text);
  font-size: 13px;
  letter-spacing: 0.08em;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease, opacity 0.2s ease;
}

.btn:hover:not(:disabled) {
  background: rgba(var(--cc-gold-rgb), 0.12);
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-ghost {
  border-color: var(--cc-border);
  color: var(--cc-text-2);
}

.btn-yes {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
  color: var(--cc-gold);
}

.btn-sm {
  padding: 0.28rem 0.6rem;
  font-size: 12px;
}

.send {
  height: 100%;
  min-height: 44px;
}
</style>
