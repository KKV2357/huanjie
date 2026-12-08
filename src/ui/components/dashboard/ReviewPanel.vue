<template>
  <div class="vrp">
    <header class="vrp-head">
      <div>
        <h3 class="vrp-title">一致性与锚点</h3>
        <p class="vrp-sub">
          回合结束后拿「正文说了什么」跟「存档改了什么」对一遍：装备槽指向了不存在的东西、同一件物品占两格、
          背包标记与槽位脱节，这些代码能确定，直接算；正文写了得失而状态没动，这类要模型读正文才看得出。
          下面还有各角色的出图锚点——把不随剧情变的视觉特征固定下来，换场景也不会换脸。
        </p>
      </div>
      <div class="vrp-actions">
        <button type="button" class="cc-btn small" :disabled="busy" @click="rescan">
          <RefreshCw :size="14" /><span>重新扫描</span>
        </button>
        <button
          type="button"
          class="cc-btn small"
          :disabled="busy || !aiEnabled"
          :title="aiEnabled ? '让模型读一遍正文，找出正文与存档的缺口' : '先在「API 管理」里启用「变量审查（回合后）」'"
          @click="runAiReview"
        >
          <Sparkles :size="14" /><span>模型复核</span>
        </button>
      </div>
    </header>

    <ul v-if="report?.warnings?.length" class="vrp-warn">
      <li v-for="w in report.warnings" :key="w">{{ w }}</li>
    </ul>

    <div class="vrp-stats">
      <span class="vrp-stat err"><b>{{ report?.counts.error ?? 0 }}</b>错误</span>
      <span class="vrp-stat warn"><b>{{ report?.counts.warn ?? 0 }}</b>警告</span>
      <span class="vrp-stat info"><b>{{ report?.counts.info ?? 0 }}</b>提示</span>
      <span class="vrp-stat"><b>{{ report?.autoFixable ?? 0 }}</b>可一键修</span>
      <span class="vrp-stat"><b>{{ report?.needsConfirm ?? 0 }}</b>需人工确认</span>
      <span class="vrp-stat ghost">
        扫描 {{ report?.subjects ?? 0 }} 人 · {{ report?.slots ?? 0 }} 个占位 · {{ report?.items ?? 0 }} 件物品
      </span>
    </div>

    <p v-if="lastAuto" class="vrp-last">
      上一回合自动扫描（{{ lastAutoTime }}）：{{ lastAuto.report.counts.error }} 错误 /
      {{ lastAuto.report.counts.warn }} 警告 / {{ lastAuto.report.counts.info }} 提示。回合末只上报，不改档。
    </p>

    <p v-if="aiNotes" class="vrp-ai-notes">模型结论：{{ aiNotes }}</p>

    <section class="vrp-section">
      <h4 class="vrp-section-title">问题清单<span class="vrp-count">{{ issues.length }}</span></h4>
      <p v-if="!issues.length" class="vrp-empty">
        没有发现矛盾。装备槽与背包对得上，标记也没脱节——正常回合跑完是这个样子。
      </p>
      <ul v-else class="vrp-issues">
        <li v-for="issue in issues" :key="issue.id" class="vrp-issue" :class="issue.severity">
          <label class="vrp-issue-pick">
            <input
              type="checkbox"
              :checked="selected.includes(issue.id)"
              :disabled="!issue.autoFix"
              @change="togglePick(issue.id)"
            />
          </label>
          <div class="vrp-issue-body">
            <div class="vrp-issue-head">
              <span class="vrp-badge" :class="issue.severity">{{ severityLabel(issue.severity) }}</span>
              <span class="vrp-issue-title">{{ issue.title }}</span>
              <span class="vrp-issue-subject">{{ issue.subjectKind === 'player' ? '主角' : 'NPC' }}·{{ issue.subject }}</span>
              <span v-if="issue.slot" class="vrp-issue-slot">{{ issue.slot }}</span>
            </div>
            <p class="vrp-issue-detail">{{ issue.detail }}</p>
            <p v-if="issue.evidence" class="vrp-issue-evidence">正文：「{{ issue.evidence }}」</p>
            <p v-if="issue.commands.length" class="vrp-issue-fix">
              修复：<span v-for="(line, i) in explainIssueCommands(issue)" :key="i" class="vrp-cmd">{{ line }}</span>
            </p>
            <p v-else-if="issue.needsConfirm" class="vrp-issue-manual">需要人工判断，面板不代改。</p>
          </div>
        </li>
      </ul>
    </section>

    <div v-if="issues.some((i) => i.autoFix)" class="vrp-apply">
      <span class="vrp-apply-hint">
        勾选的都是「能确定改法」的条目；应用前会再过一遍校验，整组不通过就一条都不改。
      </span>
      <button type="button" class="cc-btn small" :disabled="busy || !selected.length" @click="applyPicked">
        <Wrench :size="14" /><span>应用 {{ selected.length }} 条修复</span>
      </button>
    </div>

    <section class="vrp-section">
      <h4 class="vrp-section-title">生图锚点<span class="vrp-count">{{ anchorRows.length }}</span></h4>
      <p class="vrp-hint">
        锚点取「存档里固化的那份」优先，没有就按档案现算规则版。档案改过而锚点没重抽时会标「已过期」——
        这时出图仍用旧锚点，脸不会突然变，要不要换脸由你决定。
        <span v-if="!aiEnabled">（模型抽取未启用，当前只能用规则版：去「API 管理」开「生图锚点抽取」）</span>
      </p>
      <ul class="vrp-anchors">
        <li v-for="row in anchorRows" :key="row.key" class="vrp-anchor">
          <div class="vrp-anchor-head">
            <span class="vrp-anchor-name">{{ row.name }}</span>
            <span class="vrp-tag ghost">{{ row.kind === 'player' ? '主角' : 'NPC' }}</span>
            <span v-if="row.status?.record" class="vrp-tag">{{ row.status.record.来源 }}版</span>
            <span v-if="row.status?.stale" class="vrp-tag stale">已过期</span>
            <span class="vrp-anchor-meta">
              {{ row.status?.record ? `字段 ${Object.keys(row.status.record.字段 || {}).length} 项` : '尚无锚点' }}
            </span>
            <span class="vrp-anchor-spacer"></span>
            <button type="button" class="cc-btn small" :disabled="busy" @click="buildAnchor(row, false)">
              <Wand2 :size="13" /><span>规则重抽</span>
            </button>
            <button
              type="button"
              class="cc-btn small"
              :disabled="busy || !aiEnabled"
              :title="aiEnabled ? '让模型读一遍档案，剔掉临时状态后重抽' : '未启用「生图锚点抽取」API'"
              @click="buildAnchor(row, true)"
            >
              <Sparkles :size="13" /><span>模型重抽</span>
            </button>
          </div>
          <p v-if="row.status?.record" class="vrp-anchor-text">{{ row.status.record.锚点句 }}</p>
          <p v-else class="vrp-anchor-text empty">还没有锚点。规则重抽是零成本的，先抽一份也能用。</p>
          <p v-if="row.status?.record?.备注" class="vrp-anchor-note">{{ row.status.record.备注 }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RefreshCw, Sparkles, Wand2, Wrench } from 'lucide-vue-next';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { toast } from '@/shared/utils/toast';
import {
  describeCommand,
  loadLastReviewReport,
  reviewGameState,
  type ReviewIssue,
  type ReviewReport,
  type ReviewSeverity,
  type StoredReviewReport,
} from '@/engine/settle/variableReview';
import { isReviewAiEnabled, mergeReports, requestAiReview } from '@/engine/settle/variableReviewAI';
import { applyReviewToStore, buildReviewState } from '@/engine/settle/variableReviewApply';
import { anchorStatusOf, ensureAnchor, refreshAnchor, type AnchorStatus } from '@/engine/rules/npc/imageAnchorService';
import type { PortraitTarget } from '@/engine/rules/image/portraitService';

const store = useGameStateStore();

const report = ref<ReviewReport | null>(null);
const selected = ref<string[]>([]);
const busy = ref(false);
const aiEnabled = ref(false);
const aiNotes = ref('');
const lastAuto = ref<StoredReviewReport | null>(null);
const anchorStatuses = ref<Record<string, AnchorStatus | null>>({});

const lastAutoTime = computed(() => {
  const iso = lastAuto.value?.savedAt || '';
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
});

const issues = computed<ReviewIssue[]>(() => report.value?.issues ?? []);

interface AnchorRow {
  key: string;
  name: string;
  kind: 'player' | 'npc';
  target: PortraitTarget;
  status: AnchorStatus | null;
}

const anchorRows = computed<AnchorRow[]>(() => {
  const rows: AnchorRow[] = [];
  const playerTarget: PortraitTarget = { kind: 'player' };
  const playerStatus = anchorStatuses.value['player'] ?? null;
  rows.push({
    key: 'player',
    name: playerStatus?.name || String((store.character as any)?.名字 || '主角'),
    kind: 'player',
    target: playerTarget,
    status: playerStatus,
  });
  const rel = (store.relationships || {}) as Record<string, any>;
  for (const key of Object.keys(rel).slice(0, 40)) {
    const name = String(rel[key]?.名字 || key);
    rows.push({
      key,
      name,
      kind: 'npc',
      target: { kind: 'npc', name },
      status: anchorStatuses.value[key] ?? null,
    });
  }
  return rows;
});

function severityLabel(sev: ReviewSeverity): string {
  if (sev === 'error') return '错误';
  if (sev === 'warn') return '警告';
  return '提示';
}

function explainIssueCommands(issue: ReviewIssue): string[] {
  return issue.commands.map((c) => describeCommand(c));
}

function togglePick(id: string) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((x) => x !== id)
    : [...selected.value, id];
}

/** 扫一遍：确定性检查 + 刷新锚点状态；勾选默认只勾「能修且是错误/警告」的 */
function rescan() {
  const view = buildReviewState();
  const next = reviewGameState(view);
  report.value = next;
  aiNotes.value = '';
  aiEnabled.value = isReviewAiEnabled();
  selected.value = next.issues
    .filter((i) => i.autoFix && i.severity !== 'info')
    .map((i) => i.id);
  lastAuto.value = loadLastReviewReport();
  refreshAnchorStatuses();
}

function refreshAnchorStatuses() {
  const map: Record<string, AnchorStatus | null> = {};
  map['player'] = anchorStatusOf({ kind: 'player' });
  const rel = (store.relationships || {}) as Record<string, any>;
  for (const key of Object.keys(rel).slice(0, 40)) {
    map[key] = anchorStatusOf({ kind: 'npc', name: String(rel[key]?.名字 || key) });
  }
  anchorStatuses.value = map;
}

async function runAiReview() {
  busy.value = true;
  try {
    const view = buildReviewState();
    const outcome = await requestAiReview(view);
    const base = report.value ?? reviewGameState(view);
    report.value = mergeReports(base, outcome);
    aiNotes.value = outcome.notes || '';
    if (outcome.rejected) {
      toast.info(`模型有 ${outcome.rejected} 条建议被校验拦下，已标为需人工确认`);
    }
    toast.success(`模型复核完成：${outcome.issues.length} 条`);
  } catch (error) {
    console.error('[变量审查] 模型复核失败', error);
    toast.error(error instanceof Error ? error.message : '模型复核失败');
  } finally {
    busy.value = false;
  }
}

async function applyPicked() {
  const picked = issues.value.filter((i) => selected.value.includes(i.id) && i.autoFix);
  const commands = picked.flatMap((i) => i.commands);
  if (!commands.length) {
    toast.info('没有可应用的修复');
    return;
  }
  busy.value = true;
  try {
    const outcome = await applyReviewToStore(commands);
    if (!outcome.ok) {
      toast.error(outcome.errors[0] || '校验未通过，未改动存档');
      return;
    }
    toast.success(`已修复 ${outcome.changed.length} 处`);
    rescan();
  } catch (error) {
    console.error('[变量审查] 应用失败', error);
    // 带出真实原因：只说「看控制台」等于让人抓瞎
    toast.error(error instanceof Error ? `应用失败：${error.message}` : '应用失败，看控制台');
  } finally {
    busy.value = false;
  }
}

async function buildAnchor(row: AnchorRow, useAi: boolean) {
  busy.value = true;
  try {
    if (!useAi || !aiEnabled.value) {
      // 规则重抽：force 但不开 AI
      await ensureAnchor(row.target, { force: true, allowAI: false });
    } else {
      await refreshAnchor(row.target);
    }
    refreshAnchorStatuses();
    toast.success(`「${row.name}」锚点已更新`);
  } catch (error) {
    console.error('[图像锚点] 重抽失败', error);
    toast.error(error instanceof Error ? error.message : '锚点重抽失败');
  } finally {
    busy.value = false;
  }
}

onMounted(rescan);
</script>

<style scoped>
.vrp {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  grid-column: 1 / -1;
}

.vrp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding-bottom: 0.8rem;
  border-bottom: 1px solid var(--gm-line);
}

.vrp-title {
  margin: 0 0 0.25rem;
  font-family: var(--cc-calligraphy);
  font-size: 19px;
  letter-spacing: 0.04em;
  color: var(--cc-text);
}

.vrp-sub {
  margin: 0;
  max-width: 70ch;
  font-size: 12px;
  line-height: 1.65;
  color: var(--cc-text-3);
}

.vrp-actions {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.vrp-warn {
  margin: 0;
  padding: 0.5rem 0.75rem;
  border-radius: 6px;
  background: color-mix(in srgb, #c0392b 12%, transparent);
  color: #d0645a;
  font-size: 12px;
  line-height: 1.6;
  list-style: none;
}

.vrp-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.8rem;
  font-size: 12px;
  color: var(--cc-text-3);
}

.vrp-stat b {
  margin-right: 0.2rem;
  font-size: 14px;
  color: var(--cc-text);
  font-variant-numeric: tabular-nums;
}

.vrp-stat.err b { color: #d0645a; }
.vrp-stat.warn b { color: #d4b878; }
.vrp-stat.info b { color: var(--cc-accent, #9db8ff); }
.vrp-stat.ghost { font-size: 11.5px; }

.vrp-ai-notes {
  margin: 0;
  font-size: 12px;
  color: var(--cc-text-2, #a9b2c3);
}

.vrp-last {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.vrp-section {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.vrp-section-title {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--cc-text);
}

.vrp-count {
  font-size: 11px;
  font-weight: 400;
  color: var(--cc-text-3);
}

.vrp-hint,
.vrp-empty {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--cc-text-3);
}

.vrp-issues {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.vrp-issue {
  display: flex;
  gap: 0.5rem;
  padding: 0.5rem 0.65rem;
  border: 1px solid var(--gm-line);
  border-left: 3px solid var(--gm-line);
  border-radius: 6px;
  background: color-mix(in srgb, var(--cc-bg) 55%, transparent);
}

.vrp-issue.error { border-left-color: #c0392b; }
.vrp-issue.warn { border-left-color: #d4b878; }
.vrp-issue.info { border-left-color: var(--cc-accent, #9db8ff); }

.vrp-issue-pick {
  padding-top: 0.15rem;
}

.vrp-issue-body {
  flex: 1;
  min-width: 0;
}

.vrp-issue-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.vrp-badge {
  padding: 0 0.3rem;
  border-radius: 3px;
  font-size: 10.5px;
  line-height: 1.7;
  color: #131a2a;
}

.vrp-badge.error { background: #d0645a; }
.vrp-badge.warn { background: #d4b878; }
.vrp-badge.info { background: var(--cc-accent, #9db8ff); }

.vrp-issue-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--cc-text);
}

.vrp-issue-subject,
.vrp-issue-slot {
  font-size: 11px;
  color: var(--cc-text-3);
}

.vrp-issue-slot {
  padding: 0 0.25rem;
  border: 1px solid var(--gm-line);
  border-radius: 3px;
}

.vrp-issue-detail,
.vrp-issue-evidence,
.vrp-issue-fix,
.vrp-issue-manual {
  margin: 0.25rem 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-3);
}

.vrp-issue-evidence {
  color: var(--cc-text-2, #a9b2c3);
  font-style: italic;
}

.vrp-cmd {
  display: inline-block;
  margin-right: 0.35rem;
  padding: 0 0.3rem;
  border-radius: 3px;
  background: color-mix(in srgb, var(--cc-accent, #9db8ff) 14%, transparent);
  color: var(--cc-text-2, #a9b2c3);
  font-family: var(--cc-mono, ui-monospace, monospace);
}

.vrp-issue-manual {
  color: #d4b878;
}

.vrp-apply {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  flex-wrap: wrap;
  padding-top: 0.6rem;
  border-top: 1px solid var(--gm-line);
}

.vrp-apply-hint {
  font-size: 11.5px;
  color: var(--cc-text-3);
}

.vrp-anchors {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.vrp-anchor {
  padding: 0.5rem 0.65rem;
  border: 1px solid var(--gm-line);
  border-radius: 6px;
}

.vrp-anchor-head {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.vrp-anchor-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--cc-text);
}

.vrp-anchor-meta {
  font-size: 11px;
  color: var(--cc-text-3);
}

.vrp-anchor-spacer {
  flex: 1;
}

.vrp-tag {
  padding: 0 0.3rem;
  border-radius: 3px;
  font-size: 10.5px;
  line-height: 1.7;
  color: #131a2a;
  background: var(--cc-accent, #9db8ff);
}

.vrp-tag.ghost {
  color: var(--cc-text-3);
  background: transparent;
  border: 1px solid var(--gm-line);
}

.vrp-tag.stale {
  background: #d4b878;
}

.vrp-anchor-text {
  margin: 0.3rem 0 0;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--cc-text-2, #a9b2c3);
}

.vrp-anchor-text.empty {
  color: var(--cc-text-3);
}

.vrp-anchor-note {
  margin: 0.2rem 0 0;
  font-size: 11px;
  color: var(--cc-text-3);
}
</style>
