/**
 * 流式代理回归（2026-12-05，福利 api 连不上排查）
 *
 * 根因：apifuli.com 的 OPTIONS 预检返回 403 且不下发 Access-Control-Allow-Origin，
 * 渲染进程 fetch/axios 直连被 CORS 拦，错误被翻成「无法连接到API服务器」。
 * 修法：桌面走主进程 net.fetch，分片用 IPC 推回，stream.ts 再拼成 Response。
 *
 * 锁这几件事：
 *   1. 没有桥（浏览器）→ 返回 null，交回原生 fetch，不能改变原有行为
 *   2. 桥正常 → Response 的状态、content-type 和拼接后的正文正确
 *   3. 分片先于 meta 到达也不丢
 *   4. 上游中途报错 → 读 Response 时抛出来，不能静默给半个答案
 *   5. 玩家点停止（abort）→ 把取消传回主进程，别让上游继续烧钱
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { addJsExtensions, resolveTmp, rewriteAliasSpecifiers } from './lib/testCompile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-apistream');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-apistream.json'], {
  cwd: root,
  stdio: 'inherit',
});
rewriteAliasSpecifiers(outDir, { jsExtension: true });
addJsExtensions(outDir);

const mod = await import(pathToFileURL(resolveTmp(outDir, 'stream.js')).href + `?v=${Date.now()}`);
const { httpFetchResponse } = mod;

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

// Node 里没有 window，getNativeBridge 会读到 undefined —— 正是浏览器版的情形
globalThis.window = {};

const metaOk = { ok: true, status: 200, contentType: 'text/event-stream; charset=utf-8' };
const endOk = { ok: true };

/** 造一个可控的桌面桥：注册监听 → start → 发事件 */
function makeBridge({ meta = metaOk, chunks = [], end = endOk, beforeMeta = [] } = {}) {
  let handlers = null;
  const calls = { cancel: [], start: [] };
  const bridge = {
    apiStreamStart: async (payload) => {
      calls.start.push(payload);
      for (const text of beforeMeta) handlers?.onChunk?.(text);
      handlers?.onMeta?.(meta);
      for (const text of chunks) handlers?.onChunk?.(text);
      handlers?.onEnd?.(end);
      return meta;
    },
    apiStreamCancel: async (id) => { calls.cancel.push(id); },
    onApiStream: (_id, h) => {
      handlers = h;
      return () => { handlers = null; };
    },
  };
  return { bridge, calls };
}

async function run(name, opts, fn) {
  const { bridge, calls } = makeBridge(opts);
  globalThis.window.huanJieBridge = bridge;
  const res = await httpFetchResponse({ url: 'https://apifuli.com/v1/chat/completions', body: '{}' });
  await fn(res, calls, bridge);
}

// ── 1. 浏览器版：没有桥，返回 null
globalThis.window.huanJieBridge = undefined;
check('无原生桥 → null（走原来的 fetch）', await httpFetchResponse({ url: 'https://x.test/v1' }), null);

// ── 2. 正常流
await run('正常', { chunks: ['data: {"a":1}\n\n', 'data: {"a":2}\n\n'] }, async (res, calls) => {
  check('正常流返回 Response', res instanceof Response, true);
  check('状态码透传', res.status, 200);
  check('content-type 透传', res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  check('分片按顺序拼接', await res.text(), 'data: {"a":1}\n\ndata: {"a":2}\n\n');
  check('浏览器不会调用取消', calls.cancel.length, 0);
});

// ── 3. 分片先于 meta
await run('乱序', { beforeMeta: ['data: early\n\n'], chunks: ['data: late\n\n'] }, async (res) => {
  check('meta 之前的分片不丢', await res.text(), 'data: early\n\ndata: late\n\n');
});

// ── 4. 上游中途报错：响应头已到，但流随后失败
await run('中断', { chunks: ['半截'], end: { ok: false, error: '上游连接被重置' } }, async (res) => {
  let message = '';
  try { await res.text(); } catch (e) { message = e instanceof Error ? e.message : String(e); }
  check('流中断要抛给调用方', message, '上游连接被重置');
});

// ── 5. 响应头就是错误（比如 Key 无效）：直接抛，别把错误页当 SSE 解析
{
  const { bridge } = makeBridge({ meta: { ok: false, status: 401 }, chunks: [], end: endOk });
  globalThis.window.huanJieBridge = bridge;
  let message = '';
  try {
    await httpFetchResponse({ url: 'https://apifuli.com/v1/chat/completions' });
  } catch (e) {
    message = e instanceof Error ? e.message : String(e);
  }
  check('401 直接抛出状态码', message, 'API错误 401');
}

// ── 6. 玩家点停止：abort 要传回主进程
{
  const { bridge, calls } = makeBridge({ chunks: ['data: 1\n\n'] });
  globalThis.window.huanJieBridge = bridge;
  const controller = new AbortController();
  const res = await httpFetchResponse({
    url: 'https://apifuli.com/v1/chat/completions',
    signal: controller.signal,
  });
  controller.abort();
  await new Promise((r) => setTimeout(r, 5));
  check('abort 触发主进程取消', calls.cancel.length, 1);
  check('返回的仍是有效 Response', res instanceof Response, true);
}

console.log(`\n总计 ${pass + fails.length} 项：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) process.exit(1);
