/**
 * 记忆「第一人称 → 第三人称」改写（**手动工具，不在任何自动流程里跑**）
 *
 * 2026-11-26 起：记忆的人称由**提示词在写入时**就定好（见
 * `prompts/definitions/dataDefinitions.ts` 的 [NPC记忆人称]，以及
 * `coreRules` / `defaultPrompts` 里的 push 说明）——写进去的就是第三人称，
 * 不再靠事后改写。所以本文件已经从读档链路（dataRepair / characterStore）和
 * 回合落库链路（AIBidirectionalSystem）里摘掉了，只作为「搬老档 / 手工修一遍」
 * 的备用工具留着（scripts/test-memory-person.mjs 仍在验证它）。
 *
 * 它解决的问题：
 *   旧版的记忆条目一律用「我」写（NPC 自己的视角）。这种写法塞进提示词时，
 *   模型很容易把 NPC 的「我」和玩家的「我」搞混，尤其是同一次回合里既注入
 *   NPC 记忆、又要求模型用第三人称写正文的时候。改成第三人称（用 NPC 名字指代
 *   自己、玩家名字指代玩家），语义上不会串，模型也不用再猜「这个我是谁」。
 *
 * 为什么是规则改写而不是调模型：
 *   老存档一读就有几十上百条记忆，每条都发一次请求既慢又贵，还会因为上游
 *   抽风改到一半停下。规则改写是纯本地、确定性的：同样的输入永远同样的输出。
 *
 * 几条刻意保留的约束：
 *   · 引号里的对话原样保留 —— 「我说：你走吧」是台词，改掉就不是那个人说的话了
 *   · 【时间 · 地点】前缀不动 —— 那是最外层元信息，改它没有意义
 *   · 复合词里的「我/你」不动（自我、忘我、无我、敌我、迷你），否则会造出
 *     「自苏晚」「迷玩家」这种坏词
 *   · 幂等：改完的文本里不再有第一人称，重复跑不会二次破坏
 */

export interface ThirdPersonNames {
  /** 记忆的主人（NPC 自己），用来替换「我」 */
  名字: string;
  /** 玩家名，用来替换「你」；缺省时退化为「对方」 */
  玩家名?: string;
  /** 同一段里第二次及其后提到自己时的代词，默认「他」 */
  他称?: '他' | '她';
  /** 玩家本名的各类称呼（陆哥 / 陆师兄 / 清羽哥…）；不传则按玩家名自动推导 */
  玩家别名?: string[];
}

/** 常见复姓：用来把「欧阳明」拆成 姓=欧阳 / 名=明 */
const COMPOUND_SURNAMES = [
  '欧阳', '司马', '上官', '诸葛', '东方', '皇甫', '尉迟', '公孙', '慕容', '长孙',
  '宇文', '司徒', '司空', '南宫', '夏侯', '闻人', '赫连', '澹台', '宗政', '濮阳',
  '淳于', '太叔', '申屠', '仲孙', '钟离', '鲜于', '闾丘', '司寇', '端木', '巫马',
];

/** 跟在姓/名后面的称呼：陆哥、陆师兄、陆老板、清羽哥… */
const ADDRESS_SUFFIXES = [
  '师兄', '师姐', '道友', '前辈', '大人', '公子', '姑娘', '小姐', '先生', '女士',
  '老板', '掌柜', '同学', '老师', '少爷', '大侠', '哥', '姐', '兄', '弟',
];

/**
 * 从玩家本名推导出别人对他的称呼。
 *
 * 记忆是客观档案，写「陆哥」读者（和模型）还得反查这是谁；统一写本名最省事。
 * 这里只推最常见的「姓+称呼」「名+哥/姐」两类，推不出来的自然不会被替换。
 */
export function buildPlayerAliases(playerName: string): string[] {
  const name = String(playerName ?? '').trim();
  if (!name) return [];
  const compound = COMPOUND_SURNAMES.find((s) => name.startsWith(s) && name.length > s.length);
  const 姓 = compound ?? name.slice(0, 1);
  const 名 = name.slice(姓.length);
  const aliases: string[] = [];
  for (const suffix of ADDRESS_SUFFIXES) aliases.push(`${姓}${suffix}`);
  if (名.length >= 1 && 名.length <= 2) {
    for (const suffix of ['哥', '姐', '兄', '弟']) aliases.push(`${名}${suffix}`);
  }
  return aliases.filter((a) => a !== name);
}

/** 成对引号：左括号 → 右括号 */
const QUOTE_PAIRS: Record<string, string> = {
    '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'",
};

/** 拆出【…】前缀，前缀里的人称一律不动 */
function splitMetaPrefix(text: string): { prefix: string; body: string } {
  const m = text.match(/^\s*(【[^】]*】)(.*)$/s);
  if (!m) return { prefix: '', body: text };
  return { prefix: m[1], body: m[2] };
}

/**
 * 把引号外的片段交给 map 处理，引号内（含引号本身）原样拷过去。
 *
 * 找不到闭合引号的，当普通字符处理（继续往后扫）——中文正文里常有落单的
 * 引号或撇号，不能因为一个坏引号就把后半句吞掉，更不能在这里死循环。
 */
function mapOutsideQuotes(text: string, map: (plain: string) => string): string {
  let out = '';
  let plainStart = 0;
  let i = 0;
  while (i < text.length) {
    const close = QUOTE_PAIRS[text[i]];
    if (!close) { i += 1; continue; }
    const end = text.indexOf(close, i + 1);
    if (end <= i) { i += 1; continue; }
    out += map(text.slice(plainStart, i));
    out += text.slice(i, end + 1);
    i = end + 1;
    plainStart = i;
  }
  out += map(text.slice(plainStart));
  return out;
}

/**
 * 需要补「的」的短名词：中文里「我爸 / 我手机 / 我家」都不带「的」，
 * 直接把名字拼上去会造出「苏晚爸」「苏晚手机」这种词。
 *
 * 只收不会和动词混淆的：心、眼、头 这类（心想、眼熟、头也不回）一律不收，
 * 否则「我心想」会被改成「苏晚的心想」。
 */
const POSSESS_HEAD = [
  '爸', '妈', '哥', '姐', '弟', '妹', '家', '父', '母', '爷', '奶', '叔', '婶', '伯', '姑', '舅', '兄', '嫂', '妻', '夫',
  '手机', '房间', '屋子', '行李', '衣服', '声音', '手', '脚', '脸',
];

/**
 * 单段普通文本的人称替换（不含引号、不含前缀）。
 *
 * @param state 跨片段共享的「名字是否已经露过面」，同一段记忆里名字只出现一次，
 *              后面再提到自己就用「他/她」——否则一条记忆里名字会重复五六次，读起来像通稿。
 */
function rewritePlain(plain: string, names: ThirdPersonNames, state: { nameUsed: boolean }): string {
  const 名字 = names.名字.trim() || '此人';
  const 玩家 = (names.玩家名 ?? '').trim() || '对方';
  const 他称 = names.他称 === '她' ? '她' : '他';

  // 称呼归一：记忆是客观档案，「陆哥」「陆师兄」这类叫法读者还得反查是谁，统一写本名。
  // 别名按长度倒序替换，免得「陆师兄」先被「陆兄」截断。
  let out = plain;
  const 别名 = (names.玩家别名 ?? buildPlayerAliases(names.玩家名 ?? ''))
    .filter((a) => a && a.trim())
    .sort((a, b) => b.length - a.length);
  if (别名.length && (names.玩家名 ?? '').trim()) {
    const pattern = 别名.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    out = out.replace(new RegExp(pattern, 'g'), 玩家);
  }

  // 复数先把投名状交掉：出现名字就算露过面了
  out = out
    .replace(/我们/g, () => { state.nameUsed = true; return `${名字}等人`; })
    .replace(/咱们/g, () => { state.nameUsed = true; return `${名字}等人`; })
    .replace(/你们/g, `${玩家}等人`);

  // 「我爸 / 我家 / 我手机」这类：补一个「的」，别造出「苏晚爸」这种词
  out = out.replace(
    new RegExp(`我(?=(?:${POSSESS_HEAD.join('|')}))`, 'g'),
    () => { state.nameUsed = true; return `${名字}的`; },
  );

  // 剩下的单数「我」：第一次用名字，后面用他/她
  out = out.replace(/(?<![自忘无敌])我(?!们)/g, () => {
    if (state.nameUsed) return 他称;
    state.nameUsed = true;
    return 名字;
  });

  // 「你」一律换成玩家名（多半是同局玩家），复合词里的不动
  out = out.replace(/(?<!迷)你(?!们)/g, 玩家);
  return out;
}

/**
 * 把一条记忆改写成第三人称客观叙述。
 * 已经是第三人称的文本会原样返回（幂等）。
 */
export function rewriteMemoryToThirdPerson(text: string, names: ThirdPersonNames): string {
  const raw = String(text ?? '');
  if (!raw.trim()) return raw;
  // 没有任何第一、第二人称，直接放行（绝大多数已是第三人称的条目走这条）
  const { prefix, body } = splitMetaPrefix(raw);
  if (!/我|你|咱/.test(body)) return raw;
  // 名字首次露面的状态按「一条记忆」算：跨分号、跨引号都算同一条
  const state = { nameUsed: false };
  return prefix + mapOutsideQuotes(body, (plain) => rewritePlain(plain, names, state));
}

/**
 * 就地改写一个 NPC 的记忆与记忆总结。
 *
 * @returns 被改动的条数（0 表示整份档案都已经是第三人称）
 */
export function rewriteNpcMemoriesToThirdPerson(npc: any, names: ThirdPersonNames): number {
  if (!npc || typeof npc !== 'object') return 0;
  let changed = 0;

  const rewriteEntry = (entry: unknown): unknown => {
    if (typeof entry === 'string') {
      const next = rewriteMemoryToThirdPerson(entry, names);
      if (next !== entry) changed += 1;
      return next;
    }
    // 兼容 { 时间, 事件 } / { 时间, 内容 } 的老条目：只改正文，时间前缀不动
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      for (const key of ['事件', '内容'] as const) {
        if (typeof obj[key] === 'string') {
          const next = rewriteMemoryToThirdPerson(obj[key] as string, names);
          if (next !== obj[key]) { obj[key] = next; changed += 1; }
        }
      }
    }
    return entry;
  };

  if (Array.isArray(npc.记忆)) {
    npc.记忆 = npc.记忆.map(rewriteEntry);
  }
  if (Array.isArray(npc.记忆总结)) {
    npc.记忆总结 = npc.记忆总结.map(rewriteEntry);
  } else if (typeof npc.记忆总结 === 'string') {
    npc.记忆总结 = rewriteMemoryToThirdPerson(npc.记忆总结, names);
  }

  return changed;
}

/**
 * 整份存档的 NPC 记忆迁移：读档时跑一遍，老档里「我」写的记忆就地改成第三人称。
 *
 * 只动 `社交.关系.*` 的 记忆 / 记忆总结，玩家自己的记忆体系（短期/中期/长期）不碰。
 * 幂等，重复读档不会二次改写；返回改动的总条数，0 表示这份档已经是第三人称。
 *
 * @param saveData 存档对象（会被就地修改，调用方随后照常塞进 store 即可）
 */
export function migrateSaveNpcMemoriesToThirdPerson(saveData: any): number {
  const 关系 = saveData?.社交?.关系;
  if (!关系 || typeof 关系 !== 'object') return 0;
  const 玩家名 = typeof saveData?.角色?.身份?.名字 === 'string' ? saveData.角色.身份.名字.trim() : '';
  let changed = 0;
  for (const [key, npc] of Object.entries(关系 as Record<string, any>)) {
    if (!npc || typeof npc !== 'object') continue;
    if (key.startsWith('_')) continue;
    const 名字 = String(npc.名字 ?? key).trim() || key;
    if (玩家名 && 名字 === 玩家名) continue;
    changed += rewriteNpcMemoriesToThirdPerson(npc, {
      名字,
      玩家名,
      他称: npc.性别 === '女' ? '她' : '他',
    });
  }
  return changed;
}
