import type { GameTime } from '@/schema/game';
import { settleGameTime } from '@/engine/rules/world/gameClock';

/**
 * 标准化游戏时间：分钟 / 小时 / 日 / 月 的进位与借位。
 *
 * 实现已经搬到 `utils/gameClock.ts`，这里只做一次转发 —— 全项目仍然只有一份进位算法。
 * 搬家原因：本文件为了拿 `GameTime` 引了 `@/types/game`，那个类型文件会牵出
 * `apiProviders` 与一堆 png 资源，纯逻辑模块（如 `gameClock`）只要顺着这条链被引用，
 * 冒烟测试的 `tsc -p tsconfig.test-utils.json` 就会报 `TS2307: Cannot find module ...png`。
 *
 * 口径提醒：仙道历每月 30 天，不是公历。
 *
 * @param time 要标准化的 GameTime
 * @returns 新的、已标准化的 GameTime（22:90 → 次日 0:30；日 31 → 次月 1 日）
 */
export function normalizeGameTime(time: GameTime): GameTime {
  return settleGameTime(time) as GameTime;
}
