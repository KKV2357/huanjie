/**
 * 判定台账：把「谁说了算」从模型手里拿回来。
 *
 * 现状的问题：
 *   `formatJudgementBlock` 已经把**判定值**算好并塞进提示词了（基础、幸运点、环境、状态
 *   都是程序算的），但正文里那个 `〔类型:结果,判定值:X,难度:Y,基础:B,幸运:±L,环境:±E,状态:±S〕`
 *   是模型自己写的 —— 它同时当选手又当裁判。常见走样有三种：
 *     1) 四个加数抄错，判定值对不上基础+幸运+环境+状态；
 *     2) 判定值明明 ≥ 难度，却写「失败」（或反过来，明明不够却写「完美」）；
 *     3) 上回合已经判定过的事，下一回合重掷一次。
 *
 * 这里做三件事，都不改执行层：
 *   · `rememberRound` —— 提示词构建时把这一轮的判定数据留在内存里（含掷好的幸运点）；
 *   · `settleJudgementText` —— 正文落库前逐块核账：加数取台账、判定值重算、结果按档位定，
 *     不正确的就地改写。改写的是**数字与结论**，不是文笔；
 *   · `writeJudgementRecord` / `judgementRecordPrompt` —— 把核过的判定记进存档，
 *     下一回合提示词里列出「上回合判定已定，不得重投」。
 *
 * 参照霍格沃茨那套 `<判定 属性=… dc=…>` 协议：模型只给参数（类型、难度），
 * 骰子与结论归程序。
 */

import {
  computeJudgementResult,
  type JudgementRound,
} from '@/engine/settle/judgement';

export interface JudgementRecord {
  类型: string;
  判定值: number;
  难度: number;
  基础: number;
  幸运: number;
  环境: number;
  状态: number;
  结果: string;
}

export interface JudgementSettleResult {
  /** 改写后的正文（没改动时与原串一致） */
  text: string;
  /** 改写了几块 */
  fixedCount: number;
  /** 核过的判定（供存档与下回合提示词） */
  records: JudgementRecord[];
  /** 给人看的说明：哪一块、原来写的是什么 */
  notes: string[];
}

const signed = (n: number): string => (n >= 0 ? `+${n}` : String(n));

// -----------------------------------------------------------------------
// 一、本轮台账（内存，单局一份）
// -----------------------------------------------------------------------

let currentRound: JudgementRound | null = null;

/** 提示词构建时调用：记住这一轮掷好的判定数据 */
export function rememberRound(round: JudgementRound): void {
  currentRound = round;
}

/** 拿这一轮的台账；还没构建过提示词时为 null */
export function lastRound(): JudgementRound | null {
  return currentRound;
}

/** 换角色 / 重开时清空，免得拿上一局的幸运点去核这一局的账 */
export function clearJudgementRound(): void {
  currentRound = null;
}

// -----------------------------------------------------------------------
// 二、核账
// -----------------------------------------------------------------------

const BLOCK_RE = /〔([^〕]{4,400})〕/g;

/** `类型:结果,判定值:X,难度:Y,基础:B,幸运:±L,环境:±E,状态:±S` 拆成可核对的形状 */
interface ParsedBlock {
  type: string;
  result: string;
  fields: Record<string, string>;
}

function parseBlock(inner: string): ParsedBlock | null {
  const segments = inner.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  if (segments.length < 3) return null;
  const head = segments[0];
  const headMatch = /^([^:：]+)[:：]\s*(.+)$/.exec(head);
  if (!headMatch) return null;

  const fields: Record<string, string> = {};
  for (let i = 1; i < segments.length; i += 1) {
    const m = /^([^:：]+)[:：]\s*(.+)$/.exec(segments[i]);
    if (!m) continue;
    fields[m[1].trim()] = m[2].trim();
  }
  return { type: headMatch[1].trim(), result: headMatch[2].trim(), fields };
}

/** 从 `±L` / `L` / `+3` 里取数；一个数字都抠不出来时返回 null（不当作 0） */
function numberOf(raw: string | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^0-9+\-.]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function environmentForType(type: string, round: JudgementRound | null): number {
  if (!round) return 0;
  if (type === '修炼' || type === '突破') return round.环境.修炼;
  if (type === '炼制') return round.环境.炼制;
  if (type === '战斗攻' || type === '战斗防' || type === '战斗') return round.环境.战斗;
  return 0;
}

/**
 * 逐块核账并改写。
 *
 * 加数一律以台账为准（台账里没有的类型才用模型写的数），
 * 判定值重算成 基础+幸运+环境+状态，结果按 判定值 与 难度 的档位重定。
 * 只碰「像判定块」的〔〕—— 缺 判定值 或 难度 的整段跳过，不猜。
 */
export function settleJudgementText(
  text: string,
  round: JudgementRound | null = currentRound,
): JudgementSettleResult {
  const notes: string[] = [];
  const records: JudgementRecord[] = [];
  let fixedCount = 0;

  if (typeof text !== 'string' || !text) {
    return { text: typeof text === 'string' ? text : '', fixedCount, records, notes };
  }

  const settledText = text.replace(BLOCK_RE, (whole, inner: string) => {
    const parsed = parseBlock(inner);
    if (!parsed) return whole;

    const writtenValue = numberOf(parsed.fields.判定值);
    const dc = numberOf(parsed.fields.难度);
    // 没有判定值或难度，不是能核的块（比如〔灵气+1〕这类标注）
    if (writtenValue === null || dc === null) return whole;

    const baseFromRound = round ? round.分项?.[parsed.type]?.基础 : undefined;
    const base = Number.isFinite(Number(baseFromRound))
      ? Number(baseFromRound)
      : numberOf(parsed.fields.基础);
    if (base === null) return whole;

    const lucky = round ? round.幸运点 : numberOf(parsed.fields.幸运) ?? 0;
    const status = round ? round.状态修正 : numberOf(parsed.fields.状态) ?? 0;
    const env = round ? environmentForType(parsed.type, round) : numberOf(parsed.fields.环境) ?? 0;

    const value = base + lucky + env + status;
    const result = computeJudgementResult(value, dc);

    const rebuilt = `〔${parsed.type}:${result},判定值:${value},难度:${dc},基础:${base},幸运:${signed(lucky)},环境:${signed(env)},状态:${signed(status)}〕`;

    const changed =
      result !== parsed.result ||
      value !== writtenValue ||
      numberOf(parsed.fields.基础) !== base ||
      numberOf(parsed.fields.幸运) !== lucky ||
      numberOf(parsed.fields.环境) !== env ||
      numberOf(parsed.fields.状态) !== status;

    records.push({ 类型: parsed.type, 判定值: value, 难度: dc, 基础: base, 幸运: lucky, 环境: env, 状态: status, 结果: result });

    if (!changed) return whole;

    fixedCount += 1;
    notes.push(
      `${parsed.type}：原文「${parsed.result}·判定值${writtenValue}」→「${result}·判定值${value}」（难度${dc}）`,
    );
    return rebuilt;
  });

  return { text: settledText, fixedCount, records, notes };
}

/**
 * 把一条判定摊开成一行账：`战斗攻：基础40 + 幸运+5 + 环境+1 + 状态-2 = 44 vs 难度44 → 成功`
 *
 * 这就是界面上那个「骰子面板」的全部内容 —— 玩家要看的不是结论，是**账**：
 * 凭什么 44、难度为什么是 44、差在哪儿。藏起来就只剩「AI 说了算」的体感。
 */
export function judgementLineOf(r: JudgementRecord): string {
  const parts = [`基础${r.基础}`, `幸运${signed(r.幸运)}`];
  if (r.环境) parts.push(`环境${signed(r.环境)}`);
  if (r.状态) parts.push(`状态${signed(r.状态)}`);
  return `${r.类型}：${parts.join(' + ')} = ${r.判定值} vs 难度${r.难度} → ${r.结果}`;
}

export function judgementLinesOf(records: readonly JudgementRecord[]): string[] {
  return (records ?? []).map(judgementLineOf);
}

// -----------------------------------------------------------------------
// 三、落库 + 下回合提示词
// -----------------------------------------------------------------------

/** 存档里的字段名。不写进 CharacterBaseInfo（那里是玩家可见的档案），单独挂在 角色 下。 */
const STAMP_KEY = '判定结果';

/**
 * 把核过的判定记进存档，供下一回合提示词引用。
 *
 * 只留最近一次（不攒历史）：它的作用只是「上一回合已经这么判了，别重投」，
 * 攒长了既占 token 又会被模型拿来当「历史战绩」引用。
 */
export function writeJudgementRecord(saveData: unknown, records: JudgementRecord[], round?: JudgementRound | null): boolean {
  if (!saveData || typeof saveData !== 'object') return false;
  if (!Array.isArray(records) || records.length === 0) return false;
  const character = (saveData as Record<string, any>).角色;
  if (!character || typeof character !== 'object') return false;

  character[STAMP_KEY] = {
    幸运点: round ? round.幸运点 : records[0].幸运,
    状态修正: round ? round.状态修正 : records[0].状态,
    记录: records.slice(0, 6),
  };
  return true;
}

export function readJudgementRecord(saveData: unknown): { 幸运点: number; 状态修正: number; 记录: JudgementRecord[] } | null {
  if (!saveData || typeof saveData !== 'object') return null;
  const raw = (saveData as Record<string, any>).角色?.[STAMP_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const list = Array.isArray((raw as Record<string, any>).记录) ? (raw as Record<string, any>).记录 : [];
  return {
    幸运点: Number((raw as Record<string, any>).幸运点) || 0,
    状态修正: Number((raw as Record<string, any>).状态修正) || 0,
    记录: list.filter((r: unknown) => r && typeof r === 'object') as JudgementRecord[],
  };
}

/**
 * 下一回合的「上回合已定」块。
 *
 * 这一段是**强制消费**的抓手：没有它，模型每次遇到同一件事都从头掷一次骰子；
 * 有了它，「你已经输了这一手」就是存档事实，不是模型的心情。
 */
export function judgementRecordPrompt(saveData: unknown): string {
  const stamp = readJudgementRecord(saveData);
  if (!stamp || stamp.记录.length === 0) return '';

  const lines = stamp.记录.map(
    (r) => `- ${r.类型}：判定值${r.判定值} vs 难度${r.难度} → **${r.结果}**`,
  );
  return [
    '# 上一回合判定（已定，禁止重投）',
    `幸运${signed(stamp.幸运点)}，状态${signed(stamp.状态修正)}，由程序掷定。`,
    ...lines,
    '这几条已经是发生过的**事实**：本回合接着写时，后果按上面的结果结算（失败就写吃亏、大失败就写重伤或损失），不得改判、不得重掷、不当作没发生。要开启新的一件事，才重新按[本回合判定数据]判一次。',
  ].join('\n');
}
