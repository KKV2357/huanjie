import type { GameTime, NpcProfile, WorldInfo } from '@/schema/game';

/**
 * 特殊 NPC：固定人设、固定出身，用来给某个场景一个「一见面就有戏」的人。
 *
 * 当前状态：**池子为空**，不预置任何具体角色。
 * 机制仍然完整可用：`shared/utils/eventGenerators` 里的 pickCandidates /
 * generateSpecialNpcEvent 会读这个数组，池子为空时自动回退到普通世界事件，
 * 不报错、不阻塞事件系统。想启用时按下面的约定往里加条目即可。
 *
 * 新增条目必须遵守：
 *   1. 一律为成年人（18 岁以上），年龄写死在 createProfile 里；
 *   2. 不写 `私密信息` / `部位生图`，这两个字段只走 NSFW 运行时，不作为预置数据；
 *   3. personaPrompt 只描述职业、脾气、说话方式与忌讳，不写亲密关系流程；
 *   4. 不引用任何外部作品的角色名、门派名、专有招式名。
 */

export type SpecialNpcSceneTag =
  | 'earth'
  | 'xianxia'
  | 'modern'
  | 'campus'
  | 'city'
  | 'sect'
  | 'jianghu';

export type SpecialNpcDefinition = {
  /** 稳定ID（用于存档标记/去重/后续扩展） */
  id: string;
  /** 用于候选列表展示（不一定等于最终 NPC 名字，但建议一致） */
  displayName: string;
  /** 场景标签：用于筛选"更适合当前世界/地点"的NPC */
  sceneTags: SpecialNpcSceneTag[];
  /** 人设提示词：用于让AI写出更贴合的登场事件（不会直接注入正文，避免污染） */
  personaPrompt: string;
  /** 创建NPC档案（可根据当前时间/地点做轻度适配） */
  createProfile: (ctx: { now: GameTime; playerLocationDesc?: string; worldInfo?: WorldInfo | null }) => NpcProfile;
};

export const SPECIAL_NPCS: SpecialNpcDefinition[] = [];
