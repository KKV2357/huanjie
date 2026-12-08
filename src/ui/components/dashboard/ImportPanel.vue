<template>
  <div class="imp-panel">
    <!-- 弹窗形态才画这行标题；页内嵌（embedded）时页头已由游戏外壳提供 -->
    <header v-if="!embedded" class="imp-head">
      <div class="imp-title">
        <FolderInput :size="18" />
        <h3>导入</h3>
      </div>
      <div class="imp-actions">
        <button type="button" class="cc-btn small ghost" @click="requestClose">关闭</button>
      </div>
    </header>

    <nav class="imp-tabs" role="tablist">
      <button
        v-for="t in TABS"
        :key="t.key"
        type="button"
        role="tab"
        class="imp-tab"
        :class="{ active: tab === t.key }"
        :aria-selected="tab === t.key"
        @click="switchTab(t.key)"
      >
        {{ t.label }}
      </button>
    </nav>

    <!-- 世界书：直接复用现有面板 -->
    <div v-if="tab === 'worldbook'" class="imp-body wb-host">
      <WorldBookPanel />
    </div>

    <!-- 提示词预设：预设库下拉 + 条目逐条开关（参照独立前端形态） -->
    <div v-else-if="tab === 'prompt'" class="imp-body">
      <!-- 尚无任何预设 -->
      <template v-if="!presets.length">
        <p class="imp-desc">
          还没有预设。导入一份酒馆预设 JSON 就能开始；导入后可逐条启用、调顺序，启用中的条目会自动注入正文生成。
        </p>
        <p class="imp-desc">
          当前没有外部预设：<b>正文按本地默认预设生成</b>（内置文风、写作约束与判定规则）。导入后本地默认预设将整体让位，由外部预设接管正文生成。
        </p>
        <button type="button" class="cc-btn" @click="pickPrompt">
          <Upload :size="14" /><span>导入预设 JSON</span>
        </button>
      </template>

      <!-- 预设库管理 -->
      <template v-else>
        <div class="pb-head">
          <select v-model="activeId" class="pb-select" :aria-label="$t('选择预设')" @change="onActiveChange">
            <option v-for="p in presets" :key="p.id" :value="p.id">
              {{ p.name }}{{ p.enabled ? '' : '（已停用）' }}
            </option>
          </select>
          <label class="gm-switch pb-switch" :title="activePreset?.enabled ? '预设已启用' : '预设已停用'">
            <input
              type="checkbox"
              :checked="activePreset?.enabled !== false"
              @change="onPresetToggle($event)"
            />
            <span></span>
          </label>
        </div>
        <p class="imp-desc">
          {{ activeStats }}
          <template v-if="activePreset"> · 当前预设：{{ activePreset.name }}</template>
          <span class="pb-usage"> · 预设库 {{ usage.count }} 份 / {{ usage.label }}</span>
        </p>

        <!-- [预设覆盖] 这套开关决定「本地默认」和「外部预设」谁说了算 -->
        <div class="pb-override" :class="{ active: overrideStatus.active }">
          <label
            class="gm-switch pb-override-switch"
            :title="overrideStatus.settingOn ? '外部预设覆盖本地默认（点按改为叠加）' : '当前是叠加模式（点按改为覆盖）'"
          >
            <input type="checkbox" :checked="overrideStatus.settingOn" @change="onOverrideToggle" />
            <span></span>
          </label>
          <div class="pb-override-text">
            <b>{{ overrideStatus.active ? '外部预设 · 完全覆盖' : overrideStatus.imported ? '叠加模式' : '本地默认预设' }}</b>
            <span>{{ overrideStatus.summary }}</span>
          </div>
        </div>

        <div class="pb-actions">
          <button type="button" class="cc-btn small" @click="pickPrompt">
            <Upload :size="14" /><span>导入本地预设</span>
          </button>
          <button type="button" class="cc-btn small primary" :disabled="!activePreset || dirtyCount === 0" @click="saveEntryEdits">
            <span>保存修改{{ dirtyCount ? `（${dirtyCount} 条）` : '' }}</span>
          </button>
          <button type="button" class="cc-btn small" :disabled="!activePreset" @click="exportPreset">
            <Download :size="14" /><span>导出预设</span>
          </button>
          <button type="button" class="cc-btn small danger" :disabled="!activePreset" @click="removeActivePreset">
            <Trash2 :size="14" /><span>删除预设</span>
          </button>
        </div>

        <p v-if="promptMsg" class="imp-msg" :class="{ bad: promptBad }">{{ promptMsg }}</p>

        <!-- 条目清单：开关 / 上下排序 -->
        <ul v-if="activePreset" class="pb-list">
          <li v-for="(e, i) in activePreset.entries" :key="e.identifier" class="pb-row" :class="{ skip: !e.content.trim() }">
            <span class="pb-idx">{{ i + 1 }}</span>
            <label
              class="gm-switch pb-entry-switch"
              :class="{ inert: !e.importable }"
              :title="e.importable ? (e.enabled ? '已启用' : '已停用') : '本条无法导入（原因见右侧说明），开关不生效'"
            >
              <input type="checkbox" :checked="e.enabled" :disabled="!e.importable" @change="onEntryToggle(e, $event)" />
              <span></span>
            </label>
            <div class="pb-main">
              <div class="pb-name">
                {{ e.name || e.identifier }}
                <span class="pb-role">{{ e.role || 'system' }}</span>
                <span v-if="!e.importable && e.reason && e.content.trim()" class="pb-reason">{{ e.reason }}</span>
                <span v-if="isEntryDirty(e)" class="pb-unsaved">未保存</span>
              </div>
              <!-- 内容默认只读展示（点击行可展开全文）；点右侧铅笔才进入编辑 -->
              <p
                v-if="editingEntry !== e.identifier"
                class="pb-content"
                :class="{ clamp: !expandedEntries.has(e.identifier), empty: !e.content.trim() }"
                :title="expandedEntries.has(e.identifier) ? '点击收起' : '点击展开全文'"
                @click="toggleEntryExpand(e.identifier)"
              >{{ e.content.trim() || '（空条目）' }}</p>
              <textarea
                v-else
                v-model="editBuffers[e.identifier]"
                class="pb-editor"
                :class="{ dirty: isEntryDirty(e) }"
                rows="5"
                spellcheck="false"
                placeholder="（空条目）"
              ></textarea>
            </div>
            <span class="pb-ops">
              <button
                type="button"
                class="pb-op pb-op-edit"
                :class="{ on: editingEntry === e.identifier }"
                :title="editingEntry === e.identifier ? '完成编辑' : '编辑此条内容'"
                @click="toggleEntryEdit(e)"
              >
                <Check v-if="editingEntry === e.identifier" :size="13" />
                <Pencil v-else :size="13" />
              </button>
              <button type="button" class="pb-op" title="上移" :disabled="i === 0" @click="onMoveEntry(e, -1)">↑</button>
              <button type="button" class="pb-op" title="下移" :disabled="i === activePreset.entries.length - 1" @click="onMoveEntry(e, 1)">↓</button>
            </span>
          </li>
        </ul>
        <p class="imp-desc">
          激活预设的<b>启用条目</b>将按此顺序合并为「预设附加指令」，注入正文生成（不进入指令生成步骤，游戏变量同步不受影响）。导入时条目状态沿用预设中的默认值，此后可在此逐条调整。
        </p>
      </template>
    </div>


    <input ref="promptInput" type="file" accept=".json,application/json" hidden @change="onPromptFile" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, reactive, onMounted } from 'vue'
import { FolderInput, Upload, Download, Trash2, Pencil, Check } from 'lucide-vue-next'
import { toast } from '@/shared/utils/toast'
import WorldBookPanel from '@/ui/components/dashboard/WorldBookPanel.vue'
import { promptStorage } from '@/engine/prompt/library/promptStorage'
import { unwrapDadBundle } from '@/engine/ai/dadBundle'
import { isStPreset, parseStPreset, isPlotPreset, parsePlotPreset, type StPresetEntry } from '@/engine/prompt/library/stPresetImport'
import {
  listPresets,
  getActiveId,
  savePreset,
  setActivePreset,
  deletePreset,
  setPresetEnabled,
  setEntryEnabled,
  setEntryContents,
  moveEntry,
  exportPresetJson,
  isHuanjiePresetExport,
  presetLibraryUsage,
  type StPresetData
} from '@/engine/prompt/library/stPresetLibrary'
import { describeRegexSync } from '@/engine/ai/tavern/regexEngine'
import {
  describePresetOverride,
  savePresetOverrideSetting
} from '@/engine/prompt/library/presetOverride'

const props = withDefaults(defineProps<{ initialTab?: TabKey; embedded?: boolean }>(), { embedded: false })
const emit = defineEmits<{ close: [] }>()

type TabKey = 'worldbook' | 'prompt'
const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'prompt', label: '提示词预设' },
  { key: 'worldbook', label: '世界书' }
]

const tab = ref<TabKey>(props.initialTab ?? 'prompt')


const promptInput = ref<HTMLInputElement>()

const promptMsg = ref('')
const promptBad = ref(false)

// ---------- 预设库：多份预设，下拉切换激活 ----------
const presets = ref<StPresetData[]>([])
const activeId = ref<string | null>(null)
/** 预设库体量：配额快满时用户能提前看到，而不是等导入报错才猜 */
const usage = ref(presetLibraryUsage())
/**
 * 上一次确认过的激活 id。
 *
 * 下拉用的是 v-model，选中的瞬间 activeId 就已经变了；切换前要判「上一份预设
 * 有没有未保存的编辑」，只能靠这个值，不能用 activePreset（那时已经是新预设了）。
 */
const confirmedActiveId = ref<string | null>(null)

// [预设覆盖] 当前是「外部预设完全覆盖本地」还是「叠加 / 纯本地默认」
const overrideStatus = ref(describePresetOverride())
const refreshOverrideStatus = () => {
  overrideStatus.value = describePresetOverride()
}
const onOverrideToggle = (evt: Event) => {
  const on = (evt.target as HTMLInputElement).checked
  savePresetOverrideSetting(on)
  refreshOverrideStatus()
  toast.success(on ? '已改为：外部预设完全覆盖本地默认' : '已改为：外部预设叠加在本地默认之后')
}

const activePreset = computed(() => presets.value.find((p) => p.id === activeId.value) || null)
/** 当前实际注入「预设附加指令」的字数（P1-6：让大预设的成本可见） */
const presetExtraChars = ref(0)
const updatePresetExtraChars = async () => {
  try {
    const text = await promptStorage.get('presetExtra')
    presetExtraChars.value = (text || '').length
  } catch {
    presetExtraChars.value = 0
  }
}

const activeStats = computed(() => {
  const p = activePreset.value
  if (!p) return ''
  const on = p.entries.filter((e) => e.enabled && e.importable).length
  const usable = p.entries.filter((e) => e.importable).length
  // 显示实际注入「预设附加指令」的字数与估算 token，避免大预设静默撑爆上下文
  const injectChars = presetExtraChars.value
  const injectPart = injectChars > 0
    ? ` · 每回合注入 ${injectChars.toLocaleString()} 字（≈${Math.round(injectChars / 1000)}k token）`
    : ''
  return `${on} / ${usable} 条可导入条目已启用（预设共 ${p.entries.length} 条）${injectPart}`
})

/** 刷新预设库；首次打开且旧的「预设附加指令」有内容时，自动收编为一份预设，避免旧内容"看不见" */
const refreshPresets = async () => {
  if (!listPresets().length) {
    try {
      const legacy = await promptStorage.get('presetExtra')
      if (legacy && legacy.trim()) {
        await savePreset('旧导入内容（自动迁移）', [
          {
            identifier: 'legacy_import',
            name: '旧导入内容',
            role: 'system',
            content: legacy,
            enabled: true,
            importable: true,
            unknownMacros: [],
            macrosReplaced: [],
            chars: legacy.length
          }
        ])
      }
    } catch {
      /* 迁移失败不阻塞面板 */
    }
  }
  presets.value = listPresets()
  activeId.value = getActiveId()
  confirmedActiveId.value = activeId.value
  usage.value = presetLibraryUsage()
  await updatePresetExtraChars()
  refreshOverrideStatus()
}

/** 某份预设里「编辑缓冲与已保存内容不一致」的条目 → 可写回的更新列表 */
const dirtyUpdatesOf = (preset: StPresetData | null) => {
  if (!preset) return []
  return preset.entries
    .filter((e) => editBuffers[e.identifier] !== undefined && editBuffers[e.identifier] !== e.content)
    .map((e) => ({ identifier: e.identifier, content: editBuffers[e.identifier] }))
}

/**
 * 把未保存的编辑直接写回（切换预设 / 关面板 / 切页签时）。
 *
 * 以前这些地方弹 `window.confirm` 问「要放弃这些改动吗」：
 * 用户点「取消」就停在原地，看起来就是**切不动预设**；点「确定」则白改一场。
 * 实测这两种反应都不对 —— 编辑缓冲里放的就是用户刚打的字，直接存下来既不会丢，
 * 也不会再拿一个阻塞弹窗挡住切换。
 *
 * 写回失败**必须抛**：以前 catch 里只弹 toast 就返回 0，调用方接着清缓冲，
 * 用户刚打的字在报错之后还是没了。现在由调用方决定是否放弃本次操作。
 */
const flushDirtyEdits = async (preset: StPresetData | null, why: string): Promise<void> => {
  const updates = dirtyUpdatesOf(preset)
  if (!preset || !updates.length) return
  await setEntryContents(preset.id, updates)
  for (const u of updates) editBuffers[u.identifier] = u.content
  toast.success(`已${why}「${preset.name}」的 ${updates.length} 条修改`)
}

/**
 * 预设下拉切换。
 *
 * 三条以前会「看着像切不动」的地方都收掉了：
 *   1. 未保存的编辑改为**自动保存**，不再弹确认框拦一道；
 *   2. 切换失败（预设已不存在 / 存储写不进去）会把真实原因弹出来并回到库里的状态，
 *      不再默默什么都不发生；
 *   3. 未保存判定用的是「上一份预设」，不会因为两份预设条目 identifier 撞车而误判。
 */
const onActiveChange = async () => {
  const targetId = activeId.value
  const fromId = confirmedActiveId.value
  if (targetId === fromId) return
  const previous = presets.value.find((p) => p.id === fromId) || null
  try {
    await flushDirtyEdits(previous, '保存了')
    clearEditBuffers()
    await setActivePreset(targetId)
    await refreshPresets()
    toast.success(`已切换到「${activePreset.value?.name ?? '（无）'}」`)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '切换预设失败')
    // 回到库里真实的激活项：否则下拉会停在一个没生效的值上，越看越像坏了。
    // 编辑缓冲不清：写回失败时用户刚打的字还在，可以点「保存修改」重试。
    await refreshPresets()
  }
}

/** 预设整体启停 */
const onPresetToggle = async (evt: Event) => {
  if (!activePreset.value) return
  try {
    await setPresetEnabled(activePreset.value.id, (evt.target as HTMLInputElement).checked)
    await refreshPresets()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '预设启停失败')
    await refreshPresets()
  }
}

/** 条目开关 */
const onEntryToggle = async (e: StPresetEntry, evt: Event) => {
  if (!activePreset.value) return
  try {
    await setEntryEnabled(activePreset.value.id, e.identifier, (evt.target as HTMLInputElement).checked)
    await refreshPresets()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '条目开关保存失败')
    await refreshPresets()
  }
}

/** 条目上移 / 下移 */
const onMoveEntry = async (e: StPresetEntry, delta: number) => {
  if (!activePreset.value) return
  try {
    await moveEntry(activePreset.value.id, e.identifier, delta)
    await refreshPresets()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '调整顺序失败')
    await refreshPresets()
  }
}

// ---------- 条目内容编辑缓冲：改动先在本地，总保存按钮统一写回 ----------
const editBuffers = reactive<Record<string, string>>({})

/** 当前处于编辑态的条目（一次只编辑一条，其余保持只读展示） */
const editingEntry = ref('')
/** 已展开全文的条目 */
const expandedEntries = reactive(new Set<string>())

const toggleEntryExpand = (identifier: string) => {
  if (expandedEntries.has(identifier)) expandedEntries.delete(identifier)
  else expandedEntries.add(identifier)
}

const isEntryDirty = (e: StPresetEntry) =>
  editBuffers[e.identifier] !== undefined && editBuffers[e.identifier] !== e.content

const toggleEntryEdit = (e: StPresetEntry) => {
  if (editingEntry.value === e.identifier) {
    editingEntry.value = ''
    return
  }
  editingEntry.value = e.identifier
  initEditBuffer(e)
}

const initEditBuffer = (e: StPresetEntry) => {
  if (editBuffers[e.identifier] === undefined) editBuffers[e.identifier] = e.content
}

/** 清空全部编辑缓冲（切换预设 / 放弃未保存改动时调用） */
const clearEditBuffers = () => {
  for (const k of Object.keys(editBuffers)) delete editBuffers[k]
  editingEntry.value = ''
  expandedEntries.clear()
}

const dirtyCount = computed(() => {
  const p = activePreset.value
  if (!p) return 0
  return p.entries.filter((e) => isEntryDirty(e)).length
})

/** 切页签 / 关面板前把未保存的编辑存下来（不再用阻塞确认框，见 flushDirtyEdits 的说明） */
const switchTab = async (key: TabKey) => {
  if (key !== 'prompt') {
    try {
      await flushDirtyEdits(activePreset.value, '保存了')
      // entries 内容变了，不刷新的话「未保存」标记和保存按钮会一直挂着
      await refreshPresets()
    } catch (error) {
      toast.error(`未保存的修改写回失败：${error instanceof Error ? error.message : '未知错误'}`)
      return // 保留缓冲与当前页签，别让用户以为改动已经没了
    }
  }
  tab.value = key
}

const requestClose = async () => {
  if (props.embedded) return
  try {
    await flushDirtyEdits(activePreset.value, '保存了')
  } catch (error) {
    toast.error(`未保存的修改写回失败：${error instanceof Error ? error.message : '未知错误'}`)
    return // 缓冲还在，关了窗就真找不回来了
  }
  emit('close')
}

/** 总保存：把所有改过的条目内容写回预设并同步到「预设附加指令」 */
const saveEntryEdits = async () => {
  const p = activePreset.value
  if (!p) return
  const updates = dirtyUpdatesOf(p)
  if (!updates.length) return
  try {
    await setEntryContents(p.id, updates)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存失败')
    return
  }
  // 保存后把缓冲对齐为已保存值（而不是删除）：
  // 删除会让 textarea 读到 undefined 显示成空框，看起来像内容丢了
  for (const u of updates) editBuffers[u.identifier] = u.content
  await refreshPresets()
  toast.success(`已保存 ${updates.length} 条修改，并同步到「预设附加指令」`)
}

/** 删除激活预设 */
const removeActivePreset = async () => {
  if (!activePreset.value) return
  const name = activePreset.value.name
  try {
    await deletePreset(activePreset.value.id)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败')
    return
  }
  await refreshPresets()
  toast.success(`已删除预设「${name}」`)
}

/** 导出激活预设为 JSON 文件 */
const exportPreset = () => {
  if (!activePreset.value) return
  const text = exportPresetJson(activePreset.value)
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${activePreset.value.name}.json`
  a.click()
  URL.revokeObjectURL(url)
}

onMounted(refreshPresets)

const pickPrompt = () => promptInput.value?.click()

const onPromptFile = async (evt: Event) => {
  const input = evt.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  promptMsg.value = ''
  promptBad.value = false
  try {
    const text = await file.text()
    const rawData = JSON.parse(text)
    const baseName = file.name.replace(/\.json$/i, '')

    // 1) 本库导出的预设（huanjie.st-preset）：原样恢复
    if (isHuanjiePresetExport(rawData)) {
      const entries = Array.isArray(rawData.entries) ? rawData.entries : []
      if (!entries.length) {
        promptBad.value = true
        promptMsg.value = '该文件中没有条目'
        return
      }
      const { preset: saved, reused } = await savePreset(String(rawData.name || baseName), entries)
      await refreshPresets()
      promptMsg.value = reused
        ? `库里已有完全相同的一份，已切换过去：「${saved.name}」（${saved.entries.length} 条）`
        : `已恢复预设「${saved.name}」：${saved.entries.length} 条`
      toast.success(promptMsg.value)
      return
    }

    // 2) 酒馆对话预设 / 剧情预设（plot-preset）：解析入库，条目开关沿用预设默认状态
    if (isStPreset(rawData) || isPlotPreset(rawData)) {
      // [本地改造] 两类格式分开解析：前者是 prompts 数组，后者是 promptGroup。
      // 剧情预设原本一律报「没有识别到可导入的预设内容」，但里面六成是纯文本规则，
      // 清理 EJS 与宿主占位符后可以当普通提示词用，所以现在也支持提取。
      const isPlot = !isStPreset(rawData)
      const parsed = isPlot ? parsePlotPreset(rawData) : parseStPreset(rawData)
      if (!parsed.ok) {
        promptBad.value = true
        promptMsg.value = parsed.message
        return
      }
      const plotRoot = Array.isArray(rawData) ? rawData[0] : rawData
      const presetName = String(
        (rawData as Record<string, any>)?.__standalone_notes?.source ||
          (isPlot ? plotRoot?.name : null) ||
          baseName
      )
      // raw 一并传进去做「源文件指纹」：剧情预设里的 EJS 随机表达式每次解析出的
      // entries 都不同，只靠条目判重会漏，反复导同一份文件还是不断新增。
      const { preset: saved, reused } = await savePreset(presetName, parsed.entries, rawData)
      // [导入即开启] 内嵌正则的入库已由 savePreset 内部完成（syncEmbeddedRegex），这里只负责提示，
      // 不再二次 importRegexScripts，否则同一份脚本会被写两遍（虽按 id 去重，但日志会重复报数）
      const syncNote = describeRegexSync(saved.regexSync)
      if (syncNote) toast.success(syncNote)
      await refreshPresets()
      if (reused) {
        // 同一份文件再导一次不该再涨一份：告诉用户「已经切过去了」，避免以为导失败又反复导
        promptBad.value = false
        promptMsg.value = `库里已有完全相同的一份，已切换过去：「${saved.name}」`
        toast.success(promptMsg.value)
        return
      }
      const on = saved.entries.filter((e) => e.enabled && e.importable && e.content.trim()).length
      promptMsg.value = isPlot
        ? `${parsed.message}；已导入 ${saved.entries.length} 条，其中 ${on} 条默认启用`
        : `已导入预设「${saved.name}」：${saved.entries.length} 条，其中 ${on} 条启用并注入`
      promptBad.value = false
      toast.success(promptMsg.value)
      return
    }

    // 3) 本项目 dad.bundle 提示词导出：按已知键覆盖（无预设库概念，直接生效）
    const unwrapped = unwrapDadBundle(rawData)
    const promptsData = unwrapped.type === 'prompts' ? unwrapped.payload : rawData
    const count = await promptStorage.importPrompts(promptsData as Record<string, string>)
    if (count > 0) {
      promptMsg.value = `成功导入 ${count} 个系统提示词条目（非 ST 预设）`
      toast.success(promptMsg.value)
    } else {
      promptBad.value = true
      promptMsg.value = '未识别到可导入的预设内容，请检查文件格式'
      toast.warning(promptMsg.value)
    }
  } catch (err) {
    promptBad.value = true
    promptMsg.value = '导入失败：' + (err instanceof Error ? err.message : '文件格式不合法')
    toast.error(promptMsg.value)
  } finally {
    input.value = ''
  }
}
</script>

<style scoped>
.imp-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--cc-text, #e8eaed);
}

.imp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.1rem 1.4rem 0.7rem;
  flex-wrap: wrap;
}

.imp-title {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.imp-title h3 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
}

.imp-tabs {
  display: flex;
  gap: 0.4rem;
  padding: 0 1.4rem 0.8rem;
  border-bottom: 1px solid rgba(128, 128, 128, 0.2);
}

.imp-tab {
  padding: 0.4rem 0.9rem;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--cc-text-3, #8a8f98);
  font-size: 0.86rem;
  cursor: pointer;
  transition: color 0.2s ease, background 0.2s ease, border-color 0.2s ease;
}

.imp-tab:hover {
  color: var(--cc-text, #e8eaed);
}

.imp-tab.active {
  color: var(--cc-text, #e8eaed);
  background: rgba(124, 140, 255, 0.16);
  border-color: rgba(124, 140, 255, 0.4);
}

.imp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 1.1rem 1.4rem 1.6rem;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  /* 原先 flex-start 会让子面板按内容宽度撑开（世界书面板高到 510px 被裁），改为撑满 */
  align-items: stretch;
  overflow-x: hidden;
}

.imp-body > * {
  min-width: 0;
  max-width: 100%;
}

/* 世界书面板自带内边距，这里去掉重复留白 */
.imp-body.wb-host {
  padding: 0;
}

.imp-body.wb-host :deep(.wb-panel) {
  padding: 1.1rem 1.4rem 1.6rem;
  width: 100%;
  min-width: 0;
  /* 项目没有全局 border-box，这里显式声明，否则 100% + padding 会撑出父容器 */
  box-sizing: border-box;
}

.imp-desc {
  margin: 0;
  font-size: 0.84rem;
  line-height: 1.75;
  color: var(--cc-text-3, #8a8f98);
}

.imp-desc code {
  padding: 0.05rem 0.3rem;
  border-radius: 4px;
  background: rgba(128, 128, 128, 0.16);
  font-size: 0.92em;
}

.imp-msg {
  margin: 0;
  font-size: 0.8rem;
  color: #2f9e93;
  line-height: 1.6;
}

.imp-msg.bad {
  color: #ff7b72;
}

/* ---------- 预设库：下拉 + 条目清单 ---------- */
.pb-head {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  width: 100%;
}

/* 库体量提示：配额快满时用户能提前看到 */
.pb-usage {
  color: var(--cc-text-3, #8a8f98);
  font-size: 0.78rem;
}

.pb-select {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 0.6rem;
  border: 1px solid var(--cc-border, rgba(128, 128, 128, 0.35));
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.08);
  color: var(--cc-text, #e8eaed);
  font-size: 0.86rem;
}

.pb-switch {
  flex-shrink: 0;
}

.pb-switch input {
  cursor: pointer;
}

.pb-actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.pb-actions .danger:hover {
  color: #ff7b72;
  border-color: rgba(255, 123, 114, 0.5);
}

/* ---------- 预设覆盖开关：本地默认 vs 外部预设 ---------- */
.pb-override {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  width: 100%;
  padding: 0.55rem 0.65rem;
  border: 1px solid rgba(128, 128, 128, 0.22);
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.05);
}

.pb-override.active {
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.45);
  background: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.06);
}

.pb-override-switch {
  margin-top: 1px;
}

.pb-override-text {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.pb-override-text b {
  font-size: 0.82rem;
  font-weight: 600;
}

.pb-override-text span {
  font-size: 0.76rem;
  line-height: 1.6;
  color: var(--cc-text-3, #8a8f98);
}

.pb-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  max-height: 380px;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid rgba(128, 128, 128, 0.2);
  border-radius: 8px;
}

.pb-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.42rem 0.6rem;
}

.pb-row + .pb-row {
  border-top: 1px solid rgba(128, 128, 128, 0.12);
}

.pb-row.skip {
  opacity: 0.55;
}

.pb-idx {
  flex-shrink: 0;
  width: 1.6rem;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-size: 0.72rem;
  color: var(--cc-text-3, #8a8f98);
}

/* 开关样式沿用全局 .gm-switch（开=金色亮，关=灰），勿再覆盖 input */
.pb-entry-switch {
  transform: scale(0.85);
}
/* 不可导入条目：开关置灰不可点，避免误以为勾上就会注入 */
.pb-entry-switch.inert {
  opacity: 0.35;
  pointer-events: none;
}

.pb-main {
  flex: 1;
  min-width: 0;
}

.pb-name {
  font-size: 0.82rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pb-role {
  margin-left: 0.35rem;
  padding: 0 0.3rem;
  border-radius: 4px;
  background: rgba(124, 140, 255, 0.16);
  font-size: 0.68rem;
  color: var(--cc-text-3, #8a8f98);
}

.pb-reason {
  margin-left: 0.35rem;
  font-size: 0.7rem;
  color: #d08770;
}

.pb-preview {
  font-size: 0.72rem;
  color: var(--cc-text-3, #8a8f98);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pb-ops {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.pb-op {
  width: 22px;
  height: 18px;
  border: 1px solid rgba(128, 128, 128, 0.25);
  border-radius: 4px;
  background: transparent;
  color: var(--cc-text-3, #8a8f98);
  font-size: 0.7rem;
  line-height: 1;
  cursor: pointer;
}

.pb-op:hover:not(:disabled) {
  color: var(--cc-text, #e8eaed);
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.5);
}

.pb-op:disabled {
  opacity: 0.35;
  cursor: default;
}

.pb-editor {
  width: 100%;
  margin-top: 0.3rem;
  padding: 0.4rem 0.5rem;
  border: 1px solid rgba(128, 128, 128, 0.25);
  border-radius: 6px;
  background: rgba(128, 128, 128, 0.07);
  color: var(--cc-text, #e8eaed);
  font-size: 0.74rem;
  line-height: 1.55;
  font-family: inherit;
  resize: vertical;
}

.pb-editor:focus {
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.55);
  outline: none;
}

.pb-editor.dirty {
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.7);
  background: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.08);
}

/* 只读条目内容：默认显示，过长折叠到 6 行，点击展开全文 */
.pb-content {
  margin: 0.3rem 0 0;
  padding: 0.4rem 0.5rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: rgba(128, 128, 128, 0.055);
  color: var(--cc-text-2, #b8bcc4);
  font-size: 0.74rem;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  cursor: pointer;
  transition: border-color 0.2s ease, background 0.2s ease;
}

.pb-content:hover {
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.35);
}

.pb-content.clamp {
  display: -webkit-box;
  -webkit-line-clamp: 6;
  line-clamp: 6;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pb-content.empty {
  color: var(--cc-text-3, #8a8f98);
  font-style: italic;
}

.pb-unsaved {
  margin-left: 0.35rem;
  padding: 0 0.3rem;
  border-radius: 4px;
  background: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.2);
  font-size: 0.66rem;
  color: var(--cc-gold, #d4af37);
}

.pb-op-edit.on {
  color: var(--cc-gold, #d4af37);
  border-color: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.65);
  background: rgba(var(--cc-gold-rgb, 124, 140, 255), 0.12);
}



/* ---------- SillyTavern 预设清单 ---------- */
.st-toolbar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.st-sum {
  font-size: 0.78rem;
  color: var(--cc-text-3, #8a8f98);
}
/* ---------- 手机窄屏 ---------- */
@media (max-width: 820px) {
  .imp-head {
    padding: 0.85rem 0.9rem 0.5rem;
    gap: 0.5rem;
  }

  .imp-title h3 {
    font-size: 1rem;
  }

  /* 三个页签在窄屏横排会折成两行，改成不换行 + 可横滑 */
  .imp-tabs {
    padding: 0 0.9rem 0.65rem;
    gap: 0.35rem;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }

  .imp-tabs::-webkit-scrollbar {
    display: none;
  }

  .imp-tab {
    flex: 0 0 auto;
    white-space: nowrap;
    font-size: 0.82rem;
    padding: 0.4rem 0.7rem;
  }

  .imp-body {
    padding: 0.85rem 0.9rem 1.2rem;
    gap: 0.8rem;
  }

  .imp-body.wb-host :deep(.wb-panel) {
    padding: 0.85rem 0.9rem 1.2rem;
    gap: 0.75rem;
  }

  .imp-desc {
    font-size: 0.8rem;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  /* 条目行在窄屏把操作按钮挪到下一行，避免挤成一条 */
  .pb-row {
    flex-wrap: wrap;
  }

  .pb-ops {
    margin-left: auto;
  }
}

</style>
