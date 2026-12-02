/**
 * 物品与功法的「型编号」。
 *
 * 编号认的是**型号**，不是那一件：护士套装是 C0012，谁穿都是 C0012；
 * 具体穿在甲身上的那一件另有 物品ID（equip_…）当实例号。
 * 所以甲和乙各自一件护士套装在两份存档里共用编号，属性、部位、做法都从库里取，
 * 谁也不占谁的格子。
 *
 * 编号分两段给，互不重叠：
 *   内置底子占 1–4999，写死在 data/itemLibrarySeed 的顺序里，不随记录顺序变；
 *   各存档记下来的东西从 5001 起，只增不复用（删档也不回收）。
 */

/** 类型 → 编号前缀。C 是衣裳装备、F 是丹药、M 是材料、T 是符篆、O 是杂项、G 是功法 */
const CODE_PREFIX: Record<string, string> = {
  装备: 'C',
  丹药: 'F',
  材料: 'M',
  符篆: 'T',
  其他: 'O',
  功法: 'G',
};

/** 内置底子的编号段起头 */
export const SEED_CODE_BASE = 1;
/** 存档记下来的东西从这段起，避开内置那批 */
export const SAVE_CODE_BASE = 5001;

export const CODE_TYPES = Object.keys(CODE_PREFIX);

/** 这套前缀认不认得 */
export function isCodeType(type: unknown): boolean {
  return !!CODE_PREFIX[String(type ?? '').trim()];
}

/** 前缀；认不出返回空串 */
export function codePrefixOf(type: unknown): string {
  return CODE_PREFIX[String(type ?? '').trim()] ?? '';
}

/** 编号是否合式（一个前缀字母加四位以上数字） */
export function isItemCode(raw: unknown): boolean {
  return /^[CFMOTG]\d{4,}$/.test(String(raw ?? '').trim().toUpperCase());
}

/** 归一：去空格、转大写；不合式返回空串 */
export function normalizeItemCode(raw: unknown): string {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return isItemCode(s) ? s : '';
}

/** 拼编号：C + 四位序号，过万自然变长 */
export function formatItemCode(prefix: string, seq: number): string {
  const n = Math.max(0, Math.floor(Number(seq) || 0));
  return `${prefix}${String(n).padStart(4, '0')}`;
}

/** 编号里的序号；读不出返回 0 */
export function codeSeqOf(raw: unknown): number {
  const s = normalizeItemCode(raw);
  return s ? Number(s.slice(1)) : 0;
}

/**
 * 发一个新编号：同一前缀里已有的最大号往后加一个。
 * 内置那批（1–4999）不参与接力，存档段一律从 5001 起。
 */
export function nextItemCode(type: unknown, existing: unknown[]): string {
  const prefix = codePrefixOf(type);
  if (!prefix) return '';
  const used = (existing ?? [])
    .map((c) => codeSeqOf(c))
    .filter((n) => n >= SAVE_CODE_BASE);
  const max = used.length ? Math.max(...used) : SAVE_CODE_BASE - 1;
  return formatItemCode(prefix, max + 1);
}

/**
 * 内置底子的编号：按它在这一类里出现的先后发号（第 1 件是 C0001）。
 * 顺序写死在种子数组里，所以同一份包每次装出来的号都一样。
 */
export function seedCodeOf(type: unknown, indexWithinType: number): string {
  const prefix = codePrefixOf(type);
  return prefix ? formatItemCode(prefix, SEED_CODE_BASE + Math.max(0, indexWithinType)) : '';
}
