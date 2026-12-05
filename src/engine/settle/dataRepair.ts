/**
 * 数据修复和清洗工具
 *
 * 功能:
 * - 修复AI返回的不完整或错误的存档数据
 * - 填充缺失的必需字段
 * - 验证并修正数据类型和范围
 *
 * 被以下文件引用:
 * - src/stores/characterStore.ts
 */

import { FATE_MAX_PER_ITEM } from '@/shared/constants/fateAttributes';
import { TRAIT_COUNT_MAX } from '@/shared/constants/talentDb';
import type { SaveData, Item, NpcProfile, GameTime, Realm, PlayerAttributes, PlayerLocation } from '@/schema/game';
import type { GradeType } from '@/shared/data/itemQuality';
import { cloneDeep } from 'lodash';
import { isSaveDataV3, migrateSaveDataToLatest } from '@/platform/storage/saveMigration';
import { isSaveDataV3Shape, validateSaveDataV3 } from '@/platform/storage/saveValidationV3';
import { normalizeBackpackCurrencies } from '@/engine/rules/item/currencySystem';
import { FIVE_ELEMENTS, majorRealmOf, normalizeElementTags } from '@/engine/rules/technique/techniqueLayers';
import { hasTechniquePointer, techniquePointersOf } from '@/engine/rules/technique/techniqueLearning';
import { normalizeBookBonuses, mergeCapstoneIntoLastLayer } from '@/engine/rules/technique/techniqueBonus';
import { progressPctOf, totalExperienceOf } from '@/engine/rules/technique/techniqueExperience';
import { normalizeGameTime } from '@/shared/utils/time';
import { minLayersForTags } from '@/shared/data/spiritRoots';
import { inkByName, inkOf, paperOf } from '@/engine/rules/technique/talisman';
import {
  emptyEquipmentSlots, normalizeEquipmentSlots, stripEquippedFateFromStored,
} from '@/shared/constants/equipmentSlots';
import { fillNpcDefaultOutfit } from '@/shared/constants/npcDefaultOutfit';
import { materializeNpcEquipItems, materializeNpcOutfitFromSplendor } from '@/engine/rules/item/npcEquipMaterialize';
import { checkEquipmentInvariants } from '@/engine/settle/equipmentInvariants';
import { gradeOfTier, techniqueTierOfLayers } from '@/shared/data/techniqueTiers';
import { canSenseQiAt, MORTAL_PROGRESS_COST } from '@/shared/constants/cultivationRequirement';
import { MORTAL_LIFESPAN, legacyLifespanOf, lifespanBonusOf, stableMortalLifespan } from '@/shared/constants/lifespan';
import { RANK_COST_RANGE, rankOf } from '@/engine/rules/technique/spellRank';
import { clampRankToBook, normalizeSpellUnlockLayers } from '@/engine/rules/technique/techniqueSpellPolicy';
import { migrateLegacySpellUnlock } from '@/engine/rules/technique/spellUnlockMigration';
import { normalizeFateAndSpirit, raiseVitalCapsToTier } from '@/engine/settle/vitalFields';
import { ensureBirthday, currentAgeOf } from '@/engine/rules/character/lifespanCalculator';
import { migrateEightSiFields } from '@/engine/rules/character/eightSiMigration';
import { reconcileEquipmentCaps } from '@/engine/rules/item/equipmentBonusApplier';
import { mergeStackableItems } from '@/engine/rules/item/itemStacks';
import { hydrateItemsByCode } from '@/engine/rules/item/itemLibrary';

/**
 * 由名称稳定地挑一个五行下标（同名功法每次都得到同一个属性）。
 * 用它兜底而不是随机：随机的话每次读档都会换属性，玩家会觉得「功法属性乱跳」。
 */
function stableElementIndex(name: unknown): number {
  const s = String(name ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return h % FIVE_ELEMENTS.length;
}

/**
 * 补设主修功法（只在信息完全缺失、且答案唯一时动手）。
 *
 * 为什么需要：`角色.功法` 有三个等价指针 —— `当前功法ID`、`功法套装.主修`、`修炼.修炼功法`。
 * 开局时模型经常一个都不写，于是这本书在功法页是「未修炼」，属性结算也不会把功法效果算进去，
 * 法术列表更是空的。既然背包里只有这一本、角色又已经入了道，那「它在修的就是它」是唯一合理答案。
 *
 * 保守边界：凡人（未入道）不补；多本功法不补（分不清该修哪本）；已有任一指针不补（尊重既有选择）。
 */
function repairMainTechnique(save: any): void {
  const bag = save?.角色?.背包?.物品;
  if (!bag || typeof bag !== 'object') return;

  const books = Object.entries(bag as Record<string, any>)
    .filter(([id, it]) => !!id && it && typeof it === 'object' && it.类型 === '功法');
  if (books.length !== 1) return;

  const [bookId, book] = books[0];
  if (!save.角色.功法 || typeof save.角色.功法 !== 'object') return;

  const tech = save.角色.功法;
  // 修炼槽里的引用也算「已经有指向」，此时不补，交给一致性校验去纠错
  if (hasTechniquePointer(techniquePointersOf(save)) || save.角色?.修炼?.修炼功法?.物品ID) return;

  const realm = majorRealmOf(save?.角色?.属性?.境界?.名称 ?? save?.角色?.境界?.名称);
  if (!realm || realm === '凡人') return;

  tech.当前功法ID = bookId;
  if (!tech.功法套装 || typeof tech.功法套装 !== 'object') tech.功法套装 = { 主修: null, 辅修: [] };
  tech.功法套装.主修 = bookId;
  if (!Array.isArray(tech.功法套装.辅修)) tech.功法套装.辅修 = [];
  if (!tech.功法进度 || typeof tech.功法进度 !== 'object') tech.功法进度 = {};
  if (!tech.功法进度[bookId]) {
    tech.功法进度[bookId] = { 熟练度: Number(book.修炼进度) || 0, 已解锁技能: [] };
  }

  if (!save.角色.修炼 || typeof save.角色.修炼 !== 'object') {
    save.角色.修炼 = { 修炼功法: null, 修炼状态: { 模式: '未修炼' } };
  }
  if (!save.角色.修炼.修炼功法) {
    save.角色.修炼.修炼功法 = { 物品ID: bookId, 名称: String(book.名称 || '') };
  }
  // 已装备 是「这本书在用」的镜像，属性结算会额外扫描 已装备 的功法
  if (book.已装备 !== true) book.已装备 = true;

  console.log(`[数据修复] 补设主修功法：《${book.名称 || bookId}》`);
}

/**
 * 修复并清洗存档数据，确保所有必需字段存在且格式正确
 */
export function repairSaveData(saveData: SaveData | null | undefined): SaveData {
  console.log('[数据修复] 开始修复存档数据');

  // 抛异常时 catch 分支要拿它兜底：修补是逐字段就地改的，中断时手里那份往往只是「修到一半」，
  // 结构仍完整，比一个空白角色有用得多。
  let working: any = null;

  try {
    if (!saveData || typeof saveData !== 'object') {
      console.error('[数据修复] 存档数据为空或无效，创建默认存档');
      return createMinimalSaveDataV3();
    }

    // 统一入口：非V3一律先迁移到V3（迁移后只保留V3结构）
    const migrated = isSaveDataV3(saveData) ? (saveData as any) : migrateSaveDataToLatest(saveData as any).migrated;
    const repaired = cloneDeep(migrated) as any;
    working = repaired;
    // 第 47 轮改名：先天六司/后天六司 → 先天八司/后天八司（老档、老模板、AI 写错的名字都在这步兜住）
    migrateEightSiFields(repaired);

    // --- 元数据 ---
    repaired.元数据 = repaired.元数据 && typeof repaired.元数据 === 'object' ? repaired.元数据 : createMinimalSaveDataV3().元数据;
    repaired.元数据.版本号 = 3;
    repaired.元数据.存档ID = repaired.元数据.存档ID || `save_${Date.now()}`;
    repaired.元数据.存档名 = repaired.元数据.存档名 || '自动存档';
    repaired.元数据.创建时间 = repaired.元数据.创建时间 || new Date().toISOString();
    repaired.元数据.更新时间 = new Date().toISOString();
    repaired.元数据.游戏时长秒 = validateNumber(repaired.元数据.游戏时长秒, 0, 999999999, 0);
    repaired.元数据.时间 = repairGameTime(repaired.元数据.时间);

    // --- 角色 ---
    repaired.角色 = repaired.角色 && typeof repaired.角色 === 'object' ? repaired.角色 : createMinimalSaveDataV3().角色;
    repaired.角色.身份 = repaired.角色.身份 && typeof repaired.角色.身份 === 'object' ? repaired.角色.身份 : createMinimalSaveDataV3().角色.身份;

    repaired.角色.身份.名字 = repaired.角色.身份.名字 || '无名修士';
    repaired.角色.身份.性别 = repaired.角色.身份.性别 || '男';
    if (!repaired.角色.身份.出生日期) repaired.角色.身份.出生日期 = { 年: 982, 月: 1, 日: 1 };
    if (!repaired.角色.身份.先天八司 || typeof repaired.角色.身份.先天八司 !== 'object') {
      repaired.角色.身份.先天八司 = { 气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5};
    } else {
      // 旧档只有「根骨」时拆成 气血 / 体魄 / 身法，其余补默认值。
      // 上限走 FATE_MAX_PER_ITEM（20）：创角滑条、store 的 innateAttributes 都按 20 收，
      // 这里再按 10 夹会把人花钱买的点数悄悄削掉（词条 +5 也一并失效）。
      const attrs = repaired.角色.身份.先天八司 as Record<string, unknown>;
      const legacy = Number(attrs.根骨);
      const legacyRoot = Number.isFinite(legacy) ? legacy : undefined;
      for (const key of ['气血', '体魄', '身法', '灵性', '悟性', '气运', '魅力', '精神']) {
        const raw = attrs[key] === undefined && legacyRoot !== undefined
          && (key === '气血' || key === '体魄' || key === '身法') ? legacyRoot : attrs[key];
        attrs[key] = validateNumber(raw, 0, FATE_MAX_PER_ITEM, 5);
      }
      delete attrs.根骨;
    }
    if (!repaired.角色.身份.后天八司 || typeof repaired.角色.身份.后天八司 !== 'object') {
      repaired.角色.身份.后天八司 = { 气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0};
    } else {
      // 后天缺项补 0（旧档只有 6 项）
      const acquired = repaired.角色.身份.后天八司 as Record<string, unknown>;
      for (const key of ['气血', '体魄', '身法', '灵性', '悟性', '气运', '魅力', '精神']) {
        acquired[key] = validateNumber(acquired[key], 0, 20, 0);
      }
      delete acquired.根骨;
    }

    // --- 属性 ---
    if (!repaired.角色.属性 || typeof repaired.角色.属性 !== 'object') {
      console.warn('[数据修复] 属性缺失，创建默认值');
      repaired.角色.属性 = createDefaultAttributes();
    } else {
      repaired.角色.属性.境界 = repairRealm(repaired.角色.属性.境界);
      applyQiSenseAgeFloor(repaired.角色, repaired.元数据?.时间);
      // 旧档字段更名迁移：属性.气血 → 属性.血量、属性.灵气 → 属性.法力
      const legacyAttr = repaired.角色.属性 as unknown as Record<string, unknown>;
      if (legacyAttr.血量 === undefined && legacyAttr.气血 !== undefined) legacyAttr.血量 = legacyAttr.气血;
      if (legacyAttr.法力 === undefined && legacyAttr.灵气 !== undefined) legacyAttr.法力 = legacyAttr.灵气;
      delete legacyAttr.气血;
      delete legacyAttr.灵气;
      repaired.角色.属性.血量 = repairValuePair(repaired.角色.属性.血量, 100, 100);
      repaired.角色.属性.法力 = repairValuePair(repaired.角色.属性.法力, 50, 50);
      repaired.角色.属性.神识 = repairValuePair(repaired.角色.属性.神识, 0, 0, 0);
      repaired.角色.属性.声望 = validateNumber(repaired.角色.属性.声望, 0, 999999, 0);
    }
    // [R58] 寿元两条路径都要过：属性整个缺失时走的是 createDefaultAttributes，
    // 那条分支此前漏了 repairLifespan —— 于是默认角色只有 {当前,上限}、没有 `凡人基准`，
    // 下一次突破就无从「在本人底子上加」，也永远不夹天花板。这里挪到分支外，两条路都补。
    repaired.角色.属性.寿命 = repairValuePair(repaired.角色.属性.寿命, 18, 150);
    repairLifespan(repaired.角色);

    // 第 41d 轮：心性 → 精神就地改名；神识 0/0 按 精神×10 补（凡人也有精神力）
    // 年龄按「生辰 + 时间」现算，否则精神的年龄线会一直停住创角时那一岁
    const 现时 = repaired.元数据?.时间;
    normalizeFateAndSpirit(repaired.角色.身份 as any, repaired.角色.属性 as any, { 时间: 现时 });
    // 特质条数：用户定每个角色 1~3 条（2026-11-26）。老档 / 预设导进来超了只留前 3 条；
    // 少于 1 条的不补造——凭空塞一条「天赋」等于给角色编履历。
    {
      const traitsRaw = (repaired.角色.身份 as any)?.特质;
      if (Array.isArray(traitsRaw) && traitsRaw.length > TRAIT_COUNT_MAX) {
        (repaired.角色.身份 as any).特质 = traitsRaw.slice(0, TRAIT_COUNT_MAX);
        console.log(`[数据修复] 特质超过 ${TRAIT_COUNT_MAX} 条，已截断保留前 ${TRAIT_COUNT_MAX} 条`);
      }
    }
    // 血 / 法上限低于「五维刻度 × 10」的旧数据按刻度修上去（只升不降）：
    // 旧版开局会把 AI 随手写的数字当上限，属性页于是出现「五维 24 / 血量 220」两套口径。
    raiseVitalCapsToTier(repaired.角色.身份 as any, repaired.角色.属性 as any, { 时间: 现时 });

    // --- 位置 ---
    if (!repaired.角色.位置 || typeof repaired.角色.位置 !== 'object') {
      repaired.角色.位置 = createDefaultLocation();
    } else if (!repaired.角色.位置.描述) {
      repaired.角色.位置.描述 = '朝天大陆·无名之地';
    }

    // --- 效果 ---
    if (!Array.isArray(repaired.角色.效果)) repaired.角色.效果 = [];

    // --- 装备（17 个具名槽：14 个身体部位 + 3 个法宝栏，槽里只存物品ID）---
    if (!repaired.角色.装备 || typeof repaired.角色.装备 !== 'object') {
      repaired.角色.装备 = emptyEquipmentSlots() as any;
    }

    // 只写了「原型编号」的东西先按库里那一款补全（名称、类型、部位、增幅都从库里取）。
    // 必须赶在下面按名称清洗之前做，否则这些只有编号的条目会被当废件丢掉。
    const hydrated = hydrateItemsByCode(repaired);
    if (hydrated > 0) console.log(`[数据修复] 按编号补全 ${hydrated} 件物品`);

    // --- 背包 ---
    if (!repaired.角色.背包 || typeof repaired.角色.背包 !== 'object') {
      repaired.角色.背包 = { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} };
    } else {
      if (!repaired.角色.背包.灵石 || typeof repaired.角色.背包.灵石 !== 'object') {
        repaired.角色.背包.灵石 = { 下品: 0, 中品: 0, 上品: 0, 极品: 0 };
      } else {
        repaired.角色.背包.灵石.下品 = validateNumber(repaired.角色.背包.灵石.下品, 0, 999999999, 0);
        repaired.角色.背包.灵石.中品 = validateNumber(repaired.角色.背包.灵石.中品, 0, 999999999, 0);
        repaired.角色.背包.灵石.上品 = validateNumber(repaired.角色.背包.灵石.上品, 0, 999999999, 0);
        repaired.角色.背包.灵石.极品 = validateNumber(repaired.角色.背包.灵石.极品, 0, 999999999, 0);
      }

      if (!repaired.角色.背包.物品 || typeof repaired.角色.背包.物品 !== 'object') {
        repaired.角色.背包.物品 = {};
      } else {
        const validItems: Record<string, Item> = {};
        for (const [id, item] of Object.entries(repaired.角色.背包.物品 as Record<string, unknown>)) {
          const rawItem = item as any;
          if (rawItem && typeof rawItem === 'object' && typeof rawItem.名称 === 'string' && rawItem.名称.trim()) {
            validItems[id] = repairItem(rawItem as Item);
          }
        }
        repaired.角色.背包.物品 = validItems;
      }
    }

    // 同款同品质的丹药、材料并成一堆：丙把丁那瓶练气散捡过来，不该在包里占两格
    const mergedStacks = mergeStackableItems(repaired.角色.背包.物品);
    if (mergedStacks > 0) console.log(`[数据修复] 同款物品并堆 ${mergedStacks} 条`);

    // [R67 一次性迁移] 把旧存档功法里被压在后面层的法术全部放出来。
    // 具体判定与标记见 spellUnlockMigration；这里只是「AI 回合 / 手动修复」这条链路的入口，
    // 读档那条链路在 characterStore.loadGame 里单独调用同一函数（repairSaveData 读档时不会跑）。
    const spellUnlock = migrateLegacySpellUnlock(repaired as any);
    if (spellUnlock.books > 0) {
      console.log(`[数据修复] 旧存档法术全解锁：${spellUnlock.books} 本 / ${spellUnlock.released} 道`);
    }

    // --- 背包.货币（新货币系统，兼容旧存档） ---
    normalizeBackpackCurrencies(repaired.角色.背包 as any);

    // 装备槽收敛：旧档的 装备1-6、AI 乱写的槽名、{物品ID} 写法都在这里落成具名槽。
    // 必须在背包修完之后做，否则按名称推不出部位。
    repaired.角色.装备 = normalizeEquipmentSlots(repaired.角色.装备, repaired.角色.背包).slots as any;
    if (stripEquippedFateFromStored(repaired.角色)) {
      console.log('[数据修复] 装备增幅已从后天八司剥离（此后按槽位现算）');
    }
    // 上限那份要落库，但 AI 改槽、注入存档都绕过穿脱流程，每次读档按槽位对一次账
    if (reconcileEquipmentCaps(repaired as SaveData)) {
      console.log('[数据修复] 已按身上穿的把血量/法力/神识上限对平');
    }

    // --- 社交.关系 ---
    const playerName = typeof repaired.角色?.身份?.名字 === 'string' ? repaired.角色.身份.名字.trim() : '';
    if (!repaired.社交 || typeof repaired.社交 !== 'object') repaired.社交 = createMinimalSaveDataV3().社交;
    if (!repaired.社交.关系 || typeof repaired.社交.关系 !== 'object') {
      repaired.社交.关系 = {};
    } else {
      const raw = repaired.社交.关系 as Record<string, unknown>;
      const validNpcs: Record<string, NpcProfile> = {};

      for (const [key, value] of Object.entries(raw)) {
        if (key.startsWith('_')) continue;
        if (!value || typeof value !== 'object') continue;

        const npc = value as any;
        const nameFromValue = typeof npc.名字 === 'string' ? npc.名字.trim() : '';
        const nameFromKey = typeof key === 'string' ? key.trim() : '';
        const finalName = nameFromValue || nameFromKey;
        if (!finalName) continue;
        if (playerName && finalName === playerName) continue;

        npc.名字 = finalName;
        const repairedNpc = repairNpc(npc as NpcProfile, repaired.元数据?.时间);
        // 每个 NPC 都要有生辰：AI 漏写就按名字稳定摇一个，年份由已知年龄反推
        ensureBirthday(repairedNpc as unknown as Record<string, any>, repaired.元数据?.时间 ?? { 年: 1, 月: 1, 日: 1 }, {
          年龄: (repairedNpc as any).年龄 ?? (repairedNpc as any).已知年龄,
          种子: finalName,
        });
        validNpcs[finalName] = repairedNpc;
      }

      repaired.社交.关系 = validNpcs;
    }

    // --- 社交.关系矩阵（可选；用于 NPC-NPC 关系网） ---
    const normalizeString = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    const normalizeStringArray = (v: unknown): string[] => {
      if (!Array.isArray(v)) return [];
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of v) {
        const s = normalizeString(item);
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
      }
      return out;
    };

    const rawMatrix = (repaired.社交 as any).关系矩阵;
    const npcNames = Object.keys((repaired.社交.关系 as any) || {}).filter((n) => typeof n === 'string' && n.trim());

    if (rawMatrix == null) {
      // 不强制要求该字段，但如果已有 NPC，则给一个轻量默认值，方便后续增量维护
      if (npcNames.length > 0) {
        (repaired.社交 as any).关系矩阵 = { version: 1, nodes: npcNames.slice(0, 300), edges: [] };
      }
    } else if (typeof rawMatrix !== 'object' || Array.isArray(rawMatrix)) {
      delete (repaired.社交 as any).关系矩阵;
    } else {
      const matrix = rawMatrix as any;
      const nodes = normalizeStringArray(matrix.nodes);
      const mergedNodes: string[] = [];
      {
        const seen = new Set<string>();
        for (const n of [...nodes, ...npcNames]) {
          const name = normalizeString(n);
          if (!name || seen.has(name)) continue;
          seen.add(name);
          mergedNodes.push(name);
          if (mergedNodes.length >= 300) break;
        }
      }

      const edgesRaw = Array.isArray(matrix.edges) ? matrix.edges : [];
      const edges: Array<{
        from: string;
        to: string;
        relation?: string;
        score?: number;
        tags?: string[];
        updatedAt?: string;
      }> = [];

      const seenEdge = new Set<string>();
      for (const item of edgesRaw) {
        if (!item || typeof item !== 'object') continue;
        const from = normalizeString((item as any).from);
        const to = normalizeString((item as any).to);
        if (!from || !to || from === to) continue;

        const key = `${from}::${to}`;
        if (seenEdge.has(key)) continue;
        seenEdge.add(key);

        const relation = normalizeString((item as any).relation) || undefined;
        const score = typeof (item as any).score === 'number' && Number.isFinite((item as any).score) ? (item as any).score : undefined;
        const tags = normalizeStringArray((item as any).tags);
        const updatedAt = normalizeString((item as any).updatedAt) || undefined;

        edges.push({
          from,
          to,
          relation,
          score,
          tags: tags.length ? tags : undefined,
          updatedAt,
        });
        if (edges.length >= 2000) break;
      }

      (repaired.社交 as any).关系矩阵 = {
        version: typeof matrix.version === 'number' && Number.isFinite(matrix.version) ? matrix.version : 1,
        nodes: mergedNodes.length ? mergedNodes : npcNames.slice(0, 300),
        edges,
      };
    }

    // --- 社交.记忆 ---
    if (!repaired.社交.记忆 || typeof repaired.社交.记忆 !== 'object') {
      repaired.社交.记忆 = { 短期记忆: [], 中期记忆: [], 长期记忆: [], 隐式中期记忆: [] };
    } else {
      repaired.社交.记忆.短期记忆 = Array.isArray(repaired.社交.记忆.短期记忆) ? repaired.社交.记忆.短期记忆 : [];
      repaired.社交.记忆.中期记忆 = Array.isArray(repaired.社交.记忆.中期记忆) ? repaired.社交.记忆.中期记忆 : [];
      repaired.社交.记忆.长期记忆 = Array.isArray(repaired.社交.记忆.长期记忆) ? repaired.社交.记忆.长期记忆 : [];
      repaired.社交.记忆.隐式中期记忆 = Array.isArray(repaired.社交.记忆.隐式中期记忆) ? repaired.社交.记忆.隐式中期记忆 : [];
    }

    // --- 世界 ---
    // 这一支此前整段没有修补：isSaveDataV3() 只看到「世界 是个对象」就放行，
    // 于是 世界.信息 被 AI 写成 null 会被一路带到读取阶段才炸（save.世界.信息.地点信息 之类）。
    if (!repaired.世界 || typeof repaired.世界 !== 'object') {
      repaired.世界 = createMinimalSaveDataV3().世界;
    } else {
      if (!repaired.世界.信息 || typeof repaired.世界.信息 !== 'object') {
        repaired.世界.信息 = createMinimalSaveDataV3().世界.信息;
      } else {
        for (const key of ['大陆信息', '势力信息', '地点信息', '特殊设定']) {
          if (!Array.isArray(repaired.世界.信息[key])) repaired.世界.信息[key] = [];
        }
        repaired.世界.信息.世界名称 = String(repaired.世界.信息.世界名称 || '朝天大陆');
      }
      if (!repaired.世界.状态 || typeof repaired.世界.状态 !== 'object') {
        repaired.世界.状态 = createMinimalSaveDataV3().世界.状态;
      }
    }

    // --- 系统 ---
    if (!repaired.系统 || typeof repaired.系统 !== 'object') repaired.系统 = createMinimalSaveDataV3().系统;
    if (!repaired.系统.联机 || typeof repaired.系统.联机 !== 'object') {
      repaired.系统.联机 = createMinimalSaveDataV3().系统.联机;
    }
    // 只读路径 是联机协议里「哪些域由服务端说了算」的白名单，AI 偶尔把它写成字符串或 null
    if (!Array.isArray(repaired.系统.联机.只读路径)) repaired.系统.联机.只读路径 = ['世界'];

    // --- 系统.历史 ---
    if (!repaired.系统.历史 || typeof repaired.系统.历史 !== 'object') repaired.系统.历史 = { 叙事: [] };
    if (!Array.isArray(repaired.系统.历史.叙事)) repaired.系统.历史.叙事 = [];

    // --- 角色子模块最小化补全 ---
    if (!repaired.角色.功法 || typeof repaired.角色.功法 !== 'object') repaired.角色.功法 = { 当前功法ID: null, 功法进度: {}, 功法套装: { 主修: null, 辅修: [] } };
    if (!repaired.角色.修炼 || typeof repaired.角色.修炼 !== 'object') repaired.角色.修炼 = { 修炼功法: null, 修炼状态: { 模式: '未修炼' } };
    if (!repaired.角色.技能 || typeof repaired.角色.技能 !== 'object') repaired.角色.技能 = { 掌握技能: [], 装备栏: [], 冷却: {} };

    // --- 社交.事件 ---
    if (!repaired.社交.事件 || typeof repaired.社交.事件 !== 'object') {
      repaired.社交.事件 = {
        配置: { 启用随机事件: true, 最小间隔年: 1, 最大间隔年: 10, 事件提示词: '' },
        下次事件时间: null,
        事件记录: [],
      };
    } else {
      if (!repaired.社交.事件.配置 || typeof repaired.社交.事件.配置 !== 'object') {
        repaired.社交.事件.配置 = { 启用随机事件: true, 最小间隔年: 1, 最大间隔年: 10, 事件提示词: '' };
      }
      if (!Array.isArray(repaired.社交.事件.事件记录)) repaired.社交.事件.事件记录 = [];
      if (repaired.社交.事件.下次事件时间 && typeof repaired.社交.事件.下次事件时间 !== 'object') {
        repaired.社交.事件.下次事件时间 = null;
      }
    }

    // --- 修炼.修炼功法引用校验 ---
    if (repaired.角色.修炼?.修炼功法 && typeof repaired.角色.修炼.修炼功法 === 'object') {
      const technique = repaired.角色.修炼.修炼功法 as any;
      if (!technique.物品ID) {
        repaired.角色.修炼.修炼功法 = null;
      } else {
        const referencedItem = repaired.角色?.背包?.物品?.[technique.物品ID];
        if (!referencedItem || referencedItem.类型 !== '功法') {
          repaired.角色.修炼.修炼功法 = null;
        } else if (!technique.名称 || technique.名称 !== referencedItem.名称) {
          technique.名称 = referencedItem.名称;
        }
      }
    }

    // --- 主修功法兜底 ---
    // 开局与老档最常见的漏写：背包里有功法，但 当前功法ID / 功法套装.主修 / 修炼.修炼功法 三个指针全空。
    // 后果是连锁的 —— 功法页显示「未修炼」、每层加成与功法效果不进属性结算、
    // 法术也因为「这本书没有任何『已学』痕迹」被当成随身携带的闲书（见 masteredSkillsCalculator）。
    // 这里只在「三个指针全空 + 背包恰好只有一本功法 + 已有境界」时补一次，绝不覆盖玩家已有的选择。
    repairMainTechnique(repaired);

    // 校验放到修补之后：此时它只剩「还漏了什么」的诊断价值，绝不能再拿模板顶掉玩家存档。
    // 早期版本是「先校验、不合格就 return createMinimalSaveDataV3()」，后果是
    // 版本号被写成 4、系统.联机.只读路径 被 AI 改成字符串这类小毛病，
    // 都会把角色、背包、关系、历史整档换成「无名修士」；
    // 而 useSaveManager.repairCurrent 和每回合的 processGmResponse 会把这个空白档直接落盘，等于一键清号。
    const validation = validateSaveDataV3(repaired as SaveData);
    if (!validation.isValid) {
      console.warn(
        '[数据修复] 修补后仍有结构问题（保留原档，不替换模板）:',
        [...validation.criticalErrors, ...validation.errors],
      );
    }

    console.log('[数据修复] 存档数据修复完成');
    return repaired;
  } catch (error) {
    console.error('[数据修复] 修复过程发生严重错误:', error);
    // 半成品只要结构还是 V3 五领域就交回去，玩家丢的是这一处没修好的字段，不是整条命
    if (working && isSaveDataV3Shape(working)) {
      console.warn('[数据修复] 返回中断时的存档（结构完整），不做模板替换');
      return working as SaveData;
    }
    return createMinimalSaveDataV3();
  }
}

/** 按境界与阶段写一句突破描述，缺字段时兜底用 */
function getDefaultBreakthroughDescription(realmName?: string, stage?: string): string {
  const name = realmName || '凡人';
  const currentStage = stage || '';

  // 凡人境界
  if (name === '凡人') {
    return '引气入体，感悟天地灵气，踏上修仙第一步';
  }

  // 定义各境界的突破描述
  const realmDescriptions: Record<string, Record<string, string>> = {
    '练气': {
      '初期': '凝聚丹田法力，打通任督二脉，冲击练气中期',
      '中期': '拓宽经脉，提升法力容量，冲击练气后期',
      '后期': '凝实根基，感悟天地法则，冲击练气圆满',
      '圆满': '法力贯通周天，凝练灵根本源，准备筑基',
      '': '搬运周天，凝聚法力，夯实练气根基'
    },
    '筑基': {
      '初期': '凝聚道台，将法力压缩凝实，冲击筑基中期',
      '中期': '稳固道基，扩充丹田容量，冲击筑基后期',
      '后期': '感悟天地法则，凝练金丹雏形，冲击筑基圆满',
      '圆满': '道基圆满，破而后立，将法力凝聚成金丹',
      '': '夯实道基，压缩法力，提升筑基境界'
    },
    '金丹': {
      '初期': '凝实金丹，刻画符文，冲击金丹中期',
      '中期': '淬炼金丹，领悟道韵，冲击金丹后期',
      '后期': '金丹大成，蕴养元神，冲击金丹圆满',
      '圆满': '破丹成婴，元神出窍，踏入元婴境界',
      '': '淬炼金丹本源，刻画天地符文，提升金丹品质'
    },
    '元婴': {
      '初期': '稳固元婴，凝练神魂，冲击元婴中期',
      '中期': '元婴壮大，感悟大道，冲击元婴后期',
      '后期': '元婴大成，凝练元神，冲击元婴圆满',
      '圆满': '元神蜕变，肉身成圣，准备化神',
      '': '壮大元婴，淬炼神魂，提升元婴境界'
    },
    '化神': {
      '初期': '神魂合一，领悟法则，冲击化神中期',
      '中期': '凝聚神格，参悟天道，冲击化神后期',
      '后期': '神格大成，融合法则，冲击化神圆满',
      '圆满': '炼虚合道，肉身不灭，准备突破炼虚',
      '': '感悟大道法则，凝练神格，提升化神境界'
    },
    '炼虚': {
      '初期': '炼虚化实，虚空凝形，冲击炼虚中期',
      '中期': '虚实合一，参悟空间法则，冲击炼虚后期',
      '后期': '撕裂虚空，掌控空间，冲击炼虚圆满',
      '圆满': '虚空大成，与天地合一，准备渡劫',
      '': '炼化虚空之力，感悟空间奥义，提升炼虚境界'
    },
    '合体': {
      '初期': '天人合一，与天地共鸣，冲击合体中期',
      '中期': '领悟天道，掌控天地之力，冲击合体后期',
      '后期': '天地认可，法则加身，冲击合体圆满',
      '圆满': '与道合真，天劫将至，准备渡劫飞升',
      '': '感悟天地大道，与天地共鸣，提升合体境界'
    },
    '大乘': {
      '初期': '大道圆满，法则入体，冲击大乘中期',
      '中期': '天道认可，参悟仙道，冲击大乘后期',
      '后期': '仙韵初现，准备渡劫，冲击大乘圆满',
      '圆满': '渡九九天劫，飞升仙界，超脱凡尘',
      '': '感悟仙道奥义，凝练仙体，准备飞升'
    }
  };

  // 获取对应境界的描述
  const stageDescriptions = realmDescriptions[name];
  if (stageDescriptions) {
    return stageDescriptions[currentStage] || stageDescriptions[''] || `感悟${name}境界奥义，提升修为境界`;
  }

  // 未知境界的通用描述
  const genericDescriptions: Record<string, string> = {
    '初期': `凝练${name}初期根基，冲击${name}中期`,
    '中期': `稳固${name}中期修为，冲击${name}后期`,
    '后期': `圆满${name}后期境界，冲击${name}圆满`,
    '圆满': `${name}圆满大成，准备突破下一境界`,
    '': `感悟${name}境界奥义，提升修为`
  };

  return genericDescriptions[currentStage] || `感悟${name}境界，提升修为`;
}

/**
 * 修复境界数据
 */
function repairRealm(realm: any): Realm {
  if (!realm || typeof realm !== 'object') {
    return {
      名称: "凡人",
      阶段: "",
      当前进度: 0,
      下一级所需: 100,
      突破描述: '引气入体，感悟天地灵气，踏上修仙第一步'
    };
  }

  // 修复：保留原有境界数据，只补充缺失字段
  const name = realm.名称 || "凡人";
  const stage = realm.阶段 !== undefined ? realm.阶段 : "";
  const progress = validateNumber(realm.当前进度, 0, 999999999, 0);
  const required = validateNumber(realm.下一级所需, 1, 999999999, 100);

  return {
    名称: name,
    阶段: stage,
    当前进度: progress,
    下一级所需: required,
    突破描述: realm.突破描述 || getDefaultBreakthroughDescription(name, stage)
  };
}

/**
 * 【R55】六岁前不能引气入体 —— 读档/回写时把「5 岁金丹」这类数据夹回凡人。
 *
 * 为什么要在修复层做：AI 回写与旧存档都可能直接给出「五岁筑基」，
 * 光靠创角界面拦不住。这里只在「年龄读得到且确实不足 6 岁」时才动手，
 * 读不到年龄（老档、字段缺失）一律放过 —— 不能凭空把老角色打回凡人。
 */
function applyQiSenseAgeFloor(character: any, now?: unknown): void {
  if (!character || typeof character !== 'object') return;
  // 年龄按「出生日期 + 游戏时间」现算。`寿命.当前` 只在创角时写过一次，
  // 拿它当年龄会让「5 岁开局、20 岁突破」的角色每次读档都被打回凡人。
  // 读不到年龄时 currentAgeOf 返回 null，canSenseQiAt(null) = true → 放过老档。
  const rawAge = currentAgeOf(
    {
      出生日期: character?.身份?.出生日期 ?? character?.基础信息?.出生日期,
      年龄: character?.基础信息?.年龄,
      属性: character?.属性,
    },
    now,
  );
  if (canSenseQiAt(rawAge)) return;
  const realm = character?.属性?.境界;
  const name = String(realm?.名称 ?? '');
  if (!name || name === '凡人') return;
  console.warn(`[数据修复] ${rawAge} 岁不足以引气入体，境界「${name}」回退为凡人`);
  character.属性.境界 = {
    名称: '凡人',
    阶段: '',
    当前进度: 0,
    下一级所需: MORTAL_PROGRESS_COST,
    突破描述: '引气入体，感悟天地灵气，踏上修仙第一步',
  };
}

/**
 * 寿元校正：上限 = 本人凡人基准 + 该境界累计加成。
 *
 * 首次迁移补 `凡人基准`。旧表是绝对赋值（凡人 80、筑基 126），新表是基准 + 加成，
 * 所以先反推 `基准 = 旧上限 - 新表加成`，落在 60~150 才采信，否则按姓名和出生日期
 * 稳定摇一个。同时把旧表的折寿差额带过来：旧上限比旧表少多少年，新上限就少多少年，
 * 不然一换表所有人的折寿记录都会被抹平。
 *
 * 之后每次读档只做一件事：上限不超过基准 + 加成。
 */
function repairLifespan(character: any): void {
  const attrs = character?.属性;
  const life = attrs?.寿命;
  if (!life || typeof life !== 'object') return;
  const realm = attrs.境界;
  const bonus = lifespanBonusOf(realm);
  const cap = Number(life.上限);

  let base = Number((life as any).凡人基准);
  if (!Number.isFinite(base) || base <= 0) {
    // 旧值是绝对寿元，减掉新表加成就是这个人的凡人底子
    const derived = Number.isFinite(cap) && cap > 0 ? Math.round(cap - bonus) : NaN;
    // 反推不出（旧值减掉新加成会变成负数）就按姓名和出生日期稳定摇一个 80~150，
    // 同一个人永远是同一个数。
    // 名字与出生日期在 V3 里挂在 角色.身份 下（角色.基础信息 是更早的扁平结构），
    // 只读旧路径的话两者都取不到，种子会退化成同一个常量，所有人都摇到同一个基准。
    const identity = (character as any)?.身份 ?? (character as any)?.基础信息 ?? (character as any) ?? {};
    base = Number.isFinite(derived) && derived >= 60 && derived <= MORTAL_LIFESPAN
      ? derived
      : stableMortalLifespan(`${identity?.名字 ?? identity?.姓名 ?? ''}|${JSON.stringify(identity?.出生日期 ?? '')}`);
    (life as any).凡人基准 = base;

    // 旧表下的折寿差额：旧理论值 - 旧上限
    const legacy = legacyLifespanOf(realm);
    const 折寿 = Number.isFinite(cap) && cap > 0 ? Math.max(0, legacy - cap) : 0;
    const target = Math.max(1, base + bonus - 折寿);
    if (cap !== target) {
      console.log(`[数据修复] 寿元迁移：${realm?.名称 ?? '?'} 上限 ${cap || '?'} → ${target}（基准 ${base} + 加成 ${bonus} - 折寿 ${折寿}）`);
      life.上限 = target;
    }
  } else {
    // 天花板是**理论值**（150 + 加成），不是「本人基准 + 加成」：
    // 丹药宝物能往上顶，但顶不过这条线（玩家原话：吃再多药也越不过理论寿元上限）。
    const ceiling = MORTAL_LIFESPAN + bonus;
    if (Number.isFinite(cap) && cap > ceiling) {
      console.warn(`[数据修复] 寿元上限 ${cap} 超过${realm?.名称 ?? '?'}的天花板 ${ceiling}，已夹回`);
      life.上限 = ceiling;
    }
  }
  const cur = Number(life.当前);
  if (Number.isFinite(cur) && cur > Number(life.上限)) life.当前 = Number(life.上限);
}

/**
 * 修复ValuePair数据
 */
function repairValuePair(pair: any, defaultCurrent: number, defaultMax: number, minMax = 1): { 当前: number; 上限: number } {
  if (!pair || typeof pair !== 'object') {
    return { 当前: defaultCurrent, 上限: defaultMax };
  }

  const current = validateNumber(pair.当前, 0, 999999999, defaultCurrent);
  // minMax 传 0 表示「上限允许是 0」——神识就是这样：0 会被 normalizeFateAndSpirit 按 精神×10 补
  const max = validateNumber(pair.上限, minMax, 999999999, defaultMax);

  return {
    当前: Math.min(current, max), // 确保当前值不超过上限
    上限: max
  };
}

/**
 * 修复游戏时间
 *
 * 早先这里对 `分钟` 只做 clamp（`add 元数据.时间.分钟 = 90` 留下的 22:90 会被夹成 22:00，
 * 时间凭空倒退一个半小时）。现在先走 `utils/time` 的进位，再夹到合法区间：
 * 越界值按 30 天月历搬到该去的那一天，只有真正非法（NaN、负数日）才夹断。
 */
function repairGameTime(time: any): GameTime {
  if (!time || typeof time !== 'object') {
    return { 年: 1000, 月: 1, 日: 1, 小时: 8, 分钟: 0 };
  }

  const intOf = (v: unknown, fallback: number) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) ? n : fallback;
  };
  const carried = normalizeGameTime({
    年: intOf(time.年, 1000),
    月: intOf(time.月, 1),
    日: intOf(time.日, 1),
    小时: intOf(time.小时, 8),
    分钟: intOf(time.分钟, 0),
  });
  const repaired: GameTime = {
    年: validateNumber(carried.年, 1, 999999, 1000),
    月: validateNumber(carried.月, 1, 12, 1),
    日: validateNumber(carried.日, 1, 30, 1),
    小时: validateNumber(carried.小时, 0, 23, 8),
    分钟: validateNumber(carried.分钟, 0, 59, 0),
  };

  const changed =
    Number(time.年) !== repaired.年 ||
    Number(time.月) !== repaired.月 ||
    Number(time.日) !== repaired.日 ||
    Number(time.小时) !== repaired.小时 ||
    Number(time.分钟) !== repaired.分钟;
  if (changed) {
    console.warn(
      `[数据修复] 时间越界，已按日历进位：${JSON.stringify(time)} → ` +
        `${repaired.年}年${repaired.月}月${repaired.日}日 ${repaired.小时}:${repaired.分钟}`,
    );
  }
  return repaired;
}

/**
 * 修复物品数据
 */
function repairItem(item: Item): Item {
  const repaired = { ...item };

  // 确保基础字段
  repaired.物品ID = repaired.物品ID || `item_${Date.now()}`;
  repaired.名称 = repaired.名称 || '未命名物品';
  repaired.数量 = validateNumber(repaired.数量, 1, 999999, 1);

  // 修复品质
  if (!repaired.品质 || typeof repaired.品质 !== 'object') {
    repaired.品质 = { quality: '常见', grade: 1 };
  } else {
    // 八级品质：常见/普通/精良/优秀/稀世/史诗/传说/神话
    const validQualities = ['常见', '普通', '精良', '优秀', '稀世', '史诗', '传说', '神话'];
    if (!validQualities.includes(repaired.品质.quality)) {
      repaired.品质.quality = '常见';
    }
    repaired.品质.grade = validateNumber(repaired.品质.grade, 0, 10, 1) as GradeType;
  }

  // 确保类型有效
  const validTypes = ['装备', '功法', '丹药', '材料', '符篆', '其他'];
  if (!validTypes.includes(repaired.类型)) {
    repaired.类型 = '其他';
  }

  // [符纸符墨] 纸按阶定死、墨要与法术同系。老档里「玉符纸」「朱砂」「灵墨」那套已经不用了，
  // 纸照法术阶重算一遍，墨名认不得就换成同阶默认墨 —— 留着旧名，画不成也说不清配的是什么
  if (repaired.类型 === '符篆') {
    const talis = repaired as any;
    talis.法术阶 = rankOf(talis);
    talis.符纸 = paperOf(talis).名;
    if (!inkByName(talis.符墨)) talis.符墨 = inkOf(talis);
  }

  // 功法必须自带至少一条可修习条目，否则功法库详情与进阶路线是空的（旧档/创角物品都可能缺）
  if (repaired.类型 === '功法') {
    if (!Array.isArray(repaired.功法技能) || repaired.功法技能.length === 0) {
      repaired.功法技能 = [{
        技能名称: `${repaired.名称}·入门`,
        技能描述: '基础运转之法，先求气机不断。',
        熟练度要求: 0,
        消耗: '法力15点',
      }];
    }
    // [属性必填] 功法至少 1 个五行属性（通用功法《炼气诀》这类除外）；
    // 法术的属性必须落在功法属性里 —— 缺了就从功法继承，多了功法没有的就剔掉。
    // 为什么要在修复层兜：模型经常只写功法属性、忘写法术属性，而属性是「能不能修、能不能施展」
    // 的判定依据，缺一个就等于这门功法对所有人无门槛。
    const isCommon = (repaired as any).通用 === true;
    const bookTags = normalizeElementTags((repaired as any).属性标签 ?? (repaired as any).属性);
    const finalBookTags = bookTags.length
      ? bookTags
      : isCommon
        ? []
        : [FIVE_ELEMENTS[stableElementIndex(repaired.名称)]];
    if (finalBookTags.length) (repaired as any).属性标签 = finalBookTags;
    else delete (repaired as any).属性标签;

    if (finalBookTags.length) {
      repaired.功法技能 = (repaired.功法技能 as any[]).map((skill) => {
        const own = normalizeElementTags((skill as any)?.属性标签 ?? (skill as any)?.属性);
        const adapted = own.filter((e) => finalBookTags.includes(e));
        const tags = adapted.length ? adapted : [finalBookTags[0]];
        return { ...skill, 属性标签: tags };
      });
    }

    // [法术消耗] 必须是具体点数：旧档/模型写的百分比换成点数，缺的直接按阶的区间补，
    // 保证「阶越高、耗法越贵」在数值上也成立（口径见 utils/spellRank）。
    repaired.功法技能 = (repaired.功法技能 as any[]).map((skill) => {
      const 阶层 = clampRankToBook(rankOf(skill), repaired);
      const range = RANK_COST_RANGE[阶层];
      const raw = String((skill as any)?.消耗 ?? '').trim();
      // 完全没有消耗 → 按档位中值补；写了百分比 → 按档位中值改写（读档时拿不到上限，不能折算）
      if (!raw || raw.includes('%')) {
        const mid = Math.round((range.min + range.max) / 2);
        return { ...skill, 消耗: `法力${mid}点` };
      }
      return { ...skill, 消耗: raw.replace(/灵气/g, '法力').replace(/气血/g, '血量') };
    });

    // [法术阶/解锁层] 见下方统一处理（阶按品级、解锁层默认 1），这里只保证字段存在
    if (!Array.isArray(repaired.已解锁技能)) repaired.已解锁技能 = [];
    // [功法经验] 经验值 是权威（点数），修炼进度 只作百分比镜像。
    // 旧存档只有 0-100 的百分比，这里按「百分比 × 总经验」折算一次，之后不再回退。
    {
      const totalXp = totalExperienceOf(repaired);
      const legacyPct = validateNumber(repaired.修炼进度, 0, 100, 0);
      const rawXp = Number((repaired as any).经验值);
      const xp = Number.isFinite(rawXp) && rawXp >= 0
        ? Math.max(0, Math.min(totalXp, rawXp))
        : Math.round((legacyPct / 100) * totalXp);
      (repaired as any).经验值 = xp;
      repaired.修炼进度 = progressPctOf(xp, totalXp);
    }

    // [每层加成] 每层 1~3 种、同书主题统一、解锁法术不占加成位。
    // 模型经常只写「第 3 层解锁金虹术」却不写这一层给什么加成；这里按品阶与书名主题补齐，
    // 保证功法页每一层都有东西可看，也保证「养生类功法不会第 2 层突然加法术威力」。
    try {
      // [R53] 复合功法的层数下限：双系复合至少 4 层（金丹）、三系以上至少 6 层（化神）。
      // 层数含修满才进的大成层，所以下限比旧口径各高一层。
      const rawLen = Array.isArray((repaired as any).层级) ? (repaired as any).层级.length : 0;
      const layerFloor = Math.max(2, minLayersForTags(finalBookTags) + 1);
      let declared = Math.floor(Number((repaired as any).总层数)) || 0;
      // 旧档把 总层数 当「数据层数」用（== 层级条数），这里抬一档成大成的口径；
      // 抬完 总层数 = 条数+1，下次读档不再满足条件，天然幂等。
      if (rawLen > 0 && declared > 0 && declared === rawLen) declared = rawLen + 1;
      if (!declared) declared = rawLen > 0 ? rawLen + 1 : 4;
      const totalLayers = Math.min(10, Math.max(layerFloor, declared));
      (repaired as any).总层数 = totalLayers;
      // 数据层数 = 总层数 - 1（最后一重是大成，不写进 层级[]）
      const dataLayers = Math.max(1, totalLayers - 1);
      // [R54] 品质必须跟着层数走。旧存档里常见「品质写着神话、却只有 3 层」——
      // 品级是层数的读数，所以这里反过来把 品质 拉回层数该有的那一档，
      // 免得玩家看到「神话品」却发现练到金丹就练不下去了。
      const tier = techniqueTierOfLayers(totalLayers);
      const tierGrade = gradeOfTier(tier) as GradeType;
      if (repaired.品质 && typeof repaired.品质 === 'object') {
        repaired.品质.quality = tier.key;
        repaired.品质.grade = tierGrade;
      } else {
        repaired.品质 = { quality: tier.key, grade: tierGrade };
      }
      const rawLayers: any[] = Array.isArray((repaired as any).层级) ? (repaired as any).层级 : [];
      // 加成按「总层数」份摊（最后一份是修满才进的大成），写回时把大成那份并进最后一层，
      // 保证总量守恒 —— 否则每读一次档总量就少一截。
      const bonusMap = mergeCapstoneIntoLastLayer(
        normalizeBookBonuses({ ...(repaired as any), 总层数: totalLayers, 层级: rawLayers }),
        dataLayers,
      );
      const nextLayers: any[] = [];
      for (let i = 1; i <= dataLayers; i += 1) {
        const hit = rawLayers.find((l) => Math.floor(Number(l?.层)) === i) || rawLayers[i - 1] || { 层: i };
        nextLayers.push({ ...hit, 层: i, 加成: bonusMap.get(i) || [] });
      }
      (repaired as any).层级 = nextLayers;
    } catch (e) {
      console.warn('[数据修复] 功法每层加成归一失败（保留原值）:', e);
    }

    // [R66 法术解锁] 默认第一层就全部解锁；精良及以下一律 1，优秀以上最多留 1 个压轴延后。
    // 为什么放在层级归一之后：解锁层的上限是「数据层数」（总层数-1），得先有最终的总层数。
    repaired.功法技能 = normalizeSpellUnlockLayers(repaired, repaired.功法技能 as any[]);
    // [R66 法术阶] 阶的上限由品级定，不再按解锁层：常见/普通 低阶、精良/优秀 中阶、
    // 稀世/史诗 高阶、传说/神话 上阶。旧口径「第1层只能低阶」会把镇派绝学压成火球。
    repaired.功法技能 = (repaired.功法技能 as any[]).map((skill) => ({
      ...skill,
      阶: clampRankToBook(rankOf(skill), repaired),
    }));
    // 层级.解锁技能 只留真正延后的那个压轴：既保证页面不出现「第3层解锁」而实际已解锁的错位，
    // 也保证压轴法术登记在它自己的层上。
    if (Array.isArray((repaired as any).层级)) {
      const deferred = (repaired.功法技能 as any[]).filter((s) => Number(s?.解锁层) > 1);
      const names = new Set(deferred.map((s) => String(s?.技能名称 ?? '')).filter(Boolean));
      (repaired as any).层级 = (repaired as any).层级.map((l: any) => ({
        ...l,
        解锁技能: Array.isArray(l?.解锁技能) ? l.解锁技能.filter((n: string) => names.has(n)) : l?.解锁技能,
      }));
      for (const s of deferred) {
        const row = (repaired as any).层级.find((l: any) => Math.floor(Number(l?.层)) === Number(s.解锁层));
        if (!row) continue;
        const list = Array.isArray(row.解锁技能) ? row.解锁技能 : [];
        if (!list.includes(s.技能名称)) row.解锁技能 = [...list, s.技能名称];
      }
    }
  }

  return repaired;
}

/**
 * NPC 寿元：与玩家同一套，上限 = 凡人底子（80~150）+ 境界累计加成，封顶该境理论值。
 *
 * 底子优先读 属性.寿元基准；没有就按「旧上限 - 新表加成」反推，落在 60~150 才采信，
 * 否则按姓名与出生日期稳定摇一个。上限只夹天花板，不往上抬 —— 受伤、折寿都是真实损失。
 */
function repairNpcLifespan(npc: any): void {
  const attrs = npc?.属性;
  if (!attrs || typeof attrs !== 'object') return;
  const bonus = lifespanBonusOf(npc.境界);
  const ceiling = MORTAL_LIFESPAN + bonus;

  let base = Number(attrs.寿元基准 ?? attrs.寿命?.凡人基准);
  if (!Number.isFinite(base) || base <= 0) {
    const oldCap = Number(attrs.寿元上限 ?? attrs.寿命?.上限);
    const derived = Number.isFinite(oldCap) && oldCap > 0 ? Math.round(oldCap - bonus) : NaN;
    base = Number.isFinite(derived) && derived >= 60 && derived <= MORTAL_LIFESPAN
      ? derived
      : stableMortalLifespan(`${npc?.本名 ?? npc?.名字 ?? ''}|${JSON.stringify(npc?.出生日期 ?? '')}`);
  }
  attrs.寿元基准 = Math.round(base);

  const raw = Number(attrs.寿元上限);
  const cap = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : attrs.寿元基准 + bonus;
  attrs.寿元上限 = Math.max(1, Math.min(cap, ceiling));
}

/**
 * 修复NPC数据
 */
function repairNpc(npc: NpcProfile, now?: unknown): NpcProfile {
  // 先改字段名，再判断缺不缺：否则老档的「先天六司」会被当成缺失、被默认值覆盖
  const repaired = migrateEightSiFields({ ...npc }) as NpcProfile;

  // 确保基础字段
  repaired.名字 = repaired.名字 || '无名';
  repaired.性别 = repaired.性别 || '男';

  // 年龄已自动从出生日期计算,删除年龄字段

  // 修复境界
  repaired.境界 = repairRealm(repaired.境界);

  // 修复先天八司
  if (!repaired.先天八司 || typeof repaired.先天八司 !== 'object') {
    repaired.先天八司 = { 气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5};
  }

  // 修复核心数值（整合为属性对象，旧存档自动补上默认值）
  if (!repaired.属性 || typeof repaired.属性 !== 'object') {
    repaired.属性 = {
      血量: { 当前: 100, 上限: 100 },
      // 法力/神识留 0，随后由 normalizeFateAndSpirit 按先天八司补（凡人神识 = 精神×10）
      法力: { 当前: 0, 上限: 0 },
      神识: { 当前: 0, 上限: 0 },
      寿元上限: 100
    };
  } else {
    const npcAttr = repaired.属性 as unknown as Record<string, unknown>;
    if (npcAttr.血量 === undefined && npcAttr.气血 !== undefined) npcAttr.血量 = npcAttr.气血;
    if (npcAttr.法力 === undefined && npcAttr.灵气 !== undefined) npcAttr.法力 = npcAttr.灵气;
    delete npcAttr.气血;
    delete npcAttr.灵气;
    repaired.属性.血量 = repairValuePair(repaired.属性.血量, 100, 100);
    repaired.属性.法力 = repairValuePair(repaired.属性.法力, 50, 50);
    repaired.属性.神识 = repairValuePair(repaired.属性.神识, 0, 0, 0);
    repaired.属性.寿元上限 = typeof repaired.属性.寿元上限 === 'number' ? repaired.属性.寿元上限 : 100;
  }
  // 兼容旧格式：如果有旧的独立字段，迁移到属性对象
  if ((repaired as any).气血 || (repaired as any).灵气 || (repaired as any).血量 || (repaired as any).法力 || (repaired as any).神识 || (repaired as any).寿元) {
    repaired.属性 = {
      血量: repairValuePair((repaired as any).血量 ?? (repaired as any).气血, 100, 100),
      法力: repairValuePair((repaired as any).法力 ?? (repaired as any).灵气, 50, 50),
      神识: repairValuePair((repaired as any).神识, 0, 0, 0),
      寿元上限: (repaired as any).寿元?.上限 ?? 100
    };
    delete (repaired as any).气血;
    delete (repaired as any).灵气;
    delete (repaired as any).血量;
    delete (repaired as any).法力;
    delete (repaired as any).神识;
    delete (repaired as any).寿元;
  }

  // 第 41d 轮：心性 → 精神就地改名；神识 0/0 按 精神×10 补
  normalizeFateAndSpirit(repaired as unknown as Record<string, any>, repaired.属性 as any, { 时间: now });

  // 寿元：与玩家同一套算式（底子 + 境界加成，封顶理论值）
  repairNpcLifespan(repaired as any);

  // 修复位置
  if (!repaired.当前位置 || typeof repaired.当前位置 !== 'object') {
    repaired.当前位置 = { 描述: '朝天大陆·无名之地' };
  } else if (!repaired.当前位置.描述) {
    repaired.当前位置.描述 = '朝天大陆·无名之地';
  }

  // 修复好感度
  repaired.好感度 = validateNumber(repaired.好感度, -100, 100, 0);

  // 修复记忆
  if (!Array.isArray(repaired.记忆)) {
    repaired.记忆 = [];
  }

  // 「心理活动」是当前内心想法的对外叫法：模型偶尔直接按这个说法写，接住并归一
  const aliasThought = String((repaired as any).心理活动 ?? '').trim();
  if (aliasThought) {
    if (!String((repaired as any).当前内心想法 ?? '').trim()) {
      (repaired as any).当前内心想法 = aliasThought;
    }
    delete (repaired as any).心理活动;
  }

  // 修复背包
  if (!repaired.背包 || typeof repaired.背包 !== 'object') {
    repaired.背包 = {
      灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 },
      物品: {}
    };
  }

  // 衣着：正文没提的人，上身/下装/足部各补一件「默认填充」的粗布衣物。
  // 只补空槽，模型按正文写下的那些不动；默认件不进物品栏、不参与任何结算。
  fillNpcDefaultOutfit(repaired as unknown as Record<string, any>);
  // 仪容.衣着 是展示字段，装备栏不认。按部位落成真实衣物，顶掉对应的默认行头，
  // 否则「风华页写着衣裳、装备栏只有三件粗布」会一直存在。
  materializeNpcOutfitFromSplendor(repaired as unknown as Record<string, any>);
  // 槽里写的是名字（「上身外: 黑皮衣」）而背包里没有这件东西时，按名字补一件真实物品，
  // 否则格架按 ID 查不到、增幅也一并落空 —— 正文写着穿着，界面上却是空的。
  materializeNpcEquipItems(repaired as unknown as Record<string, any>);
  // 最后过一遍装备不变量：槽位指向空气、同一件占两格、部位放错格、数量为 0。
  // 这些脏数据不会报错，只会让结算悄悄按「没穿」算，所以读档时也修一次。
  checkEquipmentInvariants(repaired as unknown as Record<string, any>);

  return repaired;
}

/**
 * 验证数字，确保在范围内
 */
function validateNumber(value: any, min: number, max: number, defaultValue: number): number {
  if (typeof value === 'number' && !isNaN(value)) {
    return Math.max(min, Math.min(max, value));
  }
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    if (!isNaN(parsed)) {
      return Math.max(min, Math.min(max, parsed));
    }
  }
  return defaultValue;
}

/**
 * 创建默认玩家状态
 */
function createDefaultAttributes(): PlayerAttributes {
  return {
    境界: {
      名称: '凡人',
      阶段: '',
      当前进度: 0,
      下一级所需: 100,
      突破描述: '引气入体，感悟天地灵气，踏上修仙第一步'
    },
    声望: 0,
    血量: { 当前: 100, 上限: 100 },
    // 凡人默认：法力槽未开；神识留 0/0，由 normalizeFateAndSpirit 按 精神×10 补成 100
    法力: { 当前: 0, 上限: 0 },
    神识: { 当前: 0, 上限: 0 },
    // [R58] 兜底角色也要有 `凡人基准`（80~150 区间中值 100）：
    // 没有它，repairLifespan 只能靠反推，而反推出来的数会被当成一次「迁移」写进存档。
    寿命: { 当前: 18, 上限: 100, 凡人基准: 100 },
  } as PlayerAttributes;
}

function createDefaultLocation(): PlayerLocation {
  return { 描述: '朝天大陆·无名之地', x: 5000, y: 5000 } as PlayerLocation;
}

function createMinimalSaveDataV3(): SaveData {
  const nowIso = new Date().toISOString();
  const time = { 年: 1000, 月: 1, 日: 1, 小时: 8, 分钟: 0 } as GameTime;
  return {
    元数据: {
      版本号: 3,
      存档ID: `save_${Date.now()}`,
      存档名: '自动存档',
      游戏版本: '0.0.0',
      创建时间: nowIso,
      更新时间: nowIso,
      游戏时长秒: 0,
      时间: time,
    },
    角色: {
      身份: {
        名字: '无名修士',
        性别: '男',
        出生日期: { 年: 982, 月: 1, 日: 1 },
        种族: '人族',
        世界: '朝天大陆' as any,
        天资: '凡人' as any,
        出生: '散修',
        灵根: '五行杂灵根',
        天赋: [],
        先天八司: { 气血: 5, 体魄: 5, 灵性: 5, 精神: 5, 身法: 5, 悟性: 5, 气运: 5, 魅力: 5},
        后天八司: { 气血: 0, 体魄: 0, 灵性: 0, 精神: 0, 身法: 0, 悟性: 0, 气运: 0, 魅力: 0},
      },
      属性: createDefaultAttributes(),
      位置: createDefaultLocation(),
      效果: [],
      身体: { 总体状况: '', 部位: {} },
      背包: { 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 }, 物品: {} },
      装备: emptyEquipmentSlots() as any,
      功法: { 当前功法ID: null, 功法进度: {}, 功法套装: { 主修: null, 辅修: [] } },
      修炼: { 修炼功法: null, 修炼状态: { 模式: '未修炼' } },
      技能: { 掌握技能: [], 装备栏: [], 冷却: {} },
    },
    社交: {
      关系: {},
      宗门: null,
      事件: {
        配置: { 启用随机事件: true, 最小间隔年: 1, 最大间隔年: 10, 事件提示词: '' },
        下次事件时间: null,
        事件记录: [],
      },
      记忆: { 短期记忆: [], 中期记忆: [], 长期记忆: [], 隐式中期记忆: [] },
    },
    世界: {
      信息: {
        世界名称: '朝天大陆',
        大陆信息: [],
        势力信息: [],
        地点信息: [],
        生成时间: nowIso,
        世界背景: '',
        世界纪元: '',
        特殊设定: [],
        版本: 'v1',
      },
      状态: { 环境: {}, 事件: [], 历史: [], NPC状态: {} },
    },
    系统: {
      配置: {},
      设置: {},
      缓存: { 掌握技能: [], 临时统计: {} },
      行动队列: { actions: [] },
      历史: { 叙事: [] },
      扩展: {},
      联机: { 模式: '单机', 房间ID: null, 玩家ID: null, 只读路径: ['世界'], 世界曝光: false, 冲突策略: '服务器' },
    },
  } as any;
}
