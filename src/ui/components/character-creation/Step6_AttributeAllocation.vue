<template>
  <div class="attribute-allocation-container">
    <div class="alloc-header">
      <div class="alloc-title">
        <h2>{{ $t('先天八司分配') }}</h2>
        <p>{{ $t('每项上限') }} {{ maxValue }} · {{ $t('天道点用尽即止') }}</p>
        <p v-if="originBonusText" class="alloc-origin-bonus">{{ originBonusText }}</p>
        <p v-if="traitBonusText" class="alloc-origin-bonus">{{ traitBonusText }}</p>
      </div>
      <div class="alloc-actions">
        <button type="button" class="cc-btn small" @click="resetPoints">
          <RotateCcw :size="14" />
          <span>{{ $t('重置') }}</span>
        </button>
        <button type="button" class="cc-btn small" @click="randomizePoints">
          <Dices :size="14" />
          <span>{{ $t('随机') }}</span>
        </button>
        <button type="button" class="cc-btn small" @click="balancePoints">
          <Scale :size="14" />
          <span>{{ $t('均衡') }}</span>
        </button>
      </div>
    </div>

    <div class="attributes-grid">
      <div
        v-for="(value, key) in store.attributes"
        :key="key"
        class="attribute-card"
        :class="{ maxed: value >= maxValue, active: value > minValue }"
      >
        <div class="attr-body">
          <div class="attr-head">
            <span class="attr-name">{{ $t(attributeNames[key as AttributeKey]) }}</span>
            <div class="attr-stepper">
              <button
                type="button"
                class="step-btn"
                :aria-label="$t('减少') + ' ' + attributeNames[key as AttributeKey]"
                :disabled="value <= minValue"
                @click="decrement(key as AttributeKey)"
              >
                <Minus :size="14" />
              </button>
              <span class="attr-value">{{ value }}</span>
              <button
                type="button"
                class="step-btn"
                :aria-label="$t('增加') + ' ' + attributeNames[key as AttributeKey]"
                :disabled="store.remainingTalentPoints <= 0 || value >= maxValue"
                @click="increment(key as AttributeKey)"
              >
                <Plus :size="14" />
              </button>
            </div>
          </div>
          <div class="attr-pips" aria-hidden="true">
            <span v-for="n in maxValue" :key="n" class="pip" :class="{ on: n <= value }"></span>
          </div>
          <p class="attr-desc">{{ $t(attributeDescriptions[key as AttributeKey]) }}</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Dices, Minus, Plus, RotateCcw, Scale } from 'lucide-vue-next'
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore'
import { FATE_MAX_PER_ITEM } from '@/shared/constants/fateAttributes'

const store = useCharacterCreationStore()

const minValue = 0 // 属性基础值
// 属性最大值：先天八司单项上限 20（与 constants/fateAttributes 的 FATE_MAX_PER_ITEM 一致）
const maxValue = FATE_MAX_PER_ITEM

const attributeNames = {
  vitality: '气血',
  physique: '体魄',
  spirituality: '灵性',
  temperament: '精神',
  agility: '身法',
  comprehension: '悟性',
  fortune: '气运',
  charm: '魅力',
}

/** 把英文键的修正表转成「体魄+1、精神+2」形式；全 0 返回空串 */
function formatMods(mods: Record<AttributeKey, number>): string {
  return (Object.keys(mods) as AttributeKey[])
    .filter((key) => mods[key] !== 0)
    .map((key) => `${attributeNames[key]}${mods[key] > 0 ? '+' : ''}${mods[key]}`)
    .join('、')
}

/** 出身自带的属性修正（开局生效，不走分配点数），让玩家知道最终值从哪来 */
const originBonusText = computed(() => {
  const text = formatMods(store.originAttributeModifiers)
  return text ? `出身修正（开局直接计入）：${text}` : ''
})

/** 命格词条自带的属性增减，同样开局计入，且是词条计价依据 */
const traitBonusText = computed(() => {
  const text = formatMods(store.traitAttributeModifiers)
  return text ? `命格词条修正（开局直接计入）：${text}` : ''
})

const attributeDescriptions = {  vitality: '决定血量。10 点气血 = 100 血量，凡人基准即 100 血。',
  physique: '决定防御与血量恢复速度。10 点体魄 = 20 防御，脱战后伤势愈合快慢也看它。',
  agility: '决定移速。10 点身法 = 20 移速 = 5 m/s，这是凡人长跑级的全速奔跑（不是 50m 爆发）；渡劫后期 1000 身法 = 2000 移速 = 500 m/s，是灵力灌注双腿后的御空全速。追击、脱身、赶路都看它。',
  spirituality: '决定法力值与法力恢复速度。凡人灵性再高，法力也是 0——未引气入体就开不了法力槽。',
  comprehension: '决定修炼速度。悟性天定，非逆天宝材不可增加，进阶不会提升。',
  fortune: '决定事件判定。机缘、掉落、遇险、贵人相助等一切随机事件都受气运左右。',
  charm: '决定事件判定。初见观感、说服、议价、招揽等社交类判定受魅力左右。凡人长相平均 10 点、凡俗上限 20 点；每跨一次大境界按 8%→1% 逐境递减微涨（凡人 10 → 练气 10.8 → 筑基 11.556），小境界不涨；服饰另算：外套加算 -1.0~+1.0（破衣烂衫反而掉魅力），内衣乘算 ±10%，两类互斥。',
  temperament: '决定神识上限与神识恢复速度，兼管事件判定。神识就是「精力」，也是「第二条命」：凡人也有一百点上下，但只能内用（脑内思考），出不了体；修士能把神识外放成无形探头，探查半径上限（米）= 精神值，消耗按实际盯住的距离算（每米每秒 1 点），可以收窄、不必一直全开。跌破 60% 疲惫、50% 困倦、40% 站着都能睡着、30% 倒头就睡（一放松即睡，还能靠意志强撑）、10% 强制关机（大脑断电，意志挡不住），归零即死——凡人与修士一律身死。休息一小时回「5% + (精神−10)×0.1%」的神识总量，精神 10 睡满 8 小时回 40%。精神另有一条年龄线（只对修士）：每满 5 岁 +1，这条是额外值 —— 不参与境界倍率，也不改变进阶基准（6 岁入道与 20 岁入道，40 岁时都是 +8）。凡人精神恒为天赋值，不随年龄涨。引气入体时五维一律 ×2，天赋越高起步越远。',
}

type AttributeKey = keyof typeof attributeNames

function increment(key: AttributeKey) {
  if (store.remainingTalentPoints > 0 && store.attributes[key] < maxValue) {
    store.setAttribute(key, store.attributes[key] + 1)
  }
}

function decrement(key: AttributeKey) {
  if (store.attributes[key] > minValue) {
    store.setAttribute(key, store.attributes[key] - 1)
  }
}

function resetPoints() {
  // 重置所有属性为最小值 0
  Object.keys(store.attributes).forEach((key) => {
    store.setAttribute(key as AttributeKey, 0)
  })
}

function randomizePoints() {
  // 先重置所有属性为基础值
  resetPoints()

  // 获取可用于分配的点数 (初始天道点)
  let pointsToAllocate = store.remainingTalentPoints
  const attributeKeys = Object.keys(store.attributes) as AttributeKey[]

  // 随机分配点数
  while (pointsToAllocate > 0) {
    const randomKey = attributeKeys[Math.floor(Math.random() * attributeKeys.length)]
    const currentValue = store.attributes[randomKey]
    
    if (currentValue < maxValue) {
      store.setAttribute(randomKey, currentValue + 1)
      pointsToAllocate--
    }

    // 防止死循环：如果所有属性都达到最大值则停止
    const allMaxed = attributeKeys.every((key) => store.attributes[key] >= maxValue)
    if (allMaxed) {
      break
    }
  }
}

function balancePoints() {
  // 先重置所有属性
  resetPoints()

  // 获取可用点数，如果为负数则不分配
  const availablePoints = Math.max(0, store.remainingTalentPoints)
  if (availablePoints <= 0) return

  // 轮转分配：每轮给每个未满属性 +1，直到点数用尽或全部满值，
  // 保证超出「8 项 × 上限」之外的点数不会静默丢失
  const attributeKeys = Object.keys(store.attributes) as AttributeKey[]
  let left = Math.min(availablePoints, attributeKeys.length * maxValue)
  let progress = true
  while (left > 0 && progress) {
    progress = false
    for (const key of attributeKeys) {
      if (left <= 0) break
      if (store.attributes[key] < maxValue) {
        store.setAttribute(key, store.attributes[key] + 1)
        left--
        progress = true
      }
    }
  }
}
</script>

<style scoped>
/* 先天八司：颜色令牌见 styles/creation-theme.css */
.attribute-allocation-container {
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  max-width: 1080px;
  margin: 0 auto;
}

.alloc-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.alloc-title h2 {
  margin: 0;
  font-family: var(--cc-calligraphy);
  font-size: 1.9rem;
  font-weight: 400;
  letter-spacing: 0.12em;
  color: var(--cc-text);
}

.alloc-title p {
  margin: 0.2rem 0 0;
  font-size: 0.78rem;
  letter-spacing: 0.12em;
  color: var(--cc-text-3);
}

.alloc-title .alloc-origin-bonus {
  color: var(--cc-accent, #b8894a);
  letter-spacing: 0.04em;
}

.alloc-actions {
  display: flex;
  gap: 0.5rem;
}

.attributes-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.7rem 0.85rem;
}

.attribute-card {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  min-height: 112px;
  padding: 0.8rem 1.05rem;
  border: 1px solid var(--cc-border);
  border-radius: 10px;
  background: var(--cc-surface);
  transition: border-color 0.25s ease, background 0.25s ease, box-shadow 0.25s ease;
}

.attribute-card:hover {
  background: var(--cc-surface-2);
}

.attribute-card.active {
  border-color: rgba(var(--cc-gold-rgb), 0.35);
}

.attribute-card.maxed {
  border-color: rgba(var(--cc-gold-rgb), 0.7);
  box-shadow: 0 0 20px -8px rgba(var(--cc-gold-rgb), 0.7);
}

/* 属性主体 */
.attr-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.attr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.attr-name {
  font-size: 1rem;
  font-weight: 600;
  letter-spacing: 0.15em;
  color: var(--cc-text);
}

.attr-stepper {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
  padding: 2px;
  border: 1px solid var(--cc-border);
  border-radius: 8px;
  background: var(--cc-inset);
}

.step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--cc-text-2);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.step-btn:hover:not(:disabled) {
  background: var(--cc-surface-hover);
  color: var(--cc-accent);
}

.step-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.step-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px rgba(var(--cc-accent-rgb), 0.45);
}

.attr-value {
  min-width: 1.8rem;
  text-align: center;
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--cc-gold);
  font-variant-numeric: tabular-nums;
}

.attr-pips {
  display: grid;
  /* 单项上限 20，点数条按 20 段铺一行（每段约 1/20 卡片宽） */
  grid-template-columns: repeat(20, 1fr);
  gap: 2px;
}

.pip {
  height: 4px;
  border-radius: 1px;
  background: var(--cc-divider);
  transition: background 0.25s ease, box-shadow 0.25s ease;
}

.pip.on {
  background: linear-gradient(90deg, rgba(var(--cc-gold-rgb), 0.7), var(--cc-gold));
  box-shadow: 0 0 6px rgba(var(--cc-gold-rgb), 0.45);
}

.attr-desc {
  margin: 0;
  font-size: 0.74rem;
  line-height: 1.45;
  color: var(--cc-text-2);
}

@media (max-width: 720px) {
  .attributes-grid {
    grid-template-columns: 1fr;
  }

  .alloc-title h2 {
    font-size: 1.5rem;
  }

  .alloc-actions {
    width: 100%;
  }

  .alloc-actions .cc-btn {
    flex: 1;
  }
}
</style>
