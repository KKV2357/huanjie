/**
 * 2026-12-08 bug 筛查的回归锁（Bug 11 / 13 / 14 / 15）
 *
 * 这几条都「不会让 tsc 报错、也不会当场崩」，只会在特定路径上悄悄失效：
 *   · Bug 11 渲染框在简洁主题下完全失效（显式选择被主题判定压掉）
 *   · Bug 13 时间点存档入口是死代码，且计时被每回合重置
 *   · Bug 14 无存档时游戏内生图面板打不开
 *   · Bug 15 回合中解绑肖像后，回合末被旧快照复活
 *
 * 用源码文本断言，理由和 test-npc-bottomline 一样：这些是接线与判定顺序问题，
 * 单测要拖进整个 store / 组件树，成本远高于收益，而文本断言足以在改坏时报警。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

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

// ── Bug 11：显式「渲染框」必须优先于主题 ────────────────────────
console.log('\n[Bug 11] 对白渲染框与主题解耦');
const formatted = read('src/ui/components/common/FormattedText.vue');
const settingsPage = read('src/ui/views/game/SettingsPage.vue');

const frameFn = formatted.slice(formatted.indexOf('const dialogueFrames = computed'), formatted.indexOf('/** 对白是否独占一段'));
check('FormattedText 不再以 light 主题提前 return', !/if \(resolvedTheme\.value === 'light'\) return false/.test(frameFn));
check('FormattedText 先判 box → true', /if \(mode === 'box'\) return true/.test(frameFn));
check('FormattedText 再判 color → false', /if \(mode === 'color'\) return false/.test(frameFn));
check('FormattedText 仅 auto 回退主题', /return resolvedTheme\.value !== 'light'/.test(frameFn));

const boxOnFn = settingsPage.slice(settingsPage.indexOf('const boxOn = computed'), settingsPage.indexOf('const rulesOpen'));
check('设置页预览不再以 light 主题提前 return', !/if \(resolvedTheme\.value === 'light'\) return false/.test(boxOnFn));
check('设置页预览先判 box → true', /if \(mode === 'box'\) return true/.test(boxOnFn));
check('设置页预览仅 auto 回退主题', /return resolvedTheme\.value !== 'light'/.test(boxOnFn));

// ── Bug 13：时间点存档 ──────────────────────────────────────────
console.log('\n[Bug 13] 时间点存档入口与计时');
const gameState = read('src/app/stores/gameStateStore.ts');
const aiSystem = read('src/engine/ai/AIBidirectionalSystem.ts');

check('计时重置按存档作用域判断', /if \(snapshotScope !== this\.lastTimeBasedSaveScope\)/.test(gameState));
check('记录了作用域字段', /lastTimeBasedSaveScope: string \| null/.test(gameState));
check(
  '重置包在「换档」判断里',
  /if \(snapshotScope !== this\.lastTimeBasedSaveScope\) \{\s*this\.lastTimeBasedSave = null;/.test(gameState)
);
check('lastTimeBasedSave = null 只出现在换档判断内', (gameState.match(/this\.lastTimeBasedSave = null/g) || []).length === 1);
check('每回合结算后检查时间点存档', /await useGameStateStore\(\)\.checkAndCreateTimeBasedSave\(\)/.test(aiSystem));
check(
  '检查失败不打断本回合',
  /try \{\s*await useGameStateStore\(\)\.checkAndCreateTimeBasedSave\(\);[\s\S]{0,160}\} catch \(timedSaveError\)/.test(aiSystem)
);
check('checkAndCreateTimeBasedSave 仍受开关约束', /if \(!this\.timeBasedSaveEnabled\) \{\s*return;/.test(gameState));
check('间隔判断仍在', /now - this\.lastTimeBasedSave < intervalMs/.test(gameState));

// ── Bug 14：无存档也能进生图管理 ────────────────────────────────
console.log('\n[Bug 14] 生图管理不依赖存档');
const gameView = read('src/ui/views/GameView.vue');
const sidebar = read('src/ui/components/dashboard/LeftSidebar.vue');

check('noDataRequiredRoutes 含 Gallery', /noDataRequiredRoutes = new Set\(\[[\s\S]*?'Gallery'[\s\S]*?\]\)/.test(gameView));
check('Gallery 仍在 panelRoutes（面板能开）', /panelRoutes = new Set\(\[[\s\S]*?'Gallery'/.test(gameView));
check('侧边栏生图入口不再 disabled', !/key: 'gallery'[^\n]*disabled:/.test(sidebar));

// ── Bug 15：肖像解绑不能被快照复活 ──────────────────────────────
console.log('\n[Bug 15] 肖像解绑哨兵值');
const portrait = read('src/engine/rules/image/portraitService.ts');

check('setPortraitId 不再 delete 键', !/else delete holder\.肖像/.test(portrait));
check('setPortraitId 写空串哨兵', /holder\.肖像 = id\b/.test(portrait));
check('persistPortrait 主角分支写空串', /next\.肖像 = id\b/.test(portrait));
check('persistPortrait NPC 分支写空串', /next\[key\]\.肖像 = id\b/.test(portrait));
check('detachPortraitsByIds 主角写空串', /next\.肖像 = ''/.test(portrait));
check('detachPortraitsByIds NPC 写空串', /next\[key\]\.肖像 = ''/.test(portrait));

const merge = aiSystem.slice(aiSystem.indexOf('function mergeImageIdsFromStore'), aiSystem.indexOf('function mergeImageIdsFromStore') + 4200);
check('merge 用 in 判断键是否存在', /'肖像' in liveCharacter/.test(merge));
check('merge 空值删掉快照上的肖像', /else delete identity\.肖像/.test(merge));
check('merge NPC 侧同样处理空串', /if \(hasPortraitKey\) \{[\s\S]{0,120}else delete target\.肖像/.test(merge));
check('merge 空部位图视为清空', /else \{\s*delete snapshotCharacter\.身体\.部位生图/.test(merge));

// ── 画师串：从输入框到提示词的整条接线 ──────────────────────────
// 这条链有四段（类型 / 编辑框 / 保存 / 三个 prepare），断在任何一段都不会报错，
// 只会表现为「填了画师串但出图没变化」，所以用文本断言锁住。
console.log('\n[画师串] 输入框 → 提示词接线');
const apiStore = read('src/app/stores/apiManagementStore.ts');
const apiManager = read('src/app/composables/useApiManager.ts');
const editorModal = read('src/ui/components/dashboard/ApiEditorModal.vue');
const naiPrompt = read('src/engine/rules/image/naiPrompt.ts');

check('APIConfig 声明 artistPrompt', /artistPrompt\?: string/.test(apiStore));
check('编辑框有画师串 textarea', /v-model="draft\.artistPrompt"/.test(editorModal));
check('编辑框显示 token 占用', /artistTokenState\.tokens/.test(editorModal));
check('新增渠道写入 artistPrompt', /addAPI\(\{[\s\S]{0,1200}artistPrompt,/.test(apiManager));
check('更新渠道写入 artistPrompt', /updateAPI\(id, \{[\s\S]{0,600}artistPrompt,/.test(apiManager));
check('非 NAI 渠道清掉画师串', /p === 'nai' \? .*artistPrompt/.test(apiManager));
check('切服务商时删除草稿画师串', /delete draft\.value\.artistPrompt/.test(editorModal));
check('naiPrompt 导出 parseArtistTags', /export function parseArtistTags/.test(naiPrompt));
check('三类 builder 都收 artist 入参', (naiPrompt.match(/artist\?: string/g) || []).length >= 3);
check('三类 builder 都拼画师串段', (naiPrompt.match(/label: '画师串'/g) || []).length === 3);

const portraitSvc = read('src/engine/rules/image/portraitService.ts');
const sceneSvc = read('src/engine/rules/image/sceneImageService.ts');
const partSvc = read('src/engine/rules/image/intimatePortraitService.ts');
check('肖像传 api.artistPrompt', /artist: String\(api\.artistPrompt \|\| ''\)/.test(portraitSvc));
check('正文插图传 api.artistPrompt', /artist: String\(api\.artistPrompt \|\| ''\)/.test(sceneSvc));
check('隐私特写传 api.artistPrompt', /artist: String\(api\.artistPrompt \|\| ''\)/.test(partSvc));

const total = pass + fails.length;
console.log(`\n2026-12-08 回归锁：${pass}/${total} 通过`);
if (fails.length) {
  console.log('失败项：');
  for (const f of fails) console.log(`  - ${f}`);
  process.exit(1);
}
