/**
 * 引擎内核
 *
 * 对外只暴露四样东西：
 *   - 端口定义（ports）：引擎依赖什么
 *   - 路径规则（pathRule）：一条路径允许怎么改
 *   - 领域注册表（registry）：谁拥有哪段路径
 *   - 事务提交（transaction）：一批指令如何原子生效
 *
 * 这一层不 import 任何 Vue / Pinia / store / 组件。
 * 违反这条边界由 ESLint 的 no-restricted-imports 规则拦住（见 eslint.config.ts）。
 */

export * from './ports';
export * from './pathRule';
export * from './registry';
export * from './transaction';
export * from './domains';

import { HUANJIE_DOMAINS } from './domains';
import { createRegistry } from './registry';

/**
 * 幻界的全局领域注册表。
 *
 * 模块加载时构建 —— 如果有重复 id、根路径重叠、模式非法，会在这里直接抛错，
 * 而不是等到某次回合结算时静默写坏存档。
 */
export const huanjieRegistry = createRegistry(HUANJIE_DOMAINS);
