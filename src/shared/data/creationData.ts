// 幻界 by 千夜 | github.com/qianye60 | CC BY-NC-SA 4.0
import type { World, TalentTier, Origin, SpiritRoot, Talent } from '@/schema';
import type { WorldGenre } from '@/shared/data/worldGenres';
import { WORLD_GENRE_RANK } from '@/shared/data/worldGenres';
import {
  ELEMENT_ORDER,
  pointsToSpiritRoot,
  zeroPoints,
  type ElementKey,
  type ElementPoints,
  type SpiritRootGrade,
} from '@/shared/data/spiritRoots';

/** 本地内置世界：只允许 现代 / 古代(武侠) / 修仙(仙侠) 三类 */
const WORLD_GENRE: Record<number, WorldGenre> = {
  1: '修仙',   // 乾元界
  2: '现代',   // 隐世都市
  3: '现代',   // 灵能异界
  4: '现代',   // 废土修仙
  5: '修仙',   // 乱神废墟
  6: '修仙',   // 御魂天海
  7: '古代',   // 幽冥塞外
  9: '古代',   // 隐市暗流
  10: '古代',  // 绝境剑域
};

// =======================================================================
//                           本地世界数据
// =======================================================================
const LOCAL_WORLD_ROWS: Omit<World, 'source' | 'genre'>[] = [
  {
    id: 1,
    name: '乾元界',
    era: '乾元历九万年',
    description: '灵气充沛、道法昌盛，核心法则是“天人合一，因果循环”。此界人妖共存，宗门林立，修士看重悟性与福缘。有大功德者突破时天劫减半，作恶多端者难逃雷劫。阵法、丹道、器道都极发达，护界大阵可移山填海。凡人与修士界限分明，修士多在山川中修行，少有过问凡俗之事。',
  },
  {
    id: 2,
    name: '隐世都市',
    era: '现代灵气衰微期',
    description: '现代都市表面是科技与凡俗的世界，暗地里另有一重修行者的“隐世江湖”。古老门派化作跨国集团、私人武馆或中药世家，在钢筋水泥之间争夺稀缺的灵石与药材。天道压制之下，修士不能当众显法，只能昼伏夜出。主角意外得到古老传承，白天是普通职员，夜里出入暗市与结界，与妖魔交手。警方设有“特殊安全科”，跨国财阀则在暗中悬赏灵物。',
  },
  {
    id: 3,
    name: '灵能异界',
    era: '异界入侵新纪元',
    description: '两个世界的屏障破碎，现代都市遭异界入侵。先是局部出现“重叠区”与“异能怪兽”，随后现代武器与古老法术并用，科技与灵能技术并行。人类一面抵御异族，一面吸纳异界的修行之法，于是有了“机械修士”与“灵能战甲”。城中筑起防卫屏障，学校开设“灵能修炼课”，各方势力在旧城的废墟上争生存之地。',
  },
  {
    id: 4,
    name: '废土修仙',
    era: '大灾变后二百年',
    description: '大灾变后，人类文明沦为废土。辐射与灵气相混，生出“辐射荒兽”与“异变魔修”，幸存者在城市废墟与辐射风暴中求生。修行既要吐纳微弱的灵气，也要抵御辐射与变异。废弃的核反应堆被当作“灵地”，废旧钢铁与灵矿炼成“废土法宝”，宗门则变为武装聚落。资源极度匮乏，弱肉强食被放大到极致，每次外出搜寻物资都是一场生死之争。',
  },
  {
    id: 5,
    name: '乱神废墟',
    era: '诸神黄昏后五百年',
    description: '仙神大战之后，此界破碎荒凉，灵气狂暴并夹着“煞气”，难以直接吸收。昔日仙门大宗尽成废墟，修行者只在残存资源与古老传承之间求存。修行艰险，稍有不慎便走火入魔，沦为只知杀戮的“堕者”。法宝灵药近乎绝迹，幸存者围绕残存的“净土灵脉”修行；闭关往往生死未卜，随时可能被荒兽或掠夺者所毁。',
  },
  {
    id: 6,
    name: '御魂天海',
    era: '万族争霸时代',
    description: '此界没有广袤陆地，只有无尽灵海与浮空岛屿。修行不单靠自身，而以“魂宠、御兽与魂器”为核心的御魂体系。海中潜藏荒古巨兽，空中多有灵禽，修士捕获、契约并培养这些生灵，以此取得力量。修士在天海之间争夺资源、探索海底遗迹。空间广阔而危险，稍有不慎便葬身海兽之腹。',
  },
  {
    id: 7,
    name: '幽冥塞外',
    era: '天启八年',
    description: '关外大漠狂沙，马匪横行，塞外刀客游走于生死之间。这里是不法之徒的乐园，也是朝廷法纪难及的灰色地带，江湖势力在此交汇，龙门客栈、西域魔教、中原刺客齐聚。此界崇尚“快刀与烈酒”，武功以外家功夫与狠辣暗器为主。没有繁文缛节，只有弱肉强食的荒原法则。',
  },
  {
    id: 9,
    name: '隐市暗流',
    era: '庆元九年',
    description: '繁华京城之下，另有一重“暗夜江湖”。白天是官民的喧嚣，夜晚则是帮会、刺客与地下拳场的阴影。此界虽无仙术，轻功、易容与机关术却已至极。人称“九幽”的刺客组织与朝廷“暗卫”暗中相争，利益与恩怨之网覆盖全城，一次刺杀便可改动朝局。',
  },
  {
    id: 10,
    name: '绝境剑域',
    era: '神元二十年',
    description: '万山丛中有“藏剑山庄”与“绝情谷”，为剑客所重。此界武风极盛，剑客以剑入道，求“人剑合一”之境，各大门派因“剑谱”与名剑相争，厮杀不断。既有门派之争，也有为剑道舍生忘死的剑客。无飞升之说，只在断崖竹林之间一决生死。',
  },
];

/** 内置世界统一带世界观分类；魔法 / 诡异两类默认世界已整块移除 */
export const LOCAL_WORLDS: Omit<World, 'source'>[] = LOCAL_WORLD_ROWS.map(row => ({
  ...row,
  genre: WORLD_GENRE[row.id] ?? '修仙',
}));

/**
 * 内置世界就是「默认初始世界」：九个，分类各三个，顺序固定为 修仙 → 现代 → 武侠。
 * 名单以这里为准，别处不要再各自复制一份。
 */
export const LOCAL_WORLD_IDS: readonly number[] = [1, 5, 6, 2, 3, 4, 7, 9, 10];

/** 内置世界的 id 上限：自建世界只允许用比它大的 id，避免覆盖默认世界 */
export const MAX_LOCAL_WORLD_ID = Math.max(...LOCAL_WORLDS.map(w => w.id));

/** 分类排序权重：列表里先修仙、再现代、最后武侠（统一取自 worldGenres） */

/** 按「分类 → 固定名单顺序」排好的默认世界（顺序即创角页展示顺序） */
export const DEFAULT_WORLDS: Omit<World, 'source'>[] = [...LOCAL_WORLDS].sort((a, b) => {
  const rankDiff = WORLD_GENRE_RANK[a.genre as WorldGenre] - WORLD_GENRE_RANK[b.genre as WorldGenre];
  if (rankDiff !== 0) return rankDiff;
  return LOCAL_WORLD_IDS.indexOf(a.id) - LOCAL_WORLD_IDS.indexOf(b.id);
});

// =======================================================================
//                           本地天资数据
// =======================================================================
export const LOCAL_TALENT_TIERS: Omit<TalentTier, 'source'>[] = [
  { id: 1, name: '废柴', description: '资质平平，无甚出奇之处，仙路渺茫。向道之心虽有，为天赋所限，每一步都要比常人多付出百倍。', total_points: 10, rarity: 1, color: '#718096' },
  { id: 2, name: '凡人', description: '众生之一，资质平常，有缘可入修行。若得机缘，也能成一番事业。', total_points: 20, rarity: 2, color: '#E2E8F0' },
  { id: 3, name: '俊杰', description: '百里挑一，资质稍胜，可入宗门内门。悟性尚可，勤修有窥见大道之望。', total_points: 35, rarity: 3, color: '#63B3ED' },
  { id: 4, name: '天骄', description: '千年难遇，宗门视为未来之望。天资聪颖，修行远快于常人，常能越阶而战。', total_points: 50, rarity: 4, color: '#9F7AEA' },
  { id: 5, name: '妖孽', description: '万古无一，逆天而行，可与上古神魔比肩。其存在超乎常理，天道对其或宽或苛。', total_points: 70, rarity: 5, color: '#F6E05E' },
  { id: 6, name: '谪仙转世', description: '仙人转世，天生道胎，记忆蒙尘而灵性不昧，修行一日千里。凡俗法则难以拘束。', total_points: 85, rarity: 6, color: '#F56565' },
  { id: 7, name: '大道之子', description: '大道化身，生而合道，万法皆通，为此纪元的应劫之人。气运极盛，机缘常不期而至。', total_points: 100, rarity: 7, color: '#ED8936' },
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
// 规则全在 @/shared/data/spiritRoots；此处按五档评级各生成一批典型点数模板，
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
