/**
 * 二进制 API 通道回归（生图 ZIP / PNG 走主进程代理）
 *
 * 生图以前直连 axios：桌面 app:// 下会被 CORS 拦，NAI 的 ZIP 又不能塞进文本通道。
 * 现在统一走 httpFetchBuffer，桌面由主进程 net.fetch 后用 base64 跨 IPC 回传。
 *
 * 锁这几件事：
 *   1. 桌面桥 → base64 正确还原为 ArrayBuffer，状态与 content-type 透传
 *   2. 失败响应也要保留 body（上游把错误原因写在 JSON 里）
 *   3. 桥抛错 → status 0 + error，不把空 buffer 当成功
 *   4. 浏览器回落 fetch → 字节内容一致
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { addJsExtensions, resolveTmp, rewriteAliasSpecifiers } from './lib/testCompile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-apibinary');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-apibinary.json'], {
  cwd: root,
  stdio: 'inherit',
});
rewriteAliasSpecifiers(outDir, { jsExtension: true });
addJsExtensions(outDir);

const { httpFetchBuffer } = await import(
  pathToFileURL(resolveTmp(outDir, 'channel.js')).href + `?v=${Date.now()}`
);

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

const textOf = (buffer) => new TextDecoder().decode(new Uint8Array(buffer));

globalThis.window = {};

// ── 1. 桌面桥：ZIP 字节还原、状态与 content-type 透传
{
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);
  let request = null;
  globalThis.window.huanJieBridge = {
    apiFetchBinary: async (p) => {
      request = p;
      return {
        ok: true,
        status: 201,
        base64: Buffer.from(bytes).toString('base64'),
        contentType: 'application/zip',
      };
    },
  };
  const r = await httpFetchBuffer({
    url: 'https://image.test/ai/generate-image',
    method: 'POST',
    headers: { 'Idempotency-Key': 'k-1' },
    body: '{"input":"x"}',
    timeoutMs: 9000,
  });
  check('桌面桥返回成功', r.ok, true);
  check('状态码透传', r.status, 201);
  check('content-type 透传', r.contentType, 'application/zip');
  check('字节完整还原', Array.from(new Uint8Array(r.buffer)), Array.from(bytes));
  check('通道标记', r.via, 'bridge');
  check('请求体原样转发', request.body, '{"input":"x"}');
  check('幂等键原样转发', request.headers['Idempotency-Key'], 'k-1');
  check('超时透传给主进程', request.timeoutMs, 9000);
}

// ── 2. 失败响应也要留下 body
{
  const body = JSON.stringify({ code: 402, message: '余额不足' });
  globalThis.window.huanJieBridge = {
    apiFetchBinary: async () => ({
      ok: false, status: 402, base64: Buffer.from(body).toString('base64'), contentType: 'application/json',
    }),
  };
  const r = await httpFetchBuffer({ url: 'https://image.test/ai/generate-image' });
  check('402 保持失败', r.ok, false);
  check('402 的 body 可读', textOf(r.buffer), body);
}

// ── 3. 桥抛错
{
  globalThis.window.huanJieBridge = {
    apiFetchBinary: async () => { throw new Error('主进程掉线'); },
  };
  const r = await httpFetchBuffer({ url: 'https://image.test/ai/generate-image' });
  check('桥抛错 → status 0', r.status, 0);
  check('桥抛错 → 带原因', r.error, '主进程掉线');
}

// ── 4. 浏览器回落 fetch
{
  globalThis.window.huanJieBridge = undefined;
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
  try {
    const r = await httpFetchBuffer({ url: 'https://image.test/pic.png' });
    check('fetch 通道标记', r.via, 'fetch');
    check('fetch 字节一致', Array.from(new Uint8Array(r.buffer)), Array.from(bytes));
    check('fetch content-type', r.contentType, 'image/png');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log(`\n总计 ${pass + fails.length} 项：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) process.exit(1);
