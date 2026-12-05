<template>
  <div class="wb-panel">
    <header class="wb-head">
      <div class="wb-title">
        <BookMarked :size="18" />
        <h3>世界书</h3>
        <span class="wb-stats">{{ stats.enabled }} / {{ stats.total }} 条启用</span>
      </div>
      <div class="wb-actions">
        <button type="button" class="cc-btn small" @click="pickFile">
          <Upload :size="14" /><span>导入 JSON</span>
        </button>
        <button type="button" class="cc-btn small" :disabled="!book.entries.length" @click="exportJson">
          <Download :size="14" /><span>导出</span>
        </button>
        <button type="button" class="cc-btn small danger" :disabled="!book.entries.length" @click="clearAll">
          <Trash2 :size="14" /><span>清空</span>
        </button>
        <button v-if="closable" type="button" class="cc-btn small ghost" @click="emit('close')">关闭</button>
      </div>
    </header>

    <input
      ref="fileInput"
      type="file"
      accept=".json,application/json"
      hidden
      @change="onFile"
    />

    <!-- [本地改造] 多本世界书：下拉切换当前生效的书，可新建 / 重命名 / 删除 -->
    <div class="wb-books">
      <select class="wb-book-select" :value="activeBookId" @change="onBookChange">
        <option :value="NO_BOOK_ID">默认（不使用世界书）</option>
        <option v-for="b in books" :key="b.id" :value="b.id">{{ b.name }}（{{ b.count }} 条）</option>
      </select>
      <button type="button" class="cc-btn small" title="新建一本空世界书" @click="onAddBook">＋ 新建</button>
      <button type="button" class="cc-btn small" :disabled="!activeBookId" title="重命名当前书" @click="onRenameBook">重命名</button>
      <button type="button" class="cc-btn small danger" :disabled="!activeBookId" title="删除当前书" @click="onDeleteBook">
        <Trash2 :size="13" />
      </button>
    </div>

    <p class="wb-hint">
      按 SillyTavern 世界书语义工作：条目关键词命中当前输入或近期正文时，其内容会注入给 AI；
      标记「常驻」的条目每回合都注入。新存档开局时会自动带上当前世界书
      （选「默认（不使用世界书）」则开局与每回合都不注入）。支持导入 ST 的
      <code>entries</code> 结构或直接的条目数组（导入会创建一本新书并自动切换）。
    </p>

    <!-- 空选项：不绑定任何世界书 -->
    <div v-if="!activeBookId" class="wb-empty">
      <BookOpen :size="28" />
      <p>当前是「默认（不使用世界书）」：开局与每回合都不会注入世界书内容。</p>
      <p class="wb-empty-sub">在下方点「导入 JSON」或「＋ 新建」即可绑定一本书。</p>
    </div>

    <div v-else-if="!book.entries.length" class="wb-empty">
      <BookOpen :size="28" />
      <p>还没有条目，点「导入 JSON」添加。</p>
    </div>

    <ul v-else class="wb-list">
      <li v-for="e in book.entries" :key="e.uid" class="wb-item">
        <div class="wb-item-head">
          <label class="gm-switch wb-switch" :title="!e.disable ? '已启用' : '已停用'">
            <input type="checkbox" :checked="!e.disable" @change="onToggle(e, $event)" />
            <span></span>
          </label>
          <span class="wb-item-title">{{ e.comment }}</span>
          <span v-if="e.constant" class="wb-tag wb-tag-const">常驻</span>
          <span v-if="e.position === 4" class="wb-tag">深度 {{ e.depth }}</span>
          <span v-if="e.group" class="wb-tag">组 {{ e.group }}</span>
          <span v-if="e.useProbability && e.probability < 100" class="wb-tag">{{ e.probability }}%</span>
          <span v-for="k in e.key.slice(0, 4)" :key="k" class="wb-key">{{ k }}</span>
          <span v-if="e.key.length > 4" class="wb-key wb-key-more">+{{ e.key.length - 4 }}</span>
          <span class="wb-spacer"></span>
          <button type="button" class="wb-del" title="删除此条" @click="onRemove(e)">
            <Trash2 :size="14" />
          </button>
        </div>
        <p
          class="wb-item-content"
          :class="{ clamp: !expanded.has(e.uid) }"
          @click="toggleExpand(e.uid)"
        >{{ e.content }}</p>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { BookMarked, BookOpen, Upload, Download, Trash2 } from 'lucide-vue-next'
import { toast } from '@/shared/utils/toast'
import {
  loadWorldBook,
  importWorldBookJson,
  exportWorldBookJson,
  toggleEntry,
  removeEntry,
  clearWorldBook,
  getWorldBookStats,
  listBooks,
  getActiveBookId,
  setActiveBook,
  addBook,
  deleteBook,
  renameBook,
  NO_BOOK_ID,
  type WorldBook,
  type WorldBookEntry
} from '@/engine/rules/world/worldBookService'

withDefaults(defineProps<{ closable?: boolean }>(), { closable: false })
const emit = defineEmits<{ close: [] }>()

const fileInput = ref<HTMLInputElement>()
const book = ref<WorldBook>(loadWorldBook())
const stats = reactive(getWorldBookStats())
const expanded = reactive(new Set<number>())

// [本地改造] 多本世界书（activeBookId 为空 = 选择了「默认（不使用世界书）」）
const books = ref(listBooks())
const activeBookId = ref(getActiveBookId())

const refresh = () => {
  book.value = loadWorldBook()
  Object.assign(stats, getWorldBookStats())
  books.value = listBooks()
  activeBookId.value = getActiveBookId()
}

onMounted(refresh)

const onBookChange = (evt: Event) => {
  // 允许切到空选项（不使用世界书）
  setActiveBook((evt.target as HTMLSelectElement).value)
  refresh()
}

const onAddBook = () => {
  const name = window.prompt('新世界书名称：', '新世界书')
  if (name === null) return
  addBook(name)
  refresh()
  toast.success(`已创建世界书「${name.trim() || '新世界书'}」`)
}

const onRenameBook = () => {
  if (!book.value.id) return
  const name = window.prompt('重命名世界书：', book.value.name)
  if (name === null || !name.trim()) return
  renameBook(book.value.id, name)
  refresh()
}

const onDeleteBook = () => {
  if (!book.value.id) return
  if (!window.confirm(`确定删除世界书「${book.value.name}」？此操作不可恢复。`)) return
  deleteBook(book.value.id)
  refresh()
  toast.success('世界书已删除')
}

const pickFile = () => fileInput.value?.click()

const onFile = async (evt: Event) => {
  const input = evt.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    const result = importWorldBookJson(text, file.name)
    if (!result.ok) {
      toast.error(result.error || '导入失败')
      return
    }
    refresh()
    const extra = result.skipped > 0 ? `，跳过 ${result.skipped} 条` : ''
    toast.success(`已导入 ${result.imported} 条世界设定${extra}`)
    result.warnings.forEach((w) => toast.info(w))
  } catch (err) {
    toast.error('读取文件失败：' + (err instanceof Error ? err.message : '未知错误'))
  } finally {
    input.value = ''
  }
}

const exportJson = () => {
  try {
    const text = exportWorldBookJson()
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `worldbook-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success('世界书已导出')
  } catch (err) {
    toast.error('导出失败：' + (err instanceof Error ? err.message : '未知错误'))
  }
}

const clearAll = () => {
  if (!confirm(`确定清空全部 ${stats.total} 条世界设定吗？此操作不可撤销。`)) return
  clearWorldBook()
  refresh()
  toast.success('世界书已清空')
}

const onToggle = (entry: WorldBookEntry, evt: Event) => {
  const checked = (evt.target as HTMLInputElement).checked
  toggleEntry(entry.uid, checked)
  refresh()
}

const onRemove = (entry: WorldBookEntry) => {
  removeEntry(entry.uid)
  refresh()
  toast.success(`已删除「${entry.comment}」`)
}

const toggleExpand = (uid: number) => {
  if (expanded.has(uid)) expanded.delete(uid)
  else expanded.add(uid)
}
</script>

<style scoped>
.wb-panel {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  padding: 1.25rem 1.4rem 1.6rem;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  color: var(--cc-text, #e8eaed);
}

.wb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.wb-title {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.wb-title h3 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
}

.wb-stats {
  font-size: 0.8rem;
  color: var(--cc-text-3, #8a8f98);
}

.wb-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.wb-books {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0 1.4rem;
}

.wb-book-select {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 0.5rem;
  border: 1px solid rgba(128, 128, 128, 0.35);
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.08);
  color: var(--cc-text, #e8eaed);
  font-size: 0.85rem;
}

.wb-hint {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.7;
  color: var(--cc-text-3, #8a8f98);
}

.wb-hint code {
  padding: 0.05rem 0.3rem;
  border-radius: 4px;
  background: rgba(128, 128, 128, 0.16);
  font-size: 0.9em;
}

.wb-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  padding: 3rem 1rem;
  color: var(--cc-text-3, #8a8f98);
  font-size: 0.88rem;
}

.wb-empty p {
  margin: 0;
}

.wb-empty-sub {
  font-size: 0.8rem;
  opacity: 0.75;
}

.wb-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.wb-item {
  border: 1px solid rgba(128, 128, 128, 0.22);
  border-radius: 10px;
  padding: 0.7rem 0.85rem;
  background: rgba(128, 128, 128, 0.05);
}

.wb-item-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.wb-switch {
  margin-right: 0.15rem;
}

.wb-item-title {
  font-size: 0.9rem;
  font-weight: 600;
}

.wb-spacer {
  flex: 1;
}

.wb-tag {
  font-size: 0.72rem;
  padding: 0.1rem 0.42rem;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 128, 0.4);
  color: var(--cc-text-3, #8a8f98);
}

.wb-tag-const {
  border-color: rgba(212, 175, 55, 0.55);
  color: #d4af37;
}

.wb-key {
  font-size: 0.72rem;
  padding: 0.1rem 0.42rem;
  border-radius: 999px;
  background: rgba(124, 140, 255, 0.14);
  color: #9aa5ff;
  max-width: 8rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-key-more {
  background: rgba(128, 128, 128, 0.18);
  color: var(--cc-text-3, #8a8f98);
}

.wb-del {
  border: none;
  background: transparent;
  color: var(--cc-text-3, #8a8f98);
  cursor: pointer;
  padding: 0.2rem;
  border-radius: 6px;
  display: inline-flex;
  transition: color 0.2s ease, background 0.2s ease;
}

.wb-del:hover {
  color: #ff7b72;
  background: rgba(255, 123, 114, 0.12);
}

.wb-item-content {
  margin: 0.5rem 0 0;
  font-size: 0.84rem;
  line-height: 1.75;
  color: var(--cc-text-2, #b8bcc4);
  white-space: pre-wrap;
  word-break: break-word;
  cursor: pointer;
}

.wb-item-content.clamp {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
