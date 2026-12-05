<template>
  <div class="world-selection-container">
    <!-- 开局方案：上一轮在最后一页存下来的整套选择，点一下回填并直接跳到预览页。
         放在世界列表之上，是因为「再开一局」的人第一眼就要找它；没存过就整块不出现。 -->
    <section
      v-if="!store.isLoading && !store.error && store.openingSnapshots.length > 0"
      class="snapshot-strip"
      :aria-label="$t('已存的开局方案')"
    >
      <div class="snapshot-strip-head">
        <History :size="14" class="snapshot-strip-icon" />
        <span class="snapshot-strip-title">{{ $t('继续上次的开局') }}</span>
        <span class="snapshot-strip-hint">{{ $t('取回后停在预览页，改完再开局') }}</span>
      </div>
      <div class="snapshot-strip-list">
        <div v-for="snap in store.openingSnapshots" :key="snap.id" class="snapshot-chip">
          <button
            type="button"
            class="snapshot-chip-main"
            :title="$t('取回这套开局方案')"
            @click="handleApplySnapshot(snap)"
          >
            <span class="snapshot-chip-title">{{ snap.title }}</span>
            <span class="snapshot-chip-sub">{{ snap.subtitle }} · {{ snapshotTimeText(snap) }}</span>
          </button>
          <button
            type="button"
            class="snapshot-chip-del"
            :aria-label="$t('删除这条开局方案')"
            :title="$t('删除')"
            @click.stop="handleDeleteSnapshot(snap)"
          >
            <Trash2 :size="12" />
          </button>
        </div>
      </div>
    </section>

    <div v-if="store.isLoading" class="cc-state">{{ $t('正在推演幻界...') }}</div>
    <div v-else-if="store.error" class="cc-state error">{{ $t('天机紊乱') }}：{{ store.error }}</div>

    <div v-else class="cc-split">
      <!-- 左侧：世界列表 -->
      <div class="cc-panel">
        <div class="cc-actions">
          <button type="button" class="cc-action" @click="isCustomModalVisible = true">
            <PenLine :size="14" />
            <span>{{ $t('自定义世界') }}</span>
          </button>
          <button type="button" class="cc-action" @click="handleAIGenerate">
            <Sparkles :size="14" />
            <span>{{ $t('AI推演') }}</span>
          </button>
        </div>

        <div class="cc-list" @mouseleave="activeWorld = store.selectedWorld ?? activeWorld">
          <div v-if="worldsList.length === 0" class="empty-list">
            <Globe2 :size="36" :stroke-width="1.25" class="empty-icon" />
            <div class="empty-text">
              {{ $t('暂无本地世界数据') }}
            </div>
          </div>
          <div
            v-else
            v-for="world in worldsList"
            :key="world.id"
            class="cc-item"
            role="button"
            tabindex="0"
            :class="{ selected: store.characterPayload.world_id === world.id }"
            @click="handleSelectWorld(world)"
            @keydown.enter.prevent="handleSelectWorld(world)"
            @mouseover="activeWorld = world"
            @focus="activeWorld = world"
          >
            <div class="cc-item-main">
              <div class="world-item-heading">
                <span class="cc-item-name">{{ world.name }}</span>
                <span class="cc-item-check" aria-hidden="true"><Check :size="11" :stroke-width="3" /></span>
              </div>
              <p class="world-item-summary">{{ getWorldSummary(world) }}</p>
              <div class="world-item-meta">
                <span class="world-item-genre" :style="{ color: genreColor(resolveWorldGenre(world)), borderColor: genreColor(resolveWorldGenre(world)) }">{{ genreLabel(resolveWorldGenre(world)) }}</span>
                <span class="world-item-era">{{ world.era || $t('时代未知') }}</span>
                <span class="world-item-type">{{ getWorldProfile(world).type }}</span>
                <span class="world-item-focus">{{ getWorldProfile(world).focus }}</span>
              </div>
            </div>
            <div v-if="world.source === 'custom'" class="cc-item-tools">
              <button type="button" class="cc-icon-btn" :title="$t('编辑此项')" @click.stop="openEditModal(world)">
                <Edit :size="13" />
              </button>
              <button type="button" class="cc-icon-btn danger" :title="$t('删除此项')" @click.stop="handleDeleteWorld(world.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 右侧：世界详情 -->
      <div class="cc-panel cc-detail">
        <div v-if="activeWorld" class="cc-detail-inner">
          <div class="cc-detail-head">
            <div class="title-block">
              <h2 class="cc-detail-title">{{ activeWorld.name }}</h2>
              <p class="cc-detail-sub">{{ activeWorld.era || $t('时代未知') }}</p>
              <div class="world-detail-meta">
                <span class="world-detail-genre" :style="{ color: genreColor(resolveWorldGenre(activeWorld)) }">{{ genreLabel(resolveWorldGenre(activeWorld)) }}</span>
                <span>{{ getWorldProfile(activeWorld).type }}</span>
                <span>{{ getWorldProfile(activeWorld).focus }}</span>
                <span>{{ activeWorld.source === 'custom' ? $t('自建') : $t('预设') }}</span>
              </div>
            </div>
          </div>
          <div class="cc-detail-rule"></div>

          <div class="cc-detail-body">
            <p>{{ activeWorld.description || $t('此界一片混沌，尚无描述。') }}</p>
          </div>
        </div>
        <div v-else class="cc-placeholder">
          {{ $t('请择一方大千世界，以定道基。') }}
        </div>
      </div>
    </div>

    <CustomCreationModal
      :visible="isCustomModalVisible"
      :title="$t('自定义世界')"
      :fields="customWorldFields"
      :validationFn="validateCustomWorld"
      @close="isCustomModalVisible = false"
      @submit="handleCustomSubmit"
    />

    <!-- 编辑模态框 -->
    <CustomCreationModal
      :visible="isEditModalVisible"
      :title="$t('编辑世界')"
      :fields="customWorldFields"
      :validationFn="validateCustomWorld"
      :initialData="editInitialData"
      @close="isEditModalVisible = false; editingWorld = null"
      @submit="handleEditSubmit"
    />

    <!-- AI推演输入弹窗 -->
    <AIPromptModal
      :visible="isAIPromptModalVisible"
      @close="isAIPromptModalVisible = false"
      @submit="handleAIPromptSubmit"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import {
  Trash2, Edit, Check, PenLine, Sparkles, Globe2, History,
} from 'lucide-vue-next';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import type { World } from '@/schema';
import { confirmDialog } from '@/app/composables/useDialog';
import { snapshotTimeText, type OpeningSnapshot } from '@/platform/storage/openingSnapshot';
import { lateFieldsHint } from '@/platform/storage/legacyRestoreHint';
import {
  WORLD_GENRE_OPTIONS,
  normalizeWorldGenre,
  resolveWorldGenre,
  genreLabel,
  genreColor,
  inferWorldGenre,
  REMOVED_LOCAL_WORLD_NAMES,
  WORLD_GENRE_RANK,
} from '@/shared/data/worldGenres';
import CustomCreationModal from '@/ui/components/character-creation/CustomCreationModal.vue';
import AIPromptModal from '@/ui/components/character-creation/AIPromptModal.vue';
import { toast } from '@/shared/utils/toast';
import { generateWithRawPrompt } from '@/engine/ai/tavernCore';
import { WORLD_ITEM_GENERATION_PROMPT } from '@/engine/prompt/assembly/tasks/gameElementPrompts';
import { parseJsonFromText } from '@/engine/parse/jsonExtract';

const store = useCharacterCreationStore();
// 详情区显示的世界：默认为已选世界，悬停时预览
const activeWorld = ref<World | null>(store.selectedWorld);
watch(() => store.selectedWorld, (world) => {
  if (!activeWorld.value && world) activeWorld.value = world;
});
const isCustomModalVisible = ref(false);
const isEditModalVisible = ref(false);
const isAIPromptModalVisible = ref(false);
const editingWorld = ref<World | null>(null);

const worldsList = computed(() => {
  const allWorlds = store.creationData.worlds;
  // 预设（local）与玩家自建（custom）都参与列表，被移除的旧世界统一挡掉
  const availableWorlds = allWorlds.filter(world => !isRemovedWorld(world));
  // 默认世界优先，并按「修仙 → 现代 → 武侠」固定分组；自建世界排在后面、按 id 递增
  const ordered = [...availableWorlds].sort((a, b) => {
    const rankA = a.source === 'local' ? 0 : 1;
    const rankB = b.source === 'local' ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === 0) {
      const genreDiff = WORLD_GENRE_RANK[resolveWorldGenre(a)] - WORLD_GENRE_RANK[resolveWorldGenre(b)];
      if (genreDiff !== 0) return genreDiff;
    }
    return a.id - b.id;
  });
  return ordered;
});

const worldProfiles: Record<string, { type: string; focus: string; summary: string }> = {
  乾元界: { type: '正统修仙', focus: '天人合一 · 功德天劫', summary: '灵气充沛、道法昌盛，功德减天劫、作恶遭雷劫，凡人安居乐业。' },
  隐世都市: { type: '现代隐世', focus: '暗市 · 结界', summary: '白天社畜、夜晚暗夜修行，门派化身财阀，霓虹灯下的隐世江湖。' },
  灵能异界: { type: '现代异能', focus: '重叠区 · 机械修士', summary: '异界屏障破碎，科技与法术碰撞，灵能战甲与机械修士登上战场。' },
  废土修仙: { type: '末世修真', focus: '辐射 · 废土法宝', summary: '大灾变后的废土，核堆当灵地、废钢炼法宝，末世弱肉强食。' },
  乱神废墟: { type: '末世修行', focus: '煞气 · 净土灵脉', summary: '仙神大战后的破碎末世，灵气狂暴杂煞，修行异常艰难。' },
  御魂天海: { type: '御魂修行', focus: '魂宠御兽 · 浮空岛', summary: '无尽灵海与浮空岛，以魂宠御兽魂器为核，一生征途与探索。' },
  幽冥塞外: { type: '武侠世界', focus: '大漠 · 刀客', summary: '关外狂沙与灰色地带，快刀烈酒、外家硬功，只有弱肉强食的荒原法则。' },
  隐市暗流: { type: '武侠世界', focus: '京城 · 刺客', summary: '白日喧嚣、夜里暗流，轻功易容机关术极致，九幽与暗卫暗中博弈。' },
  绝境剑域: { type: '武侠世界', focus: '剑道 · 门派', summary: '以剑入道、求人剑合一，为剑谱与好剑厮杀，断崖竹林间生死一瞬。' },
};

/** 旧存档里可能还留着被移除的诡异 / 魔法世界，这里统一挡掉 */
function isRemovedWorld(world: World): boolean {
  return REMOVED_LOCAL_WORLD_NAMES.includes(world.name)
    || /诡异|魔法|克苏鲁|畸变|西方奇幻/.test(`${world.name} ${world.era ?? ''}`);
}

function getWorldProfile(world: World) {
  return worldProfiles[world.name] || {
    type: '自定义世界',
    focus: '自由设定',
    summary: (world.description || '自定义规则与修行道路。').replace(/\s+/g, ' ').slice(0, 42),
  };
}

function getWorldSummary(world: World) {
  return getWorldProfile(world).summary;
}

// ---------------- 开局方案：回填 ----------------
/**
 * 取回一套开局方案。
 * 回填后**跳到最后一页**而不是直接开局：玩家十有八九是想改「开局场景」再来一次
 * （这一栏就在预览页上），直接开局等于把唯一要改的东西藏起来了。
 */
function handleApplySnapshot(snap: OpeningSnapshot) {
  const result = store.applyOpeningSnapshot(snap);
  if (!result.ok) {
    toast.error(result.message ?? '这套开局方案取回失败');
    store.refreshOpeningSnapshots();
    return;
  }
  if (!store.selectedWorldMap) {
    toast.warning('这套方案用的世界地图已经不在了，请先重新选一张图。');
    store.goToStep(2);
    return;
  }
  store.goToStep(store.totalSteps);
  toast.success(`已取回「${snap.title}」，确认无误后点「开启幻界」`);

  // 老方案里没有这三项（保存侧补得晚），空着不代表取回失败，
  // 提示玩家补填一次再存一次，免得以为自己的文案被吞了。
  const legacyHint = lateFieldsHint(snap.data?.payload, '这套开局方案');
  if (legacyHint) {
    setTimeout(() => toast.warning(legacyHint, { duration: 6000 }), 400);
  }
}

async function handleDeleteSnapshot(snap: OpeningSnapshot) {
  const ok = await confirmDialog({
    title: '删除开局方案',
    message: `删除「${snap.title}」？只删这份记录，不影响已经开出去的角色。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  store.removeOpeningSnapshot(snap.id);
  toast.success('已删除这条开局方案');
}

// 根据 types/index.ts 中的 World 接口定义字段
const customWorldFields = [
  { key: 'name', label: '世界名称', type: 'text', placeholder: '例如：九霄界' },
  { key: 'era', label: '时代背景', type: 'text', placeholder: '例如：仙道昌隆' },
  { key: 'genre', label: '世界观（必选）', type: 'select', options: WORLD_GENRE_OPTIONS },
  { key: 'description', label: '世界描述', type: 'textarea', placeholder: '描述这个世界的背景故事、修炼体系特点等...' }
] as const;

function validateCustomWorld(data: any) {
  const errors: Record<string, string> = {};
  if (!data.name?.trim()) {
    errors.name = '世界名称不可为空';
  }
  if (!normalizeWorldGenre(data.genre)) {
    errors.genre = '必须选择世界观：现代 / 古代 / 修仙（三者之一）';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors: Object.values(errors), // Return an array of strings
  };
}

async function handleCustomSubmit(data: any) {
  const newWorld: World = {
    id: Date.now(),
    name: data.name,
    era: data.era,
    description: data.description,
    genre: normalizeWorldGenre(data.genre) ?? '修仙',
    source: 'local',
  };

  try {
    store.addWorld(newWorld);
    // await saveGameData(store.creationData); // NOTE: 持久化由Pinia插件自动处理
    handleSelectWorld(newWorld); // Auto-select the newly created world
    isCustomModalVisible.value = false;
    toast.success(`自定义世界「${newWorld.name}」已保存`);
  } catch (e) {
    console.error('保存自定义世界失败:', e);
    toast.error('保存自定义世界失败');
  }
}

function handleAIGenerate() {
  isAIPromptModalVisible.value = true;
}

async function handleAIPromptSubmit(userPrompt: string) {
  const toastId = 'ai-generate-world';
  toast.loading('天机推演中，请稍候...', { id: toastId });

  try {
    const aiResponse = await generateWithRawPrompt(userPrompt, WORLD_ITEM_GENERATION_PROMPT, false, 'main');

    if (!aiResponse) {
      toast.error('AI推演失败', { id: toastId });
      return;
    }

    console.log('【AI推演-世界】完整响应:', aiResponse);

    // 解析AI返回的JSON
    let parsedWorld: any;
    try {
      parsedWorld = parseJsonFromText(aiResponse);
    } catch (parseError) {
      console.error('【AI推演-世界】JSON解析失败:', parseError);
      toast.error('AI推演结果格式错误，无法解析', { id: toastId });
      return;
    }

    // 验证必需字段
    if (!parsedWorld.name) {
      toast.error('AI推演结果缺少世界名称', { id: toastId });
      return;
    }

    // 创建世界对象：AI 未指定世界观时按名称/描述推断，保证一定落在三分类内
    const newWorld: World = {
      id: Date.now(),
      name: parsedWorld.name || parsedWorld.名称 || '未命名世界',
      era: parsedWorld.era || parsedWorld.时代背景 || '',
      description: parsedWorld.description || parsedWorld.描述 || parsedWorld.世界描述 || '',
      genre: normalizeWorldGenre(
        parsedWorld.genre ?? parsedWorld.世界观 ?? parsedWorld.worldGenre
      ) ?? inferWorldGenre({
        name: parsedWorld.name || parsedWorld.名称,
        era: parsedWorld.era || parsedWorld.时代背景,
        description: parsedWorld.description || parsedWorld.描述 || parsedWorld.世界描述,
      }),
      source: 'local'
    };

    // 保存并选择世界
    store.addWorld(newWorld);
    handleSelectWorld(newWorld);
    isAIPromptModalVisible.value = false;

    toast.success(`世界「${newWorld.name}」已生成`, { id: toastId });

  } catch (e: any) {
    console.error('【AI推演-世界】失败:', e);
    toast.error(`AI推演失败: ${e.message}`, { id: toastId });
  }
}

function handleSelectWorld(world: World) {
  store.selectWorld(world.id);
}

// 编辑功能
function openEditModal(world: World) {
  editingWorld.value = world;
  isEditModalVisible.value = true;
}

// 删除功能
async function handleDeleteWorld(id: number) {
  try {
    await store.removeWorld(id);
    console.log(`【世界选择】成功删除世界 ID: ${id}`);
  } catch (error) {
    console.error(`【世界选择】删除世界失败 ID: ${id}`, error);
  }
}

async function handleEditSubmit(data: any) {
  if (!editingWorld.value) return;

  // 创建更新数据对象
  const updateData: Partial<World> = {
    name: data.name,
    era: data.era,
    description: data.description,
    genre: normalizeWorldGenre(data.genre) ?? resolveWorldGenre(editingWorld.value),
  };

  try {
    const success = store.updateWorld(editingWorld.value.id, updateData);
    if (success) {
      isEditModalVisible.value = false;
      editingWorld.value = null;
      toast.success(`世界「${updateData.name}」已更新`);
    } else {
      toast.error('更新世界失败');
    }
  } catch (e) {
    console.error('更新世界失败:', e);
    toast.error('更新世界失败');
  }
}

// 编辑模态框的初始数据
const editInitialData = computed(() => {
  if (!editingWorld.value) return {};

  return {
    name: editingWorld.value.name,
    era: editingWorld.value.era,
    description: editingWorld.value.description,
    genre: resolveWorldGenre(editingWorld.value)
  };
});

// fetchData 方法已不再需要，组件现在通过计算属性自动响应store的变化
</script>

<style scoped>
/* 通用外观见 styles/creation-theme.css，这里只保留世界选择特有的部分 */
.world-selection-container {
  height: 100%;
  display: flex;
  flex-direction: column;
}

/* 世界名称需要更充足的横向空间，方便浏览和选择 */
.world-selection-container :deep(.cc-split) {
  grid-template-columns: minmax(300px, 1.25fr) 1.75fr;
  /* 顶部多了「开局方案」条之后，列表区要吃满剩余高度而不是 100%——
     否则两者相加会超出容器，列表被挤出一条横向滚动条 */
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
}

/* ---------- 开局方案条（第一页取用） ---------- */
.snapshot-strip {
  flex: 0 0 auto;
  margin-bottom: 0.85rem;
  padding: 0.7rem 0.9rem;
  border: 1px solid var(--cc-border);
  border-radius: 0.6rem;
  background: var(--cc-surface-2);
}

.snapshot-strip-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin-bottom: 0.55rem;
  font-size: 0.78rem;
  color: var(--cc-text-2);
}

.snapshot-strip-icon {
  flex: 0 0 auto;
  color: var(--cc-gold);
}

.snapshot-strip-title {
  font-weight: 600;
  letter-spacing: 0.04em;
}

.snapshot-strip-hint {
  color: var(--cc-text-3);
}

.snapshot-strip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.snapshot-chip {
  display: inline-flex;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid var(--cc-border);
  border-radius: 0.45rem;
  background: var(--cc-surface);
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.snapshot-chip:hover {
  border-color: rgba(var(--cc-gold-rgb), 0.55);
  box-shadow: 0 0 0 1px rgba(var(--cc-gold-rgb), 0.12);
}

.snapshot-chip-main {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.4rem 0.65rem;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.snapshot-chip-title {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--cc-text);
}

.snapshot-chip-sub {
  font-size: 0.72rem;
  color: var(--cc-text-3);
}

.snapshot-chip-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.7rem;
  border: none;
  border-left: 1px solid var(--cc-border);
  background: transparent;
  color: var(--cc-text-3);
  cursor: pointer;
}

.snapshot-chip-del:hover {
  color: var(--cc-danger);
  background: rgba(var(--cc-danger-rgb), 0.08);
}

.world-selection-container :deep(.cc-item) {
  min-height: 58px;
  padding-top: 1rem;
  padding-bottom: 1rem;
}

.world-selection-container :deep(.cc-item-name) {
  font-size: 1rem;
}

.world-selection-container :deep(.cc-item-main) {
  display: block;
}

.world-selection-container :deep(.world-item-heading) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}

.world-selection-container :deep(.world-item-summary) {
  margin: 0.45rem 0 0.55rem;
  overflow: hidden;
  color: var(--cc-text-3);
  font-size: 0.78rem;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.world-selection-container :deep(.world-item-meta) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  color: var(--cc-text-3);
  font-size: 0.68rem;
  letter-spacing: 0.04em;
}

.world-selection-container :deep(.world-item-meta > span) {
  padding: 0.16rem 0.42rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  background: var(--cc-surface-2);
}

.world-selection-container :deep(.world-item-era) {
  color: var(--cc-gold);
}

.world-item-genre {
  font-weight: 600;
  letter-spacing: 0.02em;
  background: var(--cc-surface) !important;
}

.world-detail-genre {
  font-weight: 600;
  border-color: currentColor !important;
}

.world-selection-container :deep(.world-item-type) {
  color: var(--cc-accent);
}

.world-selection-container :deep(.cc-item.selected .world-item-summary) {
  color: var(--cc-text-2);
}

.world-selection-container :deep(.cc-item.selected .world-item-meta > span) {
  border-color: rgba(var(--cc-gold-rgb), 0.38);
}

@media (max-width: 1024px) and (min-width: 641px) {
  .world-selection-container :deep(.cc-split) {
    grid-template-columns: minmax(260px, 1.15fr) 1.35fr;
  }
}

.title-block {
  min-width: 0;
}

.world-detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: 0.65rem;
}

.world-detail-meta span {
  padding: 0.2rem 0.5rem;
  border: 1px solid var(--cc-border);
  border-radius: 999px;
  color: var(--cc-text-3);
  background: var(--cc-surface-2);
  font-size: 0.68rem;
  letter-spacing: 0.05em;
}

.world-detail-meta span:first-child {
  color: var(--cc-accent);
  border-color: rgba(var(--cc-accent-rgb), 0.35);
}

/* ---------- 空列表 ---------- */
.empty-list {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 200px;
  text-align: center;
  color: var(--cc-text-3);
}

.empty-icon {
  color: var(--cc-gold);
  opacity: 0.6;
  margin-bottom: 0.5rem;
}

.empty-text {
  font-size: 0.95rem;
  letter-spacing: 0.08em;
  color: var(--cc-text-2);
}

.empty-hint {
  font-size: 0.8rem;
}

</style>
