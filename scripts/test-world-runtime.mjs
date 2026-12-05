/**
 * 世界运行时回归测试（src/worldRuntime/*）
 *
 * 直接 `node scripts/test-world-runtime.mjs`：把三个 TS 文件编到 .tmp-world-runtime 再断言。
 *
 * 锁住的七件事，对应这次缝合的七块能力：
 *   1. 幂等命令 + 回执：同一提案重放只结算一次，回执可查；
 *   2. 宿主裁决：被驳的提案也留回执（code 说明原因）；
 *   3. 事实账本 + 证据链：结算后的事实带 payload 与叙事证据指纹；
 *   4. 知识授予：public/broadcast 全员可知，private 只有玩家，local 只给在场者；
 *   5. 认知隔离：检索命中按「该视角是否知情」过滤，未登记段默认放行；
 *   6. 投影 + outbox：投递幂等、可重算，过期投影可被 reconcile 丢掉；
 *   7. 显式迁移状态：老档 migrated，未来版本 read_only_recovery 且拒绝写入。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-world-runtime');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const rewrite = (name, extra = []) => {
  let code = fs.readFileSync(path.join(root, 'src/engine/memory', name), 'utf8');
  code = code.replace(/from '@\/schema\/game'/g, "from './typesGame.js'");
  // 其余 @/ 别名一律折成同目录（这些模块彼此都在 memory 目录下，扁平后同级）
  code = code.replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1.js'");
  for (const [from, to] of extra) code = code.split(from).join(to);
  fs.writeFileSync(path.join(outDir, name), code);
};

fs.writeFileSync(path.join(outDir, 'typesGame.ts'), 'export type SaveData = Record<string, any>;\n');
rewrite('types.ts');
rewrite('knowledge.ts', [["from './types'", "from './types.js'"]]);
rewrite('runtime.ts', [["from './types'", "from './types.js'"], ["from './knowledge'", "from './knowledge.js'"]]);

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'runtime.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
);

const T = await import(pathToFileURL(path.join(outDir, 'types.js')).href);
const K = await import(pathToFileURL(path.join(outDir, 'knowledge.js')).href);
const R = await import(pathToFileURL(path.join(outDir, 'runtime.js')).href);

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

const newSave = () => ({ 元数据: { 版本号: 3 }, 角色: {}, 社交: { 关系: {} }, 世界: {}, 系统: { 扩展: {} } });

console.log('\n[一] 指纹与命令 id');
{
  const a = T.fingerprint({ b: 1, a: [2, 3] });
  const b = T.fingerprint({ a: [2, 3], b: 1 });
  check('键顺序不影响指纹', a, b);
  check('内容不同指纹不同', T.fingerprint({ a: 1 }) === T.fingerprint({ a: 2 }), false);
  const cmd1 = T.makeCommandId('t5', { action: 'set', key: '角色.背包', value: 1 });
  const cmd2 = T.makeCommandId('t5', { value: 1, key: '角色.背包', action: 'set' });
  const cmd3 = T.makeCommandId('t6', { action: 'set', key: '角色.背包', value: 1 });
  check('同回合同提案 → 同 id', cmd1, cmd2);
  check('跨回合同提案 → 不同 id', cmd1 === cmd3, false);
}

console.log('\n[二] 幂等命令与回执');
{
  const save = newSave();
  const turnId = 't1';
  const command = { action: 'set', key: '角色.身份.名字', value: '陆清羽' };

  const gate1 = R.beginCommand(save, { turnId, command });
  check('首次提案放行', gate1.verdict, 'applied');
  R.finishCommand(save, {
    turnId,
    commandId: gate1.commandId,
    fingerprint: gate1.fingerprint,
    verdict: 'applied',
    code: 'ok',
    key: command.key,
    action: command.action,
  });

  const gate2 = R.beginCommand(save, { turnId, command });
  check('重放同一提案被判重复', gate2.verdict, 'duplicate');
  check('重复命中上一次的回执结论', gate2.code, 'duplicate:applied');

  const stats = R.runtimeStats(save);
  check('账本只留一条回执', stats.receipts, 1);

  // 被裁决规则驳回的提案也要留痕
  const bad = { action: 'set', key: '世界.天气', value: '雨' };
  const gate3 = R.beginCommand(save, { turnId, command: bad });
  R.finishCommand(save, {
    turnId,
    commandId: gate3.commandId,
    fingerprint: gate3.fingerprint,
    verdict: 'rejected',
    code: '字段越界',
    key: bad.key,
    action: bad.action,
  });
  const runtime = R.readRuntime(save);
  check('驳回也有回执', runtime.receipts.some((r) => r.verdict === 'rejected' && r.code === '字段越界'), true);
}

console.log('\n[三] 事实账本与证据链');
{
  const save = newSave();
  const committed = R.commitTurn(save, {
    turnId: 't2',
    narrativeIndex: 7,
    applied: [
      { key: '世界.天气', action: 'set', oldValue: '晴', newValue: '雨' },
      { key: '角色.属性.境界.名称', action: 'set', oldValue: '练气', newValue: '筑基' },
    ],
    narrativeSpan: { startOffset: 120, endOffset: 480, text: '雨落青云后山，他一步踏入筑基。' },
  });

  check('版本号推进到 1', committed.revision, 1);
  check('入账两条事实', committed.factsAdded, 2);

  const runtime = R.readRuntime(save);
  const worldFact = runtime.facts.find((f) => f.payload.key === '世界.天气');
  check('事实记录结算后的值', worldFact.payload.value, '雨');
  check('事实带叙事索引', worldFact.narrativeIndex, 7);
  check('世界类事实按公开处理', worldFact.publicScope.kind, 'public');
  check('证据是叙事片段', worldFact.evidence[0].kind, 'narrative_span');
  check('证据带文本指纹', /^[0-9a-f]{16}$/.test(worldFact.evidence[0].textFingerprint), true);
  check('证据带正文偏移', [worldFact.evidence[0].startOffset, worldFact.evidence[0].endOffset], [120, 480]);

  const privateFact = runtime.facts.find((f) => f.payload.key === '角色.属性.境界.名称');
  check('角色类事实按私有处理', privateFact.publicScope.kind, 'private');
}

console.log('\n[四] 知识授予');
{
  const save = newSave();
  R.commitTurn(save, {
    turnId: 't3',
    narrativeIndex: 9,
    applied: [
      { key: '世界.宗门.大厅.密谈', action: 'set', newValue: '掌门密令' },
      { key: '角色.暗伤', action: 'set', newValue: '左肩' },
    ],
    presentSubjects: [{ type: 'player' }, { type: 'npc', id: '沈青崖' }],
  });

  const runtime = R.readRuntime(save);
  const worldFact = runtime.facts.find((f) => f.payload.key === '世界.宗门.大厅.密谈');
  const privateFact = runtime.facts.find((f) => f.payload.key === '角色.暗伤');

  check('公开事实在场 NPC 可知', K.canKnow(runtime, worldFact.factId, { type: 'npc', id: '沈青崖' }), true);
  check('公开事实玩家可知', K.canKnow(runtime, worldFact.factId, { type: 'player' }), true);
  check('私有事实玩家可知', K.canKnow(runtime, privateFact.factId, { type: 'player' }), true);
  check('私有事实 NPC 不可知', K.canKnow(runtime, privateFact.factId, { type: 'npc', id: '沈青崖' }), false);
  check('未登记过的 NPC 也不可知私有事实', K.canKnow(runtime, privateFact.factId, { type: 'npc', id: '路人甲' }), false);
}

console.log('\n[五] 认知隔离过滤器');
{
  const save = newSave();
  R.commitTurn(save, {
    turnId: 't4',
    narrativeIndex: 12,
    applied: [{ key: '角色.暗伤', action: 'set', newValue: '左肩' }],
    presentSubjects: [{ type: 'player' }],
  });
  const runtime = R.readRuntime(save);

  const hits = [
    { entry: { narrativeIndex: 12 } }, // 本回合：私有，NPC 不该知道
    { entry: { narrativeIndex: 3 } },  // 未登记：默认放行
    { entry: {} },                     // 拿不到索引：放行
  ];
  check('玩家视角全放行', R.filterNarrativeHits(save, hits, { type: 'player' }).length, 3);
  const npcHits = R.filterNarrativeHits(save, hits, { type: 'npc', id: '沈青崖' });
  check('NPC 视角拦掉私密段', npcHits.length, 2);
  check('拦掉的是第 12 段', npcHits.some((h) => h.entry.narrativeIndex === 12), false);

  const visible = K.visibleFacts(runtime, { type: 'player' });
  check('玩家可见事实包含暗伤', visible.some((f) => f.payload.key === '角色.暗伤'), true);
  const npcVisible = K.visibleFacts(runtime, { type: 'npc', id: '沈青崖' });
  check('NPC 可见事实不含暗伤', npcVisible.some((f) => f.payload.key === '角色.暗伤'), false);
}

console.log('\n[六] 投影与 outbox');
{
  const save = newSave();
  const c = R.commitTurn(save, {
    turnId: 't5',
    narrativeIndex: 1,
    applied: [{ key: '世界.天气', action: 'set', newValue: '雪' }],
  });
  const runtime = R.readRuntime(save);
  check('投递后 outbox 清空', runtime.outbox.length, 0);
  check('纪要投影生成一条', runtime.projections.digests.length, 1);
  check('纪要带上事实条数', runtime.projections.digests[0].factIds.length, 1);
  check('纪要一句话摘要非空', Boolean(runtime.projections.digests[0].headline), true);
  check('投影版本跟上账本', runtime.projections.revisions.digests, c.revision);

  // 重复 flush 不应重复入账
  const delivered = R.flushOutbox(save);
  check('无待投递时 flush 不做事', delivered, 0);
  check('纪要仍是一条', R.readRuntime(save).projections.digests.length, 1);

  // 过期投影（版本比账本新）应被 reconcile 丢掉
  const manual = R.readRuntime(save);
  manual.projections.digests.push({
    turnId: 'ghost',
    revision: manual.revision + 5,
    at: Date.now(),
    headline: '来自未来的纪要',
    factIds: [],
    rejected: 0,
  });
  R.reconcileRuntime(manual);
  check('reconcile 丢掉未来投影', R.readRuntime(save).projections.digests.some((d) => d.turnId === 'ghost'), false);
}

console.log('\n[七] 显式迁移状态');
{
  const fresh = newSave();
  const { readOnly } = R.ensureRuntime(fresh);
  check('新挂载不是只读', readOnly, false);
  check('首次挂载标记为已迁移', R.readRuntime(fresh).migration.status, 'migrated');
  check('迁移留下来源指纹', /^[0-9a-f]{16}$/.test(R.readRuntime(fresh).migration.sourceFingerprint), true);

  const future = newSave();
  future.系统.扩展.运行时 = { ...T.emptyRuntime(), schemaVersion: 99, facts: [], projections: { digests: [], news: [], revisions: {} } };
  const guarded = R.ensureRuntime(future);
  check('未来版本进入只读恢复', guarded.readOnly, true);
  check('只读状态写进迁移元数据', R.readRuntime(future).migration.status, 'read_only_recovery');

  const before = R.readRuntime(future).revision;
  const committed = R.commitTurn(future, {
    turnId: 't9',
    applied: [{ key: '世界.天气', action: 'set', newValue: '雾' }],
  });
  check('只读时拒绝入账', committed.factsAdded, 0);
  check('只读时版本不动', R.readRuntime(future).revision, before);
}

console.log('\n[八] 回退后重放：账本跟着存档退回，命令可以重新决策');
{
  const save = newSave();
  const command = { action: 'set', key: '世界.天气', value: '雨' };

  // 先跑一遍并备份账本（模拟回合快照）
  const gate = R.beginCommand(save, { turnId: 't7', command });
  R.finishCommand(save, {
    turnId: 't7',
    commandId: gate.commandId,
    fingerprint: gate.fingerprint,
    verdict: 'applied',
    code: 'ok',
  });
  R.commitTurn(save, { turnId: 't7', applied: [{ key: '世界.天气', action: 'set', newValue: '雨' }] });
  const backup = JSON.parse(JSON.stringify(R.readRuntime(save)));

  // 回退：账本整份回到这一回合之前（没有运行时 → 重新挂载）
  delete save.系统.扩展.运行时;
  R.ensureRuntime(save);
  check('回退后账本为空', R.readRuntime(save).facts.length, 0);
  check('回退后没有回执', R.readRuntime(save).receipts.length, 0);

  // 回退后重放同一提案：应当重新生效，而不是被上一分支的回执卡住
  const replay = R.beginCommand(save, { turnId: 't7', command });
  check('回退后同一提案可重新裁决', replay.verdict, 'applied');

  // 恢复备份（模拟快照恢复）：账本回到旧分支，此时同提案应命中回执
  save.系统.扩展.运行时 = backup;
  check('恢复快照后回执可查', R.beginCommand(save, { turnId: 't7', command }).verdict, 'duplicate');
}

console.log('\n[九] 提示词视角：账本不出门，只带该视角确知的事');
{
  const save = newSave();
  R.ensureRuntime(save);
  R.commitTurn(save, {
    turnId: 't1',
    applied: [
      { key: '世界.天象', action: 'set', newValue: '血月' },
      { key: '社交.宗门.动向', action: 'set', newValue: '剑宗夜袭' },
      { key: '角色.暗伤', action: 'set', newValue: '左肋旧伤' },
    ],
    presentSubjects: [{ type: 'npc', id: '柳三' }],
  });

  const playerView = R.subjectViewForPrompt(save, { type: 'player' });
  const presentView = R.subjectViewForPrompt(save, { type: 'npc', id: '柳三' });
  const strangerView = R.subjectViewForPrompt(save, { type: 'npc', id: '路人' });

  check('玩家视角里没有账本', playerView.系统.扩展?.运行时, undefined);
  check('玩家视角列出公开事实', playerView.系统.已知事实.some((x) => x.includes('天象')), true);
  check('在场 NPC 看到公开事实', presentView.系统.已知事实.some((x) => x.includes('天象')), true);
  check('在场 NPC 看到现场动静', presentView.系统.已知事实.some((x) => x.includes('动向')), true);
  check('不在场 NPC 看不到现场动静', strangerView.系统.已知事实.some((x) => x.includes('动向')), false);
  check('不在场 NPC 仍知道广播级事实', strangerView.系统.已知事实.some((x) => x.includes('天象')), true);
  check('在场 NPC 看不到玩家私事', presentView.系统.已知事实.some((x) => x.includes('暗伤')), false);
  check('视角是拷贝，原存档账本仍完整', save.系统.扩展.运行时.facts.length, 3);
}

console.log('\n[十] 回合锚点：索引取最后一段，后台结算不撞 id');
{
  const save = newSave();
  save.系统.历史 = { 叙事: [{ content: '一' }, { content: '二' }, { content: '三' }] };
  const attached = R.turnAnchor(save, { attachedToNarrative: true });
  check('挂正文时锚到最后一段', attached, { turnId: 't2', narrativeIndex: 2 });

  const empty = newSave();
  empty.系统.历史 = { 叙事: [] };
  const fallback = R.turnAnchor(empty, { attachedToNarrative: true });
  check('没有正文时退回后台编号', fallback, { turnId: 'bg1' });

  // 后台结算：不新增段落，连续两次必须拿到不同的 id，否则第二次会被判重复而静默丢弃
  const bg = newSave();
  bg.系统.历史 = { 叙事: [{ content: '一' }] };
  const first = R.turnAnchor(bg, { attachedToNarrative: false });
  R.commitTurn(bg, { turnId: first.turnId, applied: [{ key: '世界.天气', action: 'set', newValue: '雨' }] });
  const second = R.turnAnchor(bg, { attachedToNarrative: false });
  check('后台第一次用 bg1', first.turnId, 'bg1');
  check('提交后后台编号前进', second.turnId, 'bg2');
  check('后台不带正文索引', first.narrativeIndex, undefined);
}

console.log('\n[十一] 段级目击者：公私混在一段也只给在场的人');
{
  const save = newSave();
  R.ensureRuntime(save);
  // 同一段正文里既有公开事，也有玩家私事
  R.commitTurn(save, {
    turnId: 't0',
    narrativeIndex: 0,
    applied: [
      { key: '世界.天象', action: 'set', newValue: '血月' },
      { key: '角色.暗伤', action: 'set', newValue: '左肋旧伤' },
    ],
    presentSubjects: [{ type: 'player' }, { type: 'npc', id: '柳三' }],
  });
  const rt = R.readRuntime(save);
  const hits = [{ entry: { narrativeIndex: 0 } }];
  check('段级记录只有一名 NPC + 玩家', rt.segmentWitnesses.length, 1);
  check('在场 NPC 能检索到这段', R.filterNarrativeHits(save, hits, { type: 'npc', id: '柳三' }).length, 1);
  check('不在场 NPC 检索不到（即便有公开事实）', R.filterNarrativeHits(save, hits, { type: 'npc', id: '路人' }).length, 0);
  check('玩家始终能检索到', R.filterNarrativeHits(save, hits, { type: 'player' }).length, 1);

  // 老存档（没有段级记录）退回按事实判：只有公开事实 → 谁都能看
  const legacy = newSave();
  R.ensureRuntime(legacy);
  R.commitTurn(legacy, {
    turnId: 't0',
    narrativeIndex: 0,
    applied: [{ key: '世界.天象', action: 'set', newValue: '血月' }],
  });
  legacy.系统.扩展.运行时.segmentWitnesses = [];
  check('老存档没有段级记录时按事实放行', R.filterNarrativeHits(legacy, hits, { type: 'npc', id: '路人' }).length, 1);
}

console.log('\n[十二] 事实证据链：回执与正文片段都能追回去');
{
  const save = newSave();
  R.ensureRuntime(save);
  R.commitTurn(save, {
    turnId: 't0',
    narrativeIndex: 0,
    narrativeSpan: { startOffset: 2, endOffset: 9, text: '他咳出一口血' },
    applied: [{ key: '角色.气血', action: 'sub', newValue: 40, receiptId: 'rcpt_abc' }],
  });
  const fact = R.readRuntime(save).facts[0];
  const kinds = fact.evidence.map((e) => e.kind).sort();
  check('一条事实带两种证据', kinds, ['narrative_span', 'receipt']);
  check('证据指向那张回执', fact.evidence.some((e) => e.receiptId === 'rcpt_abc'), true);
}

console.log('\n[十三] 无变更回合也记目击者（否则隔离只覆盖一半回合）');
{
  const save = newSave();
  R.ensureRuntime(save);
  const before = R.readRuntime(save).revision;
  R.recordSegmentWitness(save, { narrativeIndex: 0, presentSubjects: [{ type: 'npc', id: '柳三' }] });
  R.recordSegmentWitness(save, { narrativeIndex: 0, presentSubjects: [{ type: 'npc', id: '柳三' }, { type: 'npc', id: '赵四' }] });

  const rt = R.readRuntime(save);
  check('不推进 revision', rt.revision, before);
  check('同一段只留一条记录', rt.segmentWitnesses.length, 1);
  check('目击者取并集（玩家 + 两名 NPC）', rt.segmentWitnesses[0].witnesses.length, 3);
  check('不在场 NPC 读不到这段', R.filterNarrativeHits(save, [{ entry: { narrativeIndex: 0 } }], { type: 'npc', id: '路人' }).length, 0);
  check('在场 NPC 读得到', R.filterNarrativeHits(save, [{ entry: { narrativeIndex: 0 } }], { type: 'npc', id: '赵四' }).length, 1);
  check('负数索引被忽略', (R.recordSegmentWitness(save, { narrativeIndex: -1 }), R.readRuntime(save).segmentWitnesses.length), 1);
}

console.log(`\n世界运行时回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
