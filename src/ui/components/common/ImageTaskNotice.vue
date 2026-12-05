<!--
  后台生图提示：右下角的小弹窗。

  - 正在跑的任务显示成一条带转圈的窄卡，告诉用户「已经转到后台」；
  - 跑完的任务弹出结果卡：缩略图 + 角色名 + 画风，可以直接点「查看」跳回肖像面板。

  挂在 App.vue 上，所以离开肖像面板、切到正文都不会丢提示。
-->
<template>
  <Teleport to="body">
    <div v-if="items.length" class="itask-stack" role="region" aria-label="后台生图">
      <TransitionGroup name="itask">
        <div v-for="task in items" :key="task.id" class="itask-card" :class="`is-${task.status}`">
          <!-- 生成中 -->
          <template v-if="task.status === 'running'">
            <span class="itask-icon"><Loader2 :size="16" class="itask-spin" /></span>
            <div class="itask-body">
              <p class="itask-title">{{ taskLabel(task) }}生成中</p>
              <p class="itask-sub">{{ task.displayName }} · 已转到后台，可继续其它操作</p>
            </div>
          </template>

          <!-- 完成 -->
          <template v-else-if="task.status === 'done'">
            <img v-if="task.dataUrl" class="itask-thumb" :class="{ 'is-part': task.kind === 'part', 'is-scene': task.kind === 'scene' }" :src="task.dataUrl" alt="" />
            <div class="itask-body">
              <p class="itask-title">{{ taskLabel(task) }}生成完成</p>
              <p class="itask-sub">{{ task.displayName }}{{ task.kind === 'part' ? ` · ${task.part}` : ` · ${task.styleLabel}` }}</p>
              <p v-if="task.attachPending" class="itask-warn">图片已存入图像库，角色下次打开时自动挂上</p>
              <div class="itask-actions">
                <button type="button" class="itask-link" @click="locate(task)">查看</button>
                <button type="button" class="itask-link ghost" @click="close(task.id)">关闭</button>
              </div>
            </div>
          </template>

          <!-- 失败 -->
          <template v-else>
            <span class="itask-icon danger"><TriangleAlert :size="16" /></span>
            <div class="itask-body">
              <p class="itask-title">{{ taskLabel(task) }}生成失败</p>
              <p class="itask-sub">{{ task.displayName }}：{{ task.error || '未知错误' }}</p>
              <div class="itask-actions">
                <button type="button" class="itask-link ghost" @click="close(task.id)">关闭</button>
              </div>
            </div>
          </template>

          <button
            v-if="task.status === 'running'"
            type="button"
            class="itask-dismiss"
            aria-label="收起提示"
            @click="close(task.id)"
          >
            <X :size="13" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Loader2, TriangleAlert, X } from 'lucide-vue-next';
import { toast } from '@/shared/utils/toast';
import {
  acknowledgeImageTask,
  dismissImageTask,
  pendingImageNotices,
  retryAttachPartTask,
  retryAttachSceneTask,
  runningImageTasks,
  type ImageTask,
} from '@/engine/rules/image/imageTaskCenter';

const taskLabel = (task: ImageTask) =>
  task.kind === 'scene' ? '正文插图' : task.kind === 'part' ? `${task.part || '部位'}` : '肖像';

const router = useRouter();
const route = useRoute();

/** 正在跑的最多显示两条，避免堆一屏 */
const items = computed(() => [...runningImageTasks.value.slice(-2), ...pendingImageNotices.value]);

// 完成卡不点也不会永远挂着：30 秒后自动收起；失败卡和生成中的卡都留着，等用户处理
const AUTO_HIDE_MS = 30_000;
const timers = new Map<string, number>();
const clearTimer = (id: string) => {
  const timer = timers.get(id);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timers.delete(id);
  }
};

watch(
  items,
  (list) => {
    const alive = new Set(list.map((task) => task.id));
    for (const id of [...timers.keys()]) {
      if (!alive.has(id)) clearTimer(id);
    }
    for (const task of list) {
      if (task.status !== 'done' || timers.has(task.id)) continue;
      timers.set(task.id, window.setTimeout(() => {
        timers.delete(task.id);
        acknowledgeImageTask(task.id);
      }, AUTO_HIDE_MS));
    }
  },
  { immediate: true, deep: false },
);

onBeforeUnmount(() => {
  for (const id of [...timers.keys()]) clearTimer(id);
});

const close = (id: string) => {
  clearTimer(id);
  dismissImageTask(id);
};

/** 点「查看」跳回生图面板；不在游戏里就只收起提示 */
const locate = async (task: ImageTask) => {
  // 部位图可能因为当时角色不在存档而没回绑；跳转前先补一次，别把任务删了导致再也挂不上
  if (task.kind === 'part' && task.attachPending) {
    const attached = await retryAttachPartTask(task.id);
    if (!attached) {
      toast.info('图片已存入图像库；进入对应存档后打开生图面板会自动挂上');
      return;
    }
  }
  if (task.kind === 'scene' && task.attachPending) {
    const attached = await retryAttachSceneTask(task.id);
    if (!attached) {
      toast.info('插图已存入图像库；进入对应存档后会自动挂回那一回合');
      return;
    }
  }
  if (task.kind === 'scene') {
    close(task.id);
    toast.info('插图已挂到对应回合');
    return;
  }
  close(task.id);
  if (!route.path.startsWith('/game')) {
    toast.info(task.kind === 'part' ? '图片已存进图像库，进入存档后即可看到' : '肖像已存进图像库，进入存档后即可看到');
    return;
  }
  const query = task.target.kind === 'npc'
    ? { npc: task.target.name, tab: task.kind === 'part' ? 'private' : 'splendor' }
    : { portrait: 'player' };
  void router.push({ name: 'Npcs', query });
};
</script>

<style scoped>
.itask-stack {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 19900; /* 略低于顶部 toast，避免互相遮挡 */
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  max-width: min(360px, calc(100vw - 24px));
  pointer-events: none;
}

.itask-card {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 0.7rem;
  width: 100%;
  padding: 0.7rem 0.8rem;
  box-sizing: border-box;
  border: 1px solid var(--cc-shell-border);
  border-radius: 10px;
  background:
    linear-gradient(90deg, rgba(var(--cc-gold-rgb, 198, 160, 90), 0.12) 0%, transparent 55%),
    var(--cc-shell-bg);
  color: var(--cc-text);
  box-shadow: 0 14px 34px -16px rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  pointer-events: auto;
}

.itask-card.is-error {
  background: var(--cc-shell-bg);
  border-color: color-mix(in srgb, var(--cc-danger) 45%, var(--cc-shell-border));
}

.itask-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  color: var(--cc-gold);
  background: color-mix(in srgb, var(--cc-gold) 14%, transparent);
}

.itask-icon.danger {
  color: var(--cc-danger);
  background: color-mix(in srgb, var(--cc-danger) 14%, transparent);
}

.itask-spin {
  animation: itask-spin 1s linear infinite;
}

.itask-thumb {
  flex-shrink: 0;
  width: 52px;
  height: 78px;
  object-fit: cover;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-inset);
}

.itask-thumb.is-part {
  width: 52px;
  height: 52px;
}

.itask-thumb.is-scene {
  width: 78px;
  height: 52px;
}

.itask-body {
  min-width: 0;
  flex: 1;
}

.itask-title {
  margin: 0;
  font-size: 13px;
  letter-spacing: 0.06em;
  color: var(--cc-text);
}

.itask-sub {
  margin: 0.18rem 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--cc-text-3);
  word-break: break-word;
}

.itask-warn {
  margin: 0.2rem 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--cc-warning);
}

.itask-actions {
  display: flex;
  gap: 0.4rem;
  margin-top: 0.45rem;
}

.itask-link {
  padding: 0.18rem 0.6rem;
  border: 1px solid color-mix(in srgb, var(--cc-gold) 45%, transparent);
  border-radius: 999px;
  background: transparent;
  color: var(--cc-gold);
  font-size: 12px;
  letter-spacing: 0.06em;
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;
}

.itask-link:hover {
  background: color-mix(in srgb, var(--cc-gold) 14%, transparent);
}

.itask-link.ghost {
  border-color: var(--cc-border);
  color: var(--cc-text-3);
}

.itask-link.ghost:hover {
  color: var(--cc-text);
  background: color-mix(in srgb, var(--cc-text) 8%, transparent);
}

.itask-dismiss {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--cc-text-3);
  cursor: pointer;
}

.itask-dismiss:hover {
  color: var(--cc-text);
  background: color-mix(in srgb, var(--cc-text) 10%, transparent);
}

@keyframes itask-spin {
  to { transform: rotate(360deg); }
}

.itask-enter-active,
.itask-leave-active {
  transition: opacity 0.24s ease, transform 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.2);
}

.itask-enter-from,
.itask-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.97);
}

.itask-move {
  transition: transform 0.26s ease;
}

@media (prefers-reduced-motion: reduce) {
  .itask-spin { animation: none; }
}

@media (max-width: 480px) {
  .itask-stack {
    right: 10px;
    bottom: max(10px, env(safe-area-inset-bottom));
    left: 10px;
    max-width: none;
    align-items: stretch;
  }
}
</style>
