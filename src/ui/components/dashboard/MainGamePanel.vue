<template>
  <div class="story">
    <div ref="contentAreaRef" class="story-scroll" @scroll="handleContentScroll">
      <article class="page">
        <!-- [本地增强] 历史回放：过往回合铺在当前回合上方，可自由上下滑动回看 -->
        <section v-if="historyFlow.length" class="history-flow" aria-label="过往回合">
          <button
            v-if="hiddenHistoryCount > 0"
            type="button"
            class="history-load-more"
            @click="showAllHistory = true"
          >
            展开更早的 {{ hiddenHistoryCount }} 回合
          </button>
          <div v-for="(item, index) in historyFlow" :key="`${index}-${item.time}`" class="history-turn">
            <span v-if="item.time" class="history-turn-time">{{ item.time }}</span>
            <div class="prose">
              <FormattedText :text="item.text" />
            </div>
            <figure v-if="item.imageId && imageUrls[item.imageId]" class="turn-image">
              <img :src="imageUrls[item.imageId]" :alt="`${item.time} 的正文插图`" loading="lazy" />
            </figure>
          </div>
        </section>

        <!-- 回合印记 -->
        <header class="turn-bar">
          <span class="turn-line" aria-hidden="true"></span>
          <template v-if="isAIProcessing">
            <span class="turn-state">
              <span class="pulse-dot" aria-hidden="true"></span>
              {{ draftUnlocked
                ? `${t('正文已就绪')} · ${t('指令结算中')}`
                : (streamingContent ? `${t('天机流转')} · ${streamingCharCount} ${t('字')}` : t('天道感应中...')) }}
            </span>
            <button type="button" class="turn-btn" :title="t('如果长时间无响应，点击此处重置状态')" @click="forceResetAIProcessingState">
              <RotateCcw :size="14" /><span>{{ t('重置') }}</span>
            </button>
          </template>
          <template v-else>
            <!-- 回合时间可点：改这一回合发生的时间（连带正文前缀与记忆前缀） -->
            <button
              type="button"
              class="turn-time turn-time-edit"
              :title="t('点击调整这一回合的时间')"
              @click="openRoundTimeEditor"
            >
              {{ gameTimeLabel }}
            </button>
            <span v-if="uiStore.isSettling" class="turn-state settle">
              <span class="pulse-dot" aria-hidden="true"></span>
              {{ t('上一回合结算中…') }}
            </span>
            <!-- 编辑只作用于「有正文可编」的回合；本回合没产出正文时编辑的是上一回合那一条，
                 进入编辑态后正文区由编辑器接管（占位块让位，见下方 roundAwaitingNarrative 分支） -->
            <button
              v-if="currentNarrative && !narrativeEditing"
              type="button"
              class="turn-btn"
              :title="t('编辑当前正文')"
              @click="startEditNarrative"
            >
              <Pencil :size="14" /><span>{{ t('编辑') }}</span>
            </button>
            <button
              type="button"
              class="turn-btn"
              :title="snapshots.length > 0 ? t('回退到之前的某一回合') : t('还没有回合快照：每回合动笔前会自动记一档')"
              @click="openSnapshotHistory"
            >
              <History :size="14" /><span>{{ t('回退') }}</span><em v-if="snapshots.length > 0">{{ snapshots.length }}</em>
            </button>
            <button
              v-if="currentNarrative"
              type="button"
              class="turn-btn"
              :title="t('重新生成这一回合（丢弃本回合结果，用同样的行动再跑一次）')"
              @click="regenerateLastTurn()"
            >
              <RefreshCw :size="14" /><span>{{ t('重写') }}</span>
            </button>
            <button type="button" class="turn-btn" :title="t('世界事件')" @click="openEventsPanel">
              <Bell :size="14" /><span>{{ t('事件') }}</span>
            </button>
            <button
              type="button"
              class="turn-btn"
              :disabled="!bodyShowsLastNarrative || currentNarrativeStateChanges.length === 0"
              :title="!bodyShowsLastNarrative ? t('本回合还没有正文，没有可查看的变更') : (currentNarrativeStateChanges.length > 0 ? t('查看本次对话的变更日志') : t('本次对话无变更记录'))"
              @click="showStateChanges(currentNarrative.stateChanges)"
            >
              <FileClock :size="14" /><span>{{ t('变更') }}</span><em>{{ currentNarrativeStateChanges.length }}</em>
            </button>
          </template>
          <span class="turn-line" aria-hidden="true"></span>
        </header>

        <!-- 思维链 -->
        <section v-if="thinkingContent || lastThinkingContent" class="thinking" :class="{ open: thinkingExpanded }">
          <button type="button" class="thinking-head" :aria-expanded="thinkingExpanded" @click="uiStore.toggleThinkingExpanded()">
            <BrainCircuit :size="15" />
            <span class="thinking-title">{{ t('思维过程') }}</span>
            <span class="thinking-state" :class="{ live: isThinkingPhase }">{{ isThinkingPhase ? t('思考中...') : t('已完成') }}</span>
            <ChevronDown :size="15" class="thinking-caret" />
          </button>
          <div v-if="thinkingExpanded" class="thinking-body">
            <FormattedText :text="thinkingContent || lastThinkingContent" />
          </div>
        </section>

        <!-- 玩家上一句：只要还记着上一句输入就显示；它下面一定是本回合的正文或占位 -->
        <div v-if="showIntentBubble" class="intent">
          <span class="gm-seal" aria-hidden="true">{{ t('我') }}</span>
          <p class="intent-text">{{ uiStore.lastSentUserIntentText }}</p>
          <span v-if="uiStore.lastSentUserIntentSource === 'action_option'" class="gm-chip gold">{{ t('行动推荐') }}</span>
          <span v-else-if="uiStore.lastSentUserIntentSource === 'mixed'" class="gm-chip gold">{{ t('含推荐') }}</span>
        </div>

        <!-- 正文 -->
        <div v-if="isAIProcessing && streamingContent" class="prose">
          <FormattedText :text="streamingContent" streaming />
        </div>
        <!--
          本回合还没有正文：给一块占位。
          旧行为是直接沿用叙事历史最后一条，于是「本回合输入 + 上一回合正文」上下相邻，
          读起来像消息顺序乱了。上一回合的正文此时已经留在上方历史区，不再冒充本回合结果。
        -->
        <div
          v-else-if="roundAwaitingNarrative && !narrativeEditing"
          class="round-placeholder"
          :class="isAIProcessing ? 'waiting' : 'failed'"
        >
          <template v-if="isAIProcessing">
            <span class="pulse-dot" aria-hidden="true"></span>
            <p class="rp-text">{{ t('正文尚未落笔，生成完成后会自动出现在这里（模型思考较久时会等得长一些）。') }}</p>
          </template>
          <template v-else>
            <!-- 有抢救回来的正文时，优先让玩家「收下」：这是他刚看过的那一段 -->
            <template v-if="uiStore.salvageBuffer?.text">
              <p class="rp-title">{{ t('这一回合的正文被中断打断了，但文字还在') }}</p>
              <p class="rp-preview">{{ salvagePreview }}</p>
              <p class="rp-text">{{ t('可以直接把它收成本回合正文，数值与物品由副模型按这段正文补录，不必重新生成。') }}</p>
              <div class="rp-actions">
                <button
                  type="button"
                  class="cc-btn small primary"
                  :disabled="adoptingSalvage"
                  @click="adoptSalvagedNarrative()"
                >
                  <Check :size="14" /><span>{{ adoptingSalvage ? t('正在收下…') : t('收下这段正文') }}</span>
                </button>
                <button
                  type="button"
                  class="cc-btn small ghost"
                  :disabled="adoptingSalvage"
                  @click="regenerateLastTurn({ skipConfirm: true })"
                >
                  <RefreshCw :size="14" /><span>{{ t('重写这一回合') }}</span>
                </button>
              </div>
            </template>
            <template v-else>
              <p class="rp-title">{{ t('本回合没有取得正文') }}</p>
              <p class="rp-text">
                {{ t('你刚才的输入还没有生效，上一回合的正文已归入上方历史。可以直接重写这一回合。') }}
              </p>
              <!-- 一行诊断：下次再出现，凭这一行就能判断是「没收到」还是「收到了没落下」 -->
              <p class="rp-text" style="opacity: 0.6">
                {{ t('本轮诊断') }}：{{ t('收到流式内容') }} {{ archiveChars }} {{ t('字') }}
              </p>
              <button type="button" class="cc-btn small primary" @click="regenerateLastTurn({ skipConfirm: true })">
                <RefreshCw :size="14" /><span>{{ t('重写这一回合') }}</span>
              </button>
            </template>
          </template>
        </div>
        <template v-else-if="currentNarrative">
          <!-- 正文编辑：保存时同步写回叙事历史与短期记忆，下一回合 AI 读到的就是改后版本 -->
          <div v-if="narrativeEditing" class="narrative-editor">
            <textarea
              v-model="narrativeDraft"
              class="ne-textarea"
              spellcheck="false"
              :rows="narrativeEditorRows"
            ></textarea>
            <div class="ne-actions">
              <button type="button" class="cc-btn small primary" @click="saveEditNarrative">
                <Check :size="14" /><span>{{ t('保存') }}</span>
              </button>
              <button type="button" class="cc-btn small ghost" @click="cancelEditNarrative">
                <X :size="14" /><span>{{ t('取消') }}</span>
              </button>
              <span class="ne-hint">{{ t('只改文字，本回合已生效的数据变更不会跟着变') }}</span>
              <span v-if="!bodyShowsLastNarrative" class="ne-hint ne-hint-warn">
                {{ t('本回合没有产出正文，这里编辑的是上一回合的那一条') }}
              </span>
            </div>
          </div>
          <div v-else class="prose">
            <FormattedText :text="currentNarrative.content" />
          </div>
          <figure v-if="currentNarrative.imageId && imageUrls[currentNarrative.imageId]" class="turn-image is-current">
            <img :src="imageUrls[currentNarrative.imageId]" alt="本回合正文插图" />
          </figure>

          <section
            v-if="uiStore.enableActionOptions && currentNarrative.actionOptions?.length"
            class="choices"
            :class="{ busy: isAIProcessing || narrativeEditing, single: currentNarrative.actionOptions.length > 6 }"
            :aria-label="t('行动选项')"
          >
            <h3 class="choices-title">{{ t('何去何从') }}</h3>
            <ol class="choice-list">
              <li v-for="(option, index) in currentNarrative.actionOptions" :key="index">
                <button type="button" class="choice" :disabled="isAIProcessing || narrativeEditing" @click="selectActionOption(option)">
                  <span class="choice-text">{{ option }}</span>
                </button>
              </li>
            </ol>
          </section>
        </template>
        <div v-else class="gm-empty" data-glyph="机">
          <p>{{ t('静待天机变化...') }}</p>
        </div>
      </article>
    </div>

    <!-- 输入区 -->
    <footer class="composer">
      <div class="composer-inner">
        <div v-if="actionQueue.pendingActions.length > 0" class="queue">
          <span class="queue-label">{{ t('最近操作') }}</span>
          <ul class="queue-list">
            <li v-for="(action, index) in actionQueue.pendingActions" :key="action.id" class="gm-chip">
              <span class="queue-text">{{ action.description }}</span>
              <button
                type="button"
                class="queue-x"
                :title="isUndoableAction(action) ? t('撤回并恢复') : t('删除此动作')"
                :aria-label="isUndoableAction(action) ? t('撤回并恢复') : t('删除此动作')"
                @click="removeActionFromQueue(index)"
              >
                <X :size="12" />
              </button>
            </li>
          </ul>
          <button type="button" class="queue-clear" @click="clearActionQueue">{{ t('清空') }}</button>
        </div>

        <div class="input-row" :class="{ focused: isInputFocused }">
          <div v-if="showMemorySection" class="memo">
            <button
              type="button"
              class="memo-btn"
              :class="{ open: memoryExpanded }"
              :aria-expanded="memoryExpanded"
              :title="t('短期记忆')"
              @click="toggleMemory"
            >
              <ScrollText :size="15" />
              <span>{{ t('短期记忆') }}</span>
              <em v-if="recentMemories.length">{{ recentMemories.length }}</em>
            </button>
            <div v-if="memoryExpanded" class="memo-pop">
              <ol v-if="recentMemories.length" class="memo-list">
                <li v-for="(memory, index) in recentMemories" :key="index">{{ memory }}</li>
              </ol>
              <p v-else class="memo-empty">{{ t('脑海中一片清净，尚未留下修行痕迹...') }}</p>
            </div>
          </div>

          <input ref="imageInputRef" type="file" multiple accept="image/*" hidden @change="handleImageSelect" />

          <!-- 图片附件入口：点了走隐藏的 file input，选完在图输入框里显示缩略图 -->
          <button
            type="button"
            class="memo-btn image-btn"
            :disabled="!hasActiveCharacter || isAIProcessing"
            :title="t('添加图片')"
            :aria-label="t('添加图片')"
            @click="openImagePicker"
          >
            <ImagePlus :size="15" />
            <span>{{ t('图片') }}</span>
            <em v-if="selectedImages.length">{{ selectedImages.length }}</em>
          </button>

          <div class="input-box">
            <div v-if="selectedImages.length > 0" class="thumbs">
              <div v-for="(image, index) in selectedImages" :key="index" class="thumb">
                <img :src="getImagePreviewUrl(image)" :alt="image.name" />
                <button type="button" :aria-label="t('移除图片')" @click="removeImage(index)"><X :size="12" /></button>
              </div>
            </div>
            <textarea
              ref="inputRef"
              v-model="inputText"
              class="game-input"
              rows="1"
              wrap="soft"
              :placeholder="hasActiveCharacter ? (draftUnlocked && isAIProcessing ? t('可以先写下一句，结算完就能发…') : t('请输入您的选择或行动...')) : t('请先选择角色...')"
              :disabled="!hasActiveCharacter || (isAIProcessing && !draftUnlocked)"
              @focus="isInputFocused = true"
              @blur="isInputFocused = false"
              @keydown="handleKeyDown"
              @input="handleInput"
            ></textarea>
          </div>

          <!--
            [主动停止] 独立于发送键。
            发送键在「已解锁输入」（流水线让玩家先打下一句）时会变成「排队发送」，
            那一刻玩家就再也没有取消入口了 —— 第 2 步、后台结算、补录全都在继续跑。
            这里给一个始终可用的停止键：只要还有活在跑就显示，按下即「全部停手」。
          -->
          <button
            v-if="showExtraStop"
            type="button"
            class="send stop-extra"
            :title="t('停止本回合正在进行的一切（正文、指令、结算）')"
            :aria-label="t('停止')"
            @click="cancelCurrentRequest"
          >
            <Square :size="15" />
          </button>

          <button
            class="send"
            :class="{ stop: isAIProcessing && !draftUnlocked, queued: isAIProcessing && draftUnlocked }"
            :disabled="isAIProcessing && !draftUnlocked ? false : (!inputText.trim() || !hasActiveCharacter)"
            :title="isAIProcessing ? (draftUnlocked ? t('等本回合结算完就发送') : t('取消本次请求')) : t('发送')"
            :aria-label="isAIProcessing ? (draftUnlocked ? t('发送') : t('取消本次请求')) : t('发送')"
            @click="isAIProcessing && !draftUnlocked ? cancelCurrentRequest() : sendMessage()"
          >
            <Loader2 v-if="isAIProcessing && !draftUnlocked" :size="16" class="cc-spin" />
            <Hourglass v-else-if="isAIProcessing && draftUnlocked" :size="16" />
            <ArrowUp v-else :size="17" :stroke-width="2.2" />
          </button>
        </div>

        <div v-if="thinkingLevelVisible" class="thinking-control-row">
          <div class="thinking-control-label">
            <BrainCircuit :size="14" />
            <span>{{ t('思考强度') }}</span>
          </div>
          <div class="thinking-levels" role="radiogroup" :aria-label="t('思考强度')">
            <button
              v-for="option in thinkingLevelOptions"
              :key="option.value"
              type="button"
              role="radio"
              :aria-checked="currentThinkingLevel === option.value"
              :class="{ active: currentThinkingLevel === option.value }"
              :title="t(option.hint)"
              :disabled="isAIProcessing"
              @click="updateCurrentThinkingLevel(option.value)"
            >
              {{ t(option.label) }}
            </button>
          </div>
          <small v-if="mainAPI?.model" class="thinking-model">{{ mainAPI.model }}</small>
        </div>
      </div>

      <!-- 快捷行动（入口未开放，保留逻辑） -->
      <div v-if="showActionModal" class="cc-modal-overlay" @click.self="hideActionSelector">
        <div class="cc-modal" role="dialog" aria-modal="true" :aria-label="t('快捷行动')">
          <div class="cc-modal-head">
            <h2 class="cc-modal-title">{{ t('快捷行动') }}</h2>
            <button type="button" class="cc-modal-close" :aria-label="t('关闭')" @click="hideActionSelector"><X :size="18" /></button>
          </div>
          <div class="cc-modal-body quick-grid">
            <button v-for="action in flatActions" :key="action.name" type="button" class="cc-btn" @click="selectAction(action)">{{ action.name }}</button>
          </div>
        </div>
      </div>

      <!-- 回合快照：回到最近十回合里的任意一档（含重开游戏后仍在的落盘档） -->
      <div v-if="snapshotPanelOpen" class="cc-modal-overlay" @click.self="snapshotPanelOpen = false">
        <div class="cc-modal" role="dialog" aria-modal="true" :aria-label="t('回合快照')">
          <div class="cc-modal-head">
            <h2 class="cc-modal-title">{{ t('回合快照') }}</h2>
            <button type="button" class="cc-modal-close" :aria-label="t('关闭')" @click="snapshotPanelOpen = false"><X :size="18" /></button>
          </div>
          <div class="cc-modal-body">
            <p class="cc-hint">{{ t('每回合动笔前自动记一档。回退会把这一回合之后的正文与数据变更一起丢掉。') }}</p>
            <p v-if="snapshotsDesc.length === 0" class="cc-hint">{{ t('还没有快照：发出一次行动就会记下第一档。') }}</p>
            <ul v-else class="turn-snap-list">
              <li v-for="(snap, index) in snapshotsDesc" :key="snap.id" class="turn-snap">
                <div class="turn-snap-main">
                  <strong class="turn-snap-label">{{ snap.label }}</strong>
                  <span class="turn-snap-preview">{{ snap.preview }}</span>
                </div>
                <button type="button" class="cc-btn small" @click="rollbackToSnapshot(snap.id)">
                  {{ index === 0 ? t('回到这里') : t('回退') }}
                </button>
              </li>
            </ul>
            <div class="turn-snap-foot">
              <span class="cc-hint">{{ t('本次运行保留 10 档，其中 6 档落盘、重开仍在') }}</span>
              <button v-if="snapshotsDesc.length" type="button" class="cc-btn small danger" @click="clearSnapshotHistory">
                {{ t('清空') }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div v-if="selectedAction" class="cc-modal-overlay" @click.self="cancelAction">
        <div class="cc-modal" role="dialog" aria-modal="true" :aria-label="selectedAction.name">
          <div class="cc-modal-head">
            <h2 class="cc-modal-title">{{ selectedAction.name }}</h2>
            <button type="button" class="cc-modal-close" :aria-label="t('关闭')" @click="cancelAction"><X :size="18" /></button>
          </div>
          <div class="cc-modal-body">
            <p class="cc-hint">{{ selectedAction.description }}</p>
            <div v-if="selectedAction.timeRequired" class="cc-field">
              <label>{{ t('修炼时间') }}</label>
              <div class="cc-segmented">
                <button
                  v-for="timeOption in timeOptions"
                  :key="timeOption.value"
                  type="button"
                  :class="{ active: selectedTime === timeOption.value }"
                  @click="selectedTime = timeOption.value"
                >
                  {{ timeOption.label }}
                </button>
              </div>
              <label class="time-custom">
                {{ t('自定义：') }}
                <input v-model.number="customTime" type="number" min="1" max="365" class="cc-input" />
                {{ t('天') }}
              </label>
            </div>
            <div v-if="selectedAction.options" class="cc-field">
              <label>{{ t('选项') }}</label>
              <div class="cc-segmented">
                <label v-for="option in selectedAction.options" :key="option.key">
                  <input v-model="selectedOption" type="radio" :name="'option-' + selectedAction.name" :value="option.key" />
                  <span>{{ option.label }}</span>
                </label>
              </div>
            </div>
          </div>
          <div class="cc-modal-foot">
            <button type="button" class="cc-btn" @click="cancelAction">{{ t('取消') }}</button>
            <button type="button" class="cc-btn primary" @click="confirmAction">{{ t('确认') }}</button>
          </div>
        </div>
      </div>
    </footer>

    <!-- 这一回合的时间：连带改正文前缀与短期记忆前缀，并把世界当前时间对齐到它 -->
    <GameTimeEditor
      :open="roundTimeEditorOpen"
      :time="gameStateStore.gameTime"
      :title="t('调整这一回合的时间')"
      :hint="t('会同时改写正文开头的时间标记与这条记忆的时间，并把世界当前时间对齐到它。')"
      @close="roundTimeEditorOpen = false"
      @confirm="applyRoundTime"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onActivated, onDeactivated, onUnmounted, nextTick, computed, watch } from 'vue';
import {
  Loader2, ChevronDown, ScrollText, RotateCcw, Shield, BrainCircuit, Bell, History, FileClock, X, ImagePlus, Pencil, Check, ArrowUp,
  RefreshCw, Hourglass, Square
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import { useI18n } from '@/ui/i18n';
import { useCharacterStore } from '@/app/stores/characterStore';
import { useActionQueueStore } from '@/app/stores/actionQueueStore';
import { useUIStore } from '@/app/stores/uiStore';
import { tryUseAiStepStore } from '@/app/stores/aiStepStore';
import { panelBus } from '@/shared/utils/panelBus';
import { chatBus, type ChatBusPayload } from '@/shared/utils/chatBus';
import { EnhancedActionQueueManager } from '@/shared/utils/enhancedActionQueue';
import { AIBidirectionalSystem, getTavernHelper } from '@/engine/ai/AIBidirectionalSystem';
import { isTavernEnv } from '@/engine/ai/tavern';
import { toast } from '@/shared/utils/toast';
import { confirmDialog } from '@/app/composables/useDialog';
import { explainAiError } from '@/engine/ai/aiErrorGuide';
import { calculateAgeFromBirthdate } from '@/engine/rules/character/lifespanCalculator';
import { lifespanCapOf } from '@/shared/constants/lifespan';
import { aiService, type APIProvider, type ThinkingLevel } from '@/engine/ai/aiService';
import { useAPIManagementStore } from '@/app/stores/apiManagementStore';
import { extractStreamingNarrative, extractTextFromJsonResponse } from '@/engine/parse/textSanitizer';
import { salvageNarrative } from '@/engine/parse/narrativeSalvage';
// [诊断通道] 抢救/取消这类现场记录必须落盘：console.warn 在非调试模式下被 consolePatch 吞掉
import { diagLog } from '@/platform/native/consolePatch';
import FormattedText from '@/ui/components/common/FormattedText.vue';
import GameTimeEditor from '@/ui/components/common/GameTimeEditor.vue';
import { formatGameTimeLabel, gameTimePrefix, retimeMemoryEntry, withTimePrefix } from '@/engine/rules/world/gameClock';
import { stripNarrativePrefix } from '@/engine/prompt/narrativePrefix';
import { getLibraryImage } from '@/engine/rules/image/imageLibrary';
import type { GameTime } from '@/schema/game';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { clearSnapshots, getSnapshots, loadSnapshots, snapshotVersion } from '@/platform/storage/snapshotManager';
import { autoSnapshotIfNewTurn, summarizeChanges } from '@/platform/storage/gameDatabase';
import { emitScriptEvent } from '@/platform/native';
import { readMemorySettings, saveMemorySettings as persistMemorySettings } from '@/engine/memory/memorySettings';
import {
  isRoundAwaitingNarrative,
  isIntentBubbleVisible,
  isBodyShowingLastNarrative,
  doesHistoryKeepLast,
} from '@/engine/settle/turnBoundary';
import type {  CharacterProfile } from '@/schema/game';
import type { GM_Response } from '@/schema/AIGameMaster'; // AIGameMaster.d.ts 仍然需要保留

// 定义状态变更日志类型
interface StateChangeLog {
  changes: Array<{
    key: string;
    action: string;
    oldValue: unknown;
    newValue: unknown;
  }>;
}


// --- 计算属性：从当前叙述中安全地获取状态变更列表 ---
const currentNarrativeStateChanges = computed(() => {
  return currentNarrative.value?.stateChanges?.changes || [];
});


// 使用 uiStore 持久化输入框内容
const inputText = computed({
  get: () => uiStore.userInputText,
  set: (value: string) => { uiStore.userInputText = value; }
});
const isInputFocused = ref(false);
/**
 * 发送失败时把刚才那句话填回输入框。
 * 发送即清空（B-1）之后，请求失败不该让玩家重打一遍；
 * 但玩家可能已经重新打了新的句子，这时不覆盖。
 */
const restoreDraftAfterFailure = (text: string) => {
  if (!text) return;
  if ((uiStore.userInputText || '').trim()) return;
  uiStore.userInputText = text;
  nextTick(adjustTextareaHeight);
};
// 使用全局状态替代组件状态
const isAIProcessing = computed(() => uiStore.isAIProcessing);
// [流水线] 正文已落库、可以先打下一句（指令还在后台结算）
const draftUnlocked = computed(() => uiStore.draftUnlocked);
/**
 * 「本回合还有活在跑」——请求未收尾，或正文已落库但指令仍在后台结算。
 *
 * 用它决定「停止」键是否出现：只要还有任何一件没干完的事，玩家就该有叫停的权利。
 * 只盯 isAIProcessing 是不够的：流水线解锁输入后，第 2 步与结算仍在跑。
 */
const roundBusy = computed(() => uiStore.isAIProcessing || uiStore.isSettling);
/**
 * 发送键此刻是否正扮演「取消」。
 * 是的话就不再额外显示停止键，避免并排两个「停」。
 */
const sendButtonCancels = computed(() => uiStore.isAIProcessing && !uiStore.draftUnlocked);
/** 需要额外停止键：还有活在跑，但发送键已经变成「排队发送 / 发送」了 */
const showExtraStop = computed(() => roundBusy.value && !sendButtonCancels.value);
// 流式原文可能是 {"text":"…"} 这样的 JSON，显示前取出正文并还原转义
const streamingContent = computed(() => extractStreamingNarrative(uiStore.streamingContent));
const currentGenerationId = computed(() => uiStore.currentGenerationId);
const streamingCharCount = computed(() => streamingContent.value.length);
/** 本回合累计收到的原始流式内容长度。失败占位里显示它，用来区分「没收到」和「收到了没落下」 */
const archiveChars = computed(() => uiStore.streamArchive.length);

// 思维链状态
const thinkingContent = computed(() => uiStore.thinkingContent);
const isThinkingPhase = computed(() => uiStore.isThinkingPhase);
const thinkingExpanded = computed(() => uiStore.thinkingExpanded);

const THINKING_PROVIDERS: APIProvider[] = ['claude', 'gemini', 'deepseek', 'volcengine'];
const thinkingLevelOptions: Array<{ value: ThinkingLevel; label: string; hint: string }> = [
  { value: 'default', label: '默认', hint: '由模型自行决定思考深度' },
  { value: 'off', label: '关', hint: '关闭思考，回复更快' },
  { value: 'low', label: '低', hint: '浅层思考，速度优先' },
  { value: 'medium', label: '中', hint: '适中思考' },
  { value: 'high', label: '高', hint: '深入思考，更慢、更耗额度' },
];
const apiStore = useAPIManagementStore();
const mainAPI = computed(() => apiStore.getAPIForType('main'));
const thinkingLevelVisible = computed(() => {
  const api = mainAPI.value;
  if (!api || !THINKING_PROVIDERS.includes(api.provider)) return false;
  if (isTavernEnv() && api.id === 'default') return false;
  return true;
});
const currentThinkingLevel = computed(() => mainAPI.value?.thinkingLevel || 'default');
const updateCurrentThinkingLevel = (level: ThinkingLevel) => {
  const api = mainAPI.value;
  if (!api || isAIProcessing.value || level === currentThinkingLevel.value) return;
  apiStore.updateAPI(api.id, { thinkingLevel: level });
};

// 保存上一次的思维链内容（传输完成后仍可查看）
const lastThinkingContent = ref('');

// 流式内容解析状态（用于解析 <thinking> 标签）
const streamParseState = ref({
  inThinking: false,
  buffer: ''
});

// 处理流式 chunk，解析思维链标签
const handleStreamChunk = (chunk: string) => {
  if (!chunk) return;

  // [主动取消 · 第一道闸] 玩家点过「停止」就一个字节都不再收。
  //
  // AbortController 只能掐断「正在飞的请求」：已经进了浏览器缓冲的 chunk、以及
  // 那些不认 abort signal 的通道（酒馆桥接、部分中转的分块响应），
  // 取消之后还会继续回调过来。以前这里不看任何标记，来一块收一块 ——
  // 玩家点完取消、正文还在屏幕上长，就是这么来的。
  //
  // 判定用「世代」而不是 isAIProcessing：流水线解锁输入框后 isAIProcessing 仍为真，
  // 但那时玩家按的是「排队发送」，不是取消，不该被这里拦掉。
  if (uiStore.cancelEpoch !== streamEpoch) return;

  // [抢救存档] 先把原始片段记进本回合的存档：它会在取消/重置/重试时活下来。
  // streamingContent 是显示用的，随时会被清；这一段留着，抢救才拿得到全文。
  uiStore.appendStreamArchive(chunk);

  const state = streamParseState.value;
  state.buffer += chunk;

  // 处理缓冲区中的内容
  while (state.buffer.length > 0) {
    if (!state.inThinking) {
      // 查找 <thinking> 开始标签
      const thinkingStart = state.buffer.indexOf('<thinking>');
      if (thinkingStart === -1) {
        // 没有找到标签，检查是否可能是不完整的标签
        if (state.buffer.length > 8 && !state.buffer.includes('<')) {
          // 安全地输出所有内容作为正文
          uiStore.appendStreamingContent(state.buffer);
          state.buffer = '';
        } else if (state.buffer.length > 35) {
          // 缓冲区太长，输出前面的内容
          const safeLen = state.buffer.lastIndexOf('<');
          if (safeLen > 0) {
            uiStore.appendStreamingContent(state.buffer.substring(0, safeLen));
            state.buffer = state.buffer.substring(safeLen);
          } else {
            uiStore.appendStreamingContent(state.buffer);
            state.buffer = '';
          }
        }
        break;
      } else {
        // 找到 <thinking> 标签
        if (thinkingStart > 0) {
          // 标签前有正文内容
          uiStore.appendStreamingContent(state.buffer.substring(0, thinkingStart));
        }
        state.buffer = state.buffer.substring(thinkingStart + 10); // 跳过 <thinking>
        state.inThinking = true;
        uiStore.isThinkingPhase = true;
      }
    } else {
      // 在思维链中，查找 </thinking> 结束标签
      const thinkingEnd = state.buffer.indexOf('</thinking>');
      if (thinkingEnd === -1) {
        // 没有找到结束标签，检查是否可能是不完整的标签
        if (state.buffer.length > 8 && !state.buffer.includes('<')) {
          // 安全地输出所有内容作为思维链
          uiStore.appendThinkingContent(state.buffer);
          state.buffer = '';
        } else if (state.buffer.length > 60) {
          // 缓冲区太长，输出前面的内容
          const safeLen = state.buffer.lastIndexOf('<');
          if (safeLen > 0) {
            uiStore.appendThinkingContent(state.buffer.substring(0, safeLen));
            state.buffer = state.buffer.substring(safeLen);
          } else {
            uiStore.appendThinkingContent(state.buffer);
            state.buffer = '';
          }
        }
        break;
      } else {
        // 找到 </thinking> 标签
        if (thinkingEnd > 0) {
          // 标签前有思维链内容
          uiStore.appendThinkingContent(state.buffer.substring(0, thinkingEnd));
        }
        state.buffer = state.buffer.substring(thinkingEnd + 11); // 跳过 </thinking>
        state.inThinking = false;
        uiStore.endThinkingPhase();
      }
    }
  }
};

// 重置流式解析状态
const resetStreamParseState = () => {
  // 保存当前思维链内容，以便传输完成后仍可查看
  if (uiStore.thinkingContent) {
    lastThinkingContent.value = uiStore.thinkingContent;
  }
  streamParseState.value = { inThinking: false, buffer: '' };
  uiStore.clearThinkingContent();
  uiStore.clearStreamingContent();
};

const inputRef = ref<HTMLTextAreaElement>();
const contentAreaRef = ref<HTMLDivElement>();
const memoryExpanded = ref(false);

// 用户滚动检测：当用户手动向上滚动时，停止自动跟随
const userHasScrolledUp = ref(false);
const showMemorySection = ref(true);

const handleChatPrefill = async ({ text, focus }: ChatBusPayload) => {
  uiStore.userInputText = text;
  if (focus !== false) {
    await nextTick();
    inputRef.value?.focus();
  }
};

const handleChatSend = async ({ text, focus }: ChatBusPayload) => {
  if (uiStore.isAIProcessing) {
    toast.warning(t('AI正在生成中，请稍后再试'));
    return;
  }
  uiStore.userInputText = text;
  if (focus !== false) {
    await nextTick();
    inputRef.value?.focus();
  }
  await nextTick();
  sendMessage();
};

// 切换记忆面板

// 回合印记显示游戏内时间
const gameTimeLabel = computed(() => {
  const g = gameStateStore.gameTime;
  if (!g) return formatCurrentTime();
  // 口径统一在 utils/gameClock（越界值会先按 30 天月历进位再显示，不会出现 22:90）
  return (
    formatGameTimeLabel(g, { 年: t('年'), 月: t('月'), 日: t('日') }) ||
    formatCurrentTime()
  );
});

const toggleMemory = () => {
  memoryExpanded.value = !memoryExpanded.value;
};

/* ===================== 回合时间调整 ===================== */

/** 时间调整弹窗（改的是「这一回合发生的时间」） */
const roundTimeEditorOpen = ref(false);

const openRoundTimeEditor = () => {
  if (!gameStateStore.gameTime) {
    toast.info(t('还没有回合时间，先走一回合再调整'));
    return;
  }
  roundTimeEditorOpen.value = true;
};

/**
 * 改「这一回合的时间」。
 *
 * 要同时改三处，否则三处会各说各话（这正是「时间不准」的观感来源）：
 *   1. 叙事历史这一条的 `time` 与正文开头的【仙道…】前缀 —— 历史回放、导出小说读的是它；
 *   2. 短期记忆里前缀与旧时间完全一致的条目 —— 下回合提示词读的是它；
 *   3. `元数据.时间` —— 顶部与回合印记显示的是它。
 *
 * 短期记忆只改前缀能对上的那些：对不上的是别的回合，不该被这次改时间牵连。
 */
const applyRoundTime = async (next: GameTime) => {
  const hist = Array.isArray(gameStateStore.narrativeHistory) ? gameStateStore.narrativeHistory : [];
  const lastIndex = hist.length ? hist.length - 1 : -1;
  const oldPrefix = lastIndex >= 0 ? String(hist[lastIndex].time || '') : '';
  const newPrefix = gameTimePrefix(next) || oldPrefix;

  let touchedNarrative = false;
  if (lastIndex >= 0 && newPrefix) {
    const prev = hist[lastIndex];
    // 整个对象替换，确保 computed（currentNarrative）能侦测到变化
    hist[lastIndex] = {
      ...prev,
      time: newPrefix,
      content: withTimePrefix(String(prev.content || ''), newPrefix),
    };
    touchedNarrative = true;
  }

  const memory = gameStateStore.memory;
  if (memory && Array.isArray(memory.短期记忆) && oldPrefix && newPrefix) {
    const before = memory.短期记忆;
    const after = before.map((entry: string) => retimeMemoryEntry(entry, oldPrefix, newPrefix));
    if (after.some((v: string, i: number) => v !== before[i])) {
      gameStateStore.updateState('memory', { ...memory, 短期记忆: after });
    }
  }

  gameStateStore.updateState('gameTime', next);
  roundTimeEditorOpen.value = false;

  try {
    // saveGame() 失败时返回 false 而不抛异常，只看 catch 会把失败当成功
    if (!(await gameStateStore.saveGame())) throw new Error('存档写入返回失败');
    toast.success(touchedNarrative ? t('本回合时间已更新') : t('世界时间已更新'));
  } catch (err) {
    console.error('[时间调整] 存档写入失败:', err);
    toast.error(t('时间已改，但写存档失败，建议手动存一次档'));
  }
};

// 恢复AI处理状态（从sessionStorage）
// [B-2] 只按 ai-processing-state 恢复是不够的：这个标记是「请求正在进行」的快照，
// 渲染进程重载后没有任何请求会替它收尾，isAIProcessing 就永久为真、输入框锁死。
// 所以按落盘时间判断：超过 STALE_AI_PROCESSING_MS 的标记一律当作残留，直接清掉。
const STALE_AI_PROCESSING_MS = 15 * 60 * 1000;

const restoreAIProcessingState = () => {
  const saved = sessionStorage.getItem('ai-processing-state');
  if (saved !== 'true') {
    // 半截状态（只剩时间戳）也顺手清掉
    sessionStorage.removeItem('ai-processing-timestamp');
    return;
  }
  const rawStamp = sessionStorage.getItem('ai-processing-timestamp');
  const stamp = Number(rawStamp);
  const stale = !Number.isFinite(stamp) || stamp <= 0 || Date.now() - stamp > STALE_AI_PROCESSING_MS;
  // 标记虽旧，但确实还有请求在飞（同一个渲染进程内的面板切换），那就照旧恢复
  if (stale && aiService.inFlightCount > 0) {
    uiStore.setAIProcessing(true);
    console.log('[状态恢复] 标记偏旧但仍有在飞请求，继续按处理中恢复');
    return;
  }
  if (stale) {
    sessionStorage.removeItem('ai-processing-state');
    sessionStorage.removeItem('ai-processing-timestamp');
    uiStore.setAIProcessing(false);
    diagLog('[状态恢复] 残留的 AI 处理标记已过期，按未处理恢复（避免输入框永久锁死）');
    return;
  }
  uiStore.setAIProcessing(true);
  console.log('[状态恢复] 恢复AI处理状态');
};

// 持久化AI处理状态到sessionStorage
const persistAIProcessingState = () => {
  if (uiStore.isAIProcessing) {
    sessionStorage.setItem('ai-processing-state', 'true');
    sessionStorage.setItem('ai-processing-timestamp', Date.now().toString());
  } else {
    sessionStorage.removeItem('ai-processing-state');
    sessionStorage.removeItem('ai-processing-timestamp');
  }
};

const stopCurrentRequest = (notice: string) => {
  // [主动取消] 判定不能只看 isAIProcessing。
  //
  // 三种情况都要能停：
  //   ① 正文还在流（isAIProcessing 为真）；
  //   ② 流水线解锁输入后第 2 步 / 后台结算还在跑（isSettling 为真，
  //      此时 isAIProcessing 已经是 false）；
  //   ③ 状态被别的路径改成 false 了，但屏幕上还有内容在长 /
  //      缓冲区里还压着已收到的片段 —— 这也是「按了没反应」的一种。
  const hasLiveWork =
    uiStore.isAIProcessing ||
    uiStore.isSettling ||
    Boolean(uiStore.streamingContent) ||
    Boolean(uiStore.streamArchive);
  if (!hasLiveWork) return;

  // [主动取消] 先抬世代：从这一刻起，后到的流式 chunk 一律丢弃
  // （handleStreamChunk 会拿它和本回合快照比），
  // 后台结算也会因为世代对不上而放弃落库。
  uiStore.bumpCancelEpoch();

  // [抢救] 清屏之前先把已经流到屏幕上的正文收进抢救池。
  // 顺序不能反：resetStreamingState 会立刻把 streamingContent 抹成空串，
  // 而后端要等 abort 传下去才进 catch —— 那时读到的就是空内容，
  // 「抓取已生成正文」的整条链路等于白设计。玩家看到的就是「正文出来了又消失」。
  try {
    const kept = salvageNarrative({ fromStream: uiStore.salvageSourceText() });
    if (kept.text) {
      uiStore.setSalvageBuffer({
        text: kept.text,
        reason: '本次生成已中断，正文已保留',
        truncated: kept.truncated,
      });
      diagLog(`[正文抢救] 中断前已保留 ${kept.text.length} 字正文到抢救池`);
    }
  } catch (e) {
    console.warn('[正文抢救] 中断前保存正文失败（忽略）:', e);
  }
  // 掐断所有在飞的请求（正文本步 / 第 2 步 / 润色 / 补录，登记表里逐个 abort）
  aiService.cancelAllRequests();
  aiResetToken += 1;
  uiStore.resetStreamingState();
  streamingMessageIndex.value = null;
  rawStreamingContent.value = '';
  persistAIProcessingState();
  toast.info(notice);
};

const cancelCurrentRequest = () => stopCurrentRequest(t('已取消本次请求'));

// 强制清除AI处理状态的方法
const forceResetAIProcessingState = () => {
  console.log('[强制重置] 清除AI处理状态和会话存储');
  stopCurrentRequest(t('AI处理状态已重置'));
};


// 行动选择相关
const showActionModal = ref(false);
const selectedAction = ref<ActionItem | null>(null);
const selectedTime = ref(1);
const customTime = ref(1);
const selectedOption = ref('');

// 行动类型定义
interface ActionItem {
  name: string;
  icon: string;
  type: string;
  description: string;
  timeRequired?: boolean;
  options?: Array<{ key: string; label: string }>;
  iconComponent?: unknown;
}

interface ActionCategory {
  name: string;
  icon: string;
  actions: ActionItem[];
}

const { t } = useI18n();
const router = useRouter();
const characterStore = useCharacterStore();
const actionQueue = useActionQueueStore();
const uiStore = useUIStore();
let aiResetToken = 0;
/**
 * [主动取消] 本回合开始时的取消世代快照。
 *
 * `handleStreamChunk` 拿它和 `uiStore.cancelEpoch` 比：对不上就说明玩家已经叫停，
 * 之后到的 chunk 一律丢弃。每回合开始（发送 / 重写）时刷新一次。
 */
let streamEpoch = 0;
const gameStateStore = useGameStateStore();

// [融合] 每回合自动留一份剧情数据库快照（同一回合只记一次），
// 供「剧情数据库」面板与副模型的查表问答使用。失败只记日志，不影响正文。
watch(
  () => gameStateStore.narrativeHistory?.length ?? 0,
  (len, prev) => {
    if (!len || len === prev) return;
    try {
      const res = autoSnapshotIfNewTurn(gameStateStore.$state, len);
      if (res) {
        const changed = res.changes.added.length + res.changes.removed.length + res.changes.changed.length;
        if (changed) {
          console.warn(`[剧情数据库] 第 ${res.snapshot.turn} 回合：${summarizeChanges(res.changes, 5)}`);
        }
      }
    } catch (e) {
      console.warn('[剧情数据库] 自动快照失败', e);
    }

    // [脚本宿主] 新一轮叙事落盘 → 广播给已启用的酒馆脚本。
    // 放在这里而不是生成流程里，是因为「叙事真正进历史」只有这一个汇聚点。
    try {
      const latest = gameStateStore.narrativeHistory?.[len - 1];
      if (latest) {
        emitScriptEvent('MESSAGE_RECEIVED', {
          message_id: len - 1,
          mes: latest.content || '',
          role: 'assistant',
          type: latest.type,
        });
      }
    } catch (e) {
      console.warn('[脚本宿主] 广播 MESSAGE_RECEIVED 失败', e);
    }
  }
);
const isTavernEnvFlag = isTavernEnv();
const enhancedActionQueue = EnhancedActionQueueManager.getInstance();
const bidirectionalSystem = AIBidirectionalSystem;

const openEventsPanel = () => {
  router.push('/game/events');
};

// 流式输出状态
const streamingMessageIndex = ref<number | null>(null);
// 使用全局流式传输开关（从 uiStore 获取，切换页面不丢失）
const useStreaming = computed({
  get: () => uiStore.useStreaming,
  set: (val) => { uiStore.useStreaming = val; }
});

// 全局标志：防止重复注册事件监听器（使用 window 对象存储，确保全局唯一）
const GLOBAL_EVENT_KEY = '__mainGamePanel_eventListenersRegistered__';
const globalWindowState = window as unknown as Record<string, unknown>;
if (!globalWindowState[GLOBAL_EVENT_KEY]) {
  globalWindowState[GLOBAL_EVENT_KEY] = false;
}

// 存储事件监听器引用，用于清理（也存储在全局）
const GLOBAL_HANDLERS_KEY = '__mainGamePanel_eventHandlers__';
if (!globalWindowState[GLOBAL_HANDLERS_KEY]) {
  globalWindowState[GLOBAL_HANDLERS_KEY] = {};
}

// 图片上传相关
const selectedImages = ref<File[]>([]);
const imageInputRef = ref<HTMLInputElement>();

// 打开图片选择器
const openImagePicker = () => {
  imageInputRef.value?.click();
};

// 处理图片选择
const handleImageSelect = (event: Event) => {
  const target = event.target as HTMLInputElement;
  if (target.files && target.files.length > 0) {
    const newFiles = Array.from(target.files);
    selectedImages.value.push(...newFiles);
    console.log('[图片上传] 已选择图片:', newFiles.length, '张');
    toast.success(`已选择 ${newFiles.length} 张图片`);
  }
};

// 移除已选择的图片
const removeImage = (index: number) => {
  const [removed] = selectedImages.value.splice(index, 1);
  if (removed) releaseImagePreviewUrl(removed);
  toast.info('已移除图片');
};

// 清空所有图片
const clearImages = () => {
  selectedImages.value = [];
  releaseAllImagePreviewUrls();
  if (imageInputRef.value) {
    imageInputRef.value.value = '';
  }
};

// [B-5] 图片预览 URL 按 File 缓存：模板每次重渲染都会调一次 getImagePreviewUrl，
// 原来每次都 createObjectURL 且从不 release —— 流式期间成百上千次重渲染就是成百上千个
// 一直钉着 File 的 Blob URL。这里一个 File 只建一次，移除/清空/卸载时才回收。
const imagePreviewUrls = new Map<File, string>();

const getImagePreviewUrl = (file: File): string => {
  const cached = imagePreviewUrls.get(file);
  if (cached) return cached;
  const url = URL.createObjectURL(file);
  imagePreviewUrls.set(file, url);
  return url;
};

const releaseImagePreviewUrl = (file: File) => {
  const url = imagePreviewUrls.get(file);
  if (!url) return;
  URL.revokeObjectURL(url);
  imagePreviewUrls.delete(file);
};

const releaseAllImagePreviewUrls = () => {
  imagePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  imagePreviewUrls.clear();
};

// 显示状态变更详情
const showStateChanges = (log: StateChangeLog | undefined) => {
  if (!log || !log.changes || log.changes.length === 0) {
    toast.info('本次对话无变更记录');
    return;
  }
  // [核心改造] 调用 uiStore 中新的方法来打开专属的 StateChangeViewer 弹窗
  uiStore.openStateChangeViewer(log);
};

// 当前显示的叙述内容
// 正文一律取叙事历史最后一条的完整内容。旧逻辑优先取短期记忆最后一条，
// 那在「记忆三级 v3」之前存的是正文全文，改成 ≤100 字略缩之后，
// 主面板当前回合就只剩一小段略缩，玩家看到的是「流式出的长正文
// 在回合结束后被换成短段落」。略缩只配做记忆，不该替正文上屏。
const currentNarrative = computed(() => {
  const narrativeHistory = gameStateStore.narrativeHistory;
  const shortTermMemory = gameStateStore.memory?.短期记忆;
  const currentTimeString = formatCurrentTime();

  // 优先从叙事历史取完整正文
  let content = '';
  if (narrativeHistory && narrativeHistory.length > 0) {
    // 和历史区、导出链路共用同一份多层剥离：正文可能带「【时间】【环境】」两段前缀，
    // 这里只剥一层的话，当前回合会多显示一段【环境】，滚进历史后又消失。
    content = stripNarrativePrefix(narrativeHistory[narrativeHistory.length - 1].content);
  } else if (shortTermMemory && shortTermMemory.length > 0) {
    // 没有叙事历史时才退回短期记忆（存档异常时的兜底）
    content = stripNarrativePrefix(shortTermMemory[shortTermMemory.length - 1]);
  }

  // actionOptions和stateChanges从叙事历史获取
  if (narrativeHistory && narrativeHistory.length > 0) {
    const latestNarrative = narrativeHistory[narrativeHistory.length - 1];
    return {
      type: latestNarrative.type || 'narrative',
      content: content || '...',
      time: currentTimeString,
      stateChanges: latestNarrative.stateChanges || { changes: [] },
      actionOptions: latestNarrative.actionOptions || [],
      imageId: String((latestNarrative as any).imageId || '')
    };
  }

  // 无数据时的默认内容
  return {
    type: 'system',
    content: content || '开局没生成成功。多半是上下文不够，或接口不支持流式。回主页换一份预设再试。',
    time: currentTimeString,
    stateChanges: { changes: [] },
    actionOptions: [],
    imageId: ''
  };
});

// [正文生图] 叙事消息里只存图片 id，本体在 IndexedDB；这里按需解析成 dataUrl。
// 每个 id 只读一次并缓存，长期存档里大量插图不会反复读 IndexedDB。
const imageUrls = ref<Record<string, string>>({});
const loadingImageIds = new Set<string>();
const narrativeImageIds = computed(() => {
  const history = gameStateStore.narrativeHistory || [];
  return history.map((m) => String((m as any)?.imageId || '')).filter(Boolean);
});
watch(
  narrativeImageIds,
  (ids) => {
    for (const id of ids) {
      if (!id || imageUrls.value[id] || loadingImageIds.has(id)) continue;
      loadingImageIds.add(id);
      void getLibraryImage(id)
        .then((row) => {
          if (row?.dataUrl) imageUrls.value = { ...imageUrls.value, [id]: row.dataUrl };
        })
        .catch(() => { /* 图被从图像库删了，正文照常显示 */ })
        .finally(() => loadingImageIds.delete(id));
    }
  },
  { immediate: true },
);

// [本地增强] 历史回放
// 原版只渲染 narrativeHistory 的最后一条（见上方 currentNarrative），
// 更早的正文虽然完整存在存档里，界面上却看不到、也滚不上去。
// 这里把历史回合铺到当前回合上方，形成可自由上下滑动的连续正文。
const HISTORY_PAGE_SIZE = 40;
/** 映射前先切的上限：留一倍余量，避免「只显示 40 条」却把上千条历史全部 map 一遍 */
const HISTORY_SCAN_LIMIT = HISTORY_PAGE_SIZE * 2;
const showAllHistory = ref(false);

/** 去掉时间前缀后的纯正文，用于和历史对照去重（多段【】一起剥，旧档「仙道」也剥） */
const normalizeNarrativeText = (raw: string | undefined): string => stripNarrativePrefix(raw);

/* ===================== 本回合边界 ===================== */
// 判定规则集中在 utils/turnBoundary（纯函数，有回归测试）；这里只负责把响应式数据喂进去。
const turnBoundary = computed(() => ({
  intent: uiStore.lastSentUserIntentText,
  processing: isAIProcessing.value,
  streaming: !!streamingContent.value,
  narrativeCount: gameStateStore.narrativeHistory?.length ?? 0,
  roundStartCount: uiStore.lastSentUserIntentRound,
}));

/** 玩家输入气泡是否该出现：生成中，或本回合确实产出了正文 */
const showIntentBubble = computed(() => isIntentBubbleVisible(turnBoundary.value));

/** 本回合还没有正文（生成中未出字 / 已失败），正文区要给占位 */
const roundAwaitingNarrative = computed(() => isRoundAwaitingNarrative(turnBoundary.value));

/** 抢救池里那段正文的预览（占位块里先给玩家看一眼，确认是不是他想收的那段） */
const salvagePreview = computed(() => {
  const text = uiStore.salvageBuffer?.text || '';
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
});

/** 正文区是否正在显示「叙事历史最后一条」 */
const bodyShowsLastNarrative = computed(() => isBodyShowingLastNarrative(turnBoundary.value));

/** 历史区是否要保留最后一条（正文区没在显示它，就应该留在历史里） */
const historyKeepsLast = computed(() => doesHistoryKeepLast(turnBoundary.value));

/** 历史回合：只铺「当前回合之前」的回合，最后一条不再重复渲染 */
const historyItems = computed(() => {
  const history = gameStateStore.narrativeHistory || [];
  if (history.length === 0) return [];
  // 先切片再映射。长期存档常达上千条，每条正文数百至上千字，
  // 原来的「map 全部 + slice(-40)」等于每回合白做几十万字的字符串处理。
  const start = showAllHistory.value ? 0 : Math.max(0, history.length - HISTORY_SCAN_LIMIT);
  const items = history
    .slice(start)
    .map((m) => ({
      time: String(m.time || '').replace(/^(?:仙道|仙历)\s*/, ''),
      text: normalizeNarrativeText(m.content),
      imageId: String((m as any).imageId || ''),
    }))
    .filter((i) => i.text);

  // 按“位置”跳过最后一条，不依赖文本比对：
  // 正文常以【环境…】/【时间…】多段前缀开头，两次去前缀后的字符串必然对不上，
  // 旧的相等判断会让同一条正文在历史区与当前区各显示一遍。
  //
  // 是否跳过由 historyKeepsLast 统一判断：正文区正在显示它才跳过；
  // 流式中或本回合尚无正文时必须留着，否则上一回合的正文会从界面上凭空消失。
  if (!historyKeepsLast.value && items.length) items.pop();

  return items;
});

/** 实际渲染的历史（默认只铺最近 N 回合，避免长期存档 DOM 过大） */
const historyFlow = computed(() =>
  showAllHistory.value ? historyItems.value : historyItems.value.slice(-HISTORY_PAGE_SIZE)
);

/** 折叠起来、还没渲染的回合数（按原始条数算，避免依赖被窗口化的 historyItems） */
const hiddenHistoryCount = computed(() => {
  if (showAllHistory.value) return 0;
  const total = (gameStateStore.narrativeHistory || []).length;
  // 正文区显示着最后一条时它不算历史（减 1）；本回合没有正文时它留在历史里，不能减
  const inBody = bodyShowsLastNarrative.value ? 1 : 0;
  return Math.max(0, total - inBody - HISTORY_PAGE_SIZE);
});

const latestMessageText = ref<string | null>(null); // 用于存储单独的text部分

// 短期记忆设置 - 可配置
const maxShortTermMemories = ref(5); // 默认5条，与记忆中心同步
const maxMidTermMemories = ref(25); // 默认25条触发阈值
const midTermKeepCount = ref(8); // 默认保留8条最新的中期记忆
// 长期记忆无限制，不设上限

// 从设置加载记忆配置
const loadMemorySettings = async () => {
  try {
    // [新架构] 直接从 localStorage 读取配置
    // 配置信息不需要存储在酒馆变量中
    const memorySettings = localStorage.getItem('memory-settings');
    if (memorySettings) {
      const settings = JSON.parse(memorySettings);
      const shortLimit = typeof settings.shortTermLimit === 'number' ? settings.shortTermLimit : settings.maxShortTerm;
      const midTrigger = typeof settings.midTermTrigger === 'number' ? settings.midTermTrigger : settings.maxMidTerm;
      if (shortLimit) maxShortTermMemories.value = shortLimit;
      if (midTrigger) maxMidTermMemories.value = midTrigger;
      if (settings.midTermKeep) midTermKeepCount.value = settings.midTermKeep;
      console.log('[记忆设置] 已从localStorage加载配置:', {
        短期记忆上限: maxShortTermMemories.value,
        中期记忆触发阈值: maxMidTermMemories.value,
        中期记忆保留数量: midTermKeepCount.value
      });
    }
  } catch (error) {
    console.warn('[记忆设置] 加载配置失败，使用默认值:', error);
  }
};

// 保存记忆配置
// 走 utils/memorySettings 的唯一写入口：那里负责合并缺省字段与区间夹取。
// 直接写 localStorage 会绕开夹取，和记忆中心页的规则对不上（同一个键两套写法是以前的老毛病）。
const saveMemorySettings = () => {
  try {
    const next = persistMemorySettings({
      ...readMemorySettings(),
      shortTermLimit: maxShortTermMemories.value,
      midTermTrigger: maxMidTermMemories.value,
      midTermKeep: midTermKeepCount.value,
    });
    // 夹取后可能被修正，界面变量跟着回写，避免显示值与实际生效值不一致
    maxShortTermMemories.value = next.shortTermLimit;
    maxMidTermMemories.value = next.midTermTrigger;
    midTermKeepCount.value = next.midTermKeep;
    console.log('[记忆设置] 已保存配置:', next);
  } catch (error) {
    console.warn('[记忆设置] 保存配置失败:', error);
  }
};

// 更新记忆配置的外部接口
const updateMemorySettings = (shortTerm?: number, midTerm?: number) => {
  if (shortTerm !== undefined && shortTerm > 0) {
    maxShortTermMemories.value = shortTerm;
  }
  if (midTerm !== undefined && midTerm > 0) {
    maxMidTermMemories.value = midTerm;
  }
  saveMemorySettings();
  console.log('[记忆设置] 配置已更新:', {
    短期记忆上限: maxShortTermMemories.value,
    中期记忆上限: maxMidTermMemories.value
  });
};

// 暴露给父组件（如果需要）
defineExpose({
  updateMemorySettings,
  getMemorySettings: () => ({
    maxShortTerm: maxShortTermMemories.value,
    maxMidTerm: maxMidTermMemories.value
  })
});

// 计算属性：检查是否有激活的角色
const hasActiveCharacter = computed(() => !!gameStateStore.character);


// 计算属性：是否可以回滚
const canRollback = computed(() => {
  const profile = characterStore.activeCharacterProfile;
  if (!profile) return false;
  const lastConversation = profile.存档列表?.['上次对话'];
  // 修复：检查保存时间而不是存档数据，因为存档数据可能在IndexedDB中而不在内存中
  return lastConversation?.保存时间 !== null && lastConversation?.保存时间 !== undefined;
});

// 快照相关
const snapshotPanelOpen = ref(false);
const snapshots = computed(() => {
  void snapshotVersion.value;
  const active = characterStore.rootState.当前激活存档;
  if (!active) return [];
  return getSnapshots(active.角色ID, active.存档槽位);
});
/** 面板里从新到旧：最近的一档在最上面 */
const snapshotsDesc = computed(() => [...snapshots.value].reverse());

/** 打开历史面板：先把落盘的档捞回内存（重开游戏后第一次打开也看得到） */
const openSnapshotHistory = async () => {
  const active = characterStore.rootState.当前激活存档;
  if (active) await loadSnapshots(active.角色ID, active.存档槽位);
  snapshotPanelOpen.value = true;
};

const rollbackToSnapshot = async (snapshotId: string) => {
  const active = characterStore.rootState.当前激活存档;
  if (!active) return;
  // 结算还没落完就回退，后台那次写入会把刚回退的档又盖回去
  if (bidirectionalSystem.isSettlingNow()) {
    toast.info('上一回合还在结算，等它落完再回退…');
    await bidirectionalSystem.waitForSettlement();
  }

  const ok = await confirmDialog({
    title: '回退到这一档',
    message: '这一回合之后的正文与数据变更都会丢弃，回到该回合动笔之前。确定继续？',
    confirmText: '确认回退',
  });
  if (!ok) return;

  try {
    const result = await characterStore.rollbackToTurnSnapshot(snapshotId);
    snapshotPanelOpen.value = false;
    toast.success(`已回退到第 ${result.turn} 回合之前`);
  } catch (error) {
    console.error('回退失败:', error);
    toast.error(`回退失败: ${error instanceof Error ? error.message : '未知错误'}`);
  }
};

const clearSnapshotHistory = async () => {
  const active = characterStore.rootState.当前激活存档;
  if (!active) return;
  const ok = await confirmDialog({
    title: '清空回合快照',
    message: '清空后这些回合就不能再一键回退了（不影响存档本身）。确定清空？',
    confirmText: '清空',
  });
  if (!ok) return;
  await clearSnapshots(active.角色ID, active.存档槽位);
  toast.success('已清空回合快照');
};

/* ===================== 重写本回合 ===================== */
/**
 * [B2] 重新生成上一条。
 * 痛点：模型这回合写偏了（跑题、失忆、写崩人设），原来只能「回退 + 手动重打一遍行动」，
 * 两边都得自己复述。这里把「回退到发送前 + 用同一句行动再发一次」合成一步。
 *
 * 依赖发送前自动备份的「上次对话」槽位：它保存的正是上回合开始前的状态，
 * 回滚它就是「把这回合的正文与数据变更一起丢掉」。玩家关掉了自动备份时，
 * 这里退化成只重发、不回滚，并在提示里说明，不会悄悄写脏存档。
 */
const regenerateLastTurn = async ({ skipConfirm = false }: { skipConfirm?: boolean } = {}) => {
  if (uiStore.isAIProcessing) {
    toast.warning('AI 正在生成中，请稍等一下');
    return;
  }
  // [流水线] 后台结算还没落完：回滚会把它正在写的存档一起推翻，先等它结束
  if (bidirectionalSystem.isSettlingNow()) {
    toast.info('上一回合还在结算，等它落完再重写…');
    await bidirectionalSystem.waitForSettlement();
  }
  if (!hasActiveCharacter.value) {
    toast.error('请先选择或创建角色');
    return;
  }
  const lastIntent = uiStore.lastSentUserIntentText.trim();
  if (!lastIntent && !currentNarrative.value) {
    toast.warning('还没有可以重写的回合');
    return;
  }

  const canRestore = canRollback.value;
  // 从「错误提示 → 重新生成」进来时玩家已经表过态，不再二次确认
  if (!skipConfirm) {
    const ok = await confirmDialog({
      title: '重写本回合',
      message: canRestore
        ? `将丢弃当前这回合的正文与数据变更，用同样的行动重新生成一次：\n「${lastIntent || '继续当前活动'}」`
        : '没有找到发送前的自动备份，本次只会重新生成正文，不回滚已生效的数据变更。是否继续？',
      confirmText: '重写',
    });
    if (!ok) return;
  }

  try {
    if (canRestore) {
      await characterStore.rollbackToLastConversation();
      uiStore.resetStreamingState();
      // 回滚后正文回到上一回合，滚动区要跟着回到底部，否则看起来像卡住了
      await nextTick();
      userHasScrolledUp.value = false;
      if (contentAreaRef.value) contentAreaRef.value.scrollTop = contentAreaRef.value.scrollHeight;
    }
  } catch (err) {
    console.error('[重写本回合] 回滚失败:', err);
    toast.error(`回滚失败：${err instanceof Error ? err.message : '未知错误'}`);
    return;
  }

  uiStore.clearLastSentUserIntent();
  uiStore.userInputText = lastIntent || '继续当前活动';
  await nextTick();
  await sendMessage();
};

/* ===================== 正文编辑 ===================== */
const narrativeEditing = ref(false);
const narrativeDraft = ref('');
/** 按内容长度给个合理高度，避免长段落挤在 3 行里滚动 */
const narrativeEditorRows = computed(() => {
  const len = narrativeDraft.value.length;
  return Math.min(42, Math.max(8, Math.ceil(len / 46)));
});

const startEditNarrative = () => {
  const n = currentNarrative.value;
  if (!n) return;
  narrativeDraft.value = n.content;
  narrativeEditing.value = true;
};

/* ===================== 收下抢救回来的正文 ===================== */
/**
 * 回合被取消/中断时，正文往往已经完整地流到了屏幕上。它现在躺在 uiStore.salvageBuffer 里，
 * 点这个按钮就把它正式收成本回合正文 —— 不用重新生成，也不用玩家自己复制粘贴。
 * 顺带问一次副模型（指令生成通道）把本回合的数值与物品补上。
 */
const adoptingSalvage = ref(false);
const adoptSalvagedNarrative = async () => {
  const buffer = uiStore.salvageBuffer;
  if (!buffer?.text) return;
  if (uiStore.isAIProcessing) {
    toast.warning('还在生成中，请稍等一下');
    return;
  }
  if (!hasActiveCharacter.value) {
    toast.error('请先选择或创建角色');
    return;
  }

  const resetSnapshot = aiResetToken;
  // [主动取消] 收下抢救正文是玩家主动发起的新任务 → 解除粘滞取消，允许补录请求发出。
  aiService.beginNewRound();
  // [主动取消] 收下抢救正文也算一次「新的进行中任务」：重置闸门，取消要能打断补录
  streamEpoch = uiStore.cancelEpoch;
  adoptingSalvage.value = true;
  uiStore.setAIProcessing(true);
  persistAIProcessingState();
  try {
    const result = await bidirectionalSystem.commitSalvagedNarrative(buffer.text, {
      backfill: true,
      userAction: uiStore.lastSentUserIntentText,
      onProgressUpdate: (progress) => console.log('[收下正文]', progress),
      shouldAbort: () => aiResetToken !== resetSnapshot,
    });

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    if (result.saveData) {
      await gameStateStore.loadFromSaveData(result.saveData);
      const saved = await characterStore.saveCurrentGame();
      if (!saved) console.warn('[收下正文] 存档写入失败');
    }
    toast.success(result.message, { duration: 6000 });
  } catch (error) {
    console.error('[收下正文] 失败:', error);
    toast.error(`收下正文失败：${error instanceof Error ? error.message : '未知错误'}`);
  } finally {
    adoptingSalvage.value = false;
    uiStore.setAIProcessing(false);
    persistAIProcessingState();
    await nextTick();
    userHasScrolledUp.value = false;
    if (contentAreaRef.value) contentAreaRef.value.scrollTop = contentAreaRef.value.scrollHeight;
  }
};

const cancelEditNarrative = () => {
  narrativeEditing.value = false;
  narrativeDraft.value = '';
};

const saveEditNarrative = async () => {
  const text = narrativeDraft.value.trim();
  if (!text) {
    toast.error('正文不能为空');
    return;
  }
  const hist = gameStateStore.narrativeHistory;
  if (!hist || hist.length === 0) {
    toast.error('找不到可编辑的回合');
    return;
  }

  const idx = hist.length - 1;
  const prefix = hist[idx].time || '';
  const nextContent = `${prefix}${text}`;
  // 整个对象替换，确保 computed（currentNarrative）能侦测到变化
  hist[idx] = { ...hist[idx], content: nextContent };

  // 注意：**不要**再把这段正文回写进「短期记忆」。
  // 短期记忆现在是每回合的略缩摘要（≤100 字，来自 mid_term_memory），不是正文副本；
  // 以前这里用全文覆盖最后一条，等于把摘要顶成几百字原文，字数上限直接失效。
  // 正文改动只作用于叙事历史（展示/导出小说用），摘要留待下一轮归并时自然更新。

  try {
    // saveGame() 失败时返回 false 而不抛异常，只看 catch 会把失败当成功，
    // 于是正文改了、提示也弹了，磁盘上还是旧的。
    if (!(await gameStateStore.saveGame())) throw new Error('存档写入返回失败');
    toast.success('正文已保存');
  } catch (err) {
    console.error('[正文编辑] 存档写入失败:', err);
    toast.error('正文已改，但写存档失败，建议手动存一次档');
  }
  narrativeEditing.value = false;
  narrativeDraft.value = '';
};


// 扁平化的行动列表，用于简化UI显示
const flatActions = computed(() => {
  const actions: ActionItem[] = [];
  actionCategories.value.forEach(category => {
    actions.push(...category.actions);
  });
  return actions;
});





// 时间选项
const timeOptions = ref([
  { label: '1天', value: 1 },
  { label: '3天', value: 3 },
  { label: '7天', value: 7 },
  { label: '30天', value: 30 }
]);

// 行动分类数据
const actionCategories = ref<ActionCategory[]>([
  {
    name: '修炼',
    icon: '',
    actions: [
      {
        name: '基础修炼',
        icon: '',
        type: 'cultivation',
        description: '吐纳天地灵气，淬炼自身修为，是提升境界的根本之法。',
        timeRequired: true
      },
      {
        name: '炼体',
        icon: 'Shield',
        iconComponent: Shield,
        type: 'cultivation',
        description: '以灵气或外力锤炼肉身，强化筋骨皮膜，增强体魄与防御。',
        timeRequired: true
      },
      {
        name: '冥想',
        icon: 'BrainCircuit',
        iconComponent: BrainCircuit,
        type: 'cultivation',
        description: '沉入心海，观想天地，可稳固心境，提升神识，偶有顿悟。',
        timeRequired: true
      }
    ]
  },
  {
    name: '探索',
    icon: '',
    actions: [
      {
        name: '野外探索',
        icon: '',
        type: 'exploration',
        description: '前往野外探索，寻找机缘',
        options: [
          { key: 'nearby', label: '附近区域' },
          { key: 'far', label: '远方区域' },
          { key: 'dangerous', label: '危险区域' }
        ]
      },
      {
        name: '城镇逛街',
        icon: '',
        type: 'exploration',
        description: '在城镇中闲逛，了解信息',
        options: [
          { key: 'market', label: '集市' },
          { key: 'tavern', label: '酒楼' },
          { key: 'shop', label: '商铺' }
        ]
      }
    ]
  },
  {
    name: '交流',
    icon: '',
    actions: [
      {
        name: '拜访朋友',
        icon: '',
        type: 'social',
        description: '拜访认识的朋友',
        options: [
          { key: 'random', label: '随机拜访' },
          { key: 'close', label: '亲密朋友' }
        ]
      },
      {
        name: '结交新友',
        icon: '',
        type: 'social',
        description: '主动结交新的朋友'
      }
    ]
  },
  {
    name: '其他',
    icon: '',
    actions: [
      {
        name: '休息',
        icon: '',
        type: 'other',
        description: '好好休息，恢复精神',
        timeRequired: true
      },
      {
        name: '查看状态',
        icon: '',
        type: 'other',
        description: '查看当前的详细状态'
      }
    ]
  }
]);

if (!isTavernEnvFlag) {
  actionCategories.value = actionCategories.value.map((category) => ({
    ...category,
    actions: category.actions.map((action) => {
      const filteredOptions = action.options?.filter((option) => option.key !== 'tavern');
      return filteredOptions ? { ...action, options: filteredOptions } : action;
    })
  }));
}

// 行动选择器函数
// 入口在模板里已注释停用，函数先行保留，恢复入口时直接调用即可
const _showActionSelector = () => {
  showActionModal.value = true;
};

const hideActionSelector = () => {
  showActionModal.value = false;
};

const selectAction = (action: ActionItem) => {
  selectedAction.value = action;
  showActionModal.value = false;

  // 重置选择
  selectedTime.value = 1;
  customTime.value = 1;
  selectedOption.value = '';

  // 如果不需要配置，直接执行
  if (!action.timeRequired && !action.options) {
    confirmAction();
  }
};

const cancelAction = () => {
  selectedAction.value = null;
  selectedTime.value = 1;
  customTime.value = 1;
  selectedOption.value = '';
};

const confirmAction = () => {
  if (!selectedAction.value) return;

  let actionText = selectedAction.value.name;

  // 添加时间信息
  if (selectedAction.value.timeRequired) {
    const time = customTime.value > 0 ? customTime.value : selectedTime.value;
    actionText += `（${time}天）`;
  }

  // 添加选项信息
  if (selectedOption.value && selectedAction.value.options) {
    const option = selectedAction.value.options.find(opt => opt.key === selectedOption.value);
    if (option) {
      actionText += `（${option.label}）`;
    }
  }

  // 填充到输入框
  inputText.value = actionText;

  // 清理状态
  cancelAction();

  // 聚焦输入框
  nextTick(() => {
    inputRef.value?.focus();
  });
};

// 移除中期记忆临时数组，防止数据丢失
// const midTermMemoryBuffer = ref<string[]>([]);

// 短期记忆获取 - 显示所有短期记忆
const recentMemories = computed(() => {
  const mems = gameStateStore.memory?.短期记忆;
  if (mems && mems.length > 0) {
    // 短期记忆使用push添加，数组本身就是时间顺序（最旧的在前，最新的在后）
    // 返回副本以避免在 computed 中产生副作用
    // 旧档条目前缀是「【仙道X年…】」，显示时剥掉这两个字（正文不改，历史数据不动）
    return mems.map((m: string) => String(m ?? '').replace(/【(?:仙道|仙历)\s*/, '【'));
  }
  return [];
});

// AI响应结构验证
const validateAIResponse = (response: unknown): { isValid: boolean; errors: string[] } => {
  const errors: string[] = [];

  if (!response) {
    errors.push('AI响应为空');
    return { isValid: false, errors };
  }

  // 类型断言，确保response是对象
  const resp = response as Record<string, unknown>;

  // 检查基本结构
  if (!resp.text || typeof resp.text !== 'string') {
    errors.push('缺少有效的text字段');
  }

  // 检查mid_term_memory字段（必须）
  if (!resp.mid_term_memory || typeof resp.mid_term_memory !== 'string') {
    errors.push('缺少必要的mid_term_memory字段（中期记忆总结）');
  } else if (resp.mid_term_memory.trim().length === 0) {
    errors.push('mid_term_memory字段不能为空');
  }

  // 检查tavern_commands字段（可选）
  if (resp.tavern_commands) {
    if (!Array.isArray(resp.tavern_commands)) {
      errors.push('tavern_commands字段必须是数组');
    } else {
      // 基本结构检查仅做告警，避免阻塞响应
      resp.tavern_commands.forEach((cmd: unknown, index: number) => {
        const command = cmd as Record<string, unknown>;
        if (!cmd || typeof cmd !== 'object') {
          console.warn(`[AI响应校验] tavern_commands[${index}]不是有效对象`);
        } else if (!command.action || !command.key) {
          console.warn(`[AI响应校验] tavern_commands[${index}]缺少必要字段(action/key)`);
        }
      });
    }
  }

  return { isValid: errors.length === 0, errors };
};

const isCanceledError = (error: unknown): boolean => {
  if (!error) return false;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /请求已取消|abort|aborted|canceled|cancelled/i.test(message);
};

/**
 * [B7] 失败分级说明见 utils/aiErrorGuide。
 * 这里只保留两个薄封装：一行摘要（toast）与完整弹窗（带可执行动作）。
 */
const formatAiError = (raw: string): string => explainAiError(raw).short;

/**
 * 弹出分级错误提示：标题写明错在哪一层，正文给可执行建议，
 * 主按钮直接跳到该去的地方（改 Key / 换模型）或原地重跑这一回合。
 */
const reportAiError = (raw: string) => {
  const guide = explainAiError(raw);
  console.warn('[AI错误分级]', guide.level, guide.title, '原始:', raw);
  toast.error(guide.short, { duration: 6000 });
  uiStore.showRetryDialog({
    title: guide.title,
    message: guide.body,
    confirmText: guide.actionLabel,
    cancelText: '知道了',
    onConfirm: () => {
      if (guide.action === 'api') {
        void router.push('/game/api-management');
        return;
      }
      if (guide.action === 'model') {
        // 模型与温度都在 API 管理页里改，换模型本质上也是去那一页
        void router.push('/game/api-management');
        return;
      }
      if (guide.action === 'retry') {
        // 已经点过「重新生成本回合」，不再弹二次确认
        void regenerateLastTurn({ skipConfirm: true });
      }
    },
    onCancel: () => {},
  });
};

// 重新请求AI响应（当结构验证失败时）
const retryAIResponse = async (
  userMessage: string,
  character: CharacterProfile,
  previousErrors: string[],
  maxRetries: number = 2
): Promise<GM_Response | null> => {
  console.log('[AI响应重试] 开始重试，之前的错误:', previousErrors);
  const resetSnapshot = aiResetToken;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      if (!uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
        console.log('[AI响应重试] 已中止：检测到重置状态');
        return null;
      }
      console.log(`[AI响应重试] 第${attempt}次尝试`);

      // 重置流式内容，准备新的流式输出
      // [正文抢救] 清屏前先把这一版正文存进抢救池：重试再失败时，
      // 玩家至少还能把已经看过的那一段收下，而不是白等两遍、两段都没了。
      const beforeRetry = salvageNarrative({ fromStream: uiStore.salvageSourceText() });
      if (beforeRetry.text) {
        uiStore.setSalvageBuffer({
          text: beforeRetry.text,
          reason: '重试前保留的上一版正文',
          truncated: beforeRetry.truncated,
        });
        diagLog(`[正文抢救] 重试前保留上一版正文 ${beforeRetry.text.length} 字`);
      }
      uiStore.setStreamingContent('');
      rawStreamingContent.value = '';

      // 生成新的 generation_id 用于流式传输
      const retryGenerationId = `gen_retry_${attempt}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      uiStore.setCurrentGenerationId(retryGenerationId);

      // 在用户消息中添加结构要求
      const enhancedMessage = `${userMessage}

## 输出格式（必须严格遵守）

**重要：以下3个字段都是必需的，缺一不可！**

{
  "text": "Narrative text(中文简体，字数越多越好1000-3000，往用户趋向去尝试行动)",
  "mid_term_memory": "Brief summary",
  "tavern_commands": [{"action": "Action", "key": "key.path", "value": Value/List}]
}

下面为tavern_commands的行动命令类型

# Action Types

| Action | Purpose | Example |
|--------|---------|---------|
| set | Replace/Set | Update state |
| add | Increase/Decrease | Change numerical values |
| push | Add to array | Record history |
| delete | Remove field | Clear data |
| pull | Remove from array | Remove array element |

---


上次响应的问题：${previousErrors.join(', ')}
请修正这些问题并确保结构正确。`;

      const options: Record<string, unknown> = {
        onProgressUpdate: (progress: string) => {
          console.log('[AI重试进度]', progress);
        },
        useStreaming: useStreaming.value, // 启用流式传输
        shouldAbort: () => !uiStore.isAIProcessing || aiResetToken !== resetSnapshot,
        generation_id: retryGenerationId  // 传递 generation_id
      };

      // 非酒馆环境（网页版自定义API）：需要设置 onStreamChunk 才能实时渲染
      if (!isTavernEnvFlag) {
        console.log('[网页版流式-重试] 设置 onStreamChunk 回调');
        resetStreamParseState(); // 重置解析状态
        (options as any).onStreamChunk = (chunk: string) => {
          if (!useStreaming.value || !chunk) return;
          console.log('[网页版流式-重试] 收到chunk:', chunk.length, '字符');
          handleStreamChunk(chunk);
        };
        // 正文重试前由 AI 系统通知重置缓冲
        (options as any).onStreamReset = () => {
          console.log('[网页版流式-重试] 收到重试重置信号');
          resetStreamParseState();
        };
      }

      const aiResponse = await bidirectionalSystem.processPlayerAction(
        enhancedMessage,
        character,
        options
      );

      if (!uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
        console.log('[AI响应重试] 已中止：检测到重置状态');
        return null;
      }

      if (aiResponse) {
        // [本地改造] 上游直接报错时不重试：重试同一个 401 只会再失败两次
        const retryUpstreamError = (aiResponse as { error?: string }).error;
        if (retryUpstreamError) {
          console.warn('[AI响应重试] 上游仍然报错，停止重试:', retryUpstreamError);
          toast.error(`AI处理失败: ${formatAiError(retryUpstreamError)}`, { duration: 6000 });
          return null;
        }
        const validation = validateAIResponse(aiResponse);
        if (validation.isValid) {
          console.log(`[AI响应重试] 第${attempt}次尝试成功`);
          return aiResponse;
        } else {
          console.warn(`[AI响应重试] 第${attempt}次尝试验证失败:`, validation.errors);
          previousErrors = validation.errors;
          // 继续下一次重试
        }
      }
    } catch (error) {
      if (isCanceledError(error) || !uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
        console.log('[AI响应重试] 已取消，停止重试');
        return null;
      }
      console.error(`[AI响应重试] 第${attempt}次尝试出错:`, error);
      // 继续下一次重试
    }
  }

  console.error('[AI响应重试] 所有重试尝试都失败了');
  return null;
};


// 存储原始流式内容（用于解析完整JSON）
const rawStreamingContent = ref('');
/**
 * 连续「模型只回正文、不给 JSON 外壳」的回合数。
 * 第 1 次只是提示一句（可能偶发），第 2 次起要明确告诉玩家去换模型 ——
 * 这类模型不会自己好起来，玩家会以为游戏坏了（数值一直不动）。
 */
const degradedNoJsonStreak = ref(0);
// 记录最近一次点击的行动推荐（用于判定“发送来源/被覆盖”）
const lastSelectedActionOption = ref('');

// 检查动作是否可撤回
const isUndoableAction = (action: { type?: string }): boolean => {
  if (!action.type) return false;
  // NPC交互类操作不支持撤回，只能删除
  const npcInteractionTypes = ['npc_trade', 'npc_request', 'npc_steal'];
  if (npcInteractionTypes.includes(action.type)) {
    return false;
  }
  // 其他操作支持撤回
  return ['equip', 'unequip', 'use', 'cultivate'].includes(action.type);
};

// 动作队列管理方法
const clearActionQueue = async () => {
  actionQueue.clearActions();
  toast.success('操作记录已清空');
};

const removeActionFromQueue = async (index: number) => {
  if (index >= 0 && index < actionQueue.pendingActions.length) {
    const action = actionQueue.pendingActions[index];

    // NPC交互类操作不支持撤回，只能删除
    const npcInteractionTypes = ['npc_trade', 'npc_request', 'npc_steal'];
    if (action.type && npcInteractionTypes.includes(action.type)) {
      actionQueue.removeAction(action.id);
      toast.success('已移除NPC交互动作');
      return;
    }

    // 如果是装备、卸下、使用或修炼类操作，尝试按名称精准撤回
    if (action.type && ['equip', 'unequip', 'use', 'cultivate'].includes(action.type) && action.itemName) {
      const success = await enhancedActionQueue.undoByItemName(action.type as 'equip' | 'unequip' | 'use' | 'cultivate', action.itemName);
      if (success) {
        toast.success('已撤回并恢复');
        return;
      }
    }

    // 普通删除操作
    actionQueue.removeAction(action.id);
    toast.success('已移除动作');
  }
};

// 选择行动选项（默认替换输入框内容）
const selectActionOption = (option: string) => {
  const trimmed = (option || '').trim();
  if (!trimmed) return;

  lastSelectedActionOption.value = trimmed;
  inputText.value = trimmed;

  nextTick(() => {
    inputRef.value?.focus?.();
    adjustTextareaHeight();
  });
};

/**
 * [流水线] 排队版发送。
 *
 * 分步生成下，正文一写完输入框就解锁（draftUnlocked），玩家可以先打好下一句。
 * 这时上一轮可能还没真收尾，分两段：
 *   · 上半段：第 2 步（指令 JSON）还在算，uiStore.isAIProcessing 仍为 true
 *   · 下半段：第 2 步回来了，指令正由 pendingSettlement 在后台落账
 * 两种状态都不能立刻发 —— 并发两个请求会让两份存档互相覆盖、回合顺序错乱，
 * 主模型还会拿着没结算的旧数值写新正文。做法是排队等它收尾，再继续。
 */
let inFlightSend: Promise<void> | null = null;
/** 已经点过发送、正在等上一回合收尾：防止连点排队两次 */
let sendQueued = false;

/**
 * 轮询等 uiStore.isAIProcessing 落地。
 * 用轮询而不是 watch：这段等待可能跨越组件卸载/切存档，watch 的 stop 不好收拾。
 */
const waitUntilProcessingDone = async (timeoutMs = 180_000): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (uiStore.isAIProcessing && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
  }
  return !uiStore.isAIProcessing;
};

const sendMessage = async (): Promise<void> => {
  if (!inputText.value.trim()) return;
  if (sendQueued) {
    toast.info('这句已经排上队了，收尾完就发…');
    return;
  }
  sendQueued = true;
  // [主动取消] 记下排队那一刻的取消世代。
  // 等待期间玩家若按了「停止」，这一句就不能再自动发出去 ——
  // 否则「取消」立刻被一个排队中的请求顶掉，玩家看到的就是「取消了还在跑」。
  const queuedAtEpoch = uiStore.cancelEpoch;
  try {
    if (inFlightSend) {
      console.info('[流水线] 上一回合还在收尾，排队等待…');
      await inFlightSend.catch(() => undefined);
    }
    if (uiStore.isAIProcessing || bidirectionalSystem.isSettlingNow()) {
      toast.info('上一回合正在收尾，收尾完自动发出…');
      await waitUntilProcessingDone();
      await bidirectionalSystem.waitForSettlement();
    }
    if (uiStore.cancelEpoch !== queuedAtEpoch) {
      toast.info('上一回合已被你停止，这句先不发了');
      return;
    }
    const task = runSend();
    inFlightSend = task;
    try {
      await task;
    } finally {
      if (inFlightSend === task) inFlightSend = null;
    }
  } finally {
    sendQueued = false;
  }
};

const runSend = async () => {
  if (!inputText.value.trim()) return;
  if (isAIProcessing.value) {
    toast.warning('AI正在处理中，请稍等...');
    return;
  }
  // [主动取消] 玩家明确发起新回合 → 解除上一轮「停止」留下的粘滞取消。
  // 这是**唯一**该解除的地方：流水线内部步骤、重试、补录都不许解除，
  // 否则取消会被自己的后续步骤撤销（正是「取消了还在生成」的成因）。
  aiService.beginNewRound();
  // [流水线] 上一回合的指令可能还在后台结算：等它落完再发，
  // 否则主模型会拿着没结算的旧数值写新正文，两份落库也会互相覆盖。
  if (bidirectionalSystem.isSettlingNow()) {
    toast.info('上一回合正在结算，等它落完就发…');
    await bidirectionalSystem.waitForSettlement();
  }
  if (!hasActiveCharacter.value) {
    toast.error('请先选择或创建角色');
    return;
  }

  // 检查角色死亡状态
  const saveData = gameStateStore.toSaveData();
  if (saveData) {
    // 检查血量
    if ((saveData as any).角色?.属性?.血量?.当前 !== undefined && (saveData as any).角色.属性.血量.当前 <= 0) {
      toast.error('角色已死亡，血量耗尽。无法继续游戏，请重新开始或复活角色。');
      return;
    }
    // 检查寿命（通过出生日期计算当前年龄，与寿元上限比较）
    // 玩家的寿元上限是 `角色.属性.寿命.上限`（`寿元上限` 是 NPC 的扁平字段），
    // 读 `角色.属性.寿元上限` 永远是 undefined → 这段判定从来没生效过。
    // 走 lifespanCapOf：它认 寿命.上限、套该境理论天花板，没有值也能按底子算出来。
    const birthDate = (saveData as any).角色?.身份?.出生日期;
    const gameTime = (saveData as any).元数据?.时间;
    if (birthDate && gameTime) {
      const 属性 = (saveData as any).角色?.属性;
      const currentAge = calculateAgeFromBirthdate(birthDate, gameTime);
      const lifespanLimit = lifespanCapOf(属性);
      if (currentAge >= lifespanLimit) {
        toast.error('角色已死亡，寿元耗尽。无法继续游戏，请重新开始或复活角色。');
        return;
      }
    }
  }

  // 在发送消息前备份到"上次对话"（用于回滚）
  if (gameStateStore.conversationAutoSaveEnabled) {
    try {
      await characterStore.saveToSlot('上次对话');
      console.log('[上次对话] 已在发送消息前备份当前状态');
    } catch (backupError) {
      console.warn('[上次对话] 备份失败（非致命）:', backupError);
      // 备份失败不阻止发送消息
    }
  }

	  const userMessage = inputText.value.trim();
	  // [B-1] 发送即清空输入框。
	  // 以前全文件只在切存档时清一次，回合结束后输入框里那句还在 —— 玩家敲一次回车，
	  // 同一句话会被再当成一个新回合发出去，白烧一次 token。
	  // 失败路径会把它填回去（restoreDraftAfterFailure），不让玩家白打一遍。
	  inputText.value = '';
	  nextTick(adjustTextareaHeight);
	  // [本地增强] 新回合开始：重置顶栏的 AI 步骤追踪
	  tryUseAiStepStore()?.beginRound();
	  console.log('[前端] 用户输入 userMessage:', userMessage);

	  // 仅用于UI展示：记录本回合“实际发送给AI”的用户输入（不写入存档/记忆）
	  // 同时记下发送时的叙事历史条数：回合结束后用它判断「最后一条正文」是本回合的还是
	  // 上一回合的（失败/空正文时条数不会变），避免输入气泡顶在上一回合正文上面。
	  uiStore.lastSentUserIntentRound = gameStateStore.narrativeHistory?.length ?? 0;
	  uiStore.lastSentUserIntentText = userMessage;
	  // 新回合开始：上一轮抢救池里的正文不该再出现在这一轮的占位里
	  uiStore.clearSalvageBuffer();
	  // 本回合的流式存档从空开始：它是这一回合的取证材料，跨回合留着会抢救出上一回合的正文
	  uiStore.clearStreamArchive();
	  if (lastSelectedActionOption.value && userMessage === lastSelectedActionOption.value) {
	    uiStore.lastSentUserIntentSource = 'action_option';
	  } else if (lastSelectedActionOption.value && userMessage.includes(lastSelectedActionOption.value)) {
	    uiStore.lastSentUserIntentSource = 'mixed';
	  } else if (userMessage) {
	    uiStore.lastSentUserIntentSource = 'manual';
	  } else {
	    uiStore.lastSentUserIntentSource = 'unknown';
	  }

  // 获取动作队列中的文本
  const actionQueueText = actionQueue.getActionPrompt();
  console.log('[前端] 动作队列 actionQueueText:', actionQueueText);

  let finalUserMessage = '';
  if (userMessage) {
    const combinedAction = actionQueueText ? `${userMessage}\n\n${actionQueueText}` : userMessage;
    finalUserMessage = `<行动趋向>${combinedAction}</行动趋向>
`;
  } else {
    finalUserMessage = actionQueueText ? `<行动趋向>${actionQueueText}</行动趋向>
` : '';
  }
  console.log('[前端] 最终发送 finalUserMessage:', finalUserMessage);

  // 清空动作队列（动作已经添加到消息中）
  if (actionQueueText) {
    actionQueue.clearActions();
  }

  // 重置输入框高度
  nextTick(() => {
    adjustTextareaHeight();
  });

  // 用户消息只作为行动趋向提示词，不添加到记忆中
  const resetSnapshot = aiResetToken;
  // [主动取消] 新回合开始：把「取消世代」对齐到当前值，重启 chunk 闸门
  streamEpoch = uiStore.cancelEpoch;
  uiStore.setAIProcessing(true);
  persistAIProcessingState();

  // 重置流式内容，准备接收新的流式输出
  uiStore.setStreamingContent('');
  rawStreamingContent.value = ''; // 清除原始流式内容
  streamingMessageIndex.value = 1; // 设置一个虚拟索引以启用流式处理

  // 使用优化的AI请求系统进行双向交互
  let aiResponse: GM_Response | null = null;
  let hasError = false;

  try {
    // 获取当前角色
    const character = characterStore.activeCharacterProfile;

    if (!character) {
      throw new Error('角色数据缺失');
    }

    try {
      const options: Record<string, unknown> = {
        onProgressUpdate: (progress: string) => {
          console.log('[AI进度]', progress);
        },
        useStreaming: useStreaming.value,
        shouldAbort: () => !uiStore.isAIProcessing || aiResetToken !== resetSnapshot,
      };

      // 酒馆环境：流式通过事件系统处理（STREAM_TOKEN_RECEIVED_INCREMENTALLY）
      // 非酒馆环境（网页版自定义API）：需要设置 onStreamChunk 才能实时渲染
      if (!isTavernEnvFlag) {
        console.log('[网页版流式] 设置 onStreamChunk 回调');
        resetStreamParseState(); // 重置解析状态
        (options as any).onStreamChunk = (chunk: string) => {
          if (!useStreaming.value || !chunk) return;
          console.log('[网页版流式] 收到chunk:', chunk.length, '字符');
          handleStreamChunk(chunk);
        };
        // 正文重试前由 AI 系统通知重置缓冲，避免第二遍内容拼接在第一遍残段后面
        (options as any).onStreamReset = () => {
          console.log('[网页版流式] 收到重试重置信号');
          resetStreamParseState();
        };
      }

      // 生成唯一的 generation_id
      const generationId = `gen_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      uiStore.setCurrentGenerationId(generationId);
      options.generation_id = generationId;

      // 添加图片上传支持
      if (selectedImages.value.length > 0) {
        options.image = selectedImages.value;
        console.log('[图片上传] 将发送', selectedImages.value.length, '张图片');
      }

      aiResponse = await bidirectionalSystem.processPlayerAction(
        finalUserMessage,
        character,
        options
      );

      if (!uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
        // 响应带着正文却被丢弃，说明处理状态在中途被别的路径重置了。
        // 这种丢弃完全静默，正文凭空消失时无从排查，留一条 warn 到文件日志。
        const droppedLen = (aiResponse as { text?: string })?.text?.trim()?.length ?? 0;
        if (droppedLen > 0) {
          console.warn(`[AI响应处理] 处理状态已被重置，丢弃带正文的响应（${droppedLen} 字）`);
        }
        console.log('[AI响应处理] 已重置，忽略本次响应');
        aiResponse = null;
        return;
      }

      // [本地改造] 先看上游是不是直接报错了。
      // 旧逻辑不看 error 字段，一律走 validateAIResponse，于是 401 / 断网 / Key 失效
      // 都会被报成「AI响应格式不正确，正在重试…」，误导成模型输出格式问题，
      // 而且会白白重试两次、再失败一次才暴露。这里把真实原因摆在最前面。
      // 带着有效正文的中断另走降级：正文已经流式给玩家看过了，抛掉等于整回合白等，
      // 只提交正文、不执行状态指令，再用弹窗说明中断原因。
      const upstreamError = (aiResponse as { error?: string } | null)?.error;
      if (upstreamError) {
        const salvagedLen = (aiResponse as { text?: string })?.text?.trim()?.length ?? 0;
        // 主动停止走正常丢弃，不算中断
        const canceledByUser = /取消|cancel|abort/i.test(upstreamError);
        if (salvagedLen > 50 && !canceledByUser) {
          console.warn(`[AI响应错误] 生成中途中断（${upstreamError}），正文 ${salvagedLen} 字有效，降级提交`);
          // 抢救回来的正文可能已经让副模型补过状态（kind='salvaged-backfilled'）。
          // 那种情况下再说「状态指令没有执行」就是假话，交给下面的 degraded 提示统一交代。
          const salvageKind = (aiResponse as { degraded?: { kind?: string } } | null)?.degraded?.kind;
          if (salvageKind === 'salvaged-backfilled') {
            console.warn('[AI响应错误] 正文已抢救，状态已由副模型补录，不重复报「未执行」');
          } else {
            toast.warning(`生成中途中断：正文已保留，本回合的状态指令没有执行。原因：${upstreamError.slice(0, 80)}`);
          }
          delete (aiResponse as { error?: string }).error;
        } else {
          console.warn('[AI响应错误] 上游请求失败，不进入格式校验:', upstreamError);
          throw new Error(upstreamError);
        }
      }

      // 验证AI响应结构
      if (aiResponse) {
        const validation = validateAIResponse(aiResponse);
        if (!validation.isValid) {
          console.warn('[AI响应验证] 结构验证失败:', validation.errors);
          // [流水线] 本回合的正文可能已经在第 1 步之后落库了。这时候再「重试整回合」，
          // retryAIResponse 会先清屏、再从头生成一遍——玩家看到的就是
          // 「正文流出来了，然后消失」，慢通道下还要再等好几分钟。
          // 正文既然已经在存档里，就当成这一回合已经完成，只缺状态结算。
          const committedCount = gameStateStore.narrativeHistory?.length ?? 0;
          const roundAlreadyCommitted = committedCount > (uiStore.lastSentUserIntentRound ?? 0);
          if (roundAlreadyCommitted) {
            console.warn(
              `[AI响应验证] 本回合正文已落库（叙事 ${committedCount} 条），跳过重试：` +
                `重试会清屏重写整段并产生两份正文。缺失字段：${validation.errors.join('；')}`
            );
            toast.info('正文已保留；本回合的状态指令没有结算，数值保持原样');
            (aiResponse as unknown as Record<string, unknown>).mid_term_memory =
              String((aiResponse as { mid_term_memory?: string }).mid_term_memory || '').trim() ||
              String((aiResponse as { text?: string }).text || '').replace(/\s+/g, ' ').trim().slice(0, 100);
          } else {
            toast.warning('AI响应格式不正确，正在重试...');

            // 尝试重新生成
            const retryResponse = await retryAIResponse(
              finalUserMessage,
              character,
              validation.errors
            );

            if (!uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
              console.log('[AI响应处理] 已重置，停止重试结果处理');
              aiResponse = null;
              return;
            }

            if (retryResponse) {
              aiResponse = retryResponse;
              // 注意：重试成功后不显示额外的toast，统一在最后显示"天道已回"
              console.log('[AI响应验证] 重试成功');
            } else {
              // 所有重试都失败了，中止处理
              throw new Error('AI响应格式错误，且多次重试失败');
            }
          }
        }
      }


      // [降级提交] 正文有效、但模型这回合没给 JSON 外壳：系统已从正文补了中期记忆并照常提交，
      // 代价是 tavern_commands 为空（数值/物品没变）。必须让玩家看到这句话，
      // 否则他会以为「状态没更新」是新出的 bug。
      const degraded = (aiResponse as { degraded?: { kind: string; message: string } } | null)?.degraded;
      if (degraded?.message) {
        // 「连续 N 回合不给 JSON」只统计 no-json：抢救类降级与模型是否遵守格式无关，
        // 混进来会让计数虚高，把玩家引到「换模型」这个错误的方向上。
        if (degraded.kind === 'no-json') degradedNoJsonStreak.value += 1;
        else degradedNoJsonStreak.value = 0;
        console.warn('[AI降级提交]', degraded.kind, `连续第 ${degradedNoJsonStreak.value} 回合`, degraded.message);
        const msg =
          degraded.kind === 'no-json' && degradedNoJsonStreak.value >= 2
            ? `连续 ${degradedNoJsonStreak.value} 回合模型只回正文、不给状态指令，数值与物品一直没变化。请到「API 管理」换一个遵守 JSON 输出的模型，否则存档数据会原地不动。`
            : degraded.message;
        toast.warning(msg, { duration: 8000 });
      } else {
        degradedNoJsonStreak.value = 0;
      }

      // 流式传输完成回调已经在 onStreamComplete 中处理
      // 这里不需要再次清除流式状态
      console.log('[流式输出] AI响应处理开始');
      // isAIProcessing 会在 finally 块中统一设置为 false

      // --- 核心逻辑：整合最终文本并更新状态 ---
      let finalText = '';
      const gmResp = aiResponse; // aiResponse 本身就是 GM_Response

      console.log('[AI响应处理] 开始处理AI响应文本');
      console.log('[AI响应处理] aiResponse:', aiResponse);
      console.log('[AI响应处理] streamingContent:', streamingContent.value);

      // 优先从结构化响应中获取最准确的文本
      if (gmResp?.text && typeof gmResp.text === 'string') {
        finalText = gmResp.text;
        console.log('[AI响应处理] 使用 gmResponse.text 作为最终文本，长度:', finalText.length);
      } else if (streamingContent.value) {
        // 如果以上都没有，使用流式输出的最终结果作为备用
        // 从 JSON 响应中提取 text 字段
        finalText = extractTextFromJsonResponse(uiStore.streamingContent);
        console.log('[AI响应处理] 使用 streamingContent 提取后作为最终文本，长度:', finalText.length);
      } else {
        console.warn('[AI响应处理] 未找到任何有效的文本内容');
      }
      // 上游解析失败时 text 可能仍是整段 JSON（{"text":"…\"…"}），这里再剥一次外壳
      if (/^\s*(?:```(?:json)?\s*)?\{\s*"(?:text|正文)"\s*:/i.test(finalText)) {
        finalText = extractTextFromJsonResponse(finalText);
      }

      console.log('[AI响应处理] 最终文本内容预览:', finalText.substring(0, 100) + '...');

      // [重要] 记忆处理已在 AIBidirectionalSystem.processGmResponse 中完成
      // 包括：短期记忆、隐式中期记忆、叙事历史的添加
      // 这里只需要更新UI显示状态
      if (finalText) {
        console.log('[AI响应处理] 文本处理完成，记忆已由 AIBidirectionalSystem 处理');
        latestMessageText.value = gmResp?.text || null;

        // 更新UI显示
        if (currentNarrative.value) {
          // currentNarrative 现在自动显示最新短期记忆
          console.log('[AI响应处理] 已更新UI显示');
        }
      } else {
        latestMessageText.value = null;
        console.error('[AI响应处理] 没有找到有效的文本内容');
      }

    // 处理游戏状态更新（仅在有有效AI响应时执行）
    if (aiResponse && aiResponse.stateChanges) {
      // 先清空上一次的日志（在收到新响应时清空，而不是发送消息时）
      uiStore.clearCurrentMessageStateChanges();
      console.log('[日志清空] 收到新响应，已清空上一条消息的状态变更日志');

      // [新架构] AI指令已在 AIBidirectionalSystem.processGmResponse 中执行完毕
      // gameStateStore 已包含最新数据，无需再次调用 updateCharacterData

      // 确保 stateChanges 有 changes 数组
      const stateChanges: StateChangeLog = (
        aiResponse.stateChanges &&
        typeof aiResponse.stateChanges === 'object' &&
        'changes' in aiResponse.stateChanges
      )
        ? aiResponse.stateChanges as StateChangeLog
        : { changes: [] };
      console.log('[状态更新] AI指令已执行，状态变更数量:', stateChanges.changes.length);


      // 将新的状态变更保存到 uiStore 的内存中（会覆盖之前的）
      if (aiResponse.stateChanges) {
        uiStore.setCurrentMessageStateChanges(aiResponse.stateChanges);
        console.log('[日志面板] State changes received and stored in memory:', aiResponse.stateChanges);
      }


      // 检查角色死亡状态（在状态更新后）
      // toSaveData() 返回的是 V3 结构，血量/寿元都在 `角色.属性` 下；
      // 之前读的是扁平路径 `currentSaveData.属性`，三个条件全部取不到值，
      // 这一段等于死代码 —— 血量归零、寿元耗尽都不会在回合结束时报出来。
      const currentSaveData = gameStateStore.toSaveData();
      if (currentSaveData) {
        const 当前角色 = (currentSaveData as any).角色;
        // 检查血量
        if (当前角色?.属性?.血量?.当前 !== undefined && 当前角色.属性.血量.当前 <= 0) {
          toast.error('角色已死亡，血量耗尽');
        }
        // 检查寿命（通过出生日期计算当前年龄，与寿元上限比较）
        const birthDate2 = 当前角色?.身份?.出生日期;
        const gameTime2 = (currentSaveData as any).元数据?.时间;
        if (birthDate2 && gameTime2) {
          const currentAge2 = calculateAgeFromBirthdate(birthDate2, gameTime2);
          const lifespanLimit2 = lifespanCapOf(当前角色?.属性);
          if (currentAge2 >= lifespanLimit2) {
            toast.error('角色已死亡，寿元耗尽');
          }
        }
      }
    } else if (aiResponse) {
      console.log('[日志面板] No state changes received in this response.');
    }

    } catch (aiError) {
      if (isCanceledError(aiError) || !uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
        console.log('[AI处理失败] 已取消，停止后续处理');
        aiResponse = null;
        return;
      }
      console.error('[AI处理失败]', aiError);
      hasError = true;

      // 显示分级错误提示（鉴权 / 额度 / 限流 / 超时 / 格式漂移各给对应建议）
      const errorMsg = aiError instanceof Error ? aiError.message : '未知错误';
      reportAiError(errorMsg);
      restoreDraftAfterFailure(userMessage);

      // 清理流式输出状态（失败时清除所有流式内容）
      uiStore.setAIProcessing(false);
      streamingMessageIndex.value = null;
      uiStore.setStreamingContent('');
      rawStreamingContent.value = '';
      uiStore.setCurrentGenerationId(null);
      persistAIProcessingState();

      // 重要：不设置任何响应对象，确保后续处理跳过
      aiResponse = null;
    }

    // 系统消息直接覆盖当前叙述
    if (aiResponse && aiResponse.system_messages && Array.isArray(aiResponse.system_messages) && aiResponse.system_messages.length > 0) {
      // currentNarrative 现在自动显示最新短期记忆
    }

    // [关键修复] 无论成功失败，都在这里清除AI处理状态
    // 成功的提示
    if (!hasError && aiResponse) {
      toast.success('天机重现');
      // 清空已发送的图片
      clearImages();
    }

    // 统一清除AI处理状态（成功路径）
    if (!hasError) {
      console.log('[AI响应处理] 处理完成，清除AI处理状态');
      uiStore.setAIProcessing(false);
      streamingMessageIndex.value = null;
      uiStore.setCurrentGenerationId(null);
      // 关键修复：清除流式内容，防止下次显示旧内容
      uiStore.resetStreamingState();
      rawStreamingContent.value = '';
      persistAIProcessingState();
    }

  } catch (error: unknown) {
    if (isCanceledError(error) || !uiStore.isAIProcessing || aiResetToken !== resetSnapshot) {
      console.log('[AI交互] 已取消，停止处理');
      return;
    }
    console.error('[AI交互] 处理失败:', error);
    hasError = true;

    // 显示分级错误提示
    const errorMessage = error instanceof Error ? error.message : '未知错误';
    reportAiError(errorMessage);
    restoreDraftAfterFailure(userMessage);

    // 清理流式输出状态（失败时清除所有流式内容）
    uiStore.setAIProcessing(false);
    streamingMessageIndex.value = null;
    uiStore.setStreamingContent('');
    rawStreamingContent.value = '';
    uiStore.setCurrentGenerationId(null);
    persistAIProcessingState();
  } finally {
    // [流水线] 本轮请求已收尾：先把输入框回到「必须等结果」的状态。
    // 若还有后台结算在跑（isSettling），界面会继续提示「结算中」，不影响玩家查看正文。
    uiStore.setDraftUnlocked(false);
    // [正文抢救 · 最后一道网]
    // 判断依据不是「有没有 aiResponse」—— 响应可能看着正常（有 text、有 memory、还弹了
    // 「天机重现」、存档也保存了），但正文其实一条都没进叙事历史（落库内部提前返回、
    // 被中止、或落进了被丢弃的副本）。所以直接看事实：本回合的叙事条数有没有变多。
    // 没变多，就把屏幕上的原文收进抢救池，绝不让玩家白等一场、一个字都留不下。
    const producedCount = gameStateStore.narrativeHistory?.length ?? 0;
    const roundProduced = producedCount > (uiStore.lastSentUserIntentRound ?? 0);
    if (!roundProduced) {
      try {
        const kept = salvageNarrative({ fromStream: uiStore.streamArchive || uiStore.streamingContent });
        if (kept.text && !uiStore.salvageBuffer) {
          uiStore.setSalvageBuffer({
            text: kept.text,
            reason: '本回合正文没有落地，已从生成记录里保留',
            truncated: kept.truncated,
          });
          console.warn(
            `[正文抢救] 回合收尾：叙事条数没变（${producedCount}），` +
              `已兜底保留 ${kept.text.length} 字正文到抢救池`
          );
        }
      } catch (e) {
        console.warn('[正文抢救] 收尾兜底失败（忽略）:', e);
      }
    }
    // 兜底机制：确保状态一定被清除
    if (isAIProcessing.value) {
      console.warn('[AI响应处理] finally块：状态未清除，强制清除（兜底）');
      uiStore.setAIProcessing(false);
      streamingMessageIndex.value = null;
      uiStore.resetStreamingState();
      rawStreamingContent.value = '';
      uiStore.setCurrentGenerationId(null);
      persistAIProcessingState();
    }

    // 最终统一存档（仅成功时）
    if (aiResponse) {
      try {
        console.log('[AI响应处理] 最终统一存档...');
        const saved = await characterStore.saveCurrentGame();
        const slot = characterStore.activeSaveSlot;
        if (saved && slot) {
          toast.success(`存档【${slot.存档名}】已保存`);
        } else if (!saved) {
          // 保存失败时 saveCurrentGame 内部已弹过具体错误，这里只留痕，不再重复弹窗
          console.error('[AI响应处理] 最终统一存档失败（saveCurrentGame 返回 false）');
        }
        console.log('[AI响应处理] 最终统一存档完成');
      } catch (storageError) {
        console.error('[AI响应处理] 最终统一存档失败:', storageError);
        toast.error('游戏存档失败，请尝试手动保存');
      }
    }
  }
};

// （移除逐条总结逻辑）不再对溢出的短期记忆逐条生成总结

// 键盘事件处理
// 格式化当前时间（用于显示当前北京时间 - 现实世界时间）
const formatCurrentTime = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = (now.getMonth() + 1).toString().padStart(2, '0');
  const day = now.getDate().toString().padStart(2, '0');
  const hours = now.getHours().toString().padStart(2, '0');
  const minutes = now.getMinutes().toString().padStart(2, '0');
  const seconds = now.getSeconds().toString().padStart(2, '0');

  // 返回格式：2025-01-15 14:30:25（现实世界北京时间）
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
};

const handleKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
};

// 自动调整输入框高度
const adjustTextareaHeight = () => {
  const textarea = inputRef.value;
  if (textarea) {
    // 单行基准高度（根据line-height计算）
    const lineHeight = 1.5; // 与CSS中的line-height一致
    const fontSize = 0.95; // rem（15.2px）
    const padding = 22; // 11px * 2
    const singleLineHeight = fontSize * 16 * lineHeight + padding; // 约36px

    // 计算所需高度
    textarea.style.height = `${singleLineHeight}px`; // 先设置为单行高度
    const scrollHeight = textarea.scrollHeight;
    const maxHeight = 120; // 与CSS中的max-height保持一致

    // 只有当内容超过单行时才增加高度
    if (scrollHeight > singleLineHeight) {
      const newHeight = Math.min(scrollHeight, maxHeight);
      textarea.style.height = `${newHeight}px`;
    }

    // 如果内容超出最大高度，启用滚动
    if (scrollHeight > maxHeight) {
      textarea.style.overflowY = 'auto';
    } else {
      textarea.style.overflowY = 'hidden';
    }
  }
};

// 监听输入变化以调整高度
const handleInput = () => {
  nextTick(() => {
    adjustTextareaHeight();
  });
};

// 初始化/重新初始化面板以适应当前存档
const initializePanelForSave = async () => {
  console.log('[主面板] 为当前存档初始化面板 (新逻辑)...');
  try {
    if (hasActiveCharacter.value) {
      // 使用 gameStateStore 获取数据
      const memories = gameStateStore.memory?.短期记忆;

      console.log('[主面板-调试] 存档数据检查:', {
        有游戏数据: gameStateStore.isGameLoaded,
        有叙事历史: !!gameStateStore.narrativeHistory,
        叙事历史长度: gameStateStore.narrativeHistory?.length || 0,
        有短期记忆: !!memories,
        短期记忆长度: memories?.length || 0,
        当前显示内容: currentNarrative.value?.content?.substring(0, 50) + '...'
      });

      // [核心修复] 优先从叙事历史加载最新内容并同步指令日志
      if (gameStateStore.narrativeHistory && gameStateStore.narrativeHistory.length > 0) {
        const latestNarrative = gameStateStore.narrativeHistory[gameStateStore.narrativeHistory.length - 1];

        // [关键修复] 每次加载存档都要同步指令日志到最新叙事的stateChanges
        if (latestNarrative.stateChanges) {
          uiStore.setCurrentMessageStateChanges(latestNarrative.stateChanges);
          console.log('[主面板] 已同步指令日志到最新叙事', {
            变更数量: latestNarrative.stateChanges.changes?.length || 0
          });
        }

        // 如果短期记忆为空，从叙事历史同步内容
        if (!memories || memories.length === 0) {
          if (latestNarrative.content) {
            gameStateStore.addToShortTermMemory(latestNarrative.content);
            console.log('[主面板] 已从叙事历史同步内容到短期记忆');
          }
        }
      } else if (memories && memories.length > 0) {
        // 回退：从短期记忆加载（旧版本存档，没有叙事历史）
        console.log('[主面板] 从短期记忆加载（无叙事历史）');
        // currentNarrative 现在自动显示最新短期记忆
      } else {
        // 未找到记忆或叙事历史，显示欢迎信息
        console.log('[主面板] 未找到叙事记录，显示欢迎信息');
        // currentNarrative 现在自动显示最新短期记忆
      }
      await syncGameState();
    } else {
      // 没有激活的角色
      // currentNarrative 现在自动显示最新短期记忆
    }
    nextTick(() => {
      if (contentAreaRef.value) {
        contentAreaRef.value.scrollTop = contentAreaRef.value.scrollHeight;
      }
    });
  } catch (error) {
    console.error('[主面板] 初始化存档数据失败:', error);
    // currentNarrative 现在自动显示最新短期记忆
  }
};

// 重置面板状态以进行存档切换
const resetPanelState = () => {
  console.log('[主面板] 检测到存档切换，正在重置面板状态...');
  actionQueue.clearActions();
  // currentNarrative 现在自动显示最新短期记忆
  inputText.value = '';
  latestMessageText.value = null;

  // --- 重置命令日志相关状态 ---

  // isAIProcessing 在切换存档时应重置为 false
  uiStore.setAIProcessing(false);
  // [主动取消] 切存档必须真的把在飞的请求 abort 掉。
  // 以前这里只抬了世代、清了状态 —— 屏幕上确实不再长字了，但请求还在飞、
  // 还在烧 token，收尾时还会往新存档里落库。玩家看到的就是
  // 「退出存档换了一个，后台还在生成正文」。
  aiService.cancelAllRequests();
  // 切存档要掐断还在跑的后台结算/排队发送，否则它们会把旧存档的结果写进新存档
  aiResetToken += 1;
  // 同理：抬世代，让旧存档残留的流式 chunk 一个字节都进不来
  uiStore.bumpCancelEpoch();
  uiStore.setSettling(false);
  uiStore.setDraftUnlocked(false);
  // 上一句输入的记录属于旧存档：不清掉的话，新存档的叙事条数一变就会被判成「本回合已产出」，
  // 旧存档里那句话会以输入气泡的形式出现在新存档的正文上方。
  uiStore.clearLastSentUserIntent();
  // 抢救池与流式存档也是旧存档的东西，留着会把旧存档的正文「抢救」进新存档
  uiStore.clearSalvageBuffer();
  uiStore.clearStreamArchive();
  persistAIProcessingState(); // 清除持久化状态
};

// 监听激活存档ID的变化
watch(() => characterStore.rootState.当前激活存档, async (newSlotId, oldSlotId) => {
  // 只在「真的从一个存档换到另一个存档」时才重置。
  //
  // 原来的写法是 `if (newSlotId && newSlotId !== oldSlotId)`，注释写的是
  // 「忽略组件首次加载（oldSlotId 为 undefined）」—— 但 oldSlotId 为 undefined 时
  // `newSlotId !== undefined` 恒为 true，首次加载其实照样走了这条分支。
  // 以前 resetPanelState 只清 UI 状态，影响看不出来；现在它会 cancelAllRequests()，
  // 于是「进游戏后第一句话」刚发出去就被当成旧存档残留掐断。
  if (!newSlotId || !oldSlotId || newSlotId === oldSlotId) return;
  console.log(`[主面板] 存档已切换，正在重置面板状态`);
  resetPanelState();
  await initializePanelForSave();
});

// [B-4] 记忆设置广播的处理器要具名：panelBus 是模块单例，
// 匿名函数注册后无法注销，重进游戏一次就多一份监听（泄漏 + 同一次更新执行多遍）。
const handleMemorySettingsUpdated = (settings: unknown) => {
  console.log('[记忆设置] 接收到配置更新事件:', settings);
  if (settings && typeof settings === 'object') {
    const settingsObj = settings as Record<string, unknown>;
    if (typeof settingsObj.shortTermLimit === 'number') {
      maxShortTermMemories.value = settingsObj.shortTermLimit;
      console.log(`[记忆设置] 短期记忆上限已更新为: ${maxShortTermMemories.value}`);
    }
    if (typeof settingsObj.midTermTrigger === 'number') {
      maxMidTermMemories.value = settingsObj.midTermTrigger;
      console.log(`[记忆设置] 中期记忆触发阈值已更新为: ${maxMidTermMemories.value}`);
    }
    if (typeof settingsObj.midTermKeep === 'number') {
      midTermKeepCount.value = settingsObj.midTermKeep;
      console.log(`[记忆设置] 中期记忆保留数量已更新为: ${midTermKeepCount.value}`);
    }
  }
};

// 组件挂载时执行一次性初始化
onMounted(async () => {
  try {
    // 一次性设置
    loadMemorySettings();
    restoreAIProcessingState();
    await initializeSystemConnections();
    nextTick(adjustTextareaHeight);

    // 为初始加载的存档初始化面板
    await initializePanelForSave();

    // [世界运行时] 显式的迁移状态：只读恢复必须让玩家看到，不能只写日志
    try {
      const ext = gameStateStore.systemExtension as any;
      const status = String(ext?.运行时?.migration?.status || '');
      const warned = `runtimeMigrationWarned_${characterStore.rootState.当前激活存档?.存档槽位 || 'default'}`;
      if (status === 'read_only_recovery' && !localStorage.getItem(warned)) {
        localStorage.setItem(warned, '1');
        toast.warning('这份存档来自更新版本的世界运行时，已进入只读恢复：本回合不会写入新账本。');
      } else if (status === 'pending_confirmation') {
        toast.info('存档迁移待确认：世界运行时已就绪，确认后才会开始记账。');
      }
    } catch (error) {
      console.warn('[世界运行时] 迁移状态检查失败（不影响游玩）:', error);
    }

    // 监听来自MemoryCenterPanel的配置更新事件
    panelBus.on('memory-settings-updated', handleMemorySettingsUpdated);

    // 监听来自其他面板的“填充/发送到对话”事件（替代复制提示词）
    chatBus.on('prefill', handleChatPrefill);
    chatBus.on('send', handleChatSend);

    // 监听酒馆助手的生成事件
    if (isTavernEnvFlag) {
      const helper = getTavernHelper();
      if (helper) {
        console.log('[主面板] 注册酒馆事件监听');

      // 使用全局 eventOn 函数监听流式事件
      const eventOn = (window as unknown as Record<string, unknown>).eventOn;
      const iframe_events = (window as unknown as Record<string, unknown>).TavernHelper as Record<string, unknown>;

      // 防止重复注册：只在第一次挂载时注册事件监听器（使用全局标志）
      const listenersRegistered = Boolean(globalWindowState[GLOBAL_EVENT_KEY]);
      if (eventOn && iframe_events && typeof eventOn === 'function' && !listenersRegistered) {
        const events = (iframe_events as unknown as { iframe_events: Record<string, string> }).iframe_events;

        // 创建事件处理函数并保存到全局
        const globalHandlers = globalWindowState[GLOBAL_HANDLERS_KEY] as Record<string, unknown>;

        // 辅助函数：检查 generationId 是否匹配（支持分步生成的 _step1/_step2 后缀）
        const isMatchingGenerationId = (eventId: string): boolean => {
          const currentId = currentGenerationId.value;
          if (!currentId || !eventId) return false;
          // 精确匹配 或 分步生成后缀匹配（eventId 以 currentId 开头，后面是 _step）
          return eventId === currentId || eventId.startsWith(currentId + '_step');
        };

        globalHandlers.onGenerationStarted = (generationId: string) => {
          if (isMatchingGenerationId(generationId)) {
            const currentId = currentGenerationId.value;
            const isStep2 = currentId ? generationId.startsWith(`${currentId}_step2`) : false;
            if (isStep2) return;
            uiStore.setStreamingContent('');
            rawStreamingContent.value = '';
            console.log('[流式输出] GENERATION_STARTED - 已重置状态');
          }
        };

        globalHandlers.onStreamToken = (chunk: string, generationId: string) => {
          if (isMatchingGenerationId(generationId) && useStreaming.value && chunk) {
            const currentId = currentGenerationId.value;
            const isStep2 = currentId ? generationId.startsWith(`${currentId}_step2`) : false;
            if (isStep2) return;
            // 增量追加到原始内容
            rawStreamingContent.value += chunk;
            uiStore.setStreamingContent(rawStreamingContent.value);
          }
        };

        globalHandlers.onGenerationEnded = (generationId: string) => {
          if (isMatchingGenerationId(generationId)) {
            console.log('[流式输出] GENERATION_ENDED 事件触发，清除AI处理状态');
            // 不在这里立即清除，让 sendMessage 的成功路径处理
            // 这里只是确保事件被触发的日志
          }
        };

        // 注册事件监听器
        eventOn(events.GENERATION_STARTED, globalHandlers.onGenerationStarted);
        eventOn(events.STREAM_TOKEN_RECEIVED_INCREMENTALLY, globalHandlers.onStreamToken);
        eventOn(events.GENERATION_ENDED, globalHandlers.onGenerationEnded);

        globalWindowState[GLOBAL_EVENT_KEY] = true;
        console.log('[主面板] 流式事件监听器已注册（全局唯一）');
      } else if (listenersRegistered) {
        console.log('[主面板] ⏭跳过事件监听器注册（全局已注册）');
      }

        console.log('[主面板] 事件监听器注册完成');
      } else {
        console.warn('[主面板] 酒馆助手不可用，事件监听未注册');
      }
    }

  } catch (error) {
    console.error('[主面板] 首次挂载失败:', error);
    // currentNarrative 现在自动显示最新短期记忆
  }
});

// 组件激活时恢复AI处理状态（适用于keep-alive或面板切换）
onActivated(() => {
  console.log('[主面板] 组件激活，恢复AI处理状态');
  restoreAIProcessingState();
});

/**
 * [主动取消] 离开游戏页（keep-alive 没有卸载组件，只有 deactivated）。
 *
 * 玩家已经看不到这段正文了，让它继续流没有任何意义：
 * 既烧 token，又会把内容留在 uiStore 里 —— 回到游戏页 / 换存档时
 * 屏幕上冒出一段「自己长出来」的正文，就是这个原因。
 */
const abortRoundOnLeave = (where: string) => {
  // [B-3] 后台结算不算「玩家不想看的正文」：正文早已落库，这一步只是把本回合的指令落账。
  // 掐掉它等于本回合的数值/物品/人物静默不生效（玩家还看不到任何提示），
  // 也违背「发送时等结算落完」的队列承诺。让它跑完，结算自己会写存档。
  if (!uiStore.isAIProcessing && uiStore.isSettling) {
    diagLog(`[主动取消] ${where}：正文已收尾，后台结算继续跑完`);
    return;
  }
  if (uiStore.isAIProcessing || aiService.inFlightCount > 0) {
    aiService.cancelAllRequests();
    uiStore.bumpCancelEpoch();
    uiStore.setAIProcessing(false);
    uiStore.setSettling(false);
    uiStore.resetStreamingState();
    persistAIProcessingState();
    diagLog(`[主动取消] ${where}：仍在生成，已掐断在飞请求`);
  }
};

onDeactivated(() => {
  abortRoundOnLeave('离开游戏页');
});

// 组件卸载时清理事件监听器（使用全局标志）
onUnmounted(() => {
  console.log('[主面板] 组件卸载，清理事件监听器');

  // [主动取消] 离开主界面就等于「这一回合我不看了」：
  // 还在飞的正文 / 第 2 步 / 后台结算必须真的掐掉。
  // 不掐的话，回调闭包仍然持有 handleStreamChunk，流式内容会继续写进 uiStore，
  // 玩家回到游戏页 / 切到另一个存档，看到的还是那段还在长的正文。
  abortRoundOnLeave('组件卸载');

  chatBus.off('prefill', handleChatPrefill);
  chatBus.off('send', handleChatSend);
  // [B-4] panelBus 是模块单例，注册了就要成对注销
  panelBus.off('memory-settings-updated', handleMemorySettingsUpdated);
  // [B-5] 组件销毁前回收图片预览 URL
  releaseAllImagePreviewUrls();

  if (!isTavernEnvFlag) {
    return;
  }

  // 尝试移除事件监听器
  try {
    const eventOff = (window as unknown as Record<string, unknown>).eventOff;
    const iframe_events = (window as unknown as Record<string, unknown>).TavernHelper as Record<string, unknown>;

    const listenersRegistered = Boolean(globalWindowState[GLOBAL_EVENT_KEY]);
    if (eventOff && iframe_events && typeof eventOff === 'function' && listenersRegistered) {
      const events = (iframe_events as unknown as { iframe_events: Record<string, string> }).iframe_events;
      const globalHandlers = globalWindowState[GLOBAL_HANDLERS_KEY] as Record<string, unknown>;

      if (globalHandlers.onGenerationStarted) {
        eventOff(events.GENERATION_STARTED, globalHandlers.onGenerationStarted);
      }
      if (globalHandlers.onStreamToken) {
        eventOff(events.STREAM_TOKEN_RECEIVED_INCREMENTALLY, globalHandlers.onStreamToken);
      }
      if (globalHandlers.onGenerationEnded) {
        eventOff(events.GENERATION_ENDED, globalHandlers.onGenerationEnded);
      }

      globalWindowState[GLOBAL_EVENT_KEY] = false;
      globalWindowState[GLOBAL_HANDLERS_KEY] = {};
      console.log('[主面板] 事件监听器已清理（全局）');
    }
  } catch (error) {
    console.warn('[主面板] 清理事件监听器失败:', error);
  }
});

// 监听用户滚动，检测是否手动向上滚动
const handleContentScroll = () => {
  if (!contentAreaRef.value) return;
  const el = contentAreaRef.value;
  // 如果距离底部超过 100px，认为用户手动向上滚动了
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  userHasScrolledUp.value = distanceFromBottom > 100;
};

// 监听流式内容变化，自动滚动到底部（可被用户打断）
watch(streamingContent, () => {
  // 如果用户手动向上滚动了，不自动跟随
  if (userHasScrolledUp.value) return;

  if (streamingContent.value && contentAreaRef.value) {
    nextTick(() => {
      contentAreaRef.value!.scrollTop = contentAreaRef.value!.scrollHeight;
    });
  }
});

// 当新的流式传输开始时，重置滚动状态
watch(isAIProcessing, (newVal, oldVal) => {
  if (newVal && !oldVal) {
    // 新的AI处理开始，重置用户滚动状态
    userHasScrolledUp.value = false;
  }
});

// [核心修复] 监听叙事历史变化，自动更新 currentNarrative 为最新一条
//
// 只盯最后一条：原来是对整个 narrativeHistory 做 deep 监听，上千回合的存档里
// 每次历史变动都要深度遍历全部消息（每条还带 stateChanges），这是渲染期的隐形开销。
// 这段逻辑用到的只有末条的 stateChanges，所以把监听目标收窄到末条，语义完全一致。
watch(
  () => {
    const h = gameStateStore.narrativeHistory;
    return h && h.length ? h[h.length - 1] : null;
  },
  (latestNarrative) => {
    if (latestNarrative) {
      // currentNarrative 现在自动显示最新短期记忆

      // 同步更新 uiStore 中的状态变更，确保命令日志可用
      if (latestNarrative.stateChanges) {
        uiStore.setCurrentMessageStateChanges(latestNarrative.stateChanges);
        console.log('[主面板] 已更新指令日志', {
          变更数量: latestNarrative.stateChanges.changes?.length || 0,
          前3条: latestNarrative.stateChanges.changes?.slice(0, 3).map(c => c.key) || []
        });
      } else {
        console.warn('[主面板] 最新叙事没有状态变更记录');
      }
    }
  },
  { deep: true }
);


// 初始化系统连接
const initializeSystemConnections = async () => {
  try {
    console.log('[主面板] 初始化系统连接...');

    console.log('[主面板] 系统连接初始化完成');
  } catch (error) {
    console.error('[主面板] 系统连接初始化失败:', error);
  }
};

// 同步游戏状态
const syncGameState = async () => {
  try {
    const character = characterStore.activeCharacterProfile;
    if (!character) return;

    console.log('[主面板] 游戏状态同步完成');
  } catch (error) {
    console.error('[主面板] 游戏状态同步失败:', error);
  }
};

</script>

<style scoped>
.story {
  /* [B1] 栏宽走设置项；未设置时退回 820px（原固定值） */
  --page-w: var(--narrative-width, 820px);

  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.story-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 1.5rem 2rem 2.5rem;
  /* [本地改造] 正文底色随主题：白昼=纸黄，暗夜=暗色（token 沿全局） */
  background: var(--gm-paper-bg);
}

/* 白昼：纸黄正文 + 纸黄系 token */
/* 白昼：整个正文块（滚动区 + 底部输入区）纯白，与纸黄的周围 UI 区分 */
:root[data-theme='light'] .story {
  background: #ffffff;
}

:root[data-theme='light'] .story-scroll {
  /* 白昼：正文区纯白，纸黄留给周围 UI（顶栏/侧栏/外围底色） */
  background: #ffffff;
  --cc-text: #3d3320;
  --cc-text-2: #5a4d33;
  --cc-text-3: #6e6047;
  /* 白底上的卡片/内嵌块给淡纸黄，保住层次又不显脏 */
  --cc-surface: rgba(248, 244, 232, 0.9);
  --cc-surface-2: rgba(250, 247, 238, 0.95);
  --cc-surface-hover: #fffef8;
  --cc-inset: rgba(240, 234, 216, 0.7);
  --cc-border: rgba(122, 98, 52, 0.2);
  --cc-border-strong: rgba(122, 98, 52, 0.36);
  --cc-divider: rgba(122, 98, 52, 0.13);
  --cc-accent: #8a6d2f;
  --cc-gold: #8a6a1e;
  --cc-seal: #b8322a;
  --cc-seal-text: #fff4ea;
  --cc-danger: #b91c1c;
  --cc-success: #4d7c0f;
  --cc-warning: #9a5b00;
  --cc-watermark: rgba(90, 72, 38, 0.055);
}

/* 暗夜：暗色正文，token 沿全局暗色，仅微调局部 */
:root[data-theme='dark'] .story-scroll {
  background: #141c30;
  --cc-surface: rgba(30, 40, 64, 0.86);
  --cc-surface-2: rgba(30, 40, 64, 0.95);
  --cc-surface-hover: rgba(40, 52, 82, 0.95);
}

.page {
  display: flex;
  flex-direction: column;
  gap: 1.35rem;
  width: 100%;
  max-width: var(--page-w);
  margin: 0 auto;
}

/* ---------- [本地增强] 历史回放 ---------- */
.history-flow {
  display: flex;
  flex-direction: column;
  gap: 1.9rem;
  margin-bottom: 0.75rem;
}

.history-turn {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding-bottom: 1.6rem;
  border-bottom: 1px dashed rgba(128, 128, 128, 0.3);
}

.history-turn:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.history-turn-time {
  font-size: 0.76rem;
  letter-spacing: 0.1em;
  color: var(--cc-text-3, #8a8f98);
  user-select: none;
}

/* 正文生图：插图跟在这一回合正文下面，窄屏不撑破正文列 */
.turn-image {
  margin: 0.35rem 0 0;
  padding: 0;
}

.turn-image img {
  display: block;
  width: 100%;
  max-width: 640px;
  max-height: 420px;
  object-fit: contain;
  border: 1px solid var(--cc-border, rgba(128, 128, 128, 0.3));
  border-radius: 8px;
  background: var(--cc-inset, transparent);
}

.turn-image.is-current {
  margin-top: 0.8rem;
  margin-bottom: 0.8rem;
}

.history-load-more {
  align-self: center;
  padding: 0.42rem 1.1rem;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 128, 0.35);
  background: transparent;
  color: var(--cc-text-3, #8a8f98);
  font-size: 0.82rem;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease;
}

.history-load-more:hover {
  color: var(--cc-text, #e8eaed);
  border-color: var(--cc-accent, #7c8cff);
}

/* ---------- 回合印记 ---------- */
.turn-bar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-height: 32px;
  font-size: 13px;
  color: var(--cc-text-2);
}

.turn-line {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(var(--cc-gold-rgb), 0.35));
}

.turn-line:last-child {
  background: linear-gradient(90deg, rgba(var(--cc-gold-rgb), 0.35), transparent);
}

.turn-time {
  padding: 0 0.4rem;
  letter-spacing: 0.12em;
  font-variant-numeric: tabular-nums;
  color: var(--cc-text);
}

/* 回合时间可点：点了改「这一回合发生的时间」。平时看着就是一行字，hover 才显出可编辑 */
.turn-time-edit {
  background: none;
  border: 1px dashed transparent;
  border-radius: 999px;
  font: inherit;
  font-variant-numeric: tabular-nums;
  letter-spacing: inherit;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}
.turn-time-edit:hover {
  border-color: var(--color-border);
  background-color: var(--color-surface-hover);
}
.turn-time-edit:focus-visible {
  outline: none;
  border-color: var(--cc-accent);
}

.turn-state {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  letter-spacing: 0.15em;
  color: var(--cc-gold);
}

/* 后台结算提示：比「生成中」更轻，不抢正文的视线 */
.turn-state.settle {
  color: var(--cc-text-2);
  font-size: 12px;
  letter-spacing: 0.08em;
  opacity: 0.85;
}

.pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--cc-gold);
  animation: mg-pulse 1.4s ease-in-out infinite;
}

.turn-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  height: 28px;
  padding: 0 0.6rem;
  border: 1px solid var(--cc-border);
  border-radius: 14px;
  background: var(--gm-block);
  color: var(--cc-text-2);
  font-size: 13px;
  letter-spacing: 0.1em;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease;
}

.turn-btn svg {
  color: var(--cc-gold);
}

.turn-btn em {
  font-style: normal;
  font-size: 12px;
  color: var(--cc-text-3);
}

.turn-btn:hover:not(:disabled) {
  color: var(--cc-text);
  border-color: rgba(var(--cc-gold-rgb), 0.55);
}

.turn-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ---------- 回合快照面板 ---------- */
.turn-snap-list {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0.6rem 0 0;
  padding: 0;
  list-style: none;
  max-height: 46vh;
  overflow-y: auto;
}

.turn-snap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--gm-block);
}

/* 最近一档单独挑出来：玩家点「回退」十有八九想撤的就是这一回合 */
.turn-snap:first-child {
  border-color: rgba(var(--cc-gold-rgb), 0.5);
  background: var(--cc-selected-bg);
}

.turn-snap-main {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.turn-snap-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--cc-text);
  font-family: var(--ui-font);
}

.turn-snap-preview {
  font-size: 12px;
  color: var(--cc-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 34ch;
}

.turn-snap-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-top: 0.8rem;
}

/* ---------- 思维链 ---------- */
.thinking {
  border-left: 2px solid color-mix(in srgb, var(--gm-cultivation) 60%, transparent);
  background: var(--gm-block);
}

.thinking-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.55rem 0.85rem;
  border: none;
  background: none;
  color: var(--cc-text-2);
  font-size: 14px;
  letter-spacing: 0.15em;
  text-align: left;
  cursor: pointer;
}

.thinking-head > svg:first-child {
  color: var(--gm-cultivation);
}

.thinking-title {
  flex: 1;
}

.thinking-state {
  font-size: 12px;
  color: var(--cc-text-3);
}

.thinking-state.live {
  color: var(--gm-cultivation);
  animation: mg-pulse 1.6s ease-in-out infinite;
}

.thinking-caret {
  transform: rotate(-90deg);
  transition: transform 0.25s ease;
}

.thinking.open .thinking-caret {
  transform: none;
}

.thinking-body {
  max-height: 320px;
  overflow-y: auto;
  padding: 0 1rem 0.9rem;
  font-size: 14px;
  line-height: 1.8;
  color: var(--cc-text-2);
}

/* ---------- 玩家输入 ---------- */
.intent {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  padding: 0.65rem 0.9rem;
  border-radius: 6px;
  background: var(--gm-block);
}

.intent .gm-seal {
  margin-top: 0.15rem;
}

.intent-text {
  flex: 1;
  margin: 0;
  font-size: 15px;
  line-height: 1.75;
  color: var(--cc-text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

/* ---------- 本回合占位（生成中 / 本回合没拿到正文） ---------- */
.round-placeholder {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.55rem;
  padding: 0.9rem 1rem;
  border: 1px dashed var(--cc-border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  background: var(--gm-block);
}

.round-placeholder.waiting {
  flex-direction: row;
  align-items: center;
  gap: 0.6rem;
}

.round-placeholder .rp-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--cc-text);
}

.round-placeholder .rp-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--cc-text-2);
}

.round-placeholder .rp-preview {
  margin: 0;
  padding: 0.55rem 0.7rem;
  border-left: 2px solid var(--cc-gold, #b8860b);
  background: var(--cc-bg-soft, rgba(255, 255, 255, 0.6));
  border-radius: 4px;
  font-size: 14px;
  line-height: 1.85;
  color: var(--cc-text);
  max-height: 8.5em;
  overflow: hidden;
}

.round-placeholder .rp-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.1rem;
}

.round-placeholder .cc-btn {
  margin-top: 0.1rem;
}

/* ---------- 正文 ---------- */
.prose {
  font-size: var(--narrative-size, 17px);
  line-height: var(--narrative-leading, 2);
  letter-spacing: 0.04em;
  color: var(--cc-text);
}

/* ---------- 正文编辑 ---------- */
.narrative-editor {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.ne-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 0.9rem 1rem;
  border: 1px solid var(--cc-border, rgba(128, 128, 128, 0.35));
  border-radius: 10px;
  background: var(--cc-bg-soft, rgba(255, 255, 255, 0.6));
  color: var(--cc-text);
  font-family: inherit;
  font-size: var(--narrative-size, 17px);
  line-height: var(--narrative-leading, 1.9);
  letter-spacing: 0.04em;
  resize: vertical;
  outline: none;
}

.ne-textarea:focus {
  border-color: var(--cc-gold, #b8860b);
}

.ne-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.ne-hint {
  font-size: 0.78rem;
  opacity: 0.55;
}

/* 编辑的是「上一回合那一条」时的提醒：比普通提示重一档，别让玩家以为改的是本回合 */
.ne-hint-warn {
  opacity: 0.8;
  color: var(--cc-text);
}

.choices {
  margin-top: 0.25rem;
}

.choices-title {
  display: flex;
  align-items: center;
  gap: 1rem;
  margin: 0 0 0.9rem;
  font-family: var(--cc-calligraphy);
  font-size: 22px;
  font-weight: 400;
  letter-spacing: 0.4em;
  color: var(--cc-gold);
}

.choices-title::before,
.choices-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(var(--cc-gold-rgb), 0.45));
}

.choices-title::after {
  background: linear-gradient(90deg, rgba(var(--cc-gold-rgb), 0.45), transparent);
}

.choice-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.6rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.choices.single .choice-list {
  grid-template-columns: 1fr;
}

.choice-list li:last-child:nth-child(odd) {
  grid-column: 1 / -1;
}

.choice {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  width: 100%;
  height: 100%;
  padding: 0.75rem 0.95rem;
  /* 纯白底 + 纯白正文区时，靠描边把卡片轮廓撑出来 */
  border: 1px solid var(--cc-border-strong);
  border-radius: 8px;
  background: var(--gm-plate);
  color: var(--cc-text);
  font-size: 15px;
  line-height: 1.7;
  text-align: left;
  cursor: pointer;
  transition: transform 0.2s ease;
}

/* 点了只轻微上浮做触感，底色与边框一律不变色 */
.choice:hover:not(:disabled) {
  transform: translateY(-1px);
}

.choice:active:not(:disabled) {
  transform: translateY(0);
}

.choice:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.choice-text {
  min-width: 0;
  padding-top: 0.1rem;
  word-break: break-word;
}

/* ---------- 输入区 ---------- */
.composer {
  position: relative;
  flex-shrink: 0;
  padding: 0.5rem 2rem 1rem;
}

.composer-inner {
  max-width: var(--page-w);
  margin: 0 auto;
}

.queue {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.queue-label {
  flex-shrink: 0;
  font-size: 13px;
  letter-spacing: 0.15em;
  color: var(--cc-gold);
}

.queue-list {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 0.35rem;
  min-width: 0;
  max-height: 64px;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}

.queue-list .gm-chip {
  padding-right: 0.25rem;
}

.queue-text {
  max-width: 16em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.queue-x {
  display: inline-flex;
  padding: 2px;
  border: none;
  border-radius: 3px;
  background: none;
  color: var(--cc-text-3);
  cursor: pointer;
}

.queue-x:hover {
  color: var(--cc-danger);
}

.queue-clear {
  flex-shrink: 0;
  border: none;
  background: none;
  color: var(--cc-text-2);
  font-size: 13px;
  cursor: pointer;
}

.queue-clear:hover {
  color: var(--cc-danger);
}

.input-row {
  display: flex;
  align-items: flex-end;
  gap: 0.55rem;
}

.input-row.focused .input-box {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
  box-shadow: 0 0 0 3px rgba(var(--cc-gold-rgb), 0.08);
}

.thinking-control-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  margin-top: 0.45rem;
}

.thinking-control-label {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex-shrink: 0;
  font-size: 13px;
  letter-spacing: 0.12em;
  color: var(--cc-text-2);
}

.thinking-control-label svg {
  color: var(--cc-gold);
}

.thinking-levels {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-inset);
}

.thinking-levels button {
  min-width: 2.6em;
  padding: 0.18rem 0.55rem;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--cc-text-2);
  font-family: inherit;
  font-size: 13px;
  letter-spacing: 0.08em;
  cursor: pointer;
}

.thinking-levels button:hover:not(:disabled) {
  color: var(--cc-text);
}

.thinking-levels button.active {
  color: var(--cc-accent);
  background: var(--cc-surface-hover);
  border-color: rgba(var(--cc-gold-rgb), 0.5);
}

.thinking-levels button:focus-visible {
  outline: 2px solid var(--cc-accent);
  outline-offset: 1px;
}

.thinking-levels button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.thinking-model {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--cc-text-3);
}

.memo {
  position: relative;
  flex-shrink: 0;
}

.memo-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 42px;
  padding: 0 0.7rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--gm-plate);
  color: var(--cc-text-2);
  font-size: 13px;
  letter-spacing: 0.08em;
  cursor: pointer;
}

.memo-btn svg {
  color: var(--cc-gold);
}

.memo-btn em {
  min-width: 1.4em;
  padding: 0 0.3em;
  border-radius: 8px;
  background: rgba(var(--cc-gold-rgb), 0.15);
  color: var(--cc-gold);
  font-size: 12px;
  font-style: normal;
  text-align: center;
}

.memo-btn:hover,
.memo-btn.open {
  color: var(--cc-text);
}

/* 图片附件按钮：沿用记忆键外观，仅补禁用态 */
.image-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.memo-pop {
  position: absolute;
  left: -0.4rem;
  bottom: calc(100% + 0.9rem);
  z-index: 20;
  width: min(560px, 80vw);
  max-height: 60vh;
  overflow-y: auto;
  padding: 0.75rem;
  border: 1px solid var(--cc-shell-border);
  border-radius: 8px;
  background: var(--cc-solid-bg);
  box-shadow: var(--cc-shell-shadow);
}

.memo-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.memo-list li {
  padding: 0.6rem 0.8rem;
  border-radius: 6px;
  background: var(--gm-block);
  font-size: 14px;
  line-height: 1.75;
  color: var(--cc-text-2);
  white-space: pre-wrap;
}

.memo-empty {
  margin: 0;
  padding: 1rem;
  text-align: center;
  font-size: 14px;
  color: var(--cc-text-2);
}

.input-box {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--gm-plate);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  padding: 0.3rem;
}

.thumb {
  position: relative;
  width: 56px;
  height: 56px;
  border-radius: 4px;
  overflow: hidden;
}

.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.thumb button {
  position: absolute;
  top: 2px;
  right: 2px;
  display: inline-flex;
  padding: 2px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  cursor: pointer;
}

.game-input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 42px;
  max-height: 120px;
  padding: 9px 0.75rem;
  border: none;
  background: transparent;
  color: var(--cc-text);
  font-family: inherit;
  font-size: 15.2px;
  line-height: 1.5;
  resize: none;
  overflow-y: hidden;
}

.game-input::placeholder {
  color: var(--cc-text-3);
  letter-spacing: 0.1em;
}

.game-input:focus,
.game-input:focus-visible {
  outline: none;
}

.send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  height: 42px;
  padding: 0 0.95rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.38);
  border-radius: 6px;
  background: var(--gm-plate);
  color: var(--cc-text-2);
  font-family: var(--cc-calligraphy);
  font-size: 18px;
  letter-spacing: 0.16em;
  cursor: pointer;
  transition: border-color 0.2s ease, opacity 0.2s ease;
}

/* 落笔键：只留一个 ，不换底色 */
.send-check {
  font-size: 17px;
  line-height: 1;
  letter-spacing: 0;
}

/* 排队发送：正文已就绪、指令还在结算，此时按下会等结算完再发 */
.send.queued {
  border-color: rgba(var(--cc-gold-rgb), 0.7);
  color: var(--cc-gold, #b8860b);
}

.send:hover:not(:disabled) {
  border-color: rgba(var(--cc-gold-rgb), 0.75);
}

.send.stop {
  border-color: color-mix(in srgb, var(--cc-seal) 55%, var(--cc-border));
  color: var(--cc-seal);
  cursor: pointer;
}

.send.stop:hover {
  border-color: var(--cc-seal);
}

/* 独立停止键：发送键已变成「排队发送」时才出现，跟发送键并排但更窄 */
.send.stop-extra {
  width: 38px;
  padding: 0;
  margin-right: -2px;
  border-color: color-mix(in srgb, var(--cc-seal) 45%, var(--cc-border));
  color: var(--cc-seal);
  opacity: 0.85;
}

.send.stop-extra:hover {
  opacity: 1;
  border-color: var(--cc-seal);
}

.send:disabled {
  border-color: var(--cc-border);
  color: var(--cc-text-3);
  cursor: not-allowed;
}

/* 不可发送时只压淡，不要灰度——否则 会糊成一个灰块 */
.send:disabled .send-check {
  opacity: 0.55;
}

.quick-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 0.5rem;
}

.time-custom {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
}

.time-custom .cc-input {
  width: 90px;
}

@keyframes mg-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

/* ---------- 响应式 ---------- */
@media (max-width: 1024px) {
  .story-scroll {
    padding: 1.25rem 1.25rem 2rem;
  }

  .composer {
    padding: 0.5rem 1.25rem 0.9rem;
  }
}

@media (max-width: 768px) {
  .turn-btn span {
    display: none;
  }

  .choice-list {
    grid-template-columns: 1fr;
  }

  .memo-btn span {
    display: none;
  }

  .send {
    padding: 0 0.7rem;
    letter-spacing: 0.08em;
  }

  .thinking-model {
    display: none;
  }
}

@media (max-width: 480px) {
  .story-scroll {
    padding: 0.9rem 0.8rem 1.5rem;
  }

  .composer {
    padding: 0.4rem 0.6rem 0.7rem;
  }

  .prose {
    font-size: 16px;
    line-height: 1.9;
  }
}
</style>
