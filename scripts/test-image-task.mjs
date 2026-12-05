/**
 * 后台肖像生图回归测试
 *
 * 直接 `node scripts/test-image-task.mjs`
 *
 * 背景：肖像生图原来整条流程写在 PortraitPanel 的点击事件里。玩家一点「返回正文」，
 * GameView 的 `v-if="isPanelOpen"` 把面板连同页面一起卸载，进度条没了、完成也没有提示，
 * 看起来就像任务被中断。修法是把生成搬到模块级任务中心，组件只订阅状态。
 *
 * 这条测试不去连 IndexedDB 或真实生图接口，只锁住结构上的几条不变量：
 *   1. 任务状态必须由模块级单例持有，组件卸载不带停；
 *   2. 组件不能再自己调 generatePortraitFor（等于又回到组件内跑）；
 *   3. 出图后先入库再回绑，回绑失败只记 attachPending，不能把已完成的任务判成失败；
 *   4. 同一角色重复点击必须复用同一个请求，不能连点烧两张图；
 *   5. 完成提示必须由全局组件承载（挂在 App.vue），且收起「生成中」不能顺手吞掉完成提示。
 *
 * 纯文本检查，不起 DOM、不联网。
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => {
  const file = path.join(root, rel)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}

const center = read('src/engine/rules/image/imageTaskCenter.ts')
const portraitService = read('src/engine/rules/image/portraitService.ts')
const panel = read('src/ui/components/game/PortraitPanel.vue')
const notice = read('src/ui/components/common/ImageTaskNotice.vue')
const app = read('src/App.vue')
const npcs = read('src/ui/views/game/NpcsPage.vue')

let pass = 0
let fail = 0

const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`  ok   ${name}`)
  } else {
    fail += 1
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const has = (src, pattern) => (pattern instanceof RegExp ? pattern.test(src) : src.includes(pattern))

console.log('\n[一] 任务必须在模块级单例里跑，不跟着组件走')
check('imageTaskCenter.ts 存在', !!center)
check('任务列表是模块级 ref', /^const tasks = ref<ImageTask\[\]>\(\[\]\)$/m.test(center))
check('在飞的请求按任务 id 存在模块级 Map', /^const inFlight = new Map</m.test(center))
check('导出任务入口 startPortraitTask', /export function startPortraitTask\(/.test(center))
check('生图不在组件内直接调用', !has(panel, 'generatePortraitFor'), 'PortraitPanel 仍在直接生图')
check('面板的生成中状态取自任务中心', /const generating = computed\(\(\) => portraitTask\.value\?\.status === 'running'\)/.test(panel))
check('面板没有自己 new 一个 generating ref', !/const generating = ref\(/.test(panel))

console.log('\n[二] 状态更新必须走响应式代理')
// push 进去的是原始对象，直接改它不会触发界面刷新，必须取回数组里的代理再改
check('push 后从数组取回响应式代理', /const live = tasks\.value\[tasks\.value\.length - 1\]/.test(center))
const taskMutators = (center.match(/tasks\.value\.find\(/g) || []).length + (center.match(/tasks\.value\[/g) || []).length
check('状态修改都通过数组取回对象', taskMutators >= 4, `实际命中 ${taskMutators} 处`)

console.log('\n[三] 先入库再回绑，回绑失败不算生成失败')
const renderIdx = center.indexOf('await renderPortraitImage(prepared)')
const attachIdx = center.indexOf('await attachPortraitRecord(target, record.id)')
check('先出图入库，再回绑角色', renderIdx > 0 && attachIdx > renderIdx)
check('回绑失败只记 attachPending', /live\.attachPending = !belongsToCurrentSave\(live\) \|\| !\(await attachPortraitRecord\(target, record\.id\)\)/.test(center))
check('任务记住派发时的存档', /saveId: currentSaveId\(\)/.test(center))
check('别的存档的图不往当前档里挂', /function belongsToCurrentSave\(/.test(center))
check('补绑前也要校验存档归属', (center.match(/if \(!belongsToCurrentSave\(task\)\) return false/g) || []).length >= 3)
check('老存档没有存档ID 时不拦截', /if \(!mine \|\| !now\) return true/.test(center))
check('attachPending 不会把任务置为 error', !/attachPending[\s\S]{0,120}live\.status = 'error'/.test(center))
check('出图失败才置 error', /catch \(error\) \{[\s\S]{0,160}live\.status = 'error'/.test(center))
check('回绑本身不抛错（返回布尔）', /export async function attachPortraitRecord\([\s\S]{0,400}return false/.test(portraitService))
check('回绑前会确认角色还在', /if \(!resolveHolder\(target\)\) return false/.test(portraitService))

console.log('\n[四] 同一角色不能连点烧两张图')
check('启动前先找正在跑的同角色任务', /tasks\.value\.find\(\(t\) => t\.targetKey === key && t\.status === 'running'\)/.test(center))
check('命中后复用同一个 Promise', /const pending = inFlight\.get\(active\.id\)[\s\S]{0,80}return \{ task: active, promise: pending \}/.test(center))
check('请求结束后清掉在飞记录', /finally \{[\s\S]{0,60}inFlight\.delete\(live\.id\)/.test(center))

console.log('\n[五] 完成提示是全局的，不会被「收起」吞掉')
check('App.vue 挂载了 ImageTaskNotice', /<ImageTaskNotice \/>/.test(app))
check('提示组件读的是全局任务状态', /pendingImageNotices/.test(notice) && /runningImageTasks/.test(notice))
check('收起生成中只改 runningDismissed', /task\.runningDismissed = true/.test(center))
check('收起生成中不动 acknowledged', !/running[\s\S]{0,60}\.acknowledged = true/.test(center))
check('完成提示按最后一条限制数量', /slice\(-3\)/.test(center))

console.log('\n[六] 面板回来的续接逻辑')
check('面板订阅任务结束并接图', /const syncTaskResult = async \(\) =>/.test(panel))
check('用户手动换过图就不覆盖', /currentId !== task\.imageId\) return/.test(panel))
check('回来时补绑未完的回绑', /retryAttachPortraitTask\(task\.id\)/.test(panel))
check('回绑有有效期，避免挂到同名人物', /ATTACH_TTL/.test(center))

console.log('\n[七]「查看」能落到正确位置')
// 肖像页签已并入「风华」，跳转参数跟着改成 splendor；名录页仍保留 portrait→splendor 的兼容映射
check(
  '提示组件按角色类型拼跳转参数',
  // 肖像 → splendor，戏份 → private；两种都由同一个三元决定，别只认字面量
  /tab: task\.kind === 'part' \? 'private' : 'splendor'/.test(notice) && /portrait: 'player'/.test(notice)
)
check('名录页把旧 portrait 参数映射到 splendor', /rawTab === 'portrait' \? 'splendor'/.test(npcs))

check('名录页支持 tab 查询参数', /route\.query\.tab/.test(npcs))
check('名录页支持主角肖像查询参数', /route\.query\.portrait === 'player'/.test(npcs))

// ─────────────────────────── 行为测试 ───────────────────────────
// 任务中心是纯异步状态机：结构对了逻辑也可能坏。这里把它的依赖换成桩，
// 用 tsc 编成 CommonJS 后真的跑一遍「开始 → 出图 → 回绑 → 提示」。

console.log('\n[八] 任务状态机行为')

const outDir = path.join(root, '.tmp-image-task')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
// 项目根是 "type": "module"，这里编出来的 CommonJS 需要一个局部 package.json 兜住
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }))

// 桩：把「在飞请求」握在测试手里，按需 resolve / reject
fs.writeFileSync(path.join(outDir, 'portraitService.ts'), `
export type PortraitTarget = { kind: 'player' } | { kind: 'npc'; name: string }
export const PLAYER_TARGET: PortraitTarget = { kind: 'player' }
export const __state = {
  prepareError: '',
  attachResult: true,
  attachCalls: 0,
  pending: null as null | { resolve: (v: any) => void; reject: (e: any) => void; request: any },
}
export function preparePortraitRequest(target: PortraitTarget, options: any = {}) {
  if (__state.prepareError) throw new Error(__state.prepareError)
  return {
    target,
    api: {},
    prompt: 'stub-prompt',
    size: '832x1216',
    styleKey: options.style || 'xianxia',
    characterName: '陆清羽',
  }
}
export function renderPortraitImage(request: any) {
  return new Promise<any>((resolve, reject) => {
    __state.pending = { resolve, reject, request }
  })
}
export async function attachPortraitRecord(_target: PortraitTarget, imageId: string) {
  __state.attachCalls += 1
  return __state.attachResult && !!imageId
}
`)

fs.writeFileSync(path.join(outDir, 'imageTemplates.ts'), `
export type PortraitStyleKey = 'xianxia' | 'ancient' | 'modern'
export const PORTRAIT_STYLE_OPTIONS = [
  { key: 'xianxia' as PortraitStyleKey, label: '仙侠', hint: '' },
  { key: 'ancient' as PortraitStyleKey, label: '古代', hint: '' },
  { key: 'modern' as PortraitStyleKey, label: '现代', hint: '' },
]
export function loadPortraitTemplates() {
  return { template: { name: 'stub', prompt: '' }, styles: {} as any, active: 'xianxia' as PortraitStyleKey }
}
`)

fs.writeFileSync(path.join(outDir, 'imageLibrary.ts'), `
export type LibraryImage = {
  id: string
  dataUrl: string
  prompt: string
  style?: string
  size?: string
  status?: string
  createdAt?: number
  characterName?: string
  source?: string
  adopted?: boolean
}
`)

fs.copyFileSync(path.join(root, 'src/engine/rules/image/imageTaskCenter.ts'), path.join(outDir, 'imageTaskCenter.ts'))

// 编排专场：戏份任务另有依赖（intimatePortraitService、@/schema/game 别名），
// 这里把它们也换成桩与本地类型文件，否则单文件 tsc 会因为找不到模块而直接失败。
fs.writeFileSync(path.join(outDir, 'intimateStub.ts'), `
export type IntimateTarget = { kind: 'player' } | { kind: 'npc'; name: string }
export function preparePartPortraitRequest(target: any, part: any, options: any = {}) {
  return {
    target,
    part,
    api: {},
    prompt: 'stub-part-prompt',
    size: '832x1216',
    styleKey: options.style || 'xianxia',
    characterName: '陆清羽',
    description: 'stub',
  }
}
export async function renderPartImage(_prepared: any) {
  return { id: 'img_part', dataUrl: 'data:image/png;base64,img_part', prompt: 'stub-part-prompt' }
}
export async function attachPartImage(..._args: any[]) {
  return true
}
`)

fs.writeFileSync(path.join(outDir, 'typesGame.ts'), `
export type IntimatePartKey = 'face' | 'chest' | 'waist' | 'legs'
`)

// 存档标识桩：跨存档保护要读 store.saveMeta.存档ID
fs.writeFileSync(path.join(outDir, 'gameStateStore.ts'), `
export const __gameState = { saveId: 'save-A' }
export function useGameStateStore() {
  return { saveMeta: { 存档ID: __gameState.saveId } }
}
`)

// 正文生图与功能开关的桩：结构测试不碰真实 store / IndexedDB
fs.writeFileSync(path.join(outDir, 'apiManagementStore.ts'), `
export function useAPIManagementStore() {
  return { isFunctionEnabled: (_type: string) => true }
}
`)

fs.writeFileSync(path.join(outDir, 'sceneImageService.ts'), `
export function prepareSceneRequest(options: any) {
  return { api: {}, prompt: 'stub-scene-prompt', size: '1216x832',
    styleKey: options.style || 'xianxia', characterName: '陆清羽', narrativeIndex: options.narrativeIndex }
}
export async function renderSceneImage(_prepared: any) {
  return { id: 'img_scene', dataUrl: 'data:image/png;base64,img_scene', prompt: 'stub-scene-prompt' }
}
export async function attachSceneImage(_index: number, _imageId: string) {
  return true
}
`)

// 只改临时副本里的导入说明符，源文件不动
// 重构后源码统一走 @/ 别名，这里按「扁平化后只保留末段文件名」的规则统一换算，
// 再单独把需要换桩的两处挑出来替换。
const centerSource = fs
  .readFileSync(path.join(outDir, 'imageTaskCenter.ts'), 'utf8')
  .replace(/from '@\/[^']*\/imageTemplates'/g, "from './imageTemplates'")
  .replace(/from '@\/[^']*\/imageLibrary'/g, "from './imageLibrary'")
  .replace(/from '@\/[^']*\/intimatePortraitService'/g, "from './intimateStub'")
  .replace(/from '@\/schema\/game'/g, "from './typesGame'")
  // 其余别名（如 portraitService）同目录桩已就位，只留末段即可
  .replace(/from '@\/[^']*\/([^/'"]+)'/g, "from './$1'")
fs.writeFileSync(path.join(outDir, 'imageTaskCenter.ts'), centerSource)

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'imageTaskCenter.ts'),
    '--module', 'commonjs',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const require = createRequire(import.meta.url)
const centerJs = require(path.join(outDir, 'imageTaskCenter.js'))
const stubs = require(path.join(outDir, 'portraitService.js'))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const npc = (name) => ({ kind: 'npc', name })
const image = (id) => ({ id, dataUrl: `data:image/png;base64,${id}`, prompt: 'p' })

// 1. 开始 → 运行中，无完成提示
const started = centerJs.startPortraitTask(npc('陆清羽'), '陆清羽', { style: 'xianxia' })
check('开始后任务处于 running', started.task.status === 'running')
check('运行中的任务出现在 runningImageTasks', centerJs.runningImageTasks.value.length === 1)
check('运行中不弹完成提示', centerJs.pendingImageNotices.value.length === 0)

// 2. 同角色连点 → 复用同一个任务与 Promise
const again = centerJs.startPortraitTask(npc('陆清羽'), '陆清羽', { style: 'ancient' })
check('同角色连点复用同一个任务', again.task.id === started.task.id)
check('同角色连点复用同一个 Promise', again.promise === started.promise)

// 3. 出图成功 + 回绑成功
check('准备阶段已把画风落到任务上', started.task.styleLabel === '仙侠')
// 请求体放在微任务里起跑（先登记 inFlight 再执行），这里要让出一拍才能拿到 pending
await flush()
const firstPending = stubs.__state.pending
check('提示词准备完成并开始请求', !!firstPending)
firstPending.resolve(image('img_1'))
await started.promise
await flush()
check('完成后状态是 done', started.task.status === 'done')
check('完成后带回图片编号', started.task.imageId === 'img_1')
check('完成后带回 dataUrl', started.task.dataUrl === 'data:image/png;base64,img_1')
check('回绑成功不留 attachPending', started.task.attachPending === false)
check('完成后 runningImageTasks 清空', centerJs.runningImageTasks.value.length === 0)
check('完成弹出一条提示', centerJs.pendingImageNotices.value.length === 1)

// 4. 回绑失败（角色已退出存档）→ 仍算完成，只是留 attachPending
stubs.__state.attachResult = false
const second = centerJs.startPortraitTask(npc('韩立'), '韩立', {})
await flush()
stubs.__state.pending.resolve(image('img_2'))
await second.promise
await flush()
check('回绑失败不改状态为 error', second.task.status === 'done')
check('回绑失败记下 attachPending', second.task.attachPending === true)

// 5. 补绑失败也不重复请求
stubs.__state.attachResult = false
const attachBefore = stubs.__state.attachCalls
const retryResult = await centerJs.retryAttachPortraitTask(second.task.id)
check('补绑失败返回 false', retryResult === false)
check('补绑会真的再试一次', stubs.__state.attachCalls === attachBefore + 1)
check('补绑失败仍保留 attachPending', second.task.attachPending === true)

// 6. 准备阶段就失败 → error，并弹失败提示
stubs.__state.attachResult = true
stubs.__state.prepareError = '这个角色还没有外貌描述'
const broken = centerJs.startPortraitTask(npc('无名'), '无名', {})
await broken.promise.catch(() => {})
await flush()
check('准备失败直接置 error', broken.task.status === 'error')
check('错误文案透传给提示', broken.task.error === '这个角色还没有外貌描述')
check('失败也会弹提示', centerJs.pendingImageNotices.value.some((t) => t.status === 'error'))
stubs.__state.prepareError = ''

// 7. 收起「生成中」不能吞掉完成提示
const muted = centerJs.startPortraitTask(npc('南宫婉'), '南宫婉', {})
centerJs.dismissImageTask(muted.task.id)
check('收起后运行提示不再显示', centerJs.runningImageTasks.value.every((t) => t.id !== muted.task.id))
check('收起不等于已读', muted.task.acknowledged === false)
await flush()
stubs.__state.pending.resolve(image('img_3'))
await muted.promise
await flush()
check('收起过也仍会弹完成提示', centerJs.pendingImageNotices.value.some((t) => t.id === muted.task.id))

// 8. 关掉完成提示 → 已经挂上的从列表移除；还没挂上的只收提示（删了就再也补不上）
const noticeList = centerJs.pendingImageNotices.value
const plainNotice = noticeList.find((t) => !t.attachPending)
centerJs.dismissImageTask(plainNotice.id)
check('关掉后任务被移除', !centerJs.imageTasks.value.some((t) => t.id === plainNotice.id))
const pendingAttachNotice = centerJs.imageTasks.value.find((t) => t.attachPending && t.status === 'done')
check('存在待补绑的完成任务', !!pendingAttachNotice)
centerJs.dismissImageTask(pendingAttachNotice.id)
check('待补绑任务关提示不删除', centerJs.imageTasks.value.some((t) => t.id === pendingAttachNotice.id))
check('待补绑任务标记已读', pendingAttachNotice.acknowledged === true)

// 9. 超过 10 分钟的旧任务不再自动补绑
stubs.__state.attachResult = true
const stale = centerJs.startPortraitTask(npc('旧人'), '旧人', {})
await flush()
stubs.__state.pending.resolve(image('img_4'))
await stale.promise
await flush()
stale.task.attachPending = true
stale.task.finishedAt = Date.now() - 11 * 60 * 1000
const attachBeforeStale = stubs.__state.attachCalls
const staleResult = await centerJs.retryAttachPortraitTask(stale.task.id)
check('过期的补绑返回 false', staleResult === false)
check('过期补绑不再发请求', stubs.__state.attachCalls === attachBeforeStale)

// 10. 生成期间换了存档 → 不往新存档里挂，等切回来再补
const stubsGame = require(path.join(outDir, 'gameStateStore.js'))
stubsGame.__gameState.saveId = 'save-A'
const crossSave = centerJs.startPortraitTask(npc('跨界'), '跨界', {})
await flush()
stubsGame.__gameState.saveId = 'save-B'
const attachBeforeCross = stubs.__state.attachCalls
stubs.__state.pending.resolve(image('img_5'))
await crossSave.promise
await flush()
check('换存档后不回挂到新档', crossSave.task.attachPending === true)
check('换存档不发起回绑请求', stubs.__state.attachCalls === attachBeforeCross)
check('换存档仍算生成成功', crossSave.task.status === 'done')
check('在别的存档里补绑被拒绝', (await centerJs.retryAttachPortraitTask(crossSave.task.id)) === false)
check('别的存档不会消耗补绑次数', crossSave.task.attachPending === true)
stubsGame.__gameState.saveId = 'save-A'
check('切回原存档可以补绑', (await centerJs.retryAttachPortraitTask(crossSave.task.id)) === true)
check('补绑成功清掉 attachPending', crossSave.task.attachPending === false)

console.log('\n[九] 正文生图复用同一套后台任务与画风')
const imageChannel = read('src/platform/native/imageChannel.ts')
const scenePrompt = read('src/engine/rules/image/sceneImagePrompt.ts')
const sceneService = read('src/engine/rules/image/sceneImageService.ts')
const intimate = read('src/engine/rules/image/intimatePortraitService.ts')
check('三类生图各有独立用途类型', /'image_portrait' \| 'image_scene' \| 'image_private'/.test(imageChannel))
check('肖像 / 正文 / 隐私分别挑渠道',
  /pickImageApi\('image_portrait'\)/.test(portraitService) &&
  /pickImageApi\('image_scene'\)/.test(sceneService) &&
  /pickImageApi\('image_private'\)/.test(intimate))
check('导出正文生图任务入口', /export function startSceneImageTask\(/.test(center))
check('任务类型包含 scene', /kind: 'portrait' \| 'part' \| 'scene'/.test(center))
check('正文任务按回合编号去重', /sceneTargetKey/.test(center))
check('正文插图完成后回挂叙事消息', /attachSceneImage\(narrativeIndex/.test(center))
check('正文任务默认关，开着才派发', /isFunctionEnabled\('image_scene'\)/.test(center))
check('完成提示认识正文插图', /task\.kind === 'scene'/.test(notice))
check('正文提示词与肖像共用子画风文字',
  /imageStylePrompt/.test(scenePrompt) &&
  /imageStylePrompt\(styleKey\)/.test(sceneService) &&
  /imageStylePrompt\(styleKey\)/.test(intimate))

fs.rmSync(outDir, { recursive: true, force: true })

console.log(`\n后台肖像生图回归：${pass} 通过 / ${fail} 失败\n`)
process.exit(fail ? 1 : 0)
