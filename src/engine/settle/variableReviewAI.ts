/**
 * 变量一致性审查 —— 模型那一半
 *
 * reviewGameState 只能算「数据自己打自己」的矛盾（槽位悬空、重复占用、标记脱节）。
 * 「正文写了收下玉佩，存档却没这件东西」这种缺口，只有读过正文的模型能看出来。
 *
 * 这一层负责：
 *   ① 把「本回合正文 + 执行后的状态」整理成一份紧凑的输入（只带装备、背包、货币、位置）
 *   ② 走 variableReview 链路提示词，要求模型按「取证 → 判定 → 指令」输出
 *   ③ 把模型给的指令原样丢进 validateReviewCommands —— 模型说能改不算数，得代码放行
 *
 * 默认关闭（API 槽位 variable_review 未启用时不发请求）。审查是「建议」，从不自动落库：
 * 落不落库由玩家在面板上点。
 */

import type { ReviewCommand, ReviewIssue, ReviewReport, ReviewSeverity } from '@/engine/settle/variableReview';
import { collectReviewSubjects, describeCommand, validateReviewCommands } from '@/engine/settle/variableReview';
import { aiService } from '@/engine/ai/aiService';
import { useAPIManagementStore } from '@/app/stores/apiManagementStore';
import { useGameStateStore } from '@/app/stores/gameStateStore';

export function isReviewAiEnabled(): boolean {
  try {
    return useAPIManagementStore().isFunctionEnabled('variable_review');
  } catch {
    return false;
  }
}

/** 上一回合正文：从叙事历史里取最后一条 AI 正文 */
export function latestNarrative(): string {
  const gs = useGameStateStore();
  const list = (gs.narrativeHistory || []) as Array<{ type?: string; content?: string }>;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const msg = list[i];
    if (!msg) continue;
    if (msg.type === 'ai' || msg.type === 'gm' || msg.type === 'system') {
      const text = String(msg.content || '').trim();
      if (text) return text;
    }
  }
  return '';
}

/** 上一回合模型实际给出的指令（若有记录）：判断「它以为自己改了」还是「根本没写」 */
function latestCommands(): unknown[] {
  const gs = useGameStateStore();
  const list = (gs.narrativeHistory || []) as Array<{ metadata?: { commands?: unknown[] } }>;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const cmds = list[i]?.metadata?.commands;
    if (Array.isArray(cmds) && cmds.length) return cmds;
  }
  return [];
}

function numberText(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : String(value ?? '');
}

/** 状态快照：只带审查关心的字段，避免把几万字的世界书塞给模型 */
export function buildReviewSnapshot(state: unknown): string {
  const subjects = collectReviewSubjects(state);
  const root = (state ?? {}) as Record<string, any>;
  const lines: string[] = [];

  const pos = root.角色?.位置;
  if (pos) {
    lines.push('## 主角位置');
    lines.push(`描述：${String(pos.描述 || '')}`);
  }

  for (const subject of subjects) {
    const label = subject.kind === 'player' ? `主角（${subject.name}）` : `NPC（${subject.name}）`;
    const slots = Object.entries(subject.equipment || {}).filter(([, v]) => {
      if (v == null) return false;
      if (typeof v === 'string') return !!v.trim();
      if (typeof v === 'object') return !!String((v as any)?.物品ID || '').trim();
      return true;
    });
    const bag = (subject.inventory as any)?.物品 || {};
    const bagEntries = Object.entries(bag as Record<string, any>);
    if (!slots.length && !bagEntries.length) continue;

    lines.push(`## ${label}`);
    if (slots.length) {
      lines.push('装备槽：');
      for (const [slot, v] of slots) {
        const id = typeof v === 'string' ? v : String((v as any)?.物品ID || '');
        const item = (bag as Record<string, any>)[id];
        lines.push(`- ${slot} = ${id}${item ? `（${item.名称 || ''}）` : '（背包里没有）'}`);
      }
    }
    if (bagEntries.length) {
      lines.push('背包：');
      for (const [id, item] of bagEntries.slice(0, 40)) {
        const it = (item ?? {}) as Record<string, any>;
        lines.push(
          `- ${id}｜${it.名称 || ''}｜${it.类型 || ''}｜数量 ${numberText(it.数量)}${it.已装备 ? '｜已装备' : ''}`,
        );
      }
      if (bagEntries.length > 40) lines.push(`- ……另有 ${bagEntries.length - 40} 件未列出`);
    }
    const currencies = (subject.inventory as any)?.货币;
    if (currencies && typeof currencies === 'object') {
      const parts = Object.entries(currencies as Record<string, any>)
        .map(([k, v]) => `${v?.名称 || k} ${numberText(v?.数量)}`)
        .filter(Boolean);
      if (parts.length) lines.push(`货币：${parts.join(' / ')}`);
    }
  }

  return lines.join('\n');
}

interface AiIssueRaw {
  severity?: string;
  kind?: string;
  subject?: string;
  title?: string;
  detail?: string;
  evidence?: string;
  key?: string;
  current?: unknown;
  expected?: unknown;
  command?: { action?: string; key?: string; value?: unknown } | null;
  needs_confirm?: boolean;
}

/** 宽松解析：模型常把 JSON 包在代码块里，或前后多说一句 */
export function parseReviewJson(raw: string): { issues: AiIssueRaw[]; notes: string } | null {
  const text = String(raw || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as { issues?: AiIssueRaw[]; notes?: string };
    return { issues: Array.isArray(parsed.issues) ? parsed.issues : [], notes: String(parsed.notes || '') };
  } catch {
    return null;
  }
}

function severityOf(raw: string | undefined): ReviewSeverity {
  if (raw === 'error') return 'error';
  if (raw === 'info') return 'info';
  return 'warn';
}

function commandOf(raw: AiIssueRaw): ReviewCommand | null {
  const cmd = raw.command;
  if (!cmd || cmd.action !== 'set' || typeof cmd.key !== 'string') return null;
  const value = cmd.value;
  if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null;
  return { action: 'set', key: cmd.key, value: value as ReviewCommand['value'] };
}

export interface AiReviewOutcome {
  issues: ReviewIssue[];
  notes: string;
  /** 模型给了但被代码闸拦掉的条数（说明模型在乱改，面板要能看见） */
  rejected: number;
  rawIssueCount: number;
}

/**
 * 让模型审一遍。
 * 注意：这里返回的 issue 已经过 validateReviewCommands —— 被拦下的条目标成「需人工确认」，
 * 不带可执行命令，避免玩家一点「全部修复」就把存档改坏。
 */
export async function requestAiReview(state: unknown): Promise<AiReviewOutcome> {
  const { buildChainPrompt } = await import('@/engine/prompt/library/chains');
  const system = await buildChainPrompt('variableReview', {});
  const narrative = latestNarrative();
  const commands = latestCommands();
  const snapshot = buildReviewSnapshot(state);

  const user = [
    '# 本回合正文',
    narrative || '（没有取到正文）',
    '',
    '# 本回合模型给出的指令（可能为空，也可能与正文不一致）',
    commands.length ? JSON.stringify(commands, null, 2).slice(0, 6000) : '（无记录）',
    '',
    '# 执行后的状态',
    snapshot || '（状态为空）',
    '',
    '按【变量一致性审查】的规则输出 JSON。只报你能在正文里找到原句的问题。',
  ].join('\n');

  const raw = await aiService.generateRaw({
    ordered_prompts: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    usageType: 'variable_review',
    should_stream: false,
    responseFormat: 'json_object',
  });

  const parsed = parseReviewJson(raw);
  if (!parsed) throw new Error('审查返回的不是合法 JSON');

  const issues: ReviewIssue[] = [];
  let rejected = 0;

  parsed.issues.slice(0, 12).forEach((rawIssue, index) => {
    const subjectName = String(rawIssue.subject || '主角').trim();
    const bySubject = collectReviewSubjects(state).find((s) => s.name === subjectName);
    const subjectKind: 'player' | 'npc' = bySubject?.kind || (subjectName === '主角' ? 'player' : 'npc');
    const command = commandOf(rawIssue);
    let commands: ReviewCommand[] = [];
    let autoFix = false;
    let needsConfirm = rawIssue.needs_confirm === true || !command;

    if (command) {
      const validation = validateReviewCommands([command], state);
      if (validation.ok && validation.commands.length) {
        commands = validation.commands;
        autoFix = !needsConfirm;
      } else {
        rejected += 1;
        needsConfirm = true;
        commands = [];
      }
    }

    issues.push({
      id: `ai:${subjectName}:${String(rawIssue.key || rawIssue.kind || index)}`,
      severity: severityOf(rawIssue.severity),
      code: `ai-${String(rawIssue.kind || 'other')}`,
      subjectKind,
      subject: subjectName,
      title: String(rawIssue.title || '正文与状态不一致').slice(0, 40),
      detail: String(rawIssue.detail || '').slice(0, 400),
      evidence: String(rawIssue.evidence || '').slice(0, 160),
      autoFix,
      needsConfirm,
      keyPath: typeof rawIssue.key === 'string' ? rawIssue.key : undefined,
      commands: autoFix ? commands : [],
    });
  });

  return { issues, notes: parsed.notes, rejected, rawIssueCount: parsed.issues.length };
}

/** 把模型结论并进本地报告（本地结论优先，模型条目排后面） */
export function mergeReports(local: ReviewReport, ai: AiReviewOutcome): ReviewReport {
  const seen = new Set(local.issues.map((i) => i.id));
  const merged = [...local.issues, ...ai.issues.filter((i) => !seen.has(i.id))];
  merged.sort((a, b) => {
    const order: Record<ReviewSeverity, number> = { error: 0, warn: 1, info: 2 };
    return order[a.severity] - order[b.severity];
  });
  const counts = { error: 0, warn: 0, info: 0 };
  let autoFixable = 0;
  let needsConfirm = 0;
  for (const issue of merged) {
    counts[issue.severity] += 1;
    if (issue.autoFix) autoFixable += 1;
    if (issue.needsConfirm) needsConfirm += 1;
  }
  return { ...local, issues: merged, counts, autoFixable, needsConfirm };
}

/** 面板展示用：把修复命令翻成人话 */
export function explainIssueCommands(issue: ReviewIssue): string[] {
  return issue.commands.map((c) => describeCommand(c));
}
