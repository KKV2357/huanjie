<template>
  <div class="tc-panel">
    <section class="tc-card">
      <header class="tc-head">
        <div>
          <h3>正则脚本</h3>
          <p>
            按酒馆「正则」扩展的格式执行：作用位置、仅显示 / 仅发送、编辑时运行、深度区间与 trim 串都照原样。可导入酒馆导出的 JSON、角色卡内嵌脚本与预设内嵌脚本。
          </p>
          <p class="tc-note">
            这里<strong>只列当前预设内嵌的正则</strong>：导入时自动打开（作者标了停用的除外），换预设就换成那一份，不会两套叠着跑。下方「当前预设落位」能看到生效的是哪份。手动导入和角色卡脚本不跟预设切换，一直都在，由你控制。
          </p>
        </div>
        <div class="tc-actions">
          <button class="cc-btn small" type="button" @click="pickRegex"><Upload :size="13" /> 导入</button>
          <button class="cc-btn small" type="button" :disabled="!scripts.length" @click="exportRegex">
            <Download :size="13" /> 导出
          </button>
        </div>
      </header>
      <input ref="regexInput" type="file" accept=".json,application/json" hidden @change="onRegexFile" />

      <p v-if="!scripts.length" class="tc-empty">
        当前预设「{{ activePresetName }}」没有内嵌正则（其它预设的正则已按作用域隐藏，切回对应预设会自动出现）。
        若这份预设本应带正则，请到「预设管理」用酒馆原始 JSON 重新导入一次。
      </p>

      <ul v-else class="tc-list">
        <li v-for="s in scripts" :key="s.id" class="tc-item">
          <div class="tc-item-row">
            <label class="gm-switch">
              <input type="checkbox" :checked="!s.disabled" @change="toggle(s, $event)" />
              <span></span>
            </label>
            <span class="tc-name">{{ s.scriptName }}</span>
            <span v-for="p in s.placement" :key="p" class="tc-tag">{{ PLACEMENT_LABEL[p] || p }}</span>
            <span v-if="s.markdownOnly" class="tc-tag">仅显示</span>
            <span v-if="s.promptOnly" class="tc-tag">仅发送</span>
            <span v-if="s.minDepth !== null || s.maxDepth !== null" class="tc-tag">
              深度 {{ s.minDepth ?? '-' }}~{{ s.maxDepth ?? '-' }}
            </span>
            <span class="tc-src">{{ sourceLabel(s) }}</span>
            <span class="tc-spacer"></span>
            <button class="tc-link" type="button" @click="toggleEdit(s.id)">
              {{ editing === s.id ? '收起' : '编辑' }}
            </button>
            <button class="tc-link danger" type="button" @click="remove(s)">删除</button>
          </div>
          <div v-if="editing === s.id" class="tc-edit">
            <label>名称<input v-model="draft.scriptName" type="text" /></label>
            <label>查找正则<input v-model="draft.findRegex" type="text" spellcheck="false" /></label>
            <label>替换为<input v-model="draft.replaceString" type="text" spellcheck="false" /></label>
            <div class="tc-edit-row">
              <button class="cc-btn small" type="button" @click="saveEdit(s)">保存</button>
              <span class="tc-hint" v-pre>支持 /pattern/flags、{{match}}、$1、$&lt;name&gt;</span>
            </div>
          </div>
          <p v-else class="tc-preview">{{ s.findRegex }} → {{ s.replaceString || '（删除匹配）' }}</p>
        </li>
      </ul>
    </section>

    <section class="tc-card">
      <header class="tc-head">
        <div>
          <h3>世界书全局设置</h3>
          <p>对应酒馆的世界书设置项。条目级的 scanDepth、大小写与全词匹配设置将覆盖此处的默认值。</p>
        </div>
      </header>
      <div class="tc-form">
        <label>
          <span>扫描深度（条）</span>
          <input v-model.number="wi.globalScanDepth" type="number" min="0" max="20" @change="saveWi" />
        </label>
        <label>
          <span>递归步数上限（0 为不限）</span>
          <input v-model.number="wi.recursionDepth" type="number" min="0" max="6" @change="saveWi" />
        </label>
        <label>
          <span>token 预算（%）</span>
          <input v-model.number="wi.budgetPercent" type="number" min="1" max="80" @change="saveWi" />
        </label>
        <label>
          <span>预算硬上限（0 为不限）</span>
          <input v-model.number="wi.budgetCap" type="number" min="0" max="200000" step="100" @change="saveWi" />
        </label>
        <label>
          <span>最少激活条目数</span>
          <input v-model.number="wi.minActivations" type="number" min="0" max="50" @change="saveWi" />
        </label>
        <label>
          <span>为此项提高扫描上限</span>
          <input v-model.number="wi.minActivationsDepthMax" type="number" min="0" max="200" @change="saveWi" />
        </label>
        <label>
          <span>上下文 token</span>
          <input v-model.number="wi.contextTokens" type="number" min="2000" max="200000" step="1000" @change="saveWi" />
        </label>
        <label class="tc-check">
          <input v-model="wi.globalMatchWholeWords" type="checkbox" @change="saveWi" />
          <span>全词匹配</span>
        </label>
        <label class="tc-check">
          <input v-model="wi.globalCaseSensitive" type="checkbox" @change="saveWi" />
          <span>区分大小写</span>
        </label>
        <label class="tc-check">
          <input v-model="wi.recursive" type="checkbox" @change="saveWi" />
          <span>启用递归扫描</span>
        </label>
        <label class="tc-check">
          <input v-model="wi.useGroupScoring" type="checkbox" @change="saveWi" />
          <span>分组按命中分加权</span>
        </label>
        <label class="tc-check">
          <input v-model="wi.includeEntryNames" type="checkbox" @change="saveWi" />
          <span>注入时包含条目标题（酒馆默认关闭）</span>
        </label>
      </div>
    </section>

    <section class="tc-card">
      <header class="tc-head">
        <div>
          <h3>当前预设落位</h3>
          <p>存在原始酒馆 JSON 时按 prompt_order 逐条执行；marker（角色描述、剧情背景、玩家设定）由游戏状态填充。</p>
        </div>
        <button class="cc-btn small" type="button" @click="refreshPlan">刷新</button>
      </header>
      <div class="tc-stats">
        <span>生效预设：<b>{{ activePresetName }}</b></span>
        <span>条目 {{ plan.total }}</span>
        <span>进系统提示 {{ plan.inSystem }}</span>
        <span>按深度注入 {{ plan.injected }}</span>
        <span>未参与 {{ plan.skipped }}</span>
        <span>内嵌正则 {{ plan.regexCount }}</span>
      </div>
      <p v-if="Object.keys(plan.sampling).length" class="tc-hint">
        预设声明采样参数：{{ Object.entries(plan.sampling).map(([k, v]) => `${k}=${v}`).join('，') }}
      </p>
      <p v-else class="tc-hint">该预设没有声明采样参数（或不是酒馆预设）。</p>
    </section>

  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Upload, Download } from 'lucide-vue-next'
import { toast } from '@/shared/utils/toast'
import {
  applyPresetRegexScope,
  createRegexScript,
  describeRegexSync,
  exportRegexScripts,
  getActiveRegexPresetId,
  getVisibleRegexScripts,
  importRegexScripts,
  removeRegexScript,
  setRegexEnabled,
  subscribeRegexScope,
  syncEmbeddedRegex,
  upsertRegexScript,
  PLACEMENT_LABEL
} from '@/engine/ai/tavern/regexEngine'
import { loadWorldInfoSettings, saveWorldInfoSettings, type WorldInfoSettings } from '@/engine/rules/world/worldBookService'
import { describeActivePlan, listPresets } from '@/engine/prompt/library/stPresetLibrary'
import type { StRegexScript } from '@/engine/ai/tavern/types'

const regexInput = ref<HTMLInputElement>()
const scripts = ref<StRegexScript[]>([])
const activePresetName = ref('（无）')
const editing = ref<string | null>(null)
const draft = reactive<StRegexScript>(createRegexScript())

const wi = reactive<WorldInfoSettings>(loadWorldInfoSettings())
const plan = reactive(describeActivePlan())

/**
 * 只显示「当前生效预设」的内嵌正则 + 手动导入/角色卡脚本。
 * 别的预设的正则不在这里列——它们只是躺在统一池里，切回对应预设时会自动出现并开启。
 */
const refresh = () => {
  const presetId = getActiveRegexPresetId()
  scripts.value = getVisibleRegexScripts(presetId)
  activePresetName.value = listPresets().find((p) => p.id === presetId)?.name || '（无）'
  // 列表换成别的预设后，正在编辑的行可能已不在列表里，收起编辑态避免草稿串行
  if (editing.value && !scripts.value.some((s) => s.id === editing.value)) editing.value = null
}
const refreshPlan = () => Object.assign(plan, describeActivePlan())

let unsubscribeScope: (() => void) | null = null

onMounted(() => {
  refresh()
  refreshPlan()
  // 预设切换 / 启停 / 自动 NSFW 通道切换后，作用域一变就重列，做到「切预设即换正则」
  unsubscribeScope = subscribeRegexScope(() => { refresh(); refreshPlan() })
})
onBeforeUnmount(() => unsubscribeScope?.())

const pickRegex = () => regexInput.value?.click()

const onRegexFile = async (evt: Event) => {
  const input = evt.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    // [预设正则归属] 从「正则」面板导入预设 JSON 时，按名字认领到已有预设。
    // 以前这里一律写成 global，导致这些正则永远不参与预设切换，切到别份照样跑。
    let parsed: unknown = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    const importedName = parsed && typeof parsed === 'object'
      ? String((parsed as Record<string, unknown>).name || '')
      : ''
    const matched = importedName ? listPresets().find((p) => p.name === importedName) : null
    if (parsed && matched) {
      const sync = syncEmbeddedRegex(parsed, 'preset', { presetId: matched.id })
      // 若导入的正是当前生效预设，按它的作用域把开关对齐；
      // 否则新脚本会留着作者写的默认态，显示成开、执行层却因归属不匹配被跳过。
      applyPresetRegexScope(getActiveRegexPresetId())
      const note = describeRegexSync(sync)
      if (note) toast.success(`已归入预设「${matched.name}」：${note}`)
      else toast.error('这份预设里没有识别到可导入的正则')
    } else {
      const res = importRegexScripts(text, 'global')
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    }
    refresh()
    refreshPlan()
  } catch (err) {
    toast.error('读取失败：' + (err instanceof Error ? err.message : '未知错误'))
  } finally {
    input.value = ''
  }
}

const exportRegex = () => {
  const blob = new Blob([exportRegexScripts()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `regex-scripts-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}

const toggle = (s: StRegexScript, evt: Event) => {
  setRegexEnabled(s.id, (evt.target as HTMLInputElement).checked)
  refresh()
}

const remove = (s: StRegexScript) => {
  if (!confirm(`删除正则脚本「${s.scriptName}」？`)) return
  removeRegexScript(s.id)
  refresh()
  toast.success('已删除')
}

const toggleEdit = (id: string) => {
  if (editing.value === id) {
    editing.value = null
    return
  }
  const s = scripts.value.find((x) => x.id === id)
  if (!s) return
  Object.assign(draft, JSON.parse(JSON.stringify(s)))
  editing.value = id
}

const saveEdit = (s: StRegexScript) => {
  upsertRegexScript({ ...s, scriptName: draft.scriptName, findRegex: draft.findRegex, replaceString: draft.replaceString })
  editing.value = null
  refresh()
  toast.success('脚本已保存')
}

const saveWi = () => {
  saveWorldInfoSettings({ ...wi })
  toast.success('世界书设置已保存')
}

const sourceLabel = (s: StRegexScript) => {
  if (s.__source === 'preset') return s.__presetId ? '预设内嵌' : '预设内嵌·未绑定'
  if (s.__source === 'character') return `角色卡${s.__characterName ? '·' + s.__characterName : ''}`
  return '手动导入'
}
</script>

<style scoped>
.tc-panel {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  /* 与 .dbp / .slp 同理：设置页 .cards 是自动网格，整块面板要跨满一行 */
  grid-column: 1 / -1;
}
.tc-card {
  border: 1px solid var(--cc-border, #30363d);
  border-radius: 12px;
  padding: 1rem 1.1rem;
  background: var(--cc-panel, rgba(255, 255, 255, 0.03));
}
.tc-head {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: flex-start;
  flex-wrap: wrap;
}
.tc-head h3 {
  margin: 0 0 0.3rem;
  font-size: 0.98rem;
}
.tc-head p {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.65;
  color: var(--cc-text-dim, #8b949e);
  max-width: 62ch;
}
.tc-note {
  margin-top: 0.35rem !important;
  padding-left: 0.6rem;
  border-left: 2px solid var(--cc-accent, #4f8cff);
  color: var(--cc-text, #c9d1d9) !important;
  opacity: 0.9;
}
.tc-note strong {
  color: var(--cc-accent, #4f8cff);
}
.tc-actions {
  display: flex;
  gap: 0.4rem;
}
.tc-empty {
  margin: 0.8rem 0 0;
  font-size: 0.8rem;
  color: var(--cc-text-dim, #8b949e);
}
.tc-list {
  list-style: none;
  margin: 0.75rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.tc-item {
  border: 1px solid var(--cc-border, #30363d);
  border-radius: 9px;
  padding: 0.5rem 0.6rem;
}
.tc-item-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
  font-size: 0.8rem;
}
.tc-name {
  font-weight: 600;
}
.tc-tag {
  font-size: 0.68rem;
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  background: rgba(76, 181, 174, 0.14);
  color: var(--cc-accent, #4cb5ae);
}
.tc-src {
  font-size: 0.68rem;
  color: var(--cc-text-dim, #8b949e);
}
.tc-spacer {
  flex: 1;
}
.tc-link {
  background: none;
  border: none;
  color: var(--cc-accent, #4cb5ae);
  font-size: 0.75rem;
  cursor: pointer;
  padding: 0.1rem 0.2rem;
}
.tc-link.danger {
  color: #d98a8a;
}
.tc-preview {
  margin: 0.35rem 0 0;
  font-size: 0.72rem;
  font-family: ui-monospace, monospace;
  color: var(--cc-text-dim, #8b949e);
  word-break: break-all;
}
.tc-edit {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin-top: 0.5rem;
}
.tc-edit label {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.72rem;
  color: var(--cc-text-dim, #8b949e);
}
.tc-edit input {
  padding: 0.35rem 0.45rem;
  border-radius: 6px;
  border: 1px solid var(--cc-border, #30363d);
  background: var(--cc-input, rgba(0, 0, 0, 0.2));
  color: var(--cc-text, #e8eaed);
  font-family: ui-monospace, monospace;
  font-size: 0.76rem;
}
.tc-edit-row {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}
.tc-hint {
  font-size: 0.72rem;
  color: var(--cc-text-dim, #8b949e);
}
.tc-form {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 0.6rem;
  margin-top: 0.8rem;
}
.tc-form label {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.72rem;
  color: var(--cc-text-dim, #8b949e);
}
.tc-form input[type='number'] {
  padding: 0.35rem 0.45rem;
  border-radius: 6px;
  border: 1px solid var(--cc-border, #30363d);
  background: var(--cc-input, rgba(0, 0, 0, 0.2));
  color: var(--cc-text, #e8eaed);
}
.tc-check {
  flex-direction: row !important;
  align-items: center;
  gap: 0.4rem !important;
}
.tc-stats {
  display: flex;
  gap: 0.8rem;
  flex-wrap: wrap;
  margin: 0.7rem 0 0.4rem;
  font-size: 0.78rem;
  color: var(--cc-text-dim, #8b949e);
}
</style>
