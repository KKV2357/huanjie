/**
 * [物品落库] 物品指令的容错与 NPC 行囊写入
 *
 * 背景（用户 2026-11-26 反馈「正文里拿了东西，背包里却没有」）：
 *   1) validateItemObject 把 物品ID/名称/类型/品质{quality,grade}/数量/描述 六项都当必需，
 *      AI 写「名称+数量」就被整条拒绝 → 正文有、背包没有；
 *   2) NPC 行囊是对象字典不是数组，AI 对 `社交.关系.X.背包.物品` 写 push 会撞
 *      「PUSH操作要求数组类型」抛错，整条丢弃。
 *
 * 这里锁住 itemCommands 的两件事：缺字段按无损默认补齐、NPC 根写入拆成单件 set。
 *
 * 用法：node scripts/test-item-landing.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-item-landing');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(path.join(root, 'src/engine/rules/item/itemCommands.ts'), path.join(outDir, 'itemCommands.ts'));

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'itemCommands.ts'),
    '--target', 'es2022',
    '--module', 'esnext',
    '--moduleResolution', 'node',
    '--skipLibCheck',
    '--outDir', outDir,
  ],
  { cwd: root, stdio: 'inherit' },
);

const { repairItemValue, repairItemCommand, convertNpcInventoryRootCommand, parseItemPath, guessItemType, isItemDict } =
  await import(pathToFileURL(path.join(outDir, 'itemCommands.js')).href);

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

console.log('\n[一] 路径解析');

{
  ok('玩家物品', parseItemPath('角色.背包.物品.item_1')?.owner === '角色');
  ok('NPC 物品', parseItemPath('社交.关系.王心语.背包.物品.衣1')?.itemId === '衣1');
  ok('根路径没有 itemId', parseItemPath('社交.关系.王心语.背包.物品')?.itemId === null);
  ok('不是物品路径', parseItemPath('角色.属性.血量') === null);
  ok('物品子属性', parseItemPath('角色.背包.物品.item_1.数量') === null);
}

console.log('\n[二] 稀疏物品补全（AI 最常见的「名称+数量」）');

{
  const r = repairItemValue({ 名称: '牛奶', 数量: 2 }, 'item_a');
  ok('补出完整对象', r && r.value.物品ID === 'item_a');
  ok('数量保留 2', r.value.数量 === 2);
  ok('类型兜底为其他', r.value.类型 === '其他', r.value.类型);
  ok('品质补常见/1', r.value.品质.quality === '常见' && r.value.品质.grade === 1);
  ok('描述自动生成', typeof r.value.描述 === 'string' && r.value.描述.includes('牛奶'));
  ok('有补全记录', r.notes.length >= 3, JSON.stringify(r.notes));
}

{
  const r = repairItemValue({ 名称: '铁剑', 数量: '1' });
  ok('名称能看出类型=装备', r.value.类型 === '装备', r.value.类型);
  ok('"1" → 1', r.value.数量 === 1 && typeof r.value.数量 === 'number');
  ok('没给 key 也现发物品ID', typeof r.value.物品ID === 'string' && r.value.物品ID.startsWith('item_'));
}

{
  const r = repairItemValue({ 名称: '练气散', 品质: '普通' });
  ok('品质字符串→{quality,grade}', r.value.品质.quality === '普通' && r.value.品质.grade === 2);
}

{
  const r = repairItemValue('一盒火柴');
  ok('字符串物品也收', r && r.value.名称 === '一盒火柴');
  ok('字符串走其他', r.value.类型 === '其他');
}

console.log('\n[三] 猜不出来就不猜');

{
  ok('空对象不硬造', repairItemValue({}, 'item_x') === null);
  ok('只有数量没有名字，不造「未知物品」', repairItemValue({ 数量: 1 }, 'item_x') === null);
  ok('数字不是物品', repairItemValue(3, 'item_x') === null);
  ok('数组不是物品', repairItemValue([1, 2], 'item_x') === null);
  ok('guessItemType 不认识的返回其他', guessItemType('神秘的东西') === '其他');
  ok('丹/符/剑能认出来', guessItemType('回春丹') === '丹药'
    && guessItemType('火球符') === '符篆'
    && guessItemType('青锋剑') === '装备');
}

console.log('\n[四] 指令级补全');

{
  const cmd = { action: 'set', key: '角色.背包.物品.item_b', value: { 名称: '毛巾' } };
  const notes = repairItemCommand(cmd);
  ok('就地补全 value', cmd.value.物品ID === 'item_b' && cmd.value.数量 === 1 && notes.length > 0);
  ok('物品ID 用 key 里那个（不换新号）', cmd.value.物品ID === 'item_b');

  const sub = { action: 'set', key: '角色.背包.物品.item_b.数量', value: 3 };
  const before = JSON.stringify(sub);
  ok('子属性指令不动', repairItemCommand(sub).length === 0 && JSON.stringify(sub) === before);

  const addDur = { action: 'add', key: '角色.背包.物品.item_b.数量', value: -1 };
  ok('add 不改写', repairItemCommand(addDur).length === 0);
}

console.log('\n[五] NPC 行囊根写入 → 单件 set');

{
  const pushStr = { action: 'push', key: '社交.关系.王心语.背包.物品', value: '外套' };
  const out = convertNpcInventoryRootCommand(pushStr);
  ok('转成一条 set', out && out.length === 1 && out[0].action === 'set');
  ok('key 落在单件路径', out[0].key.startsWith('社交.关系.王心语.背包.物品.item_'), out[0].key);
  ok('不再是数组写入', !out[0].key.endsWith('.背包.物品'));

  const pushObj = { action: 'push', key: '社交.关系.王心语.背包.物品', value: { 名称: '牛奶', 数量: 1, 类型: '材料' } };
  const out2 = convertNpcInventoryRootCommand(pushObj);
  ok('push 对象也转成 set', out2 && out2.length === 1 && out2[0].value.物品ID);

  const dictSet = {
    action: 'set',
    key: '社交.关系.王心语.背包.物品',
    value: { 衣1: { 名称: '睡裙' }, 衣2: { 名称: '拖鞋' } },
  };
  const out3 = convertNpcInventoryRootCommand(dictSet);
  ok('整本行囊 set 展开成多条', out3 && out3.length === 2, JSON.stringify(out3?.map(o => o.key)));
  ok('每条各自带物品ID', out3.every(o => typeof o.value.物品ID === 'string'));

  ok('玩家根路径不归这里管', convertNpcInventoryRootCommand({ action: 'push', key: '角色.背包.物品', value: 'x' }) === null);
  ok('单件路径不重复转换', convertNpcInventoryRootCommand({ action: 'set', key: '社交.关系.王心语.背包.物品.衣1', value: { 名称: '睡裙' } }) === null);
  ok('拿不到名字就整条不转', convertNpcInventoryRootCommand({ action: 'push', key: '社交.关系.王心语.背包.物品', value: {} }) === null);
}

console.log('\n[六] 整本行囊字典的识别（玩家 / NPC 共用）');

{
  ok('字典识别', isItemDict({ 衣1: { 名称: '睡裙' }, 衣2: { 名称: '拖鞋' } }));
  ok('单件不算字典', !isItemDict({ 名称: '睡裙' }));
  ok('带 物品ID 的单件不算字典', !isItemDict({ 物品ID: 'x', 名称: '睡裙' }));
  ok('数组不算字典', !isItemDict([{ 名称: '睡裙' }]));
  ok('空对象不算字典', !isItemDict({}));
}

fs.rmSync(outDir, { recursive: true, force: true });
console.log(`\n物品落库回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
