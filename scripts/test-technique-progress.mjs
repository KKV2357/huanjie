/**
 * 功法经验结算回归（2026-12-04，用户报「主角的功法修炼进度不随正文更新」）
 *
 * 锁这几件事：
 *   1. 境界修为涨 X 点 → 正在修的那本书涨 X 点经验（`经验值` 是权威字段）
 *   2. 书练满即止，多出来的不记；负增量（突破归零）不扣书
 *   3. 只记「在修的那本」：主修指针坏了会继续往下找（当前功法ID / 修炼槽 / 已装备 / 修炼中）
 *   4. AI 按老口径写 `熟练度`（0-100）时，折成经验点数写进 `经验值`，且只升不降
 *   5. 百分比 / 层数 / 功法进度 三处镜像跟着权威值一起走
 *   6. 书满 → 境界单方继续涨；境界满 → 书单方继续涨（互不堵）
 *   7. 吃奇珍/丹药涨的修为不记功法（`treasureProgress.turnConsumesTreasure`）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-test');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-utils.json'], {
  cwd: root,
  stdio: 'inherit',
});

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : path.join(dir, e.name)
  );
for (const file of walk(outDir)) {
  if (!file.endsWith('.js')) continue;
  const src = fs.readFileSync(file, 'utf8');
  const patched = src
    .replace(/from '(\.{1,2}\/[^']+?)'/g, (m, spec) => (spec.endsWith('.js') ? m : `from '${spec}.js'`))
    .replace(/from '@\/utils\/([^']+?)'/g, (m, spec) => `from './${spec.endsWith('.js') ? spec : `${spec}.js`}'`)
    .replace(/from '@\/constants\/([^']+?)'/g, (m, spec) => `from '../constants/${spec.endsWith('.js') ? spec : `${spec}.js`}'`)
    .replace(/from '@\/data\/([^']+?)'/g, (m, spec) => `from '../data/${spec.endsWith('.js') ? spec : `${spec}.js`}'`);
  if (patched !== src) fs.writeFileSync(file, patched);
}

const A = await import(pathToFileURL(path.join(outDir, 'utils', 'techniqueAccrual.js')).href + `?v=${Date.now()}`);
const X = await import(pathToFileURL(path.join(outDir, 'utils', 'techniqueExperience.js')).href + `?v=${Date.now()}`);
const L = await import(pathToFileURL(path.join(outDir, 'utils', 'techniqueLayers.js')).href + `?v=${Date.now()}`);
const T = await import(pathToFileURL(path.join(outDir, 'utils', 'treasureProgress.js')).href + `?v=${Date.now()}`);

let pass = 0;
const fails = [];
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fails.push(name);
    console.log(`  FAIL ${name}\n       实际 ${JSON.stringify(actual)}\n       期望 ${JSON.stringify(expected)}`);
  }
};

/** 一本书：常见 2 层（总经验 7,470），已装备、正在修 */
const makeBook = (overrides = {}) => ({
  物品ID: 'gongfa_1',
  名称: '炼气诀',
  类型: '功法',
  通用: true,
  总层数: 2,
  当前层: 1,
  层级: [{ 层: 1, 加成: [], 修炼速度加成: 0.9 }],
  功法技能: [],
  经验值: 0,
  修炼进度: 0,
  已装备: true,
  修炼中: true,
  ...overrides,
});

const makeSave = ({ book = makeBook(), tech = {} } = {}) => ({
  角色: {
    身份: { 名字: '陆清羽' },
    属性: { 境界: { 名称: '练气', 阶段: '初期', 当前进度: 0, 下一级所需: 400 } },
    背包: { 物品: { [book.物品ID]: book } },
    修炼: { 修炼功法: { 物品ID: book.物品ID, 名称: book.名称 } },
    功法: { 当前功法ID: book.物品ID, 功法套装: { 主修: book.物品ID, 辅修: [] }, 功法进度: {}, ...tech },
  },
});

console.log('\n[一] 修为增量 → 主修功法经验');
{
  const save = makeSave();
  const r = A.accrueTechniqueExperience(save, 30);
  const book = save.角色.背包.物品.gongfa_1;
  check('记到了主修那本书', r.bookId, 'gongfa_1');
  check('经验值 = 30', book.经验值, 30);
  check('熟练度镜像 = 30/7470 → 0.4%', save.角色.功法.功法进度.gongfa_1.熟练度, 0.4);
  check('修炼进度镜像同步', book.修炼进度, 0.4);
  check('实际记入点数', r.applied, 30);
}

console.log('\n[二] 书练满即止，负增量不扣');
{
  const total = X.totalExperienceOf(makeBook());
  const save = makeSave({ book: makeBook({ 经验值: total - 10 }) });
  const r = A.accrueTechniqueExperience(save, 100);
  check('只记到满', save.角色.背包.物品.gongfa_1.经验值, total);
  check('实际记入 = 剩余 10', r.applied, 10);
  check('满进度 100%', save.角色.背包.物品.gongfa_1.修炼进度, 100);
  check('满进度进最后一层（大成）', save.角色.背包.物品.gongfa_1.当前层, 2);

  const before = save.角色.背包.物品.gongfa_1.经验值;
  A.accrueTechniqueExperience(save, -50);
  check('负增量不扣经验', save.角色.背包.物品.gongfa_1.经验值, before);
  A.accrueTechniqueExperience(save, 0);
  check('零增量不记', save.角色.背包.物品.gongfa_1.经验值, before);
}

console.log('\n[三] 找「在修的那本」：指针坏了要继续往下找');
{
  const save = makeSave();
  save.角色.功法.功法套装.主修 = 'gongfa_不存在';
  save.角色.功法.当前功法ID = null;
  save.角色.修炼.修炼功法 = null;
  check('主修指针失效 → 回落到已装备的书', A.resolveCultivatingBookId(save), 'gongfa_1');

  const save2 = makeSave();
  save2.角色.功法.功法套装.主修 = null;
  save2.角色.功法.当前功法ID = null;
  save2.角色.修炼.修炼功法 = null;
  save2.角色.背包.物品.gongfa_1.已装备 = false;
  save2.角色.背包.物品.gongfa_1.修炼中 = false;
  check('全都没标记 → null（不瞎记）', A.resolveCultivatingBookId(save2), null);
  check('null 时结算不报错也不改存档', A.accrueTechniqueExperience(save2, 50).applied, 0);

  const save3 = makeSave();
  save3.角色.功法.功法套装.主修 = null;
  save3.角色.功法.当前功法ID = null;
  save3.角色.修炼.修炼功法 = null;
  save3.角色.背包.物品.gongfa_1.已装备 = false;
  save3.角色.背包.物品.gongfa_1.修炼中 = true;
  check('只标了「修炼中」也算', A.resolveCultivatingBookId(save3), 'gongfa_1');
}

console.log('\n[四] AI 写「熟练度」时折成经验点数（只升不降）');
{
  const save = makeSave();
  const r = A.syncTechniqueExperienceFromPct(save, 'gongfa_1', 10);
  const book = save.角色.背包.物品.gongfa_1;
  check('10% → 747 点', book.经验值, Math.round(0.1 * X.totalExperienceOf(book)));
  check('页面读得到的百分比 = 10', X.bookProgressPct(book), 10);
  check('raised', r.raised, true);

  const low = A.syncTechniqueExperienceFromPct(save, 'gongfa_1', 2);
  check('模型照抄旧值 2% → 不降', book.经验值, Math.round(0.1 * X.totalExperienceOf(book)));
  check('不降时 raised=false', low.raised, false);

  A.syncTechniqueExperienceFromPct(save, 'gongfa_1', 0);
  check('写成 0 也不清零', X.bookProgressPct(book), 10);
}

console.log('\n[五] 直接写经验点数 / 百分比折算口径');
{
  const save = makeSave();
  A.syncTechniqueExperienceFromPoints(save, 'gongfa_1', 1494);
  const book = save.角色.背包.物品.gongfa_1;
  check('1494 点 = 20%', X.bookProgressPct(book), 20);
  check('熟练度镜像 = 20', save.角色.功法.功法进度.gongfa_1.熟练度, 20);
  check('修炼进度镜像 = 20', book.修炼进度, 20);
  check('百分比 33% 折出的点数', A.experienceFromPct(book, 33), Math.round(0.33 * X.totalExperienceOf(book)));
  check('百分比越界夹到 100', A.experienceFromPct(book, 250), X.totalExperienceOf(book));
  check('负百分比夹到 0', A.experienceFromPct(book, -5), 0);
}

console.log('\n[六] 层数跟着经验走（结算时顺手写回 当前层）');
{
  // 精良 4 层：每 33.3% 进一层
  const four = { 物品ID: 'g4', 名称: '四层书', 类型: '功法', 总层数: 4, 当前层: 1, 层级: [{ 层: 1 }, { 层: 2 }, { 层: 3 }], 经验值: 0, 修炼进度: 0 };
  const save = makeSave({ book: four });
  const total = X.totalExperienceOf(four);
  check('0% 第 1 层', L.currentLayerOf(four), 1);
  A.accrueTechniqueExperience(save, Math.round(total * 0.4));
  check('40% 结算后 当前层 写成 2', save.角色.背包.物品.g4.当前层, 2);
  check('页面读到的也是第 2 层', L.currentLayerOf(save.角色.背包.物品.g4), 2);
  A.accrueTechniqueExperience(save, total);
  check('进度满了进大成层（第 4 层）', save.角色.背包.物品.g4.当前层, 4);
}

console.log('\n[七] 接线：executeCommand 用前后差结算');
{
  const src = fs.readFileSync(path.join(root, 'src/utils/AIBidirectionalSystem.ts'), 'utf8');
  check('导入了 techniqueAccrual', src.includes("from './techniqueAccrual'"), true);
  check('执行前记下境界进度', src.includes("get(saveData, '角色.属性.境界.当前进度', 0)"), true);
  check('用前后差结算', src.includes('realmProgressAfter - realmProgressBefore'), true);
  check('不再只认 add 钩子', src.includes("path === '角色.属性.境界.当前进度' && value > 0"), false);
  check('修功法物品会带上存档里的旧进度', /_repairTechniqueItem\(itemValue, existingBookOf\(/.test(src), true);
  check('AI 写熟练度时折成经验', src.includes('syncTechniqueExperienceFromPct(saveData, bookIdOf, updated)'), true);
  check('书涨经验会反补境界', src.includes('addRealmProgress(saveData, bookGainByAI)'), true);
  check('两边都写时不重复记', src.includes('realmGain - bookGainByAI'), true);
}

console.log('\n[八] 反方向：书涨经验 → 境界涨同样点数（玩家口径）');
{
  const save = makeSave();
  const xp0 = A.cultivatingBookExperience(save);
  A.syncTechniqueExperienceFromPoints(save, 'gongfa_1', 30);
  const gained = A.cultivatingBookExperience(save) - xp0;
  check('书涨了 30 点', gained, 30);

  const r = A.addRealmProgress(save, gained);
  check('境界同样 +30', save.角色.属性.境界.当前进度, 30);
  check('applied = 30', r.applied, 30);
  check('未被封顶', r.capped, false);
  check('两边点数一致', [A.cultivatingBookExperience(save), A.realmProgressOf(save)], [30, 30]);
}

console.log('\n[九] 反补的边界：封顶、零增量、没有境界对象');
{
  const near = makeSave();
  near.角色.属性.境界.当前进度 = 1655; // 练气初期 需 1660（常量表为准）
  const capped = A.addRealmProgress(near, 30);
  check('到 下一级所需 就停', near.角色.属性.境界.当前进度, 1660);
  check('applied 只记补进去的 5', capped.applied, 5);
  check('capped = true', capped.capped, true);

  const zero = makeSave();
  check('零增量不动境界', A.addRealmProgress(zero, 0).applied, 0);
  check('负增量不扣境界', A.addRealmProgress(zero, -50).applied, 0);
  check('负增量后仍是 0', zero.角色.属性.境界.当前进度, 0);

  const unknown = makeSave();
  unknown.角色.属性.境界.名称 = '未知境';
  delete unknown.角色.属性.境界.下一级所需;
  A.addRealmProgress(unknown, 5000);
  // [P0-1] 认不出就不再拿凡人 100 当上限，否则「引气」「大乘」这类写法会被整段砍掉
  check('境界名认不出时按原样累加 5000', unknown.角色.属性.境界.当前进度, 5000);

  const wrongStage = makeSave();
  wrongStage.角色.属性.境界.阶段 = '引气';
  wrongStage.角色.属性.境界.下一级所需 = 900;
  wrongStage.角色.属性.境界.当前进度 = 900;
  check('阶段认不出时封顶不生效', A.clampRealmProgress(wrongStage).clamped, false);
  check('阶段认不出时进度不被夹', wrongStage.角色.属性.境界.当前进度, 900);

  const noRealm = makeSave();
  delete noRealm.角色.属性.境界;
  check('没有境界对象不报错', A.addRealmProgress(noRealm, 30).applied, 0);
  check('没有书时 cultivatingBookExperience = null', A.cultivatingBookExperience({ 角色: { 背包: { 物品: {} } } }), null);
}

console.log('\n[十] 境界修满封顶：满了就等突破，不堆 130/100');
{
  const save = makeSave();
  save.角色.属性.境界.当前进度 = 500; // 练气初期 需 1660（常量表）
  const r = A.clampRealmProgress(save);
  check('没超就不动', [r.clamped, save.角色.属性.境界.当前进度], [false, 500]);

  save.角色.属性.境界.当前进度 = 2000;
  const c = A.clampRealmProgress(save);
  check('超了夹回 1660', save.角色.属性.境界.当前进度, 1660);
  check('clamped = true', c.clamped, true);

  const noRealm = makeSave();
  delete noRealm.角色.属性.境界;
  check('没有境界对象不报错', A.clampRealmProgress(noRealm).clamped, false);
}

console.log('\n[十一] 服用奇珍/丹药涨修为：识别得出来，才不记功法');
{
  const makeItemSave = (item, extra = {}) => ({
    角色: {
      背包: { 物品: { goods_1: item, ...extra } },
    },
  });
  const dan = makeItemSave({ 物品ID: 'goods_1', 名称: '聚气丹', 类型: '丹药', 数量: 2 });
  const eat = T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], dan);
  check('吃掉丹药 → 认得', [eat.consumed, eat.names], [true, ['聚气丹']]);

  const minus = T.turnConsumesTreasure([{ action: 'add', key: '角色.背包.物品.goods_1.数量', value: -1 }], dan);
  check('数量 -1 也算吃掉', minus.consumed, true);

  const plus = T.turnConsumesTreasure([{ action: 'add', key: '角色.背包.物品.goods_1.数量', value: 1 }], dan);
  check('数量 +1 是买进来，不算', plus.consumed, false);

  const herb = makeItemSave({ 物品ID: 'goods_1', 名称: '千年朱果', 类型: '材料', 使用效果: '服用后修为 +200' });
  check('奇珍（材料 + 修为字样）→ 认得', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], herb).consumed, true);

  const sword = makeItemSave({ 物品ID: 'goods_1', 名称: '青锋剑', 类型: '材料' });
  check('普通材料卖掉不算', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], sword).consumed, false);

  // [P1-1] 类型=丹药 不等于涨修为：疗伤丹、清心散吃了不涨修为，不该顶掉这回合的功法结算
  const heal = makeItemSave({ 物品ID: 'goods_1', 名称: '疗伤丹', 类型: '丹药', 使用效果: '恢复气血 30 点' });
  check('疗伤丹不算涨修为', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], heal).consumed, false);

  const calm = makeItemSave({ 物品ID: 'goods_1', 名称: '清心散', 类型: '丹药', 描述: '凝神静气，祛除心魔杂念' });
  check('清心散不算涨修为', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], calm).consumed, false);

  const spiritStone = makeItemSave({ 物品ID: 'goods_1', 名称: '下品灵石', 类型: '材料', 描述: '蕴含精纯灵力的石头，可用于布阵' });
  check('灵石（含「灵力」）不算涨修为', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], spiritStone).consumed, false);

  const unnamedPill = makeItemSave({ 物品ID: 'goods_1', 名称: '培元丹', 类型: '丹药' });
  check('培元丹（名字认得）→ 认得', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], unnamedPill).consumed, true);

  const book = makeItemSave({ 物品ID: 'goods_1', 名称: '炼气诀', 类型: '功法' });
  check('功法书不会被当成珍宝', T.turnConsumesTreasure([{ action: 'delete', key: '角色.背包.物品.goods_1' }], book).consumed, false);

  check('空指令批不误判', T.turnConsumesTreasure([], dan).consumed, false);
  check('不是物品路径不误判', T.turnConsumesTreasure([{ action: 'add', key: '角色.属性.境界.当前进度', value: 30 }], dan).consumed, false);
}

console.log('\n[十二] 接线：三条口径都在代码里');
{
  const src = fs.readFileSync(path.join(root, 'src/utils/AIBidirectionalSystem.ts'), 'utf8');
  check('吃珍宝那回合跳过「境界→功法」', src.includes('if (this._turnExternalProgress)'), true);
  check('指令批开始前扫消耗', src.includes('turnConsumesTreasure(sortedCommands as any[], saveData)'), true);
  check('境界进度封顶', src.includes('clampRealmProgress(saveData)'), true);
  check('功法经验满时只涨境界（结算封顶即止）', fs.readFileSync(path.join(root, 'src/utils/techniqueAccrual.ts'), 'utf8').includes('after = Math.min(total, before + g)'), true);
}

console.log(`\n功法经验回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log('失败项：' + fails.join('；'));
  process.exit(1);
}
