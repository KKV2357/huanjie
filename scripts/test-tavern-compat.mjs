/**
 * 酒馆兼容引擎测试入口
 *
 * 直接 `node scripts/test-tavern-compat.mjs`：把相关纯逻辑模块用 tsc 编译到 .tmp-test，
 * 补上 ESM 需要的 .js 后缀，再跑 scripts/tavernCompatCases.mjs 里的断言。
 * 不引入测试框架，避免为一个冒烟测试装一堆依赖。
 *
 * 编译走 scripts/lib/testCompile.mjs：重构后源码统一用 `@/分层/子域/文件` 别名，
 * 命令行 tsc 没有 --paths，必须靠生成的 tsconfig 才能解析。
 */

import { execFileSync } from 'node:child_process'
import path from 'node:path'

import { ROOT, TSC, addJsExtensions, rewriteAliasSpecifiers } from './lib/testCompile.mjs'

const outDir = path.join(ROOT, '.tmp-test')

// —— 主体：酒馆兼容 + 提示词管线的纯逻辑模块 ——
const { compileFiles } = await import('./lib/testCompile.mjs')
compileFiles({
  outDir,
  files: [
    'src/engine/ai/tavern/types.ts',
    'src/engine/ai/tavern/worldInfoEngine.ts',
    'src/engine/ai/tavern/regexEngine.ts',
    'src/engine/prompt/library/presetMacros.ts',
    'src/engine/prompt/library/presetPipeline.ts',
    'src/engine/prompt/library/stPresetImport.ts',
    'src/engine/ai/promptGuard.ts',
    'src/engine/ai/promptGuardWordbreak.ts',
    'src/engine/settle/guardTables.ts',
    'src/engine/ai/streamGuard.ts',
    'src/engine/prompt/autoNsfwSwitch.ts',
    'src/platform/native/types.ts',
    'src/platform/native/apiCatalog.ts',
    'src/platform/native/compatCheck.ts',
    'src/platform/native/shimSource.ts',
    'src/platform/native/pluginRelayShapes.ts'
  ]
})

// —— 附加：memory / 功法 / 常量等工具模块，用独立 tsconfig 编到同一目录 ——
execFileSync(process.execPath, [TSC, '-p', 'scripts/tsconfig.test-utils.json'], {
  cwd: ROOT,
  stdio: 'inherit'
})

// 第二轮产物同样需要换算别名与补后缀，做一次统一后处理（幂等）
rewriteAliasSpecifiers(outDir, { jsExtension: true })
addJsExtensions(outDir)

await import('./tavernCompatCases.mjs')
