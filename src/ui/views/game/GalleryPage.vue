<template>
  <div class="image-hub">
    <PageTabs v-model="tab" :tabs="tabs" label="生图管理分类">
      <span class="hub-summary">肖像 {{ kindCounts.portrait }} · 正文 {{ kindCounts.scene }} 张 · {{ imageApis.filter(a => a.enabled).length }} 条生图渠道已启用</span>
    </PageTabs>

    <!-- ================= 一、生图 API ================= -->
    <section v-if="tab === 'api'" class="pane">
      <p class="hint">
        在这里新增生图渠道，并为肖像 / 正文两类分别指派。两类共用同一套模板（见「生图模板」，可存多套并切换）；对话模型仍到「API 管理」配置。
        未启用任何渠道时，人物肖像无法生成。
      </p>

      <div class="usage-board">
        <h4 class="usage-title">用途分配 <small>每类可单独开关并指定一条渠道；画风统一由「生图模板」控制</small></h4>
        <div v-for="f in imageFunctions" :key="f.type" class="usage-row">
          <div class="usage-info">
            <b>{{ f.title }}</b><small>{{ f.hint }}</small>
            <p>{{ f.desc }}</p>
          </div>
          <div class="inline">
            <label class="gm-switch" :title="`启用${f.title}`">
              <input type="checkbox" :checked="store.isFunctionEnabled(f.type)" :aria-label="`启用${f.title}`" @change="setImageEnabled(f.type, ($event.target as HTMLInputElement).checked, $event)" />
              <span></span>
            </label>
            <select v-if="store.isFunctionEnabled(f.type)" class="cc-input usage-select" :value="m.assignmentOf(f.type)" @change="m.assign(f.type, ($event.target as HTMLSelectElement).value)">
              <option value="default">未选择生图渠道（自动挑选）</option>
              <option v-for="api in imageChoices" :key="api.id" :value="api.id" :disabled="!api.enabled">{{ m.displayName(api) }}{{ api.enabled ? '' : '（未启用）' }}</option>
            </select>
          </div>
        </div>
      </div>

      <div class="api-grid">
        <article v-for="api in imageApis" :key="api.id" class="api-card" :class="{ off: !api.enabled }">
          <header class="api-head">
            <div class="api-title">
              <h4>{{ api.name || '未命名渠道' }}</h4>
              <p class="api-sub">{{ providerName(api.provider) }} · {{ api.model || '未设置模型' }}</p>
            </div>
            <label class="gm-switch" :title="api.enabled ? '已启用' : '已停用'">
              <input type="checkbox" :checked="api.enabled" @change="store.toggleAPI(api.id)" />
              <span></span>
            </label>
          </header>
          <dl class="api-kv">
            <dt>尺寸</dt><dd>{{ api.imageWidth || 1024 }} × {{ api.imageHeight || 1024 }}</dd>
            <dt>质量</dt><dd>{{ api.imageQuality || 'auto' }}</dd>
            <dt>超时</dt><dd>{{ api.imageTimeout ? api.imageTimeout + ' 秒' : '默认' }}</dd>
            <dt>RPM</dt><dd>{{ api.imageRpm ? api.imageRpm + ' 次/分' : '不限' }}</dd>
          </dl>
          <footer class="api-ops">
            <button type="button" class="cc-btn small" @click="openEdit(api)">编辑</button>
            <button type="button" class="cc-btn small danger" @click="removeApi(api)">删除</button>
          </footer>
        </article>

        <button type="button" class="api-add" @click="openCreate">
          <Plus :size="18" />
          <span>新增生图渠道</span>
        </button>
      </div>

      <ApiEditorModal
        :open="editorOpen"
        :initial="editorInitial"
        mode="image"
        :fetch-models="fetchApiModels"
        :save="saveApi"
        :test="testApi"
        @close="editorOpen = false"
      />
    </section>

    <!-- ================= 二、生图模板 ================= -->
    <section v-else-if="tab === 'template'" class="pane">
      <p class="hint">
        生图模板可以存任意多套。一套 = 名称 + 风格类别 + 两段提示词：<b>风格段</b>决定世界观、服饰与场景，<b>主体段</b>决定画质、面容、构图与光影。
        肖像、隐私特写、正文插图都跟随「当前启用」的那套，也可以在生成面板上临时换一套。
        正文插图只取风格段，所以同一个人在同一套模板下，正文图与肖像的衣饰、城市场景是一套东西，不会各画各的。
        主体段里的 <code>${变量}</code> 会在出图时自动替换成角色资料，留空则整句跳过。
      </p>

      <div class="tpl-toolbar">
        <div class="tpl-picks">
          <button
            v-for="t in templateList"
            :key="t.id"
            type="button"
            class="tpl-pick"
            :class="{ active: t.id === editingId }"
            @click="selectTemplate(t.id)"
          >
            <span class="tpl-pick-name">{{ t.name }}</span>
            <span class="tpl-pick-meta">
              {{ t.genreLabel }}
              <span v-if="t.id === templates.activeId" class="chip-active">启用</span>
              <span v-else-if="t.builtin" class="chip-builtin">出厂</span>
            </span>
          </button>
        </div>
        <div class="tpl-toolbar-actions">
          <button type="button" class="cc-btn small" @click="addTemplate">
            <Plus :size="13" />
            新增
          </button>
          <button type="button" class="cc-btn small" :disabled="!editing" @click="copyTemplate">
            <Copy :size="13" />
            复制
          </button>
          <button
            type="button"
            class="cc-btn small danger"
            :disabled="!editing || templateList.length <= 1"
            @click="removeTemplate"
          >
            <Trash2 :size="13" />
            删除
          </button>
        </div>
      </div>

      <article v-if="editing" class="tpl-card">
        <header class="tpl-head">
          <div>
            <h4>编辑「{{ editing.name }}」</h4>
            <p class="tpl-desc">风格类别只影响 NAI 渠道的英文标签族；GPT 渠道直接用下面两段中文</p>
          </div>
          <div class="tpl-head-actions">
            <button
              type="button"
              class="cc-btn small"
              :disabled="editing.id === templates.activeId"
              @click="setActive(editing.id)"
            >
              {{ editing.id === templates.activeId ? '当前启用' : '设为当前启用' }}
            </button>
            <button type="button" class="cc-btn small" @click="resetTemplate(editing.id)">
              <RotateCcw :size="13" />
              恢复此模板默认
            </button>
          </div>
        </header>

        <div class="tpl-row">
          <label class="field">
            <span class="lab">模板名称</span>
            <input v-model="editing.name" class="cc-input" placeholder="例如：仙侠 · 我的清冷风" />
          </label>
          <label class="field">
            <span class="lab">风格类别</span>
            <select v-model="editing.genre" class="cc-input">
              <option v-for="option in PORTRAIT_STYLE_OPTIONS" :key="option.key" :value="option.key">
                {{ option.label }}
              </option>
            </select>
            <em class="tip">{{ styleHintOf(editing.genre) }}</em>
          </label>
        </div>

        <label class="field">
          <span class="lab">风格段（世界观 / 服饰 / 场景；正文插图只用这一段）</span>
          <textarea v-model="editing.style" class="cc-input area" rows="10"></textarea>
        </label>

        <label class="field">
          <span class="lab">主体段（画质 / 面容 / 材质 / 构图 / 光影）</span>
          <textarea v-model="editing.body" class="cc-input area tall" rows="16"></textarea>
          <em class="tip vars">
            可用变量：
            <code v-for="v in PORTRAIT_VARIABLES" :key="v.key" :title="v.desc">{{ v.key }}</code>
          </em>
        </label>
      </article>

      <p v-else class="hint">还没有模板，点上面的「新增」建一套。</p>

      <label class="ref-portrait">
        <input v-model="sceneRefPortrait" type="checkbox" />
        <span class="ref-portrait-main">正文插图参考角色肖像（同脸）</span>
        <em class="tip">
          开启后，生成插图时会按名字找出这一回合出场的角色，把他们的肖像当参考图发出去。
          目前只有 NAI 渠道会真的照图保脸（一张图一张脸，最多 4 人）；GPT / ComfyUI 渠道只保留文字锚点。
        </em>
      </label>

      <div class="tpl-foot">
        <button type="button" class="cc-btn primary" :disabled="!templateDirty" @click="saveTemplates">
          保存模板{{ templateDirty ? '（有未保存改动）' : '' }}
        </button>
        <button type="button" class="cc-btn" @click="resetAllTemplates">恢复出厂三套</button>
      </div>
    </section>

    <!-- ================= 三、图像库 ================= -->
    <section v-else class="pane">
      <p class="hint">
        肖像来自人物名录，正文插图在每回合正文落库后自动留档；历史隐私生图已并入正文，不再单独分类。
        采用的与废弃的都留在这里，图片本体保存在本地图像库，不写进存档。
      </p>

      <div class="kind-tabs" role="tablist" aria-label="图像类别">
        <button
          v-for="k in kindFilters"
          :key="k.key"
          type="button"
          role="tab"
          class="kind-tab"
          :class="{ active: kindFilter === k.key }"
          :aria-selected="kindFilter === k.key"
          @click="kindFilter = k.key"
        >
          {{ k.label }} <small>{{ k.count }}</small>
        </button>
      </div>

      <EmptyState v-if="!filteredRows.length" glyph="图" :title="emptyTitle" :desc="emptyDesc" compact />
      <ul v-else class="grid">
        <li v-for="row in filteredRows" :key="row.id" class="card">
          <div class="frame">
            <img :src="row.dataUrl" :alt="row.prompt" loading="lazy" decoding="async" />
            <span class="badge kind">{{ IMAGE_KIND_LABEL[inferImageKind(row)] }}</span>
            <span v-if="row.style" class="badge">{{ styleLabel(row.style) }}</span>
            <button type="button" class="trash" title="删除这张图片" @click="removeImage(row)">
              <Trash2 :size="14" />
            </button>
          </div>
          <p class="prompt">{{ row.characterName || row.prompt }}</p>
          <p class="meta">
            {{ dateText(row.createdAt) }}
            <template v-if="row.source === 'imported'"> · 导入</template>
            <template v-else-if="row.source === 'library'"> · 图库复用</template>
          </p>
          <div class="ops">
            <button type="button" class="cc-btn small" @click="downloadOne(row)">下载</button>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { Copy, Download, Images, Plus, RotateCcw, SlidersHorizontal, Sparkles, Trash2 } from 'lucide-vue-next'
import PageTabs from '@/ui/components/game/PageTabs.vue'
import EmptyState from '@/ui/components/game/EmptyState.vue'
import ApiEditorModal from '@/ui/components/dashboard/ApiEditorModal.vue'
import { usePageActions } from '@/app/composables/usePageActions'
import { useAPIManagementStore, type APIConfig } from '@/app/stores/apiManagementStore'
import { FUNCTION_NAMES, isImageProvider } from '@/shared/data/apiProviders'
import { providerName, useApiManager } from '@/app/composables/useApiManager'
import { enableImageChannel, type ImageUsageType } from '@/platform/native/imageChannel'
import { testImageConnection } from '@/engine/rules/image/imageGenerationService'
import {
  isSceneRefPortraitEnabled,
  setSceneRefPortraitEnabled,
} from '@/engine/rules/image/sceneImageService'
import type { APIProvider } from '@/engine/ai/aiService'
import {
  DEFAULT_PORTRAIT_TEMPLATES,
  PORTRAIT_STYLE_OPTIONS,
  PORTRAIT_VARIABLES,
  defaultTemplateFor,
  loadPortraitTemplates,
  savePortraitTemplates,
  templateOptions,
  type ImagePromptTemplate,
  type PortraitStyleKey,
  type PortraitTemplateSet,
} from '@/engine/rules/image/imageTemplates'
import {
  clearLibraryImages,
  IMAGE_KIND_LABEL,
  inferImageKind,
  listLibraryImages,
  removeLibraryImage,
  type ImageKind,
  type LibraryImage,
} from '@/engine/rules/image/imageLibrary'
import { confirmDialog } from '@/app/composables/useDialog'
import { detachPortraitsByIds } from '@/engine/rules/image/portraitService'
import { toast } from '@/shared/utils/toast'

defineOptions({ name: 'GalleryPage' })

const store = useAPIManagementStore()

// ---------- 分页 ----------
const tab = ref<'api' | 'template' | 'library'>('api')
const libraryCount = ref(0)

const tabs = computed(() => [
  { key: 'api', label: '生图 API', icon: SlidersHorizontal },
  { key: 'template', label: '生图模板', icon: Sparkles },
  { key: 'library', label: '图像库', icon: Images, count: libraryCount.value || null },
])

// ---------- 一、生图 API ----------
const imageApis = computed(() => store.apiConfigs.filter((api) => isImageProvider(api.provider)))

// 共享弹窗：与「API 管理 → 新增 API」同一套表单，这里限定为生图渠道
const editorOpen = ref(false)
const editorInitial = ref<APIConfig | null>(null)
const openCreate = () => { editorInitial.value = null; editorOpen.value = true }
const openEdit = (api: APIConfig) => { editorInitial.value = api; editorOpen.value = true }
const m = useApiManager()
const saveApi = (id: string | null, d: Partial<APIConfig>) => {
  // 复用 API 管理的校验、密钥归一化（去掉误粘的 Bearer）与地址校验；
  // 名称留空时补默认值，避免下拉里出现空 label 的选项。
  const name = String(d.name || '').trim() || '生图渠道'
  m.save(id, { ...d, name })
  toast.success(id ? '生图渠道已更新' : '生图渠道已添加')
}
const fetchApiModels = (d: Partial<APIConfig>) => m.fetchModels(d)
const testApi = async (d: Partial<APIConfig>) => {
  // ComfyUI 默认不校验身份，密钥留空也要能测
  const needKey = d.provider !== 'comfyui'
  if (!String(d.url || '').trim() || (needKey && !String(d.apiKey || '').trim())) {
    throw new Error(needKey ? '请先填写 API 地址和密钥' : '请先填写 ComfyUI 地址')
  }
  const models = await testImageConnection({
    provider: d.provider as APIProvider,
    url: d.url || '',
    apiKey: d.apiKey || '',
    name: d.name || '',
    modelsPath: d.modelsPath,
  })
  return models.length ? `连接正常，可用模型 ${models.length} 个` : '连接正常'
}

const removeApi = async (api: APIConfig) => {
  const ok = await confirmDialog({
    title: '删除生图渠道',
    message: `确定删除「${api.name || api.model || '未命名渠道'}」吗？删除后与它相关的出图会停止。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    store.deleteAPI(api.id)
    if (editorInitial.value?.id === api.id) {
      editorOpen.value = false
      editorInitial.value = null
    }
    toast.success('已删除')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败')
  }
}

const imageFunctions: Array<{ type: ImageUsageType; title: string; hint: string; desc: string }> = [
  { type: 'image_portrait', title: '肖像生图', hint: '主角与 NPC 的人物肖像', desc: '在「人物名录」里点角色右侧的肖像按钮出图；可以离开页面，完成后右下角提示。' },
  { type: 'image_scene', title: '正文生图', hint: '每回合正文的后台插图', desc: '正文落库后在后台出一张场景插图，完成后自动挂回那一回合；默认关闭，按回合计费。' },
]
const imageChoices = computed(() => imageApis.value)
const setImageEnabled = (type: ImageUsageType, on: boolean, ev?: Event) => {
  const label = FUNCTION_NAMES[type]
  if (!on) {
    store.setFunctionEnabled(type, false)
    toast.success(`${label}已关闭`)
    return
  }
  const result = enableImageChannel(type)
  if (result.ok) toast.success(result.message)
  else {
    // 浏览器已把复选框拨到开启，但 store 仍是关闭；拨回去，避免「看着开着其实没开」
    const input = ev?.target as HTMLInputElement | undefined
    if (input) input.checked = store.isFunctionEnabled(type)
    toast.warning(result.message)
  }
}

// ---------- 二、生图模板 ----------
// 模板簿：任意多套，一套 = 名称 + 风格类别 + 风格段 + 主体段
const templates = reactive<PortraitTemplateSet>(loadPortraitTemplates())
const templateSnapshot = ref(JSON.stringify(templates))

const templateDirty = computed(() => JSON.stringify(templates) !== templateSnapshot.value)

// 正文插图「同脸」开关：默认开，关掉就回到纯文字锚点
const sceneRefPortrait = ref(isSceneRefPortraitEnabled())
watch(sceneRefPortrait, (on) => {
  setSceneRefPortraitEnabled(on)
  toast.info(on ? '正文插图会参考出场角色的肖像' : '正文插图改用纯文字锚点')
})
const templateList = computed(() => templateOptions(templates))
/** 正在编辑哪一套（与「当前启用」分开：可以先改别的模板再启用） */
const editingId = ref<string>(templates.activeId)
const editing = computed(
  () => templates.templates.find((t) => t.id === editingId.value) || templates.templates[0] || null,
)

const styleHintOf = (key: PortraitStyleKey) =>
  PORTRAIT_STYLE_OPTIONS.find((option) => option.key === key)?.hint || ''

const selectTemplate = (id: string) => {
  editingId.value = id
}

const nextTemplateId = () => `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

const addTemplate = () => {
  const seed = editing.value
  const tpl: ImagePromptTemplate = {
    id: nextTemplateId(),
    name: `新模板 ${templates.templates.length + 1}`,
    genre: seed?.genre || 'xianxia',
    style: seed?.style || '',
    body: seed?.body || '',
    builtin: false,
  }
  templates.templates.push(tpl)
  editingId.value = tpl.id
  toast.info('已新增一套模板，改好记得点保存')
}

const copyTemplate = () => {
  const seed = editing.value
  if (!seed) return
  const copy: ImagePromptTemplate = {
    ...(JSON.parse(JSON.stringify(seed)) as ImagePromptTemplate),
    id: nextTemplateId(),
    name: `${seed.name} 副本`,
    builtin: false,
  }
  templates.templates.push(copy)
  editingId.value = copy.id
  toast.info('已复制一套模板')
}

const removeTemplate = async () => {
  const target = editing.value
  if (!target || templates.templates.length <= 1) return
  const ok = await confirmDialog({
    title: '删除生图模板',
    message: `确定删除「${target.name}」吗？删除后不能撤回，想找回只能「恢复出厂三套」。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  const index = templates.templates.findIndex((t) => t.id === target.id)
  templates.templates.splice(index, 1)
  if (templates.activeId === target.id) templates.activeId = templates.templates[0]?.id || ''
  editingId.value = templates.templates[Math.min(index, templates.templates.length - 1)]?.id || ''
}

const setActive = (id: string) => {
  templates.activeId = id
  toast.info('已切换当前启用的模板，记得点保存')
}

const resetTemplate = (id: string) => {
  const tpl = templates.templates.find((t) => t.id === id)
  if (!tpl) return
  const def = defaultTemplateFor(tpl)
  tpl.style = def.style
  tpl.body = def.body
  // 出厂模板连名字一起还原；自定义模板保留玩家起的名字
  if (tpl.builtin) tpl.name = def.name
  toast.info(`已恢复「${tpl.name}」的出厂提示词`)
}

const saveTemplates = () => {
  savePortraitTemplates(JSON.parse(JSON.stringify(templates)) as PortraitTemplateSet)
  templateSnapshot.value = JSON.stringify(templates)
  toast.success('生图模板已保存')
}

const resetAllTemplates = () => {
  const fresh = JSON.parse(JSON.stringify(DEFAULT_PORTRAIT_TEMPLATES)) as PortraitTemplateSet
  templates.templates.splice(0, templates.templates.length, ...fresh.templates)
  templates.activeId = fresh.activeId
  editingId.value = fresh.activeId
  toast.info('已恢复出厂三套模板（仙侠 / 古代 / 现代），记得点保存')
}

// ---------- 三、图像库 ----------
const libraryRows = ref<LibraryImage[]>([])
/** 图像库内二级筛选：只分肖像 / 正文两类，默认看全部 */
const kindFilter = ref<ImageKind | 'all'>('all')

const kindCounts = computed(() => {
  const counts: Record<ImageKind, number> = { portrait: 0, scene: 0 }
  for (const row of libraryRows.value) counts[inferImageKind(row)] += 1
  return counts
})

const kindFilters = computed(() => [
  { key: 'all' as const, label: '全部', count: libraryRows.value.length },
  { key: 'portrait' as const, label: '肖像', count: kindCounts.value.portrait },
  { key: 'scene' as const, label: '正文', count: kindCounts.value.scene },
])

const filteredRows = computed(() => kindFilter.value === 'all'
  ? libraryRows.value
  : libraryRows.value.filter((row) => inferImageKind(row) === kindFilter.value))

const emptyTitle = computed(() => kindFilter.value === 'all'
  ? '图像库还没有图片'
  : `${IMAGE_KIND_LABEL[kindFilter.value as ImageKind]}图像还没有图片`)
const emptyDesc = computed(() => {
  if (kindFilter.value === 'portrait') return '到人物名录里给主角或 NPC 生成一张肖像吧'
  if (kindFilter.value === 'scene') return '开启正文生图后，每回合正文落库会自动留一张插图；历史隐私图也已归入这里'
  return '到人物名录或正文回合里生成一张图吧'
})

const styleLabel = (key: string) =>
  PORTRAIT_STYLE_OPTIONS.find((option) => option.key === key)?.label || '肖像'

const refreshCount = () => {
  libraryCount.value = libraryRows.value.length
}

const refreshLibrary = async () => {
  libraryRows.value = await listLibraryImages()
  refreshCount()
}

const removeImage = async (row: LibraryImage) => {
  const ok = await confirmDialog({
    title: '删除图片',
    message: '这张图片会从本地图像库中永久删除；若它正作为某角色的肖像，该角色会回到无肖像状态。确定删除？',
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    await removeLibraryImage(row.id)
    libraryRows.value = libraryRows.value.filter((item) => item.id !== row.id)
    // 顺带清理角色上指向这张图的失效肖像编号
    await detachPortraitsByIds([row.id]).catch((err) => console.warn('[图像库] 清理肖像引用失败', err))
    refreshCount()
    toast.success('图片已删除')
  } catch (err) {
    console.error('[图像库] 删除失败', err)
    toast.error('删除图片失败，请重试')
  }
}

const downloadOne = (row: LibraryImage) => {
  if (!row.dataUrl) return
  const who = row.characterName || '肖像'
  const link = document.createElement('a')
  link.href = row.dataUrl
  link.download = `${who}-${row.style ? styleLabel(row.style) : '肖像'}-${row.id.slice(-6)}.png`
  document.body.appendChild(link)
  link.click()
  link.remove()
}

const exportLibrary = () => {
  const data = libraryRows.value.map((row) => ({
    kind: inferImageKind(row),
    characterName: row.characterName,
    style: row.style,
    prompt: row.prompt,
    size: row.size,
    source: row.source,
    createdAt: new Date(row.createdAt).toISOString(),
    dataUrl: row.dataUrl,
  }))
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `图像库-${data.length}张.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  toast.success(`已导出 ${data.length} 条记录`)
}

const dateText = (timestamp: number) => {
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 页面顶部动作
usePageActions(
  computed(() => [
    { key: 'export', title: '导出图像库', icon: Download, onClick: exportLibrary, disabled: !libraryRows.value.length },
    {
      key: 'clear',
      title: '清空图像库',
      icon: Trash2,
      danger: true,
      disabled: !libraryRows.value.length,
      onClick: async () => {
        const ok = await confirmDialog({
          title: '清空图像库',
          message: `将删除全部 ${libraryRows.value.length} 张图片（肖像 / 正文），此操作不可撤销。确定清空？`,
          confirmText: '清空',
          danger: true,
        })
        if (!ok) return
        try {
          // [B-7] 先把列表拉新再取 ids：拿陈旧的 ids 去解绑，会出现「图删了、
          // 角色肖像还指着它」的悬空引用；同时别让清空失败静默吞掉。
          await refreshLibrary()
          const ids = libraryRows.value.map((row) => row.id)
          await clearLibraryImages()
          await detachPortraitsByIds(ids).catch((err) => console.warn('[图像库] 清理肖像引用失败', err))
          await refreshLibrary()
          toast.success('图像库已清空')
        } catch (err) {
          console.error('[图像库] 清空失败', err)
          toast.error('清空图像库失败，请重试')
        }
      },
    },
  ]),
)

// [B-7] 页面是 keep-alive 的，从别处生成的新图不会自动出现在列表里。
// 重新激活时刷新，但只在图像库标签页才读——base64 全量读取在图片多时很贵。
onMounted(() => {
  void refreshLibrary()
  // 用途指派里「指定指令生成时自动开分步」依赖 split，先把设置读进来
  void m.load()
})
onActivated(() => {
  if (tab.value === 'library') void refreshLibrary()
})
// 页面可能是从别的标签页 activate 进来的：那时 tab 还停在 api，onActivated 不刷；
// 之后玩家点「图像库」标签，同样要读一次，否则看到的是进入页面时的旧列表。
watch(tab, (value) => {
  if (value === 'library') void refreshLibrary()
})
</script>

<style scoped>
.image-hub {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.hub-summary {
  color: var(--cc-text-3);
  font-size: 0.78rem;
}

.kind-tabs {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.kind-tab {
  padding: 0.35rem 0.75rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: transparent;
  color: var(--cc-text-2);
  font-size: 0.82rem;
  cursor: pointer;
}

.kind-tab small {
  margin-left: 0.25rem;
  color: var(--cc-text-3);
}

.kind-tab.active {
  border-color: var(--cc-gold);
  color: var(--cc-gold);
}

.kind-tab.active small {
  color: var(--cc-gold);
}

.pane {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 0.2rem;
}

.hint {
  margin: 0;
  color: var(--cc-text-3);
  font-size: 0.86rem;
  line-height: 1.6;
}

/* ---------- 生图 API ---------- */
.usage-board {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0 0 1rem;
  padding: 0.85rem 1rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--cc-inset);
}

.usage-title {
  margin: 0 0 0.2rem;
  font-size: 0.95rem;
  color: var(--cc-text);
}

.usage-title small {
  margin-left: 0.4rem;
  font-size: 0.76rem;
  font-weight: 400;
  color: var(--cc-text-3);
}

.usage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.6rem 0;
  border-top: 1px solid var(--cc-border);
}

.usage-info b {
  font-size: 0.88rem;
}

.usage-info small {
  margin-left: 0.5rem;
  font-size: 0.76rem;
  color: var(--cc-text-3);
}

.usage-info p {
  margin: 0.2rem 0 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--cc-text-3);
}

.usage-select {
  min-width: 220px;
}

@media (max-width: 768px) {
  .usage-row {
    flex-direction: column;
    align-items: flex-start;
  }

  .usage-select {
    width: 100%;
    min-width: 0;
  }
}

.api-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 0.8rem;
}

.api-card {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.85rem;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--cc-surface);
}

.api-card.off {
  opacity: 0.62;
}

.api-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.6rem;
}

.api-title h4 {
  margin: 0;
  font-size: 0.98rem;
  font-weight: 600;
}

.api-sub {
  margin: 0.2rem 0 0;
  color: var(--cc-text-3);
  font-size: 0.78rem;
}

.api-kv {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.15rem 0.6rem;
  margin: 0;
  font-size: 0.78rem;
  color: var(--cc-text-2);
}

.api-kv dt {
  color: var(--cc-text-3);
}

.api-kv dd {
  margin: 0;
}

.api-ops {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.api-add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  min-height: 132px;
  border: 1px dashed var(--cc-border);
  border-radius: 12px;
  background: transparent;
  color: var(--cc-text-3);
  font-size: 0.86rem;
  cursor: pointer;
}

.api-add:hover {
  border-color: var(--cc-gold);
  color: var(--cc-gold);
}

.editor {
  padding: 1rem;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--cc-surface);
}

.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.8rem;
}

.editor-head h4 {
  margin: 0;
  font-size: 0.98rem;
}

.fields {
  display: grid;
  gap: 0.7rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.lab {
  font-size: 0.82rem;
  color: var(--cc-text-2);
}

.tip {
  font-size: 0.74rem;
  color: var(--cc-text-3);
  font-style: normal;
  line-height: 1.5;
}

.inline {
  display: flex;
  gap: 0.4rem;
  align-items: center;
}

.inline .cc-input {
  flex: 1;
  min-width: 0;
}

.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.6rem;
}

.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
}

.switch-row .tip {
  display: block;
  margin-top: 0.15rem;
}

.editor-foot {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-top: 0.9rem;
  flex-wrap: wrap;
}

.test-msg {
  font-size: 0.8rem;
  color: var(--cc-text-3);
}

/* ---------- 生图模板 ---------- */
.tpl-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.6rem;
}

.tpl-picks {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  flex: 1 1 320px;
}

.tpl-pick {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.15rem;
  min-width: 148px;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--cc-border);
  border-radius: 10px;
  background: transparent;
  color: var(--cc-text-2);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.18s ease, color 0.18s ease, background 0.18s ease;
}

.tpl-pick:hover {
  border-color: color-mix(in srgb, var(--cc-gold) 45%, transparent);
  color: var(--cc-gold);
}

.tpl-pick.active {
  border-color: var(--cc-gold);
  color: var(--cc-gold);
  background: color-mix(in srgb, var(--cc-gold) 10%, transparent);
}

.tpl-pick-name {
  font-size: 0.86rem;
  font-weight: 500;
  line-height: 1.3;
}

.tpl-pick-meta {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.72rem;
  color: var(--cc-text-3);
}

.tpl-toolbar-actions {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.tpl-head-actions {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.tpl-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 0.7rem;
}

.tpl-card {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  padding: 0.95rem;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--cc-surface);
}

.tpl-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.8rem;
}

.tpl-head h4 {
  margin: 0;
  font-size: 0.98rem;
}

.tpl-desc {
  margin: 0.2rem 0 0;
  color: var(--cc-text-3);
  font-size: 0.78rem;
}

.area {
  resize: vertical;
  min-height: 110px;
  line-height: 1.6;
}

.area.tall {
  min-height: 320px;
  font-size: 0.82rem;
}

.vars {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem 0.4rem;
  align-items: center;
}

.vars code {
  padding: 1px 5px;
  border: 1px solid var(--cc-border);
  border-radius: 4px;
  background: var(--cc-surface-2, rgba(0, 0, 0, 0.03));
  color: var(--cc-text-2);
  font-size: 0.72rem;
}

.chip-active {
  margin-left: 0.35rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cc-gold) 18%, transparent);
  color: var(--cc-gold);
  font-size: 0.68rem;
  font-weight: 500;
  vertical-align: 1px;
}

.chip-builtin {
  margin-left: 0.35rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cc-text-3) 16%, transparent);
  color: var(--cc-text-3);
  font-size: 0.68rem;
  font-weight: 500;
  vertical-align: 1px;
}

.tpl-foot {
  display: flex;
  gap: 0.6rem;
  flex-wrap: wrap;
  padding-bottom: 0.4rem;
}

.ref-portrait {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.2rem 0.55rem;
  align-items: center;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--cc-border);
  border-radius: 10px;
  background: var(--cc-surface);
  cursor: pointer;
}

.ref-portrait input {
  margin: 0;
  accent-color: var(--cc-gold);
}

.ref-portrait-main {
  color: var(--cc-text-2);
  font-size: 0.86rem;
}

.ref-portrait .tip {
  grid-column: 2;
  line-height: 1.6;
}

.grid {
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 0.8rem;
  margin: 0;
  padding: 0;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.55rem;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--cc-surface);
}

.frame {
  position: relative;
  aspect-ratio: 2 / 3;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 8px;
  background: var(--cc-surface-2, rgba(0, 0, 0, 0.04));
}

.frame img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.badge {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 0.7rem;
  letter-spacing: 0.04em;
}

/* 类别角标放左上，避开左下画风角标与右上删除按钮 */
.badge.kind {
  top: 6px;
  bottom: auto;
  background: rgba(0, 0, 0, 0.72);
}

/* 右上角悬浮删除按钮：默认隐藏，悬停卡片时浮现 */
.trash {
  position: absolute;
  top: 6px;
  right: 6px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: 50%;
  background: rgba(180, 40, 30, 0.86);
  color: #fff;
  cursor: pointer;
  opacity: 0;
  transform: translateY(-4px);
  transition: opacity 0.18s ease, transform 0.18s ease, background 0.18s ease;
  pointer-events: none;
}

.card:hover .trash,
.card:focus-within .trash,
.trash:focus-visible {
  opacity: 1;
  transform: none;
  pointer-events: auto;
}

.trash:hover {
  background: #c0392b;
}

.prompt {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.meta {
  margin: 0;
  color: var(--cc-text-3);
  font-size: 0.76rem;
}

.ops {
  display: flex;
  gap: 0.4rem;
}

@media (max-width: 720px) {
  .two {
    grid-template-columns: 1fr;
  }

  .grid {
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  }
}
</style>
