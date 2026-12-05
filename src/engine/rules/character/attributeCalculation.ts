import type { InnateAttributes, Item, Equipment, SaveData } from '@/schema/game';
import type { Talent } from '@/schema';
import { LOCAL_TALENTS } from '@/shared/data/creationData';
import {
  FATE_ATTRIBUTES, FATE_CN_TO_EN, FATE_ATTRIBUTE_ALIASES, normalizeFateAttributes,
} from '@/shared/constants/fateAttributes';
import { equipmentFateBonuses } from '@/shared/constants/equipmentSlots';
import { techniqueFateBonuses, techniqueLayerTotals } from '@/engine/rules/technique/techniqueBonusApply';
import { TIER_KEYS, finalTierOf, spiritAgeBonusOf } from '@/shared/constants/realmProgression';

/**
 * 计算装备提供的后天八司加成
 *
 * 口径统一交给 constants/equipmentSlots.ts 的 equipmentFateBonuses：
 * 三块增幅都认、默认行头不算、服饰魅力归 charmClothing。
 * 这里只做一次别名归一，别在本地再写一套遍历，两套口径迟早对不上。
 */
export function calculateEquipmentBonuses(equipment: Equipment, inventory: SaveData['背包']): InnateAttributes {
  const live = equipmentFateBonuses(equipment, inventory);
  return normalizeFateAttributes(live, 0);
}

/**
 * 从角色存档数据中计算天赋提供的后天八司加成
 */
export function calculateTalentBonusesFromCharacter(saveData: SaveData): InnateAttributes {
  const bonuses: InnateAttributes = {
    气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0
  };

  // 获取角色的天赋名称列表（V3：角色.身份）
  const character = (saveData as any).角色?.身份 ?? null;
  const characterTalents = character?.天赋 || [];

  // 遍历角色的每个天赋
  characterTalents.forEach((talent: any) => {
    let talentData: Talent | undefined;
    let talentName: string;

    if (typeof talent === 'string') {
      talentName = talent;
      // 在LOCAL_TALENTS中查找对应的天赋数据
      talentData = LOCAL_TALENTS.find(t => t.name === talentName);
    } else if (talent && typeof talent === 'object') {
      talentName = talent.名称 || '';
      // 先尝试在LOCAL_TALENTS中查找
      talentData = LOCAL_TALENTS.find(t => t.name === talentName);

      // 如果找不到预定义天赋，但天赋对象本身有effects，直接使用
      if (!talentData && talent.effects) {
        talentData = {
          id: 0,
          name: talentName,
          description: talent.描述 || '',
          talent_cost: 0,
          rarity: 1,
          effects: talent.effects
        };
      }
    }

    if (talentData && talentData.effects) {
      // 使用现有的calculateTalentBonuses函数处理单个天赋
      const singleTalentBonuses = calculateTalentBonuses([talentData]);

      // 累加到总bonuses中
      Object.keys(bonuses).forEach(attr => {
        bonuses[attr as keyof InnateAttributes] += singleTalentBonuses[attr as keyof InnateAttributes];
      });
    }
  });

  return bonuses;
}

/**
 * 计算天赋提供的后天八司加成
 */
export function calculateTalentBonuses(talents: Talent[]): InnateAttributes {
  const bonuses: InnateAttributes = {
    气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0
  };

  talents.forEach(talent => {
    if (talent.effects && Array.isArray(talent.effects)) {
      talent.effects.forEach(effect => {
        // 如果是字符串，跳过（字符串描述格式不参与属性计算）
        if (typeof effect === 'string') return;

        // 支持中文格式："后天八司"
        if (effect.类型 === '后天八司') {
          const target = effect.目标;
          const value = Number(effect.数值) || 0;

          // 历史属性名 / 战斗属性统一按先天八司归一（气血 / 体魄 / 身法各自独立）
          const chineseAttr: string | undefined = FATE_ATTRIBUTE_ALIASES[String(target)] ?? String(target);

          if (chineseAttr && chineseAttr in bonuses) {
            (bonuses as InnateAttributes)[chineseAttr as keyof InnateAttributes] += value;
          }
        }

        // 支持英文格式：后端API格式（如果effect有这些属性）
        if ('type' in effect && effect.type === 'ATTRIBUTE_MODIFIER') {
          const target = 'target' in effect ? effect.target : undefined;
          const value = 'value' in effect ? Number(effect.value) || 0 : 0;

          if (!target) return;

          // STR/CON→体魄、DEX→身法、INT/SPI→悟性、LUK→气运
          const chineseAttr = FATE_ATTRIBUTE_ALIASES[target as string] as keyof InnateAttributes | undefined;
          if (chineseAttr && chineseAttr in bonuses) {
            bonuses[chineseAttr] += value;
          }
        }
      });
    }
  });

  return bonuses;
}

/**
 * 计算当前修炼/已装备功法提供的属性加成
 */
export function calculateTechniqueBonuses(saveData: SaveData): InnateAttributes {
  const bonuses: InnateAttributes = { 气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0};
  const itemsMap = ((saveData as any)?.角色?.背包?.物品 ?? (saveData as any)?.背包?.物品 ?? {}) as Record<string, Item>;
  const techniqueState = (saveData as any)?.角色?.功法 ?? {};
  const seen = new Set<string>();

  const addFromItem = (id: string | null | undefined, item?: Item) => {
    const key = id || '';
    const row = item || (key ? itemsMap[key] : undefined);
    if (!row || row.类型 !== '功法') return;
    const dedupe = key || String(row.名称 || '');
    if (!dedupe || seen.has(dedupe)) return;
    seen.add(dedupe);
    const attributeBonuses = row.功法效果?.属性加成;
    if (!attributeBonuses) return;
    for (const attr of Object.keys(bonuses) as Array<keyof InnateAttributes>) {
      bonuses[attr] += Number(attributeBonuses[attr] || 0) || 0;
    }
  };

  addFromItem(techniqueState?.当前功法ID);
  addFromItem(techniqueState?.功法套装?.主修);
  for (const [id, item] of Object.entries(itemsMap)) {
    if (item?.类型 === '功法' && item.已装备 === true) addFromItem(id, item);
  }

  // [功法每层加成] 除了旧字段 功法效果.属性加成，层级里那套「防御 +6% / 速度 +4% / 悟性 +3 点」
  // 也要折算成八司点数 —— 否则功法页写着加成，实际一点不变强。
  // 基数只取「先天八司 + 存档后天八司」，不含装备/天赋/功法自身，避免互相递归放大。
  try {
    const totals = techniqueLayerTotals(saveData);
    const character = (saveData as any)?.角色?.身份 ?? {};
    const innate = normalizeFateAttributes(character?.先天八司, 0);
    const stored = normalizeFateAttributes(character?.后天八司, 0);
    const baseFate = Object.fromEntries(
      FATE_ATTRIBUTES.map(k => [k, (Number(innate[k]) || 0) + (Number(stored[k]) || 0)]),
    ) as Record<string, number>;
    const fate = techniqueFateBonuses(totals, baseFate);
    bonuses.体魄 += fate.体魄;
    bonuses.身法 += fate.身法;
    bonuses.悟性 += fate.悟性;
  } catch (e) {
    console.warn('[功法加成] 每层加成折算失败（不影响其它加成）:', e);
  }

  return bonuses;
}

/**
 * 计算最终的八司属性（先天走境界链 + 后天）
 *
 * @param options.年龄 角色当前年龄。精神那条年龄线（修士每满 5 岁 +1）要用它，
 *   存档里的 `身份.年龄` 是「自动」字段、常常没落库，所以调用方（角色页）直接把
 *   由生日 + 游戏时间推出来的年龄传进来，别在这里猜。
 */
export function calculateFinalAttributes(
  innateAttributes: InnateAttributes,
  saveData: SaveData,
  options: { 年龄?: number } = {},
): {
  先天八司: InnateAttributes,
  后天八司: InnateAttributes,
  最终八司: InnateAttributes
} {
  // [BUG修复] 动态计算后天八司，确保装备和天赋加成正确显示
  // 1. 从存档读取基础后天八司（可能包含永久加成）
  const character = (saveData as any).角色?.身份 ?? null;
  const storedAcquiredAttributes = normalizeFateAttributes(character?.后天八司, 0);

  // 2. 计算装备加成（实时计算，确保准确）
  const equipmentState = (saveData as any).角色?.装备 ?? null;
  const inventoryState = (saveData as any).角色?.背包 ?? null;
  const equipmentBonuses = calculateEquipmentBonuses(equipmentState, inventoryState);

  // 3. 计算天赋加成
  const talentBonuses = calculateTalentBonusesFromCharacter(saveData);

  // 4. 计算已装备功法加成
  const techniqueBonuses = calculateTechniqueBonuses(saveData);

  // 5. 合并所有后天加成（8 项统一遍历，旧档缺项由 normalizeFateAttributes 补齐）
  const bonusSources: Array<Partial<InnateAttributes>> = [
    storedAcquiredAttributes, equipmentBonuses, talentBonuses, techniqueBonuses,
  ];
  const totalAcquiredAttributes = Object.fromEntries(
    FATE_ATTRIBUTES.map(k => [k, bonusSources.reduce((sum, src) => sum + (Number(src[k]) || 0), 0)]),
  ) as unknown as InnateAttributes;

  // 6. 计算最终属性
  //
  // 【五维要先按境界走完成长链，再叠后天】
  // 先天八司存的是**凡俗天赋起点**（玩家在创角滑条上分的那份），不是当前境界的绝对值：
  // 凡人 → 练气初期 ×2、练气初→中 +增量 …（表见 constants/realmProgression）。
  // 这里以前只做 `先天 + 后天`，于是「练气中期」的角色在属性页上五维跟凡人一样大，
  // 而右边「作用」栏的血量/防御又是按境界算的 —— 同一张表两套口径，玩家一眼就看出来不对。
  // 现在与 utils/fateDerived.ts 的 deriveFate 完全同口径：走链 → 再加后天扁平加成。
  // 悟性/气运不随境界长（只有五维走这条链），魅力走「大境界 ×8%…1%」另一条链，
  // 由 useCharacterSheet 用 charmFinalOf 单独覆盖，所以这里都保持原值。
  const innate = normalizeFateAttributes(innateAttributes, 0);
  const realm = (character as any)?.境界 ?? (saveData as any).角色?.属性?.境界;
  let walked: Record<string, number> = innate as unknown as Record<string, number>;
  try {
    const tier = finalTierOf(innate as any, realm);
    walked = { ...(innate as unknown as Record<string, number>) };
    for (const key of TIER_KEYS) walked[key] = tier[key];
  } catch {
    /* 境界认不出时退回凡人口径，至少不会算崩 */
  }

  const finalAttributes = Object.fromEntries(
    FATE_ATTRIBUTES.map(k => [k, (walked[k] ?? 0) + totalAcquiredAttributes[k]]),
  ) as unknown as InnateAttributes;

  // 精神的年龄线：每满 5 岁 +1，所有乘算之后才加，不参与倍率。
  // 只对修士生效 —— 凡人精神恒为天赋值（天生 10 恒为 10，天生 13 恒为 13）。
  const age = Number(options.年龄 ?? (character as any)?.年龄 ?? (saveData as any).角色?.身份?.年龄 ?? 0);
  const ageLine = Number.isFinite(age) && age > 0 ? spiritAgeBonusOf(age, realm) : 0;
  if (ageLine > 0) finalAttributes.精神 = Math.max(0, finalAttributes.精神 + ageLine);

  return {
    先天八司: innateAttributes,
    后天八司: totalAcquiredAttributes,
    最终八司: finalAttributes
  };
}

/**
 * 转换中文属性键名为英文（用于组件传参）
 */
export function convertToEnglishAttributes(chineseAttrs: InnateAttributes): Record<string, number> {
  const normalized = normalizeFateAttributes(chineseAttrs, 0);
  return Object.fromEntries(FATE_ATTRIBUTES.map(k => [FATE_CN_TO_EN[k], normalized[k]]));
}

/**
 * 获取属性值的描述文字
 */
export function getAttributeDescription(attributeName: string, value: number): string {
  const descriptions: Record<string, Record<number, string>> = {
    气血: {
      0: "气若游丝", 1: "血气亏虚", 2: "气血不足", 3: "气血平平",
      4: "气血尚可调匀", 5: "气血渐旺", 6: "血气充盈", 7: "气血两盛",
      8: "血如江河", 9: "寿元绵长", 10: "气血长河"
    },
    体魄: {
      0: "弱不禁风", 1: "皮肉娇弱", 2: "筋骨单薄", 3: "体格一般",
      4: "身子结实", 5: "筋骨强健", 6: "皮糙肉厚", 7: "百毒难侵",
      8: "铜皮铁骨", 9: "刀枪难伤", 10: "金刚不坏"
    },
    身法: {
      0: "步履蹒跚", 1: "手脚笨拙", 2: "身形迟滞", 3: "步法中平",
      4: "进退有度", 5: "身手矫捷", 6: "步履如风", 7: "闪转腾挪",
      8: "踏雪无痕", 9: "缩地成寸", 10: "来去无踪"
    },
    灵性: {
      0: "灵气不显", 1: "灵性微弱", 2: "灵性较低", 3: "灵性一般",
      4: "灵性尚可", 5: "灵性不错", 6: "灵性敏锐", 7: "灵性超群",
      8: "灵性过人", 9: "灵性绝佳", 10: "天人感应"
    },
    悟性: {
      0: "愚钝如牛", 1: "悟性极差", 2: "悟性较差", 3: "悟性一般",
      4: "悟性尚可", 5: "悟性不错", 6: "悟性敏锐", 7: "悟性超群",
      8: "悟性过人", 9: "悟性绝佳", 10: "一点即通"
    },
    气运: {
      0: "厄运缠身", 1: "运气极差", 2: "运气较差", 3: "运气一般",
      4: "运气尚可", 5: "运气不错", 6: "运气颇佳", 7: "运气极好",
      8: "福星高照", 9: "洪福齐天", 10: "天命之子"
    },
    魅力: {
      0: "面目可憎", 1: "其貌不扬", 2: "容貌平平", 3: "容貌一般",
      4: "容貌尚可", 5: "容貌不错", 6: "容貌出众", 7: "美貌动人",
      8: "倾国倾城", 9: "绝世容颜", 10: "天人之姿"
    },
    精神: {
      0: "神思混沌", 1: "精神涣散", 2: "精神不济", 3: "精神平平",
      4: "神思清明", 5: "精神饱满", 6: "神识凝练", 7: "心如明镜",
      8: "神识如渊", 9: "神魂凝实", 10: "神魂圆满"
    }
  };

  if (attributeName in descriptions) {
    const attrDescriptions = descriptions[attributeName];
    if (value in attrDescriptions) {
      return attrDescriptions[value];
    }
  }

  return `未知境界(${value})`;
}
