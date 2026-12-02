/**
 * 酒馆兼容引擎测试入口
 *
 * 直接 `node scripts/test-tavern-compat.mjs`：把三个纯逻辑模块用 tsc 编译到 .tmp-test，
 * 补上 ESM 需要的 .js 后缀，再跑 scripts/tavernCompatCases.mjs 里的断言。
 * 不引入测试框架，避免为一个冒烟测试装一堆依赖。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-test')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

// 直接用 node 跑本地 tsc：Windows 下 spawn npx.cmd 会 EINVAL
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(
  process.execPath,
  [
    tscBin,
    'src/services/tavern/types.ts',
    'src/services/tavern/worldInfoEngine.ts',
    'src/services/tavern/regexEngine.ts',
    'src/services/prompts/presetMacros.ts',
    'src/services/prompts/presetPipeline.ts',
    'src/services/prompts/stPresetImport.ts',
    'src/services/promptGuard.ts',
    'src/services/promptGuardWordbreak.ts',
    'src/services/guardTables.ts',
    'src/services/streamGuard.ts',
    'src/services/autoNsfwSwitch.ts',
    'src/services/scriptHost/types.ts',
    'src/services/scriptHost/apiCatalog.ts',
    'src/services/scriptHost/compatCheck.ts',
    'src/services/scriptHost/shimSource.ts',
    'src/services/pluginRelayShapes.ts',
    '--outDir',
    '.tmp-test',
    '--rootDir',
    'src/services',
    '--module',
    'esnext',
    '--target',
    'es2022',
    '--moduleResolution',
    'node',
    '--skipLibCheck',
    '--strict'
  ],
  { cwd: root, stdio: 'inherit' }
)

// utils 目录另有 rootDir，且要用到 @/ 别名，单跑一次 tsc
// （用 -p 指定 tsconfig：命令行没有 --paths，别名解析不了 npcMemoryMerge → memoryRefine）
execFileSync(process.execPath, [tscBin, '-p', 'scripts/tsconfig.test-utils.json'], {
  cwd: root,
  stdio: 'inherit'
})

// tsc 不会给相对导入补后缀，Node 的 ESM 要求写明 .js// 统一遍历产物目录：凡是 from './xxx' 且没写扩展名的，一律补 .js
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  )
for (const file of walk(outDir)) {
  if (!file.endsWith('.js')) continue
  const src = fs.readFileSync(file, 'utf8')
  const patched = src
    // 相对导入（./ 与 ../ 都算）：没写扩展名的一律补 .js
    .replace(/from '(\.{1,2}\/[^']+?)'/g, (m, spec) => (spec.endsWith('.js') ? m : `from '${spec}.js'`))
    // 源码里用 @/ 别名，产物里要换成相对路径（utils 目录内部互为同级）
    .replace(/from '@\/utils\/([^']+?)'/g, (m, spec) => `from './${spec.endsWith('.js') ? spec : `${spec}.js`}'`)
    // constants 目录同理：产物里往上一级找
    .replace(/from '@\/constants\/([^']+?)'/g, (m, spec) => `from '../constants/${spec.endsWith('.js') ? spec : `${spec}.js`}'`)
  if (patched !== src) fs.writeFileSync(file, patched)
}

await import('./tavernCompatCases.mjs')
