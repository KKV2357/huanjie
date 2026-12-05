/**
 * 宗门「圣女」职位的补齐。
 *
 * 若世界中存在以「合欢」为名的宗门，补齐其领导层与「圣女」职位，
 * 保证宗门信息完整（只补空缺，不覆盖已有值）。
 *
 * 【这里只补职位，不预置人物】
 * 圣女具体是谁、长什么样、什么性情，一律交给 AI 在登场时生成，
 * 源码里不写任何人名与档案，也不往存档里注入 NPC。
 * 想加固定人物，走 shared/data/specialNpcs 的特殊 NPC 事件池，别写回这里。
 */
import type { WorldInfo } from '@/schema/game';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** 圣女在领导层里的写法。不带人名 —— 人名由 AI 生成，不在源码里固定 */
export const HOLY_MAIDEN_TITLE = '合欢圣女';

export function applyHehuanSectEasterEgg(worldInfo: WorldInfo): void {
  const sect = worldInfo.势力信息.find((f: any) => f.名称?.includes('合欢') || f.name?.includes('合欢'));
  if (!sect) return;

  // 兼容 leadership / 领导层 两套字段，只补空缺
  const existing = ((sect as any).领导层 || (sect as any).leadership) as any;
  const next = existing && typeof existing === 'object' ? { ...existing } : ({} as any);

  if (!next.宗主) next.宗主 = '合欢老魔';
  if (!next.最强修为) next.最强修为 = next.宗主修为 || '化神期';
  if (!next.圣女) {
    next.圣女 = HOLY_MAIDEN_TITLE;
    console.log('[角色初始化] 已补齐合欢宗领导层：圣女=' + next.圣女);
  }

  (sect as any).领导层 = next;
  (sect as any).leadership = next;
}
