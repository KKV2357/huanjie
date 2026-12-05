/**
 * @fileoverview 装备的「上限类」增幅对账
 *
 * 装备能给的东西分两种。一种是 血量上限 / 法力上限 / 神识上限，存档里存的是绝对值，
 * 没有现算的地方，穿脱时得把数改上去。另一种是后天八司那八项点数，那个由
 * constants/equipmentSlots.ts 的 equipmentFateBonuses 按槽位现算，不落库 ——
 * 落了就会和现算那份叠在一起，面板翻倍。
 *
 * 上限这边也不能只靠「穿上加、脱下减」：AI 改槽位、注入存档、旧档迁移都不走那条路，
 * 加减就会漏。这里改成对账：按槽位算出该有多少，和上次记下的数额比差额，
 * 差多少补多少，数额记在 属性.__装备上限加计。
 */

import { get, set } from 'lodash';
import type { SaveData } from '@/schema/game';
import { equipmentCapBonuses } from '@/shared/constants/equipmentSlots';

/** 存档里记「已经加进上限的那份装备增幅」的字段名 */
const CAP_TRACK_KEY = '__装备上限加计';

const CAP_FIELDS: Array<{ key: '血量上限' | '法力上限' | '神识上限'; path: string; label: string }> = [
  { key: '血量上限', path: '血量', label: '血量' },
  { key: '法力上限', path: '法力', label: '法力' },
  { key: '神识上限', path: '神识', label: '神识' },
];

function ensureAttributes(saveData: SaveData): any {
  const anySave = saveData as any;
  if (anySave.角色?.属性 && typeof anySave.角色.属性 === 'object') return anySave.角色.属性;

  anySave.角色 = anySave.角色 && typeof anySave.角色 === 'object' ? anySave.角色 : {};
  anySave.角色.属性 = {
    境界: { 名称: '凡人', 阶段: '', 当前进度: 0, 下一级所需: 100, 突破描述: '' },
    声望: 0,
    血量: { 当前: 100, 上限: 100 },
    法力: { 当前: 50, 上限: 50 },
    神识: { 当前: 10, 上限: 10 },
    寿命: { 当前: 18, 上限: 80 },
  };
  return anySave.角色.属性;
}

/**
 * 按槽位对一次账：该加多少、上次加了多少，差多少补多少。
 *
 * 老档第一次跑的时候没有记账字段，此时默认「上限里那份装备加成已经算进去了」，
 * 只把现值记下来、不往上加 —— 宁可少算十几点血上限，也不能凭一份不明来历的
 * 存档把玩家的血条顶上去。
 *
 * @returns 有没有真的改过上限
 */
export function reconcileEquipmentCaps(saveData: SaveData): boolean {
  try {
    const attributes = ensureAttributes(saveData);
    const anySave = saveData as any;
    const worn = equipmentCapBonuses(anySave?.角色?.装备, anySave?.角色?.背包);

    const tracked = attributes[CAP_TRACK_KEY];
    if (!tracked || typeof tracked !== 'object') {
      attributes[CAP_TRACK_KEY] = { ...worn };
      return false;
    }

    let changed = false;
    for (const { key, path } of CAP_FIELDS) {
      const want = Number(worn[key]) || 0;
      const had = Number(tracked[key]) || 0;
      if (want === had) continue;

      const pair = get(attributes, path, { 当前: 1, 上限: 1 });
      const newMax = Math.max(1, Number(pair.上限) + (want - had));
      set(attributes, `${path}.上限`, newMax);
      // 当前值压过新上限就跟着压下来，否则血条会显示 120/100
      if (Number(pair.当前) > newMax) set(attributes, `${path}.当前`, newMax);
      tracked[key] = want;
      changed = true;
    }
    return changed;
  } catch (error) {
    console.error('[装备增幅] 上限对账失败:', error);
    return false;
  }
}
