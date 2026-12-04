

export interface GameTime {
  年: number;
  月: number;
  日: number;
  小时?: number;
  分钟?: number;
}

/**
 * 根据出生日期和当前时间计算年龄
 * @param birthTime 出生日期
 * @param currentTime 当前时间
 * @returns 当前年龄（向下取整）
 */
export function calculateAgeFromBirthdate(birthTime: GameTime, currentTime: GameTime): number {
  // 计算年龄差
  let age = currentTime.年 - birthTime.年;

  // 如果当前月日还没到生日月日，说明还没满周岁
  if (currentTime.月 < birthTime.月 ||
      (currentTime.月 === birthTime.月 && currentTime.日 < birthTime.日)) {
    age--;
  }

  return Math.max(0, age); // 确保年龄不为负
}

/**
 * 根据当前年龄和当前时间推算出生日期
 * @param currentAge 当前年龄
 * @param currentTime 当前时间
 * @returns 出生日期
 */
export function calculateBirthdateFromAge(currentAge: number, currentTime: GameTime): GameTime {
  return {
    年: currentTime.年 - currentAge,
    月: currentTime.月,
    日: currentTime.日,
    小时: 0,
    分钟: 0
  };
}

/**
 * 带生日的推算：月/日用这个人自己的生辰，年份按「生日是否已过」补一年。
 *
 * 为什么不能直接 `当前年 - 年龄`：年龄是按「满周岁」算的（见 calculateAgeFromBirthdate），
 * 若今年的生日还没到，出生年要再往前推一年，否则读出来会凭空大一岁 ——
 * 而精神的年龄线（每满 5 岁 +1）正好会在 5 的倍数那一年跳一格。
 */
export function birthdateFromAgeWithBirthday(
  currentAge: number,
  currentTime: GameTime,
  生日: { 月: number; 日: number },
): GameTime {
  const 月 = Math.min(12, Math.max(1, Math.round(Number(生日?.月) || 1)));
  const 日 = Math.min(28, Math.max(1, Math.round(Number(生日?.日) || 1)));
  const nowMonth = Number(currentTime?.月) || 1;
  const nowDay = Number(currentTime?.日) || 1;
  const 未过 = nowMonth < 月 || (nowMonth === 月 && nowDay < 日);
  return {
    年: (Number(currentTime?.年) || 0) - Math.max(0, Math.round(Number(currentAge) || 0)) - (未过 ? 1 : 0),
    月,
    日,
    小时: 0,
    分钟: 0,
  };
}

/**
 * 由名字稳定地挑一个生日（1-12 月、1-28 日）。
 *
 * 用种子而不是随机：NPC 没有生日时每次读档都补，随机会让同一个人今天三月生、
 * 明天腊月生。名字不变 → 生日不变。主角自己那份是创角时随机摇的。
 */
export function stableBirthdayOf(seed: unknown): { 月: number; 日: number } {
  const s = String(seed ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 100003;
  return { 月: 1 + (h % 12), 日: 1 + (Math.floor(h / 12) % 28) };
}

/** 随机生辰：创角用，每人一个，不再人人正月初一 */
export function randomBirthday(): { 月: number; 日: number } {
  return { 月: 1 + Math.floor(Math.random() * 12), 日: 1 + Math.floor(Math.random() * 28) };
}

/**
 * 这份出生日期是「真」的，还是创角 / 修复时塞的占位值？
 *
 * 占位值的特征是 **年 ≤ 0 且月日是正月初一**：创角时 App.vue 先给 baseInfo 塞
 * `{ 年: 0, 月: 1, 日: 1 }`（年份要等开局时间确定后才反推），本流程自己摇的生辰也是
 * 「年 0/-1 + 月日已定」的半成品。
 *
 * 这两种都不是玩家或 AI 给的生辰，不能当成「既有生日」照抄 —— 占位值是 truthy 对象，
 * 拿它当既有值就会绕过随机摇生辰那段，全服主角又回到「人人正月初一」。
 *
 * 判定只认「年 === 0 且正月初一」这一种：出生年现在允许是负数（开局 1 年、角色几十岁），
 * 用「年 <= 0」当占位会把负年份的真实生辰一起误伤。
 */
export function hasRealBirthday(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const birth = input as Record<string, unknown>;
  const 年 = Number(birth.年);
  const 月 = Number(birth.月);
  const 日 = Number(birth.日);
  if (!(月 >= 1 && 月 <= 12)) return false;
  // 日按 1~31 收（AI 可能写 30/31 日），真正落到出生日期时由
  // birthdateFromAgeWithBirthday 统一夹到 28，不在这里提前否定。
  if (!(日 >= 1 && 日 <= 31)) return false;
  return !(年 === 0 && 月 === 1 && 日 === 1);
}

/**
 * 按优先级从若干「出生日期」候选里挑生辰（月、日），都不算真值就随机摇一个。
 *
 * 调用方从高到低传：存档里已定的 → 本流程摇好的 → 创角占位值。
 * 之所以要「挑」而不是简单 `??`，就是因为占位值不会被 `??` 跳过。
 */
export function resolveBirthday(candidates: unknown[]): { 月: number; 日: number } {
  for (const candidate of candidates) {
    if (!hasRealBirthday(candidate)) continue;
    const birth = candidate as Record<string, unknown>;
    return { 月: Number(birth.月), 日: Number(birth.日) };
  }
  return randomBirthday();
}

/**
 * 读档兜底（幂等）：保证每个角色（NPC）都有生辰。
 *
 * - 一条都没有：按已知年龄反推整条，月日由名字稳定摇出来（同名同生日，不会每次读档变）；
 * - 有年份、缺月日：年份不动，只补月日（当档的年龄已经按年份对过，别在这动它）；
 * - 齐全：一个字都不改。
 *
 * @param owner 挂 `出生日期` 的对象（NPC 本体 / 角色.身份）
 */
export function ensureBirthday(
  owner: Record<string, any> | null | undefined,
  now: GameTime,
  options: { 年龄?: unknown; 种子?: unknown } = {},
): void {
  if (!owner || typeof owner !== 'object') return;

  const 年龄数值 = Number(options.年龄);
  const 年龄 = Number.isFinite(年龄数值) && 年龄数值 > 0 ? Math.round(年龄数值) : 30;
  const 生日 = stableBirthdayOf(options.种子 ?? owner.名字 ?? '');

  const birth = owner.出生日期 as Record<string, any> | undefined;
  if (!birth || typeof birth !== 'object') {
    owner.出生日期 = birthdateFromAgeWithBirthday(年龄, now, 生日);
    return;
  }
  const hasMonth = Number(birth.月) > 0;
  const hasDay = Number(birth.日) > 0;
  if (hasMonth && hasDay) return;
  if (Number.isFinite(Number(birth.年))) {
    birth.月 = 生日.月;
    birth.日 = 生日.日;
    return;
  }
  owner.出生日期 = birthdateFromAgeWithBirthday(年龄, now, 生日);
}

/**
 * 当前年龄的统一入口：**出生日期 + 游戏时间**优先，`寿命.当前` 只当兜底。
 *
 * 为什么必须这样：`updateLifespanFromGameTime` 早就不写 `寿命.当前` 了（见下面注释），
 * 那个字段只在创角时落过一次，之后越玩越偏。凡是拿它当「当前年龄」用的地方
 * （寿元将尽的判定、精神的年龄线、六岁前不能引气的夹取、给 AI 看的寿元读数）
 * 都会一直读到创角那一刻的岁数 —— 5 岁开局、玩到 20 岁突破练气的角色，
 * 会被读档修复当成「5 岁不可能引气入体」直接打回凡人。
 *
 * @param holder 挂 `出生日期` 的对象（角色.身份 / NPC 本体），可另带 `属性` 供兜底
 * @param now    游戏时间（`元数据.时间`）
 * @returns 实岁；**一个数都读不到时返回 null**（调用方据此判断「不知道」而不是「0 岁」）
 */
export function currentAgeOf(holder: unknown, now?: unknown): number | null {
  const h = (holder ?? {}) as Record<string, any>;
  const birth = h.出生日期 as Record<string, unknown> | undefined;
  const time = (now ?? {}) as Record<string, unknown>;

  // 出生日期年 > 0 才算真生辰（创角占位值 {年:0,月:1,日:1} 不能拿来算，会算出 0 岁）
  if (
    birth && typeof birth === 'object'
    && Number(birth.年) > 0
    && Number(time?.年) > 0 && Number(time?.月) > 0
  ) {
    return calculateAgeFromBirthdate(birth as unknown as GameTime, time as unknown as GameTime);
  }

  const fallback = Number(h.年龄 ?? h.已知年龄 ?? h.寿命?.当前 ?? h.属性?.寿命?.当前);
  return Number.isFinite(fallback) && fallback > 0 ? Math.round(fallback) : null;
}

/**
 * 从SaveData中计算当前年龄（玩家）
 * 注意：不再自动更新 寿命.当前，年龄应该通过出生日期实时计算
 * @param saveData 存档数据
 * @returns 计算得到的年龄
 */
export function updateLifespanFromGameTime(saveData: any): number {
  const currentTime = saveData?.元数据?.时间 ?? { 年: 1, 月: 1, 日: 1, 小时: 8, 分钟: 0 };
  const identity = saveData?.角色?.身份 ?? null;

  if (!identity || typeof identity !== 'object') return 0;

  // 如果没有出生日期，按默认年龄18推算（只补全出生日期，不写“年龄”冗余字段）
  if (!identity.出生日期) {
    const defaultAge = 18;
    identity.出生日期 = calculateBirthdateFromAge(defaultAge, currentTime);
    return defaultAge;
  }

  // 根据出生日期计算当前年龄
  return calculateAgeFromBirthdate(identity.出生日期, currentTime);
}

/**
 * 从NPC数据中自动计算并更新当前年龄
 * @param npcData NPC数据对象
 * @param globalGameTime 当前游戏时间
 * @returns NPC当前年龄
 */
export function updateNpcLifespanFromGameTime(npcData: any, globalGameTime: GameTime): number {
  const currentTime = globalGameTime || { 年: 1, 月: 1, 日: 1, 小时: 8, 分钟: 0 };

  const baseInfo = npcData;

  // 如果没有出生日期，根据当前年龄推算出生日期
  if (!baseInfo.出生日期) {
    const currentAge = baseInfo.年龄 || 18;
    const birthdate = calculateBirthdateFromAge(currentAge, currentTime);

    baseInfo.出生日期 = birthdate;

    
    return currentAge;
  }

  // 根据出生日期计算当前年龄
  const birthdate = baseInfo.出生日期;
  const calculatedAge = calculateAgeFromBirthdate(birthdate, currentTime);

  // 更新年龄字段（如果存在）
  if (baseInfo.年龄 !== undefined) baseInfo.年龄 = calculatedAge;

  return calculatedAge;
}
