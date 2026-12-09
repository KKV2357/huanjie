/**
 * 正文生图提示词回归
 *
 * 锁两件事：
 *   1. 正文插图和肖像用同一份子画风文字（imageStylePrompt），改模板时三处一起变；
 *   2. 画面依据只取本回合正文的一段，且会剥掉【时间】【环境】前缀，不会把整章塞进接口。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { addJsExtensions, resolveTmp, rewriteAliasSpecifiers } from './lib/testCompile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-sceneimage');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-sceneimage.json'], {
  cwd: root,
  stdio: 'inherit',
});
rewriteAliasSpecifiers(outDir, { jsExtension: true });
addJsExtensions(outDir);

const promptMod = await import(pathToFileURL(resolveTmp(outDir, 'sceneImagePrompt.js')).href + `?v=${Date.now()}`);
const templateMod = await import(pathToFileURL(resolveTmp(outDir, 'imageTemplates.js')).href + `?v=${Date.now()}`);
const { buildScenePrompt, sceneNarrativeExcerpt, sceneSize } = promptMod;
const { imageStylePrompt, DEFAULT_PORTRAIT_TEMPLATES } = templateMod;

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

// ── 1. 正文摘录：多层前缀要剥干净，超长要截断
check(
  '正文摘录剥掉【时间】【环境】两层前缀',
  sceneNarrativeExcerpt('【仙道三年五月】  【环境：山门夜雨】石阶尽头亮起一盏灯。'),
  '石阶尽头亮起一盏灯。',
);
check('空正文返回空串', sceneNarrativeExcerpt('   '), '');
check(
  '正文摘录按上限截断',
  sceneNarrativeExcerpt('甲'.repeat(900), 12),
  `${'甲'.repeat(12)}…`,
);
check('默认上限 600', sceneNarrativeExcerpt('乙'.repeat(700)).length, 601);

// ── 2. 画风文字与肖像共用同一份
const xianxiaTemplate = DEFAULT_PORTRAIT_TEMPLATES.templates.find((t) => t.genre === 'xianxia');
const xianxia = imageStylePrompt('xianxia');
check('默认仙侠画风取自肖像模板', xianxia, xianxiaTemplate.style);
check('未知画风回落到当前启用的模板', imageStylePrompt('unknown'), xianxiaTemplate.style);

const prompt = buildScenePrompt({
  narrative: '【仙道三年五月】  【环境：山门夜雨】石阶尽头亮起一盏灯。',
  styleKey: 'xianxia',
  styleText: xianxia,
  anchorText: '眉眼清冷，束发玉冠',
  characterName: '沈砚',
  location: '青云门山门',
});
check('子画风放在提示词最前面', prompt.startsWith(xianxia), true);
check('正文原文进入提示词', prompt.includes('石阶尽头亮起一盏灯。'), true);
check('前缀没有漏进提示词', prompt.includes('仙道三年五月'), false);
check('人物锚点进入提示词', prompt.includes('眉眼清冷，束发玉冠'), true);
check('人物位置进入提示词', prompt.includes('青云门山门'), true);
check('有画风一致约束', prompt.includes('严格沿用最前面的子画风'), true);
check('明确不是半身肖像', prompt.includes('不是人物半身肖像'), true);

// ── 3. 尺寸：正文优先横构图
check('未配置尺寸 → 横构图', sceneSize({}), '1216x832');
check('显式横图照用', sceneSize({ imageWidth: 1536, imageHeight: 1024 }), '1536x1024');
check('竖图配置不套到正文', sceneSize({ imageWidth: 832, imageHeight: 1216 }), '1216x832');

console.log(`\n总计 ${pass + fails.length} 项：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) process.exit(1);
