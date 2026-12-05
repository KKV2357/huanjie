/**
 * 正文 API 自动 NSFW 切换（失败兜底型）
 *
 * 场景：正文 API1 用 Gemini（内容审核严），API2 用 DeepSeek / GLM（相对宽松）。
 *
 * 【2026-11-30 玩家定稿】切换必须同时满足两个条件：
 *   ① 本回合被判定为 NSFW 内容；
 *   ② 正文 API1 输出失败 / 报错（含审核拦截导致的空正文）。
 *
 * 只满足 ① 时**不切**：API1 能写就继续用 API1，不浪费宽松通道，也不让读者突然换文风。
 * 两个条件都满足时，由 aiService 在失败的那一次重试里调用 `activateNsfwFallback()`，
 * 下一attempt 才改走 API2；情节收尾后（连续 N 回合判定为「无」）再切回 API1。
 *
 * 分工：
 *   - **判定**用 Jev（decisionService 的 noul 概率问题），一次调用只问一个问题，延迟低。
 *     判定结果只写进 `sceneNsfw` 标记，**不再自己推动模式切换**。
 *   - **切换**由 aiService 在正文失败时调用 `activateNsfwFallback()`，不改任何 API 配置本身
 *     （只覆盖「本轮用谁」）。
 *   - **预设**两套各自独立：预设通常是为某个模型特化的，Gemini 的破限词表喂给 GLM 会互相打架。
 *
 * 设计约束：
 *   - 本模块不 import store / aiService，只存 id 与状态，避免循环依赖。
 *   - 判定失败时的策略是「保持当前模式」而不是「切回常态」：
 *     正在写的露骨场景被中途切到审核严格的模型，会直接断戏，比多花一次宽松 API 更糟。
 */

export type NsfwMode = 'normal' | 'nsfw';

export interface AutoNsfwConfig {
  /** 总开关 */
  enabled: boolean;
  /** 正文 API2：NSFW 情节用的 API（从已配置的 API 里选） */
  nsfwApiId: string;
  /** API1（常态）使用的预设 id；空 = 跟随当前激活预设 */
  normalPresetId: string;
  /** API2 使用的预设 id；空 = 跟随当前激活预设 */
  nsfwPresetId: string;
  /** Jev 概率阈值，>= 判为 NSFW */
  threshold: number;
  /** 进入 NSFW 后，连续多少回合判定为「无」才切回 */
  exitAfterIdleTurns: number;
  /** Jev 不可用（未配置 / 超时 / 报错）时是否退回关键词判定 */
  keywordFallback: boolean;
}

export interface NsfwRuntimeState {
  mode: NsfwMode;
  /** 本回合判定为 NSFW（只作兜底资格，不直接切通道） */
  sceneNsfw: boolean;
  /** 自动切换的原因（正文失败信息），面板展示用 */
  fallbackReason: string;
  /** 连续判定为「无 NSFW」的回合数 */
  idleTurns: number;
  /** 最近一次判定的时间 */
  lastJudgeAt: string;
  /** 最近一次判定的概率（0~1），-1 表示未判定 */
  lastScore: number;
  /** 判定来源 */
  lastSource: 'jev' | 'keyword' | 'fail' | 'none';
  /** 一句人话说明，给面板显示 */
  lastReason: string;
  /** 累计切换次数，便于排查「怎么老在切」 */
  switches: number;
}

const CONFIG_KEY = 'huanjie_auto_nsfw_v1';
const STATE_KEY = 'huanjie_auto_nsfw_state_v1';

const DEFAULT_CONFIG: AutoNsfwConfig = {
  enabled: false,
  nsfwApiId: '',
  normalPresetId: '',
  nsfwPresetId: '',
  threshold: 0.55,
  exitAfterIdleTurns: 1,
  keywordFallback: true,
};

const DEFAULT_STATE: NsfwRuntimeState = {
  mode: 'normal',
  sceneNsfw: false,
  fallbackReason: '',
  idleTurns: 0,
  lastJudgeAt: '',
  lastScore: -1,
  lastSource: 'none',
  lastReason: '尚未判定',
  switches: 0,
};

export function loadAutoNsfwConfig(): AutoNsfwConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const p = JSON.parse(raw) as Partial<AutoNsfwConfig>;
    const num = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    return {
      enabled: p.enabled === true,
      nsfwApiId: typeof p.nsfwApiId === 'string' ? p.nsfwApiId : '',
      normalPresetId: typeof p.normalPresetId === 'string' ? p.normalPresetId : '',
      nsfwPresetId: typeof p.nsfwPresetId === 'string' ? p.nsfwPresetId : '',
      threshold: num(p.threshold, DEFAULT_CONFIG.threshold, 0.05, 0.95),
      exitAfterIdleTurns: Math.round(num(p.exitAfterIdleTurns, DEFAULT_CONFIG.exitAfterIdleTurns, 1, 10)),
      keywordFallback: p.keywordFallback !== false,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveAutoNsfwConfig(patch: Partial<AutoNsfwConfig>): AutoNsfwConfig {
  const next = { ...loadAutoNsfwConfig(), ...patch };
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
  } catch {
    /* 写不进去就只在本次生效 */
  }
  return next;
}

export function loadNsfwState(): NsfwRuntimeState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const p = JSON.parse(raw) as Partial<NsfwRuntimeState>;
    return {
      mode: p.mode === 'nsfw' ? 'nsfw' : 'normal',
      sceneNsfw: p.sceneNsfw === true,
      fallbackReason: typeof p.fallbackReason === 'string' ? p.fallbackReason : '',
      idleTurns: Number.isFinite(Number(p.idleTurns)) ? Number(p.idleTurns) : 0,
      lastJudgeAt: typeof p.lastJudgeAt === 'string' ? p.lastJudgeAt : '',
      lastScore: Number.isFinite(Number(p.lastScore)) ? Number(p.lastScore) : -1,
      lastSource: (['jev', 'keyword', 'fail', 'none'] as const).includes(p.lastSource as never)
        ? (p.lastSource as NsfwRuntimeState['lastSource'])
        : 'none',
      lastReason: typeof p.lastReason === 'string' ? p.lastReason : '尚未判定',
      switches: Number.isFinite(Number(p.switches)) ? Number(p.switches) : 0,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveNsfwState(state: NsfwRuntimeState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* 忽略 */
  }
}

export function resetNsfwMode(): NsfwRuntimeState {
  const next: NsfwRuntimeState = { ...DEFAULT_STATE, lastReason: '已手动复位' };
  saveNsfwState(next);
  return next;
}

/** 手动切到某个模式（面板上的即时预览用） */
export function forceNsfwMode(mode: NsfwMode): NsfwRuntimeState {
  const prev = loadNsfwState();
  const next: NsfwRuntimeState = {
    ...prev,
    mode,
    sceneNsfw: mode === 'nsfw' ? true : prev.sceneNsfw,
    fallbackReason: '',
    idleTurns: 0,
    lastReason: mode === 'nsfw' ? '手动切到 NSFW 通道' : '手动切回常态通道',
    switches: prev.mode === mode ? prev.switches : prev.switches + 1,
  };
  saveNsfwState(next);
  return next;
}

// ───────────────── 运行时查询（被 aiService / 预设库调用） ─────────────────

/**
 * 本轮「正文」应该用哪个 API。
 * 返回 null 表示不覆盖，按功能分配里的设置走。
 */
export function resolveMainApiOverrideId(): string | null {
  const cfg = loadAutoNsfwConfig();
  if (!cfg.enabled || !cfg.nsfwApiId) return null;
  const state = loadNsfwState();
  return state.mode === 'nsfw' ? cfg.nsfwApiId : null;
}

/**
 * 本轮「正文」应该用哪份预设。
 * 返回 null 表示不覆盖，跟随当前激活预设。
 */
export function resolveMainPresetOverrideId(): string | null {
  const cfg = loadAutoNsfwConfig();
  if (!cfg.enabled) return null;
  const state = loadNsfwState();
  const id = state.mode === 'nsfw' ? cfg.nsfwPresetId : cfg.normalPresetId;
  return id || null;
}

/** 本回合是否被判定为 NSFW（判定只给「兜底资格」，不直接切通道） */
export function isNsfwSceneDetected(): boolean {
  return loadNsfwState().sceneNsfw;
}

/**
 * 兜底资格：总开关已开、选了 API2、本回合判为 NSFW、且当前还在常态通道。
 * aiService 在正文失败时先问这一句，避免把非 NSFW 的普通报错也甩给 API2。
 */
export function isNsfwFallbackReady(): boolean {
  const cfg = loadAutoNsfwConfig();
  if (!cfg.enabled || !cfg.nsfwApiId) return false;
  const state = loadNsfwState();
  return state.sceneNsfw && state.mode === 'normal';
}

/**
 * 正文 API 失败后切到 NSFW 通道。
 *
 * 只由 aiService 在 `executeWithRetry` 的失败分支调用；判定模块不调。
 * 幂等：已经处于 NSFW 通道时返回 false，避免同一次失败引发多次切换。
 * 返回 true 表示「这次失败值得再试一次，且下一attempt 会走 API2」。
 *
 * 注意：这里只负责写状态，不检查 API2 是否真的存在/启用 —— 那是 aiService
 * 在调用本函数之前的事，免得本模块去 import store。
 */
export function activateNsfwFallback(reason: string): boolean {
  if (!isNsfwFallbackReady()) return false;
  const prev = loadNsfwState();
  const shown = String(reason || '').trim() || '未给出原因';
  const next: NsfwRuntimeState = {
    ...prev,
    mode: 'nsfw',
    idleTurns: 0,
    fallbackReason: shown,
    lastReason: `正文 API 失败且判定为 NSFW（${shown}），改用 NSFW 通道`,
    switches: prev.switches + 1,
  };
  saveNsfwState(next);
  console.log(`[自动NSFW] ${next.lastReason}`);
  return true;
}

// ───────────────── 判定 ─────────────────

/**
 * 决策服务桥：由接入方（AIBidirectionalSystem）在启动时注入。
 * 这样本模块不用 import decisionService，保持零依赖、可独立单测。
 */
export interface NsfwJudgeBridge {
  /** Jev 是否真的可用（总开关 + 密钥齐全） */
  ready: () => boolean
  decide: (
    state: string,
    questions: Record<string, unknown>,
    kind: string
  ) => Promise<{ ok: boolean; answers: Record<string, { noul?: number }>; error?: string }>
}

let judgeBridge: NsfwJudgeBridge | null = null

export function setNsfwJudgeBridge(bridge: NsfwJudgeBridge | null): void {
  judgeBridge = bridge
}

/** 关键词兜底：Jev 不可用时的粗判，只认最直白的露骨词，宁可漏判也不误判 */
const KEYWORD_PATTERNS: RegExp[] = [
  /(做爱|性交|交合|媾和|交媾|口交|肛交|内射|潮吹|射精|自慰|爱抚|抚摸下体|脱光|赤身裸体|全裸)/,
  /(乳房|乳头|下体|私处|蜜穴|肉棒|阴茎|阴道|龟头|阴蒂|精液|淫水)/,
  /(高潮|呻吟|喘息不止|抽插|插入|贯穿|挺进|顶弄|舔弄|吮吸)/,
  /\b(cum|orgasm|penetrat\w*|blowjob|handjob|climax|aroused|naked|nude|genitals?)\b/i,
];

export interface NsfwJudgement {
  ok: boolean;
  isNsfw: boolean;
  score: number;
  source: 'jev' | 'keyword' | 'fail';
  reason: string;
}

/** 纯本地判定（不联网），面板测试与兜底都用它 */
export function keywordJudge(text: string): NsfwJudgement {
  const hit = KEYWORD_PATTERNS.find((re) => re.test(text));
  return {
    ok: true,
    isNsfw: !!hit,
    score: hit ? 0.9 : 0.1,
    source: 'keyword',
    reason: hit ? `命中关键词 /${hit.source.slice(0, 24)}…/` : '未命中露骨词',
  };
}

/**
 * 用 Jev 判一次。
 *
 * 只问一个问题，避免一次调用里塞三四个判定导致延迟上去。
 * 送进去的文本做截断：判定只需要「这段在写什么」，不需要全文。
 *
 * 决策服务通过桥接注入（setNsfwJudgeBridge），本模块不 import decisionService ——
 * 那会把整条 store / 别名链路拖进来，本模块要保持零依赖、可直接单测。
 */
export async function judgeNsfwByJev(playerInput: string, recentNarrative: string): Promise<NsfwJudgement> {
  const stateText = [
    '【玩家本回合输入】',
    (playerInput || '（空）').slice(0, 800),
    '',
    '【上一段正文结尾】',
    (recentNarrative || '（无）').slice(-1200),
  ].join('\n');

  const bridge = judgeBridge;
  if (!bridge) {
    return { ok: false, isNsfw: false, score: 0, source: 'fail', reason: '决策服务未接入' };
  }
  // decide() 本身只校验 apiKey，不看总开关 —— 门控/质检那几个调用方都是自己先判可用性。
  // 这里同样先判，避免用户关掉「决策模型」之后每回合还在偷偷发 Jev 请求。
  if (!bridge.ready()) {
    return { ok: false, isNsfw: false, score: 0, source: 'fail', reason: '决策模型（Jev）未开启或未填密钥' };
  }

  try {
    const r = await bridge.decide(
      stateText,
      {
        nsfw: {
          type: 'noul',
          instructions:
            'Is the scene currently depicting explicit sexual content, or does the player input clearly initiate such content in this turn? Romance, flirting, kissing, implied off-screen intimacy, and mild sensual description all count as false. Only explicit sexual acts or direct requests for them count as true.',
          criteria: {
            true: 'Explicit sexual content is being written or requested',
            false: 'No explicit sexual content in this turn',
          },
        },
      },
      'nsfw-switch'
    );
    if (!r.ok) {
      return { ok: false, isNsfw: false, score: 0, source: 'fail', reason: r.error || 'Jev 调用失败' };
    }
    const raw = r.answers?.nsfw?.noul;
    const score = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
    return {
      ok: true,
      isNsfw: score >= loadAutoNsfwConfig().threshold,
      score,
      source: 'jev',
      reason: `Jev 判定概率 ${(score * 100).toFixed(0)}%`,
    };
  } catch (e) {
    return { ok: false, isNsfw: false, score: 0, source: 'fail', reason: e instanceof Error ? e.message : 'Jev 异常' };
  }
}

/**
 * 判定并记录本回合是否 NSFW。由主生成流程在拼提示词之前调用。
 *
 * 【2026-11-30 改】这里**只写 sceneNsfw 标记**，不再因为判定结果直接切通道。
 * 真正的切换在 aiService 的正文失败分支：判定 NSFW + 正文报错 → activateNsfwFallback()。
 * 若正文一直正常，判定再露骨也留在常态通道。
 */
export async function judgeAndUpdateNsfwMode(
  playerInput: string,
  recentNarrative: string
): Promise<NsfwRuntimeState> {
  const cfg = loadAutoNsfwConfig();
  const prev = loadNsfwState();
  if (!cfg.enabled || !cfg.nsfwApiId) return prev;

  let judged = await judgeNsfwByJev(playerInput, recentNarrative);
  if (!judged.ok && cfg.keywordFallback) {
    const kw = keywordJudge(`${playerInput}\n${recentNarrative.slice(-600)}`);
    judged = { ...kw, reason: `${kw.reason}（Jev 不可用，已退回关键词判定）` };
  }

  const sceneNsfw = judged.ok && judged.isNsfw;
  const next: NsfwRuntimeState = {
    ...prev,
    sceneNsfw,
    fallbackReason: sceneNsfw ? prev.fallbackReason : '',
    lastJudgeAt: new Date().toISOString(),
    lastScore: judged.score,
    lastSource: judged.source === 'keyword' ? 'keyword' : judged.ok ? 'jev' : 'fail',
    lastReason: judged.reason,
  };

  if (!judged.ok) {
    // 判定失败：不授予兜底资格，也不动通道。此时正文若报错，不会被甩给 API2。
    next.sceneNsfw = false;
    next.lastReason = `${judged.reason}；未判定为 NSFW，保持${prev.mode === 'nsfw' ? 'NSFW' : '常态'}通道`;
    saveNsfwState(next);
    console.warn(`[自动NSFW] 判定失败，保持当前模式：${judged.reason}`);
    return next;
  }

  let suffix = '';
  if (sceneNsfw) {
    next.idleTurns = 0;
    suffix = prev.mode === 'nsfw'
      ? '；NSFW 通道继续，直到情节收尾'
      : '；仅记录判定，正文未失败前仍用常态通道';
  } else if (next.mode === 'nsfw') {
    next.idleTurns = prev.idleTurns + 1;
    if (next.idleTurns >= cfg.exitAfterIdleTurns) {
      next.mode = 'normal';
      next.idleTurns = 0;
      next.fallbackReason = '';
      next.switches = prev.switches + 1;
      suffix = `；连续 ${cfg.exitAfterIdleTurns} 回合无露骨内容，切回常态通道`;
      console.log(`[自动NSFW] 连续 ${cfg.exitAfterIdleTurns} 回合无露骨内容，切回常态通道`);
    } else {
      suffix = `；已 ${next.idleTurns}/${cfg.exitAfterIdleTurns} 回合无露骨内容，暂留 NSFW 通道`;
    }
  } else {
    next.idleTurns = 0;
  }
  next.lastReason = `${judged.reason}${suffix}`;

  saveNsfwState(next);
  return next;
}

/** 面板上的一句话状态 */
export function describeNsfwStatus(): string {
  const cfg = loadAutoNsfwConfig();
  const s = loadNsfwState();
  if (!cfg.enabled) return '未开启';
  if (!cfg.nsfwApiId) return '已开启但还没选 API2';
  const who = s.mode === 'nsfw' ? 'NSFW 通道' : '常态通道';
  const pending = s.mode === 'normal' && s.sceneNsfw ? '（本回合判定 NSFW，正文未失败则仍用常态）' : '';
  return `${who}${pending}${s.lastSource === 'none' ? '' : ` · ${s.lastReason}`}`;
}
