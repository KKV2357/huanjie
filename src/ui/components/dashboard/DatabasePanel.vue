<template>
  <div class="dbp">
    <header class="dbp-head">
      <div>
        <h3 class="dbp-title">{{ t('剧情数据库') }}</h3>
        <p class="dbp-sub">
          {{ t('把当前存档压成可查询的扁平表，并按回合留快照：谁受了伤、还剩几枚灵石，翻表就能看到，不必把整份状态 JSON 塞进提示词。每回合的「实体级变化」会自动压成一句话随请求发给模型；查询与快照都走本地，不额外占用 API。') }}
        </p>
      </div>
      <div class="dbp-actions">
        <button type="button" class="cc-btn small" @click="refresh">
          <RefreshCw :size="14" /><span>{{ t('重新抽取') }}</span>
        </button>
        <button type="button" class="cc-btn small" @click="recordSnapshot">
          <Camera :size="14" /><span>{{ t('记录本回合快照') }}</span>
        </button>
        <button type="button" class="cc-btn small" @click="exportNow">
          <Download :size="14" /><span>{{ t('导出') }}</span>
        </button>
      </div>
    </header>

    <ul v-if="warnings.length" class="dbp-warn">
      <li v-for="w in warnings" :key="w">{{ w }}</li>
    </ul>

    <!-- 表概览 -->
    <section class="dbp-section">
      <h4 class="dbp-section-title">{{ t('数据表') }}<span class="dbp-count">{{ db.tables.length }}</span></h4>
      <div v-if="db.tables.length" class="dbp-tabs">
        <button
          v-for="tb in db.tables"
          :key="tb.name"
          type="button"
          class="dbp-tab"
          :class="{ on: activeTable === tb.name }"
          @click="activeTable = tb.name"
        >
          {{ tb.name }}<span class="dbp-tab-count">{{ tb.rows.length }}</span>
        </button>
      </div>
      <p v-else class="dbp-empty">{{ t('当前没有可抽取的实体（先进游戏跑一回合）。') }}</p>

      <div v-if="activeTableData" class="dbp-table-wrap">
        <table class="dbp-table">
          <thead>
            <tr>
              <th v-for="col in activeColumns" :key="col">{{ col }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in activeRows" :key="i" :class="{ 'dbp-row-bf': row['来源'] === 'AI补录' }">
              <td v-for="col in activeColumns" :key="col" :title="String(row[col] ?? '')">
                {{ display(row[col]) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="activeTableData.rows.length > 20" class="dbp-more">
          {{ t('共') }} {{ activeTableData.rows.length }} {{ t('行，仅显示前 20 行') }}
        </p>
      </div>
    </section>

    <!-- AI 补录 -->
    <section class="dbp-section">
      <h4 class="dbp-section-title">{{ t('AI 补录') }}<span class="dbp-count">{{ backfill.length }}</span></h4>
      <p class="dbp-hint">
        {{ t('表是从状态 JSON 抽的，模型漏写的字段表里也会漏。主调用每回合会顺带上报「正文里明确点名、但存档没写」的 NPC / 物品 / 势力，并标为「AI补录」并入上面的表。不额外发请求，也不额外花钱；删掉的条目不会再被补回来。') }}
      </p>
      <ul v-if="backfill.length" class="dbp-backfill">
        <li v-for="e in backfill" :key="e.id" class="dbp-bf-item">
          <span class="dbp-bf-kind">{{ e.kind }}</span>
          <span class="dbp-bf-name">{{ e.name }}</span>
          <span class="dbp-bf-note">{{ e.note || '—' }}</span>
          <span class="dbp-bf-at">{{ formatAt(e.at) }}</span>
          <button type="button" class="dbp-bf-del" :title="t('删除这条补录')" @click="dropBackfill(e.id)">
            <X :size="13" />
          </button>
        </li>
      </ul>
      <p v-else class="dbp-empty">{{ t('还没有补录。模型没漏写时这里会一直是空的，正常。') }}</p>
      <button v-if="backfill.length" type="button" class="cc-btn small danger" @click="clearBackfillAll">
        <Trash2 :size="14" /><span>{{ t('清空补录') }}</span>
      </button>
    </section>

    <!-- 快照 -->
    <section class="dbp-section">
      <h4 class="dbp-section-title">{{ t('回合快照') }}<span class="dbp-count">{{ snapshots.length }}</span></h4>
      <p class="dbp-hint">{{ t('每回合记一份差量快照，最多保留 12 份。回放用于「刚才那一回合发生了什么」这类追问。') }}</p>
      <ul v-if="snapshots.length" class="dbp-snaps">
        <li v-for="s in snapshotsDesc" :key="s.turn" class="dbp-snap">
          <span class="dbp-snap-turn">{{ t('第') }} {{ s.turn }} {{ t('回合') }}</span>
          <span class="dbp-snap-at">{{ formatAt(s.at) }}</span>
          <span class="dbp-snap-sum">{{ summaryOf(s) }}</span>
        </li>
      </ul>
      <p v-else class="dbp-empty">{{ t('还没有快照。') }}</p>
      <button v-if="snapshots.length" type="button" class="cc-btn small danger" @click="clearAll">
        <Trash2 :size="14" /><span>{{ t('清空快照') }}</span>
      </button>
    </section>

    <section class="dbp-section">
      <h4 class="dbp-section-title">{{ t('给模型看的表结构') }}</h4>
      <p class="dbp-hint">{{ t('只描述表与字段，不含数据，可直接复制到任意一段提示词里。表结构本身不会自动随请求发送（每回合随请求发出的是「上一回合的变化」那一句）。') }}</p>
      <pre class="dbp-schema">{{ schema }}</pre>
      <button type="button" class="cc-btn small" @click="copySchema">
        <Copy :size="14" /><span>{{ t('复制') }}</span>
      </button>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Camera, Copy, Download, RefreshCw, Trash2, X } from 'lucide-vue-next';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import {
  buildDatabase,
  clearSnapshots,
  describeSchema,
  diffSnapshots,
  exportDatabase,
  loadSnapshots,
  saveSnapshot,
  toSnapshot,
  type Database,
  type Snapshot,
  type TableName,
} from '@/platform/storage/gameDatabase';
import { clearBackfill, loadBackfill, removeBackfillEntity, type BackfillEntity } from '@/platform/storage/dbEntityBackfill';
import { useI18n } from '@/ui/i18n';
import { toast } from '@/shared/utils/toast';
import { downloadText } from '@/shared/utils/gameDisplay';

const { t } = useI18n();
const store = useGameStateStore();

const db = ref<Database>({ turn: 0, at: new Date().toISOString(), tables: [], warnings: [] });
const warnings = ref<string[]>([]);
const activeTable = ref<TableName | ''>('');
const snapshots = ref<Snapshot[]>([]);
const backfill = ref<BackfillEntity[]>([]);

/** 取一份尽可能完整的当前状态对象（Pinia store 的原始状态） */
function currentState(): unknown {
  try {
    const state = store.$state as unknown as Record<string, unknown>;
    return state ?? {};
  } catch {
    return {};
  }
}

/** 回合号：优先读存档里的显式回合数，取不到就用叙事历史长度兜底 */
function currentTurn(): number {
  const root = currentState() as Record<string, any>;
  const raw = root?.回合 ?? root?.回合数 ?? root?.turn ?? root?.gameTime?.回合 ?? root?.元数据?.回合;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  const history = root?.narrativeHistory;
  if (Array.isArray(history)) return history.length;
  return snapshots.value.length + 1;
}

function refresh() {
  db.value = buildDatabase(currentState(), currentTurn());
  warnings.value = db.value.warnings;
  if (!db.value.tables.some((t2) => t2.name === activeTable.value)) {
    activeTable.value = db.value.tables[0]?.name ?? '';
  }
  snapshots.value = loadSnapshots();
  backfill.value = loadBackfill();
}

/** 删一条补录：进墓碑，之后同一个名字不会再被 AI 补回来 */
function dropBackfill(id: string) {
  removeBackfillEntity(id);
  refresh();
  toast.success(t('已删除补录条目'));
}

function clearBackfillAll() {
  clearBackfill();
  refresh();
  toast.success(t('已清空补录'));
}

const activeTableData = computed(() => db.value.tables.find((t2) => t2.name === activeTable.value) ?? null);
const activeColumns = computed(() => {
  const rows = activeTableData.value?.rows ?? [];
  const base = rows[0] ? Object.keys(rows[0]) : [];
  // 补录行的字段（来源 / 补录说明）本来不在表头里，不塞进去就只剩一个名字，看不出是补的
  const hasBackfill = rows.some((r) => r['来源'] === 'AI补录');
  const cols = hasBackfill ? ['来源', ...base.filter((c) => c !== '来源' && c !== '补录说明'), '补录说明'] : base;
  return cols.slice(0, 10);
});
const activeRows = computed(() => activeTableData.value?.rows.slice(0, 20) ?? []);
const snapshotsDesc = computed(() => [...snapshots.value].sort((a, b) => b.turn - a.turn));
const schema = computed(() => describeSchema(db.value));

function display(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v);
  return s.length > 42 ? `${s.slice(0, 42)}…` : s;
}

function formatAt(at: string): string {
  try {
    return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** 快照摘要：与上一份比，变了什么 */
function summaryOf(s: Snapshot): string {
  const prev = snapshots.value.find((x) => x.turn === s.turn - 1) ?? null;
  const cs = diffSnapshots(prev, s);
  const bits: string[] = [];
  if (cs.added.length) bits.push(`+${cs.added.length}`);
  if (cs.removed.length) bits.push(`-${cs.removed.length}`);
  if (cs.changed.length) bits.push(`~${cs.changed.length}`);
  if (!bits.length) return prev ? t('无实体变化') : t('基线');
  const detail = cs.changed[0];
  const tail = detail ? `（${detail.table}·${detail.key}: ${detail.fields.slice(0, 2).join('/')}）` : '';
  return `${bits.join(' ')}${tail}`;
}

function recordSnapshot() {
  const snap = toSnapshot(buildDatabase(currentState(), currentTurn()));
  snapshots.value = saveSnapshot(snap);
  toast.success(`已记录第 ${snap.turn} 回合快照`);
}

function clearAll() {
  clearSnapshots();
  snapshots.value = [];
  toast.success('快照已清空');
}

function exportNow() {
  downloadText(exportDatabase(db.value), `剧情数据库-第${db.value.turn}回合.json`);
}

async function copySchema() {
  try {
    await navigator.clipboard.writeText(schema.value);
    toast.success('表结构已复制');
  } catch {
    toast.error('复制失败');
  }
}

onMounted(refresh);
</script>

<style scoped>
.dbp {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  /* 设置页的 .cards 是 minmax(340px,1fr) 的自动网格，本面板是它的直接子项；
     不跨列就会被压成一格（约 340px），表头挤成竖排。 */
  grid-column: 1 / -1;
}

.dbp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding-bottom: 0.8rem;
  border-bottom: 1px solid var(--gm-line);
}

.dbp-title {
  margin: 0 0 0.25rem;
  font-family: var(--cc-calligraphy);
  font-size: 19px;
  letter-spacing: 0.04em;
  color: var(--cc-text);
}

.dbp-sub {
  margin: 0;
  max-width: 64ch;
  font-size: 12px;
  line-height: 1.65;
  color: var(--cc-text-3);
}

.dbp-actions {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.dbp-warn {
  margin: 0;
  padding: 0.6rem 0.85rem;
  list-style: none;
  border: 1px solid rgba(var(--cc-warning-rgb), 0.28);
  border-radius: var(--fx-radius-sm, 5px);
  background: rgba(var(--cc-warning-rgb), 0.07);
  font-size: 12px;
  line-height: 1.6;
  color: var(--cc-warning);
}

.dbp-section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.dbp-section-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--cc-text-2);
}

.dbp-count {
  padding: 0 0.4rem;
  border-radius: 99px;
  background: var(--gm-block-2);
  font-size: 10.5px;
  font-weight: 400;
  color: var(--cc-text-3);
}

.dbp-hint {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.dbp-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.dbp-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.6rem;
  border: 1px solid var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block);
  color: var(--cc-text-2);
  font-size: 12px;
  cursor: pointer;
}

.dbp-tab.on {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
  background: var(--cc-selected-bg);
  color: var(--cc-text);
}

.dbp-tab-count {
  padding: 0 0.3rem;
  border-radius: 99px;
  background: var(--gm-block-2);
  font-size: 10px;
  color: var(--cc-text-3);
}

.dbp-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
}

.dbp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}

.dbp-table th,
.dbp-table td {
  padding: 0.4rem 0.6rem;
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid var(--gm-line);
}

.dbp-table th {
  background: var(--gm-block-2);
  color: var(--cc-gold);
  font-weight: 500;
}

.dbp-table td {
  color: var(--cc-text-2);
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 补录行：虚线左边线 + 斜体，和状态里抽出来的行区分开 */
.dbp-table tr.dbp-row-bf td {
  background: color-mix(in srgb, var(--cc-gold) 6%, transparent);
  font-style: italic;
}

.dbp-table tr.dbp-row-bf td:first-child {
  border-left: 2px dashed var(--cc-gold);
  color: var(--cc-gold);
}

.dbp-more {
  margin: 0;
  padding: 0.4rem 0.6rem;
  font-size: 11px;
  color: var(--cc-text-3);
}

.dbp-snaps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.dbp-snap {
  display: grid;
  grid-template-columns: 90px 60px minmax(0, 1fr);
  gap: 0.6rem;
  align-items: center;
  padding: 0.35rem 0.6rem;
  border: 1px solid var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block);
  font-size: 11.5px;
}

.dbp-snap-turn {
  color: var(--cc-gold);
}

.dbp-snap-at {
  color: var(--cc-text-3);
}

.dbp-snap-sum {
  color: var(--cc-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* AI 补录列表：和快照同一个视觉语言，多一列类型标签与删除按钮 */
.dbp-backfill {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.dbp-bf-item {
  display: grid;
  grid-template-columns: 44px 110px minmax(0, 1fr) 52px 20px;
  gap: 0.5rem;
  align-items: center;
  padding: 0.35rem 0.6rem;
  border: 1px dashed var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block);
  font-size: 11.5px;
}

.dbp-bf-kind {
  color: var(--cc-gold);
  text-align: center;
  border: 1px solid var(--cc-border);
  border-radius: 3px;
  line-height: 1.5;
}

.dbp-bf-name {
  color: var(--cc-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dbp-bf-note {
  color: var(--cc-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dbp-bf-at {
  color: var(--cc-text-3);
  font-size: 10.5px;
}

.dbp-bf-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--cc-text-3);
  cursor: pointer;
}

.dbp-bf-del:hover {
  color: var(--cc-danger, #d9534f);
  background: var(--cc-inset);
}

.dbp-schema {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--cc-inset);
  font-family: var(--font-family-mono, monospace);
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--cc-text-2);
  white-space: pre-wrap;
  word-break: break-all;
}

.dbp-empty {
  margin: 0;
  font-size: 12px;
  color: var(--cc-text-3);
}
</style>
