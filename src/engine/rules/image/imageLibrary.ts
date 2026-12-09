/**
 * 全局图像库 - 独立于存档的图片仓库（IndexedDB）
 *
 * 用途：保存所有存档生成过的全部人物肖像，无论采用还是废弃都留档。
 * 图片本体不塞进存档 JSON，角色数据里只存图片 id 引用。
 *
 * 数据库：huanjie_image_library v1，store：images（keyPath id，索引 createdAt）
 */

/** 图片类别：只保留肖像 / 正文两类（历史隐私图并入正文） */
export type ImageKind = 'portrait' | 'scene'

export const IMAGE_KIND_LABEL: Record<ImageKind, string> = {
  portrait: '肖像',
  scene: '正文',
}

export interface LibraryImage {
  id: string
  /** base64 data URL，图片本体 */
  dataUrl: string
  /** 生成时使用的完整提示词（便于复现与辨别） */
  prompt: string
  /** 使用的子画风（仙侠 / 古代 / 现代） */
  style?: string
  size: string
  status: 'done' | 'failed'
  createdAt: number
  /** 肖像所属角色名 */
  characterName?: string
  /** 生成 / 导入 / 从图库复用 */
  source: 'generated' | 'imported' | 'library'
  /** 该图是否已被角色采用 */
  adopted?: boolean
  /**
   * 图片类别：肖像 / 正文插图。
   * 老数据里可能出现已废弃的 'private'，读取时统一归到正文并回写（见 normalizeLibraryImageKind）。
   */
  kind?: ImageKind | 'private'
}

/**
 * 老数据兜底：kind 缺失时从提示词特征猜类别。
 *
 * 提示词强特征：
 *   正文 —— scenery / wide shot / environment，或「正文插图 / 场景」；
 *           旧隐私图的 close-up / no head / 部位词 / 「私密 / 特写」也归入正文
 *   其余 —— 肖像（导入图标注「本地上传」也归这里）
 */
export function inferImageKind(image: Pick<LibraryImage, 'kind' | 'prompt'>): ImageKind {
  if (image.kind === 'portrait' || image.kind === 'scene') return image.kind
  // 已废弃的 private 标记：历史隐私图统一并入正文
  if (image.kind === 'private') return 'scene'
  const prompt = String(image.prompt || '')
  // 旧隐私提示词的强组合：close-up + no head，或直接出现部位词 / 中文「私密 / 特写」
  if (/\bscenery\b|\bwide shot\b|\benvironment\b|正文插图|场景插图|场景图|(\bclose-up\b[\s\S]*\bno head\b)|(\bno head\b[\s\S]*\bclose-up\b)|\bpussy\b|\bpenis\b|\banus\b|私密|隐私|特写/i.test(prompt)) return 'scene'
  return 'portrait'
}

/** 把旧记录里的 private 类别归一成正文，返回是否需要回写 */
export function normalizeLibraryImageKind(image: LibraryImage): { image: LibraryImage; changed: boolean } {
  const kind = inferImageKind(image)
  if (image.kind === kind) return { image, changed: false }
  return { image: { ...image, kind }, changed: true }
}

const DB_NAME = 'huanjie_image_library'
const DB_VERSION = 1
const STORE = 'images'

let dbPromise: Promise<IDBDatabase> | null = null

function openLibrary(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' })
        store.createIndex('createdAt', 'createdAt', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      // 不要缓存失败的 promise：否则一次打开失败（隐私模式、磁盘满、IDB 被拒）
      // 之后整场会话都拿不到图像库，只能刷新页面。
      dbPromise = null
      reject(request.error)
    }
  })
  return dbPromise
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openLibrary().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode)
        const request = run(transaction.objectStore(STORE))
        let result!: T
        request.onsuccess = () => {
          result = request.result
        }
        request.onerror = () => reject(request.error)
        // request 成功只代表语句执行完，事务提交失败（配额、连接被关）仍要算失败
        transaction.oncomplete = () => resolve(result)
        transaction.onabort = () => reject(transaction.error || request.error)
        transaction.onerror = () => reject(transaction.error || request.error)
      }),
  )
}

/** 列出全部图片，按时间倒序（最新在前）；旧隐私图顺手归一成正文并回写 */
export async function listLibraryImages(): Promise<LibraryImage[]> {
  const all = await tx<LibraryImage[]>('readonly', (store) => store.getAll() as IDBRequest<LibraryImage[]>)
  const rows = Array.isArray(all) ? all : []
  const normalized = rows.map((row) => normalizeLibraryImageKind(row))
  const changed = normalized.filter((entry) => entry.changed).map((entry) => entry.image)
  if (changed.length) {
    // 迁移失败不能挡住整个图像库；下次打开会重试
    await Promise.all(changed.map((row) => addLibraryImage(row).catch(() => undefined)))
  }
  return normalized.map((entry) => entry.image).sort((a, b) => b.createdAt - a.createdAt)
}

export async function getLibraryImage(id: string): Promise<LibraryImage | undefined> {
  if (!id) return undefined
  try {
    const row = await tx<LibraryImage | undefined>('readonly', (store) => store.get(id) as IDBRequest<LibraryImage | undefined>)
    if (!row) return undefined
    const normalized = normalizeLibraryImageKind(row)
    if (normalized.changed) await addLibraryImage(normalized.image).catch(() => undefined)
    return normalized.image
  } catch {
    return undefined
  }
}

export async function addLibraryImage(image: LibraryImage): Promise<void> {
  await tx('readwrite', (store) => store.put(image))
}

export async function removeLibraryImage(id: string): Promise<void> {
  await tx('readwrite', (store) => store.delete(id))
}

export async function clearLibraryImages(): Promise<void> {
  await tx('readwrite', (store) => store.clear())
}

/** 生成新图片 id */
export function newImageId(): string {
  return `portrait_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}
