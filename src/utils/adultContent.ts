/**
 * 成人内容开关（无依赖，供 tavern.ts / aiService.ts 共用）
 *
 * 为什么要单独一个文件：
 *   - `tavern.ts` 里已经有 `isTavernEnv()`，但它因为 import 了 aiService，
 *     不能再被 aiService 反向 import（会形成循环依赖）。
 *   - Gemini 请求要判断「要不要关安全过滤」，只依赖这里的 localStorage 读取即可。
 */

/**
 * 读设置里的 NSFW 开关。
 * `dad_game_settings.enableNsfwMode` 缺失时按开启处理 —— 与
 * `getNsfwSettingsFromStorage()` 的默认值保持一致，避免两处判定打架。
 */
export function readNsfwModeFromStorage(): boolean {
  try {
    const raw = localStorage.getItem('dad_game_settings')
    if (!raw) return true
    const parsed = JSON.parse(raw) as { enableNsfwMode?: boolean } | null
    if (!parsed || typeof parsed !== 'object') return true
    return parsed.enableNsfwMode !== false
  } catch {
    return true
  }
}
