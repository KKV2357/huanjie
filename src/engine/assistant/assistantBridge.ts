/**
 * 数据助手 —— 存档桥接层
 *
 * assistantOps 只管算，这一层负责「把 store 里的东西拿出来」和「把改完的东西塞回去」。
 * 拆开的理由和变量审查一样：纯逻辑要能在 node 里跑测试，import store 就废了。
 *
 * 回灌走 gameStateStore.loadFromSaveData —— 它本来就是各处「改完状态回写」的落地口
 * （变量补丁、门派内容、初始化、回滚都走它），不是给助手新开的后门。
 */

import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useCharacterStore } from '@/app/stores/characterStore';
import { applyAssistantOps, validateAssistantOps, type AssistantChange, type AssistantOp } from '@/engine/assistant/assistantOps';

/** 当前存档快照；没有存档时返回 null */
export function readAssistantSave(): Record<string, any> | null {
  try {
    const save = useGameStateStore().toSaveData({ omitNarrative: true });
    if (!save) return null;
    // toSaveData 给的是新对象，但里面套着 store 的响应式引用，落成纯 JSON 再用
    return JSON.parse(JSON.stringify(save)) as Record<string, any>;
  } catch {
    return null;
  }
}

export interface AssistantApplyOutcome {
  ok: boolean;
  errors: string[];
  changes: AssistantChange[];
}

/**
 * 校验并落地一批改动。
 * 任何一条不过就整批不动 —— 助手最怕「改了一半」，玩家看着界面和存档对不上。
 */
export async function applyAssistantToStore(rawOps: unknown): Promise<AssistantApplyOutcome> {
  const save = readAssistantSave();
  if (!save) return { ok: false, errors: ['还没有进行中的存档'], changes: [] };

  const validation = validateAssistantOps(rawOps, save);
  if (!validation.ok) return { ok: false, errors: validation.errors, changes: [] };
  if (!validation.ops.length) return { ok: false, errors: ['没有可应用的改动'], changes: [] };

  const { state: next, changes } = applyAssistantOps(save, validation.ops);
  if (!changes.length) return { ok: true, errors: [], changes: [] };

  try {
    useGameStateStore().loadFromSaveData(next as any);
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : '写回存档失败'], changes: [] };
  }

  try {
    await useCharacterStore().saveCurrentGame({ notifyIfNoActive: false });
  } catch (error) {
    // 内存已经改了，落盘失败要明确说，别让玩家以为已经存住
    console.warn('[数据助手] 落盘失败', error);
    return {
      ok: false,
      errors: ['改动已生效但写入存档失败，请手动保存一次'],
      changes,
    };
  }

  return { ok: true, errors: [], changes };
}

function numberText(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : String(value ?? '');
}

/** 属性块：{ 当前值, 最大值 } 压成 80/100，其余键原样带出 */
function attributeLine(key: string, value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'string') return `${key} ${value}`;
  if (typeof value !== 'object') return null;
  const obj = value as Record<string, any>;
  if ('当前值' in obj || '数值' in obj || '最大值' in obj) {
    const cur = numberText(obj['当前值'] ?? obj['数值'] ?? '');
    const max = obj['最大值'];
    return max == null ? `${key} ${cur}` : `${key} ${cur}/${numberText(max)}`;
  }
  // 六司之类再套一层：{ 根骨: { 当前值, 最大值 } }
  const inner = Object.entries(obj)
    .map(([k, v]) => attributeLine(k, v))
    .filter((line): line is string => !!line);
  return inner.length ? `${key}｜${inner.join('; ')}` : null;
}

/**
 * 给模型看的存档摘要。
 * 刻意只带「改数据会用到」的部分：全量存档几万字，塞进去既贵又容易让模型跑题。
 */
export function buildAssistantSnapshot(save: Record<string, any> | null): string {
  if (!save) return '';
  const lines: string[] = [];
  const role = (save.角色 ?? {}) as Record<string, any>;
  const social = (save.社交 ?? {}) as Record<string, any>;
  const world = (save.世界 ?? {}) as Record<string, any>;

  // 身份
  const identity = (role.身份 ?? {}) as Record<string, any>;
  const identityParts = Object.entries(identity)
    .filter(([, v]) => v != null && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))
    .slice(0, 14)
    .map(([k, v]) => `${k}：${String(v)}`);
  if (identityParts.length) {
    lines.push('## 角色身份');
    lines.push(identityParts.join('｜'));
  }

  // 属性
  const attrs = (role.属性 ?? {}) as Record<string, any>;
  const attrLines = Object.entries(attrs)
    .map(([k, v]) => attributeLine(k, v))
    .filter((line): line is string => !!line);
  if (attrLines.length) {
    lines.push('## 属性');
    for (const line of attrLines.slice(0, 30)) lines.push(`- ${line}`);
  }

  // 修炼 / 功法
  const cultivation = (role.修炼 ?? {}) as Record<string, any>;
  const cultivationParts = Object.entries(cultivation)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .slice(0, 8)
    .map(([k, v]) => `${k}：${String(v)}`);
  if (cultivationParts.length) {
    lines.push('## 修炼');
    lines.push(cultivationParts.join('｜'));
  }

  const techniques = (role.功法 ?? {}) as Record<string, any>;
  const techniqueEntries = Object.entries(techniques).filter(([, v]) => v && typeof v === 'object');
  if (techniqueEntries.length) {
    lines.push('## 功法');
    for (const [key, value] of techniqueEntries.slice(0, 20)) {
      const t = value as Record<string, any>;
      const name = String(t.名称 ?? t.功法名 ?? key);
      const layer = t.层数 ?? t.当前层数 ?? t.境界;
      const progress = t.经验 ?? t.进度;
      lines.push(`- ${key}｜${name}${layer != null ? `｜${numberText(layer)} 层` : ''}${progress != null ? `｜进度 ${numberText(progress)}` : ''}`);
    }
  }

  // 装备与背包
  const equipment = (role.装备 ?? {}) as Record<string, any>;
  const bag = ((role.背包 ?? {}) as Record<string, any>)?.物品 ?? {};
  const equipParts = Object.entries(equipment)
    .filter(([, v]) => v != null && String(typeof v === 'string' ? v : (v as any)?.物品ID ?? '').trim())
    .map(([slot, v]) => `${slot}=${typeof v === 'string' ? v : String((v as any)?.物品ID ?? '')}`);
  if (equipParts.length) {
    lines.push('## 装备槽');
    lines.push(equipParts.join('｜'));
  }
  const bagEntries = Object.entries(bag as Record<string, any>);
  if (bagEntries.length) {
    lines.push('## 背包');
    for (const [id, item] of bagEntries.slice(0, 40)) {
      const it = (item ?? {}) as Record<string, any>;
      lines.push(`- ${id}｜${String(it.名称 ?? '')}｜${String(it.类型 ?? '')}｜数量 ${numberText(it.数量)}`);
    }
    if (bagEntries.length > 40) lines.push(`- ……另有 ${bagEntries.length - 40} 件未列出`);
  }

  // 位置
  const location = (role.位置 ?? {}) as Record<string, any>;
  if (location.描述) lines.push(`## 位置\n${String(location.描述)}`);

  // 人物关系
  const relations = (social.关系 ?? {}) as Record<string, any>;
  const relationNames = Object.keys(relations);
  if (relationNames.length) {
    lines.push('## 人物');
    for (const name of relationNames.slice(0, 20)) {
      const npc = (relations[name] ?? {}) as Record<string, any>;
      const favor = npc.好感度 ?? npc.好感;
      lines.push(`- ${name}${favor != null ? `｜好感 ${numberText(favor)}` : ''}${npc.身份 ? `｜${String(npc.身份)}` : ''}`);
    }
    if (relationNames.length > 20) lines.push(`- ……另有 ${relationNames.length - 20} 人未列出`);
  }

  // 记忆：只报条数与前几条，够模型判断「删哪条」，又不至于把全文顶爆
  const memory = (social.记忆 ?? {}) as Record<string, any>;
  const memoryBlocks: Array<[string, string]> = [
    ['短期记忆', '短期'],
    ['中期记忆', '中期'],
    ['长期记忆', '长期'],
    ['隐式中期记忆', '隐式中期'],
  ];
  const memoryLines: string[] = [];
  for (const [key, label] of memoryBlocks) {
    const list = memory[key];
    if (!Array.isArray(list) || !list.length) continue;
    memoryLines.push(`- ${label} ${list.length} 条`);
    list.slice(0, 6).forEach((entry, index) => {
      memoryLines.push(`  ${index}. ${String(entry).replace(/\s+/g, ' ').slice(0, 60)}`);
    });
    if (list.length > 6) memoryLines.push(`  ……另有 ${list.length - 6} 条未列出`);
  }
  if (memoryLines.length) {
    lines.push('## 记忆（路径前缀 社交.记忆）');
    lines.push(...memoryLines);
  }

  // 世界
  const worldInfo = (world.信息 ?? {}) as Record<string, any>;
  const worldName = worldInfo.世界名 ?? worldInfo.名称;
  if (worldName) lines.push(`## 世界\n${String(worldName)}`);

  const text = lines.join('\n');
  return text.length > 9000 ? `${text.slice(0, 9000)}\n……（摘要过长已截断）` : text;
}
