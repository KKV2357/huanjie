<template>
  <EmptyState v-if="!sm.profile.value" glyph="存" title="修仙路上尚未留存" desc="当前没有激活的角色" />

  <div v-else class="save-page">
    <!-- 当前存档 -->
    <section class="current">
      <span class="gm-disc lg">{{ charName.charAt(0) }}</span>
      <div class="cur-main">
        <p class="cur-line">
          <b class="cur-name">{{ charName }}</b>
          <span>{{ realmText }}</span>
          <span v-if="locationText">· {{ locationText }}</span>
        </p>
        <p class="cur-sub">
          当前存档 <b>{{ sm.current.value?.存档名 || sm.activeSlotKey.value || '—' }}</b>
          <span>· 最后保存 {{ relTime(sm.current.value?.最后保存时间 || sm.current.value?.保存时间) }}</span>
          <span v-if="playTime(sm.current.value?.游戏时长)">· 游戏时长 {{ playTime(sm.current.value?.游戏时长) }}</span>
        </p>
      </div>
    </section>

    <div class="cols">
      <!-- 存档列表 -->
      <section class="list-col" aria-label="存档列表">
        <header class="gm-sec-head">
          <span class="gm-sec-seal">档</span>
          <h3>存档</h3>
          <span class="aside">{{ sm.slots.value.length }} 个</span>
          <button type="button" class="cc-btn small" :disabled="busy" @click="createSave"><Plus :size="14" /><span>新建存档</span></button>
        </header>

        <EmptyState v-if="!sm.slots.value.length" glyph="存" title="修仙路上尚未留存" compact>
          <button type="button" class="cc-btn small primary" @click="createSave"><Plus :size="14" /><span>新建存档</span></button>
        </EmptyState>

        <ol v-else class="slots">
          <li v-for="s in sortedSlots" :key="sm.keyOf(s)" class="slot" :class="[sm.kindOf(s), { active: sm.isActive(s) }]">
            <span class="slot-dot" aria-hidden="true"></span>
            <div class="slot-card">
              <header class="slot-head">
                <b class="slot-name">{{ s.存档名 || sm.keyOf(s) }}</b>
                <SealBadge v-if="sm.isActive(s)" tone="seal">当前</SealBadge>
                <SealBadge v-if="sm.kindOf(s) === 'last'" tone="muted">对话前自动备份</SealBadge>
                <SealBadge v-if="sm.kindOf(s) === 'timed'" tone="muted">时间点存档</SealBadge>
                <span class="slot-time">{{ relTime(s.最后保存时间 || s.保存时间) }}</span>
              </header>
              <p class="slot-meta">{{ s.角色名字 || charName }} · {{ s.境界 || '凡人' }} · {{ s.位置 || '未知' }}<template v-if="s.游戏内时间"> · {{ s.游戏内时间 }}</template></p>
              <div class="slot-ops">
                <button type="button" class="cc-btn small" :disabled="busy || sm.isActive(s)" @click="load(s)">
                  <Play :size="14" /><span>读取</span>
                </button>
                <button v-if="sm.kindOf(s) === 'last'" type="button" class="cc-btn small" :disabled="busy" @click="rollback">
                  <History :size="14" /><span>回退到上次对话</span>
                </button>
                <button v-if="sm.kindOf(s) === 'normal'" type="button" class="cc-btn small" :disabled="busy" @click="overwrite(s)">
                  <Save :size="14" /><span>覆盖</span>
                </button>
                <button v-if="sm.kindOf(s) === 'normal' && !sm.isActive(s)" type="button" class="cc-btn small ghost" :disabled="busy" @click="rename(s)">
                  <Pencil :size="14" /><span>重命名</span>
                </button>
                <button type="button" class="cc-btn small ghost" :disabled="busy" @click="exportOne(s)">
                  <Download :size="14" /><span>导出</span>
                </button>
                <span class="spacer"></span>
                <button
                  type="button"
                  class="cc-icon-btn danger"
                  :disabled="busy || !!sm.undeletableReason(s)"
                  :title="sm.undeletableReason(s) || '删除存档'"
                  :aria-label="sm.undeletableReason(s) || '删除存档'"
                  @click="remove(s)"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>
          </li>
        </ol>
      </section>

      <!-- 侧栏 -->
      <aside class="side-col">
        <section class="side-sec">
          <h4 class="gm-label">自动存档</h4>
          <div class="gm-form-row">
            <div class="gm-form-info">
              <span class="gm-form-name">对话前自动备份</span>
              <span class="gm-form-desc">每次发送前备份到「上次对话」，用于回退</span>
            </div>
            <label class="gm-switch"><input v-model="conversationBackup" type="checkbox" /><span></span></label>
          </div>
            <div class="gm-form-row">
              <div class="gm-form-info">
                <span class="gm-form-name">时间点存档</span>
                <span class="gm-form-desc">按间隔覆盖「时间点存档」</span>
              </div>
              <label class="gm-switch"><input v-model="timedSave" type="checkbox" /><span></span></label>
            </div>
            <div v-if="timedSave" class="gm-form-row nested">
              <div class="gm-form-info"><span class="gm-form-name">间隔</span></div>
              <div class="interval">
                <input v-model.number="timedInterval" class="gm-field" type="number" min="1" max="120" aria-label="间隔分钟" />
                <span>分钟</span>
              </div>
            </div>
        </section>

        <section class="side-sec">
          <h4 class="gm-label">存档操作</h4>
          <div class="ops">
            <button type="button" class="cc-btn small" :disabled="busy" @click="run(exportCharacter)"><UserRound :size="14" /><span>导出角色</span></button>
            <button type="button" class="cc-btn small" :disabled="busy" @click="run(exportAll)"><PackageOpen :size="14" /><span>导出全部</span></button>
            <button type="button" class="cc-btn small" :disabled="busy" @click="fileInput?.click()"><Upload :size="14" /><span>导入存档</span></button>
          </div>
          <p class="side-note">导入支持本游戏导出的存档文件；旧版结构会在读取时提示迁移，并先保留一份隐藏备份。</p>
          <input ref="fileInput" type="file" accept=".json" hidden @change="onFile" />
        </section>

        <section class="side-sec">
          <h4 class="gm-label">完整迁移</h4>
          <p class="side-note">只打包存档（角色与进度）与全部肖像图；世界书、预设、世界地图与各项设置不在包内。</p>
          <div class="ops">
            <button type="button" class="cc-btn small primary" :disabled="busy" @click="run(exportBundle)"><PackageOpen :size="14" /><span>导出完整存档</span></button>
            <button type="button" class="cc-btn small" :disabled="busy" @click="bundleInput?.click()"><Upload :size="14" /><span>导入完整存档</span></button>
          </div>
          <p class="side-note">导出为 zip 压缩包；导入会覆盖同名数据，建议先导出一份当前进度。</p>
          <input ref="bundleInput" type="file" accept=".zip,application/zip" hidden @change="onBundleFile" />
        </section>

        <section class="side-sec">
          <h4 class="gm-label">导出正文</h4>
          <p class="side-note">两种格式都保留每回合你的输入与 AI 正文；TXT 是纯文本小说稿，HTML 是可直接打开的单文件阅读版。共 {{ turnCount }} 段。</p>
          <div class="ops">
            <button type="button" class="cc-btn small" :disabled="busy || !turnCount" @click="run(() => exportStory('txt'))"><FileText :size="14" /><span>导出为 TXT</span></button>
            <button type="button" class="cc-btn small" :disabled="busy || !turnCount" @click="run(() => exportStory('html'))"><FileCode :size="14" /><span>导出为 HTML</span></button>
          </div>
        </section>

        <details class="danger-zone">
          <summary><TriangleAlert :size="14" />危险操作</summary>
          <div class="ops">
            <button type="button" class="cc-btn small" :disabled="busy || !sm.activeSlotKey.value" @click="repair"><Wrench :size="14" /><span>修复当前存档</span></button>
            <button type="button" class="cc-btn small danger" :disabled="busy" @click="clearAll"><Trash2 :size="14" /><span>清空所有存档</span></button>
          </div>
          <p class="side-note">修复会补全缺失字段、修正数据类型，建议先导出备份。</p>
        </details>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Download, FileCode, FileText, History, PackageOpen, Pencil, Play, Plus, RefreshCw, Save, Trash2, TriangleAlert, Upload, UserRound, Wrench,
} from 'lucide-vue-next';
import type { SaveSlot } from '@/schema/game';
import { useCharacterStore } from '@/app/stores/characterStore';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useSaveManager } from '@/app/composables/useSaveManager';
import { usePageActions } from '@/app/composables/usePageActions';
import { askText, confirmDialog } from '@/app/composables/useDialog';
import { formatRealmWithStage } from '@/engine/rules/technique/realmUtils';
import { buildWorkspaceBackup, importWorkspaceBackup, saveBlobToDevice } from '@/platform/storage/backupService';
import { collectTurns, exportNarrative, type NarrativeFormat } from '@/engine/prompt/narrativeExport';
import { toast } from '@/shared/utils/toast';
import EmptyState from '@/ui/components/game/EmptyState.vue';
import SealBadge from '@/ui/components/game/SealBadge.vue';

defineOptions({ name: 'SavePage' });

const cs = useCharacterStore();
const gs = useGameStateStore();
const sm = useSaveManager();

const charName = computed(() => String((gs.character as any)?.名字 || sm.profile.value?.角色?.名字 || '无名'));
const realmText = computed(() => formatRealmWithStage((gs.attributes as any)?.境界));
const locationText = computed(() => String((gs.location as any)?.描述 || ''));

/** 当前 → 特殊槽位 → 其他按保存时间倒序 */
const sortedSlots = computed(() => {
  const time = (s: SaveSlot) => new Date(s.最后保存时间 || s.保存时间 || 0).getTime() || 0;
  const rank = (s: SaveSlot) => (sm.isActive(s) ? 0 : sm.kindOf(s) === 'last' ? 1 : sm.kindOf(s) === 'timed' ? 2 : 3);
  return [...sm.slots.value].sort((a, b) => rank(a) - rank(b) || time(b) - time(a));
});

const relTime = (t: unknown) => {
  if (!t) return '未保存';
  const d = new Date(t as string);
  if (Number.isNaN(d.getTime())) return '未知';
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const playTime = (min?: number) => {
  if (!min || min < 1) return '';
  const h = Math.floor(min / 60);
  return h ? `${h} 小时 ${min % 60} 分` : `${min} 分钟`;
};

// ─── 自动存档 ───
const conversationBackup = computed({
  get: () => gs.conversationAutoSaveEnabled,
  set: (v: boolean) => {
    gs.setConversationAutoSaveEnabled(v);
    toast.info(`对话前自动备份已${v ? '开启' : '关闭'}`);
  },
});
const timedSave = computed({
  get: () => gs.timeBasedSaveEnabled,
  set: (v: boolean) => gs.setTimeBasedSaveEnabled(v),
});
const timedInterval = computed({
  get: () => gs.timeBasedSaveInterval,
  set: (v: number) => {
    if (Number.isFinite(v) && v >= 1) gs.setTimeBasedSaveInterval(Math.min(120, Math.floor(v)));
  },
});

// ─── 操作 ───
const busy = ref(false);
const run = async (fn: () => Promise<unknown>) => {
  if (busy.value) return;
  busy.value = true;
  try {
    await fn();
  } catch (e) {
    toast.error(e instanceof Error ? e.message : '操作失败');
  } finally {
    busy.value = false;
  }
};

const quickSave = () => run(async () => {
  const saved = await cs.saveCurrentGame({ notifyIfNoActive: true });
  if (!saved) throw new Error('保存失败，本次进度未写入存档');
  toast.success('已保存');
});

const refresh = () => run(() => cs.loadSaves());

const createSave = async () => {
  const name = await askText({
    title: '新建存档',
    label: '存档名',
    defaultValue: `存档${sm.slots.value.filter((s) => sm.kindOf(s) === 'normal').length + 1}`,
    confirmText: '保存',
    validate: (v) => (!v ? '存档名不能为空' : sm.slots.value.some((s) => s.存档名 === v) ? '已有同名存档' : null),
  });
  if (!name) return;
  await run(async () => {
    const saved = await cs.saveCurrentGame({ notifyIfNoActive: true });
    if (!saved) throw new Error('保存失败，未新建存档');
    const id = await cs.saveAsNewSlot(name);
    if (id) toast.success(`已新建存档「${name}」`);
  });
};

const overwrite = async (s: SaveSlot) => {
  const ok = await confirmDialog({ title: '覆盖存档', message: `用当前进度覆盖「${s.存档名}」？原内容无法恢复。`, confirmText: '覆盖', danger: true });
  if (!ok) return;
  await run(async () => {
    const saved = await cs.saveCurrentGame({ notifyIfNoActive: true });
    if (!saved) throw new Error('保存失败，未覆盖存档');
    await cs.saveToSlot(s.存档名);
    toast.success(`已覆盖「${s.存档名}」`);
  });
};

const load = async (s: SaveSlot) => {
  const ok = await confirmDialog({ title: '读取存档', message: `读取「${s.存档名}」？当前未保存的进度会丢失。`, confirmText: '读取' });
  if (!ok) return;
  await run(async () => {
    const done = await cs.loadGameById(sm.keyOf(s));
    if (done !== false) toast.success(`已读取「${s.存档名}」`);
  });
};

const rollback = async () => {
  const ok = await confirmDialog({ title: '回退到上次对话', message: '把进度恢复到上一次发送前的状态？当前进度会被覆盖。', confirmText: '回退', danger: true });
  if (ok) await run(() => cs.rollbackToLastConversation());
};

const rename = async (s: SaveSlot) => {
  const name = await askText({
    title: '重命名存档',
    label: '新名字',
    defaultValue: s.存档名,
    confirmText: '保存',
    validate: (v) => (!v ? '存档名不能为空' : v !== s.存档名 && sm.slots.value.some((x) => x.存档名 === v) ? '已有同名存档' : null),
  });
  if (!name || name === s.存档名) return;
  await run(() => cs.renameSave(cs.rootState.当前激活存档!.角色ID, sm.keyOf(s), name));
};

const remove = async (s: SaveSlot) => {
  if (sm.undeletableReason(s)) return;
  const ok = await confirmDialog({ title: '删除存档', message: `删除「${s.存档名}」？此操作不可撤销。`, confirmText: '删除', danger: true });
  if (!ok) return;
  await run(async () => {
    await cs.deleteSaveById(sm.keyOf(s));
    await cs.loadSaves();
    toast.success('存档已删除');
  });
};

const exportOne = (s: SaveSlot) => run(async () => {
  await sm.exportSlot(s);
  toast.success(`已导出「${s.存档名}」`);
});
const exportCharacter = async () => toast.success(`已导出角色（含 ${await sm.exportCharacter()} 个存档）`);
const exportAll = async () => toast.success(`已导出 ${await sm.exportAll()} 个存档`);

// ─── 完整迁移（zip） ───
const bundleInput = ref<HTMLInputElement | null>(null);
const turnCount = computed(() => collectTurns(gs.narrativeHistory as any).length);

// 导出后的落点提示：手机端走系统分享面板，桌面端才显示真实路径
const savedHint = (saved: { mode: string; path?: string }): string => {
  if (saved.mode === 'shared') return '\n已打开分享面板，可存到「文件」或发给自己';
  if (!saved.path || /^(file|content):\/\//i.test(saved.path)) return '';
  return `\n${saved.path}`;
};

const exportBundle = async () => {
  const { blob, fileName, manifest } = await buildWorkspaceBackup();
  const mb = (blob.size / 1024 / 1024).toFixed(1);
  const detail = `${manifest.counts.saves} 个存档 · ${manifest.counts.images} 张肖像 · ${mb}MB`;
  const saved = await saveBlobToDevice(blob, fileName);
  if (saved.mode === 'canceled') return toast.info('已取消导出');
  if (saved.mode === 'failed') return toast.error(`导出失败：${saved.error || '未知原因'}`);
  toast.success(`已导出（${detail}）${savedHint(saved)}`, { duration: 6000 });
};

const onBundleFile = async (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const ok = await confirmDialog({
    title: '导入完整存档',
    message: `将用「${file.name}」覆盖本机的存档与图像库。当前进度会丢失，建议先导出一份。导入后应用自动重载。`,
    confirmText: '覆盖导入',
    danger: true,
  });
  if (!ok) return;
  await run(async () => {
    const result = await importWorkspaceBackup(file);
    const { saves, images } = result.restored;
    const warn = result.warnings.length ? `，${result.warnings.length} 项警告` : '';
    toast.success(`已导入 ${saves} 个存档、${images} 张肖像${warn}`);
    setTimeout(() => window.location.reload(), 1200);
  });
};

// ─── 正文导出 ───
const exportStory = async (format: NarrativeFormat) => {
  const result = await exportNarrative(gs.narrativeHistory as any, {
    characterName: String((gs.character as any)?.名字 || '无名'),
    worldName: String((gs.worldInfo as any)?.世界名称 || '修仙世界'),
  }, format);
  if (result.saved.mode === 'canceled') return toast.info('已取消导出');
  if (result.saved.mode === 'failed') return toast.error(`导出失败：${result.saved.error || '未知原因'}`);
  toast.success(`已导出 ${result.turns} 段正文（${format.toUpperCase()}）${savedHint(result.saved)}`, { duration: 5000 });
};

const fileInput = ref<HTMLInputElement | null>(null);
const onFile = async (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  await run(async () => toast.success(`已导入 ${await sm.importFile(file)} 个存档`));
};

const repair = async () => {
  const ok = await confirmDialog({
    title: '修复当前存档',
    message: '修当前存档的结构：补齐缺失字段、改正类型。先导出备份更稳妥。',
    confirmText: '开始修复',
  });
  if (!ok) return;
  await run(async () => {
    await sm.repairCurrent();
    toast.success('存档修复完成');
  });
};

const clearAll = async () => {
  if (!(await confirmDialog({ title: '清空所有存档', message: '删除这个角色的全部存档？此操作不可撤销。', confirmText: '继续', danger: true }))) return;
  if (!(await confirmDialog({ title: '再次确认', message: '将永久删除所有存档数据，此操作不可撤销', confirmText: '确认清空', danger: true }))) return;
  await run(async () => {
    await cs.clearAllSaves();
    toast.success('所有存档已清空');
  });
};

usePageActions(() => [
  { key: 'refresh', title: '刷新', icon: RefreshCw, onClick: refresh, disabled: busy.value },
  { key: 'save', title: '快速存档', icon: Save, onClick: quickSave, primary: true, busy: busy.value },
]);

</script>

<style scoped>
.save-page {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  height: 100%;
  min-height: 0;
  padding-top: 1.25rem;
}

.current {
  display: flex;
  align-items: center;
  gap: 1.1rem;
  flex-shrink: 0;
  padding: 1rem 1.25rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: linear-gradient(90deg, rgba(var(--cc-gold-rgb), 0.08), transparent 60%), var(--gm-block);
}

.cur-main {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
}

.cur-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.5rem;
  margin: 0;
  font-size: 15px;
  color: var(--cc-text-2);
}

.cur-name {
  font-family: var(--cc-calligraphy);
  font-size: 26px;
  font-weight: 400;
  letter-spacing: 0.1em;
  color: var(--cc-text);
}

.cur-sub,


.cur-sub b {
  font-weight: 500;
  color: var(--cc-gold);
}

.cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 1.5rem;
  flex: 1;
  min-height: 0;
}

.list-col,
.side-col {
  min-height: 0;
  overflow-y: auto;
}

.list-col .gm-sec-head .cc-btn {
  margin-left: 0.75rem;
}

/* ---------- 存档时间线 ---------- */
.slots {
  position: relative;
  margin: 0;
  padding: 0 0 1rem;
  list-style: none;
}

.slots::before {
  content: '';
  position: absolute;
  top: 12px;
  bottom: 1rem;
  left: 7px;
  width: 2px;
  background: var(--gm-line);
}

.slot {
  position: relative;
  display: flex;
  gap: 0.9rem;
  padding-bottom: 0.8rem;
}

.slot-dot {
  position: relative;
  z-index: 1;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  margin-top: 0.85rem;
  border: 2px solid var(--cc-border-strong);
  border-radius: 50%;
  background: var(--cc-solid-bg);
}

.slot.active .slot-dot {
  border-color: var(--cc-seal);
  background: var(--cc-seal);
}

.slot.last .slot-dot,
.slot.timed .slot-dot {
  border-style: dashed;
}

.slot-card {
  flex: 1;
  min-width: 0;
  padding: 0.7rem 0.9rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--gm-block);
}

.slot.active .slot-card {
  border-color: rgba(var(--cc-gold-rgb), 0.5);
}

.slot-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 0.5rem;
}

.slot-name {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.06em;
}

.slot-time {
  margin-left: auto;
  font-size: 13px;
  color: var(--cc-text-2);
}

.slot-meta {
  margin: 0.3rem 0 0;
  font-size: 13px;
  color: var(--cc-text-2);
}



.slot-ops {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  margin-top: 0.6rem;
}

.slot-ops .spacer {
  flex: 1;
}

:deep(.cloud-status) {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  font-size: 12px;
}

:deep(.cloud-label) {
  letter-spacing: 0.15em;
  color: var(--cc-text-2);
}

:deep(.cloud-meta) {
  color: var(--cc-text-3);
}

/* ---------- 侧栏 ---------- */
.side-col {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.side-sec,
.danger-zone {
  padding: 0.9rem 1rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--gm-block);
}

.side-sec .gm-label {
  margin-bottom: 0.3rem;
}

.side-sec .gm-form-row:last-child {
  border-bottom: none;
}

.interval {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 14px;
  color: var(--cc-text-2);
}

.interval .gm-field {
  width: 72px;
  text-align: center;
}

.ops {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.6rem;
}

.side-note {
  margin: 0.6rem 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.danger-zone {
  border-color: rgba(var(--cc-danger-rgb), 0.3);
}

.danger-zone summary {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 14px;
  letter-spacing: 0.15em;
  color: var(--cc-danger);
  cursor: pointer;
}

@media (max-width: 1100px) {
  .cols {
    grid-template-columns: minmax(0, 1fr) 280px;
  }
}

@media (max-width: 768px) {
  .save-page {
    display: block;
    overflow-y: auto;
    padding-top: 0.75rem;
  }

  .current {
    margin-bottom: 1rem;
  }

  .cols {
    display: flex;
    flex-direction: column;
  }

  .list-col,
  .side-col {
    overflow: visible;
  }
}
</style>
