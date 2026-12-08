/**
 * 图片回挂落盘与跨存档保护回归
 *
 * 直接 `node scripts/test-image-persist.mjs`
 *
 * 这轮修的是「图生成了、也看见了，但存档里没有」这一类问题，四个点：
 *   1. 回挂必须真的落盘才算成功。以前 attach* 只要内存写进去就返回 true，
 *      saveCurrentGame 返回 false（没激活存档 / 正在切档 / 存档库失败）时被静默吞掉，
 *      任务标记成已挂、attachPending 保持 false，下次进存档图就没了。
 *   2. 任务要记住派发时的存档。生图跑几十秒，期间玩家可能换存档，
 *      同名 NPC 在新档里是另一个人，按名字回挂等于换掉别人的肖像。
 *   3. 回合末尾 loadFromSaveData(saveData) 用的是回合开始的快照，
 *      直接覆盖会把这段时间刚挂上的插图 / 肖像抹掉 —— 必须先把图片 id 合进快照。
 *   4. 正文生图要在 loadFromSaveData 之后派发：提示词读的是玩家当前位置与图像锚点，
 *      提前派发拿到的是上一回合的状态。
 *
 * 另带一条行为测试：桌面 IPC / Capacitor 这两个通道原来完全没有理会 AbortSignal。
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

const sys = read('src/engine/ai/AIBidirectionalSystem.ts')
const center = read('src/engine/rules/image/imageTaskCenter.ts')
const portraitService = read('src/engine/rules/image/portraitService.ts')
const intimate = read('src/engine/rules/image/intimatePortraitService.ts')
const sceneService = read('src/engine/rules/image/sceneImageService.ts')
const apiStore = read('src/app/stores/apiManagementStore.ts')
const channel = read('src/platform/http/channel.ts')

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

const countOf = (src, needle) => src.split(needle).length - 1

console.log('\n[一] 回挂要真的落盘才算成功')

check(
  'persistPortrait 返回落盘结果',
  /return await useCharacterStore\(\)\.saveCurrentGame\(\{ notifyIfNoActive: false \}\)/.test(portraitService),
)
check(
  '部位图落盘同样返回结果',
  /return await useCharacterStore\(\)\.saveCurrentGame\(\{ notifyIfNoActive: false \}\)/.test(intimate),
)
check(
  '正文插图落盘同样返回结果',
  /return await useCharacterStore\(\)\.saveCurrentGame\(\{ notifyIfNoActive: false \}\)/.test(sceneService),
)
check(
  '肖像回挂把落盘结果当返回值',
  /return await persistPortrait\(target, imageId\)/.test(portraitService),
)
check(
  '部位回挂把落盘结果当返回值',
  /return await persistPartPortraitMap\(target, map\)/.test(intimate),
)
check(
  '落盘调用带 return，结果不会被 catch 吞成成功',
  [portraitService, intimate, sceneService].every((src) =>
    /return await useCharacterStore\(\)\.saveCurrentGame\(\{ notifyIfNoActive: false \}\)/.test(src),
  ),
)

console.log('\n[二] 任务记住派发时的存档')
check('任务带 saveId 字段', /saveId\?: string/.test(center))
check('派发时记录当前存档', countOf(center, 'saveId: currentSaveId(),') === 3, `实际 ${countOf(center, 'saveId: currentSaveId(),')} 处`)
check('三个回挂入口都过存档校验', countOf(center, 'if (!belongsToCurrentSave(task)) return false') === 3)
check('完成回挂也过存档校验', countOf(center, '!belongsToCurrentSave(live) ||') === 3)
check('老存档缺 存档ID 时不拦截', /if \(!mine \|\| !now\) return true/.test(center))
check('换档后任务留在待补绑，不丢图', /attachPending[\s\S]{0,200}acknowledged = true/.test(center))

console.log('\n[三] 结算回写不能抹掉刚挂上的图')
check('新增合并函数', /function mergeImageIdsFromStore\(saveData: any\): void \{/.test(sys))
check('合并正文插图 id', /snapshotHistory\[i\]\.imageId = imageId/.test(sys))
// 主角档案在存档里的路径是「角色.身份」，不是「角色.肖像」——
// 后者全项目没有任何读取方，写进去等于没合并，结算后肖像照样被旧快照抹掉。
check('合并玩家肖像写到角色.身份', /identity\.肖像 = liveCharacter\.肖像/.test(sys))
// 部位图同样以 store 为准：有内容就覆盖，空值/空对象视为「已清空」并删掉快照上的旧图，
// 否则玩家删光部位图后，回合末会被旧快照复活成指向已删除图片的 id。
check('主角部位图仍写角色.身体', /snapshotCharacter\.身体\.部位生图 = cloneDeep\(partMap\)/.test(sys))
check('部位图为空时清掉快照', /delete snapshotCharacter\.身体\.部位生图/.test(sys))
check('不再写没人读的「角色.肖像」', !/snapshotCharacter\.肖像\s*=/.test(sys))
check('合并 NPC 肖像与部位图', /target\.肖像 = portrait/.test(sys) && /target\.部位生图 = cloneDeep\(partMap\)/.test(sys))

const loadPositions = []
for (let i = sys.indexOf('loadFromSaveData(saveData);'); i >= 0; i = sys.indexOf('loadFromSaveData(saveData);', i + 1)) {
  loadPositions.push(i)
}
check('有两处回写 store', loadPositions.length === 2, `实际 ${loadPositions.length} 处`)
check(
  '两处在回写前都先合并图片 id',
  loadPositions.every((pos) => sys.slice(Math.max(0, pos - 400), pos).includes('mergeImageIdsFromStore(saveData)')),
)

console.log('\n[四] 正文生图在回写 store 之后才派发')
check('派发前先记下待办', /let pendingSceneImage: \{ index: number; text: string \} \| null = null;/.test(sys))
const pushAt = sys.indexOf('pendingSceneImage = {')
check('正文落库处只记下标，不直接派发', pushAt > 0 && !sys.slice(pushAt, pushAt + 200).includes('startSceneImageTask('))
const startPositions = []
for (let i = sys.indexOf('startSceneImageTask('); i >= 0; i = sys.indexOf('startSceneImageTask(', i + 1)) {
  if (sys.slice(Math.max(0, i - 12), i).includes('import')) continue
  startPositions.push(i)
}
check('全文只从两处派发', startPositions.length === 2, `实际 ${startPositions.length} 处`)
check(
  '两处派发都在 loadFromSaveData 之后',
  startPositions.every((pos) => loadPositions.some((load) => pos > load && pos - load < 1200)),
)

console.log('\n[五] 存档里的脏配置不能让 API 列表整锅丢掉')
check('apiConfigs 成员先过滤再归一化', /\.filter\(\(config: unknown\): config is APIConfig => !!config && typeof config === 'object'\)/.test(apiStore))
check('归一化后仍要求有 id', /typeof config\?\.id === 'string'/.test(apiStore))
check('不是数组时按空数组处理', /Array\.isArray\(data\.apiConfigs\) \? data\.apiConfigs : \[\]/.test(apiStore))

console.log('\n[六] 桌面 IPC / Capacitor 通道要认 AbortSignal')
check('新增可中断包装', /function withAbort<T>\(signal: AbortSignal \| undefined, run: \(\) => Promise<T>\)/.test(channel))
check('四个分支都接上', countOf(channel, 'withAbort(req.signal, () =>') === 4, `实际 ${countOf(channel, 'withAbort(req.signal, () =>')} 处`)

// ── 行为：bridge 通道 abort 后必须立刻结束等待 ──
const outDir = path.join(root, '.tmp-imagepersist')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }))
fs.copyFileSync(path.join(root, 'src/platform/http/channel.ts'), path.join(outDir, 'channel.ts'))
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    path.join(outDir, 'channel.ts'),
    '--module', 'commonjs',
    '--target', 'es2020',
    '--moduleResolution', 'node',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const require = createRequire(import.meta.url)
let bridgeBehaviour = 'hang'
globalThis.window = {
  huanJieBridge: {
    apiFetch: () =>
      bridgeBehaviour === 'hang'
        ? new Promise(() => {})
        : Promise.resolve({ ok: true, status: 200, text: '{"ok":1}' }),
  },
}
const channelJs = require(path.join(outDir, 'channel.js'))

// 1. 已经 abort 的 signal：不等请求，直接报取消
{
  const controller = new AbortController()
  controller.abort()
  const res = await channelJs.httpRequest({ url: 'http://stub', signal: controller.signal })
  check('已取消的请求不再等待', res.ok === false && res.error === '请求已取消')
  check('取消也标注走过的通道', res.via === 'bridge')
}

// 2. 请求悬着时 abort：立刻返回，不让界面一直转圈
{
  bridgeBehaviour = 'hang'
  const controller = new AbortController()
  const pending = channelJs.httpRequest({ url: 'http://stub', signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  const startedAt = Date.now()
  const res = await pending
  const elapsed = Date.now() - startedAt
  check('abort 后立刻结束等待', res.ok === false && res.error === '请求已取消', JSON.stringify(res))
  check('确实是靠 abort 结束的（不是等超时）', elapsed < 1000, `耗时 ${elapsed}ms`)
}

// 3. 没 abort 时照常返回，不误伤正常请求
{
  bridgeBehaviour = 'resolve'
  const controller = new AbortController()
  const res = await channelJs.httpRequest({ url: 'http://stub', signal: controller.signal })
  check('正常请求不受影响', res.ok === true && res.text === '{"ok":1}')
}

fs.rmSync(outDir, { recursive: true, force: true })
delete globalThis.window

console.log(`\n图片回挂与跨存档保护：${pass} 通过 / ${fail} 失败\n`)
process.exit(fail ? 1 : 0)
