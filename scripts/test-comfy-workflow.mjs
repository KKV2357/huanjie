/**
 * ComfyUI 生图链路回归
 *
 * 直接 `node scripts/test-comfy-workflow.mjs`
 *
 * 覆盖四件事：
 *   1. 工作流识别：API 格式直用，UI 格式（界面「保存」出来的）转成 API 格式；
 *   2. 参数注入：提示词 / 负向 / 步数 / CFG / 宽高 / 底模只改「工作流里本来就有的键」，
 *      不凭空造字段（自定义采样节点多一个键就会被服务端判为非法输入）；
 *   3. 响应解析：/prompt 的 node_errors、/history 的 outputs 与 status；
 *   4. 渠道接入：isImageProvider、generateImage 分派、保存时字段白名单。
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => {
  const file = path.join(root, rel)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : ''
}

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fail += 1
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

// ── 编译纯函数模块 ──
const outDir = path.join(root, '.tmp-comfy')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }))
for (const rel of ['comfyWorkflow.ts', 'imageApiPayload.ts']) {
  fs.copyFileSync(path.join(root, 'src/engine/rules/image', rel), path.join(outDir, rel))
}
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'comfyWorkflow.ts'),
    path.join(outDir, 'imageApiPayload.ts'),
    '--module', 'commonjs',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const require = createRequire(import.meta.url)
const comfy = require(path.join(outDir, 'comfyWorkflow.js'))
const payload = require(path.join(outDir, 'imageApiPayload.js'))

// ───────────────── 一、格式识别 ─────────────────
console.log('\n[一] 工作流格式识别')

const apiSample = comfy.sampleComfyWorkflow('sd_xl_base_1.0.safetensors')
const apiGraph = comfy.parseComfyWorkflow(apiSample)
check('示例工作流可解析', Object.keys(apiGraph).length === 7, `实际 ${Object.keys(apiGraph).length} 个节点`)
check('示例工作流底模可替换', apiGraph['4'].inputs.ckpt_name === 'sd_xl_base_1.0.safetensors')

const nodeRef = comfy.resolvePromptNodes(apiGraph)
check('自动定位采样节点', nodeRef.samplerId === '3', `实际 ${nodeRef.samplerId}`)
check('自动定位正向提示词节点', nodeRef.positiveNodeId === '6', `实际 ${nodeRef.positiveNodeId}`)
check('自动定位负向提示词节点', nodeRef.negativeNodeId === '7', `实际 ${nodeRef.negativeNodeId}`)

// 整个 /prompt 请求体被存下来也要能用
const wrapped = comfy.parseComfyWorkflow(JSON.stringify({ prompt: JSON.parse(apiSample), client_id: 'x' }))
check('认得出 /prompt 请求体包装', Object.keys(wrapped).length === 7)

// UI 格式：界面上「保存」出来的结构，连线靠 link id
const uiWorkflow = {
  last_node_id: 9,
  nodes: [
    {
      id: 3,
      type: 'KSampler',
      inputs: [
        { name: 'model', type: 'MODEL', link: 1 },
        { name: 'positive', type: 'CONDITIONAL', link: 2 },
        { name: 'negative', type: 'CONDITIONAL', link: 3 },
        { name: 'latent_image', type: 'LATENT', link: 4 },
        { name: 'seed', type: 'INT', link: null, widget: { name: 'seed' } },
        { name: 'steps', type: 'INT', link: null, widget: { name: 'steps' } },
        { name: 'cfg', type: 'FLOAT', link: null, widget: { name: 'cfg' } },
        { name: 'sampler_name', type: 'COMBO', link: null, widget: { name: 'sampler_name' } },
        { name: 'scheduler', type: 'COMBO', link: null, widget: { name: 'scheduler' } },
        { name: 'denoise', type: 'FLOAT', link: null, widget: { name: 'denoise' } },
      ],
      widgets_values: [12345, 'randomize', 20, 7, 'euler', 'normal', 1],
    },
    { id: 4, type: 'CheckpointLoaderSimple', inputs: [], widgets_values: ['ponyDiffusionV6XL.safetensors'] },
    { id: 5, type: 'EmptyLatentImage', inputs: [], widgets_values: [832, 1216, 1] },
    { id: 6, type: 'CLIPTextEncode', inputs: [{ name: 'clip', type: 'CLIP', link: 5 }], widgets_values: ['old positive'] },
    { id: 7, type: 'CLIPTextEncode', inputs: [{ name: 'clip', type: 'CLIP', link: 6 }], widgets_values: ['old negative'] },
    { id: 8, type: 'VAEDecode', inputs: [], widgets_values: [] },
    { id: 9, type: 'SaveImage', inputs: [], widgets_values: ['ComfyUI'] },
  ],
  links: [
    [1, 4, 0, 3, 0, 'MODEL'],
    [2, 6, 0, 3, 1, 'CONDITIONAL'],
    [3, 7, 0, 3, 2, 'CONDITIONAL'],
    [4, 5, 0, 3, 3, 'LATENT'],
    [5, 4, 1, 6, 0, 'CLIP'],
    [6, 4, 1, 7, 0, 'CLIP'],
  ],
}
const uiGraph = comfy.parseComfyWorkflow(JSON.stringify(uiWorkflow))
check('UI 格式转得出 7 个节点', Object.keys(uiGraph).length === 7, `实际 ${Object.keys(uiGraph).length}`)
check('连线按 link 还原成 [节点, 槽位]', JSON.stringify(uiGraph['3'].inputs.positive) === '["6",0]',
  JSON.stringify(uiGraph['3'].inputs.positive))
check('widgets 跳过 control_after_generate 后对位正确',
  uiGraph['3'].inputs.seed === 12345 && uiGraph['3'].inputs.steps === 20 && uiGraph['3'].inputs.cfg === 7
  && uiGraph['3'].inputs.sampler_name === 'euler' && uiGraph['3'].inputs.scheduler === 'normal'
  && uiGraph['3'].inputs.denoise === 1,
  JSON.stringify(uiGraph['3'].inputs))
check('底模与宽高对位正确',
  uiGraph['4'].inputs.ckpt_name === 'ponyDiffusionV6XL.safetensors'
  && uiGraph['5'].inputs.width === 832 && uiGraph['5'].inputs.height === 1216)
check('文本节点对位正确', uiGraph['6'].inputs.text === 'old positive' && uiGraph['7'].inputs.text === 'old negative')

// 报错路径要说人话
const expectThrow = (name, fn, keyword) => {
  try {
    fn()
    check(name, false, '没有抛错')
  } catch (error) {
    check(name, String(error.message).includes(keyword), error.message)
  }
}
expectThrow('空工作流有明确提示', () => comfy.parseComfyWorkflow('   '), '还没有填工作流')
expectThrow('非法 JSON 有明确提示', () => comfy.parseComfyWorkflow('{oops'), '不是合法 JSON')
expectThrow(
  '没有输出节点的 UI 工作流被拒',
  () => comfy.parseComfyWorkflow(JSON.stringify({ nodes: [{ id: 1, type: 'CLIPTextEncode', widgets_values: ['x'] }], links: [] })),
  '输出节点',
)
expectThrow(
  'API 格式里没有 class_type 被拒',
  () => comfy.parseComfyWorkflow(JSON.stringify({ a: { inputs: {} } })),
  'API 格式',
)

// ───────────────── 二、参数注入 ─────────────────
console.log('\n[二] 提示词与参数注入')

const applied = comfy.applyComfyOverrides({
  graph: apiGraph,
  prompt: 'a calm forest at dawn',
  negative: 'blurry, watermark',
  width: 1216,
  height: 832,
  steps: 30,
  cfg: 6.5,
  sampler: 'dpmpp_2m',
  scheduler: 'karras',
  checkpoint: 'flux1-dev.safetensors',
})
check('正向提示词写进指定节点', applied.graph['6'].inputs.text === 'a calm forest at dawn')
check('负向提示词写进指定节点', applied.graph['7'].inputs.text === 'blurry, watermark')
check('步数 / CFG / 采样器 / 调度器都覆盖',
  applied.graph['3'].inputs.steps === 30 && applied.graph['3'].inputs.cfg === 6.5
  && applied.graph['3'].inputs.sampler_name === 'dpmpp_2m' && applied.graph['3'].inputs.scheduler === 'karras')
check('宽高写进潜空间节点',
  applied.graph['5'].inputs.width === 1216 && applied.graph['5'].inputs.height === 832)
check('底模覆盖 ckpt_name', applied.graph['4'].inputs.ckpt_name === 'flux1-dev.safetensors')
check('种子被随机化（避免两张一模一样的图）', applied.graph['3'].inputs.seed !== 0)
check('不改动原始工作流对象', apiGraph['6'].inputs.text === '', JSON.stringify(apiGraph['6'].inputs.text))

// 自定义采样节点没有 scheduler 键：不能凭空加
const customGraph = {
  '1': {
    class_type: 'KSampler', // 自定义节点少一个键
    inputs: { seed: 0, steps: 20, positive: ['2', 0], negative: ['3', 0] },
  },
  '2': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
  '3': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
}
const custom = comfy.applyComfyOverrides({
  graph: customGraph,
  prompt: 'p',
  steps: 12,
  cfg: 8,
  sampler: 'euler',
  scheduler: 'karras',
})
check('只覆盖工作流里存在的键',
  custom.graph['1'].inputs.steps === 12
  && custom.graph['1'].inputs.cfg === undefined
  && custom.graph['1'].inputs.sampler_name === undefined
  && custom.graph['1'].inputs.scheduler === undefined,
  JSON.stringify(custom.graph['1'].inputs))

// 手动指定节点 id 时以它为准
const manual = comfy.applyComfyOverrides({
  graph: apiGraph,
  prompt: 'p',
  negative: 'n',
  positiveNode: '6',
  negativeNode: '7',
})
check('手动指定节点 id 生效', manual.positiveNodeId === '6' && manual.negativeNodeId === '7')

// 手填 / 换工作流后失效的节点 id 必须回落自动识别，不能静默丢提示词
const stale = comfy.resolvePromptNodes(apiGraph, { positive: '999', negative: '7' })
check('失效的正向节点 id 被识别为 stale', stale.stalePositive === true && stale.staleNegative === false)
check('失效 id 回落到连线自动识别', stale.positiveNodeId === '6' && stale.negativeNodeId === '7',
  JSON.stringify(stale))
const recovered = comfy.applyComfyOverrides({
  graph: apiGraph,
  prompt: 'recovered prompt',
  positiveNode: '999',
})
check('失效 id 不再让提示词静默丢失',
  recovered.positiveNodeId === '6' && recovered.graph['6'].inputs.text === 'recovered prompt')

// 连线指向不存在的节点时要报错，不能悄悄跳过
const brokenGraph = JSON.parse(apiSample)
brokenGraph['3'].inputs.positive = ['99', 0]
expectThrow(
  '连线指向不存在的节点时明确报错',
  () => comfy.applyComfyOverrides({ graph: brokenGraph, prompt: 'p' }),
  '不存在',
)

// 找不到采样节点要报错而不是发出一份坏工作流
expectThrow(
  '找不到采样节点时报错',
  () => comfy.applyComfyOverrides({ graph: { '1': { class_type: 'SaveImage', inputs: {} } }, prompt: 'p' }),
  '采样节点',
)

// ───────────────── 三、响应解析 ─────────────────
console.log('\n[三] 服务端响应解析')

const ckptList = comfy.readCheckpointList({
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['a.safetensors', 'b.safetensors']] } } },
})
check('从 object_info 读出底模清单', ckptList.length === 2 && ckptList[0] === 'a.safetensors')
check('object_info 结构不对时返回空数组', comfy.readCheckpointList({}).length === 0)

const nodeErr = comfy.describeComfyPromptError(
  {
    node_errors: {
      '4': { class_type: 'CheckpointLoaderSimple', errors: [{ message: 'Value not in list', details: 'ckpt_name' }] },
    },
  },
  400,
)
check('node_errors 被整理成可读文案',
  nodeErr.includes('节点 4') && nodeErr.includes('Value not in list') && nodeErr.includes('ckpt_name'), nodeErr)
check('连不上时给的是排障提示',
  comfy.describeComfyPromptError({}, 0).includes('确认它已启动'))
check('普通报错带上状态码',
  comfy.describeComfyPromptError({ error: 'bad request' }, 400).includes('bad request'))

const history = {
  'pid-1': {
    outputs: { '9': { images: [{ filename: 'huanjie_0001.png', subfolder: '', type: 'output' }] } },
    status: { completed: true, status_str: 'success' },
  },
}
const image = comfy.readComfyImage(history, 'pid-1')
check('从 history 取出图片', image && image.filename === 'huanjie_0001.png' && image.type === 'output')
check('还没跑完时没有图片', comfy.readComfyImage({}, 'pid-1') === null)
const status = comfy.readComfyStatus(history, 'pid-1')
check('跑完且出图 → done 且无错误', status.done === true && status.error === '')
const failed = comfy.readComfyStatus(
  {
    'pid-2': {
      outputs: {},
      status: { status_str: 'error', messages: [['execution_error', { exception_message: 'CUDA out of memory' }]] },
    },
  },
  'pid-2',
)
check('执行报错能带出原因', failed.done === true && failed.error.includes('CUDA out of memory'), failed.error)

const url = payload.comfyViewUrl('http://127.0.0.1:8188/', { filename: 'huanjie 1.png', subfolder: 'a/b', type: 'output' })
check('view 地址带上传参且转义空格',
  url === 'http://127.0.0.1:8188/view?filename=huanjie%201.png&subfolder=a%2Fb&type=output', url)
check('含接口路径的地址会被削成根', payload.comfyRoot('http://127.0.0.1:8188/prompt/') === 'http://127.0.0.1:8188')
check('history 地址正确', payload.comfyHistoryUrl('http://x:8188', 'p1') === 'http://x:8188/history/p1')
check('object_info 地址正确',
  payload.comfyObjectInfoUrl('http://x:8188') === 'http://x:8188/object_info/CheckpointLoaderSimple')
check('宽高按 8 的倍数对齐', JSON.stringify(payload.comfySize('833x1215')) === '{"width":832,"height":1216}',
  JSON.stringify(payload.comfySize('833x1215')))
check('非法尺寸回落竖图', JSON.stringify(payload.comfySize('')) === '{"width":832,"height":1216}')

// ───────────────── 四、渠道接入 ─────────────────
console.log('\n[四] 渠道接入与保存')

const service = read('src/engine/rules/image/imageGenerationService.ts')
const store = read('src/app/stores/apiManagementStore.ts')
const manager = read('src/app/composables/useApiManager.ts')
const kinds = read('src/shared/data/apiProviderKinds.ts')
const editor = read('src/ui/components/dashboard/ApiEditorModal.vue')
const aiService = read('src/engine/ai/aiService.ts')

check('APIProvider 已含 comfyui', /'comfyui'/.test(aiService.split('\n').find((l) => l.includes('export type APIProvider')) || ''))
check('服务商预设里有 comfyui 地址', /comfyui: \{ url: 'http:\/\/127\.0\.0\.1:8188'/.test(aiService))
check('isImageProvider 由统一判据给出', /IMAGE_PROVIDERS: readonly APIProvider\[\] = \['nai', 'gpt-image', 'comfyui'\]/.test(kinds))
check('generateImage 分派到 ComfyUI', /api\.provider === 'comfyui'\) return generateComfyImage/.test(service))
check('提交流程走 /prompt → /history → /view',
  /comfyPromptUrl\(api\.url\)/.test(service) && /comfyHistoryUrl\(api\.url, promptId\)/.test(service)
  && /comfyViewUrl\(api\.url, image\)/.test(service))
check('轮询有上限，不会无限等', /while \(Date\.now\(\) < deadline\)/.test(service))
check('模型列表对 ComfyUI 走 object_info', /api\.provider === 'comfyui'\) return listComfyModels/.test(service))
check('ComfyUI 不强制要密钥', /const needKey = api\.provider !== 'comfyui'/.test(service))
check('APIConfig 已加 ComfyUI 字段',
  /comfyWorkflow\?: string/.test(store) && /comfyPositiveNode\?: string/.test(store)
  && /comfyCfg\?: number/.test(store))
check('保存时带上 ComfyUI 字段', /comfyFields\.comfyWorkflow = String\(draft\.comfyWorkflow \|\| ''\)\.trim\(\) \|\| undefined/.test(manager))
check('完全清空工作流时字段真的被清掉', /comfyFields\.comfyWorkflow = String\(draft\.comfyWorkflow \|\| ''\)\.trim\(\) \|\| undefined/.test(manager))
check('生图渠道不再写对话模型兜底', /isImageProvider\(p\) \? '' : 'gpt-6-astra'/.test(manager))
check('编辑弹窗有示例工作流入口', /fillSampleWorkflow/.test(editor) && /checkWorkflow/.test(editor))

fs.rmSync(outDir, { recursive: true, force: true })

console.log(`\n通过 ${pass} 项，失败 ${fail} 项\n`)
process.exit(fail ? 1 : 0)
