<template>
  <!-- 挂到 body：顶栏 `.top-bar` 自带 z-index 30 的层叠上下文，
       弹窗留在里面就算写了 z-index 1200 也会被侧栏压住 -->
  <Teleport to="body">
    <div v-if="open" class="gte-overlay" @click.self="$emit('close')">
      <div class="gte-card" role="dialog" aria-modal="true">
        <header class="gte-head">
          <h3>
            <Clock :size="16" />
            <span>{{ title || '调整时间' }}</span>
          </h3>
          <button type="button" class="gte-close" :title="'关闭'" @click="$emit('close')">
            <X :size="18" />
          </button>
        </header>

        <p v-if="hint" class="gte-hint">{{ hint }}</p>

        <div class="gte-fields">
          <label class="gte-field">
            <span>年</span>
            <input v-model.number="draft.年" type="number" min="1" step="1" @keydown.enter.prevent="confirm" />
          </label>
          <label class="gte-field">
            <span>月</span>
            <input v-model.number="draft.月" type="number" min="1" max="12" step="1" @keydown.enter.prevent="confirm" />
          </label>
          <label class="gte-field">
            <span>日</span>
            <input v-model.number="draft.日" type="number" min="1" max="30" step="1" @keydown.enter.prevent="confirm" />
          </label>
          <label class="gte-field">
            <span>时</span>
            <input v-model.number="draft.小时" type="number" min="0" max="23" step="1" @keydown.enter.prevent="confirm" />
          </label>
          <label class="gte-field">
            <span>分</span>
            <input v-model.number="draft.分钟" type="number" min="0" max="59" step="1" @keydown.enter.prevent="confirm" />
          </label>
        </div>

        <div class="gte-quick">
          <button type="button" @click="shift(-1440)">-1 天</button>
          <button type="button" @click="shift(-60)">-1 时辰</button>
          <button type="button" @click="shift(60)">+1 时辰</button>
          <button type="button" @click="shift(1440)">+1 天</button>
        </div>

        <!-- 预览：越界（如 22:90、2 月 31 日）会在这里变成进位后的真实时间，
             免得保存完才发现日期被搬到了别处 -->
        <p class="gte-preview">
          保存后：<b>{{ preview || '—' }}</b>
        </p>

        <footer class="gte-actions">
          <button type="button" class="gte-btn" @click="$emit('close')">取消</button>
          <button type="button" class="gte-btn primary" @click="confirm">{{ confirmText || '保存' }}</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 时间调整弹窗。
 *
 * 两个入口共用：顶栏的「世界时间」改的是 `元数据.时间`；回合印记那行改的是
 * 「这一回合发生的时间」，除了时间本身还要顺带改正文前缀与记忆前缀。
 * 所以这里只负责「编出五个数并返回合法时间」，改哪里由调用方决定。
 *
 * 越界一律走 utils/gameClock 的进位（22:90 → 次日 0:30），预览里直接能看到结果，
 * 不做静默夹断 —— 静默夹断正是以前「时间不准」的来源。
 */
import { reactive, computed, watch, onBeforeUnmount } from 'vue';
import { Clock, X } from 'lucide-vue-next';
import type { GameTime } from '@/schema/game';
import { addGameTime, formatGameTimeLabel, settleGameTime } from '@/engine/rules/world/gameClock';

const props = defineProps<{
  open: boolean;
  time: GameTime | null;
  title?: string;
  hint?: string;
  confirmText?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', value: GameTime): void;
}>();

const draft = reactive<GameTime>({ 年: 1, 月: 1, 日: 1, 小时: 0, 分钟: 0 });

/** Esc 关闭：弹窗被 Teleport 到 body，不靠冒泡，直接听 window */
const onEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape') emit('close');
};

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      window.addEventListener('keydown', onEsc);
      const base = settleGameTime(props.time);
      draft.年 = base.年;
      draft.月 = base.月;
      draft.日 = base.日;
      draft.小时 = base.小时;
      draft.分钟 = base.分钟;
      return;
    }
    window.removeEventListener('keydown', onEsc);
  },
  { immediate: true },
);

onBeforeUnmount(() => window.removeEventListener('keydown', onEsc));

const preview = computed(() => formatGameTimeLabel(draft));

const shift = (minutes: number) => {
  const next = addGameTime(draft, minutes);
  draft.年 = next.年;
  draft.月 = next.月;
  draft.日 = next.日;
  draft.小时 = next.小时;
  draft.分钟 = next.分钟;
};

const confirm = () => {
  emit('confirm', settleGameTime(draft));
};
</script>

<style scoped>
.gte-overlay {
  position: fixed;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.42);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
  backdrop-filter: blur(3px);
}

.gte-card {
  width: 92%;
  max-width: 430px;
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 14px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22);
  animation: gte-in 0.2s ease-out;
}

@keyframes gte-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.gte-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.7rem 1rem;
  border-bottom: 1px solid var(--color-border);
}

.gte-head h3 {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--color-text);
}

.gte-close {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--color-text-secondary);
  padding: 0.2rem;
  border-radius: 50%;
  display: inline-flex;
}
.gte-close:hover {
  background-color: var(--color-surface-hover);
  color: var(--color-text);
}

.gte-hint {
  margin: 0;
  padding: 0.6rem 1rem 0;
  font-size: 0.78rem;
  line-height: 1.55;
  color: var(--color-text-secondary);
}

.gte-fields {
  display: grid;
  grid-template-columns: 1.4fr 1fr 1fr 1fr 1fr;
  gap: 0.45rem;
  padding: 0.8rem 1rem 0.4rem;
}

.gte-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.72rem;
  color: var(--color-text-secondary);
}

.gte-field input {
  width: 100%;
  box-sizing: border-box;
  padding: 0.4rem 0.45rem;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background-color: var(--color-surface-light, transparent);
  color: var(--color-text);
  font-size: 0.9rem;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.gte-field input:focus {
  outline: none;
  border-color: var(--cc-accent);
}

.gte-quick {
  display: flex;
  gap: 0.4rem;
  padding: 0.2rem 1rem 0;
  flex-wrap: wrap;
}

.gte-quick button {
  flex: 1;
  min-width: 4.2rem;
  padding: 0.3rem 0.4rem;
  font-size: 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}
.gte-quick button:hover {
  border-color: var(--cc-accent);
  color: var(--cc-accent);
}

.gte-preview {
  margin: 0.55rem 1rem 0;
  font-size: 0.8rem;
  color: var(--color-text-secondary);
}
.gte-preview b {
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}

.gte-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  padding: 0.85rem 1rem;
}

.gte-btn {
  padding: 0.4rem 0.95rem;
  font-size: 0.84rem;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
}
.gte-btn:hover {
  background-color: var(--color-surface-hover);
}
.gte-btn.primary {
  border-color: var(--cc-accent);
  background-color: var(--cc-accent);
  color: #fff;
}
.gte-btn.primary:hover {
  filter: brightness(1.06);
}
</style>
