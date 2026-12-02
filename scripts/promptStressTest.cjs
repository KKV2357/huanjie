#!/usr/bin/env node
/**
 * 提示词链路完整性检查（离线，不花 token）
 *
 * 为什么需要这个脚本：
 *   这个项目里「某段提示词本该注入但没注入」是最难发现的一类问题 —— 不报错、不崩溃，
 *   只是模型表现得怪。历史上已经踩过至少两次：
 *     1. 桌面版 isTavernEnv() 恒为 false，把 NSFW 数据结构整段剥掉，存档里一直没有身体字段；
 *     2. 预设夹在文风段之间，被后面的判定系统与状态 JSON 稀释。
 *   这类问题靠肉眼审查代码很难发现，靠真跑一回合又费钱且看不出根因。
 *   这个脚本做纯静态检查：关键段落有没有定义、有没有被拼进请求、条件判断对不对。
 *
 * 用法：
 *   node scripts/promptStressTest.cjs
 *   node scripts/promptStressTest.cjs --json    # 只输出 JSON
 *
 * 退出码：全部通过 0，有失败 1（可直接挂到 CI）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

function read(rel) {
  const p = path.join(SRC, rel);
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    return null;
  }
}

const files = {
  defaultPrompts: read('services/prompts/defaultPrompts.ts'),
  presetOverride: read('services/prompts/presetOverride.ts'),
  promptAssembler: read('utils/prompts/promptAssembler.ts'),
  bidirectional: read('utils/AIBidirectionalSystem.ts'),
  aiService: read('services/aiService.ts'),
  dataDefinitions: read('utils/prompts/definitions/dataDefinitions.ts'),
  writingRules: read('utils/prompts/definitions/writingRules.ts'),
  providerCompat: read('utils/prompts/definitions/providerCompat.ts'),
  sceneCot: read('utils/prompts/definitions/sceneCot.ts'),
  tokenMeter: read('utils/tokenMeter.ts'),
  memoryRefine: read('utils/memoryRefine.ts'),
  imageAnchor: read('utils/imageAnchor.ts'),
  portraitService: read('services/portraitService.ts'),
  coreRules: read('utils/prompts/definitions/coreRules.ts'),
  dbBackfill: read('services/dbEntityBackfill.ts'),
  dbPanel: read('components/dashboard/DatabasePanel.vue'),
  textFormats: read('utils/prompts/definitions/textFormats.ts'),
  dialogueQuotes: read('utils/dialogueQuotes.ts'),
};

const results = [];

function check(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail: detail || '' });
}

function has(fileKey, ...needles) {
  const text = files[fileKey];
  if (!text) return false;
  return needles.every((n) => text.includes(n));
}

// ---------------------------------------------------------------------------
// 1. 提示词条目注册完整性
// ---------------------------------------------------------------------------
const registryKeys = [
  'antiOmniscient',
  'noPlayerControl',
  'emotionGuard',
  'conflictPacing',
  'perspectiveThird',
  'perspectiveFirst',
  'perspectiveSecond',
  'combatCot',
  'judgeCot',
  'providerCompat',
];

for (const key of registryKeys) {
  // 在 getSystemPrompts 的返回对象里应当有形如 `  key: {` 的定义
  const re = new RegExp(`\\n\\s{4}${key}:\\s*\\{`);
  check('条目注册', key, re.test(files.defaultPrompts || ''), re.test(files.defaultPrompts || '') ? '' : '注册表里没有这个 key');
}

// 分类表里要有写作约束与模型兼容两类
check('条目注册', '分类 writing', /writing:\s*\{/.test(files.defaultPrompts || ''));
check('条目注册', '分类 provider', /provider:\s*\{/.test(files.defaultPrompts || ''));

// ---------------------------------------------------------------------------
// 2. 定义文件本身有内容
// ---------------------------------------------------------------------------
check('定义文件', 'writingRules 五条约束', has('writingRules', 'ANTI_OMNISCIENT_RULES', 'NO_PLAYER_CONTROL_RULES', 'EMOTION_GUARD_RULES', 'CONFLICT_PACING_RULES', 'PERSPECTIVE_THIRD'));
check('定义文件', 'providerCompat 四档', has('providerCompat', 'DEEPSEEK_STANDARD_COMPAT', 'DEEPSEEK_LOCK_FORMAT_COMPAT', 'GEMINI_COMPAT', 'GENERIC_COMPAT'));
check('定义文件', 'sceneCot 两条思维链', has('sceneCot', 'COMBAT_COT_RULES', 'JUDGE_COT_RULES'));
check('定义文件', 'tokenMeter 成本估算', has('tokenMeter', 'estimateCost', 'MODEL_PRICING', 'isPeakTime'));

// ---------------------------------------------------------------------------
// 3. 注入链路：定义存在 ≠ 会进请求
// ---------------------------------------------------------------------------
check('注入链路', 'step1 挂写作约束', /writingSection/.test(files.bidirectional || '') && /getPrompt\('antiOmniscient'\)/.test(files.bidirectional || ''));
check('注入链路', 'step1 挂场景思维链', /sceneCotSection/.test(files.bidirectional || '') && /getPrompt\('judgeCot'\)/.test(files.bidirectional || ''));
check('注入链路', 'step1 挂模型兼容档', /compatSection/.test(files.bidirectional || ''));
check('注入链路', 'step1 预设优先级包装', /wrapPresetExtra\(\s*presetExtraStep1/.test(files.bidirectional || ''));
check('注入链路', '非分步路径挂写作约束', /writingSection/.test(files.promptAssembler || '') && /getPrompt\('antiOmniscient'\)/.test(files.promptAssembler || ''));
check('注入链路', '非分步路径挂模型兼容', /providerCompatPrompt/.test(files.promptAssembler || ''));
check('注入链路', '战斗回合条件挂载', /activePrompts\.push\('combat'\)/.test(files.bidirectional || ''));
check('注入链路', '预设包装函数已导出', /export function wrapPresetExtra/.test(files.promptAssembler || ''));
// 对话引号口径必须真的进请求：两条组装路径各一处
check('注入链路', '非分步路径挂对话引号', /dialogueQuoteRule\(getDialogueQuoteStyle\(\)\)/.test(files.promptAssembler || ''));
check('注入链路', '分步第1步挂对话引号', /dialogueQuoteRule\(getDialogueQuoteStyle\(\)\)/.test(files.bidirectional || ''));
check('注入链路', '引号规则两种口径都在', /corner/.test(files.dialogueQuotes || '') && /double/.test(files.dialogueQuotes || ''));

// 预设覆盖：写作层跳过必须真的写进两条组装路径；润色不能偷偷读本地文风
// [改造后] 装配器改成「命中覆盖就 push 一条 skipped、否则 push 段落」的分支写法，
// 断言跟着改成看结构：styleNarrative 必须同时有「被跳过」与「被下发」两条路径。
check(
  '预设覆盖',
  '非分步路径按开关跳过写作层',
  /if \(overrideActive\) \{[\s\S]{0,500}skipped\.push\(\{ id: 'styleNarrative'/.test(files.promptAssembler || '') &&
    /\} else \{[\s\S]{0,500}sections\.push\(\{ id: 'styleNarrative'/.test(files.promptAssembler || '')
);
check('预设覆盖', '分步路径按开关跳过文风', /overrideActive\s*\n\s*\? ''/.test(files.bidirectional || '') && /styleNarrativePrompt, playerPersonalityPrompt/.test(files.bidirectional || ''));
check('预设覆盖', '润色路径覆盖时改读预设正文', /overrideActive \? Promise\.resolve\(''\) : getPrompt\('styleNarrative'\)/.test(files.bidirectional || ''));
check('预设覆盖', 'UI 标记 keys 与覆盖层同源导出', /OVERRIDDEN_PROMPT_KEYS/.test(files.presetOverride || '') && /isPromptKeyOverridden/.test(files.presetOverride || ''));

// ---------------------------------------------------------------------------
// 4. 数据结构：NSFW 字段必须在，且剥除要读玩家开关
// ---------------------------------------------------------------------------
check('数据结构', '私密信息字段存在', /私密信息/.test(files.dataDefinitions || ''));
check('数据结构', '身体部位开发字段存在', /身体部位开发/.test(files.dataDefinitions || ''));
check('数据结构', '仪容字段存在', /仪容/.test(files.dataDefinitions || ''));
check('数据结构', 'stripNsfwContent 仍存在', /export function stripNsfwContent/.test(files.dataDefinitions || ''));

// 仙道历每月 30 天。这里若写回 [1-31]，模型会把 31 日写进存档，
// 读档修复再夹回 30 —— 一个月的最后一天凭空少一天。
check('数据结构', '时间日上限按 30 天月历', /日:num\[1-30\]/.test(files.dataDefinitions || ''));
check('数据结构', '时间定义写明 30 天历法', /每月 30 天/.test(files.dataDefinitions || ''));

// 对话引号：静态段只能「指向口径」，口径本身由设置动态注入。
// 若哪天有人把「对白一律用「」」硬写回静态段，选了 “” 的玩家就会收到互相矛盾的两条规则。
check('数据结构', '文本格式段改成指向[对话引号]', /\[对话引号\]/.test(files.textFormats || ''));
check('数据结构', '文本格式段不再写死一种引号', !/对白一律用「」/.test(files.textFormats || ''));

// 桌面版不能再用 isTavernEnv 决定剥不剥
check('数据结构', '不再用 isTavernEnv 剥离', !/tavernEnv\s*=\s*isTavernEnv\(\)/.test(files.bidirectional || ''), /tavernEnv\s*=\s*isTavernEnv\(\)/.test(files.bidirectional || '') ? '仍然有 tavernEnv = isTavernEnv()，桌面版会恒为 false' : '');

// ---------------------------------------------------------------------------
// 5. 运行时行为契约
// ---------------------------------------------------------------------------
check('运行时', '拒答识别存在', /looksLikeRefusal/.test(files.bidirectional || ''));
check('运行时', 'Gemini 安全参数存在', /safetySettings/.test(files.aiService || ''));
check('运行时', '成本计量已接入诊断', /estimateCost\(/.test(files.aiService || ''));
check('运行时', '诊断记录写入', /huanjie_diag_last_request/.test(files.aiService || ''));
check('运行时', '用量累计写入', /huanjie_cost_accumulator/.test(files.aiService || ''));

// ---------------------------------------------------------------------------
// 5.5 召回精炼与图像锚点
// ---------------------------------------------------------------------------
check('召回与锚点', '二次精炼已接入', /refineRecalledSection\(/.test(files.bidirectional || '') && /refineRecalledSection/.test(files.memoryRefine || ''));
check('召回与锚点', '查询词补在场 NPC', /pickNearbyNpcNames\(/.test(files.bidirectional || '') && /pickNearbyNpcNames/.test(files.memoryRefine || ''));
check('召回与锚点', '图像锚点已接入肖像', /buildCharacterAnchor\(/.test(files.portraitService || '') && /buildCharacterAnchor/.test(files.imageAnchor || ''));
check('召回与锚点', '锚点剔除了易变特征', /stripTransient/.test(files.imageAnchor || ''));

// ---------------------------------------------------------------------------
// 5.6 酒馆预设兼容
// ---------------------------------------------------------------------------
const presetMacrosText = read('services/prompts/presetMacros.ts');
const stImportText = read('services/prompts/stPresetImport.ts');
check('预设兼容', '宏引擎存在', /export function renderStMacros/.test(presetMacrosText || ''));
check('预设兼容', '变量表持久化', /huanjie_st_macro_vars_v1/.test(presetMacrosText || ''));
check('预设兼容', '导入保留原文', /rawContent/.test(stImportText || ''));
check('预设兼容', '运行时渲染已接入 step1', /renderWithPersistedVars\(presetExtraRaw/.test(files.bidirectional || ''));
check('预设兼容', '运行时渲染已接入非分步', /renderWithPersistedVars\(\s*(presetExtraPrompt|presetSource)/.test(files.promptAssembler || ''));

// ---------------------------------------------------------------------------
// 5.7 剧情数据库 → 提示词
//   这一条专治「算了但没进请求」：变化集原先只 console.warn，模型收不到。
// ---------------------------------------------------------------------------
const dbText = read('services/gameDatabase.ts');
const gameStateText = read('stores/gameStateStore.ts');
const changeMergeCount = (files.bidirectional || '').split('changeSummaryInject ? [changeSummaryInject]').length - 1;
check('剧情数据库', '一句话变化摘要已实现', /export function lastChangeSummary/.test(dbText || ''));
check('剧情数据库', '摘要读的是最近两份快照', /all\[all\.length - 2\]/.test(dbText || ''));
check('剧情数据库', '两条生成路径都拼了变化集', changeMergeCount >= 2, `实际拼了 ${changeMergeCount} 处（分步 step1 与一次性各需 1 处）`);
check('剧情数据库', '注入构造读 lastChangeSummary', /lastChangeSummary\(/.test(files.bidirectional || ''));
check('剧情数据库', '注入带「不得再出场」约束', /不得再出场/.test(files.bidirectional || ''));
check('剧情数据库', '快照按存档归属清理', /adoptSnapshotScope/.test(dbText || '') && /adoptSnapshotScope\(snapshotScope\)/.test(gameStateText || ''));
check('剧情数据库', '读档不再无条件清空快照', !/loadFromSaveData[\s\S]{0,600}clearSnapshots\(\)/.test(gameStateText || ''));

// AI 补录：契约里要了字段、解析要带出来、生成流程要落库、表要合并、面板要能删
check('剧情数据库', '一次性生成契约含 new_entities', /"new_entities"/.test(files.coreRules || ''));
check('剧情数据库', '契约写了补录白名单', /\[补录 new_entities\]/.test(files.coreRules || '') && /NPC \/ 物品 \/ 势力/.test(files.coreRules || ''));
check('剧情数据库', '分步第2步契约含 new_entities', /"new_entities"/.test(files.defaultPrompts || ''));
check('剧情数据库', '解析层把 new_entities 带出来', /new_entities: Array\.isArray\(obj\.new_entities\)/.test(files.bidirectional || ''));
check('剧情数据库', '生成流程落库补录', /recordBackfillEntities\(gmResponse\.new_entities/.test(files.bidirectional || ''));
check('剧情数据库', '补录按存档实体去重', /knownEntityNames\(stateForAI\)/.test(files.bidirectional || '') && /export function knownEntityNames/.test(dbText || ''));
check('剧情数据库', '补录并入表并标来源', /loadBackfill/.test(dbText || '') && /来源: 'AI补录'/.test(dbText || ''));
check('剧情数据库', '补录有白名单与上限', /MAX_BACKFILL_PER_TURN/.test(files.dbBackfill || '') && /KIND_ALIASES/.test(files.dbBackfill || ''));
check('剧情数据库', '删过的补录不会复活', /tombstones/.test(files.dbBackfill || '') && /removeBackfillEntity/.test(files.dbBackfill || ''));
check('剧情数据库', '面板可逐条删除补录', /removeBackfillEntity/.test(files.dbPanel || ''));

// ---------------------------------------------------------------------------
// 6. 常见回归陷阱
// ---------------------------------------------------------------------------
// 模板字符串里出现三个反引号会直接截断字符串（本项目踩过一次）
const backtickTrap = [];
for (const [key, text] of Object.entries(files)) {
  if (!text) continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    // 跳过整行注释与正则字面量：这两处的 ``` 不参与字符串拼接
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    if (/match\(\/|match\(\s*\/|new RegExp|replace\(\//.test(line)) return;
    // 代码围栏本身（行首三反引号）是正常用法
    if (/^\s*```/.test(line)) return;
    // 中文句子后面跟三反引号 = 模板字符串里裸用反引号，会把字符串截断
    if (/[\u4e00-\u9fa5].*```/.test(line)) backtickTrap.push(`${key}:${i + 1}`);
  });
}
check('回归陷阱', '模板字符串内无裸三反引号', backtickTrap.length === 0, backtickTrap.join(', '));

// 人称三条不应同时默认开启：只看 perspectiveThird 自己那一块
const thirdBlockMatch = (files.defaultPrompts || '').match(/perspectiveThird:\s*\{([\s\S]*?)\n\s{4}\}/);
const thirdBlock = thirdBlockMatch ? thirdBlockMatch[1] : '';
check('回归陷阱', '第三人称保持默认开启', thirdBlock.length > 0 && !/defaultEnabled:\s*false/.test(thirdBlock), thirdBlock.length ? 'perspectiveThird 被标成了默认关闭' : '没找到 perspectiveThird 条目');

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------
const jsonMode = process.argv.includes('--json');
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;

if (jsonMode) {
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), total: results.length, passed, failed, results }, null, 2));
} else {
  const groups = [...new Set(results.map((r) => r.group))];
  console.log('');
  console.log('提示词链路完整性检查');
  console.log(`时间 ${new Date().toLocaleString('zh-CN')}`);
  console.log('');
  for (const g of groups) {
    console.log(`【${g}】`);
    for (const r of results.filter((x) => x.group === g)) {
      const mark = r.ok ? 'PASS' : 'FAIL';
      console.log(`  ${mark}  ${r.name}${r.ok ? '' : '  ← ' + (r.detail || '未通过')}`);
    }
    console.log('');
  }
  console.log(`合计 ${results.length} 项：通过 ${passed}，失败 ${failed}`);
  if (failed === 0) console.log('全部通过。');
  else console.log('有检查未通过，请对照上面的 FAIL 行排查。');
  console.log('');
}

// 报告落盘，方便对比两次改动之间有没有退化
try {
  const outDir = path.join(ROOT, 'artifacts');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'prompt-stress-report.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), total: results.length, passed, failed, results }, null, 2),
    'utf8'
  );
} catch (_) {
  /* 报告写不进去不影响检查结果 */
}

process.exit(failed === 0 ? 0 : 1);
