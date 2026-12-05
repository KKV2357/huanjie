/**
 * [主动取消] 取消闸门回归
 *
 * 为什么单独做这套断言：用户 2026-11-23 实测「点了停止，正文还在生成；退存档换另一个存档，
 * 后台还在跑」。根因不是某一行写错，而是**语义用错**——
 * `isAborted` / `isAIProcessing` 表示「此刻有没有请求在飞」，请求一结束就归零，
 * 于是流水线下一个步骤一开新请求，取消就被自己的后续步骤撤销了。
 *
 * 这个文件锁两件事：
 *   A. 行为（直接跑编译后的模块）：cancel 之后，无论连续多少个「后续步骤」请求，
 *      全部必须被拦；只有 beginNewRound 能解除。
 *   B. 接线（读源码）：底层闸门必须真的接在「发请求之前」「抛 chunk 之前」，
 *      以及切存档 / 离开页面 / 卸载三处必须真的 abort，而不只是清 UI 状态。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveTmp } from './lib/testCompile.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-cancelgate');
fs.rmSync(outDir, { recursive: true, force: true });

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
execFileSync(process.execPath, [tscBin, '-p', path.join(root, 'scripts/tsconfig.test-cancelgate.json')], {
  cwd: root,
  stdio: 'inherit',
});

const { createCancelGate, shouldDropStreamChunk, isGenerationBlocked } = await import(
  pathToFileURL(resolveTmp(outDir, 'generationCancelGate.js')).href
);

let pass = 0;
let fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}\n       实际=${JSON.stringify(got)}\n       期望=${JSON.stringify(want)}`);
  }
};
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('\n[一] 行为：取消闸门本身');

{
  const g = createCancelGate();
  eq('新会话默认未取消', g.isCancelled(), false);
  eq('新会话未取消时允许发请求', isGenerationBlocked(g), false);
  eq('新会话不该丢弃 chunk', shouldDropStreamChunk(g, false), false);
}

{
  const g = createCancelGate();
  g.cancel('玩家主动停止');
  eq('cancel 后处于已取消', g.isCancelled(), true);
  eq('cancel 后禁止发新请求', isGenerationBlocked(g), true);
  eq('cancel 后 chunk 必须丢弃', shouldDropStreamChunk(g, false), true);
  eq('取消原因被记录', g.lastReason(), '玩家主动停止');
}

{
  // 幂等：玩家连点几下停止，不该抛错、不该把状态搞乱
  const g = createCancelGate();
  for (let i = 0; i < 5; i++) g.cancel('连点');
  eq('连点停止仍然已取消', g.isCancelled(), true);
  eq('连点停止累计次数', g.cancelCount(), 5);
}

{
  // 这条是整个 bug 的核心：取消后流水线继续往下走（第 2 步指令 / 润色 /
  // 副模型补录 / 失败重试），每开一个「新请求」都被拦 —— 不能被撤销。
  const g = createCancelGate();
  g.cancel('玩家主动停止');
  let blocked = 0;
  for (let step = 0; step < 100; step++) {
    if (isGenerationBlocked(g)) blocked++;
  }
  eq('取消后 100 个后续步骤全部被拦', blocked, 100);
}

{
  // resetAbortState 等效动作：新请求把 aborted 清成 false，但取消不能跟着清
  const g = createCancelGate();
  g.cancel('玩家主动停止');
  const abortedResetToFalse = false;
  eq('请求级 abort 重置后 chunk 仍要丢弃', shouldDropStreamChunk(g, abortedResetToFalse), true);
  eq('请求级 abort 重置后仍禁止发请求', isGenerationBlocked(g), true);
}

{
  // 只有玩家主动开新一轮才解除
  const g = createCancelGate();
  g.cancel('玩家主动停止');
  g.beginNewRound();
  eq('beginNewRound 解除取消', g.isCancelled(), false);
  eq('解除后允许发请求', isGenerationBlocked(g), false);
  eq('解除后不再丢弃 chunk', shouldDropStreamChunk(g, false), false);
  eq('历史取消次数保留（诊断用）', g.cancelCount(), 1);
}

{
  // 再取消一次要重新锁上
  const g = createCancelGate();
  g.cancel('第一次');
  g.beginNewRound();
  g.cancel('第二次');
  eq('第二轮再次取消生效', g.isCancelled(), true);
  eq('第二轮原因更新', g.lastReason(), '第二次');
  eq('第二轮累计次数', g.cancelCount(), 2);
}

{
  // 请求级 aborted 单独也要能挡住 chunk（旧请求的残余）
  const g = createCancelGate();
  eq('未取消但请求已 abort，chunk 仍要丢弃', shouldDropStreamChunk(g, true), true);
  eq('未取消且未 abort，chunk 正常通过', shouldDropStreamChunk(g, false), false);
}

console.log('\n[二] 接线：底层闸门必须接在正确位置');

const aiSrc = read('src/engine/ai/aiService.ts');
const panelSrc = read('src/ui/components/dashboard/MainGamePanel.vue');
const initSrc = read('src/engine/setup/characterInitialization.ts');

{
  const cancelBlock = aiSrc.slice(
    aiSrc.indexOf('cancelAllRequests()'),
    aiSrc.indexOf('cancelAllRequests()') + 900
  );
  ok('cancelAllRequests 里锁上了粘滞闸门', cancelBlock.includes('this.cancelGate.cancel('));
  ok('cancelAllRequests 仍然逐个 abort 所有在飞请求', cancelBlock.includes('for (const controller of this.abortRegistry)'));
}

{
  // 注意：不能用 indexOf('beginNewRound()') —— 字段注释里就写着这个调用名，
  // 会定位到注释，断言变成读注释自证。必须精确匹配方法定义。
  const beginDef = /\n\s{2}beginNewRound\(\)\s*\{/.exec(aiSrc);
  ok('aiService 暴露 beginNewRound 方法定义', beginDef !== null);
  const begin = beginDef ? beginDef.index : -1;
  const body = begin >= 0 ? aiSrc.slice(begin, begin + 400) : '';
  ok('beginNewRound 解除粘滞闸门', body.includes('this.cancelGate.beginNewRound()'));
  ok('beginNewRound 同时清掉请求级 abort', body.includes('this.isAborted = false'));
}

{
  // 必须在 resetAbortState 之前拦：否则白建 controller，且后续代码仍可能把请求发出去
  const routeStart = aiSrc.indexOf('private async routeGeneration');
  const routeBody = aiSrc.slice(routeStart, routeStart + 900);
  const gateAt = routeBody.indexOf('isGenerationBlocked(this.cancelGate)');
  const resetAt = routeBody.indexOf('this.resetAbortState()');
  ok('routeGeneration 有源头闸', gateAt >= 0);
  ok('源头闸必须在 resetAbortState 之前', gateAt >= 0 && resetAt >= 0 && gateAt < resetAt);
  ok('源头闸抛的错误能被上层识别成「取消」', routeBody.includes('请求已取消（玩家停止）'));
}

{
  // chunk 闸门在 originalOnChunk 之前，否则照样写进屏幕
  const chunkAt = aiSrc.indexOf('shouldDropStreamChunk(this.cancelGate, this.isAborted)');
  const origAt = aiSrc.indexOf('originalOnChunk(chunk)');
  ok('流式包装处有底层闸门', chunkAt >= 0);
  ok('chunk 闸门必须在回调转发之前', chunkAt >= 0 && origAt >= 0 && chunkAt < origAt);
}

console.log('\n[三] 接线：玩家动作才解除，切换/离开必须真 abort');

{
  // 玩家叫停导致的结算失败不该弹「数值结算失败」——那是预期内的不结算。
  const sysSrc = read('src/engine/ai/AIBidirectionalSystem.ts');
  const settleAt = sysSrc.indexOf('private startSettlementInBackground');
  const settleBody = sysSrc.slice(settleAt, settleAt + 6000);
  ok('结算 catch 会识别取消', /const cancelled =\s*[\s\S]{0,400}取消\|cancel\|abort/.test(settleBody));
  ok('取消时不弹结算失败提示', /if \(cancelled\)[\s\S]{0,200}else[\s\S]{0,200}数值结算失败/.test(settleBody));
  ok('取消快照声明在 try 之外（catch 要用）', /settlementCancelEpochAtStart = uiStore\.cancelEpoch/.test(settleBody));
}

{
  const runSendAt = panelSrc.indexOf('const runSend = async () => {');
  const runSendBody = panelSrc.slice(runSendAt, runSendAt + 600);
  ok('runSend 开头解除粘滞取消', runSendBody.includes('aiService.beginNewRound()'));
}

{
  const adoptAt = panelSrc.indexOf('const adoptSalvagedNarrative = async () => {');
  const adoptBody = panelSrc.slice(adoptAt, adoptAt + 1200);
  ok('收下抢救正文时解除粘滞取消', adoptBody.includes('aiService.beginNewRound()'));
}

{
  const resetAt = panelSrc.indexOf('const resetPanelState = () => {');
  const resetBody = panelSrc.slice(resetAt, resetAt + 1600);
  ok('切存档必须真的 abort 请求（不能只清 UI 状态）', resetBody.includes('aiService.cancelAllRequests()'));
  ok('切存档同时抬取消世代', resetBody.includes('uiStore.bumpCancelEpoch()'));
  ok('切存档重置 aiResetToken', resetBody.includes('aiResetToken += 1'));
}

{
  ok('离开游戏页（keep-alive）会掐断', panelSrc.includes('onDeactivated(() =>'));
  ok('组件卸载会掐断', panelSrc.includes("abortRoundOnLeave('组件卸载')"));
  const leaveAt = panelSrc.indexOf('const abortRoundOnLeave =');
  const leaveBody = panelSrc.slice(leaveAt, leaveAt + 700);
  ok('abortRoundOnLeave 调了 cancelAllRequests', leaveBody.includes('aiService.cancelAllRequests()'));
  ok('abortRoundOnLeave 抬了取消世代', leaveBody.includes('uiStore.bumpCancelEpoch()'));
  ok('abortRoundOnLeave 清了处理状态', leaveBody.includes('uiStore.setAIProcessing(false)'));
}

{
  // 停止键不能被「isAIProcessing 已经是 false」挡在门外
  const stopAt = panelSrc.indexOf('const stopCurrentRequest =');
  const stopBody = panelSrc.slice(stopAt, stopAt + 1400);
  ok('停止判定包含结算中', stopBody.includes('uiStore.isSettling'));
  ok('停止判定包含流式内容', stopBody.includes('uiStore.streamingContent'));
  ok('停止判定包含流式存档', stopBody.includes('uiStore.streamArchive'));
  ok('停止先抬世代', stopBody.includes('uiStore.bumpCancelEpoch()'));
  const epochAt = stopBody.indexOf('uiStore.bumpCancelEpoch()');
  const resetStreamAt = stopBody.indexOf('uiStore.resetStreamingState()');
  ok('抬世代必须早于清屏', epochAt >= 0 && resetStreamAt >= 0 && epochAt < resetStreamAt);
}

{
  // 开局生成：先前的取消不能把创角流程卡死
  ok('创角开始前解除粘滞取消', initSrc.includes('aiService.beginNewRound()'));
  ok('创角取消改成同步 abort（原来动态 import 有延迟）', /requestCreationCancel[\s\S]{0,300}aiService\.cancelAllRequests\(\)/.test(initSrc));
  ok('创角不再用动态 import 取消', !initSrc.includes("import('@/engine/ai/aiService')"));
}

console.log(`\n取消闸门回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
