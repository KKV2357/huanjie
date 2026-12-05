<template>
  <div class="spirit-root-selection-container">
    <div v-if="store.isLoading" class="cc-state">{{ $t('天地玄黄，探查灵根...') }}</div>
    <div v-else-if="store.error" class="cc-state error">{{ $t('天机混沌：') }}{{ store.error }}</div>

    <div v-else class="cc-split cc-split--realm">
      <!-- 修为境界：先选境界，再选阶段，两个下拉框 -->
      <section class="realm-picker" aria-labelledby="realmPickerTitle">
        <div class="realm-head">
          <h3 id="realmPickerTitle" class="realm-title">{{ $t('当前修为') }}</h3>
          <span class="realm-summary">
            {{ store.selectedRealm.label }}
            <em>· {{ store.realmCost === 0 ? $t('不耗点数') : `-${store.realmCost} ${$t('点')}` }}</em>
          </span>
        </div>
        <div class="realm-selects">
          <select
            v-model="selectedRealmName"
            class="cc-input realm-select"
            :disabled="realmLocked"
            :aria-label="$t('选择境界')"
            @change="onRealmChange"
          >
            <option v-for="r in realmNames" :key="r" :value="r">{{ r }}</option>
          </select>
          <select
            v-model="selectedStage"
            class="cc-input realm-select"
            :disabled="selectedRealmName === '凡人'"
            :aria-label="$t('选择阶段')"
            @change="onStageChange"
          >
            <option v-for="s in stageOptions" :key="s" :value="s">{{ s }}</option>
          </select>
        </div>
        <p v-if="mortalLocked" class="realm-hint mortal-hint">{{ $t('五行皆不足十点，无灵根，固定为凡人，无法选择其他境界。') }}</p>
        <p v-else-if="ageTooYoung" class="realm-hint mortal-hint">
          {{ $t('六岁前肉窍未固、经脉未开，引气入体会伤了根基 —— 此年纪只能以凡人之身开局，六岁后方可引气入体。') }}
        </p>
        <p class="realm-hint">{{ $t('修为越高，开局起点越强，消耗的天赋点也越多。点数不足 0 时无法开局。') }}</p>
        <!-- 寿元：主角底子固定按满值 150 给，所以这一行就是该境界的理论上限 -->
        <p class="realm-lifespan">
          {{ $t('此境寿元上限') }}
          <b>{{ realmLifespan }}</b>
          {{ $t('岁') }}
          <em v-if="ageTooOld">{{ $t('· 当前年龄已超出，开局会寿元耗尽，请把年龄改小') }}</em>
        </p>
      </section>

      <!-- 五行点数分配 -->
      <div class="cc-panel point-allocator">
        <div class="pa-head">
          <h3 class="pa-title">{{ $t('五行灵根') }}</h3>
          <span class="pa-summary">
            {{ $t('总点数') }} {{ totalPoints }} / {{ maxRootPoints }}
            <em>· {{ $t('消耗') }} {{ pointsCost }}</em>
          </span>
        </div>

        <div class="pa-progress" :class="{ full: totalPoints >= maxRootPoints }">
          <div class="pa-progress-fill" :style="{ width: progressPct + '%' }"></div>
        </div>

        <div v-for="el in ELEMENT_ORDER" :key="el" class="pa-row">
          <span class="pa-el-chip" :style="{ '--element': ELEMENT_META[el].color }">{{ el }}</span>
          <div class="pa-stepper">
            <button type="button" class="pa-btn" :disabled="points[el] <= 0" @click="adjust(el, -10)">-10</button>
            <button type="button" class="pa-btn" :disabled="points[el] <= 0" @click="adjust(el, -1)">−</button>
            <span class="pa-value">{{ points[el] }}</span>
            <button type="button" class="pa-btn" :disabled="points[el] >= 100 || budgetFull" @click="adjust(el, 1)">＋</button>
            <button type="button" class="pa-btn" :disabled="points[el] >= 90 || budgetFull" @click="adjust(el, 10)">+10</button>
          </div>
          <span class="pa-status" :class="statusClass(el)">{{ statusText(el) }}</span>
          <span class="pa-speed" :class="{ muted: points[el] < 10 }">
            {{ points[el] >= 10 ? elementSpeed(el) + 'x' : '不可修' }}
          </span>
        </div>

        <div class="pa-actions">
          <button type="button" class="pa-action" @click="randomize">{{ $t('随机生成') }}</button>
          <button type="button" class="pa-action ghost" @click="clearAll">{{ $t('清零') }}</button>
        </div>

        <p class="realm-hint">{{ $t('五项合计最多 100 点，每 1 点消耗 1 点天道点。能否修仙只看单项：有一项 ≥10 才能引气入体。速度按所修功法对应的元素点数算，10 点 1.0x，每多十点 +0.1x。') }}</p>
      </div>

      <!-- 右侧：灵根评级详情 -->
      <div class="cc-panel cc-detail">
        <div class="pa-bodies">
          <span class="pa-body-chip" :style="{ borderColor: gradeMeta.color, color: gradeMeta.color }">
            {{ grade }}
          </span>
          <span v-if="mainElement" class="pa-body-sub">
            {{ $t('主元素') }} {{ mainElement }}{{ points[mainElement] }} {{ $t('点') }}
          </span>
        </div>

        <div class="cc-detail-body">
          <p>{{ rootDescription }}</p>
        </div>
        <div v-if="practice.length" class="root-elements">
          <span class="ce-hint">{{ $t('可修功法') }}</span>
          <span
            v-for="el in practice"
            :key="el"
            class="element-chip"
            :style="{ '--element': ELEMENT_META[el].color }"
          >{{ el }}</span>
        </div>
        <div v-else class="pa-body-none">{{ $t('无一项满十，无法引气入体') }}</div>
        <div class="cc-stat-row">
          <span class="cc-stat">{{ $t('峰值速度') }} <strong>{{ maxSpeed ? maxSpeed.toFixed(1) + 'x' : '—' }}</strong></span>
          <span class="cc-stat">{{ $t('评级') }} <strong>{{ grade }}</strong></span>
          <span class="cc-stat">{{ $t('可修系') }} <strong>{{ practice.length }}</strong></span>
          <span class="cc-stat">{{ $t('天道点') }} <strong>{{ pointsCost }}</strong></span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore'
import { toast } from '@/shared/utils/toast'
import { REALM_DEFINITIONS } from '@/shared/data/realms'
import { findRealmOption } from '@/shared/data/realmOptions'
import { canSenseQiAt, MIN_QI_SENSE_AGE } from '@/shared/constants/cultivationRequirement'
import { MORTAL_LIFESPAN_MAX, lifespanBonusOf } from '@/shared/constants/lifespan'
import {
  ELEMENT_ORDER,
  ELEMENT_META,
  zeroPoints,
  clampPoints,
  sumElementPoints,
  practiceElements,
  spiritRootGrade,
  spiritRootGradeMeta,
  maxElementPoints,
  elementCultivationSpeed,
  spiritRootPointsCost,
  pointsToSpiritRoot,
  randomElementPoints,
  exceedsRootBudget,
  MAX_ROOT_TOTAL_POINTS,
  type ElementKey,
  type ElementPoints,
  type SpiritRootGrade,
} from '@/shared/data/spiritRoots'
const store = useCharacterCreationStore()

// 当前五行点数（本地编辑副本，改动即写回 store）
const points = ref<ElementPoints>(
  store.characterPayload.五行点数 ? clampPoints(store.characterPayload.五行点数) : zeroPoints(),
)

// store -> 本地（预设回填 / 跨步返回）；与本地值完全一致时跳过，避免冗余回写
watch(
  () => store.characterPayload.五行点数,
  (v) => {
    if (v && typeof v === 'object') {
      const next = clampPoints(v)
      const cur = points.value
      if (ELEMENT_ORDER.some((e) => next[e] !== cur[e])) points.value = next
    }
  },
)

// 本地 -> store：全 0 视为未分配（无灵根）
function sync() {
  const allZero = ELEMENT_ORDER.every((e) => points.value[e] === 0)
  store.setElementPoints(allZero ? null : points.value)
}

/** 五行合计的硬上限（角色底层设定：五项加起来不可超过 100 点） */
const maxRootPoints = MAX_ROOT_TOTAL_POINTS
/** 额度已满：加号按钮直接置灰，玩家一眼就知道加不动了 */
const budgetFull = computed(() => totalPoints.value >= maxRootPoints)

function adjust(el: ElementKey, delta: number) {
  const next = Math.max(0, Math.min(100, points.value[el] + delta))
  if (delta > 0) {
    const want = next - points.value[el]
    if (want <= 0) return
    if (exceedsRootBudget(points.value, want)) {
      toast.warning(`五行五项合计不可超过 ${maxRootPoints} 点（当前 ${totalPoints.value} 点）`)
      return
    }
    if (store.remainingTalentPoints < want) {
      toast.warning('总点数不足，无法继续加注')
      return
    }
  }
  points.value[el] = next
  sync()
}

function randomize() {
  const pts = randomElementPoints()
  // 与手动加点一致：随机结果同时受「五行 100 点上限」与「剩余天道点」约束，超出时从高到低削减
  const budget = Math.min(store.remainingTalentPoints, maxRootPoints)
  let overflow = sumElementPoints(pts) - Math.max(0, budget)
  const trimmed = overflow > 0
  while (overflow > 0) {
    const biggest = ELEMENT_ORDER.reduce((best, k) => (pts[k] > pts[best] ? k : best), ELEMENT_ORDER[0])
    if (pts[biggest] <= 0) break
    const cut = Math.min(pts[biggest], overflow)
    pts[biggest] -= cut
    overflow -= cut
  }
  points.value = pts
  sync()
  if (trimmed) toast.warning(`天道点不足，已按剩余 ${Math.max(0, budget)} 点随机生成`)
  else toast.success('已随机生成五行点数')
}

function clearAll() {
  points.value = zeroPoints()
  sync()
}

const totalPoints = computed(() => sumElementPoints(points.value))
const progressPct = computed(() => Math.min(100, (totalPoints.value / maxRootPoints) * 100))
const pointsCost = computed(() => spiritRootPointsCost(totalPoints.value))
const practice = computed(() => practiceElements(points.value))
const grade = computed<SpiritRootGrade>(() => spiritRootGrade(points.value))
const gradeMeta = computed(() => spiritRootGradeMeta(grade.value))
const mainElement = computed<ElementKey | null>(() => {
  const m = maxElementPoints(points.value)
  if (!m) return null
  return ELEMENT_ORDER.find((e) => points.value[e] === m) ?? null
})
const maxSpeed = computed(() =>
  ELEMENT_ORDER.reduce(
    (m, e) => (points.value[e] >= 10 ? Math.max(m, elementCultivationSpeed(points.value[e])) : m),
    0,
  ),
)
const rootDescription = computed(() => pointsToSpiritRoot(points.value).description)

function elementSpeed(el: ElementKey): string {
  const s = elementCultivationSpeed(points.value[el])
  return s ? s.toFixed(1) : '0'
}

/** 单元素评级（仅作展示：哪一项决定了整体评级） */
function elementGrade(v: number): SpiritRootGrade {
  if (v >= 90) return '天灵根'
  if (v >= 70) return '地灵根'
  if (v >= 50) return '中灵根'
  if (v >= 30) return '伪灵根'
  if (v >= 10) return '废灵根'
  return '无灵根'
}

function statusText(el: ElementKey): string {
  const v = points.value[el]
  if (v >= 10) return elementGrade(v)
  if (v > 0) return '不可修'
  return '—'
}
function statusClass(el: ElementKey): string {
  const v = points.value[el]
  if (v >= 70) return 'st-body'
  if (v >= 50) return 'st-dual'
  if (v >= 10) return 'st-ok'
  return 'st-none'
}

// ---------------------------------------------------------------------------
// 修为境界：第一栏选境界（凡人 / 练气 / 筑基 …），第二栏选阶段（初期 / 中期 / 后期）
// ---------------------------------------------------------------------------
const realmNames = REALM_DEFINITIONS.map((r) => r.name)
const stageOptions = ['初期', '中期', '后期']

const currentRealm = computed(() => findRealmOption(store.characterPayload.realm))
const selectedRealmName = ref(currentRealm.value.name)
const selectedStage = ref(currentRealm.value.name === '凡人' ? '' : currentRealm.value.stage)

/**
 * 凡人锁定规则：五行没有任何一项 ≥10 点（无灵根）时，
 * 固定为凡人，无法选择其他境界。
 */
const mortalLocked = computed(() => practiceElements(points.value).length === 0)

/**
 * [R55] 年龄门槛：6 岁以下不能引气入体。
 * 和「无灵根」一样是硬锁 —— 灵根再好，身体也扛不住灵气冲刷。
 */
const ageTooYoung = computed(() => !canSenseQiAt(store.characterPayload.current_age))

/** 两种锁任一生效，境界都只能是凡人 */
const realmLocked = computed(() => mortalLocked.value || ageTooYoung.value)

/**
 * 该境界的寿元上限：主角凡人底子固定按满值 150 给（创角不再随机 80~150），
 * 于是「上限 = 150 + 境界累计加成」，与 constants/lifespan 的表一致。
 * 玩家在这一步换境界，这个数立刻跟着变；年龄在下一步可改，这里只提示不拦。
 */
const realmLifespan = computed(() => MORTAL_LIFESPAN_MAX + lifespanBonusOf(store.characterPayload.realm))

/** 年龄已经填到上限之上（下一步会被夹回去，这里先明说一句） */
const ageTooOld = computed(() => store.characterPayload.current_age >= realmLifespan.value)

// 锁定后强制回退凡人；解锁后把玩家先前亲手选的境界还原回来。
//
// 为什么会出现在这里：玩家常常「先挑境界、再补灵根」（或反过来先清空灵根再加点）。
// 加点过程中只要五行短暂全部 <10，硬锁就会把境界压成凡人；等到点补够了，
// 若就此停在凡人，玩家那次选择等于被吞掉 —— 开局进去就是凡人，与所选不符。
// 所以强制之前先把意愿记到 store（跨步、跨重挂载都还在），解锁时再还原。
watch(
  realmLocked,
  (locked) => {
    if (locked && selectedRealmName.value !== '凡人') {
      store.rememberRealmChoice(`${selectedRealmName.value}${selectedStage.value}`);
      selectedRealmName.value = '凡人'
      selectedStage.value = ''
      syncRealmToPayload()
      toast.info(
        ageTooYoung.value
          ? `六岁前无法引气入体，只能以凡人之身开局（最小入道年龄 ${MIN_QI_SENSE_AGE} 岁）`
          : '五行皆不足十点，无灵根，只能以凡人之身开局',
      )
      return
    }
    // 锁已解除：灵根重新够用（年龄改大的情况由最后一步负责还原），把意愿还回去
    if (!locked && selectedRealmName.value === '凡人' && store.lastRealmChoice) {
      const option = findRealmOption(store.lastRealmChoice)
      selectedRealmName.value = option.name
      selectedStage.value = option.name === '凡人' ? '' : option.stage
      syncRealmToPayload()
      toast.info(`灵根已可修行，境界按先前所选还原为「${store.lastRealmChoice}」`)
    }
  },
  { immediate: true },
)

function syncRealmToPayload() {
  const name = selectedRealmName.value
  const label = name === '凡人' ? '凡人' : `${name}${selectedStage.value}`
  store.characterPayload.realm = label
}

function onRealmChange() {
  if (selectedRealmName.value === '凡人') {
    selectedStage.value = ''
  } else if (!selectedStage.value) {
    selectedStage.value = '初期'
  }
  syncRealmToPayload()
  // 玩家亲手选的才记进意愿；选凡人等于主动放弃，清掉之前的记录
  store.rememberRealmChoice(store.characterPayload.realm)
}

function onStageChange() {
  syncRealmToPayload()
  store.rememberRealmChoice(store.characterPayload.realm)
}

watch(() => store.characterPayload.realm, () => {
  const r = findRealmOption(store.characterPayload.realm)
  selectedRealmName.value = r.name
  selectedStage.value = r.name === '凡人' ? '' : r.stage
})
</script>

<style scoped>
/* 通用外观见 styles/creation-theme.css，这里只保留灵根/评级特有的样式 */
.spirit-root-selection-container {
  height: 100%;
  display: flex;
  flex-direction: column;
}

/* ---------- 五行点数分配 ---------- */
.point-allocator {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  overflow: auto;
}

.pa-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}
.pa-title {
  margin: 0;
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--cc-text);
  letter-spacing: 0.04em;
}
.pa-summary {
  font-size: 0.8rem;
  color: var(--cc-accent);
}
.pa-summary em {
  font-style: normal;
  opacity: 0.85;
}

.pa-progress {
  height: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--cc-border) 70%, transparent);
  overflow: hidden;
}
.pa-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--cc-gold), #e7b15a);
  transition: width 0.2s ease;
}
.pa-progress.full .pa-progress-fill {
  background: linear-gradient(90deg, #e0533f, #d9534f);
}

.pa-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.35rem 0.2rem;
  border-bottom: 1px dashed color-mix(in srgb, var(--cc-border) 60%, transparent);
}
.pa-el-chip {
  --element: var(--cc-gold);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.9rem;
  height: 1.9rem;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--element) 55%, transparent);
  background: color-mix(in srgb, var(--element) 16%, transparent);
  color: var(--element);
  font-family: var(--cc-calligraphy);
  font-size: 1rem;
  font-weight: 700;
}

.pa-stepper {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
}
.pa-btn {
  min-width: 1.7rem;
  height: 1.7rem;
  padding: 0 0.35rem;
  border: 1px solid var(--cc-border);
  border-radius: 6px;
  background: var(--cc-surface);
  color: var(--cc-text);
  font-size: 0.8rem;
  cursor: pointer;
}
.pa-btn:hover:not(:disabled) {
  border-color: var(--cc-gold);
  color: var(--cc-gold);
}
.pa-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.pa-value {
  min-width: 2rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  color: var(--cc-text);
}

.pa-status {
  font-size: 0.72rem;
  padding: 0.05rem 0.45rem;
  border-radius: 4px;
  white-space: nowrap;
}
.pa-status.st-none { color: var(--cc-text-3); }
.pa-status.st-ok { color: #3fae6c; border: 1px solid color-mix(in srgb, #3fae6c 50%, transparent); }
.pa-status.st-dual { color: #9b8cf0; border: 1px solid color-mix(in srgb, #9b8cf0 50%, transparent); }
.pa-status.st-body { color: #f0c75e; border: 1px solid color-mix(in srgb, #f0c75e 60%, transparent); background: color-mix(in srgb, #f0c75e 12%, transparent); }

.pa-speed {
  margin-left: auto;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  color: var(--cc-accent);
  min-width: 3.2rem;
  text-align: right;
}
.pa-speed.muted { color: var(--cc-text-3); }

.pa-actions {
  display: flex;
  gap: 0.5rem;
  margin-top: 0.2rem;
}
.pa-action {
  flex: 1;
  padding: 0.4rem;
  border: 1px solid var(--cc-gold);
  border-radius: 8px;
  background: color-mix(in srgb, var(--cc-gold) 12%, transparent);
  color: var(--cc-gold);
  font-weight: 600;
  cursor: pointer;
}
.pa-action.ghost {
  border-color: var(--cc-border);
  background: var(--cc-surface);
  color: var(--cc-text-3);
}

/* 凡人锁定提示 */
.realm-hint.mortal-hint {
  color: #c25b4a;
  font-weight: 600;
}

/* ---------- 灵根评级详情 ---------- */
.pa-bodies {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 0.5rem;
}
.pa-body-chip {
  padding: 0.2rem 0.7rem;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, #f0c75e 65%, transparent);
  background: color-mix(in srgb, #f0c75e 18%, transparent);
  color: #caa23f;
  font-weight: 700;
  font-size: 0.86rem;
  letter-spacing: 0.03em;
}
.pa-body-none {
  color: var(--cc-text-3);
  font-size: 0.82rem;
  margin-bottom: 0.5rem;
}
.pa-body-sub {
  align-self: center;
  font-size: 0.76rem;
  color: var(--cc-text-3);
}

/* ---------- 修为境界 ---------- */
.cc-split--realm {
  grid-template-rows: auto minmax(0, 1fr);
}
.cc-split--realm > .realm-picker {
  grid-column: 1 / -1;
}
.realm-picker {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.75rem 0.85rem;
  border: 1px solid var(--cc-border);
  border-radius: 12px;
  background: var(--cc-surface);
}
.realm-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}
.realm-title {
  margin: 0;
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--cc-text);
  letter-spacing: 0.04em;
}
.realm-summary {
  font-size: 0.82rem;
  color: var(--cc-accent);
}
.realm-summary em {
  font-style: normal;
  opacity: 0.85;
}
.realm-selects {
  display: flex;
  gap: 0.5rem;
}
.realm-select {
  flex: 1 1 0;
  min-width: 0;
  cursor: pointer;
}
.realm-hint {
  margin: 0;
  font-size: 0.76rem;
  line-height: 1.6;
  color: var(--cc-text-3);
}

/* 寿元上限：换境界时立刻变，字号略大于普通提示 */
.realm-lifespan {
  margin: 0.1rem 0 0;
  font-size: 0.78rem;
  letter-spacing: 0.04em;
  color: var(--cc-text-2);
}

.realm-lifespan b {
  margin: 0 0.15rem;
  font-size: 1rem;
  color: var(--cc-gold);
  font-variant-numeric: tabular-nums;
}

.realm-lifespan em {
  font-style: normal;
  color: var(--cc-danger, #b4553f);
}

/* ---------- 五行属性展示 ---------- */
.root-elements {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.element-chip {
  --element: var(--cc-gold);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.7rem;
  height: 1.7rem;
  padding: 0 0.4rem;
  border: 1px solid color-mix(in srgb, var(--element) 55%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, var(--element) 14%, transparent);
  color: var(--element);
  font-family: var(--cc-calligraphy);
  font-size: 0.92rem;
  letter-spacing: 0.05em;
}
</style>
