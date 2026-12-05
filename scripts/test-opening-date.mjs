/**
 * 开局年月日回归
 *
 * 锁两件事：
 *   1. 打字时只过滤非数字、不夹取 —— 否则「清空瞬间写回 1」，再接一个 3 就成了 13，
 *      月份永远只能输 0/1/2（用户 2026-12-04 报的就是这个）。
 *   2. 开局年下限是 1 年 1 月 1 日，出生年可以是 0 / 负数，且负年份的生辰不会被当成占位值重摇。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-opening-date');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
for (const f of ['src/shared/utils/openingDate.ts', 'src/engine/rules/character/lifespanCalculator.ts']) {
  fs.copyFileSync(path.join(root, f), path.join(outDir, path.basename(f)));
}

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'openingDate.ts'),
    path.join(outDir, 'lifespanCalculator.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
);

const D = await import(pathToFileURL(path.join(outDir, 'openingDate.js')).href);
const L = await import(pathToFileURL(path.join(outDir, 'lifespanCalculator.js')).href);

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

console.log('\n[一] 打字过程不夹取，3~9 的月份输得进去');
check('月份 3 可以直接落值', D.openingPartInRange('month', '3'), 3);
check('月份 9 可以直接落值', D.openingPartInRange('month', '9'), 9);
check('月份 12 落值', D.openingPartInRange('month', '12'), 12);
check('月份 13 先不写回（等失焦夹）', D.openingPartInRange('month', '13'), null);
check('空串不写回', D.openingPartInRange('month', ''), null);
check('年份 1 可以落值（1 年 1 月 1 日）', D.openingPartInRange('year', '1'), 1);
check('年份 0 不落值', D.openingPartInRange('year', '0'), null);
check('日 30 落值', D.openingPartInRange('day', '30'), 30);
check('日 31 不落值', D.openingPartInRange('day', '31'), null);

console.log('\n[二] 失焦收口与整组夹取');
check('粘贴「1,000 年」能救回 1000', D.digitsOnly('1,000 年'), '1000');
check('月份 13 失焦夹成 12', D.clampOpeningPart('month', '13', 1), 12);
check('月份空值回落 1', D.clampOpeningPart('month', '', 1), 1);
check('年份空值回落 1', D.clampOpeningPart('year', '', 1), 1);
check('非法年份回落 1', D.clampOpeningPart('year', 'abc', D.OPENING_YEAR_MIN), 1);
check(
  '整组夹取',
  D.clampOpeningDate({ 年: 0, 月: 0, 日: 31 }),
  { 年: 1, 月: 1, 日: 30 },
);
check('开局年下限是 1', D.OPENING_YEAR_MIN, 1);

console.log('\n[三] 出生年可为负，且不会被当成占位值');
check('负年份的真实生辰算真的', L.hasRealBirthday({ 年: -19, 月: 5, 日: 12 }), true);
check('0 年正月初一仍是占位值', L.hasRealBirthday({ 年: 0, 月: 1, 日: 1 }), false);
check(
  '开局 1 年、年龄 1 岁 → 出生年 0 也能反推',
  L.birthdateFromAgeWithBirthday(1, { 年: 1, 月: 1, 日: 1, 小时: 0, 分钟: 0 }, { 月: 5, 日: 12 }).年,
  -1,
);
check(
  '开局 1 年、年龄 20 岁、生日已过 → 出生年 -19（读回来正好 20 岁）',
  L.birthdateFromAgeWithBirthday(20, { 年: 1, 月: 6, 日: 1, 小时: 0, 分钟: 0 }, { 月: 5, 日: 12 }).年,
  -19,
);

console.log('\n[四] 接线（源码静态检查）');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const step7 = read('src/ui/components/character-creation/Step7_Preview.vue');
check('日期输入改成文本 + 数字键盘', (step7.match(/inputmode="numeric"/g) || []).length >= 3, true);
check('日期输入不再用 type="number"', /class="date-input"[\s\S]{0,80}type="number"/.test(step7), false);
check('失焦与回车都收口', (step7.match(/@blur="commitOpeningTime"/g) || []).length >= 3, true);
check('输入框不再用 v-model.number 直连', /v-model\.number="store\.characterPayload\.开局时间/.test(step7), false);
check('开局日期文案里不再有「仙道」', /仙道[\s\S]{0,12}年[\s\S]{0,12}月[\s\S]{0,12}日/.test(step7), false);
const creation = read('src/ui/views/CharacterCreation.vue');
check('提交校验的下限改成 1 年', creation.includes('Number(openingTime.年) < 1'), true);
check('提交校验不再要求「年龄 + 1」', creation.includes('yearFloor'), false);
const init = read('src/engine/setup/characterInitialization.ts');
check('初始化不再把开局年抬到「年龄 + 1」', init.includes('Math.max(Math.round(age) + 1'), false);
check('初始化年份下限为 1', init.includes('Math.max(1, Math.round(year))'), true);
const prompts = read('src/engine/prompt/assembly/tasks/characterInitializationPrompts.ts');
check('给模型的开局时间不再带「仙道」前缀', /`仙道 \$\{openingTime\.年\}/.test(prompts), false);

console.log(`\n开局日期回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
