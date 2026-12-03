/**
 * 开局伪装页开关。
 *
 * 储存与设置页共用 `dad_game_settings`（不另起一个键）：设置面板保存时是整对象覆盖，
 * 多一个键就多一处被抹掉的机会。默认 **关闭** —— 不开启就直接进首页。
 *
 * 只影响「下一次启动」：伪装页在应用渲染之前，运行中改开关不会把玩家弹回登录页。
 */
const STORAGE_KEY = 'dad_game_settings';

function readRaw(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    // 设置文件损坏时按默认处理：宁可少一道伪装，也不要白屏
    return {};
  }
}

export function isDisguiseLoginEnabled(): boolean {
  return readRaw().disguiseEnabled === true;
}

export function setDisguiseLoginEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readRaw(), disguiseEnabled: enabled === true }));
  } catch {
    /* 存储不可用时保持默认（关闭） */
  }
}
