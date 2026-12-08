/**
 * 幻界 (HuanJie) - 路由配置
 * @author 千夜 | GitHub: qianye60 | Bilibili: 477576651
 * @license CC BY-NC-SA 4.0 - 商业使用需授权
 */
import { createRouter, createMemoryHistory } from 'vue-router';
import ModeSelection from '@/ui/views/ModeSelection.vue';
import CharacterCreation from '@/ui/views/CharacterCreation.vue';
import GameView from '@/ui/views/GameView.vue';

// 创建一个包装组件来传递fullscreen属性
import { h } from 'vue';
import { useRouter } from 'vue-router';
import CharacterManagement from '@/ui/components/character-creation/CharacterManagement.vue';

const FullscreenCharacterManagement = {
  setup() {
    const router = useRouter();

    const handleClose = () => {
      router.push('/');
    };

    const handleCharacterSelected = () => {
      router.push('/game');
    };

    return () =>
      h(CharacterManagement, {
        fullscreen: true,
        onClose: handleClose,
        onCharacterSelected: handleCharacterSelected,
      });
  },
};

// 静态导入所有组件，避免代码分割
import MainGamePanel from '@/ui/components/dashboard/MainGamePanel.vue';
import ApiSettingsView from '@/ui/views/ApiSettingsView.vue';
import MemoryPage from '@/ui/views/game/MemoryPage.vue';
import CharacterPage from '@/ui/views/game/CharacterPage.vue';
import NpcsPage from '@/ui/views/game/NpcsPage.vue';
import InventoryPage from '@/ui/views/game/InventoryPage.vue';
import TechniquesPage from '@/ui/views/game/TechniquesPage.vue';
import SettingsPage from '@/ui/views/game/SettingsPage.vue';
import AssistantPage from '@/ui/views/game/AssistantPage.vue';
import SavePage from '@/ui/views/game/SavePage.vue';
import WorldMapPage from '@/ui/views/game/WorldMapPage.vue';
import EventsPage from '@/ui/views/game/EventsPage.vue';
import SectPage from '@/ui/views/game/SectPage.vue';

// 宗门是一个页面 + 标签；子路由只用来决定选中哪个标签（旧链接仍可用）
const SectTabRoute = { render: () => null };
import GameVariablesPage from '@/ui/views/game/GameVariablesPage.vue';
import PromptsPage from '@/ui/views/game/PromptsPage.vue';
import PromptManagementPanel from '@/ui/components/dashboard/PromptManagementPanel.vue';
import ApiPage from '@/ui/views/game/ApiPage.vue';
import ImportPage from '@/ui/views/game/ImportPage.vue';
import GalleryPage from '@/ui/views/game/GalleryPage.vue';
import GallerySettingsView from '@/ui/views/GallerySettingsView.vue';
import LogsPage from '@/ui/views/game/LogsPage.vue';
import LogSettingsView from '@/ui/views/LogSettingsView.vue';
import SharePage from '@/ui/views/game/SharePage.vue';

const routes = [
  {
    path: '/',
    name: 'ModeSelection',
    component: ModeSelection,
  },
  {
    path: '/creation',
    name: 'CharacterCreation',
    component: CharacterCreation,
  },
  {
    // 提示词管理 - 独立顶级路由，不需要加载游戏数据
    path: '/prompts',
    name: 'PromptsStandalone',
    component: PromptManagementPanel,
  },
  {
    // API 管理 - 与游戏内 /game/api-management 同一个页面（ApiPage），
    // 顶级路由让首页在没有存档时也能直接进
    path: '/api',
    name: 'ApiStandalone',
    component: ApiSettingsView,
  },
  {
    // 生图管理 - 与游戏内 /game/gallery 同一个页面（GalleryPage），
    // 顶级路由让首页在没有存档时也能直接进
    path: '/gallery',
    name: 'GalleryStandalone',
    component: GallerySettingsView,
  },
  {
    // 运行日志 - 与游戏内 /game/logs 同一个页面（LogsPage），
    // 顶级路由让首页在没有存档时也能直接进
    path: '/logs',
    name: 'LogsStandalone',
    component: LogSettingsView,
  },
  {
    path: '/game',
    name: 'Game',
    component: GameView,
    children: [
      {
        path: '',
        name: 'GameMain',
        component: MainGamePanel,
      },
      {
        path: 'memory',
        name: 'Memory',
        component: MemoryPage,
      },
      {
        path: 'gallery',
        name: 'Gallery',
        component: GalleryPage,
      },
      {
        path: 'logs',
        name: 'Logs',
        component: LogsPage,
      },
      {
        path: 'character-details',
        name: 'CharacterDetails',
        component: CharacterPage,
      },
      {
        path: 'npcs',
        name: 'Npcs',
        component: NpcsPage,
      },
      {
        path: 'inventory',
        name: 'Inventory',
        component: InventoryPage,
      },
      {
        path: 'techniques',
        name: 'Techniques',
        component: TechniquesPage,
      },
      {
        path: 'settings',
        name: 'Settings',
        component: SettingsPage,
      },
      {
        // 数据助手：用自然语言改存档（角色 / 功法 / 记忆 / 属性…），改动确认后才落库
        path: 'assistant',
        name: 'Assistant',
        component: AssistantPage,
      },
      {
        path: 'save',
        name: 'Save',
        component: SavePage,
      },
      {
        path: 'world-map',
        name: 'WorldMap',
        component: WorldMapPage,
      },
      {
        path: 'events',
        name: 'Events',
        component: EventsPage,
      },
      {
        path: 'sect',
        name: 'Sect',
        component: SectPage,
        children: [
          {
            path: '',
            name: 'SectIndex',
            redirect: { name: 'SectOverview' },
          },
          {
            path: 'overview',
            name: 'SectOverview',
            component: SectTabRoute,
          },
          {
            path: 'members',
            name: 'SectMembers',
            component: SectTabRoute,
          },
          {
            path: 'management',
            name: 'SectManagement',
            component: SectTabRoute,
          },
          {
            path: 'library',
            name: 'SectLibrary',
            component: SectTabRoute,
          },
          {
            path: 'tasks',
            name: 'SectTasks',
            component: SectTabRoute,
          },
          {
            path: 'contribution',
            name: 'SectContribution',
            component: SectTabRoute,
          },
        ],
      },
      {
        path: 'game-variables',
        name: 'GameVariables',
        component: GameVariablesPage,
      },
      {
        path: 'prompts',
        name: 'Prompts',
        component: PromptsPage,
      },
      {
        path: 'api-management',
        name: 'APIManagement',
        component: ApiPage,
      },
      {
        // 预设导入（世界书 / 提示词预设）做成页内页，和 API 管理等一致，不再弹窗
        path: 'import',
        name: 'PresetImport',
        component: ImportPage,
      },
      {
        // 创意共享：同意后后台静默上传自定义内容（见 useCreativeShare）
        path: 'share',
        name: 'CreativeShare',
        component: SharePage,
      },
    ],
  },
  {
    path: '/management',
    name: 'CharacterManagement',
    component: FullscreenCharacterManagement,
  },
];

const router = createRouter({
  history: createMemoryHistory(),
  routes,
});

export default router;
