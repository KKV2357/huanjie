<!--
  私密部位额外生图

  和肖像面板分开：
  - 肖像的提示词是「半身像 + 衣着 + 场景」，套到部位特写会把画面拉回全身；
  - 这里按部位单独拼提示词，描述默认从角色身体档案预填，也可以自己改。
-->
<template>
  <section class="ipp">
    <header class="ipp-head">
      <div class="ipp-head-main">
        <h4 class="ipp-title">身体部位</h4>
        <p class="ipp-sub">
          每个部位分「常规形态」和「当前状态」两层。默认只读，点右上角的铅笔编辑；描述留空也能生成。
        </p>
      </div>
      <label class="ipp-style">
        <span>画风</span>
        <select v-model="styleKey">
          <option v-for="option in styleOptions" :key="option.key" :value="option.key">{{ option.label }}</option>
        </select>
      </label>
    </header>

    <p v-if="!parts.length" class="ipp-empty">这个角色还没有可用的性别标记，先在人物档案里补上性别。</p>

    <div v-else class="ipp-grid">
      <article
        v-for="part in parts"
        :key="part"
        class="ipp-card"
        :class="{ 'is-empty': !savedNormal[part].trim() && !savedCurrent[part].trim() }"
      >
        <div class="ipp-shot" :class="`ipp-shot--${part}`">
          <button
            v-if="urls[part]"
            type="button"
            class="ipp-shot-btn"
            :aria-label="`查看${part}图`"
            @click="viewer = urls[part]"
          >
            <img :src="urls[part]" :alt="`${displayName}的${part}`" />
          </button>
          <div v-else class="ipp-placeholder" aria-hidden="true" />

          <button
            v-if="urls[part]"
            type="button"
            class="ipp-remove"
            title="解除这张图（描述保留）"
            aria-label="解除这张图"
            @click.stop="removeImage(part)"
          >
            ×
          </button>
        </div>

        <div class="ipp-meta">
          <div class="ipp-part-head">
            <b class="ipp-name">{{ part }}</b>
            <button
              v-if="!editing[part]"
              type="button"
              class="ipp-edit"
              title="编辑描述"
              :aria-label="`编辑${part}描述`"
              @click="beginEdit(part)"
            >
              <Pencil :size="14" />
            </button>
          </div>

          <template v-if="!editing[part]">
            <div class="ipp-read">
              <div class="ipp-field">
                <span class="ipp-field-label">
                  常规形态
                  <em v-if="autoFilled[part]">正文预填</em>
                </span>
                <p class="ipp-field-text" :class="{ empty: !savedNormal[part].trim() }">
                  {{ savedNormal[part] || '未填写' }}
                </p>
              </div>
              <div class="ipp-field">
                <span class="ipp-field-label">当前状态</span>
                <p class="ipp-field-text" :class="{ empty: !savedCurrent[part].trim() }">
                  {{ savedCurrent[part] || '未填写' }}
                </p>
              </div>
            </div>
            <div class="ipp-actions">
              <button
                type="button"
                class="ipp-btn primary"
                :disabled="running[part]"
                @click="generate(part)"
              >
                {{ running[part] ? '生成中…' : '生成' }}
              </button>
            </div>
          </template>

          <template v-else>
            <div class="ipp-edit-fields">
              <label class="ipp-field">
                <span class="ipp-field-label">常规形态</span>
                <textarea
                  v-model="draftNormal[part]"
                  class="ipp-textarea"
                  rows="3"
                  placeholder="尺寸、形状、颜色、质地等稳定特征"
                />
              </label>
              <label class="ipp-field">
                <span class="ipp-field-label">当前状态</span>
                <textarea
                  v-model="draftCurrent[part]"
                  class="ipp-textarea"
                  rows="2"
                  placeholder="勃起、湿润、红肿等当前反应；留空则只按常规形态生成"
                />
              </label>
              <div class="ipp-edit-actions">
                <button
                  type="button"
                  class="ipp-btn primary"
                  :disabled="saving[part]"
                  @click="saveEdit(part)"
                >
                  {{ saving[part] ? '保存中…' : '保存' }}
                </button>
                <button type="button" class="ipp-btn" :disabled="saving[part]" @click="cancelEdit(part)">
                  取消
                </button>
                <button type="button" class="ipp-btn" :disabled="saving[part]" @click="resetFromSource(part)">
                  按正文补全
                </button>
              </div>
            </div>
          </template>

          <p v-if="errors[part]" class="ipp-error">{{ errors[part] }}</p>
        </div>
      </article>
    </div>

    <p class="ipp-note">图片会存进全局图像库，并随角色存档记住对应关系。仅用于成人向创作。</p>

    <Teleport to="body">
      <div v-if="viewer" class="ipp-viewer" role="dialog" aria-label="查看图片" @click.self="viewer = ''">
        <img :src="viewer" alt="" />
        <button type="button" class="ipp-viewer-close" aria-label="关闭" @click="viewer = ''">×</button>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { Pencil } from 'lucide-vue-next'
import type { IntimatePartKey } from '@/schema/game'
import { PORTRAIT_STYLE_OPTIONS, loadPortraitTemplates, type PortraitStyleKey } from '@/engine/rules/image/imageTemplates'
import type { PortraitTarget } from '@/engine/rules/image/portraitService'
import {
  INTIMATE_PART_ORDER,
  clearPartImage,
  derivePartDescription,
  intimatePartsForGender,
  normalizeIntimateGender,
  readPartPortraitMap,
  readPartTexts,
  resolveIntimateHolder,
  resolvePartImageUrl,
  savePartTexts,
} from '@/engine/rules/image/intimatePortraitService'
import {
  findPartTask,
  retryAttachPartTask,
  startPartPortraitTask,
} from '@/engine/rules/image/imageTaskCenter'

const props = defineProps<{
  target: PortraitTarget
  displayName: string
}>()

const styleOptions = PORTRAIT_STYLE_OPTIONS
const styleKey = ref<PortraitStyleKey>(loadPortraitTemplates().active)
const viewer = ref('')

const savedNormal = reactive<Record<IntimatePartKey, string>>({
  胸部: '',
  小穴: '',
  肉棒: '',
  菊花: '',
})
const savedCurrent = reactive<Record<IntimatePartKey, string>>({
  胸部: '',
  小穴: '',
  肉棒: '',
  菊花: '',
})
const draftNormal = reactive<Record<IntimatePartKey, string>>({
  胸部: '',
  小穴: '',
  肉棒: '',
  菊花: '',
})
const draftCurrent = reactive<Record<IntimatePartKey, string>>({
  胸部: '',
  小穴: '',
  肉棒: '',
  菊花: '',
})
const autoFilled = reactive<Record<IntimatePartKey, boolean>>({
  胸部: false,
  小穴: false,
  肉棒: false,
  菊花: false,
})
const editing = reactive<Record<IntimatePartKey, boolean>>({
  胸部: false,
  小穴: false,
  肉棒: false,
  菊花: false,
})
const saving = reactive<Record<IntimatePartKey, boolean>>({
  胸部: false,
  小穴: false,
  肉棒: false,
  菊花: false,
})
const urls = reactive<Record<IntimatePartKey, string>>({
  胸部: '',
  小穴: '',
  肉棒: '',
  菊花: '',
})
const errors = reactive<Record<IntimatePartKey, string>>({
  胸部: '',
  小穴: '',
  肉棒: '',
  菊花: '',
})

const holder = computed(() => resolveIntimateHolder(props.target))
const gender = computed(() => normalizeIntimateGender(holder.value?.性别))
const parts = computed(() => intimatePartsForGender(gender.value))
function taskOf(part: IntimatePartKey) {
  return findPartTask(props.target, part)
}

const running = computed(() => {
  const out = {} as Record<IntimatePartKey, boolean>
  for (const part of INTIMATE_PART_ORDER) out[part] = taskOf(part)?.status === 'running'
  return out
})

function initData() {
  const stored = readPartPortraitMap(props.target)
  for (const part of INTIMATE_PART_ORDER) {
    const entry = stored[part]
    const hasStored = Boolean(
      entry &&
        (Object.prototype.hasOwnProperty.call(entry, '常规描述') ||
          Object.prototype.hasOwnProperty.call(entry, '当前状态') ||
          Object.prototype.hasOwnProperty.call(entry, '描述')),
    )

    if (hasStored) {
      const texts = readPartTexts(props.target, part)
      savedNormal[part] = texts.常规描述
      savedCurrent[part] = texts.当前状态
      autoFilled[part] = false
    } else {
      savedNormal[part] = derivePartDescription(props.target, part)
      savedCurrent[part] = ''
      autoFilled[part] = Boolean(savedNormal[part])
    }

    draftNormal[part] = savedNormal[part]
    draftCurrent[part] = savedCurrent[part]
    editing[part] = false
    saving[part] = false
    errors[part] = ''

    if (entry?.画风 && PORTRAIT_STYLE_OPTIONS.some((option) => option.key === entry.画风)) {
      styleKey.value = entry.画风 as PortraitStyleKey
    }
  }
}

function beginEdit(part: IntimatePartKey) {
  draftNormal[part] = savedNormal[part]
  draftCurrent[part] = savedCurrent[part]
  errors[part] = ''
  editing[part] = true
}

function cancelEdit(part: IntimatePartKey) {
  editing[part] = false
  errors[part] = ''
}

async function saveEdit(part: IntimatePartKey) {
  if (saving[part]) return
  saving[part] = true
  errors[part] = ''
  try {
    await savePartTexts(props.target, part, draftNormal[part], draftCurrent[part])
    savedNormal[part] = draftNormal[part]
    savedCurrent[part] = draftCurrent[part]
    autoFilled[part] = false
    editing[part] = false
  } catch (error) {
    errors[part] = error instanceof Error ? error.message : String(error)
  } finally {
    saving[part] = false
  }
}

function resetFromSource(part: IntimatePartKey) {
  draftNormal[part] = derivePartDescription(props.target, part)
  draftCurrent[part] = ''
  autoFilled[part] = Boolean(draftNormal[part])
}

async function generate(part: IntimatePartKey) {
  if (editing[part] || saving[part]) return
  errors[part] = ''
  const normal = savedNormal[part].trim()
  const current = savedCurrent[part].trim()
  const detail = [
    normal ? `常规形态：${normal}` : '',
    current ? `当前状态：${current}` : '',
  ]
    .filter(Boolean)
    .join('；')
  try {
    const { promise } = startPartPortraitTask(props.target, props.displayName, part, {
      style: styleKey.value,
      detail,
    })
    const record = await promise
    urls[part] = record.dataUrl
  } catch (error) {
    errors[part] = error instanceof Error ? error.message : String(error)
  }
}

async function loadUrl(part: IntimatePartKey) {
  try {
    const url = await resolvePartImageUrl(props.target, part)
    if (url) urls[part] = url
  } catch (error) {
    console.warn('[部位生图] 读取图片失败', part, error)
  }
}

async function hydratePart(part: IntimatePartKey) {
  const task = taskOf(part)
  // 上次生成完成时角色不在存档里：重新打开面板时补绑一次
  if (task?.status === 'done' && task.attachPending && task.imageId) {
    await retryAttachPartTask(task.id)
  }
  if (task?.status === 'done' && task.dataUrl) urls[part] = task.dataUrl
  await loadUrl(part)
}

function loadAll() {
  for (const part of parts.value) {
    urls[part] = ''
    void hydratePart(part)
  }
}

async function removeImage(part: IntimatePartKey) {
  try {
    await clearPartImage(props.target, part)
    urls[part] = ''
  } catch (error) {
    errors[part] = error instanceof Error ? error.message : String(error)
  }
}

// 后台任务完成时即使面板还开着，也把图换过来
watch(
  () => parts.value.map((part) => taskOf(part)?.imageId || '').join('|'),
  () => {
    for (const part of parts.value) {
      const task = taskOf(part)
      if (task?.status === 'done' && task.dataUrl) urls[part] = task.dataUrl
      if (task?.status === 'done' && task.imageId) void loadUrl(part)
    }
  },
  { immediate: true },
)

watch(
  () => `${props.target.kind}:${props.target.kind === 'npc' ? props.target.name : 'player'}:${props.displayName}`,
  () => {
    initData()
    loadAll()
  },
)

// 性别在别处被改过（女 → 扶他 / 伪娘）时，补上新出现的部位，别让新卡片空着
watch(
  () => parts.value.join('|'),
  () => {
    initData()
    loadAll()
  },
)

onMounted(() => {
  initData()
  loadAll()
})
</script>

<style scoped>
.ipp {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--gm-line, rgba(255, 255, 255, 0.12));
}

.ipp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 0.9rem;
}

.ipp-title {
  margin: 0;
  font-size: 15px;
  letter-spacing: 0.06em;
}

.ipp-sub {
  margin: 0.3rem 0 0;
  max-width: 56ch;
  font-size: 12px;
  line-height: 1.6;
  color: var(--cc-text-3, rgba(230, 228, 220, 0.62));
}

.ipp-style {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-shrink: 0;
  font-size: 12px;
  color: var(--cc-text-3, rgba(230, 228, 220, 0.62));
}

.ipp-style select {
  padding: 0.2rem 0.4rem;
  border: 1px solid var(--cc-border, rgba(255, 255, 255, 0.16));
  border-radius: 6px;
  background: var(--gm-block-2, rgba(18, 20, 24, 0.9));
  color: var(--cc-text, #e8e4d8);
  font-size: 12px;
}

.ipp-empty {
  margin: 0;
  font-size: 13px;
  color: var(--cc-text-3, rgba(230, 228, 220, 0.62));
}

.ipp-grid {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.ipp-card {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  gap: 0.7rem;
  align-items: start;
  min-width: 0;
  padding: 0.55rem;
  border: 1px solid var(--cc-border, rgba(255, 255, 255, 0.12));
  border-radius: 10px;
  background: var(--gm-block-2, rgba(20, 22, 26, 0.72));
}

.ipp-card.is-empty {
  border-style: dashed;
}

.ipp-shot {
  position: relative;
  width: 104px;
  height: 104px;
  overflow: hidden;
  border-radius: 8px;
  background:
    radial-gradient(120% 90% at 30% 15%, rgba(198, 160, 90, 0.14), transparent 60%),
    rgba(10, 11, 14, 0.72);
}

.ipp-shot--胸部,
.ipp-shot--小穴,
.ipp-shot--肉棒,
.ipp-shot--菊花 { aspect-ratio: auto; }

.ipp-shot-btn {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}

.ipp-shot-btn img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ipp-placeholder {
  height: 100%;
}

.ipp-part-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.ipp-name {
  font-size: 14px;
  letter-spacing: 0.08em;
  color: var(--cc-gold, #c6a05a);
}

.ipp-edit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--cc-text-3, rgba(230, 228, 220, 0.62));
  cursor: pointer;
  transition: color 0.18s ease, border-color 0.18s ease;
}

.ipp-edit:hover {
  border-color: color-mix(in srgb, var(--cc-gold, #c6a05a) 45%, transparent);
  color: var(--cc-gold, #c6a05a);
}

.ipp-remove {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 22px;
  height: 22px;
  line-height: 1;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 15px;
  cursor: pointer;
}

.ipp-meta {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
}

.ipp-read {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.ipp-field {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}

.ipp-field-label {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 11px;
  letter-spacing: 0.05em;
  color: var(--cc-text-3, rgba(230, 228, 220, 0.62));
}

.ipp-field-label em {
  padding: 0 0.3rem;
  border: 1px solid color-mix(in srgb, var(--cc-gold, #c6a05a) 40%, transparent);
  border-radius: 3px;
  color: var(--cc-gold, #c6a05a);
  font-size: 10px;
  font-style: normal;
}

.ipp-field-text {
  margin: 0;
  padding: 0.35rem 0.5rem;
  border-left: 2px solid color-mix(in srgb, var(--cc-gold, #c6a05a) 36%, transparent);
  background: rgba(255, 255, 255, 0.025);
  color: var(--cc-text-2, rgba(232, 228, 216, 0.8));
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.ipp-field-text.empty {
  color: var(--cc-text-3, rgba(230, 228, 220, 0.5));
  font-style: italic;
}

.ipp-edit-fields {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.ipp-edit-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.ipp-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 0.45rem 0.55rem;
  border: 1px solid var(--cc-border, rgba(255, 255, 255, 0.14));
  border-radius: 6px;
  background: rgba(8, 9, 12, 0.5);
  color: var(--cc-text, #e8e4d8);
  font-size: 12px;
  line-height: 1.55;
  resize: vertical;
  min-height: 58px;
}

.ipp-textarea:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--cc-gold, #c6a05a) 55%, transparent);
}

.ipp-actions {
  display: flex;
  gap: 0.4rem;
}

.ipp-btn {
  padding: 0.28rem 0.6rem;
  border: 1px solid var(--cc-border, rgba(255, 255, 255, 0.16));
  border-radius: 5px;
  background: transparent;
  color: var(--cc-text-2, rgba(232, 228, 216, 0.8));
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.18s ease, color 0.18s ease;
}

.ipp-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--cc-gold, #c6a05a) 50%, transparent);
  color: var(--cc-gold, #c6a05a);
}

.ipp-btn.primary {
  border-color: color-mix(in srgb, var(--cc-gold, #c6a05a) 55%, transparent);
  color: var(--cc-gold, #c6a05a);
}

.ipp-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.ipp-error {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: #e08a7a;
}

.ipp-note {
  margin: 0.75rem 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--cc-text-3, rgba(230, 228, 220, 0.5));
}

.ipp-viewer {
  position: fixed;
  inset: 0;
  z-index: 3200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem;
  background: rgba(0, 0, 0, 0.78);
  cursor: zoom-out;
}

.ipp-viewer img {
  max-width: min(92vw, 900px);
  max-height: 88vh;
  border-radius: 8px;
  object-fit: contain;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.5);
}

.ipp-viewer-close {
  position: absolute;
  top: 1rem;
  right: 1.2rem;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: 20px;
  cursor: pointer;
}
</style>
