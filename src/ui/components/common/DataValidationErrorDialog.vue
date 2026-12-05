<template>
  <div v-if="uiStore.showDataValidationError" class="dialog-overlay">
    <div class="dialog-container">
      <div class="dialog-header">
        <AlertTriangle :size="28" class="header-icon" />
        <h2 class="header-title">存档数据异常</h2>
      </div>
      <div class="dialog-content">
        <p class="content-lead">存档结构有问题，游戏可能跑不下去。多半是版本更新或数据损坏。</p>
        <div class="error-list-container">
          <strong class="error-list-title">具体问题：</strong>
          <ul class="error-list">
            <li v-for="(error, index) in uiStore.dataValidationErrorMessages" :key="index" class="error-item">
              {{ error }}
            </li>
          </ul>
        </div>
        <p class="content-suggestion">
          {{ dialogTexts.suggestion }}
          <strong>{{ dialogTexts.warning }}</strong>
        </p>
      </div>
      <div class="dialog-actions">
        <button class="action-button confirm-button" @click="handleConfirm">
          <RefreshCw :size="16" />
          {{ dialogTexts.buttonText }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useUIStore } from '@/app/stores/uiStore';
import { AlertTriangle, RefreshCw } from 'lucide-vue-next';
import { computed } from 'vue';

const uiStore = useUIStore();

const handleConfirm = () => {
  uiStore.confirmDataValidationError();
};

// 根据上下文动态生成对话框文本
const dialogTexts = computed(() => {
  const context = uiStore.dataValidationContext;
  if (context === 'loading') {
    return {
      suggestion: '修复会尽量保留核心进度，只改结构。',
      warning: '已损坏或丢失的数据修不回来；修复前先备份存档。',
      buttonText: '修复存档并继续'
    };
  }
  // 默认为 'creation' 场景
  return {
    suggestion: '修复会按现有角色信息重建一份可用的初始存档。',
    warning: '修为、背包物品等进度会重置；姓名、天赋、灵根保留。',
    buttonText: '重新初始化并修复'
  };
});
</script>

<style scoped>
.dialog-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.75);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
  padding: 1rem;
  animation: fadeIn 0.3s ease-out;
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.dialog-container {
  /* 弹窗需要遮住下层内容，--cc-surface 是半透明的，必须用不透明底 */
  background-color: var(--cc-solid-bg);
  border-radius: 16px;
  padding: 2rem;
  width: 100%;
  max-width: 550px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3);
  border: 1px solid var(--cc-border-strong);
  animation: slideInUp 0.4s cubic-bezier(0.25, 1, 0.5, 1);
}

@keyframes slideInUp {
  from {
    opacity: 0;
    transform: translateY(30px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.dialog-header {
  display: flex;
  align-items: center;
  gap: 1rem;
  margin-bottom: 1.5rem;
  color: var(--cc-danger);
}

.header-icon {
  flex-shrink: 0;
}

.header-title {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 700;
}

.dialog-content {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-bottom: 2rem;
}

.content-lead {
  font-size: 1rem;
  line-height: 1.6;
  color: var(--cc-text);
}

.error-list-container {
  background-color: rgba(var(--cc-danger-rgb), 0.06);
  border: 1px solid rgba(var(--cc-danger-rgb), 0.24);
  border-radius: 8px;
  padding: 1rem;
}

.error-list-title {
  display: block;
  margin-bottom: 0.75rem;
  font-weight: 600;
  color: var(--cc-text);
}

.error-list {
  list-style-type: none;
  padding-left: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.error-item {
  font-family: 'Courier New', Courier, monospace;
  font-size: 0.875rem;
  color: var(--cc-danger);
  padding: 0.5rem;
  background-color: rgba(var(--cc-danger-rgb), 0.06);
  border-radius: 4px;
}

.content-suggestion {
  font-size: 0.875rem;
  line-height: 1.5;
  color: var(--cc-text-2);
}

.content-suggestion strong {
  color: var(--cc-warning);
  font-weight: 600;
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
}

.action-button {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem 1.5rem;
  border: none;
  border-radius: 8px;
  font-size: 1rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
}

.confirm-button {
  background: var(--cc-primary-bg);
  color: #fff;
}

.confirm-button:hover {
  filter: brightness(1.07);
  transform: translateY(-2px);
  box-shadow: var(--cc-primary-shadow);
}
</style>