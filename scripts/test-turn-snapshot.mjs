/**
 * 回合快照（utils/snapshotManager + utils/turnSnapshotDb）回归测试
 *
 * 直接 `node scripts/test-turn-snapshot.mjs`：
 *   把两个 TS 文件编到 .tmp-turn-snapshot，用内存适配器替掉 IndexedDB 再断言。
 *
 * 锁住这件事：**回退必须回到「那一回合动笔之前」的完整世界**。
 * 所以这里重点检查三件容易悄悄坏掉的事：
 *   1. 快照是全量（不是当年那份 11 个键的白名单）——新加一个域也要跟着回退；
 *   2. 快照与实时状态互相隔离——后续回合改了数据，旧档不能被带着改；
 *   3. 回退之后比它新的档作废——不然玩家能"回退到未来"。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-turn-snapshot');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// vue 只用到 ref：给一个最小实现，省得为测试装整套 Vue
fs.writeFileSync(
  path.join(outDir, 'vueStub.ts'),
  `export function ref<T>(value: T) { return { value } as { value: T } }\n`,
);

const dbCode = fs
  .readFileSync(path.join(root, 'src/platform/storage/turnSnapshotDb.ts'), 'utf8')
  .replace(/from 'idb'/g, "from 'idb'");
fs.writeFileSync(path.join(outDir, 'turnSnapshotDb.ts'), dbCode);

const managerCode = fs
  .readFileSync(path.join(root, 'src/platform/storage/snapshotManager.ts'), 'utf8')
  .replace(/from 'vue'/, "from './vueStub.js'")
  .replace(/from '@\/schema\/game'/, "from './typesGame.js'")
  .replace(/from '@\/platform\/storage\/turnSnapshotDb'/, "from './turnSnapshotDb.js'");
fs.writeFileSync(path.join(outDir, 'snapshotManager.ts'), managerCode);

fs.writeFileSync(path.join(outDir, 'typesGame.ts'), 'export type SaveData = Record<string, any>;\n');

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'snapshotManager.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
);

const DB = await import(pathToFileURL(path.join(outDir, 'turnSnapshotDb.js')).href);
const S = await import(pathToFileURL(path.join(outDir, 'snapshotManager.js')).href);

// 测试不碰真 IndexedDB：注入内存适配器，同时也就验证了「宿主没有 IndexedDB」这条降级路径
DB.setSnapshotAdapter(new DB.MemorySnapshotAdapter());
S.setSnapshotAdapter?.(new DB.MemorySnapshotAdapter());

let pass = 0;
const fails = [];
const check = (name, actual, expected) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a === b) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fails.push(name);
    console.log(`  FAIL ${name}\n       实际 ${a}\n       期望 ${b}`);
  }
};

const CLOCK_OFFSET_STEP = 1000;
let clock = 1_700_000_000_000;
const originalNow = Date.now;
Date.now = () => (clock += CLOCK_OFFSET_STEP);

/** 造一份「够真实」的 V3 存档：带叙事、带背包、带一个当年白名单里没有的域 */
function makeSave({ turn = 1, narrative = 1, marker = 'now', content } = {}) {
  const messages = Array.from({ length: narrative }, (_, i) => ({
    role: i % 2 === 0 ? 'assistant' : 'user',
    content: content && i === narrative - 1 ? content : `第 ${i + 1} 段正文，${marker}`,
  }));
  return {
    元数据: { 存档ID: 'save_1', 存档名: '测试档', 时间: { 年: 3001, 月: 3, 日: 9 }, ...(turn ? { 回合: turn } : {}) },
    角色: {
      身份: { 名字: '陆清羽' },
      属性: { 境界: { 名称: '筑基' } },
      位置: { 描述: '青云门后山' },
      背包: { 物品: [{ 名称: '灵石', 数量: 12 }] },
    },
    社交: { 关系: { 沈青崖: { 好感: 40 } }, 记忆: { 短期记忆: [{ 内容: '授剑' }] } },
    世界: { 状态: { 天气: '雨' } },
    系统: {
      缓存: { 掌握技能: ['御剑'] },
      历史: { 叙事: messages },
      扩展: { 自定义开关: true },
    },
    // 当年白名单里没有这个键；现在整份照收，回退也必须带回来
    新增域: { 值: marker },
  };
}

console.log('\n[一] 快照是全量，不再按白名单挑选');
{
  const save = makeSave({ turn: 7, narrative: 3, marker: 'A' });
  const snap = await S.recordTurnSnapshot({ charId: 'c1', slot: '存档1', saveData: save });
  check('回合号取显式元数据', snap.turn, 7);
  check('不在旧白名单里的域也被记下', snap.data.新增域, { 值: 'A' });
  check('系统.缓存.掌握技能 一并记下', snap.data.系统.缓存.掌握技能, ['御剑']);
  check('系统.扩展 一并记下', snap.data.系统.扩展, { 自定义开关: true });
  check('背包一并记下', snap.data.角色.背包.物品[0].名称, '灵石');
  check('叙事条数完整', snap.data.系统.历史.叙事.length, 3);
  check('摘要取最后一段正文', snap.preview, '第 3 段正文，A');
}

console.log('\n[二] 快照与实时状态互相隔离');
{
  const save = makeSave({ turn: 2, narrative: 1, marker: 'B' });
  const snap = await S.recordTurnSnapshot({ charId: 'c1', slot: '存档1', saveData: save });

  // 模拟"这一回合之后"的改动：直接改实时对象
  save.角色.背包.物品[0].数量 = 99;
  save.系统.历史.叙事.push({ role: 'assistant', content: '后来发生的事' });
  save.新增域.值 = 'B-mutated';

  const restored = S.restoreSnapshot(snap);
  check('回退拿到的是旧数量', restored.角色.背包.物品[0].数量, 12);
  check('回退后的叙事不多不少', restored.系统.历史.叙事.length, 1);
  check('回退拿到的是旧的自定义域', restored.新增域.值, 'B');

  // 再取一次：两次恢复必须是两份独立数据，否则改一份会污染库存
  const again = S.restoreSnapshot(snap);
  again.角色.背包.物品[0].数量 = -1;
  check('二次恢复互不影响', S.restoreSnapshot(snap).角色.背包.物品[0].数量, 12);
}

console.log('\n[三] 回合号兜底');
{
  const noTurn = makeSave({ turn: 0, narrative: 4 });
  const snap = await S.recordTurnSnapshot({ charId: 'c2', slot: '存档2', saveData: noTurn });
  check('没有显式回合数时用叙事条数', snap.turn, 4);
}

console.log('\n[四] 内存只留最近 10 档');
{
  for (let i = 0; i < 12; i += 1) {
    await S.recordTurnSnapshot({
      charId: 'c3',
      slot: '存档3',
      saveData: makeSave({ turn: i + 1, narrative: 1, marker: `t${i + 1}` }),
    });
  }
  const list = S.getSnapshots('c3', '存档3');
  check('内存档数封顶 10', list.length, 10);
  check('留下的是最新的 10 档', [list[0].turn, list[list.length - 1].turn], [3, 12]);
}

console.log('\n[五] 落盘 6 档，且能重建');
{
  const adapter = await DB.getSnapshotAdapter();
  const rows = await adapter.listBySlot('c3::存档3');
  check('持久层只留 6 档', rows.length, 6);
  check('持久层也是最新的 6 档', [rows[0].turn, rows[rows.length - 1].turn], [7, 12]);

  // 模拟重开游戏：内存清空，再从索引重建
  S.releaseSnapshots('c3', '存档3');
  check('释放后内存为空', S.getSnapshots('c3', '存档3').length, 0);

  const reloaded = await S.loadSnapshots('c3', '存档3');
  check('从落盘重建 6 档', reloaded.length, 6);
  check('重建后最老的一档是第 7 回合', reloaded[0].turn, 7);
  check('重建后仍可恢复内容', S.restoreSnapshot(reloaded[0]).新增域.值, 't7');
}

console.log('\n[六] 回退到中间某档：这一档与它之后的档一起作废');
{
  const list = S.getSnapshots('c3', '存档3');
  const target = list[2]; // 第 9 回合：表示「第 9 回合动笔之前」
  await S.deleteSnapshotsFrom('c3', '存档3', target.id);

  const after = S.getSnapshots('c3', '存档3');
  // 用掉之后玩家就处在「第 9 回合之前」，剩下的档都更早，语义才不会互相打脸
  check('内存只留更早的档', after.map((s) => s.turn), [7, 8]);
  check('被用掉的那档不再出现', after.some((s) => s.id === target.id), false);

  const adapter = await DB.getSnapshotAdapter();
  const rows = await adapter.listBySlot('c3::存档3');
  check('持久层同步作废', rows.map((r) => r.turn), [7, 8]);
}

console.log('\n[七] 体积超预算时丢最老的档');
{
  // 每档塞 5MB 级正文：6 档就是 30MB，超过 24MB 预算
  const big = 'x'.repeat(5 * 1024 * 1024);
  for (let i = 0; i < 6; i += 1) {
    await S.recordTurnSnapshot({
      charId: 'c4',
      slot: '存档4',
      saveData: makeSave({ turn: i + 1, narrative: 1, marker: `big${i + 1}`, content: big }),
    });
  }

  const adapter = await DB.getSnapshotAdapter();
  const rows = await adapter.listBySlot('c4::存档4');
  const totalBytes = rows.reduce((sum, r) => sum + r.bytes, 0);
  check('持久层总字节不超预算', totalBytes <= 24 * 1024 * 1024, true);
  check('预算触发后仍有档可回退', rows.length >= 1, true);
  check('被丢的是最老的那档', rows.some((r) => r.turn === 1), false);
}

Date.now = originalNow;

console.log(`\n回合快照回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
