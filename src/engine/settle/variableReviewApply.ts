/**
 * 变量审查的「落地」层 —— 把校验过的指令写回 store 并落盘
 *
 * 为什么单独一层：variableReview.ts 是纯逻辑（能在 node 里跑测试、零依赖），
 * 一旦 import store 就废掉了可测性。所以拆开：纯逻辑算，这一层只负责搬运。
 *
 * 写回范围刻意窄：只写 equipment / inventory / relationships 三块，
 * 角色本体（名字、属性、境界）一律不碰 —— 审查没有权限改这些。
 */

import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { applyReviewCommands, validateReviewCommands, type ReviewCommand } from '@/engine/settle/variableReview';

/** 从 store 拼出一份审查视图（结构同 SaveData 的子集） */
export function buildReviewState(): Record<string, any> {
  const gs = useGameStateStore();
  const character = (gs.character || {}) as Record<string, any>;
  const raw = {
    角色: {
      ...character,
      装备: (gs.equipment || {}) as Record<string, any>,
      背包: (gs.inventory || {}) as Record<string, any>,
    },
    社交: { 关系: (gs.relationships || {}) as Record<string, any> },
  };
  // store 里挂的是 Vue 的响应式代理，直接往下传会让 structuredClone 抛 DataCloneError
  // （「应用修复」整组失败就是这么来的）。这里先落成纯 JSON，审查层拿到的才是普通对象。
  return JSON.parse(JSON.stringify(raw));
}

export interface ApplyReviewOutcome {
  ok: boolean;
  errors: string[];
  changed: string[];
}

/**
 * 应用一组审查指令：先校验、再应用到副本、再逐块写回、最后落盘。
 * 校验不过就整组拒绝（不做「能改几条改几条」——半套修复比不修更难排查）。
 */
export async function applyReviewToStore(commands: ReviewCommand[]): Promise<ApplyReviewOutcome> {
  if (!commands.length) return { ok: false, errors: ['没有可应用的修复'], changed: [] };
  const gs = useGameStateStore();
  const view = buildReviewState();

  const validation = validateReviewCommands(commands, view);
  if (!validation.ok) return { ok: false, errors: validation.errors, changed: [] };

  const { state: next, changed } = applyReviewCommands(view, validation.commands);
  if (!changed.length) return { ok: true, errors: [], changed: [] };

  const nextCharacter = next.角色 || {};
  const nextRelations = next.社交?.关系 || {};

  // 先写装备与背包（同一角色），再写 NPC 关系
  if (changed.some((k) => k.startsWith('角色.装备.'))) {
    gs.updateState('equipment', nextCharacter.装备 || {});
  }
  if (changed.some((k) => k.startsWith('角色.背包.'))) {
    gs.updateState('inventory', nextCharacter.背包 || {});
  }
  if (changed.some((k) => k.startsWith('社交.关系.'))) {
    gs.updateState('relationships', nextRelations);
  }

  try {
    await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false });
  } catch (error) {
    console.warn('[变量审查] 保存失败', error);
  }

  return { ok: true, errors: [], changed };
}
