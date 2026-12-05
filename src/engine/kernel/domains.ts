/**
 * 幻界领域规则
 *
 * 设计取舍：**通用结构守卫优先，逐字段白名单其次**。
 *
 * 逐字段枚举 300+ 个路径，漏一个就回归一个；而真正造成存档损坏的只有三类问题：
 *   1. 把对象/数组整体覆盖成 null 或标量（「宗门被清空」就是这个）
 *   2. 顺手创建不存在的中间层，长出一堆空壳
 *   3. 数值越界（血量 −500、月份 13）
 *
 * 这三类都由内核的通用守卫拦截，领域只补充「哪些路径根本不该被 AI 碰」。
 * 新增玩法字段时不需要改这里 —— 只要它能挂在已有容器下。
 */

import type { DomainSpec } from './registry';

/** 玩家本人不能被写进社交关系；宗门若存在必须是完整对象 */
const socialInvariants: DomainSpec['invariants'] = [
  {
    id: 'social.no-player-in-relations',
    label: '玩家本人不得出现在社交关系里',
    check(state) {
      const s = state as Record<string, any>;
      const playerName = String(s?.角色?.身份?.名字 ?? '').trim();
      if (!playerName) return undefined;
      const relations = s?.社交?.关系;
      if (!relations || typeof relations !== 'object') return undefined;
      if (Object.prototype.hasOwnProperty.call(relations, playerName)) {
        return `社交.关系 里出现了玩家本人「${playerName}」`;
      }
      return undefined;
    },
  },
  {
    id: 'social.sect-shape',
    label: '宗门存在时必须是带名称的对象',
    check(state) {
      const s = state as Record<string, any>;
      const sect = s?.社交?.宗门;
      if (sect === undefined || sect === null) return undefined;
      if (typeof sect !== 'object' || Array.isArray(sect)) {
        return '社交.宗门 被写成了非对象';
      }
      const name = String(sect.名称 ?? '').trim();
      if (!name) return '社交.宗门 缺少名称';
      return undefined;
    },
  },
  {
    id: 'social.memory-arrays',
    label: '记忆各段必须是数组',
    check(state) {
      const s = state as Record<string, any>;
      const mem = s?.社交?.记忆;
      if (!mem || typeof mem !== 'object') return undefined;
      for (const key of ['短期记忆', '中期记忆', '长期记忆', '隐式中期记忆']) {
        const v = mem[key];
        if (v !== undefined && !Array.isArray(v)) {
          return `社交.记忆.${key} 被写成了 ${Array.isArray(v) ? 'array' : typeof v}`;
        }
      }
      return undefined;
    },
  },
];

const characterInvariants: DomainSpec['invariants'] = [
  {
    id: 'character.effects-array',
    label: '状态效果必须是数组',
    check(state) {
      const s = state as Record<string, any>;
      const v = s?.角色?.效果;
      if (v !== undefined && !Array.isArray(v)) return '角色.效果 被写成了非数组';
      return undefined;
    },
  },
  {
    id: 'character.hp-bound',
    label: '血量当前值不得超过上限',
    check(state) {
      const s = state as Record<string, any>;
      const hp = s?.角色?.属性?.血量;
      if (!hp || typeof hp !== 'object') return undefined;
      const cur = Number(hp.当前);
      const max = Number(hp.上限);
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0 && cur > max) {
        return `角色.属性.血量.当前(${cur}) 超过上限(${max})`;
      }
      return undefined;
    },
  },
];

const HOUR_MIN = [0, 23] as const;
const MINUTE_MIN = [0, 59] as const;

export const HUANJIE_DOMAINS: readonly DomainSpec[] = [
  {
    id: 'meta',
    label: '元数据',
    root: ['元数据'],
    rules: [
      { pattern: '版本号', deny: true, reason: '版本号由程序维护' },
      { pattern: '存档ID', deny: true, reason: '存档标识由程序维护' },
      { pattern: '创建时间', deny: true, reason: '创建时间不可改写' },
      { pattern: '更新时间', deny: true, reason: '更新时间由程序写入' },
      { pattern: '时间.年', kind: 'number', clamp: [1, 100000], create: true },
      { pattern: '时间.月', kind: 'number', clamp: [1, 12], create: true },
      { pattern: '时间.日', kind: 'number', clamp: [1, 31], create: true },
      { pattern: '时间.小时', kind: 'number', clamp: HOUR_MIN, create: true },
      { pattern: '时间.分钟', kind: 'number', clamp: MINUTE_MIN, create: true },
      { pattern: '游戏时长秒', kind: 'number', clamp: [0, 1e9], create: true },
      { pattern: '存档名', kind: 'string', create: false },
      { pattern: '游戏版本', kind: 'string', create: true },
      { pattern: '**', create: false },
    ],
  },
  {
    id: 'character',
    label: '角色',
    root: ['角色'],
    invariants: characterInvariants,
    rules: [
      { pattern: '身份.名字', kind: 'string', create: false },
      { pattern: '属性.血量.当前', kind: 'number', clamp: [0, 1e9], create: false },
      { pattern: '属性.血量.上限', kind: 'number', clamp: [1, 1e9], create: false },
      { pattern: '属性.法力.当前', kind: 'number', clamp: [0, 1e9], create: false },
      { pattern: '属性.法力.上限', kind: 'number', clamp: [1, 1e9], create: false },
      { pattern: '属性.神识.当前', kind: 'number', clamp: [0, 1e9], create: false },
      { pattern: '属性.神识.上限', kind: 'number', clamp: [1, 1e9], create: false },
      { pattern: '属性.寿命.当前', kind: 'number', clamp: [0, 1e9], create: false },
      { pattern: '属性.寿命.上限', kind: 'number', clamp: [1, 1e9], create: false },
      { pattern: '属性.声望', kind: 'number', clamp: [-1e6, 1e6], create: false },
      { pattern: '位置.x', kind: 'number', create: false },
      { pattern: '位置.y', kind: 'number', create: false },
      { pattern: '位置.灵气浓度', kind: 'number', clamp: [0, 100], create: false },
      { pattern: '背包.**', create: true },
      { pattern: '装备.**', create: true },
      { pattern: '功法.**', create: true },
      { pattern: '技能.**', create: true },
      { pattern: '修炼.**', create: true },
      { pattern: '身体.**', create: true },
      { pattern: '效果', kind: 'array', create: false },
      { pattern: '效果.*', create: true },
      { pattern: '身份.**', create: false },
      // 角色结构是固定的：没被上面规则覆盖的路径一律要求已存在，
      // 防止 AI 写出「属性.不存在.深处」这类长错位置的分支
      { pattern: '**', create: false },
    ],
  },
  {
    id: 'social',
    label: '社交',
    root: ['社交'],
    invariants: socialInvariants,
    rules: [
      { pattern: '宗门.名称', kind: 'string', create: true },
      { pattern: '宗门.**', create: true },
      { pattern: '记忆.短期记忆', kind: 'array', create: false },
      { pattern: '记忆.中期记忆', kind: 'array', create: false },
      { pattern: '记忆.长期记忆', kind: 'array', create: false },
      { pattern: '记忆.隐式中期记忆', kind: 'array', create: false },
      { pattern: '记忆.**', create: true },
      { pattern: '关系', kind: 'object', create: false },
      { pattern: '关系.*', create: true },
      { pattern: '关系.*.**', create: true },
      { pattern: '**', create: true },
    ],
  },
  {
    id: 'world',
    label: '世界',
    root: ['世界'],
    rules: [
      { pattern: '信息.**', create: true },
      { pattern: '**', create: true },
    ],
  },
  {
    id: 'system',
    label: '系统',
    root: ['系统'],
    rules: [
      { pattern: '联机', deny: true, reason: '联机状态由程序维护' },
      { pattern: '联机.**', deny: true, reason: '联机状态由程序维护' },
      { pattern: '历史.叙事', kind: 'array', create: false },
      { pattern: '历史.**', create: true },
      { pattern: '行动队列.**', create: true },
      { pattern: '**', create: true },
    ],
  },
];
