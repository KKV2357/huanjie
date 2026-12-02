/**
 * 整包备份 / 迁移服务
 *
 * 目标：把「桌面端能玩到什么」完整搬到手机端，导入后一模一样的进度与配置。
 *
 * 打包内容（zip）—— 只搬存档与肖像图，其余一概不带：
 *   manifest.json     版本、导出时间、条目数
 *   saves.json        存档本体（IndexedDB DAD_SAVES_DB / saves 全量记录）
 *   images.json       肖像图元数据
 *   images/<id>.<ext> 肖像图二进制
 *
 * 说明：
 * - 图库本体不进 JSON，避免 base64 把 zip 撑大一倍，改为独立二进制文件 + 元数据引用
 * - 世界书、预设、世界地图、提示词与各项设置不参与迁移，换机后按各自方式单独处理
 * - 导入后需要重新载入页面，让各 store 重新从存储读取
 */
import JSZip from 'jszip'
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

const SAVES_DB = 'DAD_SAVES_DB'
const SAVES_STORE = 'saves'
const IMAGE_DB = 'huanjie_image_library'
const IMAGE_STORE = 'images'

export const BACKUP_FORMAT = 1
export const BACKUP_APP = 'huanjie'

export interface BackupManifest {
  app: string
  format: number
  exportedAt: string
  /** 导出端的形态，便于排查 */
  platform: string
  counts: {
    saves: number
    images: number
  }
  /** 存档摘要，仅用于导入前给用户看 */
  savesSummary: Array<{ id: string; 存档名?: string; 角色名字?: string; 最后保存时间?: string }>
}

interface ImageMeta {
  id: string
  file: string
  prompt: string
  style?: string
  size: string
  status: string
  createdAt: number
  characterName?: string
  source: string
  adopted?: boolean
}

/** 打开已存在的库；库不存在时返回 null，不主动建库 */
function openExistingDB(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let settled = false
    const req = indexedDB.open(name)
    const finish = (db: IDBDatabase | null) => {
      if (settled) return
      settled = true
      resolve(db)
    }
    req.onsuccess = () => {
      const db = req.result
      // 只读用途，用完即关，避免占住版本升级
      finish(db)
    }
    req.onerror = () => finish(null)
    req.onblocked = () => finish(null)
    // 不要在导出时触发建库：upgradeneeded 说明库里没东西
    req.onupgradeneeded = () => {
      try {
        req.transaction?.abort()
      } catch {
        /* 忽略 */
      }
      finish(null)
    }
  })
}

function readAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(store)) {
      resolve([])
      return
    }
    try {
      const request = db.transaction(store, 'readonly').objectStore(store).getAll()
      request.onsuccess = () => resolve((request.result as T[]) || [])
      request.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

async function readDBRecords<T>(name: string, store: string): Promise<T[]> {
  const db = await openExistingDB(name)
  if (!db) return []
  try {
    return await readAll<T>(db, store)
  } finally {
    db.close()
  }
}

/** 覆盖式写回：先清空再写入，保证与备份完全一致 */
async function replaceDBRecords(name: string, store: string, records: any[]): Promise<number> {
  if (!records.length) return 0
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onupgradeneeded = () => {
      const database = req.result
      if (!database.objectStoreNames.contains(store)) {
        database.createObjectStore(store, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    if (!db.objectStoreNames.contains(store)) return 0
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite')
      const objectStore = transaction.objectStore(store)
      objectStore.clear()
      for (const record of records) objectStore.put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
    return records.length
  } finally {
    db.close()
  }
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; ext: string } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl || '')
  if (!match) return null
  const mime = match[1] || 'image/png'
  const isBase64 = Boolean(match[2])
  const payload = match[3] || ''
  const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
  try {
    if (!isBase64) {
      return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), ext }
    }
    const binary = atob(payload)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return { bytes, ext }
  } catch {
    return null
  }
}

function bytesToDataUrl(bytes: Uint8Array, ext: string): string {
  const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png'
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as any)
  }
  return `data:${mime};base64,${btoa(binary)}`
}

const pad = (n: number) => String(n).padStart(2, '0')

function stampName(): string {
  const d = new Date()
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
}

/** 判定运行在手机壳里还是桌面端，写进 manifest 便于排查 */
function detectPlatform(): string {
  const cap = (window as any).Capacitor
  if (cap?.getPlatform) {
    try {
      return `capacitor-${cap.getPlatform()}`
    } catch {
      return 'capacitor'
    }
  }
  return 'electron'
}

export interface ExportResult {
  blob: Blob
  fileName: string
  manifest: BackupManifest
}

/** 生成整包 zip */
export async function buildWorkspaceBackup(): Promise<ExportResult> {
  const zip = new JSZip()

  const saves = await readDBRecords<any>(SAVES_DB, SAVES_STORE)
  const images = await readDBRecords<any>(IMAGE_DB, IMAGE_STORE)

  zip.file('saves.json', JSON.stringify(saves, null, 2))

  const imageMeta: ImageMeta[] = []
  const imageFolder = zip.folder('images')
  for (const record of images) {
    const id = String(record?.id || '')
    const dataUrl = String(record?.dataUrl || '')
    if (!id || !dataUrl) continue
    const decoded = dataUrlToBytes(dataUrl)
    if (!decoded) continue
    const file = `images/${id}.${decoded.ext}`
    imageFolder?.file(`${id}.${decoded.ext}`, decoded.bytes)
    imageMeta.push({
      id,
      file,
      prompt: String(record.prompt || ''),
      style: record.style,
      size: String(record.size || ''),
      status: String(record.status || 'done'),
      createdAt: Number(record.createdAt) || Date.now(),
      characterName: record.characterName,
      source: String(record.source || 'generated'),
      adopted: record.adopted,
    })
  }
  zip.file('images.json', JSON.stringify(imageMeta, null, 2))

  const savesSummary = saves.map((item) => ({
    id: String(item?.id || ''),
    存档名: item?.data?.存档名,
    角色名字: item?.data?.角色名字,
    最后保存时间: item?.data?.最后保存时间,
  }))

  const manifest: BackupManifest = {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    platform: detectPlatform(),
    counts: {
      saves: saves.length,
      images: imageMeta.length,
    },
    savesSummary,
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })
  return { blob, fileName: `幻界-存档-${stampName()}.zip`, manifest }
}

export interface SaveFileResult {
  /** saved：已写盘；shared：已调用系统分享；canceled：用户取消；failed：失败 */
  mode: 'saved' | 'shared' | 'canceled' | 'failed'
  /** 落盘路径（桌面端才有） */
  path?: string
  error?: string
}

/**
 * 把 blob 存到用户能看到的地方。
 * 三个通道按环境依次尝试：
 *   1. Electron 主进程「另存为」对话框（app:// 下 <a download> 只会留 .tmp 残片）
 *   2. Capacitor Filesystem + 系统分享（手机端）
 *   3. 浏览器 <a download>（网页版兜底）
 */
export async function saveBlobToDevice(blob: Blob, fileName: string): Promise<SaveFileResult> {
  const bridge = (window as any).huanJieBridge
  if (bridge?.saveFile) {
    const base64 = await blobToBase64(blob)
    const result = await bridge.saveFile({ name: fileName, base64 })
    if (result?.ok) return { mode: 'saved', path: String(result.path || '') }
    if (result?.canceled) return { mode: 'canceled' }
    return { mode: 'failed', error: String(result?.error || '保存失败') }
  }

  if (Capacitor.isNativePlatform()) {
    const base64 = await blobToBase64(blob)
    try {
      // 写应用缓存目录：无需任何存储权限，Android 11+ 分区存储也不会拦
      const saved = await Filesystem.writeFile({
        path: fileName,
        data: base64,
        directory: Directory.Cache,
        recursive: true,
      })
      try {
        // 调起系统分享面板，用户可存到「文件/下载」或发给自己
        await Share.share({
          title: fileName,
          url: saved.uri,
          dialogTitle: '保存或发送',
        })
        return { mode: 'shared', path: String(saved.uri || '') }
      } catch {
        // 用户关掉分享面板，文件仍在缓存里
        return { mode: 'saved', path: String(saved.uri || '') }
      }
    } catch (err) {
      return { mode: 'failed', error: String((err as any)?.message || err) }
    }
  }

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return { mode: 'saved' }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export interface ImportResult {
  manifest: BackupManifest | null
  restored: { saves: number; images: number }
  warnings: string[]
}

/** 从 zip 还原（覆盖式：先清空再写入，保证与备份一致） */
export async function importWorkspaceBackup(file: Blob): Promise<ImportResult> {
  const warnings: string[] = []
  const zip = await JSZip.loadAsync(file)

  const manifestFile = zip.file('manifest.json')
  let manifest: BackupManifest | null = null
  if (manifestFile) {
    try {
      manifest = JSON.parse(await manifestFile.async('string'))
    } catch {
      warnings.push('manifest.json 解析失败，按兼容模式导入')
    }
  } else {
    warnings.push('压缩包缺少 manifest.json，按兼容模式导入')
  }
  if (manifest && manifest.app && manifest.app !== BACKUP_APP) {
    warnings.push(`备份来源为「${manifest.app}」，可能不兼容`)
  }

  const readJson = async <T>(name: string, fallback: T): Promise<T> => {
    const entry = zip.file(name)
    if (!entry) return fallback
    try {
      return JSON.parse(await entry.async('string')) as T
    } catch {
      warnings.push(`${name} 解析失败，已跳过`)
      return fallback
    }
  }

  const saves = await readJson<any[]>('saves.json', [])
  const imageMeta = await readJson<ImageMeta[]>('images.json', [])

  // 图片：从二进制还原成 dataUrl
  const images: any[] = []
  for (const meta of imageMeta) {
    const entry = zip.file(meta.file)
    if (!entry) {
      warnings.push(`图片缺失：${meta.file}`)
      continue
    }
    const bytes = await entry.async('uint8array')
    const ext = meta.file.split('.').pop() || 'png'
    images.push({
      id: meta.id,
      dataUrl: bytesToDataUrl(bytes, ext),
      prompt: meta.prompt,
      style: meta.style,
      size: meta.size,
      status: meta.status,
      createdAt: meta.createdAt,
      characterName: meta.characterName,
      source: meta.source,
      adopted: meta.adopted,
    })
  }

  const restored = {
    saves: await replaceDBRecords(SAVES_DB, SAVES_STORE, saves),
    images: await replaceDBRecords(IMAGE_DB, IMAGE_STORE, images),
  }

  return { manifest, restored, warnings }
}
