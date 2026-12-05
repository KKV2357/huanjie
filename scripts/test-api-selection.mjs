/**
 * 「没指定用哪条 API」时的挑选口径回归（2026-12-05，删掉内置「默认API」占位条目）
 *
 * 背景：原先 store 首次加载会塞一条 id='default' 的占位配置，所有功能默认指向它。
 * 它没有真实地址和 Key，却占着列表一行、不能删不能停用。删掉之后，分配表里的
 * 'default' 只剩「未指定」，必须自动落成一条真实渠道，否则只加了一条 API、
 * 没手动分配，游戏就连不上。
 *
 * 锁这几件事：
 *   1. 未指定 → 挑第一条可用的同类渠道
 *   2. 对话类优先挑填了 Key 的（列表里可能躺着一条没粘密钥的草稿）
 *   3. 全部没 Key 也照样挑第一条，不返回 null（让人能点「测试连接」看见报错）
 *   4. 停用的条目不参与挑选
 *   5. 向量 / 生图严格按渠道类型挑，不拿对话模型顶替（顶替只会 400）
 *   6. 池子为空 → null，由调用方提示「还没配置 API」
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { addJsExtensions, resolveTmp, rewriteAliasSpecifiers } from './lib/testCompile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-apiselect');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-apiselect.json'], {
  cwd: root,
  stdio: 'inherit',
});

rewriteAliasSpecifiers(outDir, { jsExtension: true });
addJsExtensions(outDir);

const mod = await import(pathToFileURL(resolveTmp(outDir, 'apiSelection.js')).href + `?v=${Date.now()}`);
const { apiKindOf, apiKindOfUsage, pickApiByKind } = mod;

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

const api = (id, provider, enabled = true, apiKey = 'sk-x') => ({ id, provider, enabled, apiKey });

// ── 1. 渠道分类
check('siliconflow-embedding 归向量', apiKindOf('siliconflow-embedding'), 'embedding');
check('nai 归生图', apiKindOf('nai'), 'image');
check('gpt-image 归生图', apiKindOf('gpt-image'), 'image');
check('openai 归对话', apiKindOf('openai'), 'chat');
check('自定义渠道归对话', apiKindOf('custom'), 'chat');
check('provider 缺省归对话', apiKindOf(undefined), 'chat');
check('用途 embedding → 向量', apiKindOfUsage('embedding'), 'embedding');
check('用途 image → 生图（老配置）', apiKindOfUsage('image'), 'image');
check('用途 image_portrait → 生图', apiKindOfUsage('image_portrait'), 'image');
check('用途 image_scene → 生图', apiKindOfUsage('image_scene'), 'image');
check('用途 image_private → 生图', apiKindOfUsage('image_private'), 'image');
check('指令生成按对话处理', apiKindOfUsage('instruction_generation'), 'chat');

// ── 2. 未指定：挑第一条可用对话渠道
const pool1 = [api('a', 'deepseek'), api('b', 'openai')];
check('未指定 → 挑第一条对话渠道', pickApiByKind(pool1, 'chat')?.id, 'a');

// ── 3. 草稿（没 Key）不该被挑成主流程
const pool2 = [api('draft', 'openai', true, ''), api('ready', 'deepseek', true, 'sk-1')];
check('跳过没 Key 的草稿', pickApiByKind(pool2, 'chat')?.id, 'ready');

// ── 4. 全都没 Key：仍然挑第一条，别返回 null
const pool3 = [api('x', 'openai', true, ''), api('y', 'openai', true, '   ')];
check('全无 Key 仍挑第一条', pickApiByKind(pool3, 'chat')?.id, 'x');

// ── 5. 停用的不参与
const pool4 = [api('off', 'openai', false), api('on', 'deepseek', true)];
check('跳过停用条目', pickApiByKind(pool4, 'chat')?.id, 'on');
check('只有停用条目 → null', pickApiByKind([api('off', 'openai', false)], 'chat'), null);

// ── 6. 类型严格：不拿对话模型顶向量 / 生图
const mixed = [api('chat1', 'openai'), api('emb1', 'siliconflow-embedding'), api('img1', 'nai')];
check('向量用途挑向量渠道', pickApiByKind(mixed, 'embedding')?.id, 'emb1');
check('生图用途挑生图渠道', pickApiByKind(mixed, 'image')?.id, 'img1');
check('只有对话模型时，向量用途返回 null', pickApiByKind([api('chat1', 'openai')], 'embedding'), null);
check('只有对话模型时，生图用途返回 null', pickApiByKind([api('chat1', 'openai')], 'image'), null);

// ── 7. 空池
check('空池 → null', pickApiByKind([], 'chat'), null);

// ── 8. 多个向量渠道：按顺序取第一条（不做 Key 偏好）
const embPool = [
  { id: 'e1', provider: 'siliconflow-embedding', enabled: true, apiKey: '' },
  { id: 'e2', provider: 'siliconflow-embedding', enabled: true, apiKey: 'sk-2' },
];
check('向量不挑 Key，按顺序取', pickApiByKind(embPool, 'embedding')?.id, 'e1');

console.log(`\n总计 ${pass + fails.length} 项：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) process.exit(1);
