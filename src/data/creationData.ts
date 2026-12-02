// 幻界 by 千夜 | github.com/qianye60 | CC BY-NC-SA 4.0
import type { World, TalentTier, Origin, SpiritRoot, Talent } from '@/types';
import type { WorldGenre } from '@/data/worldGenres';
import {
  ELEMENT_ORDER,
  pointsToSpiritRoot,
  zeroPoints,
  type ElementKey,
  type ElementPoints,
  type SpiritRootGrade,
} from '@/data/spiritRoots';

/** 本地内置世界：只允许 现代 / 古代(武侠) / 修仙(仙侠) 三类 */
const WORLD_GENRE: Record<number, WorldGenre> = {
  1: '修仙',   // 朝天大陆
  2: '现代',   // 地球 · 灵气复苏
  3: '现代',   // 赛博修真
  5: '修仙',   // 洪荒末世
  6: '修仙',   // 星海修仙
  9: '古代',   // 大靖江湖
  10: '古代',  // 烟雨江南
};

// =======================================================================
//                           本地世界数据
// =======================================================================
const LOCAL_WORLD_ROWS: Omit<World, 'source' | 'genre'>[] = [
  {
    id: 1,
    name: '朝天大陆',
    era: '朝天历元年',
    description: '此方世界名为"朝天大陆"，乃是一处天道完整、灵气充沛的上善之地。其核心法则是"万灵竞渡，一步登天"，无论是人、妖、精、怪，皆有缘法踏上修行之路，叩问长生。\n仙凡之别在此界泾渭分明，宛若天渊。凡人寿不过百载，受生老病死之苦，终归一抔黄土；而修士一旦踏入道途，便能吞吐天地灵气，淬炼己身，寿元动辄千载，更有大能者与天地同寿。凡俗王朝更迭，于修士而言不过是弹指一瞬间。在凡人眼中，修士是高悬于九天的仙神，一言可定一国兴衰，一念可引风雨雷霆。然而，这种力量并非毫无代价。\n此界奉行"大道争锋"的铁则，天道予万物机缘，却也降下无尽凶险。灵脉宝地、神功秘法、天材地宝，皆是有缘者居之，而"缘"字背后，往往是血与火的洗礼。修士之间，为求道途精进，争斗乃是常态。同门可能反目，挚友亦会背叛，杀人夺宝、斩草除根之事屡见不鲜。修士可以守一方，也可以做魔头，只看实力够不够。自由的代价是危险无处不在：一步踏错，便是万劫不复，身死道消。\n然天道亦有制衡，修士若无故以大法力干涉凡俗王朝更迭、屠戮凡人，便会与此方天地结下因果。虽无业报加身，却会在日后冲击更高境界、渡劫飞升之时，引来更强大的天劫，平添无数变数。故而多数修士选择在山门清修，或于红尘历练，以求勘破心障，证得大道。修仙百艺——炼丹、炼器、符箓、阵法，在此界发展到了极致，修仙百艺——炼丹、炼器、符箓、阵法，在此界都做到了极致。',
  },
  {
    id: 2,
    name: '地球',
    era: '灵气复苏元年',
    description: '在2026年的一天，地球经历了一场前所未有的灵气复苏。曾经只存在于神话传说中的"灵气"，如潮水般涌入现代世界。科学无法解释的异象频频发生：城市上空出现极光般的能量波动，深山老林涌现出神秘的灵脉，普通动植物开始变异进化。\n在这个巨变的时代，主角是极少数能感知并吸收灵气的"觉醒者"。当全世界还在用科学仪器研究这股神秘能量时，觉醒者已能将其炼化入体，走上修真之路。现代化的都市、便捷的网络、发达的科技，与古老的修炼体系碰撞，产生了奇妙的化学反应。\n政府成立了"超自然事务管理局"，各国争相研究灵气应用技术，跨国企业试图将灵气商业化，而古老宗门的后裔们也纷纷出世。在这个灵气与科技并存的时代，修行者将在钢铁森林中独自摸索，探索"科学修真"的奥秘。人类的寿命依然有限，普通人对觉醒者既敬畏又恐惧，觉醒者必须在两个世界之间找到自己的道路。',
  },
  {
    id: 3,
    name: '赛博修真',
    era: '新纪元2156',
    description: '2156年，人类文明已经踏入星际时代。在赛博朋克的霓虹都市中，义体改造、神经接驳、意识上传已成为常态。然而，一次深空探索意外发现了"灵能水晶"——一种能够增强人类精神力的神秘矿石，彻底改变了世界。\n故事的主角是一名边缘跑者，在接触灵能水晶后觉醒了修炼天赋。与传统修真不同，这个时代的修行依托于"义体灵修"体系：将灵能与赛博义体结合，数据流就是灵气，神经网络就是经脉，意识核心就是丹田。修行者可以通过黑客手段"盗取"企业的修炼数据，可以在虚拟现实中进行"数据闭关"，也可以用纳米机器人构建"机械金丹"。\n巨型企业垄断了灵能资源，赛博修士们为了突破境界不得不接受危险任务。城市下层贫民窟中有人在破旧的胶囊旅馆里修炼，上层则是企业供养的"数据仙人"享受着无尽资源。霓虹底下，义体横行，修士靠代码和灵能自己往上爬。',
  },
  {
    id: 5,
    name: '洪荒末世',
    era: '末法时代第三千纪',
    description: '灵气枯竭已三千年。远古时期，神魔横行，大能者手掌星辰、脚踏虚空。然而，随着一场席卷整个大陆的"天道浩劫"，灵气逐渐枯竭，曾经无敌的修真体系已经支离破碎。如今的世界，已是末法时代的第三千年。\n主角生于这个衰败的时代，灵脉枯竭、天材地宝近乎绝迹。曾经辉煌的仙门大多已成废墟，唯有少数传承尚存，苟延残喘。修行之路艰难无比，练气都需要数十年苦功。也正因如此，这里没有捷径、没有外丹，只剩最朴素的苦修和磨砺。\n末法时代的残酷在于，每一次突破都可能是生死劫。资源稀缺，强者为了一株灵草可以血洗一座城。时间在这里变得更加沉重，修士闭关数十年醒来，可能发现整个宗门已经覆灭。能活下来的都是能忍的，道心比境界更要紧。',
  },
  {
    id: 6,
    name: '星海修仙',
    era: '星际大航海时代',
    description: '修真文明已经突破了星球的束缚，踏入无垠星海。数万年前，第一批渡劫期大能飞升失败，却意外发现了宇宙深处的无数修真星球，开启了星际大航海时代。\n在这个宇宙中，每颗星球都有独特的修真体系和力量源泉。有的星球灵气浓郁如海，有的星球则孕育着特殊的"星辰之力"。修士们驾驭飞舟穿梭星海，探索遗迹，争夺资源。星际势力林立，古老的修真宗门演变成跨星系的修真帝国。\n这里的时间跨度更加恐怖。炼虚期修士闭关百年，可能醒来时已经跨越了数光年。星际航行动辄数十年，修士们在飞舟中修炼、突破、衰老。有人耗尽千年寿元，也无法到达传说中的"道源星"。星海茫茫，航程以十年计，最无情的是时间。',
  },
  {
    id: 9,
    name: '大靖江湖',
    era: '靖历三十七年',
    description: '大靖立国百二十年，朝堂党争不断，边关烽火时起，庙堂之外另有一片江湖。武林门户林立，名山各据一方；镖局、漕帮、盐帮把持水路商道，一纸江湖令能调动半个江湖的人情。\n此界并无飞天遁地的仙术，武功的极限是内力、招式与一身胆气：上者可于万军之中取将首级，下者不过强身健骨。朝廷设「缉事司」监察武林，江湖人却自有江湖规矩，恩怨情仇往往比律法更先一步抵达。神兵谱、失传的内功心法、半张残缺的拳谱，每一样现世都会掀起一场血雨。\n故事将从一间小客栈、一趟镖，或一柄尚未开刃的刀开始，在这片既讲拳头也讲信义的天地里，走出一个名号。',
  },
  {
    id: 10,
    name: '烟雨江南',
    era: '景佑三年',
    description: '江南水路纵横，画舫与乌篷船共泊一处，丝竹声里藏着消息与买卖。此界重文亦重武：科举取士、书院讲学是明面上的路，暗地里则有世家豢养的死士、隐于市井的剑客、走街串巷的郎中与说书人。\n没有仙家法术，只有师承、内功、暗器、毒与解毒，以及一张能通到县衙或漕帮的人情网。一趟送出去的镖、一桩陈年旧案、一本残破的秘籍，都可能把小城里的平静撕开。雨落时最宜赶路，也最宜杀人；行走其间，须在这片温软水汽之下，辨清谁递来的是酒，谁递来的是刀。',
  },
];

/** 内置世界统一带世界观分类；魔法 / 诡异两类默认世界已整块移除 */
export const LOCAL_WORLDS: Omit<World, 'source'>[] = LOCAL_WORLD_ROWS.map(row => ({
  ...row,
  genre: WORLD_GENRE[row.id] ?? '修仙',
}));

// =======================================================================
//                           本地天资数据
// =======================================================================
export const LOCAL_TALENT_TIERS: Omit<TalentTier, 'source'>[] = [
  { id: 1, name: '废柴', description: '资质平平，毫无出奇之处，仙路渺茫。虽有向道之心，奈何天赋所限，每一步都需付出常人百倍的努力。', total_points: 10, rarity: 1, color: '#718096' },
  { id: 2, name: '凡人', description: '芸芸众生中的一员，不好不坏，有缘可入幻界。若有大机缘，亦可成就一番事业。', total_points: 20, rarity: 2, color: '#E2E8F0' },
  { id: 3, name: '俊杰', description: '百里挑一的人才，略有不凡，在宗门中可为内门弟子。悟性尚可，勤勉修行有望窥得大道门径。', total_points: 35, rarity: 3, color: '#63B3ED' },
  { id: 4, name: '天骄', description: '千年难遇的奇才，注定耀眼，是宗门未来的希望。天资聪颖，修行速度远超常人，往往能越阶而战。', total_points: 50, rarity: 4, color: '#9F7AEA' },
  { id: 5, name: '妖孽', description: '万古无一的怪物，逆天而行，可与上古神魔比肩。打破常理的存在，天道似乎都对其格外宽容或格外严苛。', total_points: 70, rarity: 5, color: '#F6E05E' },
  { id: 6, name: '谪仙转世', description: '仙人转世，天生道胎，记忆蒙尘但灵性不昧，修行一日千里。自带仙气，凡尘俗世的法则难以束缚。', total_points: 85, rarity: 6, color: '#F56565' },
  { id: 7, name: '大道之子', description: '大道化身，天生与道相合，万法皆通，是此纪元的应劫之人。气运极盛，走到哪里都容易撞见别人求也求不到的机缘。', total_points: 100, rarity: 7, color: '#ED8936' },
];

// =======================================================================
//                           本地出身数据
// =======================================================================
export const LOCAL_ORIGINS: Omit<Origin, 'source'>[] = [
  { id: 1, name: '山野遗孤', description: '爹娘进山没再回来，一个人在林子边上过活，知道哪些果子能吃、哪种动静该躲。', talent_cost: 0, attribute_modifiers: { physique: 1 }, rarity: 3 },
  { id: 2, name: '书香门第', description: '家里三代做官，从小被按着读书，考据与写状纸都拿得出手。', talent_cost: 2, attribute_modifiers: { comprehension: 2 }, rarity: 3 },
  { id: 3, name: '商贾之子', description: '在铺子里长大，会看人下菜碟，砍价从不吃亏。', talent_cost: 2, attribute_modifiers: { charm: 2 }, rarity: 3 },
  { id: 4, name: '将门之后', description: '父亲战死后顶了军籍，在营里识字练刀，听见鼓声就知道该往哪站。', talent_cost: 3, attribute_modifiers: { temperament: 2, physique: 1 }, rarity: 3 },
  { id: 5, name: '散修传人', description: '跟着一个不肯入宗门的师父走了十几年，学到的大多是能保命的野路子。', talent_cost: 4, attribute_modifiers: { comprehension: 1, temperament: 1 }, rarity: 4 },
  { id: 6, name: '魔道卧底', description: '明面上是名门弟子，暗里替人递消息，说一句话前先想三遍。', talent_cost: 1, attribute_modifiers: { temperament: 3 }, rarity: 4 },
  { id: 7, name: '重生者', description: '带着上一世的记忆回来，知道哪条路会死人，也知道哪样东西几年后会涨价。', talent_cost: 5, attribute_modifiers: { comprehension: 2, fortune: 1 }, rarity: 5 },
  { id: 8, name: '仙人后裔', description: '祖上出过仙人，家里供着半截断剑，他从小吐纳就比同辈顺。', talent_cost: 6, attribute_modifiers: { spirituality: 2, vitality: 1 }, rarity: 5 },
  { id: 9, name: '夺舍老怪', description: '这具身子原是别人的，如今换了个老魂，连走路都在学着不露破绽。', talent_cost: 7, attribute_modifiers: { comprehension: 3, temperament: -1 }, rarity: 5 },
  { id: 10, name: '山神庙祝', description: '在山神庙长大，替人上香、扫灰，夜里听过不少不该有的声音。', talent_cost: 2, attribute_modifiers: { spirituality: 2 }, rarity: 3 },
  { id: 11, name: '渔家少年', description: '在水上长大，撑篙下网都熟，风一起就知道该收不该收。', talent_cost: 1, attribute_modifiers: { physique: 2 }, rarity: 2 },
  { id: 12, name: '王朝皇子', description: '宫里长大，规矩学得比谁都好，只是没见过江湖上的人怎么活。', talent_cost: 3, attribute_modifiers: { charm: 2, temperament: 1 }, rarity: 4 },
  { id: 13, name: '药童出身', description: '在丹房打杂几年，闻味辨药，火候差一点他先闻得出来。', talent_cost: 2, attribute_modifiers: { spirituality: 1, comprehension: 1 }, rarity: 3 },
  { id: 14, name: '阵法学徒', description: '跟着阵法先生画了几年纹路，站在空地上也总觉得哪里不对。', talent_cost: 3, attribute_modifiers: { comprehension: 2, spirituality: 1 }, rarity: 4 },
  { id: 15, name: '猎妖世家', description: '家里世代替人除妖，他从小就认妖气，鼻子比眼睛准。', talent_cost: 4, attribute_modifiers: { physique: 2, temperament: 1 }, rarity: 4 },
  { id: 16, name: '流浪乞丐', description: '在城里讨了几年饭，哪条巷子能睡、哪家狗凶，全记着。', talent_cost: -1, attribute_modifiers: { temperament: 2, fortune: -1 }, rarity: 2 },
  { id: 17, name: '矿奴余生', description: '在矿洞里挖了几年，背得动石头，耳朵却不太灵了。', talent_cost: 0, attribute_modifiers: { physique: 3, spirituality: -1 }, rarity: 2 },
  { id: 18, name: '画师传人', description: '跟着人学画，一笔一笔练了多年，画符时手比旁人稳。', talent_cost: 3, attribute_modifiers: { comprehension: 1, charm: 2 }, rarity: 3 },
  { id: 19, name: '古墓守陵人', description: '替人守了半辈子坟，夜里坟头有什么动静，他先听见。', talent_cost: 2, attribute_modifiers: { temperament: 2, spirituality: 1 }, rarity: 4 },
  { id: 20, name: '戏班伶人', description: '在戏班长大，台上台下都会说话，就是不习惯安静坐着。', talent_cost: 1, attribute_modifiers: { charm: 3, temperament: -1 }, rarity: 2 },
  { id: 21, name: '星象世家', description: '家里世代观星，他从小替长辈记星图，天黑就能看出明天下不下雨。', talent_cost: 5, attribute_modifiers: { comprehension: 2, fortune: 2 }, rarity: 5 },
  { id: 22, name: '部落萨满', description: '在荒原部落长大，跟着萨满认草药、听风声，后来接过那只鼓。', talent_cost: 4, attribute_modifiers: { spirituality: 2, vitality: 1 }, rarity: 4 },
  { id: 23, name: '孤岛遗民', description: '岛上统共几十口人，用的是祖上传下的老法子吐纳，外面的事一概不知。', talent_cost: 3, attribute_modifiers: { temperament: 2, comprehension: 1 }, rarity: 4 },
  { id: 24, name: '亡国遗孤', description: '国破那年他还小，被人藏在柴堆里逃出来，从此不再提自己的姓。', talent_cost: 2, attribute_modifiers: { temperament: 3, fortune: -1 }, rarity: 3 },

  // —— 扩充 · 凡俗市井 ——
  { id: 25, name: '驿站马夫之子', description: '在驿道上长大，替往来客商换马、递信，听过比年纪多得多的远方消息。', talent_cost: 2, attribute_modifiers: { agility: 1, charm: 1 }, rarity: 2 },
  { id: 26, name: '寺庙抄经人', description: '在藏经阁抄了十年经卷，字写得端正，心也磨得比常人静。', talent_cost: 2, attribute_modifiers: { temperament: 2, comprehension: 1 }, rarity: 3 },
  { id: 27, name: '江湖卖艺人', description: '跟着班子走码头，胸口碎过石、嘴上讨过赏，最懂怎么在生人堆里全身而退。', talent_cost: 1, attribute_modifiers: { charm: 2, agility: 1 }, rarity: 2 },
  { id: 28, name: '造船匠人之女', description: '闻着桐油与木屑长大，看一眼水势便知船能不能过这道弯。', talent_cost: 3, attribute_modifiers: { comprehension: 2, agility: 1 }, rarity: 3 },
  { id: 29, name: '药堂掌柜之女', description: '柜台上算盘打得比谁都快，也偷偷把几张祖传方子背得滚瓜烂熟。', talent_cost: 4, attribute_modifiers: { spirituality: 1, comprehension: 1, charm: 1 }, rarity: 4 },
  { id: 30, name: '没落书香', description: '祖上出过进士，如今只剩一箱残书和一间漏雨的书房，学问还在，体面没了。', talent_cost: 3, attribute_modifiers: { comprehension: 2, charm: 1 }, rarity: 3 },
  { id: 31, name: '边城戍卒之后', description: '生在风沙里，从小听的是号角与马蹄，挨冻挨饿都不当回事。', talent_cost: 2, attribute_modifiers: { physique: 2, temperament: 1 }, rarity: 3 },
  { id: 32, name: '漕帮船工', description: '在水路上讨生活，识得暗流与暗号，也识得哪些货不该问来历。', talent_cost: 2, attribute_modifiers: { agility: 1, temperament: 1, fortune: 1 }, rarity: 3 },
  { id: 33, name: '当铺学徒', description: '看过太多人把最要紧的东西递上柜台，练出一双认货也认人的眼睛。', talent_cost: 3, attribute_modifiers: { comprehension: 2, charm: 1 }, rarity: 3 },

  // —— 扩充 · 修行门径 ——
  { id: 34, name: '铸剑师遗孤', description: '炉火边长大，师父临终前留下一柄没淬完的剑和半册火候札记。', talent_cost: 4, attribute_modifiers: { physique: 2, spirituality: 1 }, rarity: 4 },
  { id: 35, name: '观星台记录员', description: '替钦天监抄了数年星变，别人看热闹，本人在一旁记住了每一次偏差。', talent_cost: 5, attribute_modifiers: { comprehension: 2, fortune: 2 }, rarity: 5 },
  { id: 36, name: '灵兽饲者', description: '在兽栏里与灵兽打了多年交道，身上总带着草料味，性子却极有耐性。', talent_cost: 3, attribute_modifiers: { spirituality: 2, temperament: 1 }, rarity: 3 },
  { id: 37, name: '秘境幸存者', description: '同行的十几人只有一人走了出来，带出一段谁也复述不清的见闻。', talent_cost: 6, attribute_modifiers: { fortune: 2, comprehension: 1, temperament: 1 }, rarity: 6 },
  { id: 38, name: '上古血脉觉醒者', description: '一场高烧后，血脉里沉睡的东西醒了，从此听见许多不该听见的声音。', talent_cost: 7, attribute_modifiers: { spirituality: 3, comprehension: 2, temperament: -1 }, rarity: 6 },
  { id: 39, name: '符纸铺小工', description: '日日裁纸、研朱砂，画废的符箓堆满墙角，笔却越拿越稳。', talent_cost: 3, attribute_modifiers: { spirituality: 2, comprehension: 1 }, rarity: 3 },
  { id: 40, name: '藏经阁扫阶人', description: '扫了五年落叶，也把架上半数典籍翻了个遍，只是没人知道。', talent_cost: 4, attribute_modifiers: { comprehension: 3, temperament: 1 }, rarity: 4 },

  // —— 扩充 · 异数与逆转 ——
  { id: 41, name: '弃婴', description: '被裹在旧布里放在庙门前，连生辰都是别人替着猜的。', talent_cost: -2, attribute_modifiers: { temperament: 2, fortune: -1, vitality: -1 }, rarity: 2 },
  { id: 42, name: '借尸还魂者', description: '睁开眼时，这具身子已换了个人，前尘往事只剩一些断续的影子。', talent_cost: 5, attribute_modifiers: { spirituality: 2, comprehension: 2, charm: -1 }, rarity: 6 },
];

// =======================================================================
//                          五行点数模板（按评级分档）
// =======================================================================
// 第十三轮：删除「灵体/体质」体系，灵根只剩「五行点数 + 评级」。
// 规则全在 @/data/spiritRoots；此处按五档评级各生成一批典型点数模板，
// 供随机兜底与参考，实际创角由玩家在 Step4 自由分配点数（五行合计 100 点上限）。
function buildSpiritRootTemplates(): Omit<SpiritRoot, 'source'>[] {
  const list: Omit<SpiritRoot, 'source'>[] = [];
  let id = 1;
  const strip = (r: SpiritRoot): Omit<SpiritRoot, 'source'> => {
    const { source, ...rest } = r;
    return rest as Omit<SpiritRoot, 'source'>;
  };
  const push = (points: ElementPoints) => {
    list.push(strip(pointsToSpiritRoot(points, { id: id++ })));
  };

  // 五档评级各给一个「单元素」模板：评级只由单项最高点数决定
  const GRADES: { grade: SpiritRootGrade; value: number }[] = [
    { grade: '天灵根', value: 90 },
    { grade: '地灵根', value: 70 },
    { grade: '中灵根', value: 50 },
    { grade: '伪灵根', value: 30 },
    { grade: '废灵根', value: 10 },
  ];
  for (const g of GRADES) {
    for (const e of ELEMENT_ORDER) {
      const p = zeroPoints();
      p[e] = g.value;
      push(p);
    }
  }

  // 多元素模板：仍按「单项最高」定评级，多修不代表评级更高
  // 五行均衡：各 20（总和 100，单项 20 → 废灵根，但五系皆可修）
  const balanced = zeroPoints();
  ELEMENT_ORDER.forEach((e) => (balanced[e] = 20));
  push(balanced);

  // 三才：金木水各 33（单项 33 → 伪灵根）
  const tri = zeroPoints();
  (['金', '木', '水'] as ElementKey[]).forEach((e) => (tri[e] = 33));
  push(tri);

  // 双系：水火各 52（单项 52 → 中灵根）
  const dual = zeroPoints();
  (['水', '火'] as ElementKey[]).forEach((e) => (dual[e] = 52));
  push(dual);

  return list;
}

export const LOCAL_SPIRIT_ROOTS: Omit<SpiritRoot, 'source'>[] = buildSpiritRootTemplates();


// =======================================================================
//                           本地天赋数据 (预留)
// =======================================================================
export const LOCAL_TALENTS: Omit<Talent, 'source'>[] = [
  {
    id: 1,
    name: '天命主角',
    description: '气运惊人，总是能在绝境中逢生，获得意想不到的机缘。',
    talent_cost: 15,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '气运', 数值: 8 },
      { 类型: '特殊能力', 名称: '逢凶化吉', 数值: 0.1 }
    ]
  },
  {
    id: 2,
    name: '剑道独尊',
    description: '天生剑心通明，任何剑法一看便会，且威力倍增。',
    talent_cost: 12,
    rarity: 5,
    effects: [
      { 类型: '技能加成', 技能: '剑法', 数值: 0.2 },
      { 类型: '后天八司', 目标: '体魄', 数值: 3 }
    ]
  },
  {
    id: 3,
    name: '丹道圣手',
    description: '对药理有超凡的领悟力，草木金石入目便知性味归经。',
    talent_cost: 12,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 2 }
    ]
  },
  {
    id: 4,
    name: '阵法大师',
    description: '对阵法有极高的天赋，学习和布置阵法的效率大大提高。',
    talent_cost: 8,
    rarity: 4,
    effects: [
      { 类型: '技能加成', 技能: '阵法', 数值: 0.12 },
      { 类型: '后天八司', 目标: '悟性', 数值: 2 }
    ]
  },
  {
    id: 5,
    name: '炼器鬼才',
    description: '天生对各种材料有敏锐的感知，一触便知材质、火候与锻打余地。',
    talent_cost: 8,
    rarity: 4,
    effects: [
      { 类型: '特殊能力', 名称: '材料感知', 数值: 1 }
    ]
  },
  {
    id: 6,
    name: '多宝童子',
    description: '出门历练时，更容易发现天材地宝。',
    talent_cost: 7,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '气运', 数值: 3 },
      { 类型: '特殊能力', 名称: '寻宝天赋', 数值: 0.15 }
    ]
  },
  {
    id: 7,
    name: '体修奇才',
    description: '肉身天生强横，气血旺盛，适合修炼体修功法。',
    talent_cost: 5,
    rarity: 3,
    effects: [
      { 类型: '后天八司', 目标: '气血', 数值: 3 },
      { 类型: '特殊能力', 名称: '体修天赋', 数值: 0.1 }
    ]
  },
  {
    id: 8,
    name: '神识过人',
    description: '天生神识强大，不易被心魔入侵，施展神识秘术效果更佳。',
    talent_cost: 5,
    rarity: 3,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 3 },
      { 类型: '特殊能力', 名称: '心魔抗性', 数值: 0.1 }
    ]
  },
  {
    id: 9,
    name: '身法鬼魅',
    description: '身法飘逸，战斗中闪避能力更强。',
    talent_cost: 4,
    rarity: 3,
    effects: [
      { 类型: '后天八司', 目标: '身法', 数值: 2 },
      { 类型: '特殊能力', 名称: '闪避天赋', 数值: 0.08 }
    ]
  },
  {
    id: 10,
    name: '农夫之子',
    description: '出身凡人，精神坚韧，对灵植有额外的亲和力。',
    talent_cost: 2,
    rarity: 2,
    effects: [
      { 类型: '后天八司', 目标: '精神', 数值: 1 },
      { 类型: '特殊能力', 名称: '灵植亲和', 数值: 0.1 }
    ]
  },
  {
    id: 11,
    name: '过目不忘',
    description: '记忆力超群，学习功法秘籍速度加快。',
    talent_cost: 2,
    rarity: 2,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 2 }
    ]
  },
  {
    id: 12,
    name: '老实人',
    description: '与人交易时，不容易被欺骗。',
    talent_cost: 1,
    rarity: 1,
    effects: [
      { 类型: '特殊能力', 名称: '防欺诈', 数值: 1 }
    ]
  },
  {
    id: 13,
    name: '一诺千金',
    description: '一诺千金，更容易获得他人的信任与好感。',
    talent_cost: 3,
    rarity: 2,
    effects: [
      { 类型: '后天八司', 目标: '魅力', 数值: 2 }
    ]
  },
  {
    id: 14,
    name: '天生毒体',
    description: '百毒不侵，且能更好地驾驭毒功，但常人不敢轻易接近。',
    talent_cost: 6,
    rarity: 4,
    effects: [
      { 类型: '特殊能力', 名称: '毒素免疫', 数值: 1 },
      { 类型: '技能加成', 技能: '毒术', 数值: 0.15 },
      { 类型: '后天八司', 目标: '魅力', 数值: -2 }
    ]
  },
  {
    id: 15,
    name: '画龙点睛',
    description: '在制作符箓时，有一定几率产生意想不到的强大效果。',
    talent_cost: 4,
    rarity: 3,
    effects: [
      { 类型: '技能加成', 技能: '符箓', 数值: 0.1 },
      { 类型: '特殊能力', 名称: '符箓变异', 数值: 0.05 }
    ]
  },
  {
    id: 16,
    name: '顶级魅力',
    description: '眉眼生得好，站在人堆里一眼就能被记住。话不必多，对方也多半愿意先听他把话说完。',
    talent_cost: 8,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '魅力', 数值: 5 },
      { 类型: '特殊能力', 名称: '魅力光环', 数值: 0.2 },
      { 类型: '特殊能力', 名称: '社交天赋', 数值: 0.15 }
    ]
  },
  {
    id: 17,
    name: '道心坚固',
    description: '道心如铁，心魔难侵。突破时更不容易走火入魔，受到诱惑和幻术影响的几率大幅降低。',
    talent_cost: 6,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '精神', 数值: 3 },
      { 类型: '特殊能力', 名称: '心魔抗性', 数值: 0.3 }
    ]
  },
  {
    id: 18,
    name: '天生神力',
    description: '天生力大无穷，体质远超常人。擅长近战搏杀，气血旺盛。',
    talent_cost: 5,
    rarity: 3,
    effects: [
      { 类型: '后天八司', 目标: '体魄', 数值: 4 },
      { 类型: '特殊能力', 名称: '近战增幅', 数值: 0.2 }
    ]
  },
  {
    id: 19,
    name: '灵觉敏锐',
    description: '六感超凡，对危险有本能的预感。在战斗和探险中能够提前感知到威胁。',
    talent_cost: 4,
    rarity: 3,
    effects: [
      { 类型: '后天八司', 目标: '灵性', 数值: 3 },
      { 类型: '特殊能力', 名称: '危险感知', 数值: 1 }
    ]
  },
  {
    id: 20,
    name: '夜猫子',
    description: '夜晚精神百倍，修炼效率提升。但白天会感到困倦。',
    talent_cost: 1,
    rarity: 2,
    effects: [
      { 类型: '特殊能力', 名称: '夜间修炼加速', 数值: 0.3 }
    ]
  },
  {
    id: 21,
    name: '天道眷顾',
    description: '受天道眷顾，突破时成功率更高，遭遇天劫时威力减弱。',
    talent_cost: 10,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '气运', 数值: 5 },
      { 类型: '特殊能力', 名称: '突破成功率', 数值: 0.2 },
      { 类型: '特殊能力', 名称: '天劫削弱', 数值: 0.15 }
    ]
  },
  {
    id: 22,
    name: '剑骨天成',
    description: '天生剑骨，与剑有莫名的契合。剑法威力倍增，领悟剑意速度极快。',
    talent_cost: 10,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '体魄', 数值: 2 },
      { 类型: '技能加成', 技能: '剑法', 数值: 0.25 },
      { 类型: '特殊能力', 名称: '剑意感悟', 数值: 0.2 }
    ]
  },
  {
    id: 23,
    name: '天生道体',
    description: '传说中的道体，天生契合天地大道，修炼任何功法都事半功倍。',
    talent_cost: 18,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 4 },
      { 类型: '后天八司', 目标: '灵性', 数值: 4 },
      { 类型: '特殊能力', 名称: '万法精通', 数值: 0.3 }
    ]
  },
  {
    id: 24,
    name: '符道奇才',
    description: '对符箓有超凡的领悟，绘制符箓成功率高，威力强大。',
    talent_cost: 7,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 2 },
      { 类型: '技能加成', 技能: '符箓', 数值: 0.2 },
      { 类型: '特殊能力', 名称: '符箓精通', 数值: 0.15 }
    ]
  },
  {
    id: 25,
    name: '灵兽亲和',
    description: '天生亲和灵兽，更易收服与沟通灵兽，灵兽战力亦随之提升。',
    talent_cost: 6,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '魅力', 数值: 2 },
      { 类型: '特殊能力', 名称: '灵兽契约', 数值: 0.3 },
      { 类型: '特殊能力', 名称: '灵兽战力', 数值: 0.2 }
    ]
  },
  {
    id: 26,
    name: '天生魔心',
    description: '精神偏向魔道，修炼魔功速度极快，但容易走火入魔。正道功法修炼困难。',
    talent_cost: 5,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '精神', 数值: -2 },
      { 类型: '特殊能力', 名称: '魔功加速', 数值: 0.4 },
      { 类型: '特殊能力', 名称: '走火入魔', 数值: 0.15 }
    ]
  },
  {
    id: 27,
    name: '器道宗师',
    description: '于器道有非凡的天赋，观其形制便知锻打次第与得失。',
    talent_cost: 9,
    rarity: 4,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 2 },
      { 类型: '特殊能力', 名称: '鉴器', 数值: 1 }
    ]
  },
  {
    id: 28,
    name: '孤星命格',
    description: '天煞孤星，注定孤独一生。气运极低，但在绝境中更容易突破。',
    talent_cost: -3,
    rarity: 3,
    effects: [
      { 类型: '后天八司', 目标: '气运', 数值: -5 },
      { 类型: '特殊能力', 名称: '绝境突破', 数值: 0.3 }
    ]
  },
  {
    id: 29,
    name: '先知梦境',
    description: '偶尔能在梦中窥见未来的片段，提前规避危险或把握机缘。',
    talent_cost: 8,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '悟性', 数值: 2 },
      { 类型: '后天八司', 目标: '气运', 数值: 3 },
      { 类型: '特殊能力', 名称: '预知危险', 数值: 1 }
    ]
  },
  {
    id: 30,
    name: '长生体质',
    description: '天生寿元悠长，比常人更不易衰老，有更多时间追求大道。',
    talent_cost: 12,
    rarity: 5,
    effects: [
      { 类型: '后天八司', 目标: '体魄', 数值: 3 },
      { 类型: '特殊能力', 名称: '寿命延长', 数值: 0.3 }
    ]
  }
];
