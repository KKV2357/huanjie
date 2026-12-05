/**
 * 功能 → API 的路由与选择。
 *
 * 纯本地配置：决定「哪个功能走哪个 API」，界面显示与 aiService 的实际路由共用这套判定。
 * 不再涉及任何远端账号、额度或模型名单。
 */
import { computed } from 'vue';
import { useAPIManagementStore, type APIConfig, type APIUsageType } from '@/app/stores/apiManagementStore';
import { isTavernEnv } from '@/engine/ai/tavern';
import { AUX_FUNCTIONS } from '@/shared/data/apiProviders';
import { toast } from '@/shared/utils/toast';

export function useApiRouting() {
  const store = useAPIManagementStore();
  const inTavern = isTavernEnv();

  /* 主流程当前使用的 API。酒馆模式下主流程固定使用酒馆，此处返回辅助功能所用的配置。 */
  const activeId = computed(() => {
    if (!inTavern) return store.mainApiId;
    return store.apiAssignments.find((a) => a.type === 'memory_summary')?.apiId ?? 'default';
  });
  const activeApi = computed(() => store.getAPIForType('main'));

  /** 功能实际走哪个 API：判定集中在 store.getAPIForType，界面与 aiService 共用同一份 */
  const resolveApi = (type: APIUsageType): APIConfig | null => store.getAPIForType(type);

  /** 下拉框切换主流程：酒馆里主流程不能换，只能改辅助功能 */
  const selectMain = (apiId: string) => {
    // 允许切回「未指定」：由 getAPIForType 自动挑一条可用渠道
    if (apiId === 'default') {
      store.assignAPI('main', 'default');
      toast.success('主流程已改为自动挑选');
      return;
    }
    const api = store.apiConfigs.find((a) => a.id === apiId);
    if (!api) return;
    if (inTavern) {
      for (const type of AUX_FUNCTIONS) store.assignAPI(type, api.id);
      toast.success(`辅助功能已切到「${api.name}」`);
      return;
    }
    store.assignAPI('main', api.id);
    toast.success(`主流程已切到「${api.name}」`);
  };

  return { store, inTavern, activeId, activeApi, resolveApi, selectMain };
}
