/**
 * 生图 API 地址后缀可自定义 的固化测试
 *
 * 直接 `node scripts/test-image-path.mjs`
 *
 * 锁三件事：
 *   1. URL 解析三种分支：地址栏即完整接口 / 自定义后缀 / 默认后缀（兼容老配置）
 *   2. NAI / GPT 的生图与模型地址都按后缀解析，且幂等（地址已带后缀不重复拼）
 *   3. UI 与保存链路：弹窗有两个后缀输入框并传给预览、save 写库、切换渠道清后缀
 *
 * URL 函数用 tsc 真编译后执行，不是文本断言。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileFiles, resolveTmp } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

let pass = 0
const fails = []
const check = (name, ok, detail = '') => {
  if (ok) pass += 1
  else fails.push(name + (detail ? ` — ${detail}` : ''))
}
const eq = (name, actual, expected) => check(name, actual === expected, `得到 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`)

// ── 真编译并加载 URL 函数 ────────────────────────────────────────
const outDir = path.join(root, '.tmp-imagepath')
compileFiles({
  outDir,
  files: ['src/engine/rules/image/imageApiPayload.ts'],
  module: 'esnext',
})
const m = await import(pathToFileURL(resolveTmp(outDir, 'imageApiPayload.js')).href + `?v=${Date.now()}`)
const { naiGenerateUrl, naiModelsUrl, gptImagesUrl, gptModelsUrl, imageEndpoint, stripImageTails } = m

// ── 1. NAI：默认后缀（老配置 undefined） ─────────────────────────
eq('NAI 默认根拼默认生成路径', naiGenerateUrl('https://create.suanbohe.com/api'), 'https://create.suanbohe.com/api/ai/generate-image')
eq('NAI 默认根拼默认模型路径', naiModelsUrl('https://create.suanbohe.com/api'), 'https://create.suanbohe.com/api/models')
eq('NAI 地址已带生成后缀幂等', naiGenerateUrl('https://create.suanbohe.com/api/ai/generate-image'), 'https://create.suanbohe.com/api/ai/generate-image')
eq('NAI 地址已带模型后缀幂等', naiModelsUrl('https://create.suanbohe.com/api/models'), 'https://create.suanbohe.com/api/models')
eq('NAI 尾斜杠不影响', naiGenerateUrl('https://create.suanbohe.com/api/'), 'https://create.suanbohe.com/api/ai/generate-image')

// ── 2. NAI：地址栏即完整接口（后缀显式清空） ─────────────────────
eq('NAI 清空后缀=地址栏原样', naiGenerateUrl('https://my.proxy.com/custom/gen', ''), 'https://my.proxy.com/custom/gen')
eq('NAI 清空后缀模型地址原样', naiModelsUrl('https://my.proxy.com/custom/models', ''), 'https://my.proxy.com/custom/models')
eq('NAI 清空后缀不追加默认', naiGenerateUrl('https://create.suanbohe.com/api', ''), 'https://create.suanbohe.com/api')

// ── 3. NAI：自定义后缀 ───────────────────────────────────────────
eq('NAI 自定义生成后缀', naiGenerateUrl('https://my.proxy.com', '/foo/bar'), 'https://my.proxy.com/foo/bar')
eq('NAI 自定义后缀自动补斜杠', naiGenerateUrl('https://my.proxy.com', 'foo/bar'), 'https://my.proxy.com/foo/bar')
eq('NAI 自定义后缀剥掉旧默认尾巴', naiGenerateUrl('https://create.suanbohe.com/api/ai/generate-image', '/v2/generate'), 'https://create.suanbohe.com/api/v2/generate')
eq('NAI 自定义模型后缀', naiModelsUrl('https://my.proxy.com', '/list-models'), 'https://my.proxy.com/list-models')

// ── 4. GPT：三种分支 ─────────────────────────────────────────────
eq('GPT 默认根拼默认生成路径', gptImagesUrl('https://api.openai.com'), 'https://api.openai.com/v1/images/generations')
eq('GPT 根带 /v1 不重复', gptImagesUrl('https://api.openai.com/v1'), 'https://api.openai.com/v1/images/generations')
eq('GPT 默认模型路径', gptModelsUrl('https://api.openai.com'), 'https://api.openai.com/v1/models')
eq('GPT 清空后缀地址原样', gptImagesUrl('https://proxy.com/gen', ''), 'https://proxy.com/gen')
eq('GPT 自定义生成后缀', gptImagesUrl('https://proxy.com', '/images/generate'), 'https://proxy.com/images/generate')
eq('GPT 自定义后缀剥掉旧默认尾巴', gptImagesUrl('https://proxy.com/v1/images/generations', '/draw'), 'https://proxy.com/draw')

// ── 5. imageEndpoint 展示片段 ────────────────────────────────────
{
  const e = imageEndpoint('https://create.suanbohe.com/api', undefined, '/ai/generate-image', ['/ai/generate-image', '/models'])
  eq('展示 base 为根', e.base, 'https://create.suanbohe.com/api')
  eq('展示 suffix 为默认后缀', e.suffix, '/ai/generate-image')
  eq('展示 url 为完整地址', e.url, 'https://create.suanbohe.com/api/ai/generate-image')
}
{
  const e = imageEndpoint('https://proxy.com/full/path', '', '/ai/generate-image', ['/ai/generate-image', '/models'])
  eq('清空后缀时 suffix 为空', e.suffix, '')
  eq('清空后缀时 url=地址栏', e.url, 'https://proxy.com/full/path')
}
check('stripImageTails 只剥一段', stripImageTails('https://x.com/api/ai/generate-image', ['/ai/generate-image', '/models']) === 'https://x.com/api')

// ── 5b. 回归：GPT 已知尾巴幂等（bug: 无 /v1 的中转路径被改写） ─────
eq('GPT 无 /v1 的已知尾巴原样保留', gptImagesUrl('https://proxy.com/images/generations'), 'https://proxy.com/images/generations')
eq('GPT 无 /v1 的模型尾巴原样保留', gptModelsUrl('https://proxy.com/models'), 'https://proxy.com/models')

// ── 5c. 回归：自定义后缀与地址根 /v1 去重（bug: /v1/v1 双拼） ──────
eq('自定义后缀与 /v1 根去重', gptImagesUrl('https://proxy.com/v1', '/v1/images/generations'), 'https://proxy.com/v1/images/generations')
eq('自定义模型后缀与 /v1 根去重', gptModelsUrl('https://proxy.com/v1', '/v1/models'), 'https://proxy.com/v1/models')
eq('自定义后缀与 /api 根去重', naiGenerateUrl('https://proxy.com/api', '/api/generate'), 'https://proxy.com/api/generate')

// ── 6. UI 与保存链路（文本断言） ─────────────────────────────────
const modal = read('src/ui/components/dashboard/ApiEditorModal.vue')
const manager = read('src/app/composables/useApiManager.ts')
const store = read('src/app/stores/apiManagementStore.ts')
const endpoint = read('src/engine/ai/apiEndpoint.ts')
const service = read('src/engine/rules/image/imageGenerationService.ts')
const gallery = read('src/ui/views/game/GalleryPage.vue')

check('弹窗有生图路径输入框', /v-model="draft\.generatePath"/.test(modal))
check('弹窗有模型路径输入框', /v-model="draft\.modelsPath"/.test(modal))
check('弹窗仅在生图非 ComfyUI 显示后缀框', /v-if="showImageFields && draft\.provider !== 'comfyui'"/.test(modal))
check('弹窗把后缀传给预览', /generatePath: draft\.value\.generatePath, modelsPath: draft\.value\.modelsPath/.test(modal))
check('切换服务商清掉后缀字段', /delete draft\.value\.generatePath[\s\S]{0,60}delete draft\.value\.modelsPath/.test(modal))
check('save 更新分支显式写后缀（防浅合并复活）', /store\.updateAPI\(id, \{[\s\S]{0,160}generatePath: draft\.generatePath[\s\S]{0,80}modelsPath: draft\.modelsPath/.test(manager))
check('API 详情预览传后缀', /endpointOf[\s\S]{0,400}\{ generatePath: api\.generatePath, modelsPath: api\.modelsPath \}/.test(read('src/ui/views/game/ApiPage.vue')))
check('APIConfig 声明 generatePath', /generatePath\?: string/.test(store))
check('APIConfig 声明 modelsPath', /modelsPath\?: string/.test(store))
check('预览支持后缀覆盖参数', /paths\?: ImagePathOverride/.test(endpoint))
check('NAI 预览用 imageEndpoint', /imageEndpoint\(source, paths\?\.generatePath, '\/ai\/generate-image'/.test(endpoint))
check('GPT 预览用 imageEndpoint', /imageEndpoint\(source, paths\?\.generatePath, genDef/.test(endpoint))
check('实际生图传自定义后缀', /naiGenerateUrl\(api\.url, api\.generatePath\)/.test(service))
check('实际模型列表传自定义后缀', /naiModelsUrl\(api\.url, api\.modelsPath\)/.test(service))
check('获取模型列表传草稿后缀', /listImageModels\(\{ provider: draft\.provider as APIProvider, url, apiKey, modelsPath: draft\.modelsPath \}\)/.test(manager))
check('测试连接声明 modelsPath 参数', /Pick<APIConfig, 'provider' \| 'url' \| 'apiKey' \| 'name' \| 'modelsPath'>/.test(service))
check('生图管理测试连接传后缀', /modelsPath: d\.modelsPath/.test(gallery))
check('生图管理测试函数签名含后缀', /testImageConnection\(api: Pick<APIConfig,[^>]*modelsPath/.test(service))

fs.rmSync(outDir, { recursive: true, force: true })

const total = pass + fails.length
console.log(`\n生图 API 地址后缀可自定义：${pass}/${total} 通过`)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
