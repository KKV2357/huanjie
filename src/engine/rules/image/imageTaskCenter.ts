/**
 * 后台生图任务中心（肖像 / 私密部位 / 正文插图）
 *
 * 为什么要有这一层：
 *   生图动辄几十秒到几分钟，原先整条流程绑在 PortraitPanel 的点击事件里。
 *   一点「返回正文」，GameView 的 `v-if="isPanelOpen"` 把面板连同页面一起卸载，
 *   界面上再也看不到任何进度；再进来看还是一张空图，感觉就是被掐断了。
 *
 * 这里的做法是把「生成」从组件里搬出来：
 *   - 任务由模块级单例持有，组件只是订阅者，卸载不影响请求；
 *   - 结果先写图像库，再尝试回绑角色；绑不上就记 attachPending，下次进面板补；
 *   - 结束时往 pendingImageNotices 里放一条，由全局 ImageTaskNotice 弹小窗。
 */

import { computed, readonly, ref } from 'vue'
import { useAPIManagementStore } from '@/app/stores/apiManagementStore'
import { useGameStateStore } from '@/app/stores/gameStateStore'
import { PORTRAIT_STYLE_OPTIONS, loadPortraitTemplates, type PortraitStyleKey } from '@/engine/rules/image/imageTemplates'
import type { LibraryImage } from '@/engine/rules/image/imageLibrary'
import {
  attachPortraitRecord,
  preparePortraitRequest,
  renderPortraitImage,
  PLAYER_TARGET,
  type PortraitTarget,
} from '@/engine/rules/image/portraitService'
import {
  attachPartImage,
  preparePartPortraitRequest,
  renderPartImage,
} from '@/engine/rules/image/intimatePortraitService'
import {
  attachSceneImage,
  prepareSceneRequest,
  renderSceneImage,
} from '@/engine/rules/image/sceneImageService'
import type { IntimatePartKey } from '@/schema/game'

export type ImageTaskStatus = 'running' | 'done' | 'error'

export interface ImageTask {
  id: string
  kind: 'portrait' | 'part' | 'scene'
  /** 部位任务才有：胸部 / 小穴 / 肉棒 / 菊花 */
  part?: IntimatePartKey
  /** 正文插图才有：这一张挂在叙事历史的第几条 */
  narrativeIndex?: number
  /** 同一角色的任务键：player / npc:名字；正文按回合编号 */
  targetKey: string
  /** 派发这张图时所在的存档（老存档没有 存档ID 时为空串，表示无法判断） */
  saveId?: string
  target: PortraitTarget
  displayName: string
  styleKey: PortraitStyleKey
  styleLabel: string
  status: ImageTaskStatus
  startedAt: number
  finishedAt?: number
  imageId?: string
  dataUrl?: string
  error?: string
  /** 图已入库但没绑到角色（退出存档 / 角色被删），下次进面板补绑 */
  attachPending?: boolean
  /** 生成中的那条提示被用户收起了（收起不代表不再提示完成） */
  runningDismissed?: boolean
  /** 完成提示是否已经弹过 / 被关掉 */
  acknowledged: boolean
}

export interface StartPortraitOptions {
  style?: PortraitStyleKey
  detail?: string
  size?: string
}

/** 任务栈上限，超出丢掉最早结束的（正在跑的永远保留） */
const MAX_TASKS = 12

const tasks = ref<ImageTask[]>([])
/** 正在进行的请求，按任务 id 存，用来给重复点击复用同一个 Promise */
const inFlight = new Map<string, Promise<LibraryImage>>()
let serial = 0

export const imageTasks = readonly(tasks)

export const runningImageTasks = computed(() =>
  tasks.value.filter((t) => t.status === 'running' && !t.runningDismissed),
)

/** 刚结束、还没被关掉的任务：由全局小窗展示，最多同时三条 */
export const pendingImageNotices = computed(() =>
  tasks.value.filter((t) => t.status !== 'running' && !t.acknowledged).slice(-3),
)

export function portraitTargetKey(target: PortraitTarget): string {
  return target.kind === 'player' ? 'player' : `npc:${target.name}`
}

/** 部位任务键：同一角色的不同部位各自独立，避免互相顶掉 */
export function partTargetKey(target: PortraitTarget, part: IntimatePartKey): string {
  return `${portraitTargetKey(target)}::${part}`
}

/** 正文插图按回合编号去重：同一回合连点/重试不会烧两张图 */
export function sceneTargetKey(narrativeIndex: number): string {
  return `scene:${narrativeIndex}`
}

function styleLabelOf(key: PortraitStyleKey): string {
  return PORTRAIT_STYLE_OPTIONS.find((option) => option.key === key)?.label || '肖像'
}

function latestOf(key: string): ImageTask | undefined {
  for (let i = tasks.value.length - 1; i >= 0; i -= 1) {
    if (tasks.value[i].targetKey === key) return tasks.value[i]
  }
  return undefined
}

/** 当前存档标识；老存档没有 存档ID 时返回空串，代表「无法判断」 */
function currentSaveId(): string {
  return String((useGameStateStore().saveMeta as { 存档ID?: unknown } | null)?.存档ID ?? '')
}

/**
 * 这张图能不能挂到当前存档上。
 *
 * 生图要跑几十秒，期间玩家完全可能退出存档换另一个存档接着玩。
 * 那时同名 NPC 在新存档里是另一个人，按名字回挂就把别人的肖像换掉了。
 * 任一侧为空（老存档没有 存档ID）时不做拦截，避免老档从此绑不上图。
 */
function belongsToCurrentSave(task: ImageTask): boolean {
  const mine = task.saveId || ''
  const now = currentSaveId()
  if (!mine || !now) return true
  return mine === now
}

/** 某个角色最近一条任务（可能是正在跑，也可能是上一次的结果） */
export function findPortraitTask(target: PortraitTarget): ImageTask | undefined {
  return latestOf(portraitTargetKey(target))
}

/** 某个角色某个部位最近一条任务 */
export function findPartTask(target: PortraitTarget, part: IntimatePartKey): ImageTask | undefined {
  return latestOf(partTargetKey(target, part))
}

/** 某个角色的肖像是否正在后台生成 */
export function isPortraitGenerating(target: PortraitTarget): boolean {
  return latestOf(portraitTargetKey(target))?.status === 'running'
}

export function acknowledgeImageTask(id: string): void {
  const task = tasks.value.find((t) => t.id === id)
  if (task) task.acknowledged = true
}

/** 关掉提示；已经结束的任务顺手从列表里移除 */
export function dismissImageTask(id: string): void {
  const index = tasks.value.findIndex((t) => t.id === id)
  if (index < 0) return
  const task = tasks.value[index]
  if (task.status === 'running') {
    // 只收起「生成中」那条，完成时仍然要弹一次
    task.runningDismissed = true
    return
  }
  if (task.attachPending) {
    // 还没挂回角色：删掉任务就再也补不上了，只收提示、保留任务
    task.acknowledged = true
    return
  }
  tasks.value.splice(index, 1)
}

/** 补绑的有效期：太久以前的图不再自动挂到角色上，避免误挂到同名人物 */
const ATTACH_TTL = 10 * 60 * 1000

/** 补绑：任务结束时角色不在（退出了存档），下次打开肖像面板再挂上去 */
export async function retryAttachPortraitTask(id: string): Promise<boolean> {
  const task = tasks.value.find((t) => t.id === id)
  if (!task || task.status !== 'done' || !task.imageId) return false
  if (!task.attachPending) return true
  if (!belongsToCurrentSave(task)) return false
  if (Date.now() - (task.finishedAt || task.startedAt) > ATTACH_TTL) return false
  const attached = await attachPortraitRecord(task.target, task.imageId)
  if (attached) task.attachPending = false
  return attached
}

/** 补绑部位图：任务结束时角色不在，下次打开面板再挂 */
export async function retryAttachPartTask(id: string): Promise<boolean> {
  const task = tasks.value.find((t) => t.id === id)
  if (!task || task.kind !== 'part' || !task.part || task.status !== 'done' || !task.imageId) return false
  if (!task.attachPending) return true
  if (!belongsToCurrentSave(task)) return false
  if (Date.now() - (task.finishedAt || task.startedAt) > ATTACH_TTL) return false
  const attached = await attachPartImage(task.target, task.part, task.imageId, {
    styleKey: task.styleKey,
  })
  if (attached) task.attachPending = false
  return attached
}

/** 补绑正文插图：任务结束时那条正文已经不在（换了存档），下次有机会再挂 */
export async function retryAttachSceneTask(id: string): Promise<boolean> {
  const task = tasks.value.find((t) => t.id === id)
  if (!task || task.kind !== 'scene' || task.status !== 'done' || !task.imageId) return false
  if (!task.attachPending) return true
  if (task.narrativeIndex === undefined) return false
  if (!belongsToCurrentSave(task)) return false
  if (Date.now() - (task.finishedAt || task.startedAt) > ATTACH_TTL) return false
  const attached = await attachSceneImage(task.narrativeIndex, task.imageId)
  if (attached) task.attachPending = false
  return attached
}

function trimHistory(): void {
  const overflow = tasks.value.length - MAX_TASKS
  if (overflow <= 0) return
  // 先丢已经关掉提示的，再丢没弹过的；正在跑的、以及还没挂回角色的都保留
  const closed = tasks.value.filter((t) => t.status !== 'running' && t.acknowledged && !t.attachPending)
  const pending = tasks.value.filter((t) => t.status !== 'running' && !t.acknowledged && !t.attachPending)
  for (const task of [...closed, ...pending].slice(0, overflow)) {
    const index = tasks.value.findIndex((t) => t.id === task.id)
    if (index >= 0) tasks.value.splice(index, 1)
  }
}

/**
 * 启动一次肖像生成。
 * 同一角色已经在跑时直接复用同一个请求，避免连点烧两张图。
 */
export function startPortraitTask(
  target: PortraitTarget,
  displayName: string,
  options: StartPortraitOptions = {},
): { task: ImageTask; promise: Promise<LibraryImage> } {
  const key = portraitTargetKey(target)
  const active = tasks.value.find((t) => t.targetKey === key && t.status === 'running')
  if (active) {
    const pending = inFlight.get(active.id)
    if (pending) return { task: active, promise: pending }
  }

  const styleKey = options.style || loadPortraitTemplates().active
  serial += 1
  tasks.value.push({
    id: `img_${Date.now()}_${serial}`,
    kind: 'portrait',
    targetKey: key,
    saveId: currentSaveId(),
    target,
    displayName: displayName || '角色',
    styleKey,
    styleLabel: styleLabelOf(styleKey),
    status: 'running',
    startedAt: Date.now(),
    acknowledged: false,
  })

  // push 之后必须从数组里取回响应式代理：直接改 push 进去的原始对象不会触发界面更新
  const live = tasks.value[tasks.value.length - 1]
  trimHistory()

  // 放进微任务：让函数体在 inFlight.set 之后才开始跑。
  // 否则 prepare 同步抛错时 finally 的 delete 是空操作，随后又塞进一个永不删除的 rejected promise。
  const promise = Promise.resolve().then(async () => {
    try {
      const prepared = preparePortraitRequest(target, options)
      live.styleKey = prepared.styleKey
      live.styleLabel = styleLabelOf(prepared.styleKey)
      if (prepared.characterName) live.displayName = prepared.characterName

      const record = await renderPortraitImage(prepared)
      live.imageId = record.id
      live.dataUrl = record.dataUrl
      // 图已经进库了，回绑失败只是「没挂上」，不算生成失败
      // 生成期间换了存档就不回挂，留着任务等玩家切回来再补
      live.attachPending = !belongsToCurrentSave(live) || !(await attachPortraitRecord(target, record.id))
      live.status = 'done'
      live.finishedAt = Date.now()
      return record
    } catch (error) {
      live.status = 'error'
      live.error = error instanceof Error ? error.message : String(error)
      live.finishedAt = Date.now()
      throw error
    } finally {
      inFlight.delete(live.id)
    }
  })

  inFlight.set(live.id, promise)
  return { task: live, promise }
}

/**
 * 启动一次部位生成。
 * 同一个角色 + 同一个部位已经在跑时复用请求，避免连点烧两张图。
 */
export function startPartPortraitTask(
  target: PortraitTarget,
  displayName: string,
  part: IntimatePartKey,
  options: StartPortraitOptions = {},
): { task: ImageTask; promise: Promise<LibraryImage> } {
  const key = partTargetKey(target, part)
  const active = tasks.value.find((t) => t.targetKey === key && t.status === 'running')
  if (active) {
    const pending = inFlight.get(active.id)
    if (pending) return { task: active, promise: pending }
  }

  const styleKey = options.style || loadPortraitTemplates().active
  serial += 1
  tasks.value.push({
    id: `img_${Date.now()}_${serial}`,
    kind: 'part',
    part,
    targetKey: key,
    saveId: currentSaveId(),
    target,
    displayName: displayName || '角色',
    styleKey,
    styleLabel: styleLabelOf(styleKey),
    status: 'running',
    startedAt: Date.now(),
    acknowledged: false,
  })

  const live = tasks.value[tasks.value.length - 1]
  trimHistory()

  // 放进微任务：让函数体在 inFlight.set 之后才开始跑。
  // 否则 prepare 同步抛错时 finally 的 delete 是空操作，随后又塞进一个永不删除的 rejected promise。
  const promise = Promise.resolve().then(async () => {
    try {
      const prepared = preparePartPortraitRequest(target, part, options)
      live.styleKey = prepared.styleKey
      live.styleLabel = styleLabelOf(prepared.styleKey)
      if (prepared.characterName) live.displayName = prepared.characterName

      const record = await renderPartImage(prepared)
      live.imageId = record.id
      live.dataUrl = record.dataUrl
      live.attachPending = !belongsToCurrentSave(live) || !(await attachPartImage(target, part, record.id, {
        styleKey: prepared.styleKey,
      }))
      live.status = 'done'
      live.finishedAt = Date.now()
      return record
    } catch (error) {
      live.status = 'error'
      live.error = error instanceof Error ? error.message : String(error)
      live.finishedAt = Date.now()
      throw error
    } finally {
      inFlight.delete(live.id)
    }
  })

  inFlight.set(live.id, promise)
  return { task: live, promise }
}

/**
 * 启动一次正文插图生成。
 *
 * 和肖像一样是 fire-and-forget：正文先落库、玩家继续操作，图好了右下角提示。
 * 默认关闭（每回合都要花钱），所以这里先问功能开关；返回 null 表示本次跳过。
 */
export function startSceneImageTask(
  narrativeIndex: number,
  narrativeText: string,
  options: { style?: PortraitStyleKey } = {},
): { task: ImageTask; promise: Promise<LibraryImage> } | null {
  if (!useAPIManagementStore().isFunctionEnabled('image_scene')) return null

  const key = sceneTargetKey(narrativeIndex)
  const active = tasks.value.find((t) => t.targetKey === key && t.status === 'running')
  if (active) {
    const pending = inFlight.get(active.id)
    if (pending) return { task: active, promise: pending }
  }

  const styleKey = options.style || loadPortraitTemplates().active
  serial += 1
  tasks.value.push({
    id: `img_${Date.now()}_${serial}`,
    kind: 'scene',
    narrativeIndex,
    targetKey: key,
    saveId: currentSaveId(),
    target: PLAYER_TARGET,
    displayName: `第 ${narrativeIndex + 1} 回合插图`,
    styleKey,
    styleLabel: styleLabelOf(styleKey),
    status: 'running',
    startedAt: Date.now(),
    acknowledged: false,
  })

  const live = tasks.value[tasks.value.length - 1]
  trimHistory()

  // 放进微任务：让函数体在 inFlight.set 之后才开始跑。
  // 否则 prepare 同步抛错时 finally 的 delete 是空操作，随后又塞进一个永不删除的 rejected promise。
  const promise = Promise.resolve().then(async () => {
    try {
      const prepared = prepareSceneRequest({ narrative: narrativeText, narrativeIndex, styleKey: options.style })
      live.styleKey = prepared.styleKey
      live.styleLabel = styleLabelOf(prepared.styleKey)
      if (prepared.characterName) live.displayName = `第 ${narrativeIndex + 1} 回合 · ${prepared.characterName}`

      const record = await renderSceneImage(prepared)
      live.imageId = record.id
      live.dataUrl = record.dataUrl
      live.attachPending = !belongsToCurrentSave(live) || !(await attachSceneImage(narrativeIndex, record.id))
      live.status = 'done'
      live.finishedAt = Date.now()
      return record
    } catch (error) {
      live.status = 'error'
      live.error = error instanceof Error ? error.message : String(error)
      live.finishedAt = Date.now()
      throw error
    } finally {
      inFlight.delete(live.id)
    }
  })

  inFlight.set(live.id, promise)
  // 后台任务没人 await，失败必须就地消化，否则浏览器报未捕获的 Promise rejection
  void promise.catch(() => {})
  return { task: live, promise }
}
