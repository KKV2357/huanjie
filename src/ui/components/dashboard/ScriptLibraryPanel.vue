<template>
  <div class="slp">
    <header class="slp-head">
      <div class="slp-head-main">
        <h3 class="slp-title">
          酒馆脚本库
          <span class="slp-state" :class="state">{{ stateText }}</span>
        </h3>
        <p class="slp-sub">
          加载依赖 TavernHelper 的酒馆脚本，其运行环境与酒馆助手一致：脚本可读取对话上下文、拦截请求，并在界面上挂载自定义按钮。<b>脚本拥有与游戏同等的界面权限，仅应导入可信来源的脚本。</b>
          依赖 DOM 定位（如 #chat、.mes）的增强功能在本项目中不会生效，但不影响改写请求等核心能力。
        </p>
      </div>
      <div class="slp-head-ops">
        <button type="button" class="cc-btn small" @click="reload" :disabled="busy">
          <RefreshCw :size="13" /><span>重载</span>
        </button>
        <button type="button" class="cc-btn small" @click="stop" :disabled="state === 'idle'">停止</button>
        <button v-if="closable" type="button" class="cc-btn small" @click="close">关闭</button>
      </div>
    </header>

    <!-- 导入 -->
    <section class="slp-section">
      <div class="slp-import">
        <label class="cc-btn small file-btn">
          <Upload :size="13" /><span>选择文件</span>
          <input type="file" accept=".json,.js,.txt" multiple @change="onPickFiles" />
        </label>
        <button type="button" class="cc-btn small" @click="pasteOpen = !pasteOpen">
          <ClipboardPaste :size="13" /><span>{{ pasteOpen ? '收起粘贴框' : '粘贴 JSON' }}</span>
        </button>
      </div>
      <div v-if="pasteOpen" class="slp-paste">
        <textarea v-model="pasteText" class="gm-field slp-textarea" placeholder="在此粘贴酒馆脚本的 JSON 或纯 JS 代码"></textarea>
        <div class="slp-paste-ops">
          <button type="button" class="cc-btn small primary" :disabled="!pasteText.trim()" @click="importPaste">导入</button>
        </div>
      </div>
      <p v-if="importMsg" class="slp-msg">{{ importMsg }}</p>
    </section>

    <!-- 脚本列表 -->
    <section class="slp-section">
      <h4 class="slp-section-title">已导入<span class="slp-count">{{ scripts.length }}</span></h4>
      <ul v-if="scripts.length" class="slp-list">
        <li v-for="s in scripts" :key="s.id" class="slp-item" :class="{ off: !s.enabled }">
          <div class="slp-item-head">
            <label class="slp-check">
              <input type="checkbox" :checked="s.enabled" :aria-label="s.name" @change="toggle(s.id, ($event.target as HTMLInputElement).checked)" />
            </label>
            <button type="button" class="slp-item-name" @click="select(s.id)">{{ s.name }}</button>
            <span class="slp-score" :class="scoreTone(s)">{{ compatOf(s).score }}</span>
            <div class="slp-item-ops">
              <button type="button" class="cc-btn small" @click="select(s.id)">详情</button>
              <button type="button" class="cc-btn small" @click="exportOne(s)">导出</button>
              <button type="button" class="cc-btn small danger" @click="removeOne(s.id)">删除</button>
            </div>
          </div>
          <p v-if="s.info" class="slp-item-info">{{ s.info }}</p>
          <p v-if="s.lastError" class="slp-item-error">最近错误：{{ s.lastError }}</p>
        </li>
      </ul>
      <p v-else class="slp-empty">尚未导入任何脚本。</p>
    </section>

    <!-- 详情 -->
    <section v-if="selected && report" class="slp-section slp-detail">
      <div class="slp-detail-head">
        <h4 class="slp-section-title">{{ selected.name }}</h4>
        <button type="button" class="cc-btn small" @click="selectedId = ''">关闭</button>
      </div>
      <p class="slp-verdict">{{ report.verdict }}</p>

      <div v-if="report.blockers.length" class="slp-blockers">
        <p class="slp-blockers-title">硬阻塞</p>
        <ul>
          <li v-for="b in report.blockers" :key="b">{{ b }}</li>
        </ul>
      </div>

      <div v-if="report.warnings.length" class="slp-warns">
        <p class="slp-warns-title">不会生效的部分（不影响主流程）</p>
        <ul>
          <li v-for="w in report.warnings" :key="w">{{ w }}</li>
        </ul>
      </div>

      <dl class="slp-api">
        <template v-for="group in apiGroups" :key="group.label">
          <dt v-if="group.items.length">{{ group.label }}</dt>
          <dd v-if="group.items.length">
            <span v-for="item in group.items" :key="item.name" class="slp-api-item" :class="group.tone">
              {{ item.name }}<em v-if="item.note">{{ item.note }}</em>
            </span>
          </dd>
        </template>
      </dl>
    </section>

    <!-- 日志 -->
    <section class="slp-section">
      <div class="slp-detail-head">
        <h4 class="slp-section-title">运行日志<span class="slp-count">{{ logs.length }}</span></h4>
        <button type="button" class="cc-btn small" @click="clearRuntimeLogs(); refreshLogs()">清空</button>
      </div>
      <ul v-if="logs.length" class="slp-logs">
        <li v-for="(l, i) in logs.slice(-30).reverse()" :key="i" :class="l.level">
          <span class="slp-log-time">{{ l.at.slice(11, 19) }}</span>
          <span class="slp-log-script">{{ l.script || '系统' }}</span>
          <span class="slp-log-text">{{ l.text }}</span>
        </li>
      </ul>
      <p v-else class="slp-empty">暂无日志。</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Upload, ClipboardPaste, RefreshCw } from 'lucide-vue-next';
import {
  clearRuntimeLogs,
  getRuntimeLogs,
  getRuntimeState,
  importFromText,
  loadScripts,
  onRuntimeLog,
  onRuntimeState,
  reloadScriptRuntime,
  removeScript,
  setScriptEnabled,
  sortScripts,
  exportScriptJson,
  checkScriptCompat,
  stopScriptRuntime,
  API_BY_NAME,
  type HostedScript,
  type SandboxState,
} from '@/platform/native';
import { toast } from '@/shared/utils/toast';

defineOptions({ name: 'ScriptLibraryPanel' });

// [第十二轮] 首页「插件导入」以弹窗形态打开本面板，需要能自行关闭
defineProps<{ closable?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const close = () => emit('close');

const scripts = ref<HostedScript[]>(sortScripts(loadScripts()));
const state = ref<SandboxState>(getRuntimeState());
const logs = ref(getRuntimeLogs().slice());
const selectedId = ref('');
const pasteOpen = ref(false);
const pasteText = ref('');
const importMsg = ref('');
const busy = ref(false);

const selected = computed(() => scripts.value.find((s) => s.id === selectedId.value) || null);
const report = computed(() => (selected.value ? checkScriptCompat(selected.value.content) : null));

const stateText = computed(() => {
  switch (state.value) {
    case 'booting': return '启动中';
    case 'running': return '运行中';
    case 'error': return '启动失败';
    case 'disposed': return '已停止';
    default: return '未启动';
  }
});

const apiGroups = computed(() => {
  const r = report.value;
  if (!r) return [];
  const build = (names: string[], tone: string) =>
    names.map((name) => ({ name, tone, note: API_BY_NAME[name]?.note || '' }));
  return [
    { label: '完整可用', tone: 'ok', items: build(r.ok, 'ok') },
    { label: '部分可用（语义有差异）', tone: 'partial', items: build(r.partial, 'partial') },
    { label: '空实现（不报错、不执行任何操作）', tone: 'stub', items: build(r.stub, 'stub') },
    { label: '不可用', tone: 'missing', items: build(r.missing, 'missing') },
  ].filter((g) => g.items.length);
});

const compatOf = (s: HostedScript) => checkScriptCompat(s.content);

const scoreTone = (s: HostedScript) => {
  const score = compatOf(s).score;
  if (score >= 90) return 'ok';
  if (score >= 70) return 'partial';
  return 'missing';
};

const refresh = () => {
  scripts.value = sortScripts(loadScripts());
};
const refreshLogs = () => {
  logs.value = getRuntimeLogs().slice();
};

const select = (id: string) => {
  selectedId.value = selectedId.value === id ? '' : id;
};

const toggle = async (id: string, enabled: boolean) => {
  scripts.value = sortScripts(setScriptEnabled(id, enabled));
  await reload();
};

const removeOne = (id: string) => {
  scripts.value = sortScripts(removeScript(id));
  if (selectedId.value === id) selectedId.value = '';
  void reload();
};

const exportOne = (s: HostedScript) => {
  try {
    const blob = new Blob([exportScriptJson(s)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.name || 'script'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    toast.error(`导出失败：${err instanceof Error ? err.message : String(err)}`);
  }
};

const onPickFiles = async (ev: Event) => {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  if (!files.length) return;
  const results: string[] = [];
  for (const file of files) {
    try {
      const text = await file.text();
      const r = importFromText(text, file.name.replace(/\.(json|js|txt)$/i, ''));
      results.push(`${file.name}：${r.message}`);
      r.failed.forEach((f) => results.push(`  · ${f.name} 失败：${f.reason}`));
    } catch (err) {
      results.push(`${file.name}：读取失败（${err instanceof Error ? err.message : String(err)}）`);
    }
  }
  input.value = '';
  importMsg.value = results.join('\n');
  refresh();
  await reload();
};

const importPaste = async () => {
  const r = importFromText(pasteText.value, '粘贴的脚本');
  importMsg.value = r.message + (r.failed.length ? '\n' + r.failed.map((f) => `· ${f.name}：${f.reason}`).join('\n') : '');
  if (r.ok) {
    pasteText.value = '';
    pasteOpen.value = false;
  }
  refresh();
  await reload();
};

const reload = async () => {
  if (busy.value) return;
  busy.value = true;
  try {
    await reloadScriptRuntime();
  } finally {
    busy.value = false;
    refreshLogs();
  }
};

const stop = () => {
  stopScriptRuntime();
  refreshLogs();
};

let offState: (() => void) | null = null;
let offLog: (() => void) | null = null;

onMounted(() => {
  refresh();
  refreshLogs();
  offState = onRuntimeState((next) => {
    state.value = next;
  });
  offLog = onRuntimeLog(() => refreshLogs());
});

onBeforeUnmount(() => {
  offState?.();
  offLog?.();
});
</script>

<style scoped>
.slp { display: flex; flex-direction: column; gap: 1.1rem; grid-column: 1 / -1; }

.slp-head { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; }
.slp-head-main { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.slp-title { margin: 0; font-size: 16px; letter-spacing: 0.06em; color: var(--cc-text); display: flex; align-items: center; gap: 0.5rem; }
.slp-head-ops { display: flex; gap: 0.4rem; flex: 0 0 auto; }
.slp-sub { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--cc-text-3); max-width: 62ch; }

.slp-state { font-size: 11px; padding: 0 0.4rem; border-radius: 3px; background: var(--cc-inset); color: var(--cc-text-3); font-weight: 400; }
.slp-state.running { color: var(--cc-success); background: rgba(47, 122, 104, 0.14); }
.slp-state.error { color: var(--cc-danger); background: rgba(184, 64, 47, 0.14); }
.slp-state.booting { color: var(--cc-warning); background: rgba(201, 162, 39, 0.14); }

.slp-section { display: flex; flex-direction: column; gap: 0.6rem; }
.slp-section-title { margin: 0; font-size: 12px; letter-spacing: 0.08em; color: var(--cc-text-3); display: flex; align-items: center; gap: 0.4rem; }
.slp-count { font-size: 11px; color: var(--cc-text-3); opacity: 0.7; }

.slp-import { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.file-btn { position: relative; overflow: hidden; }
.file-btn input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }

.slp-paste { display: flex; flex-direction: column; gap: 0.4rem; }
.slp-textarea { width: 100%; min-height: 8rem; resize: vertical; font-family: ui-monospace, monospace; font-size: 12px; }
.slp-paste-ops { display: flex; justify-content: flex-end; }
.slp-msg { margin: 0; font-size: 12px; color: var(--cc-text-2); white-space: pre-wrap; }

.slp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.45rem; }
.slp-item { padding: 0.6rem 0.7rem; border: 1px solid var(--cc-border); border-left: 2px solid rgba(var(--cc-gold-rgb), 0.35); border-radius: 5px; background: var(--gm-block); display: flex; flex-direction: column; gap: 0.3rem; }
.slp-item.off { opacity: 0.55; }
.slp-item-head { display: flex; align-items: center; gap: 0.5rem; }
.slp-item-name { flex: 1; min-width: 0; text-align: left; background: none; border: 0; padding: 0; color: var(--cc-text); font-size: 14px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slp-item-name:hover { color: var(--cc-accent); }
.slp-item-ops { display: flex; gap: 0.3rem; flex: 0 0 auto; }
.slp-item-info { margin: 0; font-size: 12px; color: var(--cc-text-3); }
.slp-item-error { margin: 0; font-size: 12px; color: var(--cc-danger); word-break: break-all; }

.slp-score { font-size: 11px; padding: 0 0.35rem; border-radius: 3px; font-variant-numeric: tabular-nums; }
.slp-score.ok { color: var(--cc-success); background: rgba(47, 122, 104, 0.14); }
.slp-score.partial { color: var(--cc-warning); background: rgba(201, 162, 39, 0.14); }
.slp-score.missing { color: var(--cc-danger); background: rgba(184, 64, 47, 0.14); }

.slp-empty { margin: 0; font-size: 12.5px; color: var(--cc-text-3); }

.slp-detail { padding: 0.8rem 0.9rem; border: 1px solid var(--gm-line); border-radius: 6px; background: var(--cc-inset); }
.slp-detail-head { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; }
.slp-verdict { margin: 0; font-size: 13px; color: var(--cc-text-2); line-height: 1.6; }

.slp-blockers { padding: 0.5rem 0.6rem; border-radius: 5px; background: rgba(184, 64, 47, 0.1); border: 1px solid rgba(184, 64, 47, 0.3); }
.slp-blockers-title { margin: 0 0 0.25rem; font-size: 12px; color: var(--cc-danger); }
.slp-blockers ul { margin: 0; padding-left: 1.1rem; font-size: 12px; color: var(--cc-text-2); }

.slp-warns { padding: 0.5rem 0.6rem; border-radius: 5px; background: rgba(201, 162, 39, 0.1); border: 1px solid rgba(201, 162, 39, 0.32); }
.slp-warns-title { margin: 0 0 0.25rem; font-size: 12px; color: var(--cc-warning, #b8892f); }
.slp-warns ul { margin: 0; padding-left: 1.1rem; font-size: 12px; color: var(--cc-text-2); }

.slp-api { display: grid; grid-template-columns: 9rem minmax(0, 1fr); gap: 0.35rem 0.6rem; margin: 0; font-size: 12px; }
.slp-api dt { color: var(--cc-text-3); }
.slp-api dd { margin: 0; display: flex; flex-wrap: wrap; gap: 0.3rem; }
.slp-api-item { padding: 0.1rem 0.35rem; border-radius: 3px; background: var(--gm-block); border: 1px solid var(--cc-border); }
.slp-api-item em { display: block; font-style: normal; font-size: 11px; color: var(--cc-text-3); }
.slp-api-item.ok { border-color: rgba(47, 122, 104, 0.4); }
.slp-api-item.partial { border-color: rgba(201, 162, 39, 0.4); }
.slp-api-item.missing { border-color: rgba(184, 64, 47, 0.4); }

.slp-logs { list-style: none; margin: 0; padding: 0; max-height: 15rem; overflow: auto; font-size: 12px; font-family: ui-monospace, monospace; display: flex; flex-direction: column; gap: 0.15rem; }
.slp-logs li { display: flex; gap: 0.45rem; padding: 0.1rem 0; border-bottom: 1px dashed var(--gm-line); }
.slp-log-time { color: var(--cc-text-3); flex: 0 0 auto; }
.slp-log-script { color: var(--cc-accent); flex: 0 0 auto; max-width: 8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slp-log-text { flex: 1; min-width: 0; word-break: break-all; color: var(--cc-text-2); }
.slp-logs li.error .slp-log-text { color: var(--cc-danger); }
.slp-logs li.warn .slp-log-text { color: var(--cc-warning); }
</style>
