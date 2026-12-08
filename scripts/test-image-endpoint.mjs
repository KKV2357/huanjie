/**
 * 生图地址解析（imageEndpoint / naiGenerateUrl / gptImagesUrl）的回归测试
 *
 * 直接 `node scripts/test-image-endpoint.mjs`：用 tsc（commonjs）把 imageApiPayload.ts 编到
 * .tmp-imgendpoint，再 require 进来跑断言。和 test-assistant-ops.mjs 同一套路。
 *
 * 为什么值得单独测：地址栏是人手填的，填错一个后缀就是 404，而界面还会自信地把
 * 拼好的地址显示出来。这里把「误填 /models」这类真实事故钉死。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { rewriteAliasSpecifiers } from './lib/testCompile.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workDir = path.join(root, '.tmp-imgendpoint')
const outDir = path.join(workDir, 'out')

fs.rmSync(workDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

fs.writeFileSync(
  path.join(workDir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'es2022',
        module: 'commonjs',
        moduleResolution: 'node',
        strict: true,
        skipLibCheck: true,
        esModuleInterop: true,
        rootDir: '../src',
        outDir: './out',
        types: ['node']
      },
      files: ['../src/engine/rules/image/imageApiPayload.ts']
    },
    null,
    2
  )
)

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(process.execPath, [tscBin, '-p', '.tmp-imgendpoint/tsconfig.json'], { cwd: root, stdio: 'inherit' })
rewriteAliasSpecifiers(outDir, { jsExtension: false })
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }))

const require = createRequire(import.meta.url)
const m = require(path.join(outDir, 'engine', 'rules', 'image', 'imageApiPayload.js'))

let failed = 0
let passed = 0

function eq(label, actual, expected) {
  if (actual === expected) {
    passed += 1
    console.log(`  ok   ${label}`)
    return
  }
  failed += 1
  console.error(`  FAIL ${label}\n       得到 ${actual}\n       期望 ${expected}`)
}

const ROOT = 'https://gate.example.test'

console.log('\n[一] 地址栏误填 /models 时要纠正回生图路径')
eq('NAI 老配置（后缀未保存）纠正到 /ai/generate-image', m.naiGenerateUrl(`${ROOT}/models`), `${ROOT}/ai/generate-image`)
eq('NAI 后缀被清空时也纠正', m.naiGenerateUrl(`${ROOT}/models`, ''), `${ROOT}/ai/generate-image`)
eq('GPT 误填 /v1/models 纠正到 /v1/images/generations', m.gptImagesUrl(`${ROOT}/v1/models`), `${ROOT}/v1/images/generations`)

console.log('\n[二] 正常配置不能被改坏')
eq('NAI 根地址拼默认生图路径', m.naiGenerateUrl(ROOT), `${ROOT}/ai/generate-image`)
eq('NAI 自定义后缀优先', m.naiGenerateUrl(ROOT, '/custom/gen'), `${ROOT}/custom/gen`)
eq('NAI 地址本身就是生图接口时原样用', m.naiGenerateUrl(`${ROOT}/ai/generate-image`), `${ROOT}/ai/generate-image`)
eq('GPT 根地址拼默认', m.gptImagesUrl('https://api.example.test'), 'https://api.example.test/v1/images/generations')
eq('GPT 地址已是生图接口时保持', m.gptImagesUrl('https://api.example.test/images/generations'), 'https://api.example.test/images/generations')

console.log('\n[三] 查模型的那一次不能被纠正掉')
eq('NAI 根地址 -> /models', m.naiModelsUrl(ROOT), `${ROOT}/models`)
eq('NAI 地址栏已带 /models 时仍为 /models', m.naiModelsUrl(`${ROOT}/models`), `${ROOT}/models`)
eq('GPT 根地址 -> /v1/models', m.gptModelsUrl('https://api.example.test'), 'https://api.example.test/v1/models')

console.log('\n[四] isModelsPath 的判据')
eq('认得 /models', m.isModelsPath('/models'), true)
eq('认得完整地址的 /v1/models', m.isModelsPath('https://x.test/v1/models'), true)
eq('不误判生图路径', m.isModelsPath('/ai/generate-image'), false)

console.log(`\n生图地址解析：${passed}/${passed + failed} 通过`)
process.exit(failed ? 1 : 0)
