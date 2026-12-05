

import type { SaveData, MasteredSkill, TechniqueItem } from '@/schema/game';
import { debug } from '@/shared/utils/debug';
import { currentLayerOf, isSkillUnlocked, skillElementsOf, spellGradeOf, unlockLayerOf } from '@/engine/rules/technique/techniqueLayers';
import { learnedTechniqueIds } from '@/engine/rules/technique/techniqueLearning';
import { concreteCostText } from '@/engine/rules/technique/spellCost';
import { explicitSpellEffect } from '@/engine/rules/technique/spellEffect';
import { rankOf } from '@/engine/rules/technique/spellRank';
import { clampRankToBook } from '@/engine/rules/technique/techniqueSpellPolicy';

/**
 * 根据背包中功法的修炼进度，自动计算已掌握的技能列表
 * @param saveData 存档数据
 * @returns 已掌握的技能数组
 */
export function calculateMasteredSkills(saveData: SaveData): MasteredSkill[] {
  debug.log('掌握技能计算', '开始计算已掌握技能...');

  const masteredSkills: MasteredSkill[] = [];

  // 检查背包物品是否存在
  const itemsMap = (saveData as any)?.角色?.背包?.物品;
  if (!itemsMap) {
    debug.warn('掌握技能计算', '背包物品不存在，返回空数组');
    return masteredSkills;
  }

  // [功法分层] 解锁要同时看「修炼进度」与「功法层数」。
  // 境界锁已删除：realmNow 只作为形参传下去，currentLayerOf / isSkillUnlocked 都不再按它夹取。
  const realmNow = (saveData as any)?.角色?.属性?.境界?.名称 ?? (saveData as any)?.角色?.境界?.名称 ?? '';

  // [持书 ≠ 会法术] 学会一本书，才算拥有它附带的法术。
  // 「已学」的判定口径（三种指针 + 三个镜像字段）集中在 techniqueLearning，不在这里另写一套。
  const { ids: learnedIds, treatAllLearned } = learnedTechniqueIds(
    itemsMap as Record<string, any>,
    saveData,
  );
  const treatAllBooksLearned = treatAllLearned;

  // 统一扫描背包中的全部功法，汇总所有已掌握的技能

  // 遍历背包中的所有物品
  for (const [itemId, item] of Object.entries(itemsMap as Record<string, any>)) {
    // 只处理功法类型的物品
    if ((item as any)?.类型 !== '功法') {
      continue;
    }

    if (!treatAllBooksLearned && !learnedIds.has(itemId)) {
      debug.log('掌握技能计算', `《${(item as any)?.名称}》只是随身携带，尚未学会，跳过其法术`);
      continue;
    }

    if (!treatAllBooksLearned && !learnedIds.has(itemId)) {
      debug.log('掌握技能计算', `《${(item as any)?.名称}》只是随身携带，尚未学会，跳过其法术`);
      continue;
    }

    const technique = item as TechniqueItem;

    // 检查功法是否有技能定义
    if (!technique.功法技能 || typeof technique.功法技能 !== 'object') {
      debug.log('掌握技能计算', `功法 ${technique.名称} 没有技能定义`);
      continue;
    }

    // 获取当前功法的修炼进度与当前层数
    const currentProgress = technique.修炼进度 || 0;
    const currentLayer = currentLayerOf(technique, realmNow);

    debug.log('掌握技能计算', `检查功法 ${technique.名称}，修炼进度: ${currentProgress}，当前层: ${currentLayer}`);

    // 修复：功法技能是数组，不是对象
    // 初始化已解锁技能数组
    if (!technique.已解锁技能) {
      technique.已解锁技能 = [];
    }

    // 遍历功法的所有技能（数组）
    for (const skill of technique.功法技能) {
      const skillName = skill.技能名称;
      // 解锁只看 解锁层（缺省 1 = 学会即可用）；熟练度要求 只作强度档，不再卡解锁（R66）
      const unlocked = isSkillUnlocked(technique, skill, realmNow);

      if (unlocked) {
        // 同步更新功法的已解锁技能数组
        if (!technique.已解锁技能!.includes(skillName)) {
          technique.已解锁技能!.push(skillName);
          debug.log('掌握技能计算', `  添加到已解锁技能: ${skillName}`);
        }
      }

      // [功法/法术拆分] 学会功法＝这本书附带的**全部**法术都进法术列表：
      //   · 已满足解锁条件 → 正常可用（初识起步）；
      //   · 还没修到那一层 → 以「锁定」状态登记，玩家在法术界面能看到「这本书后面还有哪些招」，
      //     但不可施展、不进 AI 上下文（那部分在 AIBidirectionalSystem 里剔除）。
      // 以前是「没解锁就不进列表」，于是玩家永远不知道功法后面还带什么，也看不到「锁定」提示。
      const existingSkill = masteredSkills.find(
        (s) => s.技能名称 === skillName && s.来源 === technique.名称
      );

      if (!existingSkill) {
        // 属性标签随技能一起带走，并强制与功法适配：
        // 法术没写就继承功法的属性，写了功法没有的属性就剔掉（见 skillElementsOf）
        const skillTags = skillElementsOf(technique, skill);
        const grade = spellGradeOf({ 熟练度: 0, 使用次数: 0 } as MasteredSkill);
        // 伤害 / 持续 / 治疗 只搬书上写了的，没写不塞假数（显示层现算）
        const fx = explicitSpellEffect(skill);
        // 阶跟着法术走；书上写得太高（超过这本书品级撑得住的阶）就压回品级上限
        const 阶 = clampRankToBook(rankOf(skill), technique);
        const 属性标签 = Array.isArray(skillTags) && skillTags.length ? { 属性标签: skillTags } : {};
        masteredSkills.push({
          技能名称: skillName,
          技能描述: skill.技能描述 || '',
          来源: technique.名称,
          消耗: concreteCostText(skill.消耗, {
            法力: Number((saveData as any)?.角色?.属性?.法力?.上限 ?? 0),
            血量: Number((saveData as any)?.角色?.属性?.血量?.上限 ?? 0),
            神识: Number((saveData as any)?.角色?.属性?.神识?.上限 ?? 0),
          }),
          熟练度: 0, // 技能独立的熟练度，初始为0
          使用次数: 0,
          // 刚学会功法带出的法术一律从「初识」起算：看过，还没练过
          等级: grade,
          ...(unlocked ? {} : { 锁定: true }),
          阶,
          ...(unlockLayerOf(skill) > 0 ? { 解锁层: unlockLayerOf(skill) } : {}),
          ...属性标签,
          ...fx,
        } as MasteredSkill);

        debug.log('掌握技能计算', `  ${unlocked ? '解锁技能' : '登记锁定法术'}: ${skillName} (来自 ${technique.名称})`);
      } else if (unlocked && existingSkill.锁定) {
        // 同一本书的两个来源同名时，只要有一处解锁即视为已解锁
        existingSkill.锁定 = false;
      } else if (!unlocked) {
        existingSkill.锁定 = true;
      }
    }
  }

  // 老存档里的法术只有一句描述：把招式与效果类型补上，数值交给显示层现算
  for (const sk of masteredSkills) {
    const fx = explicitSpellEffect(sk);
    if (!sk.招式 && fx.招式) sk.招式 = fx.招式;
    if (!sk.效果类型 && fx.效果类型) sk.效果类型 = fx.效果类型;
  }

  debug.log('掌握技能计算', `计算完成，共掌握 ${masteredSkills.length} 个技能`);
  return masteredSkills;
}

/**
 * 更新存档数据中的掌握技能数组
 * 这个函数会自动计算并更新 saveData.掌握技能
 * @param saveData 存档数据（会被直接修改）
 * @returns 更新后的掌握技能数组
 */
export function updateMasteredSkills(saveData: SaveData): MasteredSkill[] {
  const calculatedSkills = calculateMasteredSkills(saveData);

  // 保留现有技能的熟练度和使用次数
  // 如果技能之前就已经掌握，保留其熟练度和使用次数
  const existingSkills =
    (((saveData as any).角色?.技能?.掌握技能 as MasteredSkill[] | undefined) ||
      ((saveData as any).系统?.缓存?.掌握技能 as MasteredSkill[] | undefined) ||
      []) as MasteredSkill[];

  for (const newSkill of calculatedSkills) {
    const existingSkill = existingSkills.find((s: MasteredSkill) =>
      s.技能名称 === newSkill.技能名称 && s.来源 === newSkill.来源
    );

    if (existingSkill) {
      // 保留已有的熟练度和使用次数，并按最新进度重算掌握等级
      newSkill.熟练度 = existingSkill.熟练度;
      newSkill.使用次数 = existingSkill.使用次数;
      newSkill.等级 = spellGradeOf(existingSkill);
      // 解锁层不再从旧记录搬回来：它现在是「书上写的那一层」的读数，
      // 搬旧值会把 R67 迁移后的 1 又盖回 3，法术页就会一直显示「需修到第 3 层」。
    }
  }

  // 更新存档数据（V3：角色.技能.掌握技能 为主；系统.缓存.* 为兼容旧逻辑的镜像）
  if (!(saveData as any).角色) (saveData as any).角色 = {};
  if (!(saveData as any).角色.技能 || typeof (saveData as any).角色.技能 !== 'object') {
    (saveData as any).角色.技能 = { 掌握技能: [], 装备栏: [], 冷却: {} };
  } else {
    if (!Array.isArray((saveData as any).角色.技能.掌握技能)) (saveData as any).角色.技能.掌握技能 = [];
    if (!Array.isArray((saveData as any).角色.技能.装备栏)) (saveData as any).角色.技能.装备栏 = [];
    if (!(saveData as any).角色.技能.冷却 || typeof (saveData as any).角色.技能.冷却 !== 'object') {
      (saveData as any).角色.技能.冷却 = {};
    }
  }
  (saveData as any).角色.技能.掌握技能 = calculatedSkills;

  if (!(saveData as any).系统) (saveData as any).系统 = {};
  if (!(saveData as any).系统.缓存) (saveData as any).系统.缓存 = {};
  (saveData as any).系统.缓存.掌握技能 = calculatedSkills;

  debug.log('掌握技能计算', '已更新存档数据中的掌握技能数组');

  // [世界功法库 / 本地物品库] 每回合结算 / 读档 / 换主修都会走到这里，
  // 正好是「这本书记过、这堆东西写过」的唯一收口。
  // 后台异步、不 await：库写失败不能影响游戏；也不阻塞本回合渲染。
  void (async () => {
    try {
      const { ensureTechniqueLibraryLoaded, recordFromSave } = await import('@/engine/rules/technique/techniqueLibrary');
      await ensureTechniqueLibraryLoaded();
      recordFromSave(saveData, { 出处: String((saveData as any)?.角色?.身份?.名字 || '') });
    } catch (e) {
      debug.warn('世界功法库', `记录失败（不影响游戏）: ${e instanceof Error ? e.message : String(e)}`);
    }
  })();

  void (async () => {
    try {
      const { ensureItemLibraryLoaded, recordFromSave: recordItems } = await import('@/engine/rules/item/itemLibrary');
      await ensureItemLibraryLoaded();
      recordItems(saveData);
    } catch (e) {
      debug.warn('本地物品库', `记录失败（不影响游戏）: ${e instanceof Error ? e.message : String(e)}`);
    }
  })();

  return calculatedSkills;
}
