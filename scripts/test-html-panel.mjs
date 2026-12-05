/**
 * 整页 HTML 面板剥离回归（src/utils/htmlPanelStrip.ts）
 *
 * 背景：酒馆剧本要求模型每楼吐一整页 HTML 面板，本作正文只显示文字，
 * 剥不干净就会把整页源码糊在正文里（用户实测截图）。
 * 这里固定住三条口径：整页文档要摘掉、零散标签不能动、正文要说的话不能丢。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-html-panel');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(path.join(root, 'src/shared/utils/htmlPanelStrip.ts'), path.join(outDir, 'htmlPanelStrip.ts'));

execFileSync(
  process.execPath,
  [path.join(root, 'node_modules/typescript/bin/tsc'), path.join(outDir, 'htmlPanelStrip.ts'), '--module', 'esnext', '--target', 'es2020', '--moduleResolution', 'node', '--skipLibCheck'],
  { cwd: root, stdio: 'inherit' },
);

const H = await import(pathToFileURL(path.join(outDir, 'htmlPanelStrip.js')).href);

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

// 造一整页够长的 HTML 面板（酒馆楼层前端那类）
const panel = (title = '浪潮创作规划') => [
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
  `<style>body{font:16px/1.7 "LXGW WenKai",sans-serif;color:#153844}${'.x{color:#903e32}'.repeat(40)}</style>`,
  '</head><body>',
  `<details><summary>${title}</summary><div>正在读取本楼内容……</div></details>`,
  '<script>function read(){return getChatMessages(getCurrentMessageId())}</script>',
  '</body></html>',
].join('\n');

console.log('\n[一] 围栏整页文档');
check('```html 围栏被摘掉', H.stripHtmlSurfacePanels('```html\n' + panel() + '\n```'), '');
check('无语言标记的围栏也摘', H.stripHtmlSurfacePanels('```\n' + panel() + '\n```'), '');
check('围栏后紧跟正文，正文留下', H.stripHtmlSurfacePanels('```html\n' + panel() + '\n```\n\n他推门走了出去。'), '他推门走了出去。');
check('正文在前的也留下', H.stripHtmlSurfacePanels('他推门走了出去。\n\n```html\n' + panel() + '\n```'), '他推门走了出去。');

console.log('\n[二] 裸整页文档');
check('无围栏 doctype 文档被摘', H.stripHtmlSurfacePanels(panel()), '');
check('无 doctype 的 <html> 文档被摘', H.stripHtmlSurfacePanels(panel().replace('<!doctype html>', '')), '');

console.log('\n[三] 不该动的东西');
const codeSnippet = '```html\n<div class="a">三行小片段</div>\n```';
check('短 HTML 片段保留', H.stripHtmlSurfacePanels(codeSnippet), codeSnippet);
check('普通正文原样', H.stripHtmlSurfacePanels('他抬头看了看天色，转身回了屋。'), '他抬头看了看天色，转身回了屋。');
const longNarrative = '他抬头看了看天色，转身回了屋。'.repeat(20) + '窗外下着雨。<html> 这个词出现在正文里。';
check('长正文里提到 <html> 不动', H.stripHtmlSurfacePanels(longNarrative), longNarrative);
check('空串安全', H.stripHtmlSurfacePanels(''), '');

console.log('\n[四] 判断函数');
check('有整页面板 → true', H.containsHtmlSurfacePanel('```html\n' + panel() + '\n```'), true);
check('纯正文 → false', H.containsHtmlSurfacePanel('他抬头看了看天色。'), false);
check('短 HTML 片段 → false', H.containsHtmlSurfacePanel(codeSnippet), false);

console.log('\n[五] 收尾与机器标记');
// 实测的原样：面板收口了，但后面又开了一个围栏、面板没写完整，最后忘收 ```
const warped = '```html\n' + panel('创作规划') + '\n```\n> **🕰 起：乾元历90000年4月12日 10:15:00** <!--wave-clock:1|1|中洲东境|常态|常规-->\n```html\n' + panel('正文面板').replace(/<\/html>\s*$/, '') + '\n```html';
check('悬空围栏不留在正文', H.stripHtmlSurfacePanels(warped), '> **🕰 起：乾元历90000年4月12日 10:15:00**');
check('HTML 注释被摘掉', H.stripHtmlSurfacePanels('他抬头。<!--wave-clock:1|1|中洲东境-->'), '他抬头。');
check('空围栏对不留在正文', H.stripHtmlSurfacePanels('他抬头。\n\n```html\n```'), '他抬头。');

console.log(`\nhtml-panel: ${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log('失败项：' + fails.join('、'));
  process.exit(1);
}
