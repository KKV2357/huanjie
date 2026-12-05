<template>
  <div class="image-hub">
    <PageTabs v-model="tab" :tabs="tabs" label="生图管理分类">
      <span class="hub-summary">共 {{ libraryCount }} 张肖像 · {{ imageApis.filter(a => a.enabled).length }} 条生图渠道已启用</span>
    </PageTabs>

    <!-- ================= 一、生图 API ================= -->
    <section v-if="tab === 'api'" class="pane">
      <p class="hint">
        这里管理生图渠道（肖像 / 正文 / 隐私三类共用）。各用途分别指派到哪条渠道，请到「API 管理 → 功能分配」里设置；对话模型也在那里配置。
        未启用任何渠道时，人物肖像无法生成。
      </p>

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
            <button type="button" class="cc-btn small" @click="startEdit(api)">编辑</button>
            <button type="button" class="cc-btn small" @click="startEdit(api, true)">测试</button>
            <button type="button" class="cc-btn small danger" @click="removeApi(api)">删除</button>
          </footer>
        </article>

        <button type="button" class="api-add" @click="startCreate">
          <Plus :size="18" />
          <span>新增生图渠道</span>
        </button>
      </div>

      <div v-if="draft" class="editor">
        <header class="editor-head">
          <h4>{{ editingId ? '编辑生图渠道' : '新增生图渠道' }}</h4>
          <button type="button" class="cc-btn small" @click="cancelEdit">收起</button>
        </header>

        <div class="fields">
          <label class="field">
            <span class="lab">配置名称（可选）</span>
            <input v-model="draft.name" class="cc-input" placeholder="例如：NAI 主号 / GPT 生图" />
            <em class="tip">只用于在列表与用途选择里快速辨认这条渠道。</em>
          </label>

          <div class="switch-row">
            <div>
              <span class="lab">启用图片路由</span>
              <em class="tip">关闭后会保留 URL / Key / 模型，但生图时会自动跳过这条渠道。</em>
            </div>
            <label class="gm-switch"><input v-model="draft.enabled" type="checkbox" /><span></span></label>
          </div>

          <label class="field">
            <span class="lab">接口类型</span>
            <select v-model="draft.provider" class="cc-input">
              <option v-for="opt in IMAGE_PROVIDER_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            </select>
          </label>

          <label class="field">
            <span class="lab">API URL</span>
            <input v-model="draft.url" class="cc-input" placeholder="https://api.example.com/v1" />
          </label>

          <label class="field">
            <span class="lab">API Key</span>
            <div class="inline">
              <input v-model="draft.apiKey" class="cc-input" :type="showKey ? 'text' : 'password'" placeholder="sk-..." />
              <button type="button" class="cc-btn small" @click="showKey = !showKey">{{ showKey ? '隐藏' : '显示' }}</button>
            </div>
          </label>

          <label class="field">
            <span class="lab">模型</span>
            <div class="inline">
              <input v-model="draft.model" class="cc-input" placeholder="可直接输入模型名，也可先同步模型列表" />
              <button type="button" class="cc-btn small" :disabled="fetchingModels" @click="fetchModels">
                {{ fetchingModels ? '获取中…' : '获取模型列表' }}
              </button>
            </div>
            <select v-if="modelList.length" v-model="draft.model" class="cc-input">
              <option value="">从列表中选择…</option>
              <option v-for="m in modelList" :key="m" :value="m">{{ m }}</option>
            </select>
            <em class="tip">尚未同步模型列表时，仍可直接手动输入模型名。</em>
          </label>

          <div class="two">
            <label class="field">
              <span class="lab">尺寸 · 宽</span>
              <input v-model.number="draft.imageWidth" class="cc-input" type="number" min="256" max="4096" step="16" />
            </label>
            <label class="field">
              <span class="lab">尺寸 · 高</span>
              <input v-model.number="draft.imageHeight" class="cc-input" type="number" min="256" max="4096" step="16" />
            </label>
          </div>

          <label class="field">
            <span class="lab">质量</span>
            <select v-model="draft.imageQuality" class="cc-input">
              <option value="auto">auto（默认）</option>
              <option value="low">low（低，最快）</option>
              <option value="medium">medium（中）</option>
              <option value="high">high（高，最慢）</option>
            </select>
          </label>

          <label class="field">
            <span class="lab">请求超时（秒）</span>
            <input v-model.number="draft.imageTimeout" class="cc-input" type="number" min="0" placeholder="留空则不主动超时" />
            <em class="tip">到达该秒数会主动中止本次图片请求。</em>
          </label>

          <label class="field">
            <span class="lab">RPM 上限</span>
            <input v-model.number="draft.imageRpm" class="cc-input" type="number" min="0" placeholder="留空不限制，例如 3 / 10 / 60" />
            <em class="tip">每分钟最多发几次。这里只做记录和提醒，不会真的拦。</em>
          </label>

          <template v-if="draft.provider === 'nai'">
            <div class="two">
              <label class="field">
                <span class="lab">步数</span>
                <input v-model.number="draft.imageSteps" class="cc-input" type="number" min="1" max="28" />
              </label>
              <label class="field">
                <span class="lab">提示词强度</span>
                <input v-model.number="draft.imageScale" class="cc-input" type="number" min="0" max="10" step="0.5" />
              </label>
            </div>
            <label class="field">
              <span class="lab">负面提示词</span>
              <input v-model="draft.negativePrompt" class="cc-input" placeholder="low quality, blurry" />
            </label>
          </template>
        </div>

        <footer class="editor-foot">
          <button type="button" class="cc-btn primary" @click="saveDraft">保存</button>
          <button type="button" class="cc-btn" :disabled="testing" @click="testDraft">{{ testing ? '测试中…' : '测试连接' }}</button>
          <span v-if="testMessage" class="test-msg">{{ testMessage }}</span>
        </footer>
      </div>
    </section>

    <!-- ================= 二、生图模板 ================= -->
    <section v-else-if="tab === 'template'" class="pane">
      <p class="hint">
        肖像、正文插图与隐私生图共用「主模板 + 子画风」：主模板负责画质与构图规范，子画风决定服装、发型与背景；改一次三处一起变。
        主模板里的 <code>${变量}</code> 会在出图时自动替换成角色资料，留空则整句跳过。
      </p>

      <article class="tpl-card">
        <header class="tpl-head">
          <div>
            <h4>肖像主模板</h4>
            <p class="tpl-desc">所有肖像共用的规范：半身构图、皮肤、发丝、渲染要求与禁止项</p>
          </div>
          <button type="button" class="cc-btn small" @click="resetMainTemplate">
            <RotateCcw :size="13" />
            恢复默认
          </button>
        </header>
        <label class="field">
          <span class="lab">模板名称</span>
          <input v-model="templates.template.name" class="cc-input" placeholder="例如：半身肖像 · 干净拟真动画CG风" />
        </label>
        <label class="field">
          <span class="lab">提示词</span>
          <textarea v-model="templates.template.prompt" class="cc-input area tall" rows="16"></textarea>
          <em class="tip vars">
            可用变量：
            <code v-for="v in PORTRAIT_VARIABLES" :key="v.key" :title="v.desc">{{ v.key }}</code>
          </em>
        </label>
      </article>

      <h4 class="sub-title">子画风 · 三选一（生成肖像时可临时切换）</h4>
      <div class="style-grid">
        <article
          v-for="s in PORTRAIT_STYLE_OPTIONS"
          :key="s.key"
          class="tpl-card style"
          :class="{ active: s.key === templates.active }"
        >
          <header class="tpl-head">
            <div>
              <h4>
                {{ s.label }}
                <span v-if="s.key === templates.active" class="chip-active">默认</span>
              </h4>
              <p class="tpl-desc">{{ s.hint }}</p>
            </div>
            <button type="button" class="cc-btn small" @click="resetStyle(s.key)">
              <RotateCcw :size="13" />
              默认
            </button>
          </header>
          <label class="field">
            <span class="lab">模板名称</span>
            <input v-model="templates.styles[s.key].name" class="cc-input" />
          </label>
          <label class="field">
            <span class="lab">提示词</span>
            <textarea v-model="templates.styles[s.key].prompt" class="cc-input area" rows="8"></textarea>
          </label>
          <footer class="style-foot">
            <button
              type="button"
              class="cc-btn small"
              :disabled="s.key === templates.active"
              @click="templates.active = s.key"
            >
              {{ s.key === templates.active ? '当前默认画风' : '设为默认画风' }}
            </button>
          </footer>
        </article>
      </div>

      <div class="tpl-foot">
        <button type="button" class="cc-btn primary" :disabled="!templateDirty" @click="saveTemplates">
          保存模板{{ templateDirty ? '（有未保存改动）' : '' }}
        </button>
        <button type="button" class="cc-btn" @click="resetAllTemplates">全部恢复默认</button>
      </div>
    </section>

    <!-- ================= 三、图像库 ================= -->
    <section v-else class="pane">
      <p class="hint">
        所有存档生成过的人物肖像都留在这里，采用的与废弃的都在。
        图片本体保存在本地图像库，不写进存档。
      </p>

      <EmptyState v-if="!libraryRows.length" glyph="图" title="图像库还没有图片" desc="到人物名录里给主角或 NPC 生成一张肖像吧" compact />
      <ul v-else class="grid">
        <li v-for="row in libraryRows" :key="row.id" class="card">
          <div class="frame">
            <img :src="row.dataUrl" :alt="row.prompt" />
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
import { computed, onActivated, onMounted, reactive, ref } from 'vue'
import { Download, Images, Plus, RotateCcw, SlidersHorizontal, Sparkles, Trash2 } from 'lucide-vue-next'
import PageTabs from '@/ui/components/game/PageTabs.vue'
import EmptyState from '@/ui/components/game/EmptyState.vue'
import { usePageActions } from '@/app/composables/usePageActions'
import { useAPIManagementStore, type APIConfig } from '@/app/stores/apiManagementStore'
import { IMAGE_PROVIDER_OPTIONS, isImageProvider } from '@/shared/data/apiProviders'
import { providerName } from '@/app/composables/useApiManager'
import { listImageModels, testImageConnection } from '@/engine/rules/image/imageGenerationService'
import type { APIProvider } from '@/engine/ai/aiService'
import {
  PORTRAIT_STYLE_OPTIONS,
  PORTRAIT_VARIABLES,
  defaultPortraitStyle,
  defaultPortraitTemplate,
  loadPortraitTemplates,
  savePortraitTemplates,
  type PortraitStyleKey,
  type PortraitTemplateSet,
} from '@/engine/rules/image/imageTemplates'
import {
  clearLibraryImages,
  listLibraryImages,
  removeLibraryImage,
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

type Draft = Omit<APIConfig, 'id'> & { id?: string }
const draft = ref<Draft | null>(null)
const editingId = ref('')
const showKey = ref(false)
const modelList = ref<string[]>([])
const fetchingModels = ref(false)
const testing = ref(false)
const testMessage = ref('')

const blankDraft = (): Draft => ({
  name: '',
  provider: 'gpt-image' as APIProvider,
  url: '',
  apiKey: '',
  model: '',
  temperature: 1,
  maxTokens: 4096,
  enabled: true,
  imageWidth: 1024,
  imageHeight: 1024,
  imageQuality: 'auto',
  imageTimeout: 0,
  imageRpm: 0,
})

const startCreate = () => {
  editingId.value = ''
  draft.value = blankDraft()
  modelList.value = []
  testMessage.value = ''
}

const startEdit = (api: APIConfig, focusTest = false) => {
  editingId.value = api.id
  draft.value = { ...api }
  modelList.value = []
  testMessage.value = ''
  if (focusTest) void testDraft()
}

const cancelEdit = () => {
  draft.value = null
  editingId.value = ''
  testMessage.value = ''
}

const saveDraft = () => {
  if (!draft.value) return
  const payload = { ...draft.value }
  delete (payload as any).id
  if (!payload.url.trim()) {
    toast.warning('请先填写 API URL')
    return
  }
  if (editingId.value) {
    store.updateAPI(editingId.value, payload)
    toast.success('生图渠道已更新')
  } else {
    store.addAPI(payload as Omit<APIConfig, 'id'>)
    toast.success('生图渠道已添加')
  }
  cancelEdit()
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
    if (editingId.value === api.id) cancelEdit()
    toast.success('已删除')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败')
  }
}

const fetchModels = async () => {
  if (!draft.value) return
  const { provider, url, apiKey } = draft.value
  if (!url.trim()) {
    toast.warning('请先填写 API URL')
    return
  }
  fetchingModels.value = true
  try {
    modelList.value = await listImageModels({ provider, url, apiKey })
    if (modelList.value.length) toast.success(`已获取 ${modelList.value.length} 个模型`)
    else toast.info('接口没有返回模型列表，可直接手动输入模型名')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '获取模型列表失败')
  } finally {
    fetchingModels.value = false
  }
}

const testDraft = async () => {
  if (!draft.value) return
  testing.value = true
  testMessage.value = ''
  try {
    const models = await testImageConnection({
      provider: draft.value.provider,
      url: draft.value.url,
      apiKey: draft.value.apiKey,
      name: draft.value.name,
    })
    testMessage.value = models.length ? `连接正常，可用模型 ${models.length} 个` : '连接正常'
    toast.success(testMessage.value)
  } catch (err) {
    testMessage.value = err instanceof Error ? err.message : '连接失败'
    toast.error(testMessage.value)
  } finally {
    testing.value = false
  }
}

// ---------- 二、生图模板 ----------
const templates = reactive<PortraitTemplateSet>(loadPortraitTemplates())
const templateSnapshot = ref(JSON.stringify(templates))

const templateDirty = computed(() => JSON.stringify(templates) !== templateSnapshot.value)

const saveTemplates = () => {
  savePortraitTemplates(JSON.parse(JSON.stringify(templates)) as PortraitTemplateSet)
  templateSnapshot.value = JSON.stringify(templates)
  toast.success('生图模板已保存')
}

const resetMainTemplate = () => {
  const def = defaultPortraitTemplate()
  templates.template = def
  toast.info(`已恢复默认：${def.name}`)
}

const resetStyle = (key: PortraitStyleKey) => {
  const def = defaultPortraitStyle(key)
  templates.styles[key] = def
  toast.info(`已恢复默认画风：${def.name}`)
}

const resetAllTemplates = () => {
  templates.template = defaultPortraitTemplate()
  PORTRAIT_STYLE_OPTIONS.forEach((option) => {
    templates.styles[option.key] = defaultPortraitStyle(option.key)
  })
  templates.active = 'xianxia'
  toast.info('主模板与三种画风都已恢复默认，记得点保存')
}

// ---------- 三、图像库 ----------
const libraryRows = ref<LibraryImage[]>([])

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
    message: '这张图片会从本地图像库中永久删除，绑定它作为肖像的角色将回到无肖像状态。确定删除？',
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
  link.download = `肖像图像库-${data.length}张.json`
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
          message: `将删除全部 ${libraryRows.value.length} 张肖像图片，此操作不可撤销。确定清空？`,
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

// [B-7] 图像库只在 onMounted 载入：页面是 keep-alive 的，从别处生成的新图不会出现在列表里，
// 计数也一直停在进页面那一刻。每次重新激活都刷新一次。
onMounted(refreshLibrary)
onActivated(refreshLibrary)
</script>

<style scoped>
.image-hub {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  min-height: 0;
}

.hub-summary {
  color: var(--cc-text-3);
  font-size: 0.78rem;
}

.pane {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  min-height: 0;
}

.hint {
  margin: 0;
  color: var(--cc-text-3);
  font-size: 0.86rem;
  line-height: 1.6;
}

/* ---------- 生图 API ---------- */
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

.sub-title {
  margin: 0.4rem 0 0;
  font-size: 0.9rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--cc-text-2);
}

.style-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 0.8rem;
  align-items: start;
}

.tpl-card.style {
  gap: 0.55rem;
}

.tpl-card.style.active {
  border-color: var(--cc-gold);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--cc-gold) 35%, transparent);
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

.style-foot {
  display: flex;
  justify-content: flex-end;
}

.tpl-foot {
  display: flex;
  gap: 0.6rem;
  flex-wrap: wrap;
  padding-bottom: 0.4rem;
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
