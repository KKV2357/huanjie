/**
 * 物品指令的容错层。
 *
 * 用户 2026-11-26 反馈「正文里拿了东西，背包里却没有」。查下来两条链路都在丢件：
 *
 *   1) `commandValueValidator.validateItemObject` 把 物品ID / 名称 / 类型 / 品质{quality,grade}
 *      / 数量 / 描述 六项全部当必需字段。AI 写一件日常小东西（一盒牛奶、一条毛巾）时
 *      习惯只写「名称 + 数量」，于是整条指令被判无效丢进 rejectedCommands ——
 *      正文看得见、背包查不到，控制台只有一行「共拒绝 N 条无效指令」。
 *   2) 背包是个对象字典（`物品:{物品ID:Item}`），不是数组。玩家那侧已经有
 *      push→set 的预处理，NPC 那侧（`社交.关系.{人名}.背包.物品`）没有：
 *      AI 一写 push 就直接撞上「PUSH操作要求数组类型」抛错，整条被丢弃。
 *
 * 所以这里补两件事，都只做「无损补全」，不改写了什么样的语义：
 *   - `repairItemValue` / `repairItemCommand`：缺字段按能推断的默认值补齐（类型按名称猜，
 *     品质默认常见/1，数量默认 1，描述默认「一件{名称}」），拿不到名称就原样交回去让校验拒绝；
 *   - `convertNpcInventoryRootCommand`：NPC 的 `背包.物品` 根节点 set/push 一律转成
 *     `…背包.物品.{物品ID}` 的单件写入，避免覆盖整本行囊、也不再撞数组校验。
 */

export type ItemLike = Record<string, unknown>;

const ITEM_PATH_RE = /^(角色|社交\.关系\.([^\.]+))\.背包\.物品(?:\.([^\.]+))?$/;

const QUALITY_GRADES: Array<[string, number]> = [
  ['神话', 10],
  ['传说', 9],
  ['史诗', 8],
  ['稀世', 6],
  ['优秀', 5],
  ['精良', 4],
  ['普通', 2],
  ['常见', 1],
];

/** 键里的「拥有者 + 物品ID」；`…背包.物品` 根路径的 itemId 为 null */
export function parseItemPath(key: unknown): { owner: string; itemId: string | null } | null {
  if (typeof key !== 'string') return null;
  const m = ITEM_PATH_RE.exec(key.trim());
  if (!m) return null;
  return { owner: m[1], itemId: m[3] ? m[3].trim() : null };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** 名称里能看出来的类型。只做最保守的几个词，猜不出来就是「其他」——不硬拗。 */
export function guessItemType(name: string): string {
  if (/符/.test(name)) return '符篆';
  if (/丹|丸|散|膏|药/.test(name)) return '丹药';
  if (/诀|经|功法|秘籍|心法|宝典/.test(name)) return '功法';
  if (/剑|刀|枪|棍|杖|弓|甲|铠|袍|衫|衣|裙|裤|靴|鞋|冠|簪|戒|镯|坠|项链|披风|斗篷/.test(name)) return '装备';
  if (/铁|矿|木|草|花|石|骨|皮|丝|布|线|砂|晶|露|叶|根|果/.test(name)) return '材料';
  return '其他';
}

function normalizeQuality(raw: unknown): { quality: string; grade: number } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const q = raw as ItemLike;
    const quality = str(q.quality) || str(q.品质) || '常见';
    const grade = num(q.grade);
    if (grade !== null) return { quality, grade };
    const known = QUALITY_GRADES.find(([name]) => name === quality);
    return { quality, grade: known ? known[1] : 1 };
  }
  const q = str(raw);
  if (q) {
    const known = QUALITY_GRADES.find(([name]) => name === q);
    return { quality: known ? known[0] : q, grade: known ? known[1] : 1 };
  }
  return { quality: '常见', grade: 1 };
}

function newItemId(): string {
  return `item_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * 补齐一件物品对象。返回 null 表示「连名字都没有，判断不了这是什么」，
 * 交给上层照常拒绝——宁可少写一件，也不要在背包里凭空造一个「未知物品」。
 */
export function repairItemValue(
  raw: unknown,
  itemId?: string | null,
): { value: ItemLike; notes: string[] } | null {
  const notes: string[] = [];

  // 字符串形式（AI 直接丢一个物品名）先包成对象，剩下的交给下面统一补
  let value: ItemLike;
  if (typeof raw === 'string') {
    const name = raw.trim();
    if (!name) return null;
    value = { 名称: name };
    notes.push('字符串→物品对象');
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    value = { ...(raw as ItemLike) };
  } else {
    return null;
  }

  // 1) 名称：名称 / name / 物品名
  const name = str(value.名称) || str(value.name) || str(value.物品名);
  if (!name) return null;
  if (str(value.名称) !== name) {
    value.名称 = name;
    notes.push('名称');
  }

  // 2) 物品ID：优先取已有，其次取 key 里的，最后现发一个
  const id = str(value.物品ID) || str(value.id) || (itemId ? itemId.trim() : '') || newItemId();
  if (str(value.物品ID) !== id) {
    value.物品ID = id;
    notes.push('物品ID');
  }

  // 3) 类型：认「装备/功法/丹药/材料/符篆/其他」，其余按名称推断
  const type = str(value.类型) || str(value.type);
  const legalTypes = ['装备', '功法', '丹药', '材料', '符篆', '其他'];
  if (!legalTypes.includes(type)) {
    value.类型 = guessItemType(name);
    notes.push(`类型=${value.类型}`);
  } else if (str(value.类型) !== type) {
    value.类型 = type;
  }

  // 4) 品质：字符串档位或缺失都归一成 {quality, grade}
  const rawQuality = value.品质 ?? value.quality ?? value.品质等级;
  const quality = normalizeQuality(rawQuality);
  const curQuality = value.品质;
  const needQualityFix =
    !curQuality ||
    typeof curQuality === 'string' ||
    (typeof curQuality === 'object' &&
      (!str((curQuality as ItemLike).quality) || num((curQuality as ItemLike).grade) === null));
  if (needQualityFix) {
    value.品质 = quality;
    notes.push('品质');
  }

  // 5) 数量：字符串数字也收（"1" 留在存档里会被校验判成「数量类型错误」，整条又不落库）
  const qty = num(value.数量) ?? num(value.count);
  const finalQty = qty !== null && qty > 0 ? qty : 1;
  if (typeof value.数量 !== 'number' || value.数量 !== finalQty) {
    value.数量 = finalQty;
    notes.push(`数量=${finalQty}`);
  }

  // 6) 描述：没有就用名称凑一句，空描述会让背包详情页一片白
  const desc = str(value.描述) || str(value.desc) || str(value.description);
  if (!desc) {
    value.描述 = `一件${name}。`;
    notes.push('描述');
  } else if (str(value.描述) !== desc) {
    value.描述 = desc;
  }

  return { value, notes };
}

/** 就地把一条物品指令的 value 补全；返回补了哪些字段（供日志） */
export function repairItemCommand(command: unknown): string[] {
  if (!command || typeof command !== 'object') return [];
  const cmd = command as { action?: unknown; key?: unknown; value?: unknown };
  if (cmd.action !== 'set' && cmd.action !== 'push') return [];

  const path = parseItemPath(cmd.key);
  if (!path) return [];
  // 根路径一律交给 convertNpcInventoryRootCommand（玩家根路径另有旧逻辑处理）
  if (!path.itemId) return [];

  const fixed = repairItemValue(cmd.value, path.itemId);
  if (!fixed) return [];
  cmd.value = fixed.value;
  return fixed.notes;
}

/** 「{物品ID: Item}」形式的整本行囊（没有 名称/物品ID 这类单件字段，值又全是对象） */
export function isItemDict(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const dict = value as ItemLike;
  if (str(dict.名称) || str(dict.name) || str(dict.物品ID) || str(dict.类型) || str(dict.描述)) return false;
  const values = Object.values(dict);
  return values.length > 0 && values.every((v) => v && typeof v === 'object' && !Array.isArray(v));
}

/**
 * NPC 行囊的根节点写入（set `社交.关系.X.背包.物品` 或 push 到它）转成单件 set。
 * 返回 null 表示这条指令不归这里管。
 */
export function convertNpcInventoryRootCommand(
  command: unknown,
): Array<{ action: string; key: string; value: unknown }> | null {
  if (!command || typeof command !== 'object') return null;
  const cmd = command as { action?: unknown; key?: unknown; value?: unknown };
  if (cmd.action !== 'set' && cmd.action !== 'push') return null;

  const path = parseItemPath(cmd.key);
  if (!path || path.itemId) return null;
  if (!path.owner.startsWith('社交.关系.')) return null;

  const raw = cmd.value;
  const candidates: unknown[] = Array.isArray(raw) ? raw : [raw];

  const out: Array<{ action: string; key: string; value: unknown }> = [];
  for (const candidate of candidates) {
    if (isItemDict(candidate)) {
      for (const [id, item] of Object.entries(candidate)) {
        const fixed = repairItemValue(item, id);
        if (!fixed) continue;
        out.push({ action: 'set', key: `${path.owner}.背包.物品.${fixed.value.物品ID}`, value: fixed.value });
      }
      continue;
    }
    const fixed = repairItemValue(candidate, null);
    if (!fixed) continue;
    out.push({ action: 'set', key: `${path.owner}.背包.物品.${fixed.value.物品ID}`, value: fixed.value });
  }

  return out.length > 0 ? out : null;
}
