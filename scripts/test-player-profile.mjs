/**
 * 主角档案回归（人物名录里能不能看自己、能不能改外貌）
 *
 * 锁的是用户提过的那个洞：人物名录能看 NPC 的概况，主角那一行却点不开，
 * 自己的外貌只有变量面板里能读到。这里用源码静态检查把这条链钉住：
 *   · 主角行可点，选中后走「自己的档案」而不是 NPC 详情
 *   · 档案里有外貌一段，没写过时给一句引导
 *   · 修改走统一输入框（多行），写回 角色.身份.外貌 并立刻存档
 *   · 存档序列化确实取的是同一个 character 对象
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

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

const page = read('src/ui/views/game/NpcsPage.vue');
const store = read('src/app/stores/gameStateStore.ts');

console.log('\n[一] 主角行可点开自己的档案');
check('主角行是按钮，点击走 openPlayerDetail', page.includes('class="npc-row-main" @click="openPlayerDetail"'), true);
check('详情栏在主角档案打开时也弹', page.includes('playerDetailOpen || !!selected'), true);
check('选 NPC 时收起主角档案', /const select = \(name: string\) => \{\s*playerDetailOpen\.value = false;/.test(page), true);
check('主角档案分支独立于 NPC 详情', /v-if="playerDetailOpen" class="npc-detail player-detail"/.test(page), true);

console.log('\n[二] 外貌能看见');
check('外貌取自 角色.身份.外貌', page.includes('String((gs.character as any)?.外貌 || \'\').trim()'), true);
check('档案里有「外貌」小节', /<h4 class="gm-label">外貌<\/h4>/.test(page), true);
check('没写过时给引导而不是空白', page.includes('还没有写下外貌描写'), true);
check('列表行有外貌摘要', page.includes('playerLookBrief'), true);

console.log('\n[三] 外貌能改');
check('修改走统一多行输入框', /title: '外貌描写'[\s\S]{0,400}multiline: true/.test(page), true);
check('写回 角色.身份.外貌', page.includes('c.外貌 = text'), true);
check('清空时删字段而不是存空串', page.includes('delete c.外貌'), true);
check('改完立刻存档', /c\.外貌 = text;[\s\S]{0,360}saveCurrentGame\(\)/.test(page), true);
check('入口不止底部一个（小节标题也能改）', (page.match(/@click="editPlayerAppearance"/g) || []).length >= 2, true);

console.log('\n[四] 存档确实带这段');
check('存档序列化写 身份: this.character', store.includes('身份: this.character'), true);

console.log(`\n主角档案回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
