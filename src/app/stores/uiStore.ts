import { defineStore } from 'pinia';
import { ref, shallowRef, computed, type Component } from 'vue';
import { sanitizeAITextForDisplay, extractTextFromJsonResponse } from '@/engine/parse/textSanitizer';
import { sanitizeRichText } from '@/engine/parse/htmlSafe';

interface RetryDialogConfig {
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmText?: string; // 可选：自定义确认按钮文本
  cancelText?: string;  // 可选：自定义取消按钮文本
  neutralText?: string; // 可选：新增第三个中立按钮的文本
  onNeutral?: () => void; // 可选：新增第三个中立按钮的回调
}

interface DetailModalConfig {
  title: string;
  content?: string; // Keep for backward compatibility
  component?: Component;
  props?: Record<string, any>;
  className?: string;
}

// 分阶段加载（开局生成等长流程的可视化进度）
export type LoadingStageStatus = 'pending' | 'active' | 'done' | 'error';

export interface LoadingStageDef {
  key: string;
  label: string;
  /** 这一步在做什么（副标题） */
  hint?: string;
  /** 玉璧中显示的书法单字 */
  glyph?: string;
  /** 进行到这一步时是否还允许取消（默认允许；写入存档之后应设为 false） */
  cancelable?: boolean;
}

export interface LoadingStage extends LoadingStageDef {
  status: LoadingStageStatus;
  /** 实时细节：如「第 1 步 · 撰写正文」「第 2 次重试」 */
  detail?: string;
  startedAt?: number;
  endedAt?: number;
}

/** 实时预览的内容类型：story=剧情正文，commands=剧情指令 JSON */
export type LoadingStreamKind = 'story' | 'commands';

// Toast 类型定义
interface ToastOptions {
  type?: 'success' | 'error' | 'warning' | 'info';
  duration?: number;
}

export const useUIStore = defineStore('ui', () => {
  // --- Toast (消息提示) ---
  const showToastState = ref(false);
  const toastMessage = ref('');
  const toastOptions = ref<ToastOptions>({});

  const isLoading = ref(false);
  const loadingText = ref('');

  // --- 分阶段加载 ---
  const loadingTitle = ref('');
  const loadingSubtitle = ref('');
  const loadingStages = ref<LoadingStage[]>([]);
  const loadingStartedAt = ref(0);
  const loadingStream = shallowRef('');
  const loadingStreamKind = ref<LoadingStreamKind | null>(null);
  const loadingCancelHandler = shallowRef<(() => void) | null>(null);
  const loadingCancelling = ref(false);
  const isStagedLoading = computed(() => isLoading.value && loadingStages.value.length > 0);
  /** 流式预览只保留最近这么多字，避免超长响应拖慢界面 */
  const LOADING_STREAM_LIMIT = 60000;
  const isAIProcessing = ref(false); // AI处理状态（持久化，切换面板时不丢失）

  // 流式响应状态（全局持久化，切换页面不丢失）
  const streamingContent = ref('');
  const rawStreamingContent = ref('');
  const currentGenerationId = ref<string | null>(null);
  const streamingTimestamp = ref<number | null>(null);

  // 思维链状态（DeepSeek Reasoner 等模型的推理过程）
  const thinkingContent = ref('');  // 思维链内容
  const isThinkingPhase = ref(false);  // 是否在思维链阶段
  const thinkingExpanded = ref(false);  // 思维链是否展开显示

  const showRetryDialogState = ref(false);
  const retryDialogConfig = ref<RetryDialogConfig | null>(null);
  const wasLoadingBeforeDialog = ref(false); // 记录显示弹窗前的loading状态
  const showCharacterManagement = ref(false);

  // --- 新增：通用详情弹窗状态 ---
  const showDetailModalState = ref(false);
  const detailModalTitle = ref('');
  const detailModalContent = ref('');
  const detailModalComponent = shallowRef<Component | null>(null);
  const detailModalProps = ref<Record<string, any> | null>(null);
  const detailModalClass = ref('');

  // --- 新增：数据验证错误弹窗状态 ---
  const showDataValidationError = ref(false);
  const dataValidationErrorMessages = ref<string[]>([]);
  const onDataValidationConfirm = ref<(() => void) | null>(null);
  const dataValidationContext = ref<'creation' | 'loading'>('creation'); // 'creation' 或 'loading'

  // --- 新增：状态变更日志查看器状态 ---
  const showStateChangeViewer = ref(false);
  const stateChangeLogToShow = ref<any | null>(null); // 存储要显示的日志

  // 当前消息的状态变更日志（仅内存存储，不持久化到本地）
  // 每次新消息来时会被清空覆盖
  const currentMessageStateChanges = ref<any | null>(null);

  // 用户输入框内容持久化
  const userInputText = ref('');

  // 最近一次“实际发送给AI”的用户输入（仅用于UI展示/排查“我说的话不生效”类反馈；不写入存档/记忆）
  const lastSentUserIntentText = ref('');
  const lastSentUserIntentSource = ref<'manual' | 'action_option' | 'mixed' | 'unknown'>('unknown');

  /**
   * 最近一次发送时的「叙事历史条数」。
   *
   * 作用：判断叙事历史最后一条到底是本回合的正文，还是上一回合的正文。
   * 只看 lastSentUserIntentText 有没有值是不够的 —— 本回合生成失败或正文为空时，
   * 叙事历史不会新增条目，最后一条仍是上一回合的正文，而输入气泡却照旧顶着渲染，
   * 于是界面上就成了「本回合输入 + 上一回合正文」，看起来像消息顺序乱了。
   * 记下发送时的条数，就能用「条数有没有变多」判断本回合是否真的产出了正文。
   */
  const lastSentUserIntentRound = ref(0);

  /** 统一清空「上一句输入」状态：文字、来源、回合号一起清，避免留下过期回合号 */
  const clearLastSentUserIntent = () => {
    lastSentUserIntentText.value = '';
    lastSentUserIntentSource.value = 'unknown';
    lastSentUserIntentRound.value = 0;
  };

  /**
   * 本回合「已经流到屏幕上的全部内容」的存档。
   *
   * 和 streamingContent 的区别只有一个，但很关键：
   *   · streamingContent 是**显示用**的，取消 / 重置 / 重试时会被立刻清空；
   *   · streamArchive 是**取证用**的，只有在开新回合时才清。
   *
   * 为什么需要：清屏发生在取消那一刻（stopCurrentRequest 先 resetStreamingState 再 abort），
   * 而后端要等到 abort 传下去才进 catch 去抢救 —— 那时 streamingContent 已经是空串，
   * 于是「抢救已生成正文」永远抢不到，玩家看到的就是「正文流出来了，然后消失」。
   * 有了这份存档，抢救读的是它，清屏再快也抹不掉。
   */
  const streamArchive = ref('');
  const appendStreamArchive = (chunk: string) => {
    if (chunk) streamArchive.value += chunk;
  };
  const clearStreamArchive = () => {
    streamArchive.value = '';
  };
  /** 抢救时该读哪一份：存档优先，其次才是还挂在屏幕上的那份 */
  const salvageSourceText = () => streamArchive.value || streamingContent.value;

  /**
   * 正文抢救池。
   *
   * 回合被取消 / 中断时，正文往往已经完整地流到了屏幕上，但请求失败会让界面清屏。
   * 这里把那段落款保留下来，让主面板给出「收下这段正文」的入口 ——
   * 玩家不用重新等一遍，也不用自己复制粘贴。
   */
  const salvageBuffer = ref<{ text: string; reason: string; truncated: boolean } | null>(null);
  const setSalvageBuffer = (value: { text: string; reason: string; truncated: boolean } | null) => {
    salvageBuffer.value = value;
  };
  const clearSalvageBuffer = () => {
    salvageBuffer.value = null;
  };

  /**
   * 「上一回合还在后台结算」。
   *
   * 分步生成下，正文一写完就可以让玩家继续输入，指令（JSON）交给副模型在后台算。
   * 这时输入框已解锁（isAIProcessing 已为 false），但存档还没落完，
   * 用这个标记告诉界面「可以打字，但先别急着发送」。
   */
  const isSettling = ref(false);
  const setSettling = (value: boolean) => {
    isSettling.value = value;
  };

  /**
   * [主动取消] 取消世代。
   *
   * 玩家主动点「停止」时 +1。所有「本回合还在进行」的异步工作 —— 流式 chunk 的写入、
   * 后台指令结算、副模型补录 —— 都在开始时记下当时的世代，一旦发现世代变了就立刻停手。
   *
   * 为什么不能只靠 AbortController：它只能掐断「正在飞的 HTTP 请求」，
   * 掐不断「响应回来之后的落库/渲染」，也掐不断「已经排好队的后续步骤」（第 2 步、
   * 润色、结算、补录）。玩家点完取消、正文却还在往屏幕上长，就是这个缺口。
   *
   * 为什么要单独一个计数而不是复用 isAIProcessing：
   * 「这一轮还在跑」是状态，「玩家主动叫停」是意图，两者必须分开 ——
   * 前者会因为流水线解锁输入而变得模糊，后者必须一刀切干净。
   */
  const cancelEpoch = ref(0);
  const bumpCancelEpoch = () => {
    cancelEpoch.value += 1;
  };

  /**
   * 「本回合正文已经落地，可以开始打下一句了」。
   *
   * 它和 isAIProcessing 是两件事：
   *   · isAIProcessing = 这一轮请求还没收尾（第 2 步可能还在算指令）
   *   · draftUnlocked  = 正文已经写完并落库，输入框可以解锁让玩家先打字
   * 输入框据此提前可用，但**发送**仍要等这一轮收尾 —— 否则主模型会拿着没结算的旧数值写新正文。
   */
  const draftUnlocked = ref(false);
  const setDraftUnlocked = (value: boolean) => {
    draftUnlocked.value = value;
  };

  // [NPC自动生成设置] 控制AI是否在人物数量不足时自动生成NPC
  const autoGenerateNpc = ref(true); // 默认开启
  const minNpcCount = ref(3); // 最少NPC数量

  // [行动选项设置] 控制AI是否生成行动选项
  const enableActionOptions = ref(localStorage.getItem('enableActionOptions') !== 'false'); // 默认开启
  const actionOptionsPrompt = ref(localStorage.getItem('actionOptionsPrompt') || ''); // 自定义行动选项提示词

  // [指令/存档保护强度] 控制 AI 指令校验与保护力度
  // - strict: 严格校验 + 保护（更安全）
  // - skeleton: 仅保护存档骨干结构/记忆/系统自动字段（更自由，但更容易生成脏数据）
  const commandProtectionMode = ref<'strict' | 'skeleton'>(
    (localStorage.getItem('commandProtectionMode') as 'strict' | 'skeleton') || 'strict'
  );

  // [流式传输设置] 控制是否启用流式传输（全局持久化）
  const useStreaming = ref(localStorage.getItem('useStreaming') !== 'false'); // 默认开启

  /**
   * 开局正文确认。
   *
   * 为什么要有：开局正文是整局的地基，模型偶尔会写成时间跳跃的摘要、或者把玩家
   * 早就定好的出身写歪。以前的做法是「校验不过就整篇重来」——玩家只看到正文被生成
   * 一次又一次，却没有任何插话的余地。现在改成：正文写完先停住，玩家看一眼，
   * 觉得行就继续生成指令，不行就只重写这一篇。
   */
  const openingReviewText = ref<string | null>(null);
  const openingReviewRound = ref(0);
  let openingReviewResolver: ((verdict: 'accept' | 'retry') => void) | null = null;

  /** 弹面板等玩家裁决；返回 accept=继续，retry=只重写正文 */
  function requestOpeningReview(text: string, round = 0): Promise<'accept' | 'retry'> {
    // 上一轮没结束就被新请求覆盖时，先放行旧的，避免 promise 永远悬着
    if (openingReviewResolver) {
      const stale = openingReviewResolver;
      openingReviewResolver = null;
      stale('accept');
    }
    openingReviewText.value = text;
    openingReviewRound.value = round;
    return new Promise((resolve) => {
      openingReviewResolver = resolve;
    });
  }

  function resolveOpeningReview(verdict: 'accept' | 'retry') {
    openingReviewText.value = null;
    const resolver = openingReviewResolver;
    openingReviewResolver = null;
    resolver?.(verdict);
  }

  function openCharacterManagement() {
    showCharacterManagement.value = true;
  }

  function closeCharacterManagement() {
    showCharacterManagement.value = false;
  }

  function resetStagedLoading() {
    // 确认中的正文随遮罩一起收掉：放行 'retry' 让上层循环继续走到取消/收尾判断，
    // 否则 await 会永远悬着，创建流程再也关不掉。
    if (openingReviewResolver) {
      openingReviewText.value = null;
      const resolver = openingReviewResolver;
      openingReviewResolver = null;
      resolver('retry');
    }
    loadingTitle.value = '';
    loadingSubtitle.value = '';
    loadingStages.value = [];
    loadingStartedAt.value = 0;
    loadingStream.value = '';
    loadingStreamKind.value = null;
    loadingCancelHandler.value = null;
    loadingCancelling.value = false;
  }

  function startLoading(text = '正在加载...') {
    resetStagedLoading();
    isLoading.value = true;
    // 遮罩文案走 v-html（含进度/阶段），统一在这里过滤，避免任何调用点漏掉
    loadingText.value = sanitizeRichText(text);
  }

  function stopLoading() {
    isLoading.value = false;
    loadingText.value = '';
    resetStagedLoading();
  }

  /** 开启分阶段加载：遮罩显示步骤列表、进度条与实时预览 */
  function startStagedLoading(options: { title: string; subtitle?: string; stages: LoadingStageDef[]; onCancel?: () => void }) {
    resetStagedLoading();
    loadingCancelHandler.value = options.onCancel ?? null;
    loadingTitle.value = options.title;
    loadingSubtitle.value = options.subtitle ?? '';
    loadingStages.value = options.stages.map((stage) => ({ ...stage, status: 'pending' as const }));
    loadingStartedAt.value = Date.now();
    loadingText.value = sanitizeRichText(options.title);
    isLoading.value = true;
  }

  /** 把所有步骤重置为未开始（整体重试时用），计时重新开始 */
  function restartLoadingStages() {
    loadingStages.value = loadingStages.value.map(({ key, label, hint, glyph, cancelable }) => ({ key, label, hint, glyph, cancelable, status: 'pending' as const }));
    loadingCancelling.value = false;
    loadingStartedAt.value = Date.now();
    loadingStream.value = '';
    loadingStreamKind.value = null;
  }

  /**
   * 进入某一步：之前进行中的步骤记为完成，之前未开始的跳过步骤也记为完成。
   * 非分阶段加载时退化为更新文字。
   */
  function enterLoadingStage(key: string, detail?: string) {
    const index = loadingStages.value.findIndex((stage) => stage.key === key);
    if (index === -1) {
      const text = detail ? `${key}：${detail}` : key;
      updateLoadingText(text);
      return;
    }
    const now = Date.now();
    loadingStages.value = loadingStages.value.map((stage, i) => {
      if (i < index && stage.status !== 'done') {
        return { ...stage, status: 'done', endedAt: now, startedAt: stage.startedAt ?? now };
      }
      if (i === index) {
        return { ...stage, status: 'active', detail, startedAt: now, endedAt: undefined };
      }
      // 回退（如整体重试）时，后面已开始的步骤恢复为未开始
      if (i > index && stage.status !== 'pending') {
        return { ...stage, status: 'pending', detail: undefined, startedAt: undefined, endedAt: undefined };
      }
      return stage;
    });
    loadingText.value = sanitizeRichText(loadingStages.value[index].label);
  }

  /** 更新当前（或指定）步骤的实时细节 */
  function setLoadingStageDetail(detail: string, key?: string) {
    const target = key ?? loadingStages.value.find((stage) => stage.status === 'active')?.key;
    if (!target) {
      updateLoadingText(detail);
      return;
    }
    loadingStages.value = loadingStages.value.map((stage) => (stage.key === target ? { ...stage, detail } : stage));
  }

  /** 所有步骤完成 */
  function completeLoadingStages() {
    const now = Date.now();
    loadingStages.value = loadingStages.value.map((stage) =>
      stage.status === 'done' ? stage : { ...stage, status: 'done', startedAt: stage.startedAt ?? now, endedAt: now },
    );
  }

  /** 追加流式内容，供遮罩实时预览 */
  function appendLoadingStream(chunk: string, kind: LoadingStreamKind) {
    if (!isLoading.value || !chunk) return;
    if (loadingStreamKind.value !== kind) {
      loadingStreamKind.value = kind;
      loadingStream.value = '';
    }
    const next = loadingStream.value + chunk;
    loadingStream.value = next.length > LOADING_STREAM_LIMIT ? next.slice(-LOADING_STREAM_LIMIT) : next;
  }

  function resetLoadingStream() {
    loadingStream.value = '';
  }

  /** 切换预览类型并清空内容（内容尚未到达时，遮罩先显示该类型的等待态） */
  function setLoadingStreamKind(kind: LoadingStreamKind) {
    loadingStreamKind.value = kind;
    loadingStream.value = '';
  }

  /** 当前是否可以取消（有取消回调，且当前步骤允许） */
  const canCancelLoading = computed(() => {
    if (!isStagedLoading.value || !loadingCancelHandler.value) return false;
    const active = loadingStages.value.find((stage) => stage.status === 'active');
    return active ? active.cancelable !== false : true;
  });

  function cancelStagedLoading() {
    if (!canCancelLoading.value || loadingCancelling.value) return;
    loadingCancelling.value = true;
    setLoadingStageDetail('正在取消…');
    loadingCancelHandler.value?.();
  }

  function setAIProcessing(value: boolean) {
    isAIProcessing.value = value;
    // 同步持久化到sessionStorage
    if (value) {
      sessionStorage.setItem('ai-processing-state', 'true');
      sessionStorage.setItem('ai-processing-timestamp', Date.now().toString());
    } else {
      sessionStorage.removeItem('ai-processing-state');
      sessionStorage.removeItem('ai-processing-timestamp');
    }
  }

  // 流式响应状态管理
  function setStreamingContent(content: string) {
    rawStreamingContent.value = content;
    // 流式过程中也尝试解析 JSON 提取 text 字段
    // 注意：extractTextFromJsonResponse 取出的是原始 text，标签照样会漏出来，
    // 所以两条分支都必须统一走一遍清洗。
    const extracted = extractTextFromJsonResponse(content);
    streamingContent.value = sanitizeAITextForDisplay(extracted || content);
  }

  function appendStreamingContent(chunk: string) {
    rawStreamingContent.value += chunk;
    // 流式过程中也尝试解析 JSON 提取 text 字段
    const extracted = extractTextFromJsonResponse(rawStreamingContent.value);
    streamingContent.value = sanitizeAITextForDisplay(extracted || rawStreamingContent.value);
  }

  function clearStreamingContent() {
    streamingContent.value = '';
    rawStreamingContent.value = '';
  }

  function setCurrentGenerationId(id: string | null) {
    currentGenerationId.value = id;
  }

  function startStreaming(generationId: string) {
    currentGenerationId.value = generationId;
    streamingContent.value = '';
    rawStreamingContent.value = '';
    streamingTimestamp.value = Date.now();
    isAIProcessing.value = true;
  }

  function stopStreaming() {
    // 流式结束时，从 JSON 中提取 text 字段用于最终显示
    if (rawStreamingContent.value) {
      streamingContent.value = extractTextFromJsonResponse(rawStreamingContent.value);
    }
    currentGenerationId.value = null;
    streamingTimestamp.value = null;
    isAIProcessing.value = false;
  }

  function resetStreamingState() {
    streamingContent.value = '';
    rawStreamingContent.value = '';
    currentGenerationId.value = null;
    streamingTimestamp.value = null;
    isAIProcessing.value = false;
    // 重置思维链状态
    thinkingContent.value = '';
    isThinkingPhase.value = false;
    sessionStorage.removeItem('ai-processing-state');
    sessionStorage.removeItem('ai-processing-timestamp');
  }

  // 思维链状态管理
  function appendThinkingContent(chunk: string) {
    thinkingContent.value += chunk;
    isThinkingPhase.value = true;
    // 有内容时自动展开，方便用户实时查看
    if (chunk && !thinkingExpanded.value) {
      thinkingExpanded.value = true;
    }
  }

  function endThinkingPhase() {
    isThinkingPhase.value = false;
    // 思维链结束后保持展开状态，让用户可以继续查看
    // 不再自动收起
  }

  function clearThinkingContent() {
    thinkingContent.value = '';
    isThinkingPhase.value = false;
  }

  function toggleThinkingExpanded() {
    thinkingExpanded.value = !thinkingExpanded.value;
  }

  function updateLoadingText(text: string) {
    if (isLoading.value) {
      loadingText.value = sanitizeRichText(text);
    }
  }

  function showRetryDialog(config: RetryDialogConfig) {
    // 记录当前的loading状态并暂停loading，确保弹窗显示在最上层
    wasLoadingBeforeDialog.value = isLoading.value;
    if (isLoading.value) {
      isLoading.value = false;
    }
    
    retryDialogConfig.value = config;
    showRetryDialogState.value = true;
  }

  function hideRetryDialog() {
    showRetryDialogState.value = false;
    retryDialogConfig.value = null;
    
    // 恢复之前的loading状态
    if (wasLoadingBeforeDialog.value) {
      isLoading.value = true;
      wasLoadingBeforeDialog.value = false;
    }
  }

  function confirmRetry() {
    if (retryDialogConfig.value) {
      retryDialogConfig.value.onConfirm();
      hideRetryDialog();
    }
  }

  function cancelRetry() {
    if (retryDialogConfig.value) {
      retryDialogConfig.value.onCancel();
      hideRetryDialog();
    }
  }

  function neutralAction() {
    if (retryDialogConfig.value && retryDialogConfig.value.onNeutral) {
      retryDialogConfig.value.onNeutral();
      hideRetryDialog();
    }
  }

  // --- 新增：数据验证错误弹窗方法 ---
  function showDataValidationErrorDialog(messages: string[], onConfirm: () => void, context: 'creation' | 'loading' = 'creation') {
    dataValidationErrorMessages.value = messages;
    onDataValidationConfirm.value = onConfirm;
    dataValidationContext.value = context; // 设置上下文
    showDataValidationError.value = true;
  }

  function hideDataValidationErrorDialog() {
    showDataValidationError.value = false;
    dataValidationErrorMessages.value = [];
    onDataValidationConfirm.value = null;
  }

  function confirmDataValidationError() {
    if (onDataValidationConfirm.value) {
      onDataValidationConfirm.value();
    }
    hideDataValidationErrorDialog();
  }

  // --- 新增：状态变更日志查看器方法 ---
  function openStateChangeViewer(log: any) {
    stateChangeLogToShow.value = log;
    showStateChangeViewer.value = true;
  }

  function closeStateChangeViewer() {
    showStateChangeViewer.value = false;
    stateChangeLogToShow.value = null;
  }

  // 设置当前消息的状态变更（会覆盖之前的）
  function setCurrentMessageStateChanges(log: any) {
    currentMessageStateChanges.value = log ? { ...log, _ts: Date.now() } : null;
  }

  // 清空当前消息的状态变更
  function clearCurrentMessageStateChanges() {
    currentMessageStateChanges.value = null;
  }

  // --- 新增：通用详情弹窗方法 ---
  function showDetailModal(config: DetailModalConfig) {
    detailModalTitle.value = config.title;
    // 弹窗正文走 v-html，来源可能是模型产出 → 存进去之前先过护栏
    detailModalContent.value = sanitizeRichText(config.content || '');
    detailModalComponent.value = config.component || null;
    detailModalProps.value = config.props || null;
    detailModalClass.value = config.className || '';
    showDetailModalState.value = true;
  }

  function hideDetailModal() {
    showDetailModalState.value = false;
    // Optional: Reset content after hiding to prevent flash of old content
    setTimeout(() => {
      detailModalTitle.value = '';
      detailModalContent.value = '';
      detailModalComponent.value = null;
      detailModalProps.value = null;
      detailModalClass.value = '';
    }, 300); // Match transition duration
  }

  // --- 新增：Toast (消息提示) 方法 ---
  function showToast(message: string, options: ToastOptions = {}) {
    toastMessage.value = message;
    toastOptions.value = {
      type: options.type || 'info',
      duration: options.duration || 3000,
    };
    showToastState.value = true;
  }

  function hideToast() {
    showToastState.value = false;
  }

	  return {
    // Toast
    showToastState,
    toastMessage,
    toastOptions,
    showToast,
    hideToast,

    isLoading,
    loadingText,
    isAIProcessing, // 暴露AI处理状态

    // 流式响应状态
    streamingContent,
    currentGenerationId,
    streamingTimestamp,
    setStreamingContent,
    appendStreamingContent,
    clearStreamingContent,
    setCurrentGenerationId,
    startStreaming,
    stopStreaming,
    resetStreamingState,

    // 思维链状态
    thinkingContent,
    isThinkingPhase,
    thinkingExpanded,
    appendThinkingContent,
    endThinkingPhase,
    clearThinkingContent,
    toggleThinkingExpanded,

    showRetryDialogState,
    retryDialogConfig,
    startLoading,
    stopLoading,
    loadingTitle,
    loadingSubtitle,
    loadingStages,
    loadingStartedAt,
    loadingStream,
    loadingStreamKind,
    isStagedLoading,
    startStagedLoading,
    restartLoadingStages,
    enterLoadingStage,
    setLoadingStageDetail,
    completeLoadingStages,
    appendLoadingStream,
    resetLoadingStream,
    setLoadingStreamKind,
    loadingCancelling,
    canCancelLoading,
    cancelStagedLoading,
    // 开局正文确认
    openingReviewText,
    openingReviewRound,
    requestOpeningReview,
    resolveOpeningReview,
    setAIProcessing, // 暴露设置AI处理状态的方法
    updateLoadingText,
    showRetryDialog,
    hideRetryDialog,
    confirmRetry,
    cancelRetry,
    neutralAction, // 暴露中立按钮动作
    showCharacterManagement,
    openCharacterManagement,
    closeCharacterManagement,

    // 暴露数据验证相关状态和方法
    showDataValidationError,
    dataValidationErrorMessages,
    dataValidationContext, // 暴露上下文
    showDataValidationErrorDialog,
    hideDataValidationErrorDialog,
    confirmDataValidationError,

    // 暴露状态变更日志查看器相关状态和方法
    showStateChangeViewer,
    stateChangeLogToShow,
    currentMessageStateChanges, // 当前消息的状态变更（内存）
    openStateChangeViewer,
    closeStateChangeViewer,
    setCurrentMessageStateChanges, // 设置当前消息的状态变更
    clearCurrentMessageStateChanges, // 清空当前消息的状态变更

    // [NPC自动生成设置] 暴露NPC自动生成相关状态
    autoGenerateNpc,
    minNpcCount,

    // [行动选项设置] 暴露行动选项开关
    enableActionOptions: computed({
      get: () => enableActionOptions.value,
      set: (val) => {
        enableActionOptions.value = val;
        localStorage.setItem('enableActionOptions', String(val));
      }
    }),
    actionOptionsPrompt: computed({
      get: () => actionOptionsPrompt.value,
      set: (val) => {
        actionOptionsPrompt.value = val;
        localStorage.setItem('actionOptionsPrompt', val);
      }
    }),

    commandProtectionMode: computed({
      get: () => commandProtectionMode.value,
      set: (val) => {
        const normalized = val === 'skeleton' ? 'skeleton' : 'strict';
        commandProtectionMode.value = normalized;
        localStorage.setItem('commandProtectionMode', normalized);
      }
    }),

    // [流式传输设置] 暴露流式传输开关（全局持久化）
    useStreaming: computed({
      get: () => useStreaming.value,
      set: (val) => {
        useStreaming.value = val;
        localStorage.setItem('useStreaming', String(val));
      }
    }),

	    // 暴露用户输入框内容
	    userInputText,
	    lastSentUserIntentText,
	    lastSentUserIntentSource,
	    lastSentUserIntentRound,
	    clearLastSentUserIntent,
	    salvageBuffer,
	    setSalvageBuffer,
	    clearSalvageBuffer,
	    // 本回合已收到的全部流式内容（取消/清屏也抹不掉），抢救读它
	    streamArchive,
	    appendStreamArchive,
	    clearStreamArchive,
	    salvageSourceText,
	    isSettling,
	    setSettling,
	    // 玩家主动叫停的世代：变了就代表「本回合的活儿全部作废」
	    cancelEpoch,
	    bumpCancelEpoch,
	    draftUnlocked,
	    setDraftUnlocked,

    // [后端状态管理] 暴露后端状态相关

    // 暴露通用详情弹窗相关
    showDetailModalState,
    detailModalTitle,
    detailModalContent,
    detailModalComponent,
    detailModalProps,
    detailModalClass,
    showDetailModal,
    hideDetailModal,
  };
});
