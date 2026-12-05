/**
 * 开局伪装开关回归（src/utils/disguisePref.ts）
 *
 * 锁定三件事：默认关闭、开→读回为开、设置文件损坏时不炸（按默认关闭）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.tmp-disguise-pref');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(path.join(root, 'src/engine/prompt/disguisePref.ts'), path.join(outDir, 'disguisePref.ts'));

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'disguisePref.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
);

// 极简 localStorage 替身：只实现 getItem / setItem
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const D = await import(pathToFileURL(path.join(outDir, 'disguisePref.js')).href);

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

console.log('\n[一] 默认与开关');
check('没有任何设置时默认关闭', D.isDisguiseLoginEnabled(), false);
D.setDisguiseLoginEnabled(true);
check('开启后读回为开', D.isDisguiseLoginEnabled(), true);
D.setDisguiseLoginEnabled(false);
check('关闭后读回为关', D.isDisguiseLoginEnabled(), false);

console.log('\n[二] 不破坏同一份设置里的其它字段');
store.set('dad_game_settings', JSON.stringify({ splitResponseGeneration: true, uiScale: 110 }));
D.setDisguiseLoginEnabled(true);
const merged = JSON.parse(store.get('dad_game_settings'));
check('保留原字段', [merged.splitResponseGeneration, merged.uiScale], [true, 110]);
check('写入新字段', merged.disguiseEnabled, true);

console.log('\n[三] 坏数据');
store.set('dad_game_settings', '{ 这不是 JSON');
check('设置文件损坏时按默认关闭', D.isDisguiseLoginEnabled(), false);

console.log('\n[四] 接线（源码静态检查）');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const app = read('src/App.vue');
check('App 按开关决定初始锁定状态', /const\s+appUnlocked\s*=\s*ref\(\s*!isDisguiseLoginEnabled\(\)\s*\)/.test(app), true);
check('App 引入了开关读取函数', /import\s*\{\s*isDisguiseLoginEnabled\s*\}\s*from\s*'@\/engine\/prompt\/disguisePref'/.test(app), true);
const panel = read('src/ui/components/dashboard/SettingsPanel.vue');
check('设置面板有开关行并绑定同一字段', panel.includes('v-model="settings.disguiseEnabled"'), true);
check('设置面板把该字段登记进 reactive settings', /disguiseEnabled:\s*false/.test(panel), true);
const useGame = read('src/app/composables/useGameSettings.ts');
check('设置读写把非 true 视为关闭', useGame.includes('disguiseEnabled: s.disguiseEnabled === true'), true);
check('默认值里登记为关闭', /disguiseEnabled:\s*false/.test(useGame), true);

console.log(`\n开局伪装开关回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
