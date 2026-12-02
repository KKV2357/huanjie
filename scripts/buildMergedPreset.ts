/**
 * 生成「浪潮·完整版（缝合文风与禁词）」预设 JSON。
 *
 * ⚠️ 与前一代（浪潮·缝合版-文风与禁词.json）的关键差别：
 *
 * 上一代只搬了「enabled && importable」的 33 条散装规则，
 * 把噪声锚点 / 变量初始化 / 思维链与正文当成「ST 专用机制」排除掉了。
 * 那三条恰恰是破甲骨架：
 *   · 🎲 噪声锚点   1350 处 {{random}}，渲染后约 1500 字无意义字符，稀释注意力
 *   · 🧬 变量初始化  复位 118 个变量并写入当前档位取值（本身不输出正文）
 *   · 🔮 思维链与正文 118 处 {{getvar}}，把档位拼成 <output_contract> 输出契约
 * 少了它们，剩下的只是一堆没人引用的规则，语气再凶也不成结构 —— 所以原版能破甲，
 * 上一代不能。
 *
 * 这一代按 ST 的 prompt_order 原序整包搬运，靠 presetMacros 在运行时求值，
 * 另外把其他预设的文风档位、禁词表缝进来，尽量走原版自带的槽位
 * （wave_rule_custom_ban），而不是另造新变量。
 */
import fs from 'fs';
import { parseStPreset, type StPresetEntry } from '../src/services/prompts/stPresetImport';

/** 预设 JSON 所在目录：默认读当前目录下的 presets/，可用环境变量 PRESET_DIR 覆盖 */
const DL = process.env.PRESET_DIR ?? './presets/';

/** 读 ST 预设，取 prompts 数组 */
function readPrompts(file: string): Array<{ name: string; content: string }> {
  const j = JSON.parse(fs.readFileSync(DL + file, 'utf8'));
  const root = Array.isArray(j) ? j[0] : j;
  return (root.prompts || []).map((p: any) => ({ name: String(p.name || ''), content: String(p.content || '') }));
}

/** 造一条新条目（含宏的保留原文，交给运行时渲染） */
function mk(identifier: string, name: string, content: string, enabled: boolean): StPresetEntry {
  const body = content.trim();
  return {
    identifier,
    name,
    role: 'system',
    content: body,
    enabled,
    importable: true,
    unknownMacros: [],
    macrosReplaced: [],
    rawContent: body,
    chars: body.length,
  };
}

// ── 1. 底包：浪潮原版全部可导入条目，保持 prompt_order 顺序 ──
const waveRaw = JSON.parse(fs.readFileSync(DL + '浪潮预设-1109-Amour.json', 'utf8'));
const parsed = parseStPreset(waveRaw);
if (!parsed.ok) throw new Error('浪潮解析失败：' + parsed.message);

// 只丢「ST 注入点 / 空分隔条」——它们在酒馆里靠角色卡与宿主生成内容，搬过来是空的。
// 凡是带真实正文的条目一律保留，包括之前被误判的噪声锚点 / 变量初始化 / 总装图。
const base = parsed.entries.filter((e) => e.importable && (e.rawContent ?? e.content).trim());

const findIdx = (namePrefix: string): number =>
  base.findIndex((e) => e.name.trim().startsWith(namePrefix));

// ── 2. 文风档位：从 Izumi / Meowssiah 缝入（默认关闭，单选） ──
const izumi = readPrompts('Izumi 1029.json');
const meow = readPrompts('【Gemini 3.8 Flash _ Gemini 4 Argon】【小猫之神】Meowssiah 2.0.0（本地自定义）.json');

const STYLE_PICKS: Array<[typeof izumi, number, string]> = [
  [izumi, 74, '文风档位·网文爽写（Izumi）'],
  [izumi, 63, '文风档位·日轻小说（Izumi）'],
  [izumi, 201, '文风档位·武侠·金庸（Izumi）'],
  [izumi, 202, '文风档位·武侠·古龙（Izumi）'],
  [izumi, 203, '文风档位·日式物哀·川端康成（Izumi）'],
  [izumi, 205, '文风档位·忧郁美好·麻枝准（Izumi）'],
  [izumi, 209, '文风档位·战斗·镰池和马（Izumi）'],
  [izumi, 84, '文风档位·意识流（Izumi）'],
  [izumi, 88, '文风档位·舞台剧（Izumi）'],
  [izumi, 103, '文风档位·广播剧纯对话（Izumi）'],
  [izumi, 85, '文风档位·电竞解说·节奏大师（Izumi）'],
  [izumi, 68, '文风档位·质感写作（Izumi·黛岚）'],
  [meow, 41, '文风档位·五感细描（Meowssiah）'],
  [meow, 40, '文风档位·S喵特调（Meowssiah）'],
];

const styleEntries: StPresetEntry[] = [];
for (const [pool, idx, title] of STYLE_PICKS) {
  const it = pool[idx];
  if (!it || !it.content.trim()) {
    console.warn('跳过空条目:', title, idx);
    continue;
  }
  styleEntries.push(mk('merged_style_' + idx + '_' + styleEntries.length, title, it.content, false));
}

// ── 3. 禁词层：走原版自带槽位 wave_rule_custom_ban，由总装图「六 交稿检查」回填 ──
// 这一段不另造变量，也不自己输出正文（宏引擎看到同名 getvar 会静默 setvar），
// 所以最终只会在总装图里出现一次。
const BAN_MERGED = `{{// 缝合自 Izumi 1029 的「禁词表NSFW配件」与「实验禁词表」；与「剪除陈套」并用，不互相替代。}}
{{setvar::wave_rule_custom_ban::<private_word_ban>
补充避词与禁用句式：高亢、尖叫、狂热、凄厉、惨叫、肉刃、甬道、弓起、溺水、浮木、一丝、手指泛白、嘴角弧度、Master。

补充禁套：
一、不拿动物写人。小兽、像被踩了尾巴、像受惊的鹿、像被掐住后颈的猫，这一整类比喻都不写；拿人来比动物同样不写。
二、不用「要是……就……」在对白里施压或威胁。条件与后果交给实际动作和已经发生的事实。
三、不用「听懂了」当作回应。对方说完，用动作、岔开的话、沉默的具体表现来接。
四、不写「并不存在的××」这类虚构对象来凑动作。眼前有什么就写什么。
五、不把角色称作 Master 或同类主从称谓，除非这个世界本身就有这层关系，且是角色自愿的称呼。
六、转折节制。一段里不连续用「然而、可是、却、而」推进；要转向就让事件本身转，不靠连词提醒。
七、计数词不越写越多。正文不排「一、二、三、四」，也不让每一段都长成同样的长度。

改写时守住事实与程度：把词换掉不算完成，整层惯用写法要一起删掉。换同义词、谐音、拆字、倒装绕回来，仍算违规。
边界：只约束本轮新写的叙述与对白；资料原文、字段名、玩家要求原样保留的引用不动。正文不附避词清单，也不写检查过程。
</private_word_ban>}}`;

const BAN_CUSTOM = `【禁词表 · 我的补充】
以下是我自己不想再看到的词和句式，与上面几份避词表一起生效：
（在这里往下写，一行一个或用顿号分隔；留空时本条不生效）

只约束本轮新写的叙述与对白，不靠谐音、拆字、近义替换复刻同一套写法；既有资料与原样保留的引用不改。不输出这份清单，也不写检查过程。`;

const banEntries: StPresetEntry[] = [
  mk('merged_ban_merged', '禁词表·缝合补充', BAN_MERGED, true),
  mk('merged_ban_custom', '禁词表·我的补充', BAN_CUSTOM, false),
];

// ── 4. 使用说明：只给玩家看，默认不注入 ──
const GUIDE = `【文风档位怎么用】
「文风档位」是单选：同一时间只开一个，换了新的就把旧的关掉。同时开两个，模型会收到两套互相打架的笔调要求。
原版自带的自适应、日系轻小说、日系西幻、中式校园、古白话、仙侠网文、都市、自定笔调，与这里缝进来的 Izumi / Meowssiah 档位是同一类东西，加起来只能开一个。
「修辞」「禁词」两层可以叠加，不冲突：文风管笔调，修辞管写法，禁词管不能用的词与句式。

【禁词表怎么用】
「禁词表·缝合补充」已默认开启，它走的是原版自带的 wave_rule_custom_ban 槽位，会出现在总装图的「六 交稿检查」里。
「禁词表·我的补充」默认关闭，把自己的避词写进那段文字后，打开本条即可生效。

【关于称呼】
部分文风档位里会出现「小此」「Master」「小猫之神」这类称呼，那是原作者对助手的叫法，照它给的写法办就行，不必模仿这些称呼，也别写进正文。`;

// ── 5. 组装：按浪潮原序，在对应分区插进去 ──
const atStyle = findIdx('自适应');
const atSeam = findIdx('自定义缝合处');

const entries: StPresetEntry[] = [];
base.forEach((e, i) => {
  entries.push(e);
  if (i === atStyle) entries.push(...styleEntries);
  if (i === atSeam) entries.push(...banEntries);
});
entries.push(mk('merged_guide', '文风档位·使用说明（只给自己看，默认不注入）', GUIDE, false));

const out = {
  schema: 'huanjie.st-preset',
  version: 1,
  name: '浪潮·完整版（含破甲骨架 + 文风与禁词）',
  importedAt: new Date().toISOString(),
  entries,
};

const file = DL + '浪潮·完整版-破甲骨架+文风禁词.json';
fs.writeFileSync(file, JSON.stringify(out, null, 2), 'utf8');

const on = entries.filter((e) => e.enabled && e.importable);
const onRaw = on.reduce((a, e) => a + (e.rawContent ?? e.content).length, 0);
console.log('条目总数:', entries.length, '（其中默认启用', on.length, '条）');
console.log('  浪潮底包（可导入条目）:', base.length, '→ 默认启用', base.filter((e) => e.enabled).length);
console.log('  缝合文风档位:', styleEntries.length);
console.log('  禁词层:', banEntries.length);
console.log('  插入位点: 自适应@' + atStyle, '自定义缝合处@' + atSeam);
console.log('默认启用的原文合计字数:', onRaw, '（含宏原文，渲染后远小于此）');
console.log('文件:', file, (fs.statSync(file).size / 1024).toFixed(1) + 'KB');
