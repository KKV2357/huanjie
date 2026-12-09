<template>
  <div class="portrait-panel">
    <div class="pp-frame" :class="{ empty: !dataUrl, busy: loading }">
      <img v-if="dataUrl" :src="dataUrl" :alt="`${displayName} 的肖像`" />
      <div v-else class="pp-placeholder">
        <UserRound :size="34" />
        <p>尚未设置肖像</p>
      </div>
      <div v-if="loading" class="pp-mask"><Loader2 :size="22" class="cc-spin" /></div>
    </div>

    <div class="pp-side">
      <label class="pp-field">
        <span class="pp-lab">生图描述（${portrait_prompt}，最高优先级）</span>
        <textarea v-model="detail" class="cc-input pp-detail" rows="4" placeholder="描述这个人物的长相、衣着、气质；留空则只用角色资料生成"></textarea>
        <em class="pp-tip">会自动拼上「生图管理 → 生图模板」里这套模板的风格段与主体段。</em>
      </label>

      <div class="pp-styles" role="radiogroup" aria-label="生图模板">
        <button
          v-for="t in templateList"
          :key="t.id"
          type="button"
          role="radio"
          :aria-checked="t.id === templateId"
          class="pp-style"
          :class="{ active: t.id === templateId }"
          :title="`${t.genreLabel} · 模板可在「生图管理 → 生图模板」里管理`"
          :disabled="generating"
          @click="pickStyle(t.id)"
        >
          {{ t.name }}
        </button>
      </div>

      <div class="pp-actions">
        <button type="button" class="cc-btn small" :disabled="generating" @click="onGenerate">
          <Loader2 v-if="generating" :size="14" class="cc-spin" />
          <Sparkles v-else :size="14" />
          <span>{{ generating ? '生成中…（后台）' : `AI 生成（${currentStyleLabel}）` }}</span>
        </button>
        <button type="button" class="cc-btn small" :disabled="generating" @click="openPicker">
          <Images :size="14" /><span>从图库选择</span>
        </button>
        <button type="button" class="cc-btn small" :disabled="generating" @click="fileInput?.click()">
          <Upload :size="14" /><span>导入本地图片</span>
        </button>
        <button type="button" class="cc-btn small danger" :disabled="generating || !getPortraitId(holder)" @click="onClear">
          <Trash2 :size="14" /><span>解除肖像</span>
        </button>
      </div>

      <p v-if="generating" class="pp-tip pp-bg-tip">
        已经转到后台生成，可以先离开这一页；出图后会右下角弹出提示。
      </p>
      <p class="pp-tip">肖像只保存图片编号，图片本体统一存放在「生图管理 → 图像库」，删除角色不会连带删图。</p>
    </div>

    <input ref="fileInput" type="file" accept="image/*" class="pp-file" @change="onImport" />

    <Teleport to="body">
      <div v-if="pickerOpen" class="pp-modal" role="dialog" aria-label="从图像库选择肖像" @click.self="pickerOpen = false">
        <div class="pp-modal-box">
          <header class="pp-modal-head">
            <div>
              <h4>从图像库选择</h4>
              <p>为「{{ displayName }}」挑一张已有图片，选中的图片会复制一份作为肖像。</p>
            </div>
            <button type="button" class="cc-icon-btn" aria-label="关闭" @click="pickerOpen = false"><X :size="16" /></button>
          </header>

          <div class="pp-modal-body">
            <p v-if="pickerLoading" class="pp-empty-text">读取图像库…</p>
            <p v-else-if="!pickerAll.length" class="pp-empty-text">图像库里还没有图片，先去生成几张吧。</p>
            <div v-else class="pp-grid">
              <button
                v-for="img in pickerAll"
                :key="img.id"
                type="button"
                class="pp-cell"
                :title="img.characterName || img.prompt || ''"
                @click="onPick(img)"
              >
                <img :src="img.dataUrl" alt="" loading="lazy" />
                <span v-if="img.characterName" class="pp-cell-kind">{{ img.characterName }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Images, Loader2, Sparkles, Trash2, Upload, UserRound, X } from 'lucide-vue-next';
import { toast } from '@/shared/utils/toast';
import { confirmDialog } from '@/app/composables/useDialog';
import { listLibraryImages, type LibraryImage } from '@/engine/rules/image/imageLibrary';
import {
  loadPortraitTemplates,
  templateOptions,
} from '@/engine/rules/image/imageTemplates';
import {
  bindPortraitFromLibrary, clearPortraitFor, describeCharacter, getPortraitId,
  importPortraitFor, resolveHolder, resolvePortraitDataUrl, type PortraitTarget,
} from '@/engine/rules/image/portraitService';
import {
  findPortraitTask, retryAttachPortraitTask, startPortraitTask,
} from '@/engine/rules/image/imageTaskCenter';

const props = defineProps<{
  target: PortraitTarget;
  displayName: string;
}>();

const emit = defineEmits<{ (e: 'change', dataUrl: string): void }>();

const templateSet = loadPortraitTemplates();
const templateList = templateOptions(templateSet);
// 默认跟随「生图模板」里启用的那套，可以在面板上临时换
// 记住本次会话内选过的模板：生成后面板会重新挂载，避免回落到默认
let lastPickedTemplate: string | null = null;
const templateId = ref<string>(lastPickedTemplate || templateSet.activeId);
watch(templateId, (value) => {
  lastPickedTemplate = value;
});
const pickStyle = (id: string) => {
  templateId.value = id;
};
const currentStyleLabel = computed(
  () => templateList.find((t) => t.id === templateId.value)?.name || '延续人物形象',
);
const holder = computed(() => resolveHolder(props.target));
const dataUrl = ref('');
const detail = ref('');
const loading = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);

/**
 * 生成状态不再由本组件持有：任务在 imageTaskCenter 里跑，
 * 面板只是订阅者，所以卸载再回来仍能看到「生成中」。
 */
const portraitTask = computed(() => findPortraitTask(props.target));
const generating = computed(() => portraitTask.value?.status === 'running');

const resetDetail = () => {
  detail.value = describeCharacter(holder.value);
};

let seq = 0;
const refresh = async () => {
  const mine = ++seq;
  loading.value = true;
  try {
    const url = await resolvePortraitDataUrl(holder.value);
    if (mine === seq) dataUrl.value = url;
  } finally {
    if (mine === seq) loading.value = false;
  }
};

watch(
  () => [props.target.kind, (props.target as any).name, getPortraitId(holder.value)].join('|'),
  () => {
    resetDetail();
    void refresh();
  },
);

onMounted(() => {
  resetDetail();
  void refresh();
});

// ─── AI 生成（后台执行，完成由全局小窗提示）───
const onGenerate = () => {
  if (generating.value) return;
  const { promise } = startPortraitTask(props.target, props.displayName, {
    style: templateId.value,
    detail: detail.value,
  });
  // 失败的 rejection 由任务中心的 error 状态交给小窗展示，这里只兜住未捕获告警
  void promise.catch(() => {});
};

/** 任务结束（或回到本页时任务早已结束）→ 把图接到面板上 */
const syncTaskResult = async () => {
  const task = portraitTask.value;
  if (!task || task.status !== 'done' || !task.dataUrl) return;
  const currentId = getPortraitId(holder.value);
  if (currentId) {
    // 用户可能已经手动换过肖像，只有仍是这张才覆盖显示
    if (currentId !== task.imageId) return;
  } else if (!task.attachPending) {
    // 肖像被解除了（或本来就没绑上），不要凭空又把图显示出来
    return;
  }
  if (task.attachPending && task.imageId) {
    const attached = await retryAttachPortraitTask(task.id);
    if (!attached) return;
  }
  dataUrl.value = task.dataUrl;
  emit('change', task.dataUrl);
};

watch(
  () => [portraitTask.value?.id, portraitTask.value?.status].join('|'),
  () => void syncTaskResult(),
  { immediate: true },
);

// ─── 导入本地图片 ───
const onImport = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast.error('请选择图片文件');
    return;
  }
  try {
    const record = await importPortraitFor(props.target, file);
    dataUrl.value = record.dataUrl;
    emit('change', record.dataUrl);
    toast.success('肖像已导入');
  } catch (e) {
    toast.error(`导入失败：${e instanceof Error ? e.message : String(e)}`);
  }
};

// ─── 解除 ───
const onClear = async () => {
  const ok = await confirmDialog({
    title: '解除肖像',
    message: `解除「${props.displayName}」的肖像？图片仍保留在图像库里，之后可以重新选择。`,
    confirmText: '解除',
    danger: true,
  });
  if (!ok) return;
  try {
    await clearPortraitFor(props.target);
    dataUrl.value = '';
    emit('change', '');
    toast.success('已解除肖像');
  } catch (e) {
    toast.error(`操作失败：${e instanceof Error ? e.message : String(e)}`);
  }
};

// ─── 从图库选择 ───
const pickerOpen = ref(false);
const pickerLoading = ref(false);
const pickerAll = ref<LibraryImage[]>([]);

const openPicker = async () => {
  pickerOpen.value = true;
  pickerLoading.value = true;
  try {
    pickerAll.value = await listLibraryImages();
  } catch (e) {
    toast.error(`读取图像库失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    pickerLoading.value = false;
  }
};

const onPick = async (img: LibraryImage) => {
  try {
    await bindPortraitFromLibrary(props.target, img.id);
    dataUrl.value = img.dataUrl;
    emit('change', img.dataUrl);
    pickerOpen.value = false;
    toast.success('肖像已更换');
  } catch (e) {
    toast.error(`设置失败：${e instanceof Error ? e.message : String(e)}`);
  }
};

const onEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && pickerOpen.value) pickerOpen.value = false;
};
onMounted(() => window.addEventListener('keydown', onEsc));
onBeforeUnmount(() => window.removeEventListener('keydown', onEsc));

defineExpose({ refresh });
</script>

<style scoped>
.portrait-panel {
  display: grid;
  grid-template-columns: minmax(160px, 252px) minmax(0, 1fr);
  gap: 1.1rem;
  align-items: start;
}

.pp-frame {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid var(--cc-border);
  border-radius: 10px;
  background: var(--cc-inset);
  aspect-ratio: 2 / 3;
}

.pp-frame img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.pp-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  color: var(--cc-text-3);
}

.pp-placeholder p {
  margin: 0;
  font-size: 13px;
  letter-spacing: 0.1em;
}

.pp-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.25);
  color: #fff;
}

.pp-side {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.pp-field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.pp-lab {
  font-size: 13px;
  letter-spacing: 0.08em;
  color: var(--cc-text-2);
}

.pp-detail {
  width: 100%;
  min-height: 96px;
  padding: 0.55rem 0.7rem;
  font-size: 14px;
  line-height: 1.7;
  resize: vertical;
}

.pp-tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.pp-bg-tip {
  color: var(--cc-gold);
}

.pp-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.pp-actions .cc-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.pp-styles {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.pp-style {
  padding: 0.3rem 0.85rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: transparent;
  color: var(--cc-text-2);
  font-size: 0.82rem;
  letter-spacing: 0.08em;
  cursor: pointer;
  transition: color 0.18s ease, border-color 0.18s ease, background 0.18s ease;
}

.pp-style:hover:not(:disabled) {
  color: var(--cc-gold);
  border-color: color-mix(in srgb, var(--cc-gold) 45%, transparent);
}

.pp-style.active {
  border-color: var(--cc-gold);
  color: var(--cc-gold);
  background: color-mix(in srgb, var(--cc-gold) 12%, transparent);
}

.pp-style:disabled {
  opacity: 0.55;
  cursor: default;
}

.pp-file {
  display: none;
}

/* ---------- 图库选择 ---------- */
.pp-modal {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  background: rgba(0, 0, 0, 0.55);
}

.pp-modal-box {
  display: flex;
  flex-direction: column;
  width: min(880px, 100%);
  max-height: 82vh;
  overflow: hidden;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--gm-block);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
}

.pp-modal-head {
  display: flex;
  align-items: flex-start;
  gap: 1rem;
  padding: 1rem 1.1rem 0.6rem;
}

.pp-modal-head h4 {
  margin: 0;
  font-size: 16px;
  letter-spacing: 0.06em;
}

.pp-modal-head p {
  margin: 0.3rem 0 0;
  font-size: 12px;
  color: var(--cc-text-3);
}

.pp-modal-head .cc-icon-btn {
  margin-left: auto;
}

.pp-modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.2rem 1.1rem 1.1rem;
}

.pp-empty-text {
  margin: 1.5rem 0;
  text-align: center;
  font-size: 13px;
  color: var(--cc-text-3);
}

.pp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 0.6rem;
}

.pp-cell {
  position: relative;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--cc-inset);
  cursor: pointer;
  aspect-ratio: 2 / 3;
}

.pp-cell img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.pp-cell:hover {
  border-color: var(--cc-gold);
}

.pp-cell-kind {
  position: absolute;
  left: 4px;
  bottom: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 11px;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
}

@media (max-width: 768px) {
  .portrait-panel {
    grid-template-columns: minmax(0, 1fr);
  }

  .pp-frame {
    max-width: 200px;
    margin: 0 auto;
  }
}
</style>
