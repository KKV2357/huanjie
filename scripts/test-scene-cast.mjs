/**
 * 正文插图「同脸」回归（选角 + 参考图）
 *
 * 锁这几件事：
 *   1. 选角：按名字在正文里找出场，主角固定在场，单字名不误伤，最多 4 人；
 *   2. NAI 请求体：参考图放进 reference_image_multiple，三个数组一一对应；
 *   3. 链路：任务中心先选角 → 取肖像 → 拼提示词 → 把 base64 发给渠道；
 *   4. 开关能关，关掉不影响纯文字出图。
 *
 * 纯 TS 模块，直接跑：node --experimental-strip-types scripts/test-scene-cast.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const castMod = await import(pathToFileURL(path.join(root, 'src/engine/rules/image/sceneCast.ts')).href)
const payloadMod = await import(pathToFileURL(path.join(root, 'src/engine/rules/image/imageApiPayload.ts')).href)
const { SCENE_CAST_MAX, matchCastNames, pickSceneCast, describeSceneCast } = castMod
const { buildNaiBody } = payloadMod

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fails.push(name)
    console.log(`  FAIL ${name}\n       实际 ${JSON.stringify(actual)}\n       期望 ${JSON.stringify(expected)}`)
  }
}
const checkTrue = (name, value) => check(name, !!value, true)

console.log('\n[1] 按名字选角')
const narrative = '沈砚推门进来，清羽正坐在窗边，旁边站着沈砚师兄。'
check('命中两个人', matchCastNames(narrative, ['沈砚', '清羽']), ['沈砚', '清羽'])
check('按正文出现顺序', matchCastNames('清羽先开口，沈砚点头。', ['沈砚', '清羽']), ['清羽', '沈砚'])
check('长名字优先认领', matchCastNames('沈砚师兄抱剑而立', ['沈砚', '沈砚师兄']), ['沈砚师兄'])
check(
  '短名在别处独立出现时仍算',
  matchCastNames('沈砚师兄抱剑而立，沈砚在门外等。', ['沈砚', '沈砚师兄']),
  ['沈砚师兄', '沈砚'],
)
check('单字名不参与', matchCastNames('雪落满城，陆清羽收伞', ['雪', '陆清羽']), ['陆清羽'])
check('空正文不选人', matchCastNames('', ['沈砚']), [])
check('名字不在正文就不选', matchCastNames('街上空无一人', ['沈砚']), [])
check('上限默认 4 人', SCENE_CAST_MAX, 4)
check(
  '超出上限截断',
  matchCastNames('甲一 乙二 丙三 丁四 戊五', ['甲一', '乙二', '丙三', '丁四', '戊五']),
  ['甲一', '乙二', '丙三', '丁四'],
)

console.log('\n[2] 组队：主角固定在场')
const roster = [
  { name: '沈砚', portraitId: 'p-player', anchorText: '眉眼清冷' },
  { name: '清羽', portraitId: 'p-qingyu', anchorText: '银发赤瞳' },
  { name: '陆先生', portraitId: 'p-lu', anchorText: '温润' },
  { name: '无名氏', portraitId: '', anchorText: '没有肖像' },
]
const picked = pickSceneCast('清羽递过一盏灯。', roster, { always: '沈砚' })
check('主角排第一', picked.map((c) => c.name), ['沈砚', '清羽'])
checkTrue('主角带着肖像 id', picked[0].portraitId === 'p-player')
checkTrue('没肖像的不会入选', !picked.some((c) => c.name === '无名氏'))
check(
  '正文没提主角也照样在场',
  pickSceneCast('四下无人。', roster, { always: '沈砚' }).map((c) => c.name),
  ['沈砚'],
)
check(
  '上限生效',
  pickSceneCast('沈砚 清羽 陆先生', roster, { always: '沈砚', max: 2 }).length,
  2,
)
check(
  '同一张肖像不重复放',
  pickSceneCast('清羽 清羽', roster, { always: '沈砚' }).map((c) => c.portraitId),
  ['p-player', 'p-qingyu'],
)
check('没有角色时为空', pickSceneCast('街上无人', [], {}), [])
check('日志文案', describeSceneCast(picked), '参考肖像：沈砚、清羽')

console.log('\n[3] NAI 请求体的参考图字段')
const noRef = buildNaiBody({ prompt: 'scenery', model: 'nai-diffusion-4-5-full', size: '1216x832' })
checkTrue('没有参考图时不带字段', !('reference_image_multiple' in noRef.parameters))
const refs = buildNaiBody({
  prompt: 'scenery',
  model: 'nai-diffusion-4-5-full',
  size: '1216x832',
  referenceImages: ['data:image/png;base64,AAA', 'data:image/jpeg;base64,BBB'],
})
check('参考图剥掉 data 前缀', refs.parameters.reference_image_multiple, ['AAA', 'BBB'])
check('提取度与参考图一一对应', refs.parameters.reference_information_extracted_multiple, [1, 1])
check('强度与参考图一一对应', refs.parameters.reference_strength_multiple, [0.7, 0.7])
const five = buildNaiBody({
  prompt: 'scenery',
  model: 'nai-diffusion-4-5-full',
  size: '1216x832',
  referenceImages: ['A', 'B', 'C', 'D', 'E'],
})
check('最多 4 张', five.parameters.reference_image_multiple.length, 4)
check('空白图会被丢掉', buildNaiBody({
  prompt: 'x',
  model: 'nai-diffusion-4-5-full',
  size: '1216x832',
  referenceImages: ['', '  '],
}).parameters.reference_image_multiple, undefined)

console.log('\n[4] 链路接线')
const gen = read('src/engine/rules/image/imageGenerationService.ts')
checkTrue('NAI 生成函数收参考图', /referenceImages\?: string\[\]/.test(gen))
checkTrue('NAI 请求体透传参考图', /referenceImages,\s*\n\s*\}\);/.test(gen) || /buildNaiBody\(\{[\s\S]{0,300}referenceImages/.test(gen))
checkTrue('统一入口透传参考图', /referenceImages: options\?\.referenceImages/.test(gen) || /options\?\.referenceImages/.test(gen))

const service = read('src/engine/rules/image/sceneImageService.ts')
checkTrue('有同脸开关', /huanjie_scene_ref_portrait/.test(service))
checkTrue('默认开', /!== '0'/.test(service))
checkTrue('从名录收出场角色', /export function collectSceneCandidates/.test(service))
checkTrue('取肖像并转 base64', /export async function loadCastReferences/.test(service) && /base64/.test(service))
checkTrue('只有 NAI 真的带参考图', /const referenceImages = isNai \? options\.referenceImages \|\| \[\] : \[\]/.test(service))
checkTrue('渲染时把参考图发给渠道', /referenceImages: request\.referenceImages/.test(service))
checkTrue('其他角色锚点写进提示词', /others[\s\S]{0,200}anchorText/.test(service))

const center = read('src/engine/rules/image/imageTaskCenter.ts')
checkTrue('任务中心先选角', /collectSceneCandidates\(narrativeText\)/.test(center))
checkTrue('任务中心先取肖像', /loadCastReferences\(cast\)/.test(center))
checkTrue('开关关掉就不选角', /isSceneRefPortraitEnabled\(\) \? collectSceneCandidates/.test(center))
checkTrue('参考图传给 prepare', /referenceImages: refs\.images/.test(center))

const prompt = read('src/engine/rules/image/sceneImagePrompt.ts')
checkTrue('提示词有出场角色段', /【出场角色 · 各自的脸】/.test(prompt))
checkTrue('提示词有参考图说明', /【参考图】/.test(prompt))
checkTrue('明确不许串脸', /不得互相串脸/.test(prompt))

const gallery = read('src/ui/views/game/GalleryPage.vue')
checkTrue('面板上有开关', /v-model="sceneRefPortrait"/.test(gallery))
checkTrue('切换即保存', /setSceneRefPortraitEnabled\(on\)/.test(gallery))

const pkg = JSON.parse(read('package.json'))
check('登记 test:scenecast', pkg.scripts['test:scenecast'], 'node --experimental-strip-types scripts/test-scene-cast.mjs')

const total = pass + fails.length
console.log(`\n正文同脸：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
