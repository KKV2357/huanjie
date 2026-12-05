/**
 * 创角点数回归：预设属性层级 + 身份点数标定。
 *
 * 两件事都是「算错了但界面看不出来」的类型，必须用断言钉住：
 *   1. 旧预设把 innate（含出身/词条加成）当分配值读回来，每次多扣一遍点数
 *   2. 身份点数符号：正=消耗、负=返还，普通身份应为 0
 *
 * 用法：npm run test:creation
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const TMP = path.join(ROOT, '.tmp-creation-points');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ok   ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` —— ${extra}` : ''}`); }
};

// ---------------------------------------------------------------- 第一部分
console.log('[一] 旧预设属性剥离：innate 含加成时，剥完必须回到分配值');

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
fs.copyFileSync(
  path.join(ROOT, 'src/engine/rules/character/presetAttributes.ts'),
  path.join(TMP, 'presetAttributes.ts'),
);
execSync('npx tsc presetAttributes.ts --module esnext --target es2020 --skipLibCheck', {
  cwd: TMP,
  stdio: 'pipe',
});
const { stripInnateBonuses, mergeAttributeModifiers, PRESET_ATTRIBUTE_KEYS } =
  await import(new URL(`file://${path.join(TMP, 'presetAttributes.js').replace(/\\/g, '/')}`).href);

// 玩家实际那套：分配 85，词条「魅力超凡」给魅力+10 → 界面显示 95，旧预设存的就是 95
const allocated = {
  vitality: 11, physique: 11, spirituality: 11, temperament: 11,
  agility: 11, comprehension: 10, fortune: 10, charm: 10,
};
const innate = { ...allocated, charm: 20 };
const mods = { charm: 10 };

const r1 = stripInnateBonuses(innate, mods);
ok('魅力 20 → 10', r1.attrs.charm === 10, `实际 ${r1.attrs.charm}`);
ok('其余各项不动', PRESET_ATTRIBUTE_KEYS.filter((k) => k !== 'charm').every((k) => r1.attrs[k] === allocated[k]));
ok('剥离后合计回到 85', PRESET_ATTRIBUTE_KEYS.reduce((n, k) => n + r1.attrs[k], 0) === 85);
ok('有改动记录', r1.detail.length === 1, JSON.stringify(r1.detail));

const r2 = stripInnateBonuses(allocated, {});
ok('无加成时原样返回', PRESET_ATTRIBUTE_KEYS.every((k) => r2.attrs[k] === allocated[k]));
ok('无加成时没有改动记录', r2.detail.length === 0);

// 分配 0 但词条给 +2：剥完是 0，不能变 -2
const r3 = stripInnateBonuses({ ...allocated, vitality: 2 }, { vitality: 2 });
ok('分配 0 时剥完仍是 0（不出负数）', r3.attrs.vitality === 0, `实际 ${r3.attrs.vitality}`);

// 修正表合并：出身 +2 与词条 +3 要加成 +5
const merged = mergeAttributeModifiers({ charm: 2 }, { charm: 3, fortune: 1 });
ok('修正表按项相加', merged.charm === 5 && merged.fortune === 1, JSON.stringify(merged));
const r4 = stripInnateBonuses({ ...allocated, charm: 15 }, merged);
ok('合并后剥 5 点', r4.attrs.charm === 10, `实际 ${r4.attrs.charm}`);

// 上限：剥完不该超过 20
const r5 = stripInnateBonuses({ ...allocated, charm: 20 }, { charm: -5 });
ok('负修正不会把值顶过 20', r5.attrs.charm === 20, `实际 ${r5.attrs.charm}`);

// ---------------------------------------------------------------- 第二部分
console.log('\n[二] 身份点数：符号方向与普通身份归零');

const src = fs.readFileSync(path.join(ROOT, 'src/shared/data/creationExtras.ts'), 'utf8');
const rows = [];
for (const line of src.split('\n')) {
  const m = line.match(/^\s*\['([^']+)',\s*'([^']+)',\s*(-?\d+),\s*'/);
  if (m) rows.push({ name: m[1], category: m[2], value: Number(m[3]) });
}
ok('身份条目数 > 140', rows.length > 140, `实际 ${rows.length}`);

const byName = new Map(rows.map((r) => [r.name, r]));
const v = (name) => byName.get(name)?.value;

// 玩家点名的「正常身份」：必须 0
for (const name of ['保洁员', '小区保安', '农户之子', '渔家子', '非贵族平民', '便利店夜班店员', '快递分拣员', '菜场摊主']) {
  ok(`普通身份「${name}」为 0`, v(name) === 0, `实际 ${v(name)}`);
}

// 有优势的：正数
for (const name of ['急诊科医生', '程序员', '律师', '王府世子', '真传弟子', '内门弟子']) {
  ok(`优势身份「${name}」为正（消耗）`, v(name) > 0, `实际 ${v(name)}`);
}

// 有弊端/低贱的：负数
for (const name of ['沦为奴隶', '乞儿', '拾荒者', '待业青年', '逃奴']) {
  ok(`劣势身份「${name}」为负（返还）`, v(name) < 0, `实际 ${v(name)}`);
}

// 全表区间：返还上限 10、消耗上限 20
const outOfRange = rows.filter((r) => r.value < -10 || r.value > 20);
ok('全部落在 [-10, 20]', outOfRange.length === 0, outOfRange.map((r) => `${r.name}=${r.value}`).join('、'));

// 分类整体方向：权贵全正、贱籍全负
const nobles = rows.filter((r) => r.category === '权贵世家');
const slaves = rows.filter((r) => r.category === '贱籍奴役');
ok('权贵世家全部为正', nobles.every((r) => r.value > 0), nobles.filter((r) => r.value <= 0).map((r) => r.name).join('、'));
ok('贱籍奴役全部为负', slaves.every((r) => r.value < 0), slaves.filter((r) => r.value >= 0).map((r) => r.name).join('、'));

// 普通营生（凡俗平民）不该再出现大额返还
const commoners = rows.filter((r) => r.category === '凡俗平民');
ok('凡俗平民没有返还项', commoners.every((r) => r.value >= 0), commoners.filter((r) => r.value < 0).map((r) => r.name).join('、'));
// 凡俗平民里允许「靠手艺吃饭」的轻微优势（打铁匠、药铺帮工、坐堂大夫），但不能成大额消耗
ok('凡俗平民最大消耗 ≤ 4', commoners.every((r) => r.value <= 4), commoners.filter((r) => r.value > 4).map((r) => r.name).join('、'));

// ---------------------------------------------------------------- 第三部分
console.log('\n[三] 计算方向：正数消耗、负数返还');

const storeSrc = fs.readFileSync(path.join(ROOT, 'src/app/stores/characterCreationStore.ts'), 'utf8');
ok('store 用减法计入身份点数', /points\s*-=\s*identityPointAdjustment/.test(storeSrc));

const extrasSrc = fs.readFileSync(path.join(ROOT, 'src/shared/data/creationExtras.ts'), 'utf8');
ok('clamp 区间是 [-返还上限, +消耗上限]', /Math\.max\(\s*-IDENTITY_REFUND_MAX\s*,\s*Math\.min\(\s*IDENTITY_COST_MAX/.test(extrasSrc));
ok('词条文案不再出现「返还 N 点」', !/返还 \$\{-cost\} 点/.test(extrasSrc));

// 模拟计算：200 点，属性 85，出身 5，灵根 100，境界 2，身份 +2（消耗），词条 +10（消耗）
const remaining = 200 - 85 - 5 - 100 - 2 - 2 - 10;
ok('结算示例：200-85-5-100-2-(+2)-(+10) = -4', remaining === -4, `实际 ${remaining}`);

// ---------------------------------------------------------------- 第四部分
console.log('\n[四] 境界不能被灵根调整吞掉（先选境界、再补灵根）');

const step4Src = fs.readFileSync(
  path.join(ROOT, 'src/ui/components/character-creation/Step4_SpiritRootSelection.vue'),
  'utf8',
);
const step7Src = fs.readFileSync(
  path.join(ROOT, 'src/ui/components/character-creation/Step7_Preview.vue'),
  'utf8',
);

// 压回凡人之前必须先把玩家选的境界记下来，否则解锁后无从还原
ok(
  'store.setElementPoints 压回凡人前记下境界',
  /rememberRealmChoice\(characterPayload\.value\.realm\);[\s\S]{0,120}characterPayload\.value\.realm = DEFAULT_REALM_LABEL/.test(storeSrc),
);
ok('store 暴露 lastRealmChoice', /lastRealmChoice, rememberRealmChoice/.test(storeSrc));
ok('Step4 解锁时按 lastRealmChoice 还原', /store\.lastRealmChoice[\s\S]{0,200}syncRealmToPayload\(\)/.test(step4Src));
ok('Step4 年龄锁压回前也记一笔', /store\.rememberRealmChoice\(`\$\{selectedRealmName\.value\}/.test(step4Src));
ok('Step7 年龄改回六岁后还原境界', /canSenseQiAt\(store\.characterPayload\.current_age\)[\s\S]{0,300}store\.lastRealmChoice/.test(step7Src));

fs.rmSync(TMP, { recursive: true, force: true });

console.log(`\n创角点数回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
