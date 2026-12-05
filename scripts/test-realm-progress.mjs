/**
 * 境界进度口径回归（2026-12-05，用户报「同一角色左右两侧显示不一致」）
 *
 * 背景：右侧栏读存档的「下一级所需」，人物属性页读 constants/cultivationRequirement 的表。
 * 同一份存档（金丹初期，当前进度 888，存档里「下一级所需」是旧的 1000）算出来
 * 右栏 89%、属性页 5%。现在两处共用 engine/rules/character/realmProgress。
 *
 * 锁这几件事：
 *   1. 需求以表为准，存档里的「下一级所需」只在境界名认不出时兜底
 *   2. 三个小阶段的表值分别是 18500 / 27750 / 37000，不串位
 *   3. 百分比封顶 0–100，负进度按 0 算，超出需求按 100 算
 *   4. 90% 起「可冲刺」，满 100%「可突破」
 *   5. 未知境界/凡人回落到 MORTAL_PROGRESS_COST，不返回 0（否则界面显示「等待仙缘」）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { addJsExtensions, resolveTmp, rewriteAliasSpecifiers } from './lib/testCompile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-realm');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-realm.json'], {
  cwd: root,
  stdio: 'inherit',
});

rewriteAliasSpecifiers(outDir, { jsExtension: true });
addJsExtensions(outDir);

const mod = await import(pathToFileURL(resolveTmp(outDir, 'realmProgress.js')).href + `?v=${Date.now()}`);
const { realmProgressOf } = mod;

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

// ── 1. 用户报的那份存档：金丹初期，888 点，存档里「下一级所需」是错的 1000
const reported = realmProgressOf({ 名称: '金丹', 阶段: '初期', 当前进度: 888, 下一级所需: 1000 });
check('金丹初期 888 点，需求取表值 18500（不是存档的 1000）', reported.need, 18500);
check('金丹初期 888 点 → 5%（原先右栏错算成 89%）', reported.percent, 5);
check('金丹初期 888 点 → cur 原样 888', reported.cur, 888);
check('金丹初期 888 点 → 有进度可用', reported.hasProgress, true);
check('金丹初期 888 点 → 无标记', reported.flag, '');

// ── 2. 三个小阶段的表值不串位
check('金丹中期需求 27750', realmProgressOf({ 名称: '金丹', 阶段: '中期' }).need, 27750);
check('金丹后期需求 37000', realmProgressOf({ 名称: '金丹', 阶段: '后期' }).need, 37000);
check('练气初期需求 1660', realmProgressOf({ 名称: '练气', 阶段: '初期' }).need, 1660);
check('阶段缺省按初期（筑基 → 3700）', realmProgressOf({ 名称: '筑基' }).need, 3700);

// ── 3. 边界：负进度、超需求、正好 90%
check('负进度按 0%', realmProgressOf({ 名称: '金丹', 阶段: '初期', 当前进度: -500 }).percent, 0);
check('超出需求封顶 100%', realmProgressOf({ 名称: '金丹', 阶段: '初期', 当前进度: 999999 }).percent, 100);
check('正好 90% → 可冲刺', realmProgressOf({ 名称: '金丹', 阶段: '初期', 当前进度: 16650 }).flag, '可冲刺');
check('89% 不标记', realmProgressOf({ 名称: '金丹', 阶段: '初期', 当前进度: 16465 }).flag, '');
check('满值 → 可突破', realmProgressOf({ 名称: '金丹', 阶段: '初期', 当前进度: 18500 }).flag, '可突破');
check('进度为 0 → 0%', realmProgressOf({ 名称: '金丹', 阶段: '初期' }).percent, 0);

// ── 4. 表里认不出的境界：回落到存档值
check(
  '未知境界回落存档的「下一级所需」',
  realmProgressOf({ 名称: '神藏境', 阶段: '初期', 当前进度: 500, 下一级所需: 1000 }).need,
  1000
);
check(
  '未知境界回落后的百分比',
  realmProgressOf({ 名称: '神藏境', 阶段: '初期', 当前进度: 500, 下一级所需: 1000 }).percent,
  50
);

// ── 5. 凡人/空值：走引气门槛 100，不是 0
check('凡人需求为引气门槛 100', realmProgressOf({ 名称: '凡人' }).need, 100);
check('空对象需求为引气门槛 100', realmProgressOf({}).need, 100);
check('null 不抛异常', realmProgressOf(null).need, 100);
check('字符串境界不抛异常', realmProgressOf('金丹').need, 100);

console.log(`\n总计 ${pass + fails.length} 项：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) process.exit(1);
