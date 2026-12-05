/**
 * [特质条数] 每个角色 1~3 条（用户 2026-11-26 定）
 *
 * 这条限制落了三处，任何一处松掉都会破功：
 *   - 常量：constants/talentDb.ts 的 TRAIT_COUNT_MIN / TRAIT_COUNT_MAX
 *   - 运行时：NPC 天赋整份规范化时截断到 3 条；创角 UI 满 3 条不再让选；
 *     老档/预设超标的在读档修复里截断
 *   - 提示词：AI 给新 NPC 造天赋时不要超过 3 条
 *
 * 纯文本断言，不编译源码。
 * 用法：node scripts/test-trait-limit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const talentDb = read('src/shared/constants/talentDb.ts');
const creationStore = read('src/app/stores/characterCreationStore.ts');
const traitStep = read('src/ui/components/character-creation/Step_TraitSelection.vue');
const characterStore = read('src/app/stores/characterStore.ts');
const dataRepair = read('src/engine/settle/dataRepair.ts');
const creationView = read('src/ui/views/CharacterCreation.vue');
const defs = read('src/engine/prompt/assembly/definitions/dataDefinitions.ts');

let pass = 0;
const fails = [];
const check = (name, ok) => {
  if (ok) pass += 1;
  else fails.push(name);
};

// ── 1. 常量：上下限只有一个来源 ───────────────────────────────
check('定义了最少 1 条', /export const TRAIT_COUNT_MIN = 1;/.test(talentDb));
check('定义了最多 3 条', /export const TRAIT_COUNT_MAX = 3;/.test(talentDb));
check('NPC 天赋上限直接引用这个常量（不再各写一个 3）', /TALENTS_PER_NPC = TRAIT_COUNT_MAX/.test(talentDb));

// ── 2. NPC 天赋：整份规范化时截断 ───────────────────────────
check(
  'canonicalizeNpcTalents 满 3 条后不再收',
  /list\.length >= TRAIT_COUNT_MAX/.test(talentDb),
)
check(
  '天赋库提示词写的是「1~3 条」而不是「固定 3 个」',
  /\$\{TRAIT_COUNT_MIN\}~\$\{TRAIT_COUNT_MAX\} 个天赋/.test(talentDb),
)
check('天赋库提示词说明超过上限只留前 3 条', /超过 \$\{TRAIT_COUNT_MAX\} 条的一律只留前/.test(talentDb));

// ── 3. 创角：选到 3 条就停，少于 1 条不能进下一步 ─────────────
check('toggleTrait 有「已满不加」的守卫', /else if \(list\.length < TRAIT_COUNT_MAX\) list\.push\(id\)/.test(creationStore));
check('setTraits 也截到上限（预设/旧数据导入）', /ids\.filter\(traitAllowed\)\.slice\(0, TRAIT_COUNT_MAX\)/.test(creationStore));
check('随机抽取先算剩余名额', /TRAIT_COUNT_MAX - characterExtras\.value\.trait_ids\.length/.test(creationStore));
check('随机抽取不超过剩余名额', /Math\.min\(count, remainingSlots\)/.test(creationStore));
check('UI 已选计数显示 x/3', /TRAIT_COUNT_MAX }}/.test(traitStep) || /{{ TRAIT_COUNT_MAX }}/.test(traitStep));
check('UI 满 3 条点选给提示', /特质最多 \$\{TRAIT_COUNT_MAX\} 条，先移除一条再选/.test(traitStep));
check('UI canAdd 也受上限约束', /trait_ids\.length >= TRAIT_COUNT_MAX\) return false/.test(traitStep));
check('第 6 步本来就要至少选 1 条才能下一步', /trait_ids\.length > 0/.test(creationView));

// ── 4. 玩家特质：存档里超标的截断 ───────────────────────────
check('characterStore 写入特质时截到上限', /\)\)\)\.slice\(0, TRAIT_COUNT_MAX\)/.test(characterStore));
check('读档修复截断玩家特质', /特质 = traitsRaw\.slice\(0, TRAIT_COUNT_MAX\)/.test(dataRepair));
check('截断时会写日志（便于排查老档）', /特质超过 \$\{TRAIT_COUNT_MAX\} 条/.test(dataRepair));

// ── 5. 提示词：AI 造 NPC 天赋不要超过 3 条 ──────────────────
check(
  'NPC 天赋字段写明 1~3 条',
  /条数 \$\{TRAIT_COUNT_MIN\}~\$\{TRAIT_COUNT_MAX\} 条/.test(defs),
)
check(
  '玩家天赋字段也写明 1~3 条',
  /条数 \$\{TRAIT_COUNT_MIN\}~\$\{TRAIT_COUNT_MAX\} 条）|条数 \$\{TRAIT_COUNT_MIN\}~\$\{TRAIT_COUNT_MAX\} 条\)/.test(defs),
)
check('NPC 生成质量要求里也是 1~3 条（不再写死 3 个）', /TRAIT_COUNT_MIN\}~\$\{TRAIT_COUNT_MAX\} 条\(上限/.test(defs));

if (fails.length) {
  console.error('\n特质条数（1~3）失败项：');
  for (const f of fails) console.error('  -', f);
  console.error(`\n特质条数测试：${pass} 通过，${fails.length} 失败`);
  process.exit(1);
}
console.log(`特质条数测试：${pass} 通过，0 失败`);
