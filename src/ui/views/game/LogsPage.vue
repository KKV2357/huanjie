<!--
  运行日志：查看并导出 Electron 落盘的 data/logs/app-YYYY-MM-DD.txt

  日志由主进程写入（渲染进程 console、崩溃、加载失败都会进来），
  这里通过 huanJieBridge 读尾部；浏览器 / 手机端没有这个通道，给明确降级提示。
-->
<template>
  <div class="log-page">
    <div class="log-body">
      <aside class="log-files">
        <div class="files-head">
          <b>日志文件</b>
          <button type="button" class="cc-btn small" :disabled="loading" @click="loadFiles">刷新</button>
        </div>
        <p v-if="listResult.dir" class="files-path" :title="listResult.dir">{{ listResult.dir }}</p>
        <ul v-if="files.length" class="file-list">
          <li v-for="f in files" :key="f.name">
            <button
              type="button"
              class="file-item"
              :class="{ active: f.name === selectedName }"
              @click="selectFile(f.name)"
            >
              <span class="file-name">{{ f.name }}</span>
              <span class="file-meta">{{ formatSize(f.size) }} · {{ formatDate(f.mtime) }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="log-empty">{{ listResult.error || '还没有日志文件' }}</p>
      </aside>

      <section class="log-view">
        <div class="view-toolbar">
          <input v-model="keyword" class="cc-input search" placeholder="搜索关键字（如 生图 / error / API）" />
          <div class="level-chips">
            <button
              v-for="lv in LEVELS"
              :key="lv.key"
              type="button"
              class="chip"
              :class="{ active: level === lv.key }"
              @click="level = lv.key"
            >{{ lv.label }}</button>
          </div>
          <label class="auto-toggle"><input v-model="autoRefresh" type="checkbox" /> 自动刷新</label>
        </div>

        <div class="view-meta">
          <span v-if="selectedName">
            {{ selectedName }} · 显示 {{ visibleLines.length }} / {{ parsedLines.length }} 行
            <template v-if="keyword || level !== 'all'">（已筛选）</template>
          </span>
          <span v-else>请从左侧选择一份日志</span>
          <button
            v-if="readResult && readResult.truncated"
            type="button"
            class="cc-btn small"
            :disabled="loading"
            @click="loadMore"
          >
            加载更多（已读 {{ Math.round(bytesLimit / 1024) }} KB / 共 {{ formatSize(readResult.totalBytes) }}）
          </button>
        </div>

        <p v-if="errorMsg" class="log-error">{{ errorMsg }}</p>
        <p v-else-if="!selectedName" class="log-empty big">选中左侧日志文件后，这里会显示最近几分钟到几小时的记录</p>
        <p v-else-if="!visibleLines.length" class="log-empty big">没有匹配的行，试试换个关键字或级别</p>
        <div v-else class="log-lines">
          <div v-for="row in visibleLines" :key="row.i" class="log-line" :class="'lv-' + row.level">
            <span class="ln">{{ row.i + 1 }}</span>
            <span class="ts">{{ row.time }}</span>
            <span class="lv">{{ row.level }}</span>
            <span class="txt" v-html="highlight(row.text)"></span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Download, FolderOpen, RefreshCw } from 'lucide-vue-next'
import { usePageActions } from '@/app/composables/usePageActions'
import {
  exportAppLogs,
  listAppLogs,
  openAppLogDir,
  readAppLog,
  type AppLogFile,
  type AppLogListResult,
  type AppLogReadResult,
} from '@/platform/native/appLogService'
import { toast } from '@/shared/utils/toast'

defineOptions({ name: 'LogsPage' })

const LEVELS = [
  { key: 'all', label: '全部' },
  { key: 'error', label: '错误' },
  { key: 'warning', label: '警告' },
  { key: 'info', label: '信息' },
  { key: 'other', label: '其它' },
] as const

type LevelKey = typeof LEVELS[number]['key']

interface LogLine {
  i: number
  time: string
  level: string
  text: string
  raw: string
}

const files = ref<AppLogFile[]>([])
const listResult = ref<AppLogListResult>({ ok: false, files: [] })
const selectedName = ref('')
const readResult = ref<AppLogReadResult | null>(null)
const keyword = ref('')
const level = ref<LevelKey>('all')
const autoRefresh = ref(false)
const loading = ref(false)
const errorMsg = ref('')
/** 一次读多少字节（尾部）；点「加载更多」翻倍，上限在主进程钳制 */
const bytesLimit = ref(256 * 1024)

const parsedLines = computed<LogLine[]>(() => {
  const text = String(readResult.value?.content || '')
  return text.split(/\r?\n/).map((raw, i) => {
    const m = raw.match(/^(\d{2}:\d{2}:\d{2}\.\d{3})\s+\[([^\]]+)\]\s?(.*)$/)
    if (!m) return { i, time: '', level: 'plain', text: raw, raw }
    return { i, time: m[1], level: m[2].toLowerCase(), text: m[3], raw }
  })
})

function levelOf(row: LogLine): string {
  if (row.level === 'error' || row.level === 'fatal') return 'error'
  if (row.level === 'warning' || row.level === 'warn') return 'warning'
  if (row.level === 'info' || row.level === 'log' || row.level === 'system') return 'info'
  return 'other'
}

const visibleLines = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  const selected = level.value
  // 日志行最多几千行，渲染前再截一次，防止极端情况下撑爆 DOM
  return parsedLines.value.filter((row) => {
    if (selected !== 'all' && levelOf(row) !== selected) return false
    return !q || row.raw.toLowerCase().includes(q)
  }).slice(0, 5000)
})

const escapeHtml = (text: string) => text
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

/** 先转义再高亮，日志内容是本机文本，但也不能直接 v-html 原始字符串 */
function highlight(text: string): string {
  const safe = escapeHtml(text)
  const q = keyword.value.trim()
  if (!q) return safe
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return safe.replace(new RegExp(escaped, 'gi'), (m) => `<mark>${m}</mark>`)
}

const formatSize = (bytes: number) => {
  const n = Number(bytes) || 0
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

const formatDate = (mtime: number) => {
  const d = new Date(Number(mtime) || 0)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const loadFiles = async () => {
  loading.value = true
  errorMsg.value = ''
  listResult.value = await listAppLogs()
  files.value = listResult.value.files || []
  if (!listResult.value.ok && listResult.value.error) errorMsg.value = listResult.value.error
  // 默认打开最新一份；选中的那份被清掉时也回落到最新
  if (!files.value.some((f) => f.name === selectedName.value)) {
    selectedName.value = files.value[0]?.name || ''
    if (selectedName.value) await loadContent()
  }
  loading.value = false
}

const loadContent = async () => {
  if (!selectedName.value) return
  errorMsg.value = ''
  const result = await readAppLog(selectedName.value, bytesLimit.value)
  readResult.value = result
  if (!result.ok && result.error) errorMsg.value = result.error
}

const selectFile = async (name: string) => {
  if (name === selectedName.value) return
  selectedName.value = name
  bytesLimit.value = 256 * 1024
  keyword.value = ''
  level.value = 'all'
  await loadContent()
}

const loadMore = async () => {
  bytesLimit.value = Math.min(bytesLimit.value * 4, 8 * 1024 * 1024)
  await loadContent()
}

const exportCurrent = async () => {
  const result = await exportAppLogs(selectedName.value ? [selectedName.value] : undefined)
  if (result.canceled) return
  if (result.ok) toast.success(`已导出 ${result.count || 1} 份日志：${result.path}`)
  else toast.error(result.error || '导出失败')
}

const exportRecent = async () => {
  const result = await exportAppLogs()
  if (result.canceled) return
  if (result.ok) toast.success(`已导出最近 ${result.count || 3} 份日志：${result.path}`)
  else toast.error(result.error || '导出失败')
}

const openDir = async () => {
  const result = await openAppLogDir()
  if (result.ok) return
  toast.error(result.error || '打开日志目录失败')
}

usePageActions(() => [
  { key: 'refresh', title: '刷新', icon: RefreshCw, onClick: () => { void loadFiles(); void loadContent() } },
  { key: 'export', title: '导出当前', icon: Download, onClick: () => { void exportCurrent() }, disabled: !selectedName.value },
  { key: 'export-recent', title: '导出近期', icon: Download, onClick: () => { void exportRecent() } },
  { key: 'open-dir', title: '打开目录', icon: FolderOpen, onClick: () => { void openDir() } },
])

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void loadFiles()
  timer = setInterval(() => {
    if (autoRefresh.value && selectedName.value) void loadContent()
  }, 10_000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<style scoped>
.log-page { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--cc-text, #e8eaed); }
.log-body { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 0.8rem; flex: 1; min-height: 0; }
.log-files { display: flex; flex-direction: column; min-height: 0; padding: 0.7rem; border: 1px solid var(--cc-border); border-radius: 8px; background: var(--cc-inset); }
.files-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.45rem; font-size: 0.88rem; }
.files-path { margin: 0 0 0.5rem; font-size: 0.7rem; color: var(--cc-text-3); word-break: break-all; }
.file-list { flex: 1; min-height: 0; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.file-item { display: flex; width: 100%; flex-direction: column; gap: 0.16rem; padding: 0.45rem 0.55rem; border: 1px solid transparent; border-radius: 6px; background: none; color: var(--cc-text-2); font-family: inherit; text-align: left; cursor: pointer; }
.file-item:hover { background: rgba(128, 128, 128, 0.12); }
.file-item.active { border-color: rgba(var(--cc-gold-rgb), 0.6); background: rgba(var(--cc-gold-rgb), 0.12); color: var(--cc-text); }
.file-name { font-size: 0.8rem; font-weight: 500; }
.file-meta { font-size: 0.7rem; color: var(--cc-text-3); }
.log-view { display: flex; flex-direction: column; min-width: 0; min-height: 0; border: 1px solid var(--cc-border); border-radius: 8px; background: var(--cc-inset); }
.view-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 0.6rem; padding: 0.6rem 0.75rem; border-bottom: 1px solid var(--cc-border); }
.search { flex: 1; min-width: 180px; }
.level-chips { display: flex; gap: 0.25rem; }
.chip { padding: 0.28rem 0.55rem; border: 1px solid var(--cc-border); border-radius: 12px; background: none; color: var(--cc-text-3); font-family: inherit; font-size: 0.74rem; cursor: pointer; }
.chip.active { border-color: rgba(var(--cc-gold-rgb), 0.6); background: rgba(var(--cc-gold-rgb), 0.14); color: var(--cc-text); }
.auto-toggle { display: flex; align-items: center; gap: 0.3rem; font-size: 0.76rem; color: var(--cc-text-3); white-space: nowrap; }
.view-meta { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.35rem 0.75rem; font-size: 0.74rem; color: var(--cc-text-3); }
.log-lines { flex: 1; min-height: 0; padding: 0.4rem 0.2rem 0.8rem; overflow: auto; font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.55; }
.log-line { display: flex; gap: 0.6rem; padding: 0 0.5rem; white-space: pre-wrap; word-break: break-all; }
.log-line:hover { background: rgba(128, 128, 128, 0.08); }
.ln { flex: none; width: 3.2rem; text-align: right; color: var(--cc-text-3); opacity: 0.65; user-select: none; }
.ts { flex: none; color: var(--cc-text-3); }
.lv { flex: none; width: 4.6rem; text-transform: uppercase; }
.txt { min-width: 0; white-space: pre-wrap; }
.lv-error .lv, .lv-error .txt { color: #ff6b6b; }
.lv-warning .lv, .lv-warning .txt { color: #e5a13a; }
.lv-info .lv { color: #6fa8ff; }
.lv-system .lv { color: #b28cff; }
.log-line mark { padding: 0 1px; background: rgba(var(--cc-gold-rgb), 0.5); color: var(--cc-text); }
.log-empty { margin: 0.6rem 0; font-size: 0.8rem; color: var(--cc-text-3); }
.log-empty.big { flex: 1; display: flex; align-items: center; justify-content: center; text-align: center; padding: 1.5rem; }
.log-error { margin: 0.4rem 0.75rem; padding: 0.5rem 0.7rem; border: 1px solid rgba(255, 107, 107, 0.5); border-radius: 6px; color: #ff8b8b; font-size: 0.8rem; }
/* 窄窗口先收窄文件列，尽量保持左右两列；只有很窄时才改成上下排。
   原来 768px 就拆成单列且把列表钳到 180px，普通缩放的桌面窗口也会中招，
   表现就是「日志文件框只有一小条」。 */
@media (max-width: 900px) { .log-body { grid-template-columns: 200px minmax(0, 1fr); } }
@media (max-width: 600px) {
  /* 单列时给两行明确高度：上排固定 32vh，下排占满剩余。
     只写 max-height 会让 grid 的 auto 行继续拉伸，日志面板上方出现一大块空白。 */
  .log-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 32vh minmax(0, 1fr);
  }
  .log-files { max-height: none; }
  .view-toolbar, .view-meta { flex-shrink: 0; }
}
</style>
