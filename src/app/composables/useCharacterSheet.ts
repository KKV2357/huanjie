/**
 * 人物属性页的数据整理：只读，所有值都来自 gameStateStore。
 */
import { computed } from 'vue';
import { useGameStateStore } from '@/app/stores/gameStateStore';
import { formatRealmWithStage } from '@/engine/rules/technique/realmUtils';
import { calculateFinalAttributes } from '@/engine/rules/character/attributeCalculation';
import { applyTechniqueVitals, techniqueBonusLines, techniqueLayerTotals } from '@/engine/rules/technique/techniqueBonusApply';
import { deriveFate, fateEffectSummary, isCultivator } from '@/engine/rules/character/fateDerived';
import {
  charmClothingBonusFromSave, charmClothingSummary, charmFinalOf,
} from '@/shared/constants/charmClothing';
import {
  charmAtRealm, charmMultiplierOf, finalTierOf, realmStepOf, spiritAgeBonusOf,
} from '@/shared/constants/realmProgression';
import {
  calculateCultivationGain, cultivationGainFromSave, estimateBreakthroughTime,
} from '@/engine/rules/technique/cultivationSpeedCalculator';
import { requiredProgressFor } from '@/shared/constants/cultivationRequirement';
import { qiTierOf } from '@/shared/constants/spiritualQi';
import { buildCharacterStats } from '@/engine/rules/character/characterStats';
import { LOCAL_TALENTS } from '@/shared/data/creationData';
import {
  EIGHT_SI_KEYS, ageFrom, descOf, formatSpiritRoot, nameOf, normalizeEightSi, playerVitals, reputationInfo, toNumber, vitalInfo,
} from '@/shared/utils/gameDisplay';
import { effectiveLifespan } from '@/shared/constants/lifespan';
import { equipmentAggregate } from '@/shared/constants/equipmentSlots';

export function useCharacterSheet() {
  const gs = useGameStateStore();

  const ready = computed(() => gs.isGameLoaded && !!gs.character);
  const character = computed(() => gs.character as Record<string, any> | null);

  const name = computed(() => String(character.value?.名字 || '无名'));
  const age = computed(() => ageFrom(character.value?.出生日期, gs.gameTime, toNumber((gs.attributes as any)?.寿命?.当前)));

  /**
   * 生辰：只报「几月几日」。年份是仙道纪年，对玩家没有意义，
   * 真正有用的是「哪天过生日」——寿元、精神的年龄线都按实岁算。
   */
  const birthday = computed(() => {
    const b = character.value?.出生日期 as Record<string, unknown> | undefined;
    if (!b || typeof b !== 'object') return null;
    const 月 = toNumber(b.月, 0);
    const 日 = toNumber(b.日, 0);
    if (!月 || !日) return null;
    return { 月, 日, text: `${月}月${日}日` };
  });

  const identityLine = computed(() => {
    const c = character.value;
    if (!c) return '';
    return [c.性别, c.种族 || '人族', `${age.value}岁`].filter(Boolean).join(' · ');
  });

  const origin = computed(() => {
    const o = character.value?.出生;
    return { name: nameOf(o) || '来历不明', desc: descOf(o) };
  });

  const realm = computed(() => {
    const r = (gs.attributes as any)?.境界;
    // 需求以 cultivationRequirement 的表为准，存档值只在境界名认不出时兜底
    const need = requiredProgressFor(r?.名称, r?.阶段) || toNumber(r?.下一级所需);
    const cur = toNumber(r?.当前进度);
    const hasProgress = need > 0;
    const percent = hasProgress ? Math.max(0, Math.min(100, Math.round((cur / need) * 100))) : 0;
    return {
      text: formatRealmWithStage(r),
      hasProgress,
      cur,
      need,
      percent,
      desc: String(r?.突破描述 || ''),
      flag: !hasProgress ? '' : percent >= 100 ? '可突破' : percent >= 90 ? '可冲刺' : '',
    };
  });

  /** 功法每层加成：读时算，不改存档（层数一变、换主修都自动跟着变） */
  const techniqueBonus = computed(() => {
    try {
      const saveData = gs.toSaveData();
      return saveData ? techniqueLayerTotals(saveData) : null;
    } catch {
      return null;
    }
  });
  const techniqueBonusText = computed(() => techniqueBonusLines(techniqueBonus.value));

  /** 叠过功法上限的属性快照（体征、九项数据、派生值都基于它） */
  const shownAttributes = computed(() => {
    const raw = gs.attributes as Record<string, any> | null;
    if (!raw) return null;
    return techniqueBonus.value ? applyTechniqueVitals(raw, techniqueBonus.value) : raw;
  });

  /**
   * 四项体征条。寿元上限取「存档上限」与「理论天花板」的较小者（constants/lifespan.ts）：
   * 天花板防 AI 写飞、也防无限吃延寿丹；存档值保留禁术折寿与丹药真实加出来的年份。
   */
  const vitals = computed(() => {
    const a = shownAttributes.value as Record<string, any> | null;
    const cap = effectiveLifespan(a?.寿命?.上限, a?.境界);
    return playerVitals(shownAttributes.value, age.value).map((row) =>
      row.key === '寿元' ? vitalInfo('寿元', age.value, cap) : row,
    );
  });
  const reputation = computed(() => reputationInfo((gs.attributes as any)?.声望));
  const location = computed(() => String((gs.location as any)?.描述 || '行踪未定'));

  /**
   * 服饰类魅力加成：外套加算（-1.0~+1.0）、内衣乘算（5%/7%），两者互斥、外套优先。
   * 现算现用、不落库（见 constants/charmClothing.ts）。
   */
  const charmClothing = computed(() => {
    try {
      return charmClothingBonusFromSave(gs.toSaveData());
    } catch {
      return null;
    }
  });
  const charmClothingText = computed(() => charmClothingSummary(charmClothing.value));

  /**
   * 身上装备的汇总：防御值、修炼速度、饰品魅力。
   * 现算不落库，与功法加成同一条路子；服饰魅力走 charmClothing，不在这里。
   */
  const equipBonus = computed(() => {
    try {
      const saveData = gs.toSaveData() as any;
      return equipmentAggregate(saveData?.角色?.装备, saveData?.角色?.背包);
    } catch {
      return { 防御值: 0, 修炼速度: 0, 魅力加算: 0, 明细: [] as string[] };
    }
  });

  const eightSi = computed(() => {
    const innate = normalizeEightSi(character.value?.先天八司);
    let acquired = normalizeEightSi(character.value?.后天八司);
    let final = EIGHT_SI_KEYS.reduce((acc, k) => ({ ...acc, [k]: innate[k] + acquired[k] }), {} as Record<string, number>);
    try {
      const saveData = gs.toSaveData();
      if (saveData) {
        // 年龄由「生日 + 游戏时间」推，不读存档里那份常常缺失的 身份.年龄
        const r = calculateFinalAttributes(innate as any, saveData, { 年龄: age.value });
        acquired = normalizeEightSi(r.后天八司);
        final = normalizeEightSi(r.最终八司);
      }
    } catch {
      /* 数据不全时退回 先天 + 存档后天 */
    }
    // 精神的年龄线（修士每满 5 岁 +1）算「后天」：它不写进存档的后天八司，
    // 否则下次读档会跟实时计算的那一份叠成两份。这里单独列出来给表格用。
    const spiritAgeLine = spiritAgeBonusOf(age.value, (gs.attributes as any)?.境界);
    // 魅力是个例外：它不走五维那条「小境界 +增量」的链，而是「大境界 ×8%…1%」，
    // 再加后天，再叠服饰类（外套加算 / 内衣乘算，互斥）。所以单独算一遍覆盖掉。
    const charm = charmFinalOf({
      先天: innate.魅力,
      境界: (gs.attributes as any)?.境界,
      后天: acquired.魅力,
      饰品: equipBonus.value.魅力加算,
      服装: charmClothing.value,
    });
    final = { ...final, 魅力: charm };
    return EIGHT_SI_KEYS.map((k) => ({
      key: k,
      innate: innate[k],
      acquired: acquired[k],
      /** 后天里来自年龄的那一份（目前只有精神有） */
      ageLine: k === '精神' ? spiritAgeLine : 0,
      final: final[k],
    }));
  });

  /** 是否已引气入体：凡人没有法力槽（法力按 0 显示），但神识是精神力，凡人也有 */
  const cultivator = computed(() => isCultivator((gs.attributes as any)?.境界));

  /**
   * 九项数据：血量 / 法力 / 神识 / 寿命 / 防御（百分比减伤）/ 移速 / 三条恢复。
   * 与 NPC 用的是同一套推导（utils/characterStats.ts），只是上限取叠过功法的值。
   * 天赋基数取「先天八司」，后天/装备走扁平加成，不参与境界倍率。
   */
  const innateEightSi = computed(() =>
    Object.fromEntries(eightSi.value.map((r) => [r.key, r.innate])) as Record<string, number>,
  );
  const acquiredEightSi = computed(() =>
    Object.fromEntries(eightSi.value.map((r) => [r.key, r.acquired])) as Record<string, number>,
  );

  const stats = computed(() => {
    const a = shownAttributes.value as Record<string, any> | null;
    return buildCharacterStats({
      基础: innateEightSi.value as any,
      fate: acquiredEightSi.value as any,
      年龄: age.value,
      上限: {
        血量: a?.血量?.上限,
        法力: a?.法力?.上限,
        神识: a?.神识?.上限,
        寿命: a?.寿命?.上限,
      },
      realm: a?.境界,
      装备防御: equipBonus.value.防御值,
    });
  });

  /**
   * 八司派生值：每项八司最终值折算出来的血量/防御/移速/法力/神识，
   * 以及悟性/气运/魅力/精神的档位文案。换算表在 utils/fateDerived.ts。
   */
  const derivedRows = computed(() => {
    const charmFinal = eightSi.value.find((r) => r.key === '魅力')?.final ?? 0;
    return eightSi.value.map((row) => ({
      key: row.key,
      value: row.final,
      effect: fateEffectSummary(row.key, row.innate, {
        已入道: cultivator.value,
        境界: (shownAttributes.value as any)?.境界,
        年龄: age.value,
        额外: row.acquired,
        上限: { 血量: stats.value.血量, 法力: stats.value.法力, 神识: stats.value.神识 },
        魅力最终: charmFinal,
        魅力服装: charmClothingText.value,
      }),
    }));
  });

  /**
   * 本境界的魅力：天赋魅力走「大境界 ×8%…1%」那条链（小境界不涨），
   * 再叠后天与服饰。判定与提示词都该用这个值，不要用天赋原值。
   */
  const charm = computed(() => {
    const 先天 = innateEightSi.value.魅力 ?? 0;
    const 后天 = acquiredEightSi.value.魅力 ?? 0;
    return {
      先天,
      后天,
      数值: charmFinalOf({
        先天, 境界: (shownAttributes.value as any)?.境界, 后天,
        饰品: equipBonus.value.魅力加算,
        服装: charmClothing.value,
      }),
      饰品: equipBonus.value.魅力加算,
      大境界倍率: charmMultiplierOf((shownAttributes.value as any)?.境界),
      天赋落点: charmAtRealm(先天, (shownAttributes.value as any)?.境界),
      服装: charmClothing.value,
      服装文本: charmClothingText.value,
    };
  });

  /** 汇总的派生数值，供别处直接取用 */
  const derivedStats = computed(() => deriveFate(acquiredEightSi.value as any, {
    已入道: cultivator.value,
    境界: (shownAttributes.value as any)?.境界,
    基础: innateEightSi.value as any,
    年龄: age.value,
    魅力最终: charm.value.数值,
    魅力服装: charm.value.服装文本,
  }));

  /**
   * 本境界的最终刻度：拿天赋起点走完整条成长链
   * （凡人 ×2 入练气 → 小境界 +增量 → 大境界 ×乘量）。
   * 用角色自己的先天八司，所以天赋 12 的人这一行会比标准值高。
   */
  const realmTier = computed(() => finalTierOf(
    innateEightSi.value as any,
    (shownAttributes.value as any)?.境界,
  ));

  /** 本境界的成长参数（进境乘量 + 两个小境界增量），刻度行用来解释数值从哪来 */
  const realmStep = computed(() => realmStepOf((shownAttributes.value as any)?.境界));

  /**
   * 修为获取 = 1.0 × (悟性 ÷ 10) × 灵根系数 × 功法系数
   * 悟性取「最终」值，否则穿装备、修功法提的悟性在修炼页看不见。
   */
  const cultivation = computed(() => {
    const 悟性 = eightSi.value.find((r) => r.key === '悟性')?.final ?? 10;
    try {
      const saveData = gs.toSaveData();
      if (saveData) return cultivationGainFromSave(saveData, 悟性);
    } catch {
      /* 存档不全时退回纯悟性刻度 */
    }
    return calculateCultivationGain({ 悟性 });
  });

  /**
   * 这一小步的修为需求。
   * 以 constants/cultivationRequirement 的表为准（旧存档里 AI 写飞的「下一级所需」不再作数），
   * 只有境界名认不出时才退回存档值。
   */
  const breakthroughNeed = computed(() => {
    const r = (gs.attributes as any)?.境界;
    const table = requiredProgressFor(r?.名称, r?.阶段);
    const saved = toNumber(r?.下一级所需);
    return table > 0 ? table : saved;
  });

  /** 还差多少修为、按当前速度大概多久突破（修不了这一系就不报时间） */
  const breakthroughEta = computed(() => {
    if (!cultivation.value.可否修炼 || cultivation.value.修为获取 <= 0) return '';
    const r = (gs.attributes as any)?.境界;
    const remain = breakthroughNeed.value - toNumber(r?.当前进度);
    if (!(remain > 0)) return '';
    return estimateBreakthroughTime(remain, cultivation.value.修为获取);
  });

  /** 灵气档位与每日时辰，给角色页那行小字用 */
  const cultivationEnv = computed(() => {
    const c = cultivation.value;
    const tier = qiTierOf(c.灵气浓度);
    return {
      灵气浓度: c.灵气浓度,
      档: tier.档,
      说明: tier.说明,
      时辰: c.每日时辰,
      辅助: c.辅助系数,
    };
  });

  const spiritRoot = computed(() => formatSpiritRoot(character.value?.灵根));

  const talents = computed(() => {
    const list = character.value?.天赋;
    if (!Array.isArray(list)) return [];
    return list
      .map((t) => {
        const n = nameOf(t);
        const local = LOCAL_TALENTS.find((x) => x.name === n);
        return { name: n, desc: descOf(t) || String(local?.description || '') };
      })
      .filter((t) => t.name);
  });

  const effects = computed(() =>
    (gs.effects || []).filter((e: any) => e && typeof e === 'object' && e.状态名称),
  );

  const body = computed(() => (gs.body && typeof gs.body === 'object' ? (gs.body as Record<string, any>) : null));

  return {
    ready, name, age, birthday, identityLine, origin, realm, vitals, reputation, location,
    eightSi, spiritRoot, talents, effects, body, techniqueBonus, techniqueBonusText,
    cultivator, derivedRows, derivedStats, cultivation, breakthroughEta, breakthroughNeed, cultivationEnv, stats,
    realmTier, realmStep, charm, charmClothingText, equipBonus,
  };
}
