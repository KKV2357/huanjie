/**
 * 创意共享「分类 + 预览」回归：
 * 1) 摘要纯函数真的能把四类内容推成卡片标题 / 简介 / 标签；
 * 2) 预览行按类型摊字段、缺字段不报错；
 * 3) 页面确实接了分类胶囊、卡片网格与预览弹窗（少一处就退化回平铺列表）。
 *
 * 直接 `node scripts/test-share-browse.mjs`；内部会用 --experimental-strip-types
 * 重启一次自己，才能直接 import .ts 纯模块（该模块不依赖别名 / 浏览器环境）。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
if (!process.env.HJ_STRIP_TYPES) {
  const child = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', self],
    { stdio: 'inherit', env: { ...process.env, HJ_STRIP_TYPES: '1' } },
  );
  process.exit(child.status ?? 1);
}

const root = path.resolve(path.dirname(self), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { summarizeShare, summarizeEntry, previewRows } = await import(
  new URL('../src/shared/utils/shareSummary.ts', import.meta.url).href
);

let pass = 0;
const fails = [];
const check = (name, ok) => {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fails.push(name);
    console.log(`  FAIL ${name}`);
  }
};
const eq = (name, actual, expected) =>
  check(`${name}（实际 ${JSON.stringify(actual)}）`, actual === expected);

console.log('\n[一] 摘要：自定义世界');
{
  const one = summarizeShare('worldPack', [
    { name: '苍梧界', era: '上古', genre: '修仙', description: '云海之上有仙门三千' },
  ]);
  eq('单条标题取世界名', one.title, '苍梧界');
  eq('单条简介取 description', one.summary, '云海之上有仙门三千');
  eq('计数为 1', one.count, 1);
  check('标签含题材', one.tags.includes('修仙'));

  const many = summarizeShare('worldPack', [
    { name: '苍梧界', genre: '修仙', description: '' },
    { name: '幽冥域', genre: '仙侠', description: '万鬼夜行' },
  ]);
  eq('多条标题带数量', many.title, '苍梧界 等 2 个世界');
  eq('无简介时退化为名字串', many.summary, '苍梧界、幽冥域');
  check('两条题材都进标签', many.tags.includes('修仙') && many.tags.includes('仙侠'));
}

console.log('\n[二] 摘要：出身 / 词条 / 伙伴');
{
  const origin = summarizeShare('originSet', [
    { name: '剑冢弃徒', category: '门派', point_adjustment: -5, description: '被逐出师门的剑修', genre: '修仙' },
    { name: '海边渔家', category: '世俗', point_adjustment: 3, description: '', genre: '通用' },
  ]);
  eq('出身包标题带条数', origin.title, '出身包 · 2 条');
  eq('出身包简介取首条描述', origin.summary, '被逐出师门的剑修');
  check('出身标签含类别', origin.tags.includes('门派'));

  const entry = summarizeShare('entrySet', [
    { name: '剑心通明', tier: '天阶', cost: 30, description: '剑意不散', bonuses: ['剑法+2'], genre: '修仙' },
  ]);
  eq('词条包标题带条数', entry.title, '词条包 · 1 条');
  check('词条标签含品阶', entry.tags.includes('天阶'));

  const comp = summarizeShare('companion', [
    { name: '陆清羽', identity: '剑修', realm: '筑基', background: '话少，剑快，护短' },
  ]);
  eq('伙伴标题取姓名', comp.title, '陆清羽');
  eq('伙伴简介取背景', comp.summary, '话少，剑快，护短');
  check('伙伴标签含身份与境界', comp.tags.includes('剑修') && comp.tags.includes('筑基'));
}

console.log('\n[三] 摘要：容错');
{
  eq('空数组给出空包标题', summarizeShare('worldPack', []).title, '空内容包');
  eq('null 计数为 0', summarizeShare('entrySet', null).count, 0);
  eq('非数组对象不炸', summarizeShare('originSet', { name: 'x' }).count, 0);
  const long = summarizeShare('worldPack', [{ name: 'A', description: '剑'.repeat(200) }]);
  check('长简介截断并加省略号', long.summary.length === 77 && long.summary.endsWith('…'));
  const noName = summarizeShare('worldPack', [{ description: '只有描述' }]);
  eq('缺名字给占位', noName.title, '未命名世界');
}

console.log('\n[四] 单条摘要（一条内容一张卡）');
{
  eq('世界单条标题取名字', summarizeEntry('worldPack', { name: '苍梧界', description: '云海' }).title, '苍梧界');
  eq('出身单条标题取名字', summarizeEntry('originSet', { name: '剑冢弃徒', description: '被逐出师门' }).title, '剑冢弃徒');
  eq('词条单条标题取名字', summarizeEntry('entrySet', { name: '剑心通明', tier: '天阶' }).title, '剑心通明');
  eq('伙伴单条标题取名字', summarizeEntry('companion', { name: '陆清羽' }).title, '陆清羽');
  eq('单条计数固定为 1', summarizeEntry('worldPack', { name: '苍梧界' }).count, 1);
  eq('缺名字仍给占位', summarizeEntry('worldPack', { description: 'x' }).title, '未命名世界');
}

console.log('\n[五] 预览行');
{
  const world = previewRows('worldPack', [{ name: '苍梧界', era: '上古', genre: '修仙', description: '云海之上' }]);
  eq('世界一行一条', world.length, 1);
  eq('世界预览行顺序', world[0].lines.map((l) => l.label).join('/'), '年代/类型/简介');
  eq('世界预览首行为年代值', world[0].lines[0].value, '上古');

  const entry = previewRows('entrySet', [
    { name: '剑心通明', tier: '天阶', cost: 30, genre: '修仙', description: '剑意不散', bonuses: ['剑法+2', '身法+1'] },
  ]);
  const bonus = entry[0].lines.find((l) => l.label === '加成');
  eq('加成数组拼成顿号串', bonus.value, '剑法+2、身法+1');
  eq('消耗数字转字符串', entry[0].lines.find((l) => l.label === '消耗').value, '30');

  const sparse = previewRows('companion', [{ name: '无名', background: '' }]);
  eq('缺字段的行直接省略', sparse[0].lines.length, 0);
  eq('无名字给占位', previewRows('originSet', [{ description: 'x' }])[0].name, '未命名');
  eq('空包无行', previewRows('worldPack', []).length, 0);
}

console.log('\n[六] 页面接线');
{
  const page = read('src/ui/views/game/SharePage.vue');
  check('有主 tab（社区浏览 / 我的作品）', page.includes('社区浏览') && page.includes('我的作品'));
  check('有分类胶囊 + 计数', page.includes('cat-chip') && page.includes('countOf('));
  check('有搜索与排序', page.includes('search-input') && page.includes('sort-btn'));
  check('有卡片网格', page.includes('card-grid') && page.includes('share-card'));
  check('一条内容一张卡（整包在页面里拆开）', page.includes('entryCards') && page.includes('interface EntryCard'));
  check('卡片显示摘要与标签', page.includes('it.summary.title') && page.includes('tag-row'));
  check('有预览弹窗', page.includes('pv-mask') && page.includes('pv-panel'));
  check('预览只摊这一条', page.includes('previewRows(c.type, [c.entry])'));
  check('详情缓存命中就不重复请求', page.includes('if (card.entry) return') && page.includes('details.value'));
  check('导入只导这一条', page.includes('importEntries(card.pkg, [card.entry])'));
  check('摘要按并发补全', page.includes('hydrateSummaries') && page.includes('workers = 4'));
  check('保留导入与下载', page.includes('onImport') && page.includes('onDownload'));

  const comp = read('src/app/composables/useCreativeShare.ts');
  check('composable 转发摘要函数', /export \{ summarizeShare, summarizeEntry, previewRows \}/.test(comp));
  check('同步有并发锁（双开 / 重入不会连发两轮）', /let syncing = false/.test(comp) && /if \(syncing\) return/.test(comp));
  check('同步有 30 秒节流', comp.includes('SYNC_THROTTLE_MS'));
  check('页面从 composable 取摘要', /summarizeEntry,\s*\n\s*previewRows,/.test(page));
  const shared = read('src/shared/utils/shareSummary.ts');
  check('摘要模块不依赖浏览器 / 别名', !/@\//.test(shared) && !/localStorage|document\./.test(shared));
}

console.log(`\n${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log('失败项：' + fails.join(' | '));
  process.exit(1);
}
