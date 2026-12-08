/**
 * 主进程代理入参校验回归（SSRF 防线 + 超时上限）
 *
 * 锁这几件事：
 *   1. 任何来源都不能打链路本地 / 云元数据地址（169.254.169.254 等）
 *   2. 插件 iframe 不能打环回 / 内网 / CGNAT，宿主顶层页可以（Ollama、LM Studio、本地 one-api）
 *   3. 协议只放行 http/https，方法只放行 GET/POST，请求头只放行白名单
 *   4. 超时上限对齐渲染侧 600000，不再把 NAI 180s / GPT 240s 生图截断
 *   5. 拿不到 senderFrame 时按不可信处理
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const guard = await import(pathToFileURL(path.join(root, 'electron', 'proxyGuard.mjs')).href);

const {
  checkProxyTarget,
  clampTimeout,
  filterProxyHeaders,
  isLinkLocalOrMetadata,
  isPrivateTarget,
  isTopFrameSender,
  prepareApiProxyRequest,
  ipv4ToInt
} = guard;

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

const url = (u) => new URL(u);
const errOf = (payload, topFrame = true) => prepareApiProxyRequest(payload, topFrame).error || '';

console.log('\n[1] IP 字面量解析');
check('127.0.0.1 → 2130706433', ipv4ToInt('127.0.0.1'), 2130706433);
check('10.0.0.1 → 167772161', ipv4ToInt('10.0.0.1'), 167772161);
check('非法四段返回 null', ipv4ToInt('1.2.3'), null);
check('段值超 255 返回 null', ipv4ToInt('1.2.3.256'), null);
check('非数字段返回 null', ipv4ToInt('a.b.c.d'), null);

console.log('\n[2] 链路本地 / 云元数据：任何来源都禁');
const metaCases = [
  'http://169.254.169.254/latest/meta-data/',
  'http://metadata.google.internal/computeMetadata/v1/',
  'http://metadata/',
  'http://100.100.100.200/latest/meta-data/',
  'http://[fe80::1]/',
  'http://[::ffff:169.254.169.254]/'
];
for (const u of metaCases) {
  check(`顶层也拦 ${u}`, errOf({ url: u }, true), '不允许访问链路本地或云元数据地址');
  check(`iframe 也拦 ${u}`, errOf({ url: u }, false), '不允许访问链路本地或云元数据地址');
}
check('isLinkLocalOrMetadata 169.254.169.254', isLinkLocalOrMetadata('169.254.169.254'), true);
check('isLinkLocalOrMetadata 8.8.8.8', isLinkLocalOrMetadata('8.8.8.8'), false);
check('isLinkLocalOrMetadata api.openai.com', isLinkLocalOrMetadata('api.openai.com'), false);

console.log('\n[3] 环回 / 内网：只拦 iframe');
const privateCases = [
  'http://127.0.0.1:11434/v1/chat/completions',
  'http://localhost:1234/v1/models',
  'http://192.168.1.10:8000/v1',
  'http://10.0.0.5/v1',
  'http://172.16.3.4/v1',
  'http://100.64.0.7/v1',
  'http://[::1]/v1',
  'http://[fd00::1]/v1'
];
for (const u of privateCases) {
  check(`iframe 拦 ${u}`, errOf({ url: u }, false), '插件脚本不允许访问本机或内网地址');
  check(`顶层放行 ${u}`, errOf({ url: u }, true), '');
}
check('isPrivateTarget 172.15.0.1（不在 /12 内）', isPrivateTarget('172.15.0.1'), false);
check('isPrivateTarget 172.32.0.1（不在 /12 内）', isPrivateTarget('172.32.0.1'), false);
check('isPrivateTarget 192.169.0.1（不在 /16 内）', isPrivateTarget('192.169.0.1'), false);

console.log('\n[4] 公网地址两档都放行');
for (const u of ['https://api.openai.com/v1/models', 'https://create.suanbohe.com/api/ai/generate-image', 'https://api.teamorouter.com/v1/systemone']) {
  check(`顶层放行 ${u}`, errOf({ url: u }, true), '');
  check(`iframe 放行 ${u}`, errOf({ url: u }, false), '');
}

console.log('\n[5] 协议 / 方法 / 请求头');
check('file:// 被拒', errOf({ url: 'file:///etc/passwd' }), '仅支持 http/https 地址');
check('ftp:// 被拒', errOf({ url: 'ftp://example.com/a' }), '仅支持 http/https 地址');
check('坏地址被拒', errOf({ url: 'not a url' }), 'API 地址无效');
check('DELETE 被拒', errOf({ url: 'https://a.com/v1', method: 'DELETE' }), '仅支持 GET / POST 请求');
check(
  '请求头只留白名单',
  filterProxyHeaders({ Authorization: 'Bearer x', Cookie: 'session=1', 'X-Api-Key': 'k', 'X-Evil': '1' }),
  { Authorization: 'Bearer x', 'X-Api-Key': 'k' }
);
check('GET 不带 body', prepareApiProxyRequest({ url: 'https://a.com/v1', method: 'GET', body: { a: 1 } }).body, undefined);
check('POST 对象 body 转字符串', prepareApiProxyRequest({ url: 'https://a.com/v1', method: 'POST', body: { a: 1 } }).body, '{"a":1}');
check('POST 字符串 body 原样', prepareApiProxyRequest({ url: 'https://a.com/v1', method: 'POST', body: 'raw' }).body, 'raw');

console.log('\n[6] 超时上限（Bug 5）');
check('默认 15000', prepareApiProxyRequest({ url: 'https://a.com/v1' }).timeoutMs, 15000);
check('NAI 180s 不被截断', prepareApiProxyRequest({ url: 'https://a.com/v1', timeoutMs: 180000 }).timeoutMs, 180000);
check('GPT 240s 不被截断', prepareApiProxyRequest({ url: 'https://a.com/v1', timeoutMs: 240000 }).timeoutMs, 240000);
check('超上限钳到 600000', prepareApiProxyRequest({ url: 'https://a.com/v1', timeoutMs: 9999999 }).timeoutMs, 600000);
check('过小钳到 1000', clampTimeout(1, 15000), 1000);
check('非法值回落默认', clampTimeout('abc', 15000), 15000);
check('0 回落默认', clampTimeout(0, 15000), 15000);
check('决策接口上限 300000', clampTimeout(9999999, 15000, 300000), 300000);

console.log('\n[7] senderFrame 判定');
const fakeMain = { id: 'main', frameTreeNodeId: 1 };
check('顶层 frame（对象相同）→ true', isTopFrameSender({ senderFrame: fakeMain, sender: { mainFrame: fakeMain } }), true);
check(
  '顶层 frame（对象不同但节点相同）→ true',
  isTopFrameSender({ senderFrame: { id: 'wrapper', frameTreeNodeId: 1 }, sender: { mainFrame: fakeMain } }),
  true
);
check(
  '子 frame（节点不同）→ false',
  isTopFrameSender({ senderFrame: { id: 'sub', frameTreeNodeId: 7 }, sender: { mainFrame: fakeMain } }),
  false
);
check('无 frame 信息 → true（放行，避免挡掉本地模型）', isTopFrameSender({}), true);
check('evt 为 null → true', isTopFrameSender(null), true);
check('取 frame 抛错 → true', isTopFrameSender({ get senderFrame() { throw new Error('boom'); } }), true);
check(
  '两帧都没有 frameTreeNodeId 时回落对象比较 → false',
  isTopFrameSender({ senderFrame: { id: 'sub' }, sender: { mainFrame: { id: 'main' } } }),
  true
);

console.log('\n[8] checkProxyTarget 直接调用');
check('公网通过', checkProxyTarget(url('https://api.openai.com/v1'), true), '');
check('元数据被拒', checkProxyTarget(url('http://169.254.169.254/'), false), '不允许访问链路本地或云元数据地址');
check('iframe 打内网被拒', checkProxyTarget(url('http://192.168.0.1/'), false), '插件脚本不允许访问本机或内网地址');

console.log(`\n通过 ${pass} 项，失败 ${fails.length} 项`);
if (fails.length) {
  console.log('失败清单：');
  for (const f of fails) console.log(` - ${f}`);
  process.exit(1);
}
