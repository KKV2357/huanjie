/**
 * 界面模式回归（src/constants/uiModes.ts + 几处接线）
 *
 * 锁的是「三档模式」的语义：
 *   · 默认是日常（xianxia）
 *   · 只有日常与黑夜在开始界面铺背景图
 *   · 老配置里的 auto / huanjie 归一到默认，而不是掉回简洁
 *   · 接线没漏：首页按模式决定背景、首帧脚本默认日常、两处设置都写「简洁/日常/黑夜」
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-modes');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(path.join(root, 'src/shared/constants/uiModes.ts'), path.join(outDir, 'uiModes.ts'));

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'uiModes.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
);

const M = await import(pathToFileURL(path.join(outDir, 'uiModes.js')).href);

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

console.log('\n[一] 默认与命名');
check('默认模式是日常', M.DEFAULT_UI_MODE, 'xianxia');
check('四档顺序：简洁 → 日常 → 黑夜 → 档案', M.UI_MODE_CYCLE, ['light', 'xianxia', 'dark', 'archive']);
check(
  '名称',
  M.UI_MODES.map((m) => m.name),
  ['简洁模式', '日常模式', '黑夜模式', '档案模式'],
);
check(
  '短名',
  M.UI_MODES.map((m) => m.short),
  ['简洁', '日常', '黑夜', '档案'],
);

console.log('\n[二] 开始界面是否有背景图');
check('简洁不带图', M.hasHomeArt('light'), false);
check('日常带图', M.hasHomeArt('xianxia'), true);
check('黑夜带图', M.hasHomeArt('dark'), true);
check('档案不带图（素笺不压宣传图）', M.hasHomeArt('archive'), false);

console.log('\n[三] 归一化');
check('合法值原样返回', M.normalizeUiMode('dark'), 'dark');
check('档案模式也认', M.normalizeUiMode('archive'), 'archive');
check('老值 auto 归到默认', M.normalizeUiMode('auto'), 'xianxia');
check('老值 huanjie 归到默认', M.normalizeUiMode('huanjie'), 'xianxia');
check('认不出的返回 null（调用方保留原值）', M.normalizeUiMode('paper'), null);
check('空值返回 null', M.normalizeUiMode(null), null);
check('暗底标记只给黑夜', M.UI_MODES.filter((m) => m.dark).map((m) => m.id), ['dark']);

console.log('\n[四] 接线（源码静态检查）');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const useTheme = read('src/app/composables/useTheme.ts');
check('主题读取默认取 DEFAULT_UI_MODE', useTheme.includes('return DEFAULT_UI_MODE'), true);
check('colorScheme 按 meta.dark 判定', useTheme.includes('uiModeMeta(theme).dark'), true);
const home = read('src/ui/views/ModeSelection.vue');
check('首页背景按模式开关', home.includes('v-if="homeHasArt"'), true);
check('简洁模式单列铺满', home.includes('home--plain'), true);
const html = read('index.html');
check('首帧脚本默认日常', html.includes("const next = known ? theme : 'xianxia'"), true);
const panel = read('src/ui/components/dashboard/SettingsPanel.vue');
check('设置弹层写「简洁/日常/黑夜/档案」', /label: '简洁'[\s\S]{0,120}label: '日常'[\s\S]{0,120}label: '黑夜'[\s\S]{0,120}label: '档案'/.test(panel), true);
const page = read('src/ui/views/game/SettingsPage.vue');
check('设置页写「简洁模式/日常模式/黑夜模式/档案模式」', /label: '简洁模式'[\s\S]{0,140}label: '日常模式'[\s\S]{0,140}label: '黑夜模式'[\s\S]{0,140}label: '档案模式'/.test(page), true);
const xianxia = read('src/ui/styles/theme-xianxia.css');
check('日常模式有开始界面装饰', xianxia.includes(".home-title::after"), true);
check('日常模式正文分色四档齐全', /--gm-text-env:[\s\S]{0,220}--gm-text-quote:/.test(xianxia), true);

// 档案模式：令牌必须自成一套，且被入口加载；地图也要有对应调色板，否则切过去没颜色
const archive = read('src/ui/styles/theme-archive.css');
check('档案主题选择器正确', archive.includes(":root[data-theme='archive']"), true);
check('档案主题四组令牌齐全', /--ui-bg:[\s\S]{0,4000}--cc-text:[\s\S]{0,4000}--gm-paper-bg:[\s\S]{0,4000}--gm-text-dialogue:/.test(archive), true);
const mainTs = read('src/main.ts');
check('档案主题在入口加载', /theme-xianxia\.css'[\s\S]{0,200}theme-archive\.css'/.test(mainTs), true);
const mapMgr = read('src/engine/rules/world/gameMapManager.ts');
check('地图有档案调色板', /archive: \{[\s\S]{0,400}continentLabel/.test(mapMgr), true);

console.log(`\n界面模式回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
