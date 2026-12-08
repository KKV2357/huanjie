<!--
  幻界 (HuanJie) - AI 驱动的修仙文字冒险
  @author 千夜 (qianye60)
  @license CC BY-NC-SA 4.0
  @copyright Copyright (c) 2024-2026 千夜
  GitHub: https://github.com/qianye60
  Bilibili: https://space.bilibili.com/477576651
  商业使用需经作者授权 | Commercial use requires permission
-->
<template>
  <!-- 启动伪装登录：通过后才渲染游戏本体 -->
  <Transition name="disguise-fade">
    <DisguiseLogin v-if="!appUnlocked" @unlock="appUnlocked = true" />
  </Transition>
  <div v-if="appUnlocked" id="app-container">
    <ToastContainer />
    <ImageTaskNotice />
    <GlobalLoadingOverlay />
    <RetryConfirmDialog />
    <DataValidationErrorDialog />
    <StateChangeViewer
      v-if="uiStore.showStateChangeViewer"
      :log="uiStore.stateChangeLogToShow"
      @close="uiStore.closeStateChangeViewer"
    />
    <DetailModal />
    <DialogHost />
    <!-- [本地改造] 首页右上角的浮动菜单已取消，功能全部整合到首页按钮中 -->

    <!-- 路由视图将在这里渲染所有页面 -->
    <router-view v-slot="{ Component }">
      <component
        :is="Component"
        @start-creation="handleStartCreation"
        @show-character-list="handleShowCharacterList"
        @back="handleBack"
        @creation-complete="handleCreationComplete"
        @show-help="showHelp"
        @open-api="openApiSettings"
        @open-settings="showSettingsModal = true"
        @open-import="openImport('prompt')"
        @open-gallery="openGallerySettings"
        @open-logs="openLogsSettings"
      />
    </router-view>

    <!-- Settings Modal -->
    <div v-if="showSettingsModal" class="settings-modal-overlay" @click.self="showSettingsModal = false">
      <div class="settings-modal-content settings-panel-modal">
        <div class="settings-modal-body">
          <SettingsPanel closable @close="showSettingsModal = false" />
        </div>
      </div>
    </div>

    <!-- 提示词管理弹窗 -->
    <div v-if="showPromptModal" class="settings-modal-overlay" @click.self="showPromptModal = false">
      <div class="settings-modal-content settings-panel-modal prompt-modal-content">
        <div class="settings-modal-body">
          <PromptManagementPanel closable @close="showPromptModal = false" />
        </div>
      </div>
    </div>

    <!-- 导入（提示词预设 / 世界书）：首页只有一个入口，两个标签在面板内切换 -->
    <div v-if="showImportModal" class="settings-modal-overlay" @click.self="showImportModal = false">
      <div class="settings-modal-content settings-panel-modal prompt-modal-content">
        <div class="settings-modal-body">
          <ImportPanel :key="importTab" :initial-tab="importTab" @close="showImportModal = false" />
        </div>
      </div>
    </div>

    <!-- 插件导入（酒馆脚本库）：首页「插件导入」入口 -->
    <div v-if="showScriptModal" class="settings-modal-overlay" @click.self="showScriptModal = false">
      <div class="settings-modal-content settings-panel-modal prompt-modal-content">
        <div class="settings-modal-body">
          <ScriptLibraryPanel closable @close="showScriptModal = false" />
        </div>
      </div>
    </div>

    <!-- 世界书弹窗 -->
    <div v-if="showWorldBookModal" class="settings-modal-overlay" @click.self="showWorldBookModal = false">
      <div class="settings-modal-content settings-panel-modal prompt-modal-content">
        <div class="settings-modal-body">
          <WorldBookPanel closable @close="showWorldBookModal = false" />
        </div>
      </div>
    </div>

    <!-- 决策模型（Jev）弹窗 -->
    <div v-if="showDecisionModal" class="settings-modal-overlay" @click.self="showDecisionModal = false">
      <div class="settings-modal-content settings-panel-modal prompt-modal-content">
        <div class="settings-modal-body">
          <DecisionPanel closable @close="showDecisionModal = false" />
        </div>
      </div>
    </div>

    <!-- 赞助支持弹窗 -->
    <div v-if="showSponsorModal" class="cc-modal-overlay app-dialog" @click.self="showSponsorModal = false">
      <div class="cc-modal sponsor-modal" role="dialog" aria-modal="true" aria-label="赞助支持">
        <div class="cc-modal-head">
          <h3 class="cc-modal-title">赞助支持</h3>
          <button type="button" class="cc-modal-close" aria-label="关闭" @click="showSponsorModal = false">
            <X :size="18" />
          </button>
        </div>
        <div class="cc-modal-body">
          <p class="cc-hint sponsor-hint">完全自愿，不影响任何游戏内容。感谢道友护持幻界。</p>
          <div class="sponsor-grid">
            <figure class="sponsor-qr">
              <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Crect width='240' height='240' fill='%23161a22'/%3E%3Ctext x='120' y='112' font-size='15' fill='%236b7280' text-anchor='middle' font-family='sans-serif'%3E本地单机版%3C/text%3E%3Ctext x='120' y='138' font-size='13' fill='%234b5563' text-anchor='middle' font-family='sans-serif'%3E已移除赞助入口%3C/text%3E%3C/svg%3E" alt="支付宝赞助二维码" loading="lazy" />
              <figcaption>支付宝</figcaption>
            </figure>
            <figure class="sponsor-qr">
              <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Crect width='240' height='240' fill='%23161a22'/%3E%3Ctext x='120' y='112' font-size='15' fill='%236b7280' text-anchor='middle' font-family='sans-serif'%3E本地单机版%3C/text%3E%3Ctext x='120' y='138' font-size='13' fill='%234b5563' text-anchor='middle' font-family='sans-serif'%3E已移除赞助入口%3C/text%3E%3C/svg%3E" alt="微信赞助二维码" loading="lazy" />
              <figcaption>微信</figcaption>
            </figure>
          </div>
        </div>
      </div>
    </div>

    <!-- 教程弹窗 -->
    <div v-if="showAuthorModal" class="cc-modal-overlay app-dialog" @click.self="showAuthorModal = false">
      <div class="cc-modal help-modal" role="dialog" aria-modal="true" aria-label="幻界教程">
        <div class="cc-modal-head">
          <h3 class="cc-modal-title">幻界教程</h3>
          <button type="button" class="cc-modal-close" aria-label="关闭" @click="showAuthorModal = false">
            <X :size="18" />
          </button>
        </div>

        <div class="cc-modal-body">
          <div class="help-intro">
            <span class="help-version">V{{ displayVersion }}</span>
            <p class="help-desc">AI 驱动的修仙文字冒险</p>
          </div>

          <div class="help-tip">
            <Lightbulb :size="16" />
            <span>游玩尽量使用推荐预设，了解原理后可自行调整</span>
          </div>

          <section>
            <h4 class="cc-section-title">核心功能</h4>
            <div class="help-features">
              <span v-for="f in helpFeatures" :key="f.label">
                <component :is="f.icon" :size="15" />
                {{ f.label }}
              </span>
            </div>
          </section>
        </div>

        <div class="cc-modal-foot help-footer">
          <span class="help-author">作者：千夜</span>
          <span class="help-license">CC BY-NC-SA 4.0</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import $ from 'jquery'; // 导入 jQuery
import {
   X,       Lightbulb, Dices, ScrollText, Save, Swords, Map as MapIcon,
  
  
} from 'lucide-vue-next';
import ToastContainer from '@/ui/components/common/ToastContainer.vue';
import ImageTaskNotice from '@/ui/components/common/ImageTaskNotice.vue';
import GlobalLoadingOverlay from '@/ui/components/common/GlobalLoadingOverlay.vue';
import RetryConfirmDialog from '@/ui/components/common/RetryConfirmDialog.vue';
import DataValidationErrorDialog from '@/ui/components/common/DataValidationErrorDialog.vue';
import StateChangeViewer from '@/ui/components/common/StateChangeViewer.vue';
import DetailModal from '@/ui/components/common/DetailModal.vue';
import DialogHost from '@/ui/components/common/DialogHost.vue';
import DisguiseLogin from '@/ui/views/DisguiseLogin.vue';

import SettingsPanel from '@/ui/components/dashboard/SettingsPanel.vue';
import PromptManagementPanel from '@/ui/components/dashboard/PromptManagementPanel.vue';
import WorldBookPanel from '@/ui/components/dashboard/WorldBookPanel.vue';
import ImportPanel from '@/ui/components/dashboard/ImportPanel.vue';
import ScriptLibraryPanel from '@/ui/components/dashboard/ScriptLibraryPanel.vue';
import DecisionPanel from '@/ui/components/dashboard/DecisionPanel.vue';
import '@/ui/styles/style.css';
import { useCharacterCreationStore } from '@/app/stores/characterCreationStore';
import { requestCreationCancel, resetCreationCancel } from '@/engine/setup/characterInitialization';
import { useCharacterStore } from '@/app/stores/characterStore';
import { useUIStore } from '@/app/stores/uiStore';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { toast } from '@/shared/utils/toast';
import { getTavernHelper } from '@/engine/ai/tavern'; // 添加导入
import { getFullscreenElement } from '@/platform/native/fullscreen';
import { isDisguiseLoginEnabled } from '@/engine/prompt/disguisePref';
import type { CharacterBaseInfo } from '@/schema/game';
import { MORTAL_LIFESPAN_MAX, lifespanBonusOf } from '@/shared/constants/lifespan';
import type { CharacterCreationPayload, Talent } from '@/schema';
import type { CustomCompanion } from '@/shared/data/creationExtras';
import { CUSTOM_COMPANION_COST } from '@/shared/data/creationExtras';

// --- 响应式状态定义 ---
/**
 * 是否已经通过开局伪装页。
 * 伪装页本身是可选项（设置 → 高级 → 开局伪装界面），默认关闭；
 * 关闭时直接解锁，等于没有这道门。
 */
const appUnlocked = ref(!isDisguiseLoginEnabled());
const isFullscreenMode = ref(localStorage.getItem('fullscreen') === 'true');
const showAuthorModal = ref(false);
const helpFeatures = [
  { icon: Dices, label: '智能判定' },
  { icon: ScrollText, label: '动态剧情' },
  { icon: Save, label: '多存档' },
  { icon: Swords, label: '深度RPG' },
  { icon: MapIcon, label: '世界探索' },
];
const showSettingsModal = ref(false);
const showSponsorModal = ref(false);
const showPromptModal = ref(false);
const showWorldBookModal = ref(false);
const showImportModal = ref(false);
// 首页只有一个「导入」入口；面板内用标签切换「提示词预设 / 世界书」
// （世界地图不在这里：它属于开局后的世界地图页，见 WorldMapLibraryPanel）
const importTab = ref<'worldbook' | 'prompt'>('prompt');
const openImport = (tab: 'worldbook' | 'prompt') => {
  importTab.value = tab;
  showImportModal.value = true;
};
// [第十二轮] 插件导入（酒馆脚本库）
const showScriptModal = ref(false);
const showDecisionModal = ref(false);

// [本地增强] 游戏内左侧栏通过自定义事件请求打开面板（首页有 菜单，游戏内没有）
const handlePanelRequest = (e: Event) => {
  const detail = (e as CustomEvent).detail;
  if (detail === 'worldbook') showWorldBookModal.value = true;
  else if (detail === 'decision') showDecisionModal.value = true;
  // [本地改造] 游戏内也能打开「预设导入」（世界书 / 提示词预设 / 世界地图）
  else if (detail === 'import') openImport('prompt');
  else if (detail === 'scripts') showScriptModal.value = true;
};
onMounted(() => window.addEventListener('huanjie:open-panel', handlePanelRequest));
onUnmounted(() => window.removeEventListener('huanjie:open-panel', handlePanelRequest));
// [App] onMounted 内部为 async 回调，await 之后注册 onUnmounted 会丢失组件实例。
// 因此在 setup 顶层同步注册清理钩子，具体清理逻辑由 onMounted 执行后回填。
let runAppCleanup = () => {};
onUnmounted(() => runAppCleanup());
// 2.0.0：版本号统一取自 package.json（webpack DefinePlugin 注入 APP_VERSION）。
// 原先这里手写 '5.0'，与 package.json 的 1.1.x 长期不一致，界面上显示的版本无法核对。
const displayVersion = APP_VERSION;

// --- 路由与视图管理 ---
const router = useRouter();
const route = useRoute();

// 判断是否在游戏界面（包括所有游戏子路由）
const isInGameView = computed(() => {
  return route.path.startsWith('/game');
});

watch(isInGameView, (inGame) => {
  if (inGame) showSettingsModal.value = false;
});

// --- Pinia Stores ---
const creationStore = useCharacterCreationStore();
const characterStore = useCharacterStore();
const uiStore = useUIStore();
const gameStateStore = useGameStateStore();

// --- 视图切换 ---
/**
 * 按路由名切换视图。
 * 早期版本以字符串视图名驱动 v-if 分支，改用 vue-router 后视图名即路由名。
 * 重复导航会被路由拒绝，这里就地消化，避免未处理的 Promise 拒绝。
 */
const switchView = (name: 'ModeSelection' | 'CharacterCreation') => {
  router.push({ name }).catch(() => {});
};

// --- 事件处理器 ---
const handleStartCreation = () => {
  try {
    switchView('CharacterCreation');
  } catch (error) {
    console.error('Failed to initialize creation data:', error);
    toast.error('初始化创角数据失败，请稍后重试。');
    switchView('ModeSelection');
  }
};

const handleShowCharacterList = () => {
  // 导航到角色管理页面
  router.push('/management');
};

/**
 * 首页「API 管理」：与游戏内左侧栏的「API 管理」是同一个页面（ApiPage）。
 * 用顶级路由而不是弹窗，这样没有存档时也能进，也不必维护第二套 API 面板。
 */
const openApiSettings = () => {
  router.push('/api');
};

/**
 * 首页「生图管理」：与游戏内左侧栏共用 GalleryPage。
 * 同样走顶级路由，未加载存档也能查看渠道、模板与图像库。
 */
const openGallerySettings = () => {
  router.push('/gallery');
};

/**
 * 首页「运行日志」：与游戏内左侧栏共用 LogsPage。
 * 走顶级路由，未加载存档也能查看与导出日志。
 */
const openLogsSettings = () => {
  router.push('/logs');
};

const handleBack = () => {
  creationStore.resetCharacter();
  switchView('ModeSelection');
};

/** 把创角选中的自定义伙伴转成存档身份里的静态信息 */
function buildCompanionBaseInfo(
  custom: CustomCompanion | null | undefined,
): CharacterBaseInfo['开局伙伴'] {
  if (custom?.name?.trim()) {
    return {
      名称: custom.name.trim(),
      修为: custom.realm?.trim() || '凡人',
      身份: custom.identity?.trim() || '来历不明的同行者',
      好感度: 50,
      背景: custom.background?.trim() || '',
      是否自定义: true,
      点数: CUSTOM_COMPANION_COST,
    };
  }
  return null;
}

const handleCreationComplete = async (rawPayload: CharacterCreationPayload) => {
  console.log('接收到创角指令...', rawPayload);
  console.log('[App.vue] 种族字段检查:', rawPayload.race);

  // 防止重复创建角色
  if (uiStore.isLoading) {
    console.warn('[App.vue] 角色创建已在进行中，忽略重复请求');
    return;
  }

  // 确保 characterStore 已初始化
  if (!characterStore.initialized) {
    console.log('[App.vue] characterStore 未初始化，等待初始化完成...');
    try {
      await characterStore.initializeStore();
    } catch (error) {
      // 角色库读不出来时继续创角只会白跑一遍 AI（结果没地方存），直接中止
      console.error('[App.vue] characterStore 初始化失败，无法创建角色', error);
      toast.error('角色库读取失败，暂时无法创建角色。请检查磁盘空间后重启。');
      return;
    }
  }

  // 世界规模配置已移除，开局固定走「仅生成大陆」模式
  const onlyContinents = true;
  const worldName = (rawPayload.world as { name?: string } | undefined)?.name;
  uiStore.startStagedLoading({
    title: '铸造法身',
    onCancel: requestCreationCancel,
    subtitle: [rawPayload.characterName, worldName].filter(Boolean).join(' · '),
    stages: [
      { key: 'prepare', label: '推演命格', hint: '计算先天属性、出身与年岁', glyph: '命' },
      { key: 'world', label: '开辟天地', hint: onlyContinents ? 'AI 勾勒大陆格局' : 'AI 生成大陆、势力与地点', glyph: '界' },
      ...(creationStore.splitResponseGeneration
        ? [
            { key: 'story', label: '书写开篇', hint: 'AI 撰写开局正文', glyph: '章' },
            { key: 'commands', label: '推演指令', hint: 'AI 生成状态、物品、位置等指令', glyph: '令' },
          ]
        : [{ key: 'story', label: '书写开篇', hint: 'AI 撰写开局剧情与指令', glyph: '章' }]),
      { key: 'apply', label: '落定因果', hint: '执行剧情指令、校准属性', glyph: '契' },
      { key: 'save', label: '铭刻道籍', hint: '合并数据、写入存档', glyph: '籍', cancelable: false },
      { key: 'enter', label: '踏入幻界', hint: '载入游戏界面', glyph: '启', cancelable: false },
    ],
  });

  // 在外层生成charId，确保重试时使用同一个ID
  const charId = `char_${Date.now()}`;

  const attemptCreation = async (): Promise<boolean> => {
    resetCreationCancel();
    uiStore.restartLoadingStages();
    uiStore.enterLoadingStage('prepare');
    try {
      // 如果之前创建失败，先清理残留数据
      if (characterStore.rootState.角色列表[charId]) {
        console.log('[角色创建] 检测到残留数据，清理中...');
        delete characterStore.rootState.角色列表[charId];
        await characterStore.commitMetadataToStorage();
      }
      // 从酒馆获取当前活跃的Persona名字
      let personaName: string = '无名道友';
      try {
        const helper = getTavernHelper();
        if (helper) {
          const vars = await helper.getVariables({ type: 'global' });
          // 尝试获取当前Persona的名字
          const name = vars['persona.name'] || vars['name'] || rawPayload.characterName;
          personaName = (typeof name === 'string' ? name : rawPayload.characterName) || '无名道友';
          console.log('[创角完成] 从酒馆Personas获取名字:', personaName);
        }
      } catch (error) {
        console.warn('[创角完成] 无法从酒馆获取Persona名字，使用用户输入:', error);
        personaName = rawPayload.characterName || '无名道友';
      }

      const convertedAttributes = rawPayload.baseAttributes ? {
        气血: rawPayload.baseAttributes.vitality ?? 0, 体魄: rawPayload.baseAttributes.physique ?? 0, 灵性: rawPayload.baseAttributes.spirituality ?? 0, 精神: rawPayload.baseAttributes.temperament ?? 0, 身法: rawPayload.baseAttributes.agility ?? 0, 悟性: rawPayload.baseAttributes.comprehension ?? 0, 气运: rawPayload.baseAttributes.fortune ?? 0, 魅力: rawPayload.baseAttributes.charm ?? 0
      } : {
        气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0
      };

      const requestedGender = String(rawPayload.gender || '');
      // 旧存档/旧预设里的「双性」并入「扶他」，避免创角后掉回男性
      const normalizedGender = requestedGender === '双性' ? '扶他' : requestedGender;

      const baseInfo: CharacterBaseInfo = {
        名字: personaName, // 使用从酒馆获取的Persona名字
        性别: (['男', '女', '扶他', '伪娘', '其他'].includes(normalizedGender) ? normalizedGender : '男') as CharacterBaseInfo['性别'],
        出生日期: { 年: 0, 月: 1, 日: 1 }, // 临时占位符，后续由角色初始化流程计算
        种族: rawPayload.race ?? '人族', // 添加种族，使用 ?? 避免空字符串被当作 falsy
        世界: rawPayload.world || { name: '未知世界' } as any,
        天资: rawPayload.talentTier || { name: '凡品' } as any,
        出生: rawPayload.origin || '随机出身',
        灵根: rawPayload.spiritRoot || '随机灵根',
        天赋: (rawPayload.talents?.map((t: Talent) => ({
          id: t.id,
          name: t.name,
          description: t.description || '',
          talent_cost: t.talent_cost,
          rarity: t.rarity
        })) || []) as Talent[],
        先天八司: convertedAttributes,
        后天八司: {
          气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0,
        },
        // 创角新增的四项：不带上会被开局生成链路当成「未填写」
        境界: rawPayload.realm ?? '凡人',
        外貌: rawPayload.appearance ?? '',
        性格: rawPayload.personality ?? '',
        开局场景: rawPayload.openingScene ?? '',
        开局背景: rawPayload.openingBackground ?? '',
        // 开局出生点：大陆 / 势力 / 具体地点，首幕正文据此落点
        出生地: rawPayload.birthPlace ?? null,
        // 玩家自定的开局时间（仙道历）：出生年由它与年龄反推，AI 只需照抄
        开局时间: rawPayload.openingTime ?? undefined,
        // 创角扩展：身份 / 特质词条 / 伙伴（开局携带物品已移除）
        开局身份: rawPayload.identity
          ? {
              名称: rawPayload.identity.name,
              分类: rawPayload.identity.category,
              点数调整: rawPayload.identity.point_adjustment,
              描述: rawPayload.identity.description,
              // 宗门类身份：玩家填写的宗门名一路带到开局落库
              宗门名称: (rawPayload.identity as any).宗门名称 || undefined,
            }
          : null,
        特质: (rawPayload.traits ?? []).map(t => ({
          名称: t.name,
          品级: t.tier,
          点数: t.cost,
          描述: t.description,
          效果: t.effect,
          属性: [...t.bonuses],
        })),
        开局伙伴: buildCompanionBaseInfo(rawPayload.customCompanion),
      };

      const creationPayload = {
        charId: charId, // 使用外层定义的charId
        baseInfo: baseInfo,
        world: rawPayload.world,
        // 年龄再夹一道：即使前面的界面被绕过，也不让「年龄 ≥ 寿元上限」的角色进游戏
        age: Math.max(0, Math.min(
          Math.floor(Number(rawPayload.age) || 0),
          MORTAL_LIFESPAN_MAX + lifespanBonusOf(rawPayload.realm) - 1,
        )),
      };

      const createdBaseInfo = await characterStore.createNewCharacter(creationPayload);
      if (!createdBaseInfo) {
        throw new Error("角色创建失败，请检查 characterStore 的日志。");
      }

      const profile = characterStore.rootState.角色列表[charId];
      if (!profile) {
        throw new Error('严重错误：角色创建后无法在角色列表中找到！');
      }

      const slotKey = '存档1';
      characterStore.rootState.当前激活存档 = { 角色ID: charId, 存档槽位: slotKey };
      await characterStore.commitMetadataToStorage();

      uiStore.enterLoadingStage('enter');
      // 稍作停留：非流式时指令列表在最后一刻才出现，给玩家看一眼
      await new Promise(resolve => setTimeout(resolve, 1200));
      toast.success(`${createdBaseInfo.名字} 自此踏入修行之路`);

      // 跳转到游戏主界面路由
      await router.push('/game');
      uiStore.completeLoadingStages();

      // 路由跳转后，尝试恢复全屏状态
      await new Promise(resolve => setTimeout(resolve, 100)); // 等待路由完全加载
      restoreFullscreenIfNeeded();

      return true; // 创建成功
    } catch (error) {
      console.error("角色创建过程出错：", error);
      const errorMessage = error instanceof Error ? error.message : "法身铸造过程中出现意外";

      // 清理失败的角色数据
      if (characterStore.rootState.角色列表[charId]) {
        console.log('[角色创建] 创建失败，清理残留数据...');
        delete characterStore.rootState.角色列表[charId];
        await characterStore.commitMetadataToStorage();
      }

      // 检查是否是用户主动取消的错误
      if (errorMessage.includes('用户选择终止角色创建') || errorMessage.includes('用户选择不继续重试')) {
        console.log('[角色创建] 用户主动取消创建流程');
        toast.info('角色创建已取消');
        return false; // 用户取消，返回到角色创建页面
      }

      // 其他错误，询问用户是否重试
      return new Promise((resolve) => {
        uiStore.showRetryDialog({
          title: '角色创建失败',
          message: `角色创建过程中遇到问题：\n\n${errorMessage}\n\n是否重新尝试创建角色？`,
          confirmText: '重新创建',
          cancelText: '返回主页重新开始',
          onConfirm: async () => {
            console.log('[角色创建] 用户选择重新创建');
            resolve(await attemptCreation()); // 递归重试，使用相同的charId
          },
          onCancel: () => {
            console.log('[角色创建] 用户选择返回主页重新开始');
            toast.info('已返回主页，可重新开始生成');
            creationStore.resetCharacter();
            router.push('/');
            resolve(false);
          }
        });
      });
    }
  };

  try {
    console.log('[App.vue] 开始执行attemptCreation...');

    const success = await attemptCreation();

    console.log('[App.vue] attemptCreation执行完成,结果:', success);

    if (!success) {
      // 用户取消或选择返回创建页面，不做任何操作
      // 保持在当前的角色创建页面
      console.log('[角色创建] 保持在角色创建页面');
    }
  } catch (error) {
    // 最终兜底错误处理
    console.error("[App.vue] 角色创建流程出现严重错误：", error);
    const errorMsg = error instanceof Error ? error.message : String(error);
    toast.error(`角色创建失败: ${errorMsg}`);
    if (errorMsg.includes('超时')) {
      toast.error("创建过程超时,请检查网络连接和SillyTavern状态");
    }
    // 不要自动跳转,让用户可以重试
  } finally {
    console.log('[App.vue] finally: 停止loading并重置创建状态');
    uiStore.stopLoading();
    // 重置 characterCreationStore 中的创建状态，确保按钮可以再次点击
    creationStore.resetCreationState();
  }
};

// 全屏状态恢复函数
const restoreFullscreenIfNeeded = () => {
  // 大多数浏览器不允许在非用户手势下自动进入全屏，这里仅做“状态纠正”，不强行 requestFullscreen。
  if (isFullscreenMode.value && !getFullscreenElement()) {
    console.log('[全屏] 检测到需要恢复全屏状态');
    console.warn('[全屏] 浏览器限制：无法自动恢复全屏，请手动点击全屏按钮。');
    isFullscreenMode.value = false;
    localStorage.setItem('fullscreen', 'false');
  }
};

const showHelp = () => {
  showAuthorModal.value = true;
};

// --- 生命周期钩子 ---
onMounted(async () => {
  // 0. 等待 characterStore 初始化完成（加载 IndexedDB 数据）
  console.log('[App] 等待 characterStore 初始化...');
  try {
    await characterStore.initializeStore();
    console.log('[App] characterStore 初始化完成');
  } catch (error) {
    // 读库失败不能让整个 App 挂在这里：下面的 iframe 适配、事件监听、
    // 主题应用都在这个函数体里，一抛错就全都不执行了。
    // 写操作已由 store 的 storageLoadFailed 兜底拦截，这里只需把问题摆给用户看。
    console.error('[App] characterStore 初始化失败，继续启动（写操作已被保护性拦截）', error);
    toast.error('存档库读取失败，当前为只读保护状态。请检查磁盘空间后重启应用。');
  }

  // 1. Iframe 高度适配 (主动查询父窗口模式，支持多层iframe嵌套)
  let targetParentWindow: Window | null = null; // 记录找到 #chat 的父窗口，用于后续清理

  const updateHeight = () => {
    try {
      // 检查是否在 iframe 中
      if (window.parent === window) {
        return;
      }

      // 标记为iframe环境
      document.documentElement.classList.add('is-iframe');

      // 向上遍历所有父窗口，最多5层，查找包含 #chat 的窗口
      let currentWindow: Window = window;
      for (let i = 0; i < 5; i++) {
        try {
          if (currentWindow.parent && currentWindow.parent !== currentWindow) {
            const externalDiv = $('#chat', currentWindow.parent.document);
            if (externalDiv.length > 0) {
              const height = externalDiv.height();
              if (height) {
                const calculatedHeight = height * 0.9;
                const newMinHeight = `${calculatedHeight}px`;
                document.documentElement.style.minHeight = newMinHeight;
                console.log(`[App.vue] 在第${i + 1}层父窗口找到#chat，应用min-height: ${newMinHeight}`);
                targetParentWindow = currentWindow.parent;
                return;
              }
            }
            currentWindow = currentWindow.parent;
          } else {
            break;
          }
        } catch {
          // 跨域访问失败，停止向上查找
          break;
        }
      }
      console.warn('[App.vue] 在所有可访问的父窗口中未找到 #chat 元素，无法自动调整高度。');
    } catch (e) {
      console.error('[App.vue] 访问父窗口DOM失败，可能是跨域限制。', e);
    }
  };

  // 初始化并监听父窗口大小变化
  updateHeight();
  // 尝试在找到 #chat 的父窗口上监听 resize，如果没找到则用直接父窗口
  try {
    if (targetParentWindow) {
      $(targetParentWindow).on('resize', updateHeight);
    } else if (window.parent !== window) {
      $(parent.window).on('resize', updateHeight);
    }
  } catch {
    // 跨域错误，忽略
  }

  // 2. 主题已由 watchEffect 处理，此处无需操作

  // 3. 全屏状态同步
  const syncFullscreenState = () => {
    const isCurrentlyFullscreen = !!getFullscreenElement();
    isFullscreenMode.value = isCurrentlyFullscreen;
    localStorage.setItem('fullscreen', isCurrentlyFullscreen.toString());
  };

  document.addEventListener('fullscreenchange', syncFullscreenState);
  document.addEventListener('webkitfullscreenchange', syncFullscreenState);
  document.addEventListener('mozfullscreenchange', syncFullscreenState);
  document.addEventListener('MSFullscreenChange', syncFullscreenState);

  syncFullscreenState(); // 初始检查

  // 4. 页面加载时恢复全屏状态（延迟执行，确保页面完全加载）
  setTimeout(() => {
    restoreFullscreenIfNeeded();
  }, 500);

  // 5. 定时保存当前存档 - 每5分钟
  const saveInterval = setInterval(async () => {
    try {
      if (!gameStateStore.isGameLoaded) return;
      const activeSlot = characterStore.activeSaveSlot;
      if (!activeSlot) return;
      console.log('[定时保存] 保存当前存档...');
      await characterStore.saveCurrentGame();
      console.log('[定时保存] 保存成功');
    } catch (error) {
      console.error('[定时保存] 保存失败:', error);
    }
  }, 5 * 60 * 1000); // 5分钟

  // 统一的清理逻辑（回填给 setup 顶层注册的 onUnmounted，避免 await 后注册失效）
  runAppCleanup = () => {
    // 清理定时保存定时器
    clearInterval(saveInterval);
    // 清理父窗口resize监听
    try {
      if (targetParentWindow) {
        $(targetParentWindow).off('resize', updateHeight);
      } else if (window.parent !== window) {
        $(parent.window).off('resize', updateHeight);
      }
    } catch {
      // 忽略跨域错误
    }
    // 清理全屏监听
    document.removeEventListener('fullscreenchange', syncFullscreenState);
    document.removeEventListener('webkitfullscreenchange', syncFullscreenState);
    document.removeEventListener('mozfullscreenchange', syncFullscreenState);
    document.removeEventListener('MSFullscreenChange', syncFullscreenState);
  };
});

// 6. 监听路由变化，在路由切换后恢复全屏状态
watch(route, (newRoute, oldRoute) => {
  if (newRoute.path !== oldRoute?.path) {
    console.log(`[全屏] 路由从 ${oldRoute?.path} 切换到 ${newRoute.path}`);
    // 延迟恢复全屏，确保新页面完全加载
    setTimeout(() => {
      restoreFullscreenIfNeeded();
    }, 200);
  }
}, { immediate: false });
</script>

<style scoped>
/* 伪装登录页淡出 */
.disguise-fade-leave-active {
  transition: opacity 0.25s ease;
}

.disguise-fade-leave-to {
  opacity: 0;
}

.settings-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1500;
  padding: 20px;
}

.settings-modal-content {
  /* 这几个弹窗挂在 App 根上、在 .gm-view 之外，必须用全局 --cc-* 令牌 */
  background: var(--cc-solid-bg);
  border-radius: 14px;
  width: min(760px, 100%);
  max-height: calc(var(--app-vh) * 0.85);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.45);
  border: 1px solid var(--cc-border-strong);
  animation: modalIn 0.2s ease;
}

.settings-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1rem 1.25rem;
  border-bottom: 1px solid var(--cc-border);
  background: var(--cc-surface-2);
  color: var(--cc-text);
}

.settings-modal-header h3 {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 800;
  color: var(--cc-text);
}

.settings-modal-body {
  flex: 1;
  overflow: auto;
}

.settings-panel-modal {
  width: min(720px, 100%);
  height: min(820px, calc(var(--app-vh) * 0.88));
  max-height: calc(var(--app-vh) * 0.88);
  border-radius: 14px;
  border-color: rgba(212, 184, 120, 0.3);
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(0, 0, 0, 0.2);
}

[data-theme='light'] .settings-panel-modal {
  border-color: rgba(140, 105, 50, 0.3);
  box-shadow: 0 30px 70px -10px rgba(50, 36, 14, 0.45);
}

.prompt-modal-content {
  width: min(900px, 100%);
}

.close-btn {
  background: transparent;
  border: 1px solid var(--cc-border-strong);
  color: var(--cc-text);
  font-size: 1.5rem;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
}

.close-btn:hover {
  background: var(--cc-surface-hover);
}

/* ============ 教程 / 赞助弹窗（外观见 cc-modal） ============ */
.app-dialog {
  z-index: 10000;
}

.help-modal {
  width: min(460px, 100%);
}

.help-intro {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.help-version {
  padding: 0.05rem 0.5rem;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.45);
  border-radius: 999px;
  font-size: 0.72rem;
  color: var(--cc-gold);
  font-variant-numeric: tabular-nums;
}

.help-desc {
  margin: 0;
  font-size: 0.88rem;
  color: var(--cc-text-2);
}

.help-link-card {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.75rem 0.95rem;
  border: 1px solid var(--cc-border-strong);
  border-radius: 8px;
  background: var(--cc-surface-2);
  color: var(--cc-text);
  text-decoration: none;
  transition: background 0.2s ease, border-color 0.2s ease;
}

.help-link-card svg:first-child {
  color: var(--cc-gold);
}

.help-link-card span {
  flex: 1;
  font-size: 0.9rem;
  letter-spacing: 0.08em;
}

.help-link-card:hover {
  background: var(--cc-surface-hover);
  border-color: rgba(var(--cc-gold-rgb), 0.65);
  color: var(--cc-accent);
}

.help-tip {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.65rem 0.85rem;
  border: 1px solid rgba(var(--cc-warning-rgb), 0.35);
  border-left-width: 3px;
  border-radius: 6px;
  background: rgba(var(--cc-warning-rgb), 0.07);
  font-size: 0.82rem;
  line-height: 1.6;
  color: var(--cc-text-2);
}

.help-tip svg {
  flex-shrink: 0;
  margin-top: 0.15rem;
  color: var(--cc-warning);
}

.help-features {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.45rem;
}

.help-features span {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.45rem 0.6rem;
  border: 1px solid var(--cc-divider);
  border-radius: 6px;
  background: var(--cc-surface);
  font-size: 0.8rem;
  color: var(--cc-text-2);
}

.help-features svg {
  flex-shrink: 0;
  color: var(--cc-gold);
}

.help-footer {
  justify-content: space-between;
  font-size: 0.78rem;
  color: var(--cc-text-3);
}

.help-author a {
  color: var(--cc-accent);
  text-decoration: none;
}

.help-author a:hover {
  text-decoration: underline;
}

.sponsor-modal {
  width: min(520px, 100%);
}

.sponsor-hint {
  text-align: center;
}

.sponsor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 1rem;
}

.sponsor-qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}

.sponsor-qr img {
  display: block;
  width: 100%;
  max-width: 220px;
  padding: 6px;
  box-sizing: border-box;
  border: 1px solid rgba(var(--cc-gold-rgb), 0.45);
  border-radius: 8px;
  background: #fff;
}

.sponsor-qr figcaption {
  font-size: 0.85rem;
  letter-spacing: 0.15em;
  color: var(--cc-text-2);
}

@media (max-width: 480px) {
  .help-features {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
