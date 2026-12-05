<template>
  <div class="preview-container">
    <header class="preview-header">
      <h2 class="title">{{ $t('最终预览') }}</h2>
      <p class="subtitle">{{ $t('请确认你的选择，此为踏入幻界的最后一步。') }}</p>
    </header>

    <!-- 法身：可编辑信息 -->
    <section class="preview-section">
      <h3 class="cc-section-title">{{ $t('法身') }}</h3>
      <div class="form-grid">
        <label class="field" for="characterName">
          <span class="field-label">{{ $t('道号') }} <em>{{ $t('可自定义修改') }}</em></span>
          <input
            id="characterName"
            v-model="store.characterPayload.character_name"
            type="text"
            class="cc-input name-input"
            :placeholder="$t('请输入道号')"
          />
        </label>

        <label class="field" for="characterRace">
          <span class="field-label">{{ $t('种族') }}</span>
          <input
            id="characterRace"
            v-model="store.characterPayload.race"
            type="text"
            class="cc-input"
            :placeholder="$t('人族')"
            @mousedown.stop
            @click.stop
            @select.stop
          />
        </label>

        <div class="field">
          <span class="field-label">{{ $t('性别') }}</span>
          <div class="cc-segmented" role="radiogroup" :aria-label="$t('性别')">
            <label v-for="g in genderOptions" :key="g.value">
              <input v-model="store.characterPayload.gender" type="radio" name="gender" :value="g.value" />
              <span>{{ $t(g.label) }}</span>
            </label>
          </div>
        </div>

        <div class="field">
          <span class="field-label">{{ $t('初始年龄') }}</span>
          <div class="age-control">
            <button
              type="button"
              class="age-btn"
              :aria-label="$t('减少')"
              :disabled="store.characterPayload.current_age <= 0"
              @click="decrementAge"
            >
              <Minus :size="14" />
            </button>
            <input
              v-model.number="store.characterPayload.current_age"
              type="number"
              class="age-input"
              min="0"
              :max="maxAge"
              :aria-label="$t('初始年龄')"
              @input="validateAge"
            />
            <span class="age-unit">{{ $t('岁') }}</span>
            <button type="button" class="age-btn" :aria-label="$t('增加')" @click="incrementAge">
              <Plus :size="14" />
            </button>
          </div>
          <p class="field-hint lifespan-hint">
            {{ $t('当前境界寿元上限') }} <b>{{ lifespanCap }}</b> {{ $t('岁') }}，
            {{ $t('年龄只能填 0～' + maxAge + ' 岁：达到上限即寿元耗尽，开局就会死') }}
          </p>
        </div>

        <label class="field field-wide" for="characterAppearance">
          <span class="field-label">
            {{ $t('外貌') }}
            <em>{{ $t('可留空，交给 AI 决定；填写后开局会自动润色') }}</em>
          </span>
          <textarea
            id="characterAppearance"
            v-model="store.characterPayload.appearance"
            class="cc-input cc-textarea"
            rows="3"
            maxlength="400"
            :placeholder="$t('例如：十八九岁的少年，身形清瘦，眉骨很淡，左眼下有一道旧疤，常年穿一件洗白的青布短打')"
          />
        </label>

        <label class="field field-wide" for="characterPersonality">
          <span class="field-label">
            {{ $t('性格') }}
            <em>{{ $t('可留空；填写后开局会自动润色') }}</em>
          </span>
          <textarea
            id="characterPersonality"
            v-model="store.characterPayload.personality"
            class="cc-input cc-textarea"
            rows="3"
            maxlength="400"
            :placeholder="$t('例如：话少，认死理，遇事先退半步，但认准的事谁劝都不回头')"
          />
        </label>
      </div>
    </section>

    <!-- 开局设定 -->
    <section class="preview-section">
      <h3 class="cc-section-title">{{ $t('开局设定') }}</h3>
      <div class="form-grid">
        <div class="field field-wide">
          <span class="field-label">
            {{ $t('开局年月日') }}
            <em>{{ $t('出生年份由此与年龄反推') }}</em>
          </span>
          <div class="date-control">
            <input
              :value="yearText"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="date-input"
              :aria-label="$t('开局年')"
              @input="onDatePartInput('year', $event)"
              @blur="commitOpeningTime"
              @keydown.enter.prevent="commitOpeningTime"
            />
            <span class="date-unit">{{ $t('年') }}</span>
            <input
              :value="monthText"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="date-input"
              :aria-label="$t('开局月')"
              @input="onDatePartInput('month', $event)"
              @blur="commitOpeningTime"
              @keydown.enter.prevent="commitOpeningTime"
            />
            <span class="date-unit">{{ $t('月') }}</span>
            <input
              :value="dayText"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="date-input"
              :aria-label="$t('开局日')"
              @input="onDatePartInput('day', $event)"
              @blur="commitOpeningTime"
              @keydown.enter.prevent="commitOpeningTime"
            />
            <span class="date-unit">{{ $t('日') }}</span>
          </div>
          <p class="field-hint">
            {{ $t('最早可从 1 年 1 月 1 日开局，出生年份由年龄反推，可以为 0 或负数；每月按 30 天算，日最多 30。') }}
          </p>
        </div>
        <div class="field">
          <span class="field-label">{{ $t('开局模式') }}</span>
          <div class="cc-segmented" role="radiogroup" :aria-label="$t('开局模式')">
            <label>
              <input v-model="store.useStreamingStart" type="radio" name="startMode" :value="true" />
              <span>{{ $t('流式开局') }}</span>
            </label>
            <label>
              <input v-model="store.useStreamingStart" type="radio" name="startMode" :value="false" />
              <span>{{ $t('非流式开局') }}</span>
            </label>
          </div>
          <p class="field-hint">
            {{ store.useStreamingStart ? $t('流式开局：更快，可能被中断') : $t('非流式开局：一次性生成完整内容，更稳定可靠') }}
          </p>
        </div>

        <div class="field">
          <span class="field-label">{{ $t('生成方式') }}</span>
          <div class="cc-segmented" role="radiogroup" :aria-label="$t('生成方式')">
            <label>
              <input v-model="store.splitResponseGeneration" type="radio" name="splitMode" :value="false" />
              <span>{{ $t('一次性生成') }}</span>
            </label>
            <label>
              <input v-model="store.splitResponseGeneration" type="radio" name="splitMode" :value="true" />
              <span>{{ $t('分步生成') }}</span>
            </label>
          </div>
          <p class="field-hint">
            {{ store.splitResponseGeneration ? $t('分步生成：先生成正文，再单独生成指令；增加一次调用，但指令更不易出错，适合经常输出格式错误的模型') : $t('一次性生成：一次调用同时写出正文与指令，更快、更省额度') }}
          </p>
        </div>

        <div class="field">
          <span class="field-label">{{ $t('正文确认') }}</span>
          <div class="cc-segmented" role="radiogroup" :aria-label="$t('正文确认')">
            <label>
              <input v-model="store.reviewOpeningText" type="radio" name="reviewMode" :value="false" />
              <span>{{ $t('写完直接往下走') }}</span>
            </label>
            <label>
              <input v-model="store.reviewOpeningText" type="radio" name="reviewMode" :value="true" />
              <span>{{ $t('先给我看一眼') }}</span>
            </label>
          </div>
          <p class="field-hint">
            {{
              store.reviewOpeningText
                ? (store.splitResponseGeneration
                    ? $t('正文写完会停住，你点头才生成指令；不满意只重写正文，指令那一步还没开始')
                    : $t('正文写完会停住让你过目；一次性生成下退稿是整段重来，想只重写正文就把上面切成「分步生成」'))
                : $t('一口气跑完，中途不停；模型偶尔会写偏，跑了才知道')
            }}
          </p>
        </div>

        <label class="field field-wide" for="openingBackground">
          <span class="field-label">
            {{ $t('开局背景') }}
            <em>{{ $t('主角详细的世家背景；整理后存入角色档案，不强制写进首幕正文') }}</em>
          </span>
          <textarea
            id="openingBackground"
            v-model="store.characterPayload.openingBackground"
            class="cc-input cc-textarea"
            rows="4"
            :placeholder="$t('例如：出身青州齐氏，祖上曾出过一位金丹真人，到父辈已家道中落。父亲是族学教习，母亲操持族中庶务，家中尚有二叔掌着铺子。自幼按族规习字读经，私下跟父亲偷学了几年吐纳。')"
          />
          <p class="field-hint">{{ $t('写清家世、亲族、门第与成长经历即可；开局后由 AI 整理进「角色档案 · 世家背景」，并在叙事与记忆中据此补全，首幕不必专门交代。') }}</p>
        </label>

        <label class="field field-wide" for="openingScene">
          <span class="field-label">
            {{ $t('开局场景') }}
            <em>{{ $t('首幕正文会在这里展开；留空则由 AI 按角色出身自行安排') }}</em>
          </span>
          <textarea
            id="openingScene"
            v-model="store.characterPayload.openingScene"
            class="cc-input cc-textarea"
            rows="3"
            :placeholder="$t('例如：清晨的渡口，薄雾未散，主角蹲在石阶上啃一块冷硬的麦饼，等一艘迟到的渡船')"
          />
          <p class="field-hint">{{ $t('写清地点、时间与正在发生的事即可，不必写成完整句子；AI 会照着它写第一幕，并据此安排登场人物与位置。') }}</p>
        </label>
      </div>
    </section>

    <!-- 命格总览 -->
    <section class="preview-section">
      <h3 class="cc-section-title">{{ $t('命格总览') }}</h3>
      <div class="fate-grid">
        <article class="fate-card">
          <span class="fate-label">{{ $t('所选世界') }}</span>
          <h4 class="fate-name">{{ store.selectedWorld?.name || $t('未选择') }}</h4>
          <p class="fate-desc">{{ store.selectedWorld?.description || $t('暂无描述') }}</p>
        </article>

        <article class="fate-card">
          <span class="fate-label">{{ $t('开界之图') }}</span>
          <h4 class="fate-name">{{ store.selectedWorldMap?.name || $t('未选择') }}</h4>
          <p class="fate-desc">
            {{ store.selectedWorldMap ? mapSummary : $t('未选定地图将无法开局，请回到「勘定山河」选一张。') }}
          </p>
        </article>

        <article class="fate-card">
          <span class="fate-label">{{ $t('出生点') }}</span>
          <h4 class="fate-name">{{ birthPlaceName }}</h4>
          <p class="fate-desc">{{ birthPlaceDescription }}</p>
        </article>

        <article class="fate-card tier-card">
          <span class="fate-label">{{ $t('修为') }}</span>
          <h4 class="fate-name">{{ store.selectedRealm.label }}</h4>
          <p class="fate-desc">
            {{ store.realmCost === 0 ? $t('以凡人之身踏入此界，一切靠自己挣。') : $t('开局即有此修为，消耗 ' + store.realmCost + ' 点天赋点。') }}
          </p>
        </article>

        <article class="fate-card">
          <span class="fate-label">{{ $t('出身') }}</span>
          <h4 class="fate-name">{{ store.selectedOrigin?.name || $t('随机出身') }}</h4>
          <p class="fate-desc">{{ store.selectedOrigin?.description || $t('暂无描述') }}</p>
        </article>

        <article class="fate-card">
          <span class="fate-label">{{ $t('灵根') }}</span>
          <h4 class="fate-name">
            {{ store.selectedSpiritRoot?.name || $t('随机灵根') }}
          </h4>
          <p class="fate-desc">{{ $t('评级仅为修仙界评价，与修炼速度无关；速度按所修功法对应元素点数计算。') }}</p>
          <p v-if="rootElementText" class="fate-desc root-el-line">{{ rootElementText }}</p>
          <p class="fate-desc">{{ store.selectedSpiritRoot?.description || $t('暂无描述') }}</p>
        </article>

        <article class="fate-card wide">
          <span class="fate-label">{{ $t('先天八司') }}</span>
          <div class="attr-row">
            <div v-for="attr in attributeSummary" :key="attr.key" class="attr-cell">
              <span class="attr-cell-name">{{ $t(attr.label) }}</span>
              <span class="attr-cell-value">
                {{ store.innateAttributes[attr.key] }}
                <em v-if="attrBonus(attr.key)" class="attr-bonus">+{{ attrBonus(attr.key) }}</em>
              </span>
            </div>
          </div>
          <p class="fate-desc attr-note">
            {{ $t('数值为「分配值 + 出身加成 + 词条加成」的最终值，小字是加成部分。天道点只按分配值扣，加成不额外收点。') }}
          </p>
        </article>

      </div>
    </section>

    <!-- 身份 / 特质 / 伙伴 -->
    <section class="preview-section">
      <h3 class="cc-section-title">
        {{ $t('立身 · 词条 · 同道') }}
        <WorldGenreTag suffix="以上选择均属于该世界观" />
      </h3>
      <div class="fate-grid">
        <article class="fate-card">
          <span class="fate-label">{{ $t('开局身份') }}</span>
          <h4 class="fate-name">{{ identityName }}</h4>
          <p class="fate-desc">{{ identityDescription }}</p>
          <p class="fate-desc">{{ $t('身份点数调整') }}：<b>{{ identityDelta }}</b></p>
        </article>

        <article class="fate-card">
          <span class="fate-label">{{ $t('命格词条') }} · {{ traitCostLabel }}</span>
          <div v-if="store.selectedExtraTraits.length > 0" class="preview-chips">
            <span v-for="trait in store.selectedExtraTraits" :key="trait.id" class="preview-chip">
              {{ trait.name }}（{{ trait.tier }}·{{ formatTraitCost(trait.cost) }}）
            </span>
          </div>
          <p v-else class="fate-desc">{{ $t('未选择特质词条。') }}</p>
        </article>

        <article class="fate-card">
          <span class="fate-label">{{ $t('同道伙伴') }} · {{ formatTraitCost(store.companionCost) }}</span>
          <h4 class="fate-name">{{ companionName }}</h4>
          <p class="fate-desc">{{ companionDescription }}</p>
        </article>

        <article class="fate-card wide">
          <span class="fate-label">{{ $t('天道点结算') }}</span>
          <p class="fate-desc">
            {{ $t('特质') }} {{ traitCostLabel }} ·
            {{ $t('伙伴') }} {{ formatTraitCost(store.companionCost) }} · {{ $t('身份') }} {{ identityDelta }} ·
            {{ $t('剩余') }} <b :class="{ overdraft: store.remainingTalentPoints < 0 }">{{ store.remainingTalentPoints }}</b>
          </p>
          <p class="fate-desc">{{ $t('「+」为消耗天道点，「-」为返还天道点。') }}</p>
          <p v-if="store.remainingTalentPoints < 0" class="fate-desc overdraft">
            {{ $t('天道点已透支，请返回前面步骤撤销部分选择后再开局。') }}
          </p>
        </article>
      </div>
    </section>

    <!-- 开局方案：把这一整套选择存下来，下次在第一页一键取回 -->
    <section class="preview-section snapshot-save">
      <h3 class="cc-section-title">{{ $t('开局方案') }}</h3>
      <div class="snapshot-save-row">
        <div class="snapshot-save-text">
          <p class="snapshot-save-title">{{ $t('把这一整套选择存下来，下次一键取回') }}</p>
          <p class="field-hint">
            {{ $t('首幕写成什么样，只有开局之后才知道。不满意时回到道途、进创角第一页取回这套方案，改两个字就能重开——世界、地图、灵根、出身、八司、身份、词条、伙伴都不用再填一遍。') }}
          </p>
          <p v-if="savedHint" class="snapshot-save-hint">{{ savedHint }}</p>
          <p v-else-if="store.openingSnapshots.length > 0" class="field-hint">
            {{ $t('抽屉里已有') }} {{ store.openingSnapshots.length }} {{ $t('套开局方案，第一页可取回。') }}
          </p>
        </div>
        <button
          type="button"
          class="cc-btn primary snapshot-save-btn"
          :disabled="!canSaveSnapshot"
          @click="handleSaveSnapshot"
        >
          <Save :size="15" />
          <span>{{ $t('保存开局方案') }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, computed, ref, watch } from 'vue'
import { Minus, Plus, Save } from 'lucide-vue-next'
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore'
import WorldGenreTag from '@/ui/components/character-creation/WorldGenreTag.vue'
import { formatTraitCost } from '@/shared/data/creationExtras'
import { parseRootElements, practiceElements } from '@/shared/data/spiritRoots'
import { canSenseQiAt, MIN_QI_SENSE_AGE } from '@/shared/constants/cultivationRequirement'
import { MORTAL_LIFESPAN_MAX, lifespanBonusOf } from '@/shared/constants/lifespan'
import { toast } from '@/shared/utils/toast'
import {
  OPENING_YEAR_MIN, clampOpeningDate, clampOpeningPart, digitsOnly, openingPartInRange,
} from '@/shared/utils/openingDate'

const store = useCharacterCreationStore()

// 旧开局方案 / 旧变量里没有这个字段：补一份默认值，否则模板读 `.年` 会炸
if (!store.characterPayload.开局时间) {
  store.characterPayload.开局时间 = { 年: 1000, 月: 1, 日: 1 }
}

// ---------------- 开局方案 ----------------
/** 存过的提示：直接显示在按钮旁边，比 toast 一闪而过更容易看见「存到哪了」 */
const savedHint = ref('')

/** 没有世界或没有地图时存下来也没用（回填后第一步就卡住），直接禁用 */
const canSaveSnapshot = computed(() => Boolean(store.selectedWorld && store.selectedWorldMap))

function handleSaveSnapshot() {
  if (!store.selectedWorld) {
    toast.warning('还没选世界，先回去选定一界再存。')
    return
  }
  if (!store.selectedWorldMap) {
    toast.warning('还没选开局地图，先到「勘定山河」选一张再存。')
    return
  }
  const result = store.captureOpeningSnapshot()
  savedHint.value = result.replaced
    ? `已更新「${result.snapshot.title}」——同一套命格只留一条，改的是文案与开局场景`
    : `已保存「${result.snapshot.title}」，下次在创角第一页一键取回`
  toast.success(result.replaced ? '已更新这套开局方案' : '已保存开局方案')
}

const genderOptions = [
  { value: '男', label: '男' },
  { value: '女', label: '女' },
  { value: '扶他', label: '扶他' },
  { value: '伪娘', label: '伪娘' },
] as const

const attributeSummary = [
  { key: 'vitality', label: '气血' },
  { key: 'physique', label: '体魄' },
  { key: 'spirituality', label: '灵性' },
  { key: 'temperament', label: '精神' },
  { key: 'agility', label: '身法' },
  { key: 'comprehension', label: '悟性' },
  { key: 'fortune', label: '气运' },
  { key: 'charm', label: '魅力' },
] as const

/**
 * 单项属性上加成了多少（出身 + 词条）。
 * 预览页显示的是 innateAttributes（最终值），如果不标出加成部分，
 * 玩家会把它当成自己分配的数值 —— 再回头去调滑条时就会差一截。
 */
function attrBonus(key: (typeof attributeSummary)[number]['key']): number {
  const origin = Number((store.originAttributeModifiers as Record<string, number> | undefined)?.[key]) || 0
  const trait = Number((store.traitAttributeModifiers as Record<string, number> | undefined)?.[key]) || 0
  return origin + trait
}

// 创角扩展选择的总览
/** 灵根五行点数概览：只有单项 ≥10 才能修对应系功法，预览页要让玩家看清 */
const rootElementText = computed(() => {
  const root = store.selectedSpiritRoot
  if (!root) return ''
  const pts = (root as any).五行点数
  const els = (Array.isArray(root.属性) && root.属性.length ? root.属性 : parseRootElements(root)) as string[]
  const pointsText = pts
    ? ['金', '木', '水', '火', '土'].map((k) => `${k}${(pts as any)[k] ?? 0}`).join(' ')
    : ''
  if (!els.length) return pointsText ? `五行：${pointsText} · 无一项满十，无法修仙` : ''
  return `五行：${pointsText || els.join('、')} · 可修${els.join('、')}系功法`
})

/** 开局地图概览：大陆 / 势力 / 地点三个数让玩家确认导的确实是想要的那张图 */
const mapSummary = computed(() => {
  const info = store.selectedWorldMap?.info as any
  if (!info) return ''
  const n = (key: string) => (Array.isArray(info?.[key]) ? info[key].length : 0)
  const parts = [`${n('大陆信息')} 大陆`, `${n('势力信息')} 势力`, `${n('地点信息')} 地点`]
  const name = info.世界名称 ? `《${info.世界名称}》 ` : ''
  return name + parts.join(' · ')
})

/** 出生点：玩家在地图上选的落点，开局正文会照它写首幕 */
const birthPlaceName = computed(() => {
  const p = store.selectedBirthPlace
  if (!p) return '未指定（随机落脚）'
  const kind = p.kind === 'continent' ? '大陆' : p.kind === 'faction' ? '势力' : '地点'
  return `${p.name}（${kind}）`
})
const birthPlaceDescription = computed(() => {
  const p = store.selectedBirthPlace
  if (!p) return '首幕将按出身与修为自行安排落脚处；可回到「勘定山河」在地图上选一个。'
  const parts: string[] = []
  if (p.continent && p.kind !== 'continent') parts.push(`所在大陆：${p.continent}`)
  if (p.faction) parts.push(`隶属：${p.faction}`)
  if (p.type) parts.push(p.type)
  return parts.length ? parts.join(' · ') : '首幕正文将在此地开场。'
})

const identityName = computed(() => store.selectedIdentity?.name ?? '非贵族平民（默认）')
const identityDescription = computed(() =>
  store.selectedIdentity?.description ?? '无爵无禄，却有完整的人身自由，是幻界中最常见的起点。',
)
const identityDelta = computed(() => {
  const delta = store.identityPointAdjustment
  return delta > 0 ? `+${delta}` : String(delta)
})
const traitCostLabel = computed(() => formatTraitCost(store.traitCost))

const companionName = computed(() => {
  if (store.isCustomCompanionSelected) {
    return store.characterExtras.custom_companion.name.trim() || '未命名伙伴'
  }
  return '独行'
})

const companionDescription = computed(() => {
  if (store.isCustomCompanionSelected) {
    const c = store.characterExtras.custom_companion
    return [c.identity && `身份：${c.identity}`, c.realm && `修为：${c.realm}`, c.background]
      .filter(Boolean)
      .join('；') || '自定义伙伴，背景由 AI 在开局时补全。'
  }
  return '独自踏入此界，未携带同伴。'
})

// 从酒馆获取当前Persona名字（只在名字为空时获取，避免重试时覆盖）
onMounted(async () => {
  // 如果已经有名字了，不要重新获取（避免重试时覆盖）
  if (store.characterPayload.character_name && store.characterPayload.character_name !== '无名者' && store.characterPayload.character_name.trim() !== '') {
    console.log('[Step7_Preview] 已有角色名字，跳过获取:', store.characterPayload.character_name)
    return
  }

  // 尝试从酒馆获取名字
  let nameObtained = false

  try {
    // 直接检查原生 TavernHelper 是否存在
    const nativeTavernHelper = typeof window !== 'undefined' ? (window as any).TavernHelper : null

    if (nativeTavernHelper) {
      // 方法1: 使用 substitudeMacros 解析 {{user}} 宏
      if (!nameObtained && typeof nativeTavernHelper.substitudeMacros === 'function') {
        try {
          const personaName = await nativeTavernHelper.substitudeMacros('{{user}}')
          console.log('[Step7_Preview] substitudeMacros {{user}} ->', personaName)

          if (personaName && personaName !== '{{user}}' && typeof personaName === 'string' && personaName.trim()) {
            store.characterPayload.character_name = personaName.trim()
            console.log('[Step7_Preview] 从酒馆宏获取用户名字:', personaName)
            nameObtained = true
          }
        } catch (e) {
          console.warn('[Step7_Preview] substitudeMacros 失败:', e)
        }
      }

      // 方法2: 从全局变量获取
      if (!nameObtained && typeof nativeTavernHelper.getVariables === 'function') {
        try {
          const vars = await nativeTavernHelper.getVariables({ type: 'global' })
          const fallbackName = vars['persona.name'] || vars['name'] || vars['user_name'] || vars['user']
          console.log('[Step7_Preview] 全局变量中的名字:', fallbackName)

          if (fallbackName && typeof fallbackName === 'string' && fallbackName.trim()) {
            store.characterPayload.character_name = fallbackName.trim()
            console.log('[Step7_Preview] 从全局变量获取名字:', fallbackName)
            nameObtained = true
          }
        } catch (e) {
          console.warn('[Step7_Preview] getVariables 失败:', e)
        }
      }

      // 方法3: 从角色数据获取
      if (!nameObtained && typeof nativeTavernHelper.getCharData === 'function') {
        try {
          const charData = await nativeTavernHelper.getCharData()
          if (charData?.name && typeof charData.name === 'string' && charData.name.trim()) {
            store.characterPayload.character_name = charData.name.trim()
            console.log('[Step7_Preview] 从角色数据获取名字:', charData.name)
            nameObtained = true
          }
        } catch (e) {
          console.warn('[Step7_Preview] getCharData 失败:', e)
        }
      }
    } else {
      console.log('[Step7_Preview] 非酒馆模式，跳过名字获取')
    }
  } catch (error) {
    console.error('[Step7_Preview] 无法从酒馆获取Persona名字:', error)
  }

  // 如果未能获取到名字，清空默认值让用户自行输入
  if (!nameObtained) {
    store.characterPayload.character_name = ''
    console.log('[Step7_Preview] 未获取到名字，请用户自行输入道号')
  }

  // 回到这一页时先按当前境界夹一次年龄：玩家可能在前一步把境界从渡劫调回练气，
  // 而年龄还停在上一个境界允许的数上 —— 那会直接变成「开局即寿元耗尽」。
  clampAgeToLifespan(true)
  validateOpeningTime(false)
})

/**
 * 本境界的寿元上限。
 *
 * 主角的凡人底子固定按满值给（MORTAL_LIFESPAN_MAX = 150，创角不再摇 80~150），
 * 所以「上限 = 该境界理论上限 = 150 + 境界累计加成」，与 constants/lifespan 的
 * REALM_LIFESPAN 表完全对得上：凡人 150、练气 200、筑基 300 … 渡劫 12900。
 */
const lifespanCap = computed(() => MORTAL_LIFESPAN_MAX + lifespanBonusOf(store.characterPayload.realm))

/**
 * 年龄上限是「寿元上限 − 1」。
 * 死亡判定写的是 `当前年龄 >= 寿元上限`（MainGamePanel），填到刚好等于上限
 * 也会在第一次行动时被判「寿元耗尽」，所以这里留一岁。
 */
const maxAge = computed(() => Math.max(0, lifespanCap.value - 1))

const incrementAge = () => {
  store.characterPayload.current_age++
  validateAge()
}

const decrementAge = () => {
  if (store.characterPayload.current_age > 0) {
    store.characterPayload.current_age--
  }
  validateAge()
}

/** 年龄夹进 0～maxAge；超出时说一句为什么（境界下调时同样会触发） */
function clampAgeToLifespan(announce = true) {
  const age = Number(store.characterPayload.current_age)
  if (!Number.isFinite(age) || age < 0) {
    store.characterPayload.current_age = 0
    return
  }
  if (age > maxAge.value) {
    store.characterPayload.current_age = maxAge.value
    if (announce) {
      toast.info(`年龄不能达到寿元上限（${lifespanCap.value} 岁），已改为 ${maxAge.value} 岁`)
    }
  }
}

const validateAge = () => {
  // 确保年龄不为负数
  if (store.characterPayload.current_age < 0) {
    store.characterPayload.current_age = 0
  }
  // 确保年龄是整数
  store.characterPayload.current_age = Math.floor(store.characterPayload.current_age)
  // 年龄不得超过寿元上限：超了会在第一次行动时被判「寿元耗尽」，开局即死
  clampAgeToLifespan(true)
  // [R55] 六岁前不能引气入体：在这一页改年龄时立刻把境界拉回凡人，
  // 免得玩家在最后一页填个 5 岁、却带着「金丹」进游戏
  if (!canSenseQiAt(store.characterPayload.current_age) && store.characterPayload.realm !== '凡人') {
    store.rememberRealmChoice(store.characterPayload.realm)
    store.characterPayload.realm = '凡人'
    toast.info(`六岁前无法引气入体，境界已回退为凡人（最小入道年龄 ${MIN_QI_SENSE_AGE} 岁）`)
    return
  }
  // 年龄改回六岁以上、灵根也够用时，把「测灵问境」里被年龄压掉的境界还原：
  // 玩家先选了金丹、再来这一步把年龄从 5 岁改回 16 岁，不该白白变成凡人。
  if (
    canSenseQiAt(store.characterPayload.current_age) &&
    store.characterPayload.realm === '凡人' &&
    store.lastRealmChoice
  ) {
    const rootPoints = store.characterPayload.五行点数
    const hasRoot = rootPoints ? practiceElements(rootPoints).length > 0 : false
    if (hasRoot) {
      store.characterPayload.realm = store.lastRealmChoice
      toast.info(`已按先前所选恢复境界「${store.lastRealmChoice}」`)
    }
  }
}

// 境界在「测灵问境」里改过之后回到这一页：寿元上限变了，年龄要跟着重新夹一次，
// 否则玩家先填 12900 岁、再把境界从渡劫调回练气，就会带着一个开局即死的年龄进游戏。
watch(
  () => store.characterPayload.realm,
  () => {
    clampAgeToLifespan(true)
    validateOpeningTime()
  },
)

// ---------------- 开局年月日 ----------------
/**
 * 输入框里的文本与 store 里的数字分开存。
 *
 * 以前是 `v-model.number` + 每次 input 立刻夹取，清空输入框那一瞬间就被写回 1，
 * 再敲一个 3 就变成 13 → 月份永远只能得到 0/1/2 结尾的数字。现在输入过程只过滤非数字、
 * 不夹取，失焦（或回车）时才收口。规则本身在 utils/openingDate.ts，便于回归测试。
 */
const yearText = ref('')
const monthText = ref('')
const dayText = ref('')

const textOf = (v: unknown) => {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? String(n) : ''
}

/** 把 store 里的年月日同步成输入框文本（外部改动、失焦收口后调用） */
function syncOpeningTexts() {
  const t = store.characterPayload.开局时间
  yearText.value = textOf(t.年)
  monthText.value = textOf(t.月)
  dayText.value = textOf(t.日)
}

/** 只清非数字，不夹取 */
function onDatePartInput(part: 'year' | 'month' | 'day', event: Event) {
  const el = event.target as HTMLInputElement
  const digits = digitsOnly(el.value)
  if (digits !== el.value) el.value = digits
  if (part === 'year') yearText.value = digits
  else if (part === 'month') monthText.value = digits
  else dayText.value = digits

  // 已经落在合法区间的立刻写回 store，下面的预览与提交校验读的是它
  const n = openingPartInRange(part, digits)
  if (n === null) return
  const t = store.characterPayload.开局时间
  if (part === 'year') t.年 = n
  else if (part === 'month') t.月 = n
  else t.日 = n
}

/** 失焦 / 回车：空值给默认，越界夹回，再把结果写回输入框 */
function commitOpeningTime() {
  const t = store.characterPayload.开局时间
  const before = `${t.年}-${t.月}-${t.日}`
  t.年 = clampOpeningPart('year', yearText.value, OPENING_YEAR_MIN)
  t.月 = clampOpeningPart('month', monthText.value, 1)
  t.日 = clampOpeningPart('day', dayText.value, 1)
  syncOpeningTexts()
  if (`${t.年}-${t.月}-${t.日}` !== before) {
    toast.info(`开局时间已调整为 ${t.年} 年 ${t.月} 月 ${t.日} 日`)
  }
}

/** 年 / 月 / 日 各自夹到合法区间；游戏历每月 30 天（gameStateStore 的进位口径） */
function validateOpeningTime(announce = true) {
  const t = store.characterPayload.开局时间
  const before = `${t.年}-${t.月}-${t.日}`
  Object.assign(t, clampOpeningDate({ 年: t.年, 月: t.月, 日: t.日 }))
  syncOpeningTexts()
  if (announce && `${t.年}-${t.月}-${t.日}` !== before) {
    toast.info(`开局时间已调整为 ${t.年} 年 ${t.月} 月 ${t.日} 日`)
  }
}

onMounted(() => {
  if (!store.characterPayload.开局时间) {
    store.characterPayload.开局时间 = { 年: 1000, 月: 1, 日: 1 }
  }
  syncOpeningTexts()
})

// 年龄变大时不再抬开局年（出生年允许为负），只把月日夹一遍，不弹提示
// （玩家点的是年龄的加减号，弹「开局时间已调整」只会打扰）
watch(
  () => store.characterPayload.current_age,
  () => {
    validateOpeningTime(false)
  },
)
</script>

<style scoped>
/* 最终预览：颜色令牌见 styles/creation-theme.css */
.preview-container {
  display: flex;
  flex-direction: column;
  gap: 1.4rem;
  max-width: 1000px;
  margin: 0 auto;
}

.preview-header {
  text-align: center;
}

.title {
  margin: 0;
  font-family: var(--cc-calligraphy);
  font-size: 2.2rem;
  font-weight: 400;
  letter-spacing: 0.2em;
  color: var(--cc-text);
}

.subtitle {
  margin: 0.35rem 0 0;
  font-size: 0.85rem;
  letter-spacing: 0.15em;
  color: var(--cc-text-3);
}

.preview-section {
  margin: 0;
}

/* ---------- 表单 ---------- */
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.85rem 1rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
}

.field-label {
  font-size: 0.8rem;
  letter-spacing: 0.15em;
  color: var(--cc-text-2);
}

.field-label em {
  margin-left: 0.4rem;
  font-style: normal;
  font-size: 0.72rem;
  letter-spacing: 0.05em;
  color: var(--cc-text-3);
}

.name-input {
  font-family: var(--cc-calligraphy);
  font-size: 1.2rem;
  letter-spacing: 0.1em;
}

.field-hint {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--cc-text-3);
}

/* 年龄 */
.age-control {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 3px;
  border: 1px solid var(--cc-border-strong);
  border-radius: 6px;
  background: var(--cc-inset);
}

.age-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--cc-text-2);
  cursor: pointer;
}

.age-btn:hover:not(:disabled) {
  background: var(--cc-surface-hover);
  color: var(--cc-accent);
}

.age-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.age-input {
  flex: 1;
  min-width: 0;
  padding: 0.25rem;
  border: none;
  background: transparent;
  color: var(--cc-gold);
  font-family: inherit;
  font-size: 1.05rem;
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
  appearance: textfield;
  -moz-appearance: textfield;
}

.age-input::-webkit-outer-spin-button,
.age-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.age-input:focus {
  outline: none;
}

.age-unit {
  font-size: 0.8rem;
  color: var(--cc-text-3);
  padding-right: 0.25rem;
}

/* 寿元上限提示：跟年龄绑在一起看，别让它变成一条无关的小字 */
.lifespan-hint b {
  color: var(--cc-gold);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* 开局年月日：三个数字框 + 单位，与年龄控件同一套观感 */
.date-control {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 3px;
  border: 1px solid var(--cc-border-strong);
  border-radius: 6px;
  background: var(--cc-inset);
}

.date-input {
  flex: 1;
  min-width: 0;
  width: 4.5rem;
  padding: 0.3rem 0.25rem;
  border: none;
  background: transparent;
  color: var(--cc-text);
  font-family: inherit;
  font-size: 0.95rem;
  font-weight: 600;
  text-align: center;
  font-variant-numeric: tabular-nums;
  appearance: textfield;
  -moz-appearance: textfield;
}

.date-input::-webkit-outer-spin-button,
.date-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.date-input:focus {
  outline: none;
  color: var(--cc-gold);
}

.date-unit {
  padding-right: 0.35rem;
  font-size: 0.78rem;
  color: var(--cc-text-3);
}

/* ---------- 命格总览 ---------- */
.fate-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.85rem;
}

.fate-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
  padding: 0.95rem 1.1rem;
  border: 1px solid var(--cc-border);
  border-radius: 10px;
  background: var(--cc-surface);
}

.fate-card::before {
  content: '';
  position: absolute;
  top: 0.95rem;
  bottom: 0.95rem;
  left: 0;
  width: 2px;
  background: linear-gradient(180deg, var(--cc-gold), transparent);
  opacity: 0.7;
}

.fate-card.wide {
  grid-column: 1 / -1;
}

.fate-label {
  font-size: 0.72rem;
  letter-spacing: 0.2em;
  color: var(--cc-gold);
}

.fate-name {
  margin: 0;
  font-family: var(--cc-calligraphy);
  font-size: 1.45rem;
  font-weight: 400;
  letter-spacing: 0.08em;
  color: var(--cc-text);
}

/* 灵根评级小徽章（天灵根 / 地灵根 …） */
.root-tier-chip {
  margin-left: 0.45rem;
  padding: 0 0.4rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.45);
  border-radius: 3px;
  background: rgba(var(--cc-gold-rgb), 0.1);
  font-family: inherit;
  font-size: 0.72rem;
  letter-spacing: 0.06em;
  color: var(--cc-gold);
  vertical-align: middle;
}

/* 五行属性一行：不参与 3 行截断，必须看全 */
.root-el-line {
  display: block;
  -webkit-line-clamp: unset;
  overflow: visible;
  color: var(--cc-text-3);
}

.tier-card .fate-name {
  color: var(--tier-color);
}

[data-theme='light'] .tier-card .fate-name {
  color: color-mix(in srgb, var(--tier-color) 55%, #221d16);
}

.fate-desc {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.7;
  color: var(--cc-text-2);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.fate-card.wide .fate-desc {
  -webkit-line-clamp: unset;
  display: block;
}

.talent-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem 1rem;
  margin: 0.25rem 0 0;
  padding: 0;
  list-style: none;
}

.talent-list li {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--cc-divider);
  border-radius: 6px;
  background: var(--cc-surface-2);
}

.talent-list strong {
  font-size: 0.9rem;
  letter-spacing: 0.1em;
  color: var(--cc-accent);
}

.talent-list span {
  font-size: 0.76rem;
  line-height: 1.55;
  color: var(--cc-text-3);
}

.attr-row {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 0.5rem;
  margin-top: 0.25rem;
}

.attr-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  padding: 0.55rem 0.25rem;
  border: 1px solid var(--cc-divider);
  border-radius: 6px;
  background: var(--cc-surface-2);
}

.attr-cell-name {
  font-size: 0.75rem;
  letter-spacing: 0.15em;
  color: var(--cc-text-3);
}

.attr-cell-value {
  font-size: 1.2rem;
  font-weight: 700;
  color: var(--cc-gold);
  font-variant-numeric: tabular-nums;
}

/* 出身/词条给出的加成部分：小一号、降饱和，别抢主数值 */
.attr-bonus {
  margin-left: 2px;
  font-size: 0.68rem;
  font-style: normal;
  font-weight: 600;
  color: var(--cc-success);
  vertical-align: super;
}

.attr-note {
  margin-top: 0.5rem;
  font-size: 0.72rem;
  color: var(--cc-text-3);
}

@media (max-width: 720px) {
  .form-grid,
  .fate-grid,
  .talent-list {
    grid-template-columns: 1fr;
  }

  .attr-row {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .title {
    font-size: 1.7rem;
  }
}

/* ---------- 外貌 / 性格 / 开局场景 ---------- */
.field-wide {
  grid-column: 1 / -1;
}

.cc-textarea {
  width: 100%;
  min-height: 84px;
  padding: 0.55rem 0.7rem;
  border-radius: 10px;
  border: 1px solid var(--cc-border);
  background: var(--cc-surface);
  color: var(--cc-text);
  font-family: inherit;
  font-size: 0.9rem;
  line-height: 1.7;
  resize: vertical;
  box-sizing: border-box;
}

.cc-textarea:focus {
  outline: none;
  border-color: var(--cc-accent);
  box-shadow: 0 0 0 2px rgba(var(--cc-accent-rgb), 0.16);
}

.cc-textarea::placeholder {
  color: var(--cc-text-3);
  opacity: 0.75;
}

.field-wide .field-label em {
  font-style: normal;
  font-size: 0.78rem;
  color: var(--cc-text-3);
  margin-left: 0.4rem;
}

/* ---------- 创角扩展总览 ---------- */
.preview-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin-top: 0.35rem;
  max-height: 92px;
  overflow-y: auto;
}

.preview-chip {
  padding: 0.14rem 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: var(--cc-inset);
  font-size: 0.73rem;
  color: var(--cc-text-2);
  white-space: nowrap;
}

.overdraft {
  color: var(--cc-danger);
}

/* ---------- 开局方案 ---------- */
.snapshot-save-row {
  display: flex;
  align-items: flex-start;
  gap: 1rem;
  padding: 0.85rem 1rem;
  border: 1px dashed var(--cc-border-strong);
  border-radius: 0.6rem;
  background: var(--cc-surface-2);
}

.snapshot-save-text {
  flex: 1 1 auto;
  min-width: 0;
}

.snapshot-save-title {
  margin: 0 0 0.3rem;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--cc-text);
}

.snapshot-save-hint {
  margin: 0.35rem 0 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--cc-gold);
}

.snapshot-save-btn {
  flex: 0 0 auto;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .snapshot-save-row {
    flex-direction: column;
    align-items: stretch;
  }
}

</style>
