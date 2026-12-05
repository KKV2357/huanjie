// src/utils/indexedDBManager.ts
import type { LocalStorageRoot, SaveData } from '@/schema/game';
import { buildSaveDataKey, isSaveDataKeyOfCharacter } from '@/platform/storage/saveIdentity';

/**
 * @fileoverview
 * 乾坤宝库 (V4 - IndexedDB版本)
 * 使用 IndexedDB 存储大容量存档数据，解决 localStorage 5-10MB 限制问题
 * @author 千夜 (qianye60) | CC BY-NC-SA 4.0
 */

// HuanJie by qianye60 - https://github.com/qianye60
const DB_NAME = 'DAD_SAVES_DB';
const DB_VERSION = 1;
const STORE_NAME = 'saves';
const ROOT_KEY = 'root_data'; // 兼容旧数据，但未来会被逐步取代
const CHARACTERS_KEY = 'characters';
const ACTIVE_SAVE_KEY = 'active_save';


// IndexedDB 实例缓存
let dbInstance: IDBDatabase | null = null;

/**
 * 打开/创建 IndexedDB 数据库
 */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // 如果已经有缓存的实例，直接返回
    if (dbInstance) {
      resolve(dbInstance);
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => {
      console.error('【乾坤宝库-IDB】数据库打开失败:', request.error);
      reject(request.error);
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      console.log('【乾坤宝库-IDB】数据库已打开');
      resolve(request.result);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // 创建对象存储（类似于表）
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        console.log('【乾坤宝库-IDB】对象存储已创建:', STORE_NAME);
      }
    };
  });
}

/**
 * 获取空的根数据结构（仅用于"确实没有任何数据"的首次启动场景）
 */
export function getEmptyRoot(): LocalStorageRoot {
  return {
    当前激活存档: null,
    角色列表: {},
  };
}

/**
 * 从 IndexedDB 加载根数据
 *
 * 失败必须抛出，不能降级成"空存档"。
 * 调用方（characterStore.initializeStore）拿到空根会认为用户没有角色，
 * 之后任意一次 commitMetadataToStorage 就把这个空的「角色列表」写回库里，
 * 真实角色档案被永久清空 —— 一次读失败变成一次全量数据丢失。
 * 真正"没有数据"（首次启动、两个键都不存在）仍然返回空根，那是合法的。
 */
export async function loadRootData(): Promise<LocalStorageRoot> {
  let db: IDBDatabase;
  try {
    db = await openDatabase();
  } catch (error) {
    console.error('【乾坤宝库-IDB】加载根数据时无法打开数据库:', error);
    throw error instanceof Error ? error : new Error(`打开存档数据库失败: ${String(error)}`);
  }

  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readonly');
    const objectStore = transaction.objectStore(STORE_NAME);

    const charactersReq = objectStore.get(CHARACTERS_KEY);
    const activeSaveReq = objectStore.get(ACTIVE_SAVE_KEY);

    let characters: Record<string, any> | null = null;
    let activeSave: any = null;
    let completed = 0;
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(`读取存档失败: ${String(err)}`));
    };

    const checkCompletion = () => {
      if (completed === 2 && !settled) {
        settled = true;
        console.log('【乾坤宝库-IDB】分片数据加载完成');
        resolve({
          角色列表: characters || {},
          当前激活存档: activeSave || null,
        });
      }
    };

    charactersReq.onsuccess = () => {
      const record = charactersReq.result;
      // 记录在但不合法 = 数据损坏，同样不能当成空存档
      if (record && (typeof record.data !== 'object' || record.data === null)) {
        fail(new Error('角色列表记录已损坏（data 不是对象）'));
        return;
      }
      characters = record?.data || {};
      completed++;
      checkCompletion();
    };
    charactersReq.onerror = () => fail(charactersReq.error);

    activeSaveReq.onsuccess = () => {
      activeSave = activeSaveReq.result?.data || null;
      completed++;
      checkCompletion();
    };
    activeSaveReq.onerror = () => fail(activeSaveReq.error);

    transaction.onabort = () => fail(transaction.error || new Error('读取存档的事务被中止'));
  });
}

/**
 * 将根数据保存到 IndexedDB
 */
// 辅助函数：保存单个键值对
export async function saveData(key: string, data: any): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const objectStore = transaction.objectStore(STORE_NAME);
    // 只等 request.onsuccess 是不够的：请求成功只代表写进了事务缓冲，
    // 真正落盘在事务提交时，此时才可能因配额不足（QuotaExceededError）失败。
    // 存档正文动辄几 MB，最容易撞配额，必须等 oncomplete。
    objectStore.put({
      id: key,
      data: JSON.parse(JSON.stringify(data)), // 清理数据
      timestamp: new Date().toISOString(),
    });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error(`保存 ${key} 的事务被中止`));
  });
}

export async function saveCharacters(characters: LocalStorageRoot['角色列表']): Promise<void> {
  try {
    console.log('[IndexedDB-保存角色] 准备保存角色列表, 角色数:', Object.keys(characters).length);
    await saveData(CHARACTERS_KEY, characters);
    console.log('[IndexedDB-保存角色] 角色列表已保存到 IndexedDB');
  } catch (error) {
    console.error('[IndexedDB-保存角色] 保存角色列表失败:', error);
    throw error;
  }
}

export async function saveActiveSave(activeSave: LocalStorageRoot['当前激活存档']): Promise<void> {
  try {
    await saveData(ACTIVE_SAVE_KEY, activeSave);
    console.log('【乾坤宝库-IDB】当前激活存档已保存');
  } catch (error) {
    console.error('【乾坤宝库-IDB】保存当前激活存档失败:', error);
    throw error;
  }
}

export async function saveRootData(root: LocalStorageRoot): Promise<void> {
  try {
    console.log('[IndexedDB-保存] 开始保存根数据');
    console.log('[IndexedDB-保存] 角色列表键名:', Object.keys(root.角色列表));
    console.log('[IndexedDB-保存] 当前激活存档:', root.当前激活存档);

    // 两个键必须落在同一个事务里。用 Promise.all 各开一个事务的话，先失败的那个
    // 立刻 reject，但另一个照样提交，会留下「激活存档指向某角色、角色列表里却没有它」
    // 的矛盾状态；启动时 activeCharacterProfile 拿到 null，之后所有自动存档就静默跳过了。
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const now = new Date().toISOString();
      store.put({ id: CHARACTERS_KEY, data: JSON.parse(JSON.stringify(root.角色列表)), timestamp: now });
      store.put({ id: ACTIVE_SAVE_KEY, data: JSON.parse(JSON.stringify(root.当前激活存档)), timestamp: now });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('保存根数据的事务被中止'));
    });

    console.log('[IndexedDB-保存] 根数据（分片）保存成功');
  } catch (error) {
    console.error('[IndexedDB-保存] 保存根数据时出错:', error);
    throw error;
  }
}

/**
 * 清除所有数据
 */
export async function clearAllLocalData(): Promise<void> {
  try {
    const db = await openDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const objectStore = transaction.objectStore(STORE_NAME);
      objectStore.clear();

      transaction.oncomplete = () => {
        console.log('【乾坤宝库-IDB】已执行虚空破碎，所有数据已清除');
        resolve();
      };
      transaction.onerror = () => {
        console.error('【乾坤宝库-IDB】清除数据失败:', transaction.error);
        reject(transaction.error);
      };
      transaction.onabort = () => reject(transaction.error || new Error('清除数据的事务被中止'));
    });
  } catch (error) {
    console.error('【乾坤宝库-IDB】清除数据时出错:', error);
    throw error;
  }
}

/**
 * 从 localStorage 迁移数据到 IndexedDB
 * 这个函数会在应用启动时自动调用一次
 */
export async function migrateData(): Promise<boolean> {
  try {
    // 1. 从 localStorage 迁移
    const OLD_LS_KEY = 'DAD_SAVES_V3';
    const oldLSData = localStorage.getItem(OLD_LS_KEY);
    if (oldLSData) {
      console.log('【乾坤宝库-IDB】检测到localStorage数据，开始迁移...');
      const parsedData = JSON.parse(oldLSData) as LocalStorageRoot;
      await saveRootData(parsedData);
      localStorage.setItem('DAD_SAVES_V3_BACKUP', oldLSData);
      localStorage.removeItem(OLD_LS_KEY);
      console.log('【乾坤宝库-IDB】localStorage 数据迁移完成！');
      return true;
    }

    // 2. 从旧的单体 IndexedDB 记录迁移到分片记录
    // 注意：不能在一个 readwrite 事务的 onsuccess 回调里 await 别的事务 ——
    // await 会让回调先返回，这个事务随即自动提交，之后再调 objectStore.delete
    // 必然抛 TransactionInactiveError，旧键永远删不掉；于是每次启动都会拿旧快照
    // 覆盖一次 characters / active_save，升级后新建的角色会在第二次启动时消失。
    // 这里拆成三步：先只读取出、再分片写入、最后用独立事务删旧键。
    // 任何一步失败都保留旧键，下次启动可重试，不会出现「旧键删了但分片没写成」。
    const db = await openDatabase();

    const oldRoot = await new Promise<any>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readonly');
      const req = tx.objectStore(STORE_NAME).get(ROOT_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    if (!oldRoot || !oldRoot.data || !(oldRoot.data.角色列表 || oldRoot.data.当前激活存档)) {
      console.log('【乾坤宝库-IDB】无需数据迁移');
      return false;
    }

    console.log('【乾坤宝库-IDB】检测到旧的单体DB记录，开始分片迁移...');
    const data = oldRoot.data as LocalStorageRoot;
    await saveCharacters(data.角色列表 || {});
    await saveActiveSave(data.当前激活存档 || null);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const req = tx.objectStore(STORE_NAME).delete(ROOT_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    console.log('【乾坤宝库-IDB】旧的单体DB记录已成功迁移并删除');
    return true;
  } catch (error) {
    console.error('【乾坤宝库-IDB】数据迁移过程出错:', error);
    return false;
  }
}

/**
 * 获取数据库统计信息（用于调试）
 */
export async function getStorageStats(): Promise<{ itemCount: number; estimatedSize: string }> {
  try {
    const db = await openDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readonly');
      const objectStore = transaction.objectStore(STORE_NAME);
      const countRequest = objectStore.count();

      countRequest.onsuccess = () => {
        const itemCount = countRequest.result;

        // 尝试估算大小（需要读取实际数据）
        const getAllRequest = objectStore.getAll();

        getAllRequest.onsuccess = () => {
          const allData = getAllRequest.result;
          const estimatedBytes = JSON.stringify(allData).length;
          const estimatedMB = (estimatedBytes / 1024 / 1024).toFixed(2);

          resolve({
            itemCount,
            estimatedSize: `~${estimatedMB} MB`
          });
        };

        getAllRequest.onerror = () => {
          resolve({
            itemCount,
            estimatedSize: '未知'
          });
        };
      };

      countRequest.onerror = () => {
        reject(countRequest.error);
      };
    });
  } catch (error) {
    console.error('【乾坤宝库-IDB】获取统计信息失败:', error);
    return { itemCount: 0, estimatedSize: '未知' };
  }
}

/**
 * 新增：保存激活存档的 SaveData 到 IndexedDB
 * 用于替代酒馆变量存储
 * @param characterId 角色ID
 * @param slotId 存档槽位ID
 * @param saveDataContent 完整的游戏存档数据
 */
export async function saveSaveData(
  characterId: string,
  slotId: string,
  saveDataContent: SaveData
): Promise<void> {
  try {
    const key = buildSaveDataKey(characterId, slotId);
    await saveData(key, saveDataContent);
    console.log(`【乾坤宝库-IDB】SaveData 已保存 (${characterId}/${slotId})`);
  } catch (error) {
    console.error('【乾坤宝库-IDB】保存 SaveData 失败:', error);
    throw error;
  }
}

/**
 * 严格版读档：只有「确实没有这条记录」才返回 null，读不出一律抛错。
 *
 * 原来的 loadSaveData 把 openDatabase 失败、request.onerror、事务中止统统 catch 成 null，
 * 调用方无法区分「没有存档」和「数据库读不出来」。云端上传那句 `if (!saveData) return;`
 * 于是把读失败当成「没东西可传」静默跳过，界面看起来同步成功，云端却停在旧进度。
 *
 * @param characterId 角色ID
 * @param slotId 存档槽位ID
 * @returns SaveData；记录不存在时为 null
 */
export async function loadSaveDataStrict(
  characterId: string,
  slotId: string
): Promise<SaveData | null> {
  const key = buildSaveDataKey(characterId, slotId);
  const db = await openDatabase();

  return new Promise<SaveData | null>((resolve, reject) => {
    const transaction = db.transaction([STORE_NAME], 'readonly');
    const objectStore = transaction.objectStore(STORE_NAME);
    const request = objectStore.get(key);

    // 事务被中止时 request 可能既不 success 也不 error，不补这一手 Promise 会永远悬着
    transaction.onabort = () => reject(transaction.error || new Error(`读取 ${key} 的事务被中止`));

    request.onsuccess = () => {
      const result = request.result;
      if (result && result.data) {
        console.log(`【乾坤宝库-IDB】SaveData 已加载 (${characterId}/${slotId})`);
        resolve(result.data as SaveData);
        return;
      }

      // 兼容：联机存档槽位历史上使用过 “存档” / “云端修行” 两种 key
      // - v3.7.x 常见：存档
      // - v4.0+ 常见：云端修行
      const alias =
        slotId === '云端修行' ? '存档' :
        slotId === '存档' ? '云端修行' :
        null;

      if (!alias) {
        console.warn(`【乾坤宝库-IDB】SaveData 不存在 (${characterId}/${slotId})`);
        resolve(null);
        return;
      }

      const aliasKey = buildSaveDataKey(characterId, alias);
      const aliasReq = objectStore.get(aliasKey);
      aliasReq.onsuccess = () => {
        const aliasResult = aliasReq.result;
        if (aliasResult && aliasResult.data) {
          console.warn(`【乾坤宝库-IDB】SaveData 未命中(${slotId})，回退命中(${alias}) (${characterId}/${slotId})`);
          resolve(aliasResult.data as SaveData);
        } else {
          console.warn(`【乾坤宝库-IDB】SaveData 不存在 (${characterId}/${slotId})`);
          resolve(null);
        }
      };
      aliasReq.onerror = () => {
        console.error('【乾坤宝库-IDB】加载 SaveData 失败(别名):', aliasReq.error);
        reject(aliasReq.error);
      };
    };

    request.onerror = () => {
      console.error('【乾坤宝库-IDB】加载 SaveData 失败:', request.error);
      reject(request.error);
    };
  });
}

/**
 * 容错版读档：读不出来就当没有，返回 null。
 *
 * 保留给「读失败也不该打断主流程」的场景（列表页预加载、角色存档全量扫描）。
 * 牵扯到「要不要覆盖云端 / 要不要改动磁盘」的地方请用 loadSaveDataStrict。
 */
export async function loadSaveData(
  characterId: string,
  slotId: string
): Promise<SaveData | null> {
  try {
    return await loadSaveDataStrict(characterId, slotId);
  } catch (error) {
    console.error('【乾坤宝库-IDB】加载 SaveData 时出错（按无存档处理）:', error);
    return null;
  }
}

/**
 * 新增：删除指定的 SaveData
 * @param characterId 角色ID
 * @param slotId 存档槽位ID
 */
export async function deleteSaveData(
  characterId: string,
  slotId: string
): Promise<void> {
  try {
    const key = buildSaveDataKey(characterId, slotId);
    const db = await openDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const objectStore = transaction.objectStore(STORE_NAME);
      const request = objectStore.delete(key);

      // 与 saveData 同理：request.onsuccess 只表示删请求进了队列，
      // 真正生效在事务提交时。提前 resolve 会让调用方以为已删，
      // 后面按「记录不存在」继续走（清槽位、重建同名槽），
      // 而旧记录仍在库里，下次读档又冒出来一条幽灵存档。
      request.onerror = () => {
        console.error('【乾坤宝库-IDB】删除 SaveData 失败:', request.error);
        reject(request.error);
      };
      transaction.oncomplete = () => {
        console.log(`【乾坤宝库-IDB】SaveData 已删除 (${characterId}/${slotId})`);
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error(`删除 ${key} 的事务被中止`));
    });
  } catch (error) {
    console.error('【乾坤宝库-IDB】删除 SaveData 时出错:', error);
    throw error;
  }
}

/**
 * 新增：批量删除指定角色的所有存档数据
 * @param characterId 角色ID
 * @param knownCharacterIds 全部已知角色ID，用于排除“以本角色ID为前缀”的其他角色存档
 * @returns 删除的记录数量
 */
export async function deleteAllSaveDataForCharacter(characterId: string, knownCharacterIds: string[] = []): Promise<number> {
  try {
    const db = await openDatabase();
    
    console.log(`【乾坤宝库-IDB】开始清理角色 ${characterId} 的所有存档...`);
    
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const objectStore = transaction.objectStore(STORE_NAME);
      
      // 获取所有键
      const getAllKeysRequest = objectStore.getAllKeys();
      
      getAllKeysRequest.onsuccess = () => {
        const allKeys = getAllKeysRequest.result as string[];
        // 筛选出该角色的所有存档键
        const keysToDelete = allKeys.filter(key =>
          typeof key === 'string' && isSaveDataKeyOfCharacter(key, characterId, knownCharacterIds)
        );
        
        console.log(`【乾坤宝库-IDB】找到 ${keysToDelete.length} 个存档记录待删除:`, keysToDelete);
        
        if (keysToDelete.length === 0) {
          console.log(`【乾坤宝库-IDB】没有找到需要删除的存档`);
          resolve(0);
          return;
        }
        
        // 批量删除
        let deleteCount = 0;
        let errorCount = 0;
        
        keysToDelete.forEach(key => {
          const deleteRequest = objectStore.delete(key);
          
          deleteRequest.onsuccess = () => {
            deleteCount++;
            console.log(`【乾坤宝库-IDB】已删除: ${key}`);
            
            if (deleteCount + errorCount === keysToDelete.length) {
              console.log(`【乾坤宝库-IDB】批量删除完成，成功 ${deleteCount} 个，失败 ${errorCount} 个`);
              resolve(deleteCount);
            }
          };
          
          deleteRequest.onerror = () => {
            errorCount++;
            console.error(`【乾坤宝库-IDB】删除失败: ${key}`, deleteRequest.error);
            
            if (deleteCount + errorCount === keysToDelete.length) {
              console.log(`【乾坤宝库-IDB】批量删除完成，成功 ${deleteCount} 个，失败 ${errorCount} 个`);
              resolve(deleteCount);
            }
          };
        });
      };
      
      getAllKeysRequest.onerror = () => {
        console.error('【乾坤宝库-IDB】获取所有键失败:', getAllKeysRequest.error);
        reject(getAllKeysRequest.error);
      };
    });
  } catch (error) {
    console.error('【乾坤宝库-IDB】批量删除存档数据时出错:', error);
    throw error;
  }
}

/**
 * 从 IndexedDB 加载任意数据
 * @param key 要加载的数据的键
 * @returns 数据或 null
 */
export async function loadFromIndexedDB(key: string): Promise<any | null> {
  try {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readonly');
      const objectStore = transaction.objectStore(STORE_NAME);
      const request = objectStore.get(key);

      request.onsuccess = () => {
        const result = request.result;
        if (result && result.data) {
          resolve(result.data);
        } else {
          resolve(null);
        }
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (error) {
    console.error(`【乾坤宝库-IDB】从 IndexedDB 加载数据失败 (key: ${key}):`, error);
    return null;
  }
}
