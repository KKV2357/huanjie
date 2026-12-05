<template>
  <div class="ce-container companion-step">
    <div class="ce-tabs">
      <span class="ce-hint">{{ $t('伙伴只走自定义：姓名必填，身份、修为与背景可留空，开局时由 AI 按世界观补全。') }}</span>
      <span class="ce-toolbar-spacer"></span>
      <button type="button" class="cc-btn small" :disabled="!store.characterExtras.companion_id" @click="store.selectCompanion(null)">
        <UserMinus :size="14" />
        <span>{{ $t('不带伙伴') }}</span>
      </button>
      <span class="ce-counter" :class="{ warn: store.remainingTalentPoints < 0 }">
        {{ $t('剩余') }} <strong>{{ store.remainingTalentPoints }}</strong>
      </span>
    </div>

    <div ref="scrollRef" class="ce-scroll">
      <section class="ce-group">
        <button type="button" class="ce-collapsible-head" @click="customOpen = !customOpen">
          <Sparkles :size="16" style="color: var(--cc-gold)" />
          <span>
            <strong>{{ $t('自定义伙伴') }}</strong>
            <span class="ce-group-meta" style="margin-left: 0.6rem">
              {{ CUSTOM_COMPANION_COST }} {{ $t('点') }} · {{ $t('随行一名同伴') }}
            </span>
          </span>
          <ChevronDown :size="15" class="ce-group-arrow" :class="{ open: customOpen }" />
        </button>

        <div v-show="customOpen">
          <div class="ce-form">
            <label class="ce-field">
              <span class="ce-label">{{ $t('姓名') }} <span style="color: var(--cc-danger)">*</span></span>
              <input v-model="form.name" type="text" class="cc-input" :placeholder="$t('例如：林清砚')" />
            </label>
            <label class="ce-field">
              <span class="ce-label">{{ $t('身份') }}</span>
              <input v-model="form.identity" type="text" class="cc-input" :placeholder="$t('例如：没落世家的剑修 / 山神庙祝')" />
            </label>
            <label class="ce-field">
              <span class="ce-label">{{ $t('修为') }}</span>
              <input v-model="form.realm" type="text" class="cc-input" :placeholder="$t('例如：练气三层 / 凡人')" />
            </label>
            <label class="ce-field">
              <span class="ce-label">{{ $t('好感度') }}</span>
              <input type="text" class="cc-input" :value="$t('开局由剧情决定')" disabled />
            </label>
            <label class="ce-field wide">
              <span class="ce-label">{{ $t('大致背景') }}</span>
              <textarea
                v-model="form.background"
                class="cc-input ce-textarea"
                rows="4"
                maxlength="500"
                :placeholder="$t('例如：自幼与主角一同长大，三年前为寻失踪的师父独自离乡，近来在山脚重逢...')"
              ></textarea>
            </label>
          </div>
          <div class="ce-toolbar" style="padding: 0 0.8rem 0.8rem">
            <span class="ce-hint">{{ $t('至少填写姓名，其余交给 AI 在开局时补全。') }}</span>
            <span class="ce-toolbar-spacer"></span>
            <button
              type="button"
              class="cc-btn small"
              :class="{ 'ce-tab-active': isSelected(CUSTOM_COMPANION_ID) }"
              :disabled="!isSelected(CUSTOM_COMPANION_ID) && (!customValid || !canPick(CUSTOM_COMPANION_COST))"
              @click="handlePickCustom"
            >
              {{ isSelected(CUSTOM_COMPANION_ID) ? $t('取消自定义伙伴') : customValid ? canPick(CUSTOM_COMPANION_COST) ? $t('设为伙伴') : $t('点数不足') : $t('请先填写姓名') }}
            </button>
          </div>
        </div>
      </section>
    </div>

    <div class="ce-summary">
      <div class="ce-summary-head">
        <span>{{ $t('开局伙伴') }}</span>
        <strong>{{ summaryText }}</strong>
      </div>
      <p class="ce-row-desc" style="margin-top: 0.35rem">{{ summaryDesc }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ChevronDown, Sparkles, UserMinus } from 'lucide-vue-next';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import {
  CUSTOM_COMPANION_ID,
  CUSTOM_COMPANION_COST,
  isCustomCompanionValid,
  type CustomCompanion,
} from '@/shared/data/creationExtras';
import { toast } from '@/shared/utils/toast';

const store = useCharacterCreationStore();
const customOpen = ref(true);
const scrollRef = ref<HTMLElement | null>(null);
const form = reactive<CustomCompanion>({ ...store.characterExtras.custom_companion });

watch(form, (value) => {
  store.updateCustomCompanion({ ...value });
}, { deep: true });

/** 载入预设 / 外部改写时把 store 的值回填进表单，否则表单停在初始空值 */
watch(() => store.characterExtras.custom_companion, (value) => {
  const same = value.name === form.name
    && value.identity === form.identity
    && value.realm === form.realm
    && value.background === form.background;
  if (!same) Object.assign(form, value);
}, { deep: true });

const customValid = computed(() => isCustomCompanionValid(form));

function isSelected(id: string) {
  return store.characterExtras.companion_id === id;
}

/** 选自定义伙伴时，当前已占用的点数会先退回，所以比较要把 companionCost 加回来 */
function canPick(cost: number) {
  return cost <= store.remainingTalentPoints + store.companionCost;
}

function handlePickCustom() {
  if (isSelected(CUSTOM_COMPANION_ID)) {
    store.selectCompanion(null);
    return;
  }
  if (!customValid.value) {
    toast.warning('请先填写自定义伙伴的姓名。');
    return;
  }
  if (!canPick(CUSTOM_COMPANION_COST)) {
    toast.warning('天道点不足，无法选择自定义伙伴。');
    return;
  }
  store.selectCompanion(CUSTOM_COMPANION_ID);
  toast.success(`自定义伙伴「${form.name.trim()}」已加入开局`);
}

const summaryText = computed(() => {
  if (store.isCustomCompanionSelected) return `自定义：${form.name.trim() || '未命名'} · ${CUSTOM_COMPANION_COST} 点`;
  return '独行（0 点）';
});

const summaryDesc = computed(() => {
  if (store.isCustomCompanionSelected) {
    return [form.identity && `身份：${form.identity}`, form.realm && `修为：${form.realm}`, form.background]
      .filter(Boolean)
      .join('；') || '尚未填写背景，开局时由 AI 依据姓名补全。';
  }
  return '不选择伙伴则独自开局，剩余天道点可用于命格词条。';
});
</script>
