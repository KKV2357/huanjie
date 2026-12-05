/**
 * 回归脚本共用的编译工具
 *
 * 背景：重构前源码之间大量使用相对路径（`./xxx`、`../services/xxx`），
 * 各测试脚本里写死的「扁平复制 + 字符串替换」正好能跑通。
 * 重构后统一改成 `@/分层/子域/文件` 别名，这些脚本的替换规则全部失效。
 *
 * 这里把「挑几个 TS 文件 → 生成临时 tsconfig → tsc → 产物能被 Node 直接 import」
 * 这套动作收口成一份实现，避免 40 多个脚本各写一遍别名换算逻辑。
 *
 * 两个对外能力：
 *   compileFiles()  按 src 的目录结构 1:1 输出到临时目录，别名在产物里改写成相对路径
 *   flatCompile()   把所有文件扁平复制到一个目录，别名只保留末段（`@/a/b/Name` → `./Name`）
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx'])

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? walk(full) : [full]
  })
}

/**
 * 把产物里的别名说明符改写成相对路径。
 *
 * @param outDir  tsc 的输出根（必须与 rootDir 指向的 src 保持同构）
 * @param options.jsExtension  改完后是否补 `.js`（ESM 必需；commonjs 传 false）
 * @param options.alsoTs       是否一并处理 .ts（少数脚本先编译再手工改写）
 */
export function rewriteAliasSpecifiers(outDir, options = {}) {
  const { jsExtension = true, alsoTs = false } = options
  const exts = alsoTs ? CODE_EXT : new Set(['.js', '.mjs', '.cjs'])
  let touched = 0
  for (const file of walk(outDir)) {
    if (!exts.has(path.extname(file))) continue
    const src = fs.readFileSync(file, 'utf8')
    // 三种写法都要覆盖：import/export from、动态 import()、require()
    const patched = src.replace(
      /(from\s+|import\s*\(\s*|require\s*\(\s*)(['"])@\/([^'"]+)\2/g,
      (match, lead, quote, spec) => {
        const target = jsExtension && !spec.endsWith('.js') ? `${spec}.js` : spec
        let rel = path.relative(path.dirname(file), path.join(outDir, target)).replace(/\\/g, '/')
        if (!rel.startsWith('.')) rel = `./${rel}`
        return `${lead}${quote}${rel}${quote}`
      }
    )
    if (patched !== src) {
      fs.writeFileSync(file, patched)
      touched += 1
    }
  }
  return touched
}

/** 相对导入缺扩展名的补 .js —— Node 的 ESM 解析器不做无扩展名猜测 */export function addJsExtensions(outDir) {
  let touched = 0
  for (const file of walk(outDir)) {
    if (!file.endsWith('.js')) continue
    const src = fs.readFileSync(file, 'utf8')
    const patched = src.replace(/from '(\.{1,2}\/[^']+?)'/g, (m, spec) =>
      spec.endsWith('.js') ? m : `from '${spec}.js'`
    )
    if (patched !== src) {
      fs.writeFileSync(file, patched)
      touched += 1
    }
  }
  return touched
}

/**
 * 在临时产物目录里按文件名找一个 JS 产物。
 *
 * 重构后产物按 `src` 的层级镜像输出（`.tmp-x/engine/settle/foo.js`），
 * 而脚本里过去写死的是旧布局（`.tmp-x/utils/foo.js`）。改名一次不如按名字找，
 * 以后再搬目录也不用再改脚本。
 */
export function resolveTmp(outDir, basename) {
  const hit = walk(outDir).find((f) => path.basename(f) === basename)
  if (hit) return hit
  // 找不到就退回旧写法，让报错信息保持直观
  return path.join(outDir, basename)
}

/**
 * 按 src 目录结构编译：产物布局与 src 同构，别名统一换算成相对路径。
 *
 * @param {object}   opts
 * @param {string}   opts.outDir      临时输出目录（会被整体清空）
 * @param {string[]} opts.files       相对仓库根的源码路径，如 'src/engine/kernel/index.ts'
 * @param {string}   [opts.module]    'esnext' | 'commonjs'
 * @param {string}   [opts.target]
 * @param {boolean}  [opts.strict]
 * @param {string[]} [opts.extraOptions]  透传给 tsc 的额外 tsconfig 字段（对象形式）
 * @param {object}   [opts.options]   直接并入 compilerOptions 的对象
 * @returns {string} outDir
 */
export function compileFiles(opts) {
  const {
    outDir,
    files,
    module = 'esnext',
    target = 'es2022',
    strict = true,
    options = {}
  } = opts

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })

  // tsconfig 里的相对路径一律以「tsconfig 自身所在目录」为基准，
  // 所以前缀要按 outDir 的实际深度算，不能写死 '../../'
  const configPath = path.join(outDir, 'tsconfig.generated.json')
  const up = (path.relative(outDir, ROOT) || '.').replace(/\\/g, '/')
  const rel = (p) => `${up}/${p}`
  // 静态资源声明：只要依赖链里碰到 `import icon from '...png'`，没有它 tsc 直接报 TS2307。
  // 统一在入口带上，省得每个脚本各自复制一份 shim。
  const shimRel = rel('scripts/shims.test.d.ts')
  const hasShim = fs.existsSync(path.join(ROOT, 'scripts/shims.test.d.ts'))
  const config = {
    compilerOptions: {
      target,
      module,
      moduleResolution: 'node',
      strict,
      skipLibCheck: true,
      esModuleInterop: true,
      baseUrl: up,
      paths: { '@/*': ['src/*'] },
      rootDir: rel('src'),
      outDir: './',
      ...options
    },
    files: [...(hasShim ? [shimRel] : []), ...files.map((f) => rel(f.replace(/^\.\//, '')))]
  }
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2))

  execFileSync(process.execPath, [TSC, '-p', configPath], { cwd: ROOT, stdio: 'inherit' })

  rewriteAliasSpecifiers(outDir, { jsExtension: module !== 'commonjs' })
  if (module !== 'commonjs') addJsExtensions(outDir)
  return outDir
}

/**
 * 扁平编译：所有文件（含依赖）都放在同一层目录里。
 *
 * 适用于「依赖只有两三个、全部一起复制」的老脚本，保持它们原有的
 * `path.join(outDir, 'xxx.js')` 引用方式不变。
 *
 * @param {object}   opts
 * @param {string}   opts.outDir
 * @param {string[]} opts.files  相对仓库根的源码路径
 * @param {Array}    [opts.patches] 额外的 [from, to] 字符串替换，作用在复制后的源码上
 * @param {string}   [opts.module]
 * @param {string}   [opts.target]
 */
export function flatCompile(opts) {
  const {
    outDir,
    files,
    patches = [],
    module = 'esnext',
    target = 'es2020',
    strict = false
  } = opts

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })

  for (const rel of files) {
    const srcPath = path.join(ROOT, rel)
    if (!fs.existsSync(srcPath)) throw new Error(`flatCompile: 源文件不存在 ${rel}`)
    let code = fs.readFileSync(srcPath, 'utf8')
    // 扁平化后跨目录引用不成立，只保留末段文件名
    code = code.replace(
      /(from\s+|import\s*\(\s*|require\s*\(\s*)(['"])@\/([^'"]+)\2/g,
      (m, lead, quote, spec) => {
        const name = spec.split('/').pop()
        return `${lead}${quote}./${name}${quote}`
      }
    )
    for (const [from, to] of patches) code = code.split(from).join(to)
    fs.writeFileSync(path.join(outDir, path.basename(rel)), code)
  }

  const entries = files.map((f) => path.join(outDir, path.basename(f)))
  const args = [
    TSC,
    ...entries,
    '--module',
    module,
    '--target',
    target,
    '--moduleResolution',
    'node',
    '--skipLibCheck',
    ...(strict ? ['--strict'] : [])
  ]
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' })

  if (module !== 'commonjs') addJsExtensions(outDir)
  return outDir
}
