/**
 * NPC 称呼分层回归：一个角色对玩家要有「正式」「私下」两套叫法，
 * 两套都由 AI 生成、随关系演化、按场合挑，玩家也能在人物页改。
 *
 * 只做静态检查，不跑引擎：字段名、提示词条款、界面接线这三处必须同时存在，
 * 少任何一处都会变成「界面能填但 AI 不看」或「AI 会写但界面看不到」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let pass = 0;
const fails = [];
const check = (name, ok) => {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fails.push(name);
    console.log(`  FAIL ${name}`);
  }
};

const schema = read('src/schema/game.d.ts');
console.log('\n[一] 数据结构');
check('NpcProfile 有 对玩家称呼', /对玩家称呼\?:\s*\{\s*正式\?: string;\s*私下\?: string \}/.test(schema));
check('关系录条目有 正式称呼', /interface NpcRelationEntry[\s\S]{0,600}正式称呼\?: string/.test(schema));
check('关系录条目有 私下称呼', /interface NpcRelationEntry[\s\S]{0,600}私下称呼\?: string/.test(schema));
check('旧字段 本角色称对方 保留（读老存档）', /本角色称对方\?: string/.test(schema));

const defs = read('src/engine/prompt/assembly/definitions/dataDefinitions.ts');
console.log('\n[二] 提示词：字段定义');
check('NPC 结构里写了 对玩家称呼', /对玩家称呼\?:\{正式:str,私下:str\}/.test(defs));

const rules = read('src/engine/prompt/assembly/definitions/businessRules.ts');
console.log('\n[三] 提示词：用法条款');
check('有 [NPC称呼分层] 条款', rules.includes('[NPC称呼分层]'));
check('写明两层含义', /正式=外人面前/.test(rules) && /私下=独处/.test(rules));
check('要求建档时默认生成', rules.includes('默认生成'));
check('写明随关系演化', rules.includes('演化') && rules.includes('关系变好'));
check('写明按场合挑、非机械替换', rules.includes('按场合挑') && rules.includes('不是机械替换'));
check('玩家优先可指定称呼', /玩家优先:玩家说/.test(rules));

const page = read('src/ui/views/game/NpcsPage.vue');
console.log('\n[四] 界面接线');
check('关系卡有两个称呼输入', /v-model="r\.正式称呼"/.test(page) && /v-model="r\.私下称呼"/.test(page));
check('玩家那条写回 对玩家称呼', /n\.对玩家称呼 = \{/.test(page));
check('读档时优先取 对玩家称呼', /toPlayer\.正式/.test(page) && /toPlayer\.私下/.test(page));
check('老字段降级为私下称呼', /r\.本角色称对方 \|\|/.test(page));

console.log(`\nNPC 称呼分层回归：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  console.log(`失败项：${fails.join('、')}`);
  process.exitCode = 1;
}
