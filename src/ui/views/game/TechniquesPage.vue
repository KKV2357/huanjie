<template>
  <div class="tech-page">
    <PageTabs v-model="tab" :tabs="tabs" label="功法分类">
      <label v-if="tab === 'skills'" class="gm-search tech-search">
        <Search :size="15" />
        <input v-model="query" class="cc-input" type="search" placeholder="搜索法术" aria-label="搜索" />
      </label>
    </PageTabs>

    <!-- 功法 -->
    <div v-if="tab === 'practice'" class="practice">
      <EmptyState
        v-if="!current"
        glyph="法"
        title="尚未修习功法"
        :desc="books.length ? '从下面挑一部设为主修' : '功法多从奇遇、宗门藏经阁或坊市得来'"
      />

      <div v-else class="practice-grid">
        <div class="practice-main">
        <section class="banner" :style="{ '--quality': tierToneOf(current) }">
          <ProgressRing :percent="progressOf(current)" :size="96" :tone="progressOf(current) >= 100 ? 'hot' : 'accent'" />
          <div class="banner-main">
            <p class="banner-label">
              主修功法
              <SealBadge v-if="isCultivating(current)" tone="seal">修炼中</SealBadge>
            </p>
            <QualityText tag="h2" class="banner-name" :quality="tierQualityOf(current)">{{ current.名称 }}</QualityText>
            <p class="banner-meta">
              <span class="tier-chip" :style="{ '--tier-fg': tierToneOf(current) }">{{ tierText(current) }}</span> · 经验 {{ xpText(current) }}（{{ progressOf(current) }}%）
              <span v-for="t in tagsOf(current)" :key="t" class="el-tag" :style="{ '--el': elementColor(t) }">{{ t }}属性</span>
            </p>
            <!-- [功法分层] 第几层 / 共几个节点（含修满才进的大成），以及本层累计的修炼速度 -->
            <p class="banner-layer">
              <span class="layer-pill">第 {{ curLayer(current) }} / {{ layerTotal(current) }} 层</span>
              <!-- [R56] 没速度就不写「不增修炼速度」这种废话 -->
              <span v-if="speedBonus(current) > 0" class="layer-speed">修炼速度 +{{ speedBonus(current) }}%（累计）</span>
              <span v-if="curLayer(current) >= totalLayers(current) && progressOf(current) >= 100" class="layer-speed">已至大成</span>
            </p>
            <!-- 修到当前层累计生效的属性加成 -->
            <p v-if="currentBonuses(current).length" class="banner-bonus">
              <span v-for="t in currentBonuses(current)" :key="t" class="bonus-chip">{{ t }}</span>
            </p>
            <!-- [R52/R54] 品级定「几样 × 20%」，层数定「能修到哪一境」 -->
            <p class="banner-slot">
              <span class="slot-chip">{{ slotText(current) }}</span>
            </p>
            <!-- [R56] 描述是模板句（属性 / 境界天花板 / 所需灵根）；品级在上一层 chip 里，不进描述 -->
            <p class="banner-desc">{{ descOf(current) }}</p>
            <p v-if="flavorOf(current)" class="banner-flavor">{{ flavorOf(current) }}</p>
            <ul v-if="flattenEffect(current.功法效果).length" class="effects">
              <li v-for="e in flattenEffect(current.功法效果)" :key="e" class="gm-chip">{{ e }}</li>
            </ul>
          </div>
        </section>

        <div class="acts">
          <button type="button" class="cc-btn primary" @click="notify('cultivate')"><Flame :size="15" /><span>修炼</span></button>
          <button type="button" class="cc-btn" @click="notify('secluded_cultivation')"><Moon :size="15" /><span>闭关</span></button>
          <button type="button" class="cc-btn" @click="deepCultivate"><Hourglass :size="15" /><span>深修</span></button>
          <button v-if="progressOf(current) >= 100" type="button" class="cc-btn breakthrough" @click="notify('breakthrough')">
            <Zap :size="15" /><span>突破</span>
          </button>
          <span class="spacer"></span>
          <button type="button" class="cc-btn ghost" :disabled="unequipping" @click="unequip(current)"><LogOut :size="15" /><span>卸下</span></button>
        </div>
        <p class="acts-note">以上按钮只会把意图告诉天道（下回合随输入发出），数值变化由剧情推演决定。</p>
        </div>

        <section class="route-sec">
          <header class="gm-sec-head">
            <span class="gm-sec-seal">层</span>
            <h3>功法层级</h3>
            <span class="aside">第 {{ curLayer(current) }} / {{ layerTotal(current) }} 层</span>
          </header>
          <p class="layer-hint route-hint">每层只列<b>该层新增</b>的加成；修到该层时，此前各层累计生效。修满 100% 进入最后一重「大成」。</p>
          <!-- 功法按层走：第一层、第二层……不写名字，层里只讲速度与加成 -->
          <ol class="route">
            <li
              v-for="l in practiceLayerRows"
              :key="l.层"
              class="node"
              :class="{ on: l.层 <= curLayer(current), now: l.层 === curLayer(current) }"
            >
              <span class="node-dot">{{ l.层 }}</span>
              <div class="node-body">
                <p class="node-title">
                  <b>第 {{ l.层 }} 层</b>
                  <SealBadge v-if="l.大成" tone="gold">大成</SealBadge>
                  <SealBadge v-if="l.层 === curLayer(current)" tone="good">当前</SealBadge>
                  <SealBadge v-else-if="l.层 < curLayer(current)" tone="muted">已修</SealBadge>
                  <SealBadge v-else tone="muted">未达</SealBadge>
                </p>
                <p v-if="l.speedGain > 0 || l.bonusLines.length" class="node-cost">
                  <!-- [R56] 加什么就显示什么：速度也算一样，没给就不写 -->
                  <span v-if="l.speedGain > 0" class="bonus-chip speed">修炼速度 +{{ l.speedGain }}%</span>
                  <span v-for="t in l.bonusLines" :key="t" class="bonus-chip">{{ t }}</span>
                </p>
              </div>
            </li>
          </ol>
        </section>
      </div>

      <!-- 囊中书目：一部一行，看得清品级与进度再决定要不要换主修 -->
      <section v-if="books.length" class="book-sec">
        <header class="gm-sec-head">
          <span class="gm-sec-seal">书</span>
          <h3>囊中功法</h3>
          <span class="aside">共 {{ books.length }} 部</span>
        </header>
        <ul class="gm-list">
          <li v-for="b in books" :key="b.物品ID">
            <div class="gm-row book-row" :style="{ '--tone': tierToneOf(b) }">
              <span class="gm-disc" :style="{ '--tone': tierToneOf(b) }"><BookOpen :size="17" /></span>
              <span class="gm-row-main">
                <span class="gm-row-title">
                  <QualityText :quality="tierQualityOf(b)">{{ b.名称 }}</QualityText>
                  <SealBadge v-if="b.已装备" tone="seal">主修</SealBadge>
                  <SealBadge v-else-if="!canPracticeBook(b)" tone="bad">灵根不契</SealBadge>
                </span>
                <span class="gm-row-sub">
                  <span class="tier-chip" :style="{ '--tier-fg': tierToneOf(b) }">{{ tierText(b) }}</span> · {{ totalLayers(b) }} 层 · {{ progressOf(b) }}%
                  <span v-for="t in tagsOf(b)" :key="t" class="el-tag" :style="{ '--el': elementColor(t) }">{{ t }}</span>
                </span>
                <span class="gm-row-sub book-line">{{ canPracticeBook(b) ? descOf(b) : rootFitText(b) }}</span>
              </span>
              <span class="gm-row-end">
                <button v-if="b.已装备" type="button" class="cc-btn small" :disabled="unequipping" @click="unequip(b)">
                  <LogOut :size="14" /><span>卸下</span>
                </button>
                <button
                  v-else
                  type="button"
                  class="cc-btn small"
                  :disabled="equipping || !canPracticeBook(b)"
                  @click="setMain(b)"
                >
                  <Star :size="14" /><span>{{ canPracticeBook(b) ? '设为主修' : '灵根不契' }}</span>
                </button>
              </span>
            </div>
          </li>
        </ul>
      </section>
    </div>

    <!-- 法术：一栏一类，消耗与描写并成一句，不再另开详情 -->
    <div v-else class="spell-pane">
      <EmptyState v-if="!mastered.length" glyph="术" title="尚未习得法术" desc="学会一部功法，它附带的法术会自动登记到这里" />
      <EmptyState v-else-if="!filteredSkills.length" glyph="寻" title="没有符合的法术" compact>
        <button type="button" class="cc-btn small" @click="query = ''">清除搜索</button>
      </EmptyState>
      <template v-else>
        <p class="spell-note">
          共 {{ mastered.length }} 个法术 · 可用 {{ usableCount }} 个 · 未解锁 {{ mastered.length - usableCount }} 个
          <span class="spell-note-hint">锁定的法术已随功法登记，修到对应层数即解锁</span>
        </p>
        <ul class="gm-list">
          <li v-for="(sk, i) in filteredSkills" :key="sk.技能名称 + sk.来源 + i">
            <div class="gm-row spell-row" :class="{ locked: isLocked(sk) }">
              <span class="gm-row-main">
                <span class="gm-row-title">
                  {{ sk.技能名称 }}
                  <SealBadge v-if="isLocked(sk)" tone="muted"><Lock :size="11" />锁定</SealBadge>
                  <SealBadge v-else :tone="gradeTone(gradeOf(sk))">{{ gradeOf(sk) }}</SealBadge>
                  <SealBadge :tone="rankTone(rankOf(sk))">{{ rankOf(sk) }}</SealBadge>
                  <span v-for="t in tagsOf(sk)" :key="t" class="el-tag" :style="{ '--el': elementColor(t) }">{{ t }}</span>
                </span>
                <span class="gm-row-sub spell-line">{{ spellLine(sk) }}</span>
                <span v-if="isLocked(sk)" class="gm-row-sub lock-hint">{{ lockHint(sk) }}，修到那一步便能施展</span>
              </span>
              <span v-if="!isLocked(sk)" class="gm-row-end">
                <span class="spell-uses" :title="gradeCostHint(sk)">施展 {{ usesOf(sk) }} 次</span>
                <button
                  type="button"
                  class="cc-btn small draw-btn"
                  title="备好符纸符墨，把这门法术画成符篆"
                  @click="drawTalisman(sk)"
                >
                  画符
                </button>
              </span>
            </div>
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { BookOpen, Flame, Hourglass, Lock, LogOut, Moon, Search, Star, Zap } from 'lucide-vue-next';
import type { TechniqueItem } from '@/schema/game';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { EnhancedActionQueueManager } from '@/shared/utils/enhancedActionQueue';
import { qualityTone } from '@/engine/prompt/qualityTone';
import {
  canPractice,
  elementColorOf,
  elementRequirementText,
  missingRootsOf,
  normalizeTechniqueTags,
} from '@/shared/data/spiritRoots';
import { rootElementsOf } from '@/engine/rules/character/spiritRootAccess';
import { flattenEffect, toNumber } from '@/shared/utils/gameDisplay';
import {
  currentLayerOf,
  layersOf,
  nextGradeHint,
  spellGradeOf,
  speedBonusAtLayer,
  speedGainAtLayer,
  totalLayersOf,
  type SpellGrade,
} from '@/engine/rules/technique/techniqueLayers';
import { bookProgressPct, experienceText } from '@/engine/rules/technique/techniqueExperience';
import { GRADE_COST_TEXT, usesOf } from '@/engine/rules/technique/spellGrade';
import { rankOf } from '@/engine/rules/technique/spellRank';
import { techniqueDescOf, techniqueFlavorOf } from '@/engine/rules/technique/techniqueDesc';
import { queueGameAction } from '@/shared/utils/actionTexts';
import { bonusText, normalizeBookBonuses, techniqueTierOfBook, type LayerBonus } from '@/engine/rules/technique/techniqueBonus';
import { techniqueTierText } from '@/shared/data/techniqueTiers';
import { TECHNIQUE_SPEED_BONUS_CAP } from '@/engine/rules/technique/cultivationSpeedCalculator';
import { slotUsageText, techniqueSlotUsageOf } from '@/engine/rules/technique/techniqueBonusApply';
import { spellSentence } from '@/engine/rules/technique/spellEffect';
import { toast } from '@/shared/utils/toast';
import { askQuantity, confirmDialog } from '@/app/composables/useDialog';
import PageTabs from '@/ui/components/game/PageTabs.vue';
import EmptyState from '@/ui/components/game/EmptyState.vue';
import ProgressRing from '@/ui/components/game/ProgressRing.vue';
import QualityText from '@/ui/components/game/QualityText.vue';
import SealBadge from '@/ui/components/game/SealBadge.vue';

defineOptions({ name: 'TechniquesPage' });

const gs = useGameStateStore();
const characterStore = useCharacterStore();

// 旧存档把消耗写成百分比，按当前上限折成点数才能算伤害
const spellVitals = computed(() => {
  const a = (gs.attributes || {}) as Record<string, any>;
  return {
    法力: Number(a.法力?.上限 ?? 0),
    血量: Number(a.血量?.上限 ?? 0),
    神识: Number(a.神识?.上限 ?? 0),
  };
});

type Book = TechniqueItem & { 解锁需要熟练度?: number };

const books = computed<Book[]>(() =>
  Object.entries((gs.inventory as any)?.物品 || {})
    .filter(([, v]: [string, any]) => v && v.类型 === '功法')
    .map(([id, v]) => ({ ...(v as Book), 物品ID: (v as Book).物品ID || id })),
);
const current = computed(() => books.value.find((b) => b.已装备) || null);
const mastered = computed<any[]>(() => (Array.isArray(gs.masteredSkills) ? gs.masteredSkills : []));

const tab = ref<'practice' | 'skills'>('practice');
const tabs = computed(() => [
  { key: 'practice', label: '功法', count: books.value.length },
  { key: 'skills', label: '法术', count: mastered.value.length },
]);

const query = ref('');

// ─── 五行属性标签与灵根契合 ───
// 灵根属性来自存档（血灵根这类只写名字的由 parseRootElements 反解）
const playerElements = computed(() => rootElementsOf(gs.character));
// [R53] 用 normalizeTechniqueTags（五行 + 复合）而不是 normalizeElementTags（只认五行），
// 否则「风」「雷」这类标签会被整条丢掉，页面把它当成无属性功法、文案还写「通用功法」。
const tagsOf = (book: { 属性标签?: string[]; 属性?: string[] }) =>
  normalizeTechniqueTags(book?.属性标签 ?? book?.属性 ?? []);
const elementColor = (e: string) => elementColorOf(e);
const canPracticeBook = (book: Book) =>
  canPractice(playerElements.value, book.属性标签 ?? (book as any).属性 ?? [], { universal: !!book.通用 });
/**
 * 契合说明。
 * [R53] 判定从「有交集」改成「全备」：复合功法（风=水+金）必须两系俱全，
 * 所以不契时要明确点出**缺哪几系**，只写「无一处相通」会让人摸不着头脑。
 */
const rootFitText = (book: Book) => {
  const tags = tagsOf(book);
  const mine = playerElements.value;
  if (book.通用 || !tags.length) return '通用功法，任何灵根皆可修习。';
  if (!mine.length) return '你的灵根属性未知，无法判断是否契合。';
  const need = elementRequirementText(tags);
  if (canPracticeBook(book)) {
    return `契合：此法属「${tags.join('、')}」，需${need}灵根，你的灵根（${mine.join('、')}）俱全，可以修习。`;
  }
  const miss = missingRootsOf(mine, tags);
  return `不契：此法属「${tags.join('、')}」，需${need}灵根；你的灵根为「${mine.join('、')}」，缺${miss.join('、')}，强修必致经脉逆行。`;
};

// ─── 展示辅助 ───
/** 完成度（0-100）：以 经验值 为准，旧档没有经验值时按 修炼进度 折算 */
const progressOf = (b: Book) => bookProgressPct(b);
/** 「2,340 / 7,470」——经验是具体点数，直接给数比只给百分比清楚 */
const xpText = (b: Book) => experienceText(b);
const isCultivating = (b: Book) => (gs.cultivation as any)?.修炼功法?.物品ID === b.物品ID;

// ─── [功法分层] 层数与法术等级 ───
/** 当前境界：只用于展示，不再参与层级放行（境界锁已删除） */
const playerRealm = computed(() => {
  const a: any = (gs as any).attributes ?? (gs.character as any)?.属性;
  const r: any = a?.境界 ?? (gs.character as any)?.境界;
  return String(r?.名称 ?? r ?? '');
});
const totalLayers = (b: Book) => totalLayersOf(b);
/** 层级总数就是 总层数：最后一层是修满才进的大成 */
const layerTotal = (b: Book) => totalLayersOf(b);
const curLayer = (b: Book) => currentLayerOf(b, playerRealm.value);
const layers = (b: Book) => layersOf(b);
const speedBonus = (b: Book) => {
  const flat = toNumber((b as any).修炼速度加成 ?? (b as any).效果?.修炼速度加成);
  const raw = Math.max(0, flat) + speedBonusAtLayer(b, curLayer(b));
  // 与修炼速度计算器同一口径：全书（书本自带 + 各层之和）硬顶 20%
  return Math.min(TECHNIQUE_SPEED_BONUS_CAP * 100, raw);
};
/** [R52] 槽位占用：「属性 2/3 项 · 额度 32/60%」（品级由 tierText 单独展示，这里不重复） */
const slotText = (b: Book) =>
  slotUsageText(techniqueSlotUsageOf(b, curLayer(b)), { withTier: false });
/** [R54] 品级：「精良 · 可修至金丹」——层数是唯一驱动 */
const tierText = (b: Book) => techniqueTierText(techniqueTierOfBook(b));
/**
 * [R54] 品级标签的配色取自**品级**，不取存档里的 品质。
 * 存档里的 quality 可能是模型随手写的（甚至出现「神话 + 3 层」这种矛盾），
 * 而品级是层数算出来的，颜色跟着它走才不会出现「精良却涂成神话红」。
 */
const tierQualityOf = (b: Book) => techniqueTierOfBook(b).key;
const tierToneOf = (b: Book) => qualityTone(tierQualityOf(b));
/**
 * [R56] 功法描述一律用现算的模板句：「此法为风属性功法，可修炼至金丹期，需身具金灵根和水灵根者方可修炼。」
 * 品级不进描述（页面另有品级 chip），模型写的原文只当风味注（`flavorOf`）。
 */
const descOf = (b: Book) => techniqueDescOf(b);
const flavorOf = (b: Book) => techniqueFlavorOf(b);
/**
 * 一本书每层的加成表：`层级[i].加成` 有就用，缺的层由 `normalizeBookBonuses` 按品阶 + 主题补。
 * 用 Map 缓存，避免模板里每渲染一行就重算一遍（一本书 9 层 × N 次重渲染很浪费）。
 */
const bonusTableCache = new Map<string, Map<number, LayerBonus[]>>();
const bonusTable = (b: Book | null): Map<number, LayerBonus[]> => {
  if (!b) return new Map();
  const key = b.物品ID || b.名称;
  let hit = bonusTableCache.get(key);
  if (!hit) {
    hit = normalizeBookBonuses(b);
    bonusTableCache.set(key, hit);
  }
  return hit;
};
/** 修到第 layer 层时累计生效的加成（同类型同目标求和） */
const bonusSumAt = (b: Book | null, layer: number): string[] => {
  const table = bonusTable(b);
  const sum = new Map<string, LayerBonus>();
  for (let i = 1; i <= layer; i += 1) {
    for (const bonus of table.get(i) || []) {
      const k = `${bonus.类型}|${bonus.目标 ?? ''}`;
      const prev = sum.get(k);
      if (prev) prev.数值 = Math.round((prev.数值 + bonus.数值) * 10) / 10;
      else sum.set(k, { ...bonus });
    }
  }
  return [...sum.values()].map(bonusText);
};
/** 当前层累计加成（修炼页横幅） */
const currentBonuses = (b: Book) => bonusSumAt(b, curLayer(b));
/**
 * 层级列表的展示行：**本层新增**的修炼速度 + 本层给的属性加成。
 * [R56] 速度取 30/70 曲线后的本层增量（不是原始逐层值，也不是累计值），
 * 与「加什么显示什么」对齐；一层什么都没给就不渲染任何 chip。
 */
const layerRowsOf = (b: Book | null) => {
  if (!b) return [];
  const table = bonusTable(b);
  return layers(b).map((l) => ({
    ...l,
    speedGain: speedGainAtLayer(b, l.层),
    bonusLines: (table.get(l.层) || []).map(bonusText),
  }));
};
/** 修炼页的层级行：把当前主修功法的每层加成算好 */
const practiceLayerRows = computed(() => layerRowsOf(current.value));

const gradeOf = (sk: any): SpellGrade => spellGradeOf(sk);
/** 等级色调：初识灰、掌握蓝灰、精通金、化境朱 */
const gradeTone = (g: SpellGrade): 'seal' | 'gold' | 'accent' | 'muted' =>
  g === '化境' ? 'seal' : g === '精通' ? 'gold' : g === '掌握' ? 'accent' : 'muted';

/** 阶的色调：低阶灰、中阶蓝灰、高阶金、上阶朱 */
const rankTone = (r: string): 'seal' | 'gold' | 'accent' | 'muted' =>
  r === '上阶' ? 'seal' : r === '高阶' ? 'gold' : r === '中阶' ? 'accent' : 'muted';

/** 悬停说明：这一档扣几成法力，还差多少次下一档 */
const gradeCostHint = (sk: any): string => {
  const grade = gradeOf(sk);
  const next = nextGradeHint(sk);
  return `${grade}扣${GRADE_COST_TEXT[grade]}法力${next ? `；${next}` : ''}`;
};

/** 画符：不在这里扣材料，只记一笔行动，下回合由 AI 按符纸符墨与法力结账 */
const drawTalisman = (sk: any) => {
  queueGameAction('draw_talisman', String(sk?.技能名称 || ''));
  toast.success('已记入行动，下回合随输入发出');
};

// ─── 修炼操作：只通知 AI ───
const notify = (kind: 'cultivate' | 'secluded_cultivation' | 'breakthrough') => {
  if (!current.value) return;
  queueGameAction(kind, current.value.名称);
  toast.success('已记入行动，下回合随输入发出');
};

const deepCultivate = async () => {
  if (!current.value) return;
  const days = await askQuantity({
    title: '深度修炼',
    itemName: `《${current.value.名称}》`,
    message: '闭门不出，专心修炼若干天。时间会随剧情推进。',
    max: 365,
    maxLabel: '最多',
    unit: '天',
    defaultValue: 7,
    presets: [1, 7, 30, 90, 180, 365].map((d) => ({ label: `${d}天`, value: d })),
    confirmText: '开始深修',
  });
  if (!days) return;
  queueGameAction('deep_cultivation', current.value.名称, { days });
  toast.success(`已记入 ${days} 天深修，下回合随输入发出`);
};

const unequipping = ref(false);
const unequip = async (b: Book) => {
  const ok = await confirmDialog({
    title: '卸下功法',
    message: `卸下《${b.名称}》？修炼进度（${progressOf(b)}%）会保留在功法上。`,
    confirmText: '卸下',
  });
  if (!ok) return;
  unequipping.value = true;
  try {
    if (isCultivating(b)) await EnhancedActionQueueManager.getInstance().stopCultivation(b);
    await characterStore.unequipTechnique(b.物品ID);
  } finally {
    unequipping.value = false;
  }
};

const equipping = ref(false);
const setMain = async (b: Book) => {
  if (current.value && current.value.物品ID !== b.物品ID) {
    const ok = await confirmDialog({
      title: '切换功法',
      message: `当前主修《${current.value.名称}》，改为主修《${b.名称}》？原功法进度会保留。`,
      confirmText: '切换',
    });
    if (!ok) return;
  }
  equipping.value = true;
  try {
    await characterStore.equipTechnique(b.物品ID);
  } finally {
    equipping.value = false;
  }
};

// ─── 法术（含锁定态） ───
const isLocked = (sk: any) => sk?.锁定 === true;
const usableCount = computed(() => mastered.value.filter((s) => !isLocked(s)).length);
/** 锁定提示：能说「还差几层」就说得更具体（R66 之后只剩层数这一道闸） */
const lockHint = (sk: any): string => {
  const need = toNumber(sk?.解锁层);
  const book = books.value.find((b) => b.名称 === (sk?.来源 || ''));
  const nowLayer = book ? curLayer(book) : 0;
  if (need > 0) {
    return book ? `需修到第 ${need} 层（当前第 ${nowLayer} 层）` : `需修到第 ${need} 层`;
  }
  return '需满足功法解锁条件';
};

const filteredSkills = computed(() => {
  const q = query.value.trim();
  return mastered.value.filter((s) => !q || String(s.技能名称 || '').includes(q));
});

/**
 * 「消耗 3 点法力，以木行生机缠缚对手 2 秒，造成 18 点伤害。」
 * 法术栏只留这一句：招式与点数并成一行，不再另开详情面板。
 */
const spellLine = (sk: any) => spellSentence(sk, spellVitals.value);
</script>

<style scoped>
.tech-page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  height: 100%;
  min-height: 0;
  padding-top: 0.5rem;
}

.tech-search {
  width: 220px;
}

.practice {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.practice-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(360px, 1fr);
  align-items: start;
  gap: 2rem;
  padding-bottom: 1.5rem;
}

.practice-main {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.banner {
  display: flex;
  align-items: center;
  gap: 1.75rem;
  padding: 1.5rem 1.75rem;
  border: 1px solid color-mix(in srgb, var(--quality) 40%, var(--cc-border));
  border-radius: 8px;
  background: linear-gradient(100deg, color-mix(in srgb, var(--quality) 12%, transparent), transparent 65%), var(--gm-block);
}

.banner-main {
  min-width: 0;
}

.banner-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 13px;
  letter-spacing: 0.3em;
  color: var(--cc-gold);
}

.banner-name {
  margin: 0.3rem 0 0.2rem;
  font-family: var(--cc-calligraphy);
  font-size: 40px;
  font-weight: 400;
  line-height: 1.15;
  letter-spacing: 0.12em;
}

/* [功法分层] 层数一行 */
.banner-layer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin: 0.35rem 0 0;
  font-size: 12.5px;
  color: var(--cc-text-2);
}

.layer-pill {
  padding: 1px 8px;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.45);
  border-radius: 999px;
  background: rgba(var(--cc-gold-rgb), 0.08);
  color: var(--cc-gold);
  font-weight: 600;
}

.layer-speed {
  color: var(--gm-life, var(--cc-gold));
}

.layer-gate {
  color: var(--cc-text-3, var(--cc-text-2));
}

/* [R52] 槽位 / 境界天花板 */
.banner-slot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  margin: 0.35rem 0 0;
  font-size: 11.5px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.slot-chip {
  padding: 1px 7px;
  border: 1px solid var(--cc-line, rgba(255, 255, 255, 0.12));
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.03);
  white-space: nowrap;
}

/* [R54] 品级标签：常见…神话，与物品同一套八级、同一套配色 */
.tier-chip {
  display: inline-block;
  padding: 1px 8px;
  border: 1px solid var(--tier-line, var(--cc-line, rgba(255, 255, 255, 0.14)));
  border-radius: 999px;
  background: var(--tier-bg, rgba(255, 255, 255, 0.04));
  font-weight: 600;
  color: var(--tier-fg, var(--cc-gold));
  white-space: nowrap;
}

/* 层级列表 */
/* [R56] 层级列表的口径提示：每层数字都是「该层新增」 */
.layer-hint {
  margin: 0.2rem 0 0.55rem;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-3, var(--cc-text-2));
}

.layer-hint b {
  font-weight: 600;
  color: var(--cc-text-2);
}

.route-hint {
  margin: 0 0 0.6rem;
}

/* [R56] 功法描述下的风味注：模型原文里筛掉复述品级/属性/灵根之后剩下的部分 */
.banner-flavor {
  margin: 0.45rem 0 0;
  max-width: 46em;
  font-size: 13px;
  line-height: 1.8;
  color: var(--cc-text-3, var(--cc-text-2));
}

/* ---------- 每层属性加成 / 锁定法术 ---------- */
.banner-bonus,
.node-cost {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin: 0.35rem 0 0;
}

/* [R56] 修炼速度也是一样「加的属性」，单独给个颜色免得淹在属性 chip 里 */
.bonus-chip.speed {
  color: var(--gm-life, var(--cc-gold));
  border-color: rgba(var(--cc-gold-rgb), 0.35);
  background: rgba(var(--cc-gold-rgb), 0.08);
}

.bonus-chip {
  padding: 0.1rem 0.45rem;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--cc-text-2);
  background: var(--gm-chip, rgba(120, 120, 120, 0.08));
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  font-variant-numeric: tabular-nums;
}

.spell-note {
  margin: 0 0 0.5rem;
  padding: 0 0.2rem;
  font-size: 12px;
  color: var(--cc-text-3, var(--cc-text-2));
}

.spell-note-hint {
  margin-left: 0.4rem;
  opacity: 0.75;
}

.gm-row.locked {
  opacity: 0.72;
}

.lock-hint {
  color: var(--cc-text-3, var(--cc-text-2));
  font-size: 11.5px;
}

/* 法术栏：一栏一句，长句要能折行，不做截断 */
.spell-pane {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.spell-row {
  align-items: flex-start;
  padding: 0.7rem 0.85rem;
}

.spell-line {
  white-space: normal;
  line-height: 1.65;
}

/* 囊中书目：一行一部，描述句折行，右端留出换主修的按钮 */
.book-sec {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding-bottom: 1.5rem;
}

.book-row {
  align-items: flex-start;
}

.book-line {
  white-space: normal;
  line-height: 1.6;
}

.book-row .gm-row-end {
  display: flex;
  align-items: center;
}

/* 画符按钮平时隐着，鼠标落到这一行才露出来，免得每行都挂一个按钮 */
.spell-row .gm-row-end {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.spell-row .draw-btn {
  opacity: 0;
  transition: opacity 0.15s ease;
}

.spell-row:hover .draw-btn,
.spell-row .draw-btn:focus-visible {
  opacity: 1;
}

.banner-meta {
  margin: 0;
  font-size: 14px;
  color: var(--cc-text-2);
}

.banner-desc {
  max-width: 46em;
  margin: 0.7rem 0 0;
  font-size: 15px;
  line-height: 1.85;
  color: var(--cc-text);
}

.effects {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin: 0.8rem 0 0;
  padding: 0;
  list-style: none;
}

.acts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-top: 1rem;
}

.acts .spacer {
  flex: 1;
}

.cc-btn.breakthrough {
  border-color: var(--cc-seal);
  background: var(--cc-seal);
  color: var(--cc-seal-text);
}

.acts-note {
  margin: 0.5rem 0 0;
  font-size: 13px;
  color: var(--cc-text-3);
}

.route-sec {
  min-width: 0;
}

.route {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
}

.node {
  position: relative;
  display: flex;
  gap: 1rem;
  padding-bottom: 1.25rem;
}

.node::before {
  content: '';
  position: absolute;
  left: 23px;
  top: 48px;
  bottom: 0;
  width: 2px;
  background: var(--gm-line);
}

.node.on::before {
  background: linear-gradient(180deg, var(--cc-gold), rgba(var(--cc-gold-rgb), 0.25));
}

.node:last-child::before {
  display: none;
}

.node-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 48px;
  height: 48px;
  border: 1px dashed var(--cc-border-strong);
  border-radius: 50%;
  background: var(--cc-inset);
  color: var(--cc-text-3);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.node.now .node-dot {
  border-style: solid;
  box-shadow: 0 0 0 3px rgba(var(--cc-gold-rgb), 0.18), 0 0 12px -2px rgba(var(--cc-gold-rgb), 0.6);
}

.node.on .node-dot {
  border: 1px solid var(--cc-gold);
  background: radial-gradient(circle at 35% 30%, rgba(var(--cc-gold-rgb), 0.3), var(--gm-block-2) 70%);
  color: var(--cc-gold);
  box-shadow: 0 0 12px -2px rgba(var(--cc-gold-rgb), 0.5);
}

.node-body {
  flex: 1;
  min-width: 0;
  padding: 0.55rem 0.9rem 0.65rem;
  border-radius: 6px;
  background: var(--gm-block);
}

.node:not(.on) .node-body {
  opacity: 0.75;
}

.node-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}

.node-title b {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

/* [R56] 这一层给的东西（速度 + 属性），逐条 chip；一层什么都没给就不渲染 */
.node-cost {
  margin: 0.35rem 0 0;
  font-size: 13px;
}

@media (max-width: 1200px) {
  .practice-grid {
    grid-template-columns: minmax(0, 1fr);
    max-width: 900px;
  }

  .practice-main {
    position: static;
  }
}

/* ─── 五行属性标签 ─── */
.el-tag {
  --el: var(--cc-text-3);

  display: inline-flex;
  align-items: center;
  margin-left: 0.3rem;
  padding: 0 0.32rem;
  border: 1px solid color-mix(in srgb, var(--el) 45%, transparent);
  border-radius: 3px;
  background: color-mix(in srgb, var(--el) 12%, transparent);
  color: var(--el);
  font-size: 11px;
  line-height: 1.6;
  letter-spacing: 0.04em;
  vertical-align: baseline;
}

.el-tag.universal {
  --el: var(--cc-text-2);
}

/* 灵根契合说明：不契时用警示色，写在详情标题下面 */
@media (max-width: 768px) {
  .tech-search {
    width: 100%;
  }

  .banner {
    flex-direction: column;
    align-items: flex-start;
    gap: 1rem;
    padding: 1.1rem;
  }

  .banner-name {
    font-size: 32px;
  }
}
</style>
