<template>
  <div class="apb">
    <!-- 顶部：整体观察 -->
    <header class="apb-head">
      <div>
        <h3 class="apb-title">{{ t('统一 API 池') }}</h3>
        <p class="apb-sub">
          {{ t('所有 API 集中在这里；下面每个功能点都能自由选择其中任意一个。') }}
        </p>
      </div>
    </header>

    <ul v-if="result.poolNotes.length" class="apb-notes">
      <li v-for="note in result.poolNotes" :key="note">
        <AlertTriangle :size="13" />
        <span>{{ note }}</span>
      </li>
    </ul>

    <!-- 一、所有 API 列表 -->
    <section class="apb-section">
      <h4 class="apb-section-title">{{ t('所有 API') }}<span class="apb-count">{{ profiles.length }}</span></h4>
      <ul class="apb-pool">
        <li v-for="p in profiles" :key="p.apiId" class="apb-api" :class="{ off: !p.enabled }">
          <span class="apb-api-icon">
            <img v-if="PROVIDER_ICONS[p.provider]" :src="PROVIDER_ICONS[p.provider]" :alt="p.provider" />
            <Server v-else :size="16" />
          </span>
          <span class="apb-api-main">
            <span class="apb-api-name">{{ p.name }}</span>
            <span class="apb-api-model">{{ providerName(p.provider) }} · {{ p.model }}</span>
          </span>
          <span class="apb-tags">
            <span v-for="tag in p.tags" :key="tag" class="apb-tag">{{ tag }}</span>
          </span>
          <span class="apb-api-used">
            <span v-if="functionsUsing(p.apiId).length" class="apb-used-text">
              {{ functionsUsing(p.apiId).map((f) => FUNCTION_NAMES[f]).join(' / ') }}
            </span>
            <span v-else class="apb-unused">{{ t('未分配') }}</span>
          </span>
        </li>
        <li v-if="!profiles.length" class="apb-empty">{{ t('还没有配置任何 API。') }}</li>
      </ul>
    </section>

    <!-- 二、功能分配（生成方式归入主流程） -->
    <section class="apb-section">
      <h4 class="apb-section-title">{{ t('功能分配') }}<span class="apb-count">{{ functionRows.length }}</span></h4>
      <ul class="apb-fns">
        <li v-for="row in functionRows" :key="row.type" class="apb-fn">
          <div class="apb-fn-head">
            <div class="apb-fn-info">
              <span class="apb-fn-name">{{ row.label }}</span>
              <span class="apb-fn-why">{{ row.why }}</span>
            </div>
            <div class="apb-fn-pick">
              <span class="apb-pick-label">{{ t('使用') }}</span>
              <select
                class="apb-select"
                :value="row.currentApiId"
                :aria-label="row.label"
                @change="onAssign(row.type, ($event.target as HTMLSelectElement).value)"
              >
                <option value="default">{{ t('跟随默认 / 主流程') }}</option>
                <optgroup v-if="compatible(row.type).length" :label="t('可用渠道')">
                  <option v-for="p in compatible(row.type)" :key="p.apiId" :value="p.apiId" :disabled="!p.enabled">
                    {{ p.name }}{{ p.enabled ? '' : t('（已停用）') }}
                  </option>
                </optgroup>
                <optgroup v-if="incompatible(row.type).length" :label="t('渠道不匹配（会退回默认）')">
                  <option v-for="p in incompatible(row.type)" :key="p.apiId" :value="p.apiId">
                    {{ p.name }} · {{ p.model }}
                  </option>
                </optgroup>
              </select>
            </div>
          </div>

          <!-- 生成方式：设置项归属于主流程 -->
          <template v-if="row.type === 'main'">
            <GenerationSettingsPanel :manager="manager" />
            <!-- [自动 NSFW 切换] 正文专属：严/宽双通道按剧情自动换，两套预设各自独立 -->
            <div class="apb-nsfw">
              <AutoNsfwPanel />
            </div>
          </template>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, Server } from 'lucide-vue-next';
import { FUNCTION_NAMES, PROVIDER_ICONS } from '@/shared/data/apiProviders';
import { providerName, type useApiManager } from '@/app/composables/useApiManager';
import type { APIUsageType } from '@/app/stores/apiManagementStore';
import { FUNCTION_NEEDS, advise, type ApiCapabilities } from '@/engine/ai/apiAdvisor';
import { useI18n } from '@/ui/i18n';
import { toast } from '@/shared/utils/toast';
import AutoNsfwPanel from '@/ui/components/dashboard/AutoNsfwPanel.vue';
import GenerationSettingsPanel from '@/ui/components/dashboard/GenerationSettingsPanel.vue';

defineOptions({ name: 'ApiPoolBoard' });

const props = defineProps<{ manager: ReturnType<typeof useApiManager> }>();

const { t } = useI18n();
const manager = props.manager;
const store = manager.store;

/** 分配表：type → apiId */
const assignments = computed<Partial<Record<APIUsageType, string>>>(() => {
  const map: Partial<Record<APIUsageType, string>> = {};
  for (const a of store.apiAssignments) map[a.type] = a.apiId;
  return map;
});

const result = computed(() =>
  advise({
    apis: store.apiConfigs,
    assignments: assignments.value,
  })
);

const profiles = computed<ApiCapabilities[]>(() => result.value.profiles);
const functionRows = computed(() =>
  (Object.keys(FUNCTION_NEEDS) as APIUsageType[]).map((type) => ({
    type,
    label: FUNCTION_NAMES[type],
    why: FUNCTION_NEEDS[type].why,
    currentApiId: assignments.value[type] ?? 'default',
  }))
);

/** 某个 API 被哪些功能使用了 */
function functionsUsing(apiId: string): APIUsageType[] {
  const map = assignments.value;
  return (Object.keys(map) as APIUsageType[]).filter((type) => map[type] === apiId);
}

function compatible(type: APIUsageType): ApiCapabilities[] {
  const kind = FUNCTION_NEEDS[type].kind;
  return profiles.value.filter((p) => p.kind === kind);
}

function incompatible(type: APIUsageType): ApiCapabilities[] {
  const kind = FUNCTION_NEEDS[type].kind;
  return profiles.value.filter((p) => p.kind !== kind);
}

function onAssign(type: APIUsageType, apiId: string) {
  try {
    store.assignAPI(type, apiId);
    const name = apiId === 'default' ? t('默认 / 主流程') : store.apiConfigs.find((x) => x.id === apiId)?.name ?? apiId;
    toast.success(`${FUNCTION_NAMES[type]} → ${name}`);
  } catch (e) {
    toast.error((e as Error).message);
  }
}

</script>

<style scoped>
.apb {
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
  padding-bottom: 1.2rem;
}

.apb-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.2rem 0.25rem 0.9rem;
  border-bottom: 1px solid var(--gm-line);
}

.apb-title {
  margin: 0 0 0.3rem;
  font-family: var(--cc-calligraphy);
  font-size: 20px;
  letter-spacing: 0.04em;
  color: var(--cc-text);
}

.apb-sub {
  margin: 0;
  max-width: 62ch;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--cc-text-3);
}

.apb-notes {
  margin: 0;
  padding: 0.7rem 0.9rem;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  border: 1px solid rgba(var(--cc-warning-rgb), 0.28);
  border-radius: var(--fx-radius-sm, 5px);
  background: rgba(var(--cc-warning-rgb), 0.07);
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--cc-text-2);
}

.apb-notes li {
  display: flex;
  align-items: flex-start;
  gap: 0.45rem;
}

.apb-notes svg {
  flex-shrink: 0;
  margin-top: 0.2em;
  color: var(--cc-warning);
}

.apb-section {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.apb-section-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--cc-text-2);
  text-transform: none;
}

.apb-count {
  padding: 0 0.4rem;
  border-radius: 99px;
  background: var(--gm-block-2);
  font-size: 11px;
  font-weight: 400;
  color: var(--cc-text-3);
}

/* ---------- API 池 ---------- */
.apb-pool {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.apb-api {
  display: grid;
  grid-template-columns: auto minmax(0, 1.1fr) minmax(0, 1.4fr) minmax(0, 1fr);
  align-items: center;
  gap: 0.7rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block);
}

.apb-api.off {
  opacity: 0.55;
}

.apb-api-icon {
  display: inline-flex;
  width: 26px;
  height: 26px;
  align-items: center;
  justify-content: center;
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block-2);
  color: var(--cc-text-3);
}

.apb-api-icon img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.apb-api-main {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.apb-api-name {
  font-size: 13.5px;
  color: var(--cc-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.apb-api-model {
  font-size: 11.5px;
  color: var(--cc-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.apb-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.28rem;
  min-width: 0;
}

.apb-tag {
  padding: 0.1rem 0.4rem;
  border: 1px solid var(--cc-border);
  border-radius: 99px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--cc-text-3);
  white-space: nowrap;
}

.apb-api-used {
  font-size: 11.5px;
  color: var(--cc-text-2);
  text-align: right;
  min-width: 0;
}

.apb-used-text {
  color: var(--cc-gold);
}

.apb-unused {
  color: var(--cc-text-3);
  opacity: 0.7;
}

.apb-empty {
  padding: 1rem;
  font-size: 12.5px;
  color: var(--cc-text-3);
}

/* ---------- 功能行 ---------- */
.apb-fns {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.apb-fn {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  padding: 0.75rem 0.85rem;
  border: 1px solid var(--cc-border);
  border-left: 2px solid rgba(var(--cc-gold-rgb), 0.28);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block);
}

.apb-fn-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.apb-fn-info {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}

.apb-fn-name {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 14px;
  color: var(--cc-text);
}

.apb-fn-why {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--cc-text-3);
}

.apb-fn-pick {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-shrink: 0;
}

.apb-pick-label {
  font-size: 11.5px;
  color: var(--cc-text-3);
}

.apb-select {
  min-width: 190px;
  max-width: 260px;
  padding: 0.35rem 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: var(--fx-radius-sm, 5px);
  background: var(--gm-block-2);
  color: var(--cc-text);
  font-size: 12.5px;
}

.apb-select:focus {
  outline: none;
  border-color: rgba(var(--cc-accent-rgb), 0.6);
}

/* ---------- 正文专属：自动 NSFW 切换 ---------- */
.apb-nsfw {
  margin-top: 0.15rem;
  padding-top: 0.5rem;
  border-top: 1px dashed var(--gm-line);
}

@media (max-width: 900px) {
  .apb-api {
    grid-template-columns: auto minmax(0, 1fr);
    row-gap: 0.4rem;
  }

  .apb-tags,
  .apb-api-used {
    grid-column: 1 / -1;
    text-align: left;
  }

  .apb-fn-head {
    flex-direction: column;
  }

  .apb-select {
    width: 100%;
    max-width: none;
  }
}
</style>
