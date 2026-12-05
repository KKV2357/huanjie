/**
 * 回合后「物品确定性审计」。
 *
 * 参考的万象 App 每回合跑一次 `_runPostAudit` → `_repairAfterPostAudit`：
 * 不看模型写了什么指令，而是拿**正文**跟**数据变化**对一遍，对不上就补。
 * 这边一直缺这一层，于是「正文里明写他把风衣披上了，装备栏还是三件粗布」
 * 这类问题只能靠玩家截图反馈。
 *
 * 这里做的是确定性检查，不调模型：
 *   1. 从正文里找「获得类」与「穿戴类」动词（拿到 / 收到 / 换上 / 披上 …）；
 *   2. 取动词后面那截名词短语，再按结尾的物名用字（衣/裙/剑/丹/符…）筛一道；
 *   3. 判定归属：同一句里、动词之前最近的那个 NPC 名字；没有就是玩家；
 *   4. 对账：这一回合该人物的行囊/槽位有没有任何新增。既没新增、行囊里也没有
 *      名字对得上的东西 → 判定为「正文有、数据没有」。
 *
 * 处置由设置决定（设置 → 游戏 → 物品审计）：
 *   - 只记日志：把缺口打到控制台与履历以外的诊断行，不改存档；
 *   - 自动补录（默认）：造一件 `来源: '正文补录'`、`待确认: true` 的物品，
 *     穿戴类动词若槽位空着（或只挂着默认行头）就顺手占上。
 *
 * 保守边界（宁可漏报，不要往背包里灌垃圾）：
 *   - 一句里该人物本回合已有新增物品 → 整句跳过；
 *   - 短语必须 2-12 字、含汉字、以物名用字收尾（或整段在书名号/引号里）；
 *   - 有「没/不/未」否定的跳过；
 *   - 每回合最多补 4 件。
 */

import { canPlaceAt, normalizeSlotKey, slotItemIdOf, slotOfItem } from '@/shared/constants/equipmentSlots';
import { guessItemType } from '@/engine/rules/item/itemCommands';
import { recordItemHistory } from '@/engine/rules/item/itemHistory';

export interface ItemAuditConfig {
  /** 总开关 */
  enabled: boolean;
  /** 发现缺口时是否直接补录（关掉就只记日志） */
  autoRepair: boolean;
}

const SETTINGS_KEY = 'dad_game_settings';

/** 默认开：这正是玩家反复反馈的那类问题；关掉只需在设置里拨一下 */
export function readItemAuditConfig(): ItemAuditConfig {
  const fallback: ItemAuditConfig = { enabled: true, autoRepair: true };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') as Record<string, unknown>;
    return {
      enabled: raw.itemAudit !== false,
      autoRepair: raw.itemAuditAutoRepair !== false,
    };
  } catch {
    return fallback;
  }
}

export type ItemAuditKind = '获得' | '穿戴';

export interface ItemAuditIssue {
  /** '角色' 或 NPC 名字 */
  owner: string;
  kind: ItemAuditKind;
  动词: string;
  短语: string;
  /** 补录出来的物品ID；只记日志时为空 */
  itemId?: string;
  /** 没补录的原因 */
  reason?: string;
}

export interface ItemAuditResult {
  issues: ItemAuditIssue[];
  repaired: number;
}

type AnyRecord = Record<string, any>;

const GIVE_VERBS = [
  '拿到', '得到', '接过', '收下', '收起', '收进', '买下', '买回', '捡起', '捡到', '收到',
  '获得', '递给', '塞给', '送给', '赠予', '取回', '带回', '搬回', '抓起', '拿起',
  '捧起', '抱走', '揣进', '塞进', '装进', '夺过', '抢过',
];

const WEAR_VERBS = ['穿上', '换上', '披上', '戴上', '套上', '系上', '蹬上', '穿好', '裹上'];

/** 物名常用收尾字：不在这个集合里、又没被引号括起来的，一律不当物品 */
const THING_TAIL = /[衣裙裤鞋袜靴袍衫甲氅褂裳装帽冠簪钗饰带巾镯戒指链坠环牌符丹丸散膏药剑刀枪棍杖弓弩箭锤斧戟矛叉钩扇伞琴笛箫钟印旗卷书笔纸墨砚瓶壶盒袋箱包笼绳丝线布革皮玉珠石晶骨角羽镜铃鼎塔盘碗杯盏炉炭薪柴米油盐酱醋茶酒饼糕糖肉鱼蛋菜果核仁花叶根茎芽苗种籽绸缎绒棉麻绢锦袋]/;

const QUOTE_RE = /[「『《“"'`]([^」』》”"'`]{2,14})[」』》”"'`]/g;

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function holdersOf(saveData: unknown): Array<{ key: string; label: string; holder: AnyRecord }> {
  const save = saveData as AnyRecord | null;
  const out: Array<{ key: string; label: string; holder: AnyRecord }> = [];
  if (!save || typeof save !== 'object') return out;
  if (save.角色 && typeof save.角色 === 'object') out.push({ key: '角色', label: '角色', holder: save.角色 as AnyRecord });
  const rel = save.社交?.关系;
  if (rel && typeof rel === 'object') {
    for (const [k, npc] of Object.entries(rel as Record<string, unknown>)) {
      if (!npc || typeof npc !== 'object') continue;
      out.push({ key: `社交.关系.${k}`, label: str((npc as AnyRecord).名字) || k, holder: npc as AnyRecord });
    }
  }
  return out;
}

function bagOf(holder: AnyRecord): Record<string, AnyRecord> {
  const bag = holder.背包?.物品;
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return {};
  const out: Record<string, AnyRecord> = {};
  for (const [k, v] of Object.entries(bag as Record<string, unknown>)) {
    if (v && typeof v === 'object') out[k] = v as AnyRecord;
  }
  return out;
}

function qtyOf(item: AnyRecord): number {
  const n = Number(item?.数量);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** 这一回合该人物到底有没有进新东西（含数量增加） */
function gainedThisTurn(before: Record<string, AnyRecord>, after: Record<string, AnyRecord>): string[] {
  const out: string[] = [];
  for (const [id, item] of Object.entries(after)) {
    if (item.默认填充 === true) continue;
    const prev = before[id];
    if (!prev) out.push(id);
    else if (qtyOf(prev) < qtyOf(item)) out.push(id);
  }
  return out;
}

/** 行囊里有没有名字对得上的东西 */
function hasNamed(bag: Record<string, AnyRecord>, phrase: string): boolean {
  for (const item of Object.values(bag)) {
    if (item.默认填充 === true) continue;
    const name = str(item.名称);
    if (!name) continue;
    if (name === phrase || name.includes(phrase) || phrase.includes(name)) return true;
  }
  return false;
}

/** 动词后面那截名词短语 */
function phraseAfter(sentence: string, from: number): string {
  const rest = sentence.slice(from);
  const cut = rest.split(/[，、；：！？,;:!?」』”"'）)】\]]/)[0] ?? '';
  return normalizePhrase(cut);
}

/** 「把 / 将 + 名词 + 动词」是中文里最常见的语序，物件在动词前面 */
function phraseBefore(sentence: string, verbIndex: number): string {
  const back = sentence.slice(0, verbIndex);
  const baIdx = Math.max(back.lastIndexOf('把'), back.lastIndexOf('将'));
  if (baIdx < 0) return '';
  if (verbIndex - baIdx > 16) return '';
  return normalizePhrase(back.slice(baIdx + 1));
}

/** 掐掉语气词、代词、量词、副词，只留物件名 */
function normalizePhrase(raw: string): string {
  let s = String(raw || '').trim();
  s = s.split(/[，、；：！？,;:!?」』”"'）)】\]]/)[0] ?? s;
  s = s.replace(/^[了着过起得把将给被就便又再]+/, '');
  s = s.replace(/^(?:他|她|它|我|你|们|自己|眼前|手里|桌上|地上|怀中)+/, '');
  s = s.replace(/^[一二三四五六七八九十几两多数几]?\s*[件条双把本个枚张只瓶盒袋包副根支块片套身柄串颗粒门顶座台辆匹副]/, '');
  s = s.replace(/^[这那]/, '');
  s = s.replace(/(?:轻轻|小心|慢慢|随手|赶紧|立刻|急忙|径直|直接|亲手|一把|齐齐|忽然|忽然间)+$/, '');
  s = s.replace(/[的地得]$/, '');
  return s.trim().slice(0, 12);
}

function looksLikeItem(phrase: string): boolean {
  if (!phrase || phrase.length < 2 || phrase.length > 12) return false;
  if (!/[\u4e00-\u9fa5]/.test(phrase)) return false;
  // 只剩动词/代词的不算
  if (/^(?:他|她|它|我|你|们|自己|东西|什么|那些|这些|所有|全部)+$/.test(phrase)) return false;
  return THING_TAIL.test(phrase.slice(-1));
}

function newItemId(): string {
  return `item_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

interface Candidate {
  owner: { key: string; label: string; holder: AnyRecord };
  verb: string;
  kind: ItemAuditKind;
  phrase: string;
}

/** 从正文里抽「谁 · 拿了/穿了 · 什么」 */
export function extractItemClaims(narrative: string, saveData: unknown): Candidate[] {
  const text = String(narrative || '');
  if (!text) return [];
  const holders = holdersOf(saveData);
  const sentences = text.split(/[。！？!?\n\r]+/).filter((s) => s.trim());
  const out: Candidate[] = [];
  const dedupe = new Set<string>();

  for (const sentence of sentences) {
    // 引号里明写的物名，也算候选（动词在句子里就行）
    const quoted: string[] = [];
    for (const m of sentence.matchAll(QUOTE_RE)) {
      const q = (m[1] || '').trim();
      if (q && looksLikeItem(q)) quoted.push(q);
    }

    const verbs: Array<{ verb: string; index: number; kind: ItemAuditKind }> = [];
    for (const verb of WEAR_VERBS) {
      let i = sentence.indexOf(verb);
      while (i >= 0) {
        verbs.push({ verb, index: i, kind: '穿戴' });
        i = sentence.indexOf(verb, i + verb.length);
      }
    }
    for (const verb of GIVE_VERBS) {
      let i = sentence.indexOf(verb);
      while (i >= 0) {
        verbs.push({ verb, index: i, kind: '获得' });
        i = sentence.indexOf(verb, i + verb.length);
      }
    }
    if (!verbs.length) continue;
    verbs.sort((a, b) => a.index - b.index);

    for (const { verb, index, kind } of verbs) {
      const before = sentence.slice(Math.max(0, index - 2), index);
      if (/[没不未别勿]/.test(before)) continue;

      // 归属：动词之前最近的 NPC 名字
      let owner = holders.find((h) => h.key === '角色') ?? null;
      let hit = -1;
      for (const h of holders) {
        if (h.key === '角色') continue;
        const i = sentence.lastIndexOf(h.label, index);
        if (i > hit) {
          hit = i;
          owner = h;
        }
      }
      if (!owner) continue;

      const phrases = new Set<string>();
      const after = phraseAfter(sentence, index + verb.length);
      if (looksLikeItem(after)) phrases.add(after);
      const leading = phraseBefore(sentence, index);
      if (looksLikeItem(leading)) phrases.add(leading);
      for (const q of quoted) phrases.add(q);
      // 同一句里说了多件时只认离动词最近的那一件
      if (phrases.size > 1) {
        const sorted = [...phrases].sort((a, b) => Math.abs(sentence.indexOf(a) - index) - Math.abs(sentence.indexOf(b) - index));
        phrases.clear();
        phrases.add(sorted[0]);
      }

      for (const phrase of phrases) {
        const k = `${owner.label}|${phrase}`;
        if (dedupe.has(k)) continue;
        dedupe.add(k);
        out.push({ owner: { key: owner.key, label: owner.label, holder: owner.holder }, verb, kind, phrase });
      }
    }
  }

  return out;
}

/**
 * 跑一遍审计。会按配置就地补录（`saveData` 是**已应用完指令**的那份，直接改它）。
 */
export function runItemAudit(
  narrative: string,
  saveData: unknown,
  beforeSave: unknown,
  opts: { config?: ItemAuditConfig; timeText?: string; maxRepair?: number } = {},
): ItemAuditResult {
  const cfg = opts.config ?? readItemAuditConfig();
  const issues: ItemAuditIssue[] = [];
  if (!cfg.enabled) return { issues, repaired: 0 };

  const claims = extractItemClaims(narrative, saveData);
  if (!claims.length) return { issues, repaired: 0 };

  const beforeHolders = new Map(holdersOf(beforeSave).map((h) => [h.label, bagOf(h.holder)]));
  const maxRepair = Number.isFinite(opts.maxRepair) ? Number(opts.maxRepair) : 4;
  let repaired = 0;
  /** 本回合自己补出来的东西：不该反过来把后面的缺口挡掉 */
  const repairedIds = new Set<string>();

  for (const claim of claims) {
    const holder = claim.owner.holder;
    const bag = bagOf(holder);
    const beforeBag = beforeHolders.get(claim.owner.label) ?? {};

    if (hasNamed(bag, claim.phrase)) continue;
    // 本回合这位已经有**别的**东西进来了：名字对不上多半是模型换了叫法，别硬补
    if (gainedThisTurn(beforeBag, bag).some((id) => !repairedIds.has(id))) continue;

    if (!cfg.autoRepair) {
      issues.push({ owner: claim.owner.label, kind: claim.kind, 动词: claim.verb, 短语: claim.phrase, reason: '仅记录（自动补录已关闭）' });
      continue;
    }
    if (repaired >= maxRepair) {
      issues.push({ owner: claim.owner.label, kind: claim.kind, 动词: claim.verb, 短语: claim.phrase, reason: `本回合补录已达上限 ${maxRepair} 件` });
      continue;
    }

    if (!holder.背包 || typeof holder.背包 !== 'object') holder.背包 = {};
    if (!holder.背包.物品 || typeof holder.背包.物品 !== 'object') holder.背包.物品 = {};
    const target = holder.背包.物品 as AnyRecord;

    const id = newItemId();
    const name = claim.phrase;
    const item: AnyRecord = {
      物品ID: id,
      名称: name,
      类型: guessItemType(name),
      品质: { quality: '常见', grade: 1 },
      数量: 1,
      描述: `正文里提到、系统按文本补记的${name}。`,
      来源: '正文补录',
      待确认: true,
    };

    // 穿戴类：能推出部位、且那一格空着或只挂着默认行头 → 顺手穿上
    if (claim.kind === '穿戴') {
      const slot = slotOfItem(item);
      if (slot) {
        if (!holder.装备 || typeof holder.装备 !== 'object' || Array.isArray(holder.装备)) holder.装备 = {};
        const slots = holder.装备 as AnyRecord;
        const currentId = slotItemIdOf(slots[slot]);
        const current = currentId ? (target[currentId] as AnyRecord | undefined) : undefined;
        const free = !currentId || current?.默认填充 === true;
        if (free && canPlaceAt(item, slot)) {
          if (currentId && current?.默认填充 === true) delete target[currentId];
          item.装备部位 = slot;
          item.已装备 = true;
          slots[slot] = id;
        }
      }
    }

    target[id] = item;
    repairedIds.add(id);
    recordItemHistory(item, {
      时间: opts.timeText || '',
      事件: '补录',
      说明: `正文：${claim.verb}${claim.phrase}（本回合没有对应指令）`,
      持有者: claim.owner.label === '角色' ? '' : claim.owner.label,
    });
    repaired += 1;
    issues.push({ owner: claim.owner.label, kind: claim.kind, 动词: claim.verb, 短语: claim.phrase, itemId: id });
  }

  return { issues, repaired };
}

/** 一行诊断文案，给控制台与状态页用 */
export function itemAuditSummary(result: ItemAuditResult): string {
  if (!result.issues.length) return '';
  const head = result.repaired
    ? `补录 ${result.repaired} 件`
    : '发现缺口但未补录';
  const lines = result.issues
    .slice(0, 6)
    .map((i) => `${i.owner}·${i.动词}${i.短语}${i.itemId ? `→${i.itemId}` : `（${i.reason || '未补录'}）`}`);
  return `${head}：${lines.join('，')}${result.issues.length > 6 ? '…' : ''}`;
}

/** 槽名归一在这个模块里也用得到，导出给测试断言 */
export { normalizeSlotKey };
