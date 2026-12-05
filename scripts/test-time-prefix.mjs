/**
 * 纪年不再带「仙道」前缀（2026-12-04，用户要求「全站去掉仙道前缀」）
 *
 * 锁三件事：
 *   1. 显示/正文/记忆三处拼出来的时间都是「1000年2月3日 09:00」，没有「仙道」两字
 *   2. 旧档的「【仙道1000年…】」仍然认得出：换前缀、拆前缀、解析记忆都能处理
 *   3. 源码里不再有把「仙道」拼进时间的地方（防止以后又加回来）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-time-prefix');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
for (const f of ['src/engine/rules/world/gameClock.ts', 'src/engine/memory/memoryMeta.ts', 'src/engine/prompt/narrativePrefix.ts']) {
  fs.copyFileSync(path.join(root, f), path.join(outDir, path.basename(f)));
}

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'gameClock.ts'),
    path.join(outDir, 'memoryMeta.ts'),
    path.join(outDir, 'narrativePrefix.ts'),
    '--module',
    'esnext',
    '--target',
    'es2020',
    '--moduleResolution',
    'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
);

for (const file of fs.readdirSync(outDir)) {
  if (!file.endsWith('.js')) continue;
  const p = path.join(outDir, file);
  const src = fs.readFileSync(p, 'utf8');
  const patched = src.replace(/from '(\.{1,2}\/[^']+?)'/g, (m, spec) => (spec.endsWith('.js') ? m : `from '${spec}.js'`));
  if (patched !== src) fs.writeFileSync(p, patched);
}

// gameDisplay 依赖 @/ 别名，运行不起来就只静态检查它
const C = await import(pathToFileURL(path.join(outDir, 'gameClock.js')).href + `?v=${Date.now()}`);
const M = await import(pathToFileURL(path.join(outDir, 'memoryMeta.js')).href + `?v=${Date.now()}`);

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

const t = { 年: 1000, 月: 2, 日: 3, 小时: 9, 分钟: 5 };

console.log('\n[一] 显示与正文前缀都不带「仙道」');
check('顶栏/回合印记', C.formatGameTimeLabel(t), '1000年2月3日 09:05');
check('正文前缀', C.gameTimePrefix(t), '【1000年2月3日 09:05】');
check('自定义标签仍可加前缀', C.formatGameTimeLabel(t, { 前缀: '仙历' }), '仙历1000年2月3日 09:05');
check('缺时间返回空串', C.formatGameTimeLabel(null), '');

console.log('\n[二] 旧档带「仙道」的前缀仍然认');
check('换新前缀', C.withTimePrefix('【仙道1000年2月3日 09:05】他推门进来。', '【1000年2月4日 10:00】'), '【1000年2月4日 10:00】他推门进来。');
check('新格式互相替换', C.withTimePrefix('【1000年2月3日 09:05】他推门进来。', '【1000年2月4日 10:00】'), '【1000年2月4日 10:00】他推门进来。');
check('【环境…】不误伤', C.withTimePrefix('【环境：雨】他推门进来。', '【1000年2月4日 10:00】'), '【1000年2月4日 10:00】【环境：雨】他推门进来。');
check('旧记忆改时间', C.retimeMemoryEntry('【仙道1000年2月3日 09:05 · 藏经阁】读到一页残卷。', '【仙道1000年2月3日 09:05】', C.gameTimePrefix(t)), '【1000年2月3日 09:05 · 藏经阁】读到一页残卷。');

console.log('\n[三] 记忆的时间文本与解析');
check('记忆时间文本不带前缀', M.formatGameTime(t), '1000年2月3日 09:05');
const legacy = M.parseMemoryEntry('【仙道1000年2月3日 09:05 · 木曾山居】我劈了一上午柴');
check('旧档时间剥掉「仙道」', legacy.time, '1000年2月3日 09:05');
check('日期键照旧', legacy.dateKey, '1000-2-3');
check('地点照旧', legacy.place, '木曾山居');
check('正文照旧', legacy.text, '我劈了一上午柴');
const fresh = M.parseMemoryEntry('【1000年2月3日 09:05 · 木曾山居】我劈了一上午柴');
check('新格式解析一致', [fresh.time, fresh.dateKey, fresh.place], ['1000年2月3日 09:05', '1000-2-3', '木曾山居']);
check('带前缀的记忆条目', M.formatMemoryEntry({ time: M.formatGameTime(t), place: '木曾山居', text: '我劈柴' }), '【1000年2月3日 09:05 · 木曾山居】我劈柴');

console.log('\n[四] 源码里不再把「仙道」拼进时间');
const clockSrc = fs.readFileSync(path.join(root, 'src/engine/rules/world/gameClock.ts'), 'utf8');
const metaSrc = fs.readFileSync(path.join(root, 'src/engine/memory/memoryMeta.ts'), 'utf8');
const storeSrc = fs.readFileSync(path.join(root, 'src/app/stores/gameStateStore.ts'), 'utf8');
const topSrc = fs.readFileSync(path.join(root, 'src/ui/components/dashboard/TopBar.vue'), 'utf8');
const panelSrc = fs.readFileSync(path.join(root, 'src/ui/components/dashboard/MainGamePanel.vue'), 'utf8');
check('gameClock 的默认前缀不是仙道', /前缀 \?\? '仙道'/.test(clockSrc), false);
check('memoryMeta 不再输出「仙道…」', /return `仙道/.test(metaSrc), false);
check('短期记忆前缀不带仙道', /【仙道\$\{/.test(storeSrc), false);
check('顶栏不再传「仙道」标签', /前缀: t\('仙道'\)/.test(topSrc), false);
check('回合印记不再传「仙道」标签', /前缀: t\('仙道'\)/.test(panelSrc), false);
check('旧前缀仍被识别', /\(\?:仙道\|仙历\)/.test(clockSrc), true);
const displaySrc = fs.readFileSync(path.join(root, 'src/shared/utils/gameDisplay.ts'), 'utf8');
check('拆分前缀时剥掉「仙道/仙历」', /replace\(\/\^\(\?:仙道\|仙历\)/.test(displaySrc), true);
check('formatGameTime 默认不带前缀', /prefix = ''/.test(displaySrc), true);

console.log('\n[五] 正文前缀剥离：多段【】与旧「仙道/仙历」都剥干净');
const P = await import(pathToFileURL(path.join(outDir, 'narrativePrefix.js')).href + `?v=${Date.now()}`);
check('单段时间前缀', P.stripNarrativePrefix('【1000年2月3日 09:05】他推门进来。'), '他推门进来。');
check('时间 + 环境两段', P.stripNarrativePrefix('【1000年2月3日 09:05 · 木曾山居】【环境：雨夜】他推门进来。'), '他推门进来。');
check('三段前缀', P.stripNarrativePrefix('【1000年2月3日 09:05】【木曾山居】【雨】他推门进来。'), '他推门进来。');
check('旧档「仙道」前缀', P.stripNarrativePrefix('【仙道19年1月1日 09:47】他推门进来。'), '他推门进来。');
check('旧档「仙历」前缀', P.stripNarrativePrefix('【仙历19年1月1日 09:47】他推门进来。'), '他推门进来。');
check('无前缀剥残留「仙道」', P.stripNarrativePrefix('仙道19年1月1日 09:47 他推门进来。'), '19年1月1日 09:47 他推门进来。');
check('正文中间的【】是内容，不剥', P.stripNarrativePrefix('【1000年2月3日 09:05】他抬头【环境：雨夜】又低下头。'), '他抬头【环境：雨夜】又低下头。');
check('空值不报错', P.stripNarrativePrefix(undefined), '');
check('只剥一层（比对口径）', P.stripOneNarrativePrefix('【1000年2月3日 09:05】【环境：雨夜】他推门进来。'), '【环境：雨夜】他推门进来。');

console.log(`\n纪年前缀回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log('失败项：' + fails.join('；'));
  process.exit(1);
}
