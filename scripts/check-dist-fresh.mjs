/**
 * 判断 dist/ 是否落后于源码。
 *
 * 用途：一键启动脚本（项目根目录的「启动游戏.cmd」）在启动前调一次。
 *   - 退出码 0：dist 是最新的，直接启动，秒开
 *   - 退出码 1：源码改过（或 dist 不存在），需要先 npm run build
 *
 * 为什么要有这个检查：双击启动如果永远用旧 dist，改了代码也看不出来，
 * 表现就是「明明修好了还是老毛病」。宁可多等一次构建，也不要显示过期界面。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distEntry = path.join(root, 'dist', 'index.html')

if (!fs.existsSync(distEntry)) {
  console.log('[检查] dist/index.html 不存在，需要构建')
  process.exit(1)
}

const distTime = fs.statSync(distEntry).mtimeMs

/** 递归找最新修改时间，跳过 node_modules / dist 之类的大目录 */
const newestIn = (target) => {
  let newest = 0
  const stack = [target]
  while (stack.length) {
    const cur = stack.pop()
    let stat
    try {
      stat = fs.statSync(cur)
    } catch {
      continue
    }
    if (stat.isDirectory()) {
      let entries
      try {
        entries = fs.readdirSync(cur)
      } catch {
        continue
      }
      for (const name of entries) stack.push(path.join(cur, name))
    } else if (stat.mtimeMs > newest) {
      newest = stat.mtimeMs
    }
  }
  return newest
}

// 只看真正影响产物的东西：页面源码、构建配置。
// package.json 不按 mtime 比 —— 加一条测试脚本也会动它，但产物完全一样；
// 改成比对 build 时写进 dist 的依赖指纹（见 scripts/write-build-fingerprint.mjs）。
const watch = ['src', 'webpack', 'webpack.config.js', 'index.html']
let newestSource = 0
let newestName = ''
for (const rel of watch) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) continue
  const t = newestIn(abs)
  if (t > newestSource) {
    newestSource = t
    newestName = rel
  }
}

if (newestSource > distTime) {
  const fmt = (ms) => new Date(ms).toLocaleString('zh-CN', { hour12: false })
  console.log(`[检查] 源码比 dist 新（${newestName} ${fmt(newestSource)} > dist ${fmt(distTime)}），需要构建`)
  process.exit(1)
}

// 依赖/版本被改过 → 产物确实会变。老构建没有指纹文件时按「需要构建」处理一次，
// 之后就由 postbuild 持续维护。
//
// 注意别 import write-build-fingerprint.mjs：那个模块 import 时就会写盘，
// 检查阶段不该产生副作用。
try {
  const { FINGERPRINT_PATH, packageFingerprint } = await import('./package-fingerprint.mjs')
  const saved = fs.existsSync(FINGERPRINT_PATH)
    ? JSON.parse(fs.readFileSync(FINGERPRINT_PATH, 'utf8')).packageFingerprint
    : null
  if (saved !== packageFingerprint()) {
    console.log('[检查] 依赖配置有变化（或找不到构建指纹），需要构建')
    process.exit(1)
  }
} catch (e) {
  console.log('[检查] 构建指纹校验失败，按需要构建处理:', e?.message ?? e)
  process.exit(1)
}

process.exit(0)
