/**
 * 「这次构建用的是哪份依赖配置」的指纹（纯函数，无副作用）。
 *
 * 为什么不再直接比 package.json 的 mtime：
 *   加一条 `test:xxx` 脚本也会动这个文件的 mtime，于是下次双击启动就被判成
 *   「源码比 dist 新 → 需要构建」，白等一分钟。实测改的只是 scripts，产物一点没变。
 *   真正影响产物的只有 version（会被 DefinePlugin 注入）与 dependencies / devDependencies。
 *
 * 两个使用方：write-build-fingerprint.mjs（构建后写盘）、check-dist-fresh.mjs（启动前比对）。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 只挑出会影响产物的字段；scripts / description / 作者之类的改动不算 */
export function packageFingerprint() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const relevant = JSON.stringify({
    version: pkg.version ?? '',
    dependencies: pkg.dependencies ?? {},
    devDependencies: pkg.devDependencies ?? {},
  })
  return crypto.createHash('sha1').update(relevant).digest('hex').slice(0, 16)
}

/** 指纹文件的落点 */
export const FINGERPRINT_PATH = path.join(root, 'dist', '.build-inputs.json')
