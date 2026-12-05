/**
 * [指令修复] 状态效果的字段漂移兜底
 *
 * 背景（2026-11-25 实测）：
 *   用项目真实的第 2 步提示词跑 autoclawcn:zai_auto-fast，
 *   同一段正文两次输出：
 *     {"名称":"左臂狼爪抓伤","生成时间":"辰时三刻","持续时间":2880}
 *     {"名称":"轻伤","生成时间":"辰时三刻","持续分钟":480}
 *   字段名和类型都不符合存档结构 → validateStatusEffectObject 判无效 →
 *   整条进 rejectedCommands。玩家看到的是「受伤了但状态栏空的」。
 *
 * 这里锁住 repairStatusEffectCommand 的行为：
 *   只做无损映射，拿不到时间就不硬填，绝不假装成功。
 *
 * 用法：node scripts/test-cmd-value-repair.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-cmdvalue');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// 单文件编译：源文件里只有 `import type { TavernCommand }`，
// 但 tsc 仍会顺着类型来源把整棵依赖树（含 png 资源）拉进来，
// 所以复制一份出来把 import 换成同目录 stub —— 类型在运行时不存在，不影响被测逻辑。
const srcFile = path.join(root, 'src/engine/settle/commandValueValidator.ts');
const localSrc = path.join(outDir, 'commandValueValidator.ts');
// 别名统一折成同目录相对路径：`@/schema/AIGameMaster` 换桩，其余只留末段文件名
fs.writeFileSync(
  localSrc,
  fs
    .readFileSync(srcFile, 'utf8')
    .replace("from '@/schema/AIGameMaster'", "from './stubTypes'")
    .replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1'")
);
fs.writeFileSync(
  path.join(outDir, 'stubTypes.ts'),
  ['export type TavernCommand = { action?: string; key?: string; value?: any }', ''].join('\n')
);
// commandValueValidator 现在会先就地补全物品指令（2026-11-26），把它依赖的
// itemCommands.ts 一起拷进来，否则 tsc 会因相对 import 找不到模块直接报错。
// 该文件内部也改用了 `@/` 别名，同样折回同目录。
fs.writeFileSync(
  path.join(outDir, 'itemCommands.ts'),
  fs
    .readFileSync(path.join(root, 'src/engine/rules/item/itemCommands.ts'), 'utf8')
    .replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1'")
);

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    localSrc,
    '--target', 'es2022',
    '--module', 'esnext',
    '--moduleResolution', 'node',
    '--skipLibCheck',
    '--outDir', outDir,
  ],
  { cwd: root, stdio: 'inherit' },
);

// tsc 输出的 ESM 里相对 import 不带后缀（webpack 认、Node 不认），补成 .js 再 import
const compiledPath = path.join(outDir, 'commandValueValidator.js');
fs.writeFileSync(
  compiledPath,
  fs.readFileSync(compiledPath, 'utf8').replace(/from '\.\/itemCommands'/g, "from './itemCommands.js'"),
);

const mod = await import(pathToFileURL(compiledPath).href);
const { repairStatusEffectCommand, validateAndRepairCommandValue } = mod;

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const NOW = { 年: 3, 月: 5, 日: 12, 小时: 11, 分钟: 30 };
const push = (value) => ({ action: 'push', key: '角色.效果', value });
const valid = (cmd) => validateAndRepairCommandValue(cmd).valid;

console.log('\n[一] 模型实际输出过的两种写法，修完必须能通过校验');

{
  const a = push({ 名称: '左臂狼爪抓伤', 描述: '铁背狼爪所伤', 生成时间: '辰时三刻', 持续时间: 2880 });
  const notesA = repairStatusEffectCommand(a, { currentGameTime: NOW });
  ok('别名 名称→状态名称', a.value.状态名称 === '左臂狼爪抓伤');
  ok('别名 描述→状态描述', a.value.状态描述 === '铁背狼爪所伤');
  ok('别名 持续时间→持续时间分钟', a.value.持续时间分钟 === 2880);
  ok('旧字段被清掉（不留脏数据）', !('持续时间' in a.value));
  ok('生成时间字符串→时间对象', a.value.生成时间?.小时 === 11 && a.value.生成时间?.日 === 12);
  ok('类型缺失时补 debuff', a.value.类型 === 'debuff');
  ok('修完能通过校验', valid(a), JSON.stringify(a.value));
  ok('有修正记录（便于排查）', notesA.length >= 4, JSON.stringify(notesA));

  const b = push({ 名称: '轻伤', 生成时间: '辰时三刻', 持续分钟: 480 });
  repairStatusEffectCommand(b, { currentGameTime: NOW });
  ok('别名 持续分钟→持续时间分钟', b.value.持续时间分钟 === 480);
  ok('第二种写法也能通过校验', valid(b), JSON.stringify(b.value));
}

console.log('\n[二] 数字字符串要转成数字');

{
  const c = push({ 状态名称: '中毒', 类型: 'debuff', 状态描述: '蛇毒', 生成时间: { ...NOW }, 持续时间: '480' });
  repairStatusEffectCommand(c, { currentGameTime: NOW });
  ok('"480" → 480', c.value.持续时间分钟 === 480 && typeof c.value.持续时间分钟 === 'number');
  ok('通过校验', valid(c));
}

console.log('\n[三] 生成时间只写了一半');

{
  const d = push({ 状态名称: '虚弱', 类型: 'debuff', 状态描述: '气力不济', 生成时间: { 小时: 5, 分钟: 0 }, 持续时间分钟: 60 });
  repairStatusEffectCommand(d, { currentGameTime: NOW });
  ok('补齐 年/月/日', d.value.生成时间.年 === 3 && d.value.生成时间.月 === 5 && d.value.生成时间.日 === 12);
  ok('保留原有 小时/分钟', d.value.生成时间.小时 === 5 && d.value.生成时间.分钟 === 0);
  ok('通过校验', valid(d));
}

console.log('\n[四] 拿不到当前游戏时间时不许假装成功');

{
  const e = push({ 名称: '重伤', 描述: '胸口挨了一掌', 持续时间: 600 });
  repairStatusEffectCommand(e, {}); // 没有 currentGameTime
  ok('不硬填生成时间', e.value.生成时间 === undefined);
  ok('仍然判无效（不掩盖问题）', !valid(e), JSON.stringify(e.value));
}

console.log('\n[五] 不要动其它指令');

{
  const f = { action: 'add', key: '角色.属性.血量.当前', value: -30 };
  const before = JSON.stringify(f);
  const notes = repairStatusEffectCommand(f, { currentGameTime: NOW });
  ok('非 push 角色.效果 的指令原样不动', JSON.stringify(f) === before && notes.length === 0);

  const g = push({ 状态名称: '护体真气', 类型: 'buff', 状态描述: '真气外放', 生成时间: { ...NOW }, 持续时间分钟: 30 });
  const snapshot = JSON.stringify(g.value);
  const notesG = repairStatusEffectCommand(g, { currentGameTime: NOW });
  ok('本来就合规的对象不被改动', JSON.stringify(g.value) === snapshot && notesG.length === 0);
}

console.log(`\n指令修复回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
