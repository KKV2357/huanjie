/**
 * 「老记录缺字段」识别逻辑的回归测试
 *
 * 直接 `node scripts/test-legacy-hint.mjs`
 *
 * 锁的是什么：
 *   · 字段**不存在**（undefined）→ 老预设/老方案，要提示玩家补填一次
 *   · 字段存在但是空串 → 玩家自己选择留空交给 AI，不能多嘴
 * 这两者混了就会变成「每次载入都弹一句废话」，或者「真的丢了却一声不响」。
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-legacy-hint')

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.copyFileSync(
  path.join(root, 'src/platform/storage/legacyRestoreHint.ts'),
  path.join(outDir, 'legacyRestoreHint.ts'),
)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'legacyRestoreHint.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const { missingLateFields, lateFieldsHint } = await import(
  pathToFileURL(path.join(outDir, 'legacyRestoreHint.js')).href
)

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

// 全新记录：四项都在（哪怕是空串）→ 不该有任何提示
const ALL_EMPTY = { appearance: '', personality: '', openingScene: '', openingBackground: '' }
check('四项俱全（空串）', missingLateFields(ALL_EMPTY), [])
check('四项俱全（有内容）', missingLateFields({ appearance: 'a', personality: 'b', openingScene: 'c', openingBackground: 'd' }), [])

// 老记录：键根本不存在 → 四项都要报
check('整个老记录缺四键', missingLateFields({ character_name: '沈砚', realm: '凡人' }), [
  '外貌',
  '性格',
  '开局场景',
  '开局背景',
])
check('只缺开局场景', missingLateFields({ appearance: '', personality: '', openingBackground: '' }), ['开局场景'])
check('缺外貌与性格', missingLateFields({ openingScene: '', openingBackground: '' }), ['外貌', '性格'])
check('只缺开局背景', missingLateFields({ appearance: '', personality: '', openingScene: '' }), ['开局背景'])

// 异常输入不该抛
check('null', missingLateFields(null), ['外貌', '性格', '开局场景', '开局背景'])
check('undefined', missingLateFields(undefined), ['外貌', '性格', '开局场景', '开局背景'])
check('字符串', missingLateFields('x'), ['外貌', '性格', '开局场景', '开局背景'])

// 文案
check('不缺字段时文案为空', lateFieldsHint(ALL_EMPTY), '')
const hint = lateFieldsHint({ character_name: '沈砚' }, '这套开局方案')
check('文案带主体名', hint.startsWith('这套开局方案是旧版本存的'), true)
check('文案点名缺的字段', hint.includes('外貌、性格、开局场景、开局背景'), true)
check('文案给出下一步', hint.includes('重新保存'), true)

if (fails.length) {
  console.error('\n老记录提示：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n老记录提示测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`老记录提示测试：${pass} 通过，0 失败`)
