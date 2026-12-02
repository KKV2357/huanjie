/**
 * 幻界 - 界面文案
 *
 * [修订] 本版本仅提供中文界面：
 *   原「英文翻译映射表（autoTranslateMap，约 96KB）+ 语言状态 + 切换接口」已整体移除，
 *   语言设置面板中的中英文切换入口也一并删除。
 * 约定：中文即 key，t() 直接返回 key，并支持 {name} 形式占位符替换。
 * 备份见 docs/backup/i18n-en-backup.ts（如需恢复英文版可从此文件取回映射表）。
 */

// 固定中文：设置文档语言属性，供字体回退与排版使用
if (typeof document !== 'undefined') {
  document.documentElement.lang = 'zh'
  document.documentElement.dataset.lang = 'zh'
}

export function useI18n() {
  const t = (key: string, params?: Record<string, any>): string => {
    let translation = key
    if (params) {
      for (const param in params) {
        translation = translation.replace(`{${param}}`, String(params[param]))
      }
    }
    return translation
  }

  return { t }
}
