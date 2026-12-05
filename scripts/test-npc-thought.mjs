/**
 * 「心理活动（长独白）」的接线测试
 *
 * 直接 `node scripts/test-npc-thought.mjs`
 *
 * 锁的是什么：
 *   · 提示词里确实要求「第一人称、80~150 字、3~6 句的一段独白」，且三处（结构定义 /
 *     实时关注NPC / 主规则）口径一致 —— 只改一处的话模型会按最短的那条写
 *   · 心理活动写入的仍是 当前内心想法 字段，界面标签叫「心理活动」
 *   · 记忆人称改写**不碰** 当前内心想法：心理活动是 NPC 的内心话，本来就该用「我」，
 *     把它一起改成第三人称就变味了；这同时保证「现有存档不动」
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.tmp-npc-thought')

const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

let pass = 0
const fails = []
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass += 1
  else fails.push(`${name}\n    期望 ${JSON.stringify(expected)}\n    实际 ${JSON.stringify(actual)}`)
}

// ---- 提示词接线 ----
const dataDefs = read('src/engine/prompt/assembly/definitions/dataDefinitions.ts')
const bidir = read('src/engine/ai/AIBidirectionalSystem.ts')
const defaultPrompts = read('src/engine/prompt/library/defaultPrompts.ts')

check('结构定义里有 [NPC心理活动] 专节', dataDefs.includes('[NPC心理活动]'), true)
check('结构定义写明 80~150 字', dataDefs.includes('80~150'), true)
check('结构定义写明第一人称独白', /第一人称「我」的一段内心独白/.test(dataDefs), true)
check('结构定义仍挂在 当前内心想法 字段上', /当前内心想法:str\(心理活动/.test(dataDefs), true)
check('结构定义要求「旧值不要为改长重写」', dataDefs.includes('不要为了"改长"而重写'), true)
check('实时关注NPC 提示词写明 80~150 字', /80~150/.test(bidir), true)
check('实时关注NPC 提示词写明第一人称独白', /一段独白/.test(bidir), true)
check('实时关注NPC 仍写 当前内心想法 字段', bidir.includes('当前内心想法'), true)
check('主规则里也写明 80~150 字独白', /80~150/.test(defaultPrompts), true)

// ---- 界面接线 ----
const npcsPage = read('src/ui/views/game/NpcsPage.vue')
check('详情页有「心理活动」栏', npcsPage.includes('nd-thought'), true)
check('「心理活动」标签文案在', /gm-label">心理活动</.test(npcsPage), true)
check('心理活动读的是 当前内心想法', npcsPage.includes('当前内心想法'), true)

// ---- 记忆改写不碰心理活动 ----
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.copyFileSync(
  path.join(root, 'src/engine/memory/memoryPersonRewrite.ts'),
  path.join(outDir, 'memoryPersonRewrite.ts'),
)
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'memoryPersonRewrite.ts'),
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)
const { migrateSaveNpcMemoriesToThirdPerson } = await import(
  pathToFileURL(path.join(outDir, 'memoryPersonRewrite.js')).href
)

const monologue = '我这几天总是想起那个盒子……陆哥拍我的时候，眼神到底是什么意思？我是不是想多了。可要是他真的那样想，我又该怎么办。';
const save = {
  角色: { 身份: { 名字: '陆清羽' } },
  社交: {
    关系: {
      王心语: {
        名字: '王心语',
        性别: '女',
        当前内心想法: monologue,
        记忆: ['我把盒子收进抽屉，没敢问他。'],
      },
    },
  },
}
const changed = migrateSaveNpcMemoriesToThirdPerson(save)
check('记忆被改（1 条）', changed, 1)
check('记忆已转第三人称', save.社交.关系.王心语.记忆[0], '王心语把盒子收进抽屉，没敢问他。')
check('[核心] 心理活动原样保留（不重写、不改人称）', save.社交.关系.王心语.当前内心想法, monologue)

if (fails.length) {
  console.error('\n心理活动接线：失败项')
  for (const f of fails) console.error('  -', f)
  console.error(`\n心理活动接线测试：${pass} 通过，${fails.length} 失败`)
  process.exit(1)
}

console.log(`心理活动接线测试：${pass} 通过，0 失败`)
