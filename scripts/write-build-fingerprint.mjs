/**
 * 把「这次构建用的是哪份依赖配置」写进 dist，供 check-dist-fresh.mjs 比对。
 *
 * 只做写盘这一件事，指纹怎么算在 package-fingerprint.mjs 里（两个使用方共用一份实现，
 * 否则一边改了另一边没改，每次启动都会被判「需要构建」）。
 *
 * 由 package.json 的 postbuild 调用（`npm run build` 结束后自动执行）。
 */

import fs from 'node:fs'
import path from 'node:path'

import { FINGERPRINT_PATH, packageFingerprint } from './package-fingerprint.mjs'

try {
  fs.mkdirSync(path.dirname(FINGERPRINT_PATH), { recursive: true })
  fs.writeFileSync(
    FINGERPRINT_PATH,
    JSON.stringify({ packageFingerprint: packageFingerprint() }, null, 2),
  )
  console.log('[构建] 已写入 dist/.build-inputs.json')
} catch (e) {
  console.warn(
    '[构建] 写入构建指纹失败（不影响产物，只是下次启动可能多重构一次）:',
    e?.message ?? e,
  )
}
