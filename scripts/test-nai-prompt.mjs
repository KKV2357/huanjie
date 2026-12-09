/**
 * NAI 生图提示词回归（英文标签化 + 512 T5 预算）
 *
 * 锁这几件事：
 *   1. 输出必须是纯英文——NAI 读不懂中文，中文留在里面既占 token 又不起作用；
 *   2. 正面提示词合计不越过 512 个 T5 token（基础段 + 角色段一起算，这是硬上限）；
 *   3. 超长输入按优先级裁剪，裁掉的是尾部（额外描述 / 场景），不是画质与画风；
 *   4. 三套子画风有区分度，且都带自己的服装与场景体系；
 *   5. 玩家自己写的英文描述原样保留，中文描述只按词表命中；
 *   6. 负面提示词也是英文。
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { compileFiles, resolveTmp } from './lib/testCompile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0;
const fails = [];
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fails.push(name + (detail ? ` — ${detail}` : ''));
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const outDir = path.join(root, '.tmp-naiprompt');
compileFiles({
  outDir,
  files: ['src/engine/rules/image/naiPrompt.ts'],
  module: 'esnext',
});
const m = await import(pathToFileURL(resolveTmp(outDir, 'naiPrompt.js')).href + `?v=${Date.now()}`);
const {
  NAI_T5_TOKEN_LIMIT,
  NAI_DEFAULT_NEGATIVE,
  estimateT5Tokens,
  fitNaiBudget,
  extractTags,
  buildNaiPortraitPrompt,
  buildNaiScenePrompt,
  buildNaiPartPrompt,
  describeNaiBudget,
  parseArtistTags,
  estimateNaiBaseline,
  naiNegativePrompt,
} = m;

const hasCjk = (text) => /[\u4e00-\u9fff]/.test(String(text || ''));
const tagsOf = (prompt) => String(prompt).split(',').map((t) => t.trim()).filter(Boolean);

console.log('\n[1] token 估算');
check('空串为 0', estimateT5Tokens('') === 0);
// 安全系数是保守上取整，1 个词算 2 是预期行为：宁可低估额度也不越 512
check('单个短词偏保守（2）', estimateT5Tokens('cat') === 2, `得到 ${estimateT5Tokens('cat')}`);
check('估算随长度单调增', estimateT5Tokens('masterpiece best quality') > estimateT5Tokens('masterpiece'));
check('长词比短词贵', estimateT5Tokens('characterdesign') > estimateT5Tokens('cat'));
check('估算含安全余量（1 词 8 字符 > 1）', estimateT5Tokens('abcdefgh') > 1);

console.log('\n[2] 预算裁剪');
const small = fitNaiBudget([{ label: 'x', tags: ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)] }], 30);
check('超预算时截断', small.truncated === true);
check('截断后不越界', small.tokens <= 30, `得到 ${small.tokens}`);
check('截断保留前面的标签', small.prompt.startsWith('aaaa'), `得到 ${small.prompt.slice(0, 20)}`);

const roomy = fitNaiBudget([{ label: 'x', tags: ['masterpiece', 'best quality'] }], NAI_T5_TOKEN_LIMIT);
check('预算充足时不截断', roomy.truncated === false);
check('预算充足时全部保留', tagsOf(roomy.prompt).length === 2);

console.log('\n[3] 中文 → 英文标签');
check('黑发映射', extractTags('一头乌黑长发').includes('black hair'));
check('长发映射', extractTags('一头乌黑长发').includes('long hair'));
check('清冷气质映射', extractTags('气质清冷').includes('cold expression'));
check('场景映射（山门）', extractTags('站在山门石阶前').includes('stone stairs'));
check('无命中返回空', extractTags('他的性格很复杂').length === 0);
check('英文原样保留', JSON.stringify(extractTags('silver hair, red eyes')) === JSON.stringify(['silver hair', 'red eyes']));
check('英文去重', extractTags('silver hair, silver hair').length === 1);
check('中文输出不含中文', !hasCjk(extractTags('银白长发 红瞳 高挑 雪白肌肤').join(', ')));

console.log('\n[4] 肖像提示词');
const portrait = buildNaiPortraitPrompt({
  styleKey: 'xianxia',
  gender: '女',
  race: '人族',
  appearance: '银白长发，红瞳，身形高挑，肤色雪白，气质清冷',
  anchorText: '面容清丽，眉目疏淡，右眼下有一颗泪痣',
  location: '青云山山门',
  extra: '手持长剑',
});
check('输出纯英文', !hasCjk(portrait.prompt), portrait.prompt.slice(0, 80));
check('不超 512 token', portrait.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${portrait.tokens}`);
check('含 1girl', portrait.prompt.includes('1girl'));
check('含画质标签', portrait.prompt.includes('masterpiece'));
check('含仙侠画风', portrait.prompt.includes('hanfu'));
check('含发色', portrait.prompt.includes('silver hair'));
check('含瞳色', portrait.prompt.includes('red eyes'));
check('含泪痣', portrait.prompt.includes('mole under eye'));
check('含场景', portrait.prompt.includes('stone stairs'));
check('含额外描述', portrait.prompt.includes('holding sword'));
check('竖构图标签', portrait.prompt.includes('upper body'));
check('预算描述可读', describeNaiBudget(portrait).includes('/512'));

console.log('\n[5] 三套子画风有区分度');
const x = buildNaiPortraitPrompt({ styleKey: 'xianxia', gender: '女' });
const a = buildNaiPortraitPrompt({ styleKey: 'ancient', gender: '女' });
const md = buildNaiPortraitPrompt({ styleKey: 'modern', gender: '女' });
check('仙侠含云雾', x.prompt.includes('floating clouds'));
check('古代含暖光', a.prompt.includes('warm lighting'));
check('现代含城市街道', md.prompt.includes('city street'));
check('仙侠不含现代街道', !x.prompt.includes('city street'));
check('现代不含汉服', !md.prompt.includes('hanfu'));
check('三套互不相同', new Set([x.prompt, a.prompt, md.prompt]).size === 3);

console.log('\n[6] 男性与特殊性别');
check('男性 → 1boy', buildNaiPortraitPrompt({ styleKey: 'xianxia', gender: '男' }).prompt.includes('1boy'));
check('扶他 → futanari', buildNaiPortraitPrompt({ styleKey: 'xianxia', gender: '扶他' }).prompt.includes('futanari'));
check('缺性别默认 1girl', buildNaiPortraitPrompt({ styleKey: 'xianxia' }).prompt.includes('1girl'));

console.log('\n[7] 正文插图');
const scene = buildNaiScenePrompt({
  styleKey: 'xianxia',
  narrative: '她站在山门石阶前，银白长发被山风吹起，手中握着长剑，远处云海翻涌。',
  anchorText: '红瞳，泪痣',
  location: '青云山',
  gender: '女',
});
check('输出纯英文', !hasCjk(scene.prompt), scene.prompt.slice(0, 80));
check('不超 512 token', scene.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${scene.tokens}`);
check('场景构图标签', scene.prompt.includes('scenery') && scene.prompt.includes('wide shot'));
check('从正文抽到长剑', scene.prompt.includes('holding sword'));
check('从正文抽到云海', scene.prompt.includes('sea of clouds'));
check('不含肖像构图', !scene.prompt.includes('upper body'));

console.log('\n[8] 部位特写');
const part = buildNaiPartPrompt({
  part: '胸部',
  gender: '女',
  styleKey: 'xianxia',
  appearance: '雪白肌肤',
  description: '柔软饱满',
});
check('输出纯英文', !hasCjk(part.prompt), part.prompt.slice(0, 80));
check('不超 512 token', part.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${part.tokens}`);
check('含近景构图', part.prompt.includes('close-up'));
check('含部位标签', part.prompt.includes('breasts'));
check('不含头部', part.prompt.includes('no head'));

console.log('\n[9] 超长输入的压力测试');
// 必须用英文长串：中文词典没命中时不会产生标签，等于没压力
const longInput = Array.from({ length: 400 }, (_, i) => `extra detail number ${i}`).join(', ');
const stressed = buildNaiPortraitPrompt({
  styleKey: 'modern',
  gender: '女',
  appearance: '银白长发 红瞳 高挑 雪白 清冷 妩媚 温柔 忧郁 慵懒 知性 端庄 微笑',
  anchorText: '兽耳 尾巴 泪痣 疤痕 眼镜 面具 纹身 耳环 项链 玉佩 发簪 披帛',
  currentLook: '长裙 短裙 风衣 衬衫 针织 T恤 披风 斗篷',
  location: '咖啡馆 公园 街道 教室 卧室 客厅 书房',
  extra: longInput,
});
check('压力测试仍不超 512', stressed.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${stressed.tokens}`);
check('压力测试输出纯英文', !hasCjk(stressed.prompt));
check('压力测试保住画质段', stressed.prompt.includes('masterpiece'));
check('压力测试保住画风段', stressed.prompt.includes('modern'));
check('压力测试触发裁剪标记', stressed.truncated === true);

console.log('\n[10] 负面提示词');
check('负面词是英文', !hasCjk(NAI_DEFAULT_NEGATIVE));
check('负面词含 lowres', NAI_DEFAULT_NEGATIVE.includes('lowres'));
check('负面词含 watermark', NAI_DEFAULT_NEGATIVE.includes('watermark'));
check('负面词长度合理（<200 token）', estimateT5Tokens(NAI_DEFAULT_NEGATIVE) < 200, `得到 ${estimateT5Tokens(NAI_DEFAULT_NEGATIVE)}`);

console.log('\n[11] 画师串');
check('空串解析为空数组', parseArtistTags('').length === 0);
check('空白串解析为空数组', parseArtistTags('   \n  ').length === 0);
check('裸词自动补前缀', parseArtistTags('wd').join() === 'artist:wd', parseArtistTags('wd').join());
check('已带前缀不重复补', parseArtistTags('artist:wd').join() === 'artist:wd', parseArtistTags('artist:wd').join());
check('前缀大小写归一', parseArtistTags('ARTIST:wd').join() === 'artist:wd', parseArtistTags('ARTIST:wd').join());
check('前缀带空格归一', parseArtistTags('artist : wd').join() === 'artist:wd', parseArtistTags('artist : wd').join());
check('逗号分隔多个', parseArtistTags('wd, ask').length === 2, parseArtistTags('wd, ask').join());
check('中文逗号也能分', parseArtistTags('wd，ask').length === 2, parseArtistTags('wd，ask').join());
check('换行也能分', parseArtistTags('wd\nask').length === 2, parseArtistTags('wd\nask').join());
check('重复画师去重', parseArtistTags('wd, artist:wd, WD').length === 1, parseArtistTags('wd, artist:wd, WD').join());

const artistPrompt = 'wd, ask, ciloranko';
const withArtist = buildNaiPortraitPrompt({
  styleKey: 'xianxia',
  gender: '女',
  appearance: '银白长发 红瞳',
  artist: artistPrompt,
});
check('画师串进入提示词', withArtist.prompt.includes('artist:wd'), withArtist.prompt.slice(0, 160));
check('画师串三个都在', ['artist:wd', 'artist:ask', 'artist:ciloranko'].every((t) => withArtist.prompt.includes(t)));
// 位置断言：画质词之后、渲染域之前。玩家指定的画风权重必须压过内置渲染词。
const idxQuality = withArtist.prompt.indexOf('masterpiece');
const idxArtist = withArtist.prompt.indexOf('artist:wd');
const idxRender = withArtist.prompt.indexOf('clean lineart');
check('画师串在画质词之后', idxArtist > idxQuality, `${idxQuality} -> ${idxArtist}`);
check('画师串在渲染词之前', idxArtist < idxRender, `${idxArtist} -> ${idxRender}`);
check('不填画师串时无 artist: 标签', !buildNaiPortraitPrompt({ styleKey: 'xianxia', gender: '女' }).prompt.includes('artist:'));

// 预算必须算上画师串：塞满预算的画师串不能凭空消失
const fatArtist = Array.from({ length: 300 }, (_, i) => `artiststyle${i}`).join(', ');
const fatFitted = buildNaiPortraitPrompt({ styleKey: 'xianxia', gender: '女', appearance: '银白长发', artist: fatArtist });
check('超长画师串仍不超 512', fatFitted.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${fatFitted.tokens}`);
check('超长画师串被截断', fatFitted.truncated === true);
check('超长画师串仍保住画质段', fatFitted.prompt.includes('masterpiece'));

// 正文插图与隐私特写也要带画师串，否则同一个渠道出来的画风会不一致
const sceneWithArtist = buildNaiScenePrompt({ styleKey: 'xianxia', gender: '女', action: '行走', artist: artistPrompt });
check('正文插图带画师串', sceneWithArtist.prompt.includes('artist:wd'), sceneWithArtist.prompt.slice(0, 120));
const partWithArtist = buildNaiPartPrompt({ styleKey: 'xianxia', gender: '女', appearance: '雪白肌肤', artist: artistPrompt });
check('隐私特写带画师串', partWithArtist.prompt.includes('artist:wd'), partWithArtist.prompt.slice(0, 120));
check('三类提示词都算上画师串预算', partWithArtist.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${partWithArtist.tokens}`);

// 面板显示的基线必须来自 builder 现算，不能是面板里另抄的一份（两份字符串一定会漂移）
const baseline = estimateNaiBaseline();
check('基线大于 0', baseline > 0, `得到 ${baseline}`);
check('基线本身不超 512', baseline <= NAI_T5_TOKEN_LIMIT, `得到 ${baseline}`);
check('基线不含外观描述标签', !/silver hair|long hair|red eyes|pale skin/.test(buildNaiPortraitPrompt({ styleKey: 'xianxia' }).prompt));
check('基线等于空角色肖像的占用', baseline === buildNaiPortraitPrompt({ styleKey: 'xianxia' }).tokens, `${baseline}`);

console.log('\n[12] 漫画风锚点与防跑偏');
// 用一个古风写实画师串做压力场景：旧版会被带成古风男性油画
const comic = buildNaiPortraitPrompt({
  styleKey: 'modern',
  gender: '女',
  appearance: '银白长发 红瞳 高挑 雪白肌肤 清冷',
  anchorText: '泪痣 玉佩',
  location: '落地窗',
  artist: 'wlop',
});
for (const tag of ['manga style', 'clean lineart', 'cel shading', 'vibrant colors', 'bright lighting']) {
  check(`含漫画锚点 ${tag}`, comic.prompt.includes(tag));
}
for (const bad of ['semi-realistic', 'subsurface scattering', 'rim light', 'depth of field', 'soft focus', 'detailed skin']) {
  check(`不含写实摄影词 ${bad}`, !comic.prompt.includes(bad));
}
// 身份锚点必须站在画师串之前：这是防「1girl 被画师盖成男性」的关键
const idxAnchor = comic.prompt.indexOf('1girl');
const idxArtistTag = comic.prompt.indexOf('artist:wlop');
const idxHairAnchor = comic.prompt.indexOf('silver hair');
check('画师串存在', idxArtistTag > -1, comic.prompt.slice(0, 120));
check('性别锚点在画师串之前', idxAnchor > -1 && idxAnchor < idxArtistTag, `${idxAnchor} -> ${idxArtistTag}`);
check('发色锚点在画师串之前', idxHairAnchor > -1 && idxHairAnchor < idxArtistTag, `${idxHairAnchor} -> ${idxArtistTag}`);
check('性别锚点仍在', comic.prompt.includes('1girl'));
check('漫画风仍不超 512', comic.tokens <= NAI_T5_TOKEN_LIMIT, `得到 ${comic.tokens}`);

const male = buildNaiPortraitPrompt({ styleKey: 'modern', gender: '男', appearance: '黑发 高挑' });
check('男角色用 1boy', male.prompt.includes('1boy'));
check('男角色不带 1girl', !male.prompt.includes('1girl'));

console.log('\n[13] 负面提示词防跑偏');
const ucFemale = naiNegativePrompt('low quality, blurry', '女');
check('uc 保留玩家自定义', ucFemale.includes('low quality') && ucFemale.includes('blurry'));
check('uc 保留默认画质词', ucFemale.includes('lowres') && ucFemale.includes('bad anatomy'));
check('uc 有漫画风保护词', ucFemale.includes('oil painting') && ucFemale.includes('photorealistic'));
check('uc 有 3d render 保护', ucFemale.includes('3d render'));
check('女角色 uc 禁 1boy', ucFemale.includes('1boy') && !ucFemale.includes('1girl'));
const ucMale = naiNegativePrompt('', '男');
check('男角色 uc 禁 1girl', ucMale.includes('1girl') && !ucMale.includes('1boy'));
check('uc 去重', (ucFemale.match(/low quality/g) || []).length === 1);
check('空自定义 uc 仍可用', ucMale.length > 40);
check('uc 是纯英文', !hasCjk(ucFemale));

const total = pass + fails.length;
console.log(`\nNAI 生图提示词：${pass}/${total} 通过`);
if (fails.length) {
  console.log('失败项：');
  for (const f of fails) console.log(`  - ${f}`);
  process.exit(1);
}
