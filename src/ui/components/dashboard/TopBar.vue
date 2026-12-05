<template>
  <header class="top-bar">
    <!-- [融合改造] 顶栏恢复三段式：左侧「印章 + 世界/角色身份」，中间「地点·灵气·时辰」卷轴，右侧工具 -->
    <div class="fx-brand">
      <span class="fx-seal" aria-hidden="true"><i>幻</i><i>界</i></span>
      <span class="fx-brand-text">
        <span class="fx-brand-title">幻界</span>        <span class="fx-brand-sub">
          <span class="fx-brand-name">{{ characterName || $t('无名散修') }}</span>
          <span class="fx-brand-sep" aria-hidden="true">·</span>
          <span class="fx-brand-realm">{{ characterRealm }}</span>
        </span>
      </span>
    </div>

    <div class="tb-center">
      <div class="tb-scroll">
        <span class="tb-item tb-place" :title="currentLocation">
          <MapPin :size="15" />
          <span class="tb-text tb-place-full">{{ currentLocation }}</span>
          <span class="tb-text tb-place-short">{{ locationTail }}</span>
        </span>

        <template v-if="spiritDensity > 0">
          <i class="tb-dot" aria-hidden="true"></i>
          <span class="tb-item tb-spirit" :class="spiritDensityClass" :title="spiritDensityTooltip">
            <span class="tb-spirit-label">{{ t('灵气') }}</span>
            <span class="beads" aria-hidden="true">
              <i v-for="n in 5" :key="n" :class="{ on: spiritDensity >= n * 20 - 10 }"></i>
            </span>
            <span class="tb-spirit-val">{{ spiritDensity }}</span>
            <span class="tb-spirit-word">{{ spiritWord }}</span>
          </span>
        </template>

        <i class="tb-dot" aria-hidden="true"></i>
        <button
          type="button"
          class="tb-item tb-time tb-time-edit"
          :title="t('点击调整世界时间')"
          @click="openTimeEditor"
        >
          <Clock :size="14" />
          <span class="tb-text">{{ gameTime }}</span>
        </button>

        <template v-if="scenePhase">
          <i class="tb-dot" aria-hidden="true"></i>
          <span class="tb-item tb-phase" :class="`phase-${scenePhaseTone}`" :title="t('当前环节')">
            <Swords :size="14" />
            <span class="tb-text">{{ scenePhase }}</span>
          </span>
        </template>
      </div>
    </div>

    <div class="tb-right">
      <button
        type="button"
        class="tb-btn"
        :title="themeTitle"
        :aria-label="themeTitle"
        @click="toggleTheme"
      >
        <Sun v-if="preference === 'light'" :size="16" />
        <Mountain v-else-if="preference === 'xianxia'" :size="16" />
        <Moon v-else :size="16" />
      </button>
      <button
        type="button"
        class="tb-btn"
        :title="isFullscreen ? t('退出全屏') : t('全屏')"
        :aria-label="isFullscreen ? t('退出全屏') : t('全屏')"
        @click="toggleFullscreen"
      >
        <Minimize v-if="isFullscreen" :size="16" />
        <Maximize v-else :size="16" />
      </button>

      <!-- [本地增强] 回合 AI 步骤追踪：单行显示当前调用的模型与步骤，点击展开本回合步骤清单 -->
      <div v-if="stepStore.visible && stepStore.steps.length" class="tb-ai" :class="{ open: aiOpen }">
        <button
          type="button"
          class="tb-ai-pill"
          :title="aiOpen ? '收起步骤清单' : '查看本回合步骤与用时'"
          @click="aiOpen = !aiOpen"
        >
          <Loader2 v-if="stepStore.currentStep" :size="13" class="cc-spin" />
          <Check v-else :size="13" />
          <span class="tb-ai-text">
            {{ stepStore.currentStep
              ? `${stepStore.currentStep.model} · ${stepStore.currentStep.label}`
              : '本回合步骤完成' }}
          </span>
          <span class="tb-ai-total">{{ totalElapsed }}</span>
        </button>
        <div v-if="aiOpen" class="tb-ai-pop" role="list" :aria-label="$t('本回合步骤')">
          <template v-for="s in stepStore.steps" :key="s.id">
            <div class="tb-ai-row" role="listitem">
              <span class="tb-ai-ico">
                <Loader2 v-if="s.end === null" :size="12" class="cc-spin" />
                <Check v-else-if="!s.failed" :size="12" />
                <X v-else :size="12" />
              </span>
              <span class="tb-ai-model">{{ s.model }}</span>
              <span class="tb-ai-label">{{ s.label }}</span>
              <span class="tb-ai-time" :class="{ failed: s.failed }" :title="s.note || ''">
                {{ s.end === null ? `${((now - s.start) / 1000).toFixed(1)}s` : s.failed ? '失败' : `${((s.end - s.start) / 1000).toFixed(1)}s` }}
              </span>
            </div>
            <div v-if="s.note" class="tb-ai-note">{{ s.note }}</div>
          </template>
          <div class="tb-ai-row tb-ai-total-row">
            <span class="tb-ai-total-label">总耗时</span>
            <span class="tb-ai-time tb-ai-total-time">{{ totalElapsed }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 世界时间调整：只改 元数据.时间（世界当前时间），不追溯已经写下的回合 -->
    <GameTimeEditor
      :open="timeEditorOpen"
      :time="gameStateStore.gameTime"
      :title="t('调整世界时间')"
      :hint="t('这里改的是「世界当前时间」。已写下的回合正文不会跟着变——要改某一回合的时间，请点正文上方那行时间。')"
      @close="timeEditorOpen = false"
      @confirm="applyWorldTime"
    />
  </header>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { Maximize, Minimize, MapPin,  Clock, Sun, Moon, Mountain, Loader2, Check, X, Swords } from 'lucide-vue-next'
import { useGameStateStore } from '@/app/stores/gameStateStore'
import { useAiStepStore } from '@/app/stores/aiStepStore'
import { formatRealmWithStage } from '@/engine/rules/technique/realmUtils'
import { useI18n } from '@/ui/i18n'
import { useTheme } from '@/app/composables/useTheme'
import { getFullscreenElement, requestFullscreen, exitFullscreen, explainFullscreenError } from '@/platform/native/fullscreen'
import { formatGameTimeLabel } from '@/engine/rules/world/gameClock'
import { toast } from '@/shared/utils/toast'
import GameTimeEditor from '@/ui/components/common/GameTimeEditor.vue'
import type { GameTime } from '@/schema/game'

const { t } = useI18n()
// 三档界面模式循环：简洁 → 日常 → 黑夜，图标表示当前模式，提示语说下一次切到哪
const { preference, toggleTheme } = useTheme()
const themeTitle = computed(() => {
  const next = preference.value === 'light' ? '日常' : preference.value === 'xianxia' ? '黑夜' : '简洁'
  return t(`切换到${next}`)
})

// [本地增强] 回合 AI 步骤追踪：running 时需要每秒刷新计时
const stepStore = useAiStepStore()
const aiOpen = ref(false)
const now = ref(Date.now())
let stepTicker: ReturnType<typeof setInterval> | null = null

/** 本回合总耗时：第一个步骤开始 →（全部结束 ? 最后一个结束 : 当前时刻） */
const totalElapsed = computed(() => {
  const steps = stepStore?.steps ?? []
  if (!steps.length) return ''
  const start = steps[0].start
  const end = stepStore.allDone
    ? Math.max(...steps.map((s) => s.end ?? 0))
    : now.value
  return `${((end - start) / 1000).toFixed(1)}s`
})

onMounted(() => {
  stepTicker = setInterval(() => { now.value = Date.now() }, 500)
})

onBeforeUnmount(() => {
  if (stepTicker) clearInterval(stepTicker)
})

// 使用 gameStateStore 获取数据
const gameStateStore = useGameStateStore()
const isFullscreen = ref(false)

const characterName = computed(() => {
  try {
    return gameStateStore.character?.名字 || ''
  } catch (e) {
    console.error('[TopBar] Error getting characterName:', e)
    return ''
  }
})

const characterRealm = computed(() => {
  try {
    return formatRealmWithStage(gameStateStore.attributes?.境界)
  } catch (e) {
    console.error('[TopBar] Error getting characterRealm:', e)
    return t('凡人')
  }
})

const currentLocation = computed(() => {
  try {
    return gameStateStore.location?.描述 || t('初始地')
  } catch (e) {
    console.error('[TopBar] Error getting currentLocation:', e)
    return t('初始地')
  }
})

/** 路径末级，如「赤煌洲·青云山·落霞镇」→「落霞镇」 */
const locationTail = computed(() => {
  const parts = currentLocation.value.split(/\s*[·・•]\s*/).map((s) => s.trim()).filter(Boolean)
  return parts[parts.length - 1] || currentLocation.value
})

const spiritDensity = computed(() => {
  try {
    return gameStateStore.location?.灵气浓度 || 0
  } catch {
    return 0
  }
})

/**
 * 当前环节。场景真的转换时由模型改 `角色.当前环节`，这里只负责显示。
 * 「平时」不显示：状态栏常驻一个「平时」标签没有信息量，还占位置。
 */
const scenePhase = computed(() => {
  const raw = gameStateStore.scenePhase
  return raw && raw !== '平时' ? raw : ''
})

/** 战斗/潜行/疗伤这类要一眼看见的环节给个醒目的色 */
const scenePhaseTone = computed(() => {
  const phase = scenePhase.value
  if (phase === '战斗') return 'danger'
  if (phase === '潜行') return 'stealth'
  if (phase === '疗伤') return 'warn'
  return 'calm'
})

// 档位按「修仙世界 30 = 常蕴」重排（旧口径以 50 为中点，已作废）
const spiritDensityClass = computed(() => {
  const density = spiritDensity.value
  if (density >= 80) return 'density-very-high'
  if (density >= 60) return 'density-high'
  if (density >= 45) return 'density-medium'
  if (density >= 30) return 'density-normal'
  if (density >= 10) return 'density-low'
  return 'density-very-low'
})

const spiritWord = computed(() => {
  const density = spiritDensity.value
  if (density >= 80) return t('极盛')
  if (density >= 60) return t('浓郁')
  if (density >= 45) return t('充沛')
  if (density >= 30) return t('常蕴')
  if (density >= 10) return t('稀薄')
  return t('枯竭')
})

const spiritDensityTooltip = computed(() => {
  const density = spiritDensity.value
  if (density >= 80) return t('灵气极盛 - 洞天福地，修炼事半功倍')
  if (density >= 60) return t('灵气浓郁 - 灵脉主脉，长老洞府')
  if (density >= 45) return t('灵气充沛 - 灵脉支流，宗门弟子待遇')
  if (density >= 30) return t('灵气常蕴 - 修仙世界常态，基准速度')
  if (density >= 10) return t('灵气稀薄 - 修得极慢')
  return t('灵气枯竭 - 几乎无法修炼')
})

const gameTime = computed(() => {
  const fallback = `1${t('月')}1${t('日')} 00:00`
  try {
    // 显示口径统一在 utils/gameClock：顶栏与回合印记以前各拼一遍，时间一被手动调整
    // 就有一处对不上（还会出现 22:90 这种越界值直接上屏）。
    // 纪年不再带「仙道」前缀，只留「1000年2月3日 09:00」。
    return (
      formatGameTimeLabel(gameStateStore.gameTime, {
        年: t('年'),
        月: t('月'),
        日: t('日'),
      }) || fallback
    )
  } catch (e) {
    console.error('[TopBar] Error getting gameTime:', e)
    return fallback
  }
})

/** 时间调整弹窗 */
const timeEditorOpen = ref(false)

const openTimeEditor = () => {
  if (!gameStateStore.gameTime) {
    toast.info(t('还没有开局时间，先走一回合再调整'))
    return
  }
  timeEditorOpen.value = true
}

/**
 * 改「世界当前时间」。
 *
 * 只写 元数据.时间，不动已经写下的回合正文 —— 想改某一回合的时间，
 * 点正文上方那行时间（那里会连带改正文前缀与记忆前缀）。
 */
const applyWorldTime = async (next: GameTime) => {
  gameStateStore.updateState('gameTime', next)
  timeEditorOpen.value = false
  try {
    // saveGame() 失败时返回 false 而不抛异常，只看 catch 会把失败当成功
    if (!(await gameStateStore.saveGame())) throw new Error('存档写入返回失败')
    toast.success(`${t('时间已调整为')} ${formatGameTimeLabel(next)}`)
  } catch (e) {
    console.error('[时间调整] 存档写入失败:', e)
    toast.error(t('时间已改，但写存档失败，建议手动存一次档'))
  }
}

const toggleFullscreen = () => {
  if (!getFullscreenElement()) {
    requestFullscreen(document.documentElement as any).catch(err => {
      console.error(explainFullscreenError(err))
    })
  } else {
    exitFullscreen().catch(err => {
      console.error(explainFullscreenError(err))
    })
  }
}

const handleFullscreenChange = () => {
  isFullscreen.value = !!getFullscreenElement()
}

onMounted(() => {
  document.addEventListener('fullscreenchange', handleFullscreenChange)
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  document.removeEventListener('webkitfullscreenchange', handleFullscreenChange)
})
</script>

<style scoped>
.top-bar {
  position: relative;
  z-index: 30;
  display: grid;
  /* 左列占位空，中间放地点/世界卷轴，右侧贴按钮 —— 保证卷轴始终水平居中 */
  grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, 1fr);
  align-items: center;
  gap: 1rem;
  height: 56px;
  padding: 0 1rem 0 1.25rem;
  background: var(--gm-bar);
  border-bottom: 1px solid var(--gm-rail-line);
}

/* 天头金线：一条渐隐的细线压在顶栏下沿，替代原来的整块描边 */
.top-bar::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 1px;
  background: var(--fx-rule);
  opacity: 0.6;
  pointer-events: none;
}

/* ---------- 融合品牌区 ---------- */
.fx-brand {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-width: 0;
}

.fx-seal {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  gap: 1px;
  border-radius: 3px;
  background: var(--fx-brand);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14) inset, 0 2px 8px -3px rgba(var(--fx-brand-rgb), 0.9);
  color: #fbeee0;
  font-family: var(--cc-calligraphy);
  font-size: 11px;
  line-height: 1;
  letter-spacing: 0;
}

.fx-seal i {
  font-style: normal;
  display: block;
  transform: scaleY(0.94);
}

.fx-brand-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 3px;
}

.fx-brand-title {
  font-family: var(--cc-calligraphy);
  font-size: 17px;
  line-height: 1;
  letter-spacing: 0.1em;
  color: var(--cc-text);
  white-space: nowrap;
}

.fx-brand-sub {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 11px;
  line-height: 1;
  color: var(--cc-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fx-brand-name {
  color: var(--cc-text-2);
}

.fx-brand-realm {
  color: var(--cc-gold);
}

.fx-brand-sep {
  opacity: 0.5;
}

/* 窄屏只留印章，避免和卷轴抢位置 */
@media (max-width: 900px) {
  .fx-brand-text {
    display: none;
  }
}

/* ---------- 左 ---------- */
.tb-left {
  display: flex;
  align-items: center;
  gap: 1rem;
  min-width: 0;
}

.tb-logo {
  margin: 0;
  flex-shrink: 0;
  font-family: var(--cc-calligraphy);
  font-size: 30px;
  font-weight: 400;
  line-height: 1;
  letter-spacing: 0.06em;
  color: var(--cc-text);
}

.logo-xian {
  background: linear-gradient(170deg, #d0fff0 0%, #73d6c7 45%, #78a8ee 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

:root[data-theme='light'] .logo-xian {
  background-image: linear-gradient(170deg, #1d696d 0%, #2f9d93 55%, #416ca5 100%);
}

.tb-name {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  padding: 0.3rem 0.8rem 0.3rem 0.35rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--gm-block);
  color: var(--cc-text);
  cursor: pointer;
  transition: border-color 0.2s ease;
}

.tb-name:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.5);
}

.tb-name .gm-seal {
  font-size: 15px;
}

.tb-name-text {
  font-size: 15px;
  letter-spacing: 0.15em;
  white-space: nowrap;
}

.tb-realm {
  padding-left: 0.55rem;
  border-left: 1px solid var(--gm-line);
  font-size: 13px;
  letter-spacing: 0.1em;
  color: var(--cc-gold);
  white-space: nowrap;
}

/* ---------- 中：卷轴签 ---------- */
.tb-center {
  grid-column: 2;
  display: flex;
  justify-content: center;
  min-width: 0;
  max-width: 100%;
}

.tb-scroll {
  position: relative;
  display: flex;
  align-items: center;
  gap: 1.3rem;
  min-width: 0;
  max-width: 100%;
  height: 36px;
  padding: 0 2.3rem;
  border-top: 1px solid rgba(var(--cc-gold-rgb), 0.3);
  border-bottom: 1px solid rgba(var(--cc-gold-rgb), 0.3);
  background: var(--gm-plate);
  font-size: 14px;
  color: var(--cc-text-2);
  white-space: nowrap;
}

/* 两端轴头 */
.tb-scroll::before,
.tb-scroll::after {
  content: '';
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 5px;
  border-radius: 2px;
  background: linear-gradient(180deg, rgba(var(--cc-gold-rgb), 0.75), rgba(var(--cc-gold-rgb), 0.3));
}

.tb-scroll::before {
  left: -2px;
}

.tb-scroll::after {
  right: -2px;
}

.tb-item {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}

.tb-item svg {
  flex-shrink: 0;
  color: var(--cc-gold);
}

.tb-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tb-place {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--cc-text);
  letter-spacing: 0.1em;
}

.tb-place .tb-text {
  max-width: 26em;
}

.tb-place-short {
  display: none;
}

.tb-dot {
  width: 4px;
  height: 4px;
  flex-shrink: 0;
  background: rgba(var(--cc-gold-rgb), 0.6);
  transform: rotate(45deg);
}

.tb-time {
  font-variant-numeric: tabular-nums;
}

/* 时间可点：点击打开「调整世界时间」。平时不抢眼，hover 才显出可编辑 */
.tb-time-edit {
  background: none;
  border: 1px dashed transparent;
  border-radius: 999px;
  padding: 0.1rem 0.4rem;
  font: inherit;
  color: inherit;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}
.tb-time-edit:hover {
  border-color: var(--color-border);
  background-color: var(--color-surface-hover);
}
.tb-time-edit:focus-visible {
  outline: none;
  border-color: var(--cc-accent);
}

/* 灵气：五颗玉珠 */
.tb-spirit {
  --density: var(--gm-mp);
  gap: 0.5rem;
  cursor: help;
}

.tb-spirit-label {
  letter-spacing: 0.15em;
}

.beads {
  display: inline-flex;
  gap: 3px;
}

.beads i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--density) 55%, transparent);
}

.beads i.on {
  background: radial-gradient(circle at 35% 30%, #fff 0%, var(--density) 55%);
  box-shadow: 0 0 6px color-mix(in srgb, var(--density) 70%, transparent);
}

.tb-spirit-val {
  font-variant-numeric: tabular-nums;
  color: var(--cc-text);
}

.tb-spirit-word {
  color: var(--density);
}

.density-very-high { --density: var(--gm-sense); }
.density-high { --density: var(--gm-life); }
.density-medium { --density: var(--gm-mp); }
.density-normal { --density: var(--gm-cultivation); }
.density-low { --density: var(--cc-text-2); }
.density-very-low { --density: var(--cc-text-3); }

/* ---------- 当前环节（场景标签） ---------- */
.tb-phase {
  gap: 0.35rem;
  padding: 0.05rem 0.45rem;
  border-radius: 999px;
  border: 1px solid currentColor;
  font-weight: 600;
  letter-spacing: 0.06em;
  animation: tb-phase-in 0.24s ease-out;
}
.tb-phase.phase-danger { color: var(--color-error, #c0392b); background: color-mix(in srgb, currentColor 12%, transparent); }
.tb-phase.phase-stealth { color: #6b5aa6; background: color-mix(in srgb, currentColor 12%, transparent); }
.tb-phase.phase-warn { color: #b8860b; background: color-mix(in srgb, currentColor 12%, transparent); }
.tb-phase.phase-calm { color: var(--cc-text-2); background: color-mix(in srgb, currentColor 10%, transparent); }

@keyframes tb-phase-in {
  from { opacity: 0; transform: translateY(-2px); }
  to { opacity: 1; transform: none; }
}

/* ---------- 右 ---------- */
.tb-right {
  grid-column: 3;
  justify-self: end;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  min-width: 0;
  gap: 0.45rem;
}

.tb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--gm-plate);
  color: var(--cc-text-2);
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease;
}

.tb-btn:hover {
  color: var(--cc-gold);
  border-color: rgba(var(--cc-gold-rgb), 0.55);
}

/* ---------- [本地增强] 回合 AI 步骤追踪 ---------- */
.tb-ai {
  position: relative;
  margin-right: 0.35rem;
}

.tb-ai-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  max-width: 240px;
  height: 30px;
  padding: 0 0.65rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: var(--gm-plate);
  color: var(--cc-text-2);
  font-size: 12.5px;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease;
}

.tb-ai-pill:hover {
  color: var(--cc-text);
  border-color: rgba(var(--cc-gold-rgb), 0.5);
}

.tb-ai-pill svg {
  flex-shrink: 0;
  color: var(--cc-gold);
}

.tb-ai.open .tb-ai-pill {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
  color: var(--cc-text);
}

.tb-ai-text {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 单行右侧的本回合总耗时 */
.tb-ai-total {
  flex-shrink: 0;
  padding-left: 0.5rem;
  border-left: 1px solid var(--gm-line);
  font-variant-numeric: tabular-nums;
  color: var(--cc-gold);
}

.tb-ai-pop {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 50;
  min-width: 240px;
  padding: 0.4rem 0.15rem;
  border: 1px solid var(--cc-border-strong);
  border-radius: 8px;
  background: var(--cc-solid-bg);
  box-shadow: 0 12px 28px -12px rgba(0, 0, 0, 0.55);
}

.tb-ai-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.6rem;
  font-size: 12.5px;
}

/* 失败原因（如「超时 15000ms」）：挂在对应步骤下面一行，别挤在同一行的窄格里 */
.tb-ai-note {
  padding: 0 0.6rem 0.28rem 2.05rem;
  font-size: 11.5px;
  line-height: 1.35;
  opacity: 0.75;
  word-break: break-all;
}

.tb-ai-ico {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--cc-gold);
}

.tb-ai-ico .failed,
.tb-ai-time.failed {
  color: var(--cc-danger);
}

.tb-ai-model {
  flex-shrink: 0;
  padding: 0 0.35rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.4);
  border-radius: 4px;
  color: var(--cc-gold);
  font-size: 11.5px;
  line-height: 1.6;
}

.tb-ai-label {
  flex: 1;
  min-width: 0;
  color: var(--cc-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tb-ai-time {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  color: var(--cc-text-3);
}

/* 下拉底部：本回合总耗时 */
.tb-ai-total-row {
  margin-top: 0.25rem;
  padding-top: 0.4rem;
  border-top: 1px solid var(--gm-line);
}

.tb-ai-total-label {
  flex: 1;
  color: var(--cc-text-2);
  letter-spacing: 0.08em;
}

.tb-ai-total-time {
  color: var(--cc-gold);
  font-weight: 600;
}

/* ---------- 窄屏 ---------- */
@media (max-width: 1280px) {
  .tb-realm {
    display: none;
  }

  .tb-place .tb-text {
    max-width: 12em;
  }
}

@media (max-width: 1024px) {
  .tb-spirit-word,
  .tb-spirit-label {
    display: none;
  }
}

@media (max-width: 768px) {
  /* 窄窗保持单行：地点/世界卷轴居中，按钮贴右，不再让按钮单独占一行留出大片空白 */
  .top-bar {
    height: auto;
    min-height: 0;
    padding: 0.3rem 0.6rem;
    gap: 0.5rem;
  }

  .tb-right {
    gap: 0.3rem;
  }

  .tb-btn {
    width: 28px;
    height: 28px;
  }

  .tb-center {
    min-width: 0;
  }

  .tb-scroll {
    width: auto;
    max-width: 100%;
    justify-content: center;
    gap: 0.55rem;
    height: 30px;
    padding: 0 0.85rem;
    font-size: 13px;
  }

  .tb-place-full {
    display: none;
  }

  .tb-place-short {
    display: inline;
  }

  .tb-place .tb-text {
    max-width: 9em;
  }

  .tb-time {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 68%;
  }

  .tb-time .tb-text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

@media (max-width: 480px) {
  .tb-spirit,
  .tb-spirit + .tb-dot,
  .tb-time svg {
    display: none;
  }
}
</style>
