/**
 * 增强版动作队列系统
 * 支持装备/使用物品的直接操作和撤回恢复功能
 */


import { useGameStateStore } from '@/app/stores/gameStateStore';
import { useActionQueueStore } from '@/app/stores/actionQueueStore';
import type { Item, SaveData, CultivationTechniqueReference } from '@/schema/game';
import { toast } from '@/shared/utils/toast';
import { talismanEffectLine } from '@/engine/rules/technique/talisman';
import {
  EQUIP_SLOT_KEYS, normalizeEquipmentSlots, pickSlotFor,
} from '@/shared/constants/equipmentSlots';
// import { getTavernHelper } from '@/engine/ai/tavern'; // 已废弃：新架构中不再使用

export interface UndoAction {
  type: 'equip' | 'unequip' | 'use' | 'discard' | 'cultivate' | 'stop_cultivation';
  itemId: string;
  itemName: string;
  quantity?: number;
  // 撤回恢复数据
  restoreData?: {
    // 装备操作的恢复数据
    originalSlot?: string | null; // 原来在哪个装备槽位，null表示在背包
    replacedItem?: Item | null; // 被替换的装备
    replacedSlot?: string | null; // 被替换的装备原来在哪个槽（撤回时放回原位）
    // 使用/丢弃操作的恢复数据  
    originalQuantity?: number;
    // 功法修炼的恢复数据
    originalCultivationState?: {
      previousTechnique: CultivationTechniqueReference | null;
      wasInInventory: boolean;
    };
  };
  itemData?: Item;
}

export class EnhancedActionQueueManager {
  private static instance: EnhancedActionQueueManager | null = null;
  private undoActions: UndoAction[] = [];
  /** 当前内存里的撤回栈属于哪个存档（storageKey 口径），换档时据此整体替换 */
  private undoHistorySaveId = '';

  /**
   * [补审-5] 撤回历史必须按存档分开存。
   *
   * 原来所有人都共用一个 `dao_undo_actions`：换档后撤回，会把上一存档的整件物品
   * 写进新存档的背包（`undoUse` 直接按 itemId 塞回去）。这里按存档 ID 分键，
   * 并把旧键里的历史视为不可用（旧数据没有存档归属，宁可丢掉也不要写错档）。
   */
  private get storageKey(): string {
    let saveId = '';
    try {
      saveId = String((useGameStateStore().saveMeta as { 存档ID?: unknown } | undefined)?.存档ID ?? '');
    } catch {
      saveId = '';
    }
    return saveId ? `dao_undo_actions:${saveId}` : 'dao_undo_actions:anonymous';
  }

  constructor() {
    this.undoHistorySaveId = this.storageKey;
    this.loadUndoHistoryFromStorage();
  }

  /**
   * [补审-5] 换存档后，内存里的撤回记录属于上一个档。
   * 每次读写撤回栈前对一次存档身份：变了就整个换成本档的历史。
   */
  private syncUndoHistoryWithSave(): void {
    const key = this.storageKey;
    if (this.undoHistorySaveId === key) return;
    this.undoHistorySaveId = key;
    this.undoActions = [];
    this.loadUndoHistoryFromStorage();
  }
  
  static getInstance(): EnhancedActionQueueManager {
    if (!this.instance) {
      this.instance = new EnhancedActionQueueManager();
    }
    this.instance.syncUndoHistoryWithSave();
    return this.instance;
  }

  /**
   * 装备栏统一成 17 个具名槽（14 个身体部位 + 3 个法宝栏），槽里只存物品ID。
   * 旧档的 装备1-6 与 {物品ID,名称} 写法在这里一次性收干净（constants/equipmentSlots.ts）。
   */
  private ensureEquipmentSlots(saveData: SaveData): Record<string, string | null> {
    const anySave = saveData as any;
    if (!anySave.角色) anySave.角色 = {};
    const bag = this.ensureRoleBackpack(saveData);
    const { slots } = normalizeEquipmentSlots(anySave.角色.装备, bag);
    anySave.角色.装备 = slots;
    return slots;
  }

  /** 装备栏里这件东西在哪个槽（多个槽同 ID 时返回第一个） */
  private slotOfEquipped(equipmentSlots: Record<string, string | null>, itemId: string): string | null {
    for (const key of EQUIP_SLOT_KEYS) {
      if (equipmentSlots[key] === itemId) return key;
    }
    return null;
  }

  private ensureRoleBackpack(saveData: SaveData): any {
    const anySave = saveData as any;
    if (!anySave.角色) anySave.角色 = {};
    if (!anySave.角色.背包) anySave.角色.背包 = { 物品: {}, 灵石: { 下品: 0, 中品: 0, 上品: 0, 极品: 0 } };
    if (!anySave.角色.背包.物品) anySave.角色.背包.物品 = {};
    if (!anySave.角色.背包.灵石) anySave.角色.背包.灵石 = { 下品: 0, 中品: 0, 上品: 0, 极品: 0 };
    return anySave.角色.背包;
  }

  private ensureRoleCultivation(saveData: SaveData): any {
    const anySave = saveData as any;
    if (!anySave.角色) anySave.角色 = {};
    if (!anySave.角色.修炼) anySave.角色.修炼 = { 修炼功法: null, 修炼状态: { 模式: '未修炼' } };
    return anySave.角色.修炼;
  }

  /**
   * [补审-2] 功法在存档里有三个等价指针：`修炼.修炼功法`、`功法.当前功法ID`、`功法.功法套装.主修`。
   *
   * 经验结算与修为增速优先读后两个（cultivationSpeedCalculator / attributeCalculation），
   * 只改第一个会出现：练着《新书》、经验记到《旧书》上；停止修炼后增速照旧。
   * 这里三处一起写。
   */
  private syncTechniquePointers(
    saveData: SaveData,
    ref: { 物品ID: string; 名称?: string } | null
  ): void {
    const anySave = saveData as any;
    if (!anySave.角色) anySave.角色 = {};
    if (!anySave.角色.功法 || typeof anySave.角色.功法 !== 'object') {
      anySave.角色.功法 = { 当前功法ID: null, 功法套装: { 主修: null, 辅修: [] }, 功法进度: {} };
    }
    const tech = anySave.角色.功法;
    tech.当前功法ID = ref ? ref.物品ID : null;
    if (!tech.功法套装 || typeof tech.功法套装 !== 'object') tech.功法套装 = { 主修: null, 辅修: [] };
    if (!Array.isArray(tech.功法套装.辅修)) tech.功法套装.辅修 = [];
    tech.功法套装.主修 = ref ? ref.物品ID : null;
  }
  
  /**
   * 装备物品 - 直接修改装备栏并支持撤回
   */
  async equipItem(item: Item, slotKey?: string): Promise<boolean> {
    const actionQueue = useActionQueueStore();

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('存档数据不存在，无法装备');
        return false;
      }

      const equipmentSlots = this.ensureEquipmentSlots(saveData);

      // 检查是否已装备 - 认槽位，不认背包那个可能过期的 已装备 标记
      const inventoryItems = this.ensureRoleBackpack(saveData).物品;
      if (!inventoryItems || typeof inventoryItems !== 'object') {
        toast.error('背包数据异常');
        return false;
      }

      const inventoryItem = inventoryItems[item.物品ID];
      const wornSlot = this.slotOfEquipped(equipmentSlots, item.物品ID);

      // 检查互斥操作：如果队列中有同一物品的卸下操作，先移除它
      this.removeConflictingActions(item.物品ID, 'unequip');

      // 选槽：玩家点了哪一格就优先放哪一格，否则按物品部位推（戒指进指位、法宝进法宝栏）
      const { slot: targetSlot, replacedId } = pickSlotFor(item, equipmentSlots, slotKey);
      if (!targetSlot) {
        toast.error(`《${item.名称}》没有能放的槽位`);
        return false;
      }

      // 本来就戴着：同一格就当他点了两下，换一格则是挪位置。
      // 挪位置只改槽 —— 再走一遍加成会把这件东西的 血量上限 加第二次。
      if (wornSlot) {
        if (wornSlot === targetSlot) {
          toast.info(`《${item.名称}》已经装备在身上了`);
          return false;
        }
        equipmentSlots[wornSlot] = null;
        equipmentSlots[targetSlot] = item.物品ID;
        gameStateStore.loadFromSaveData(saveData);
        await gameStateStore.saveGame();
        actionQueue.addAction({
          type: 'equip',
          itemName: item.名称,
          itemType: item.类型,
          description: `把《${item.名称}》从${wornSlot}挪到了${targetSlot}`
        });
        return true;
      }

      let replacedItem: Item | null = null;
      if (replacedId) {
        replacedItem = inventoryItems[replacedId] || null;
        if (replacedItem && (replacedItem as any).默认填充 === true) {
          // 顶掉的是系统补的默认行头：那不是他的东西，直接抹掉，
          // 否则每换一次衣裳就在背包里留一件看不见的旧衣
          delete inventoryItems[replacedId];
          replacedItem = null;
        } else if (replacedItem) {
          inventoryItems[replacedId] = { ...replacedItem, 已装备: false };
        }
      }

      // 执行装备操作 - 槽位仅存物品ID
      equipmentSlots[targetSlot] = item.物品ID;

      // 设置物品的已装备标记 - 使用响应式替换
      if (inventoryItem) {
        inventoryItems[item.物品ID] = {
          ...inventoryItem,
          已装备: true
        };
      }

      console.log('装备操作完成:', {
        槽位: targetSlot,
        物品: item,
        装备栏状态: equipmentSlots
      });

      // 注意：不从背包中移除物品，装备和背包是独立的
      // 被替换的装备也不放回背包，而是丢失（符合游戏逻辑）

      // 只落三项上限（血量/法力/神识）：八司点数由槽位现算，写进存档会算两遍
      const { reconcileEquipmentCaps } = await import('@/engine/rules/item/equipmentBonusApplier');
      reconcileEquipmentCaps(saveData);

      // [新架构] 更新 gameStateStore 并保存到 IndexedDB
      gameStateStore.loadFromSaveData(saveData);
      await gameStateStore.saveGame();

      // 创建撤回数据
      const undoAction: UndoAction = {
        type: 'equip',
        itemId: item.物品ID,
        itemName: item.名称,
        restoreData: {
          originalSlot: null, // 原来在背包
          replacedItem,
          replacedSlot: replacedId ? targetSlot : null,
        }
      };
      this.undoActions.push(undoAction);
      this.saveUndoHistoryToStorage();

      // 添加到动作队列显示
      actionQueue.addAction({
        type: 'equip',
        itemName: item.名称,
        itemType: item.类型,
        description: replacedItem
          ? `装备了《${item.名称}》，替换了《${replacedItem.名称}》`
          : `装备了《${item.名称}》`
      });

      // toast.success(`已装备《${item.名称}》`); // 弹窗逻辑已移至Store
      return true;

    } catch (error) {
      console.error('装备物品失败:', error);
      toast.error('装备失败');
      return false;
    }
  }
  
  /**
   * 卸下装备 - 直接修改装备栏并支持撤回
   */
  async unequipItem(item: Item): Promise<boolean> {
    const actionQueue = useActionQueueStore();

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('装备栏数据不存在');
        return false;
      }

      const equipmentSlots = this.ensureEquipmentSlots(saveData);

      // 检查物品是否已装备 - 物品是对象结构
      const inventoryItems = this.ensureRoleBackpack(saveData).物品;
      if (!inventoryItems || typeof inventoryItems !== 'object') {
        toast.error('背包数据异常');
        return false;
      }

      const inventoryItem = inventoryItems[item.物品ID];
      // 卸不卸得下来只看槽位：背包里那个 已装备 标记跟槽位脱过节（换装只改槽、
      // AI 直接改槽都会），拿它当判据的话，明明戴在身上的东西会卸不掉。
      if (!inventoryItem || !this.slotOfEquipped(equipmentSlots, item.物品ID)) {
        toast.info(`《${item.名称}》未装备，无法卸下`);
        return false;
      }

      // 检查互斥操作：如果队列中有同一物品的装备操作，先移除它
      this.removeConflictingActions(item.物品ID, 'equip');

      const sourceSlot = this.slotOfEquipped(equipmentSlots, item.物品ID);

      if (!sourceSlot) {
        toast.error('装备栏中未找到该装备，数据可能不一致');
        // 即使装备栏中没找到，也要清除已装备标记
        const backpack = this.ensureRoleBackpack(saveData);
        if (backpack?.物品?.[item.物品ID]) backpack.物品[item.物品ID].已装备 = false;
        gameStateStore.loadFromSaveData(saveData);
        await gameStateStore.saveGame();
        return true;
      }

      // 执行卸下操作
      equipmentSlots[sourceSlot] = null;

      // 清除物品的已装备标记 - 使用响应式替换
      if (inventoryItem) {
        inventoryItems[item.物品ID] = {
          ...inventoryItem,
          已装备: false
        };
        console.log('卸下装备完成:', {
          物品: item.名称,
          物品ID: item.物品ID,
          清空槽位: sourceSlot,
          已装备状态: false
        });
      } else {
        console.warn('背包中未找到物品:', item.物品ID);
      }

      // 注意：不需要将装备放回背包，因为装备从未从背包中移除

      // 把穿上时加的三项上限减回去
      const { reconcileEquipmentCaps } = await import('@/engine/rules/item/equipmentBonusApplier');
      reconcileEquipmentCaps(saveData);

      // [新架构] 更新 gameStateStore 并保存到 IndexedDB
      gameStateStore.loadFromSaveData(saveData);
      await gameStateStore.saveGame();

      // 创建撤回数据
      const undoAction: UndoAction = {
        type: 'unequip',
        itemId: item.物品ID,
        itemName: item.名称,
        restoreData: {
          originalSlot: sourceSlot
        }
      };
      this.undoActions.push(undoAction);
      this.saveUndoHistoryToStorage();

      // 添加到动作队列显示
      actionQueue.addAction({
        type: 'unequip',
        itemName: item.名称,
        itemType: item.类型,
        description: `卸下了《${item.名称}》`
      });

      // toast.success(`已卸下《${item.名称}》`); // 弹窗逻辑已移至Store
      return true;

    } catch (error) {
      console.error('卸下装备失败:', error);
      toast.error('卸下失败');
      return false;
    }
  }
  
  /**
   * 使用物品 - 直接减少数量并支持撤回
   */
  async useItem(item: Item, quantity: number = 1): Promise<boolean> {
    const actionQueue = useActionQueueStore();

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('存档数据不存在');
        return false;
      }

      const backpack = this.ensureRoleBackpack(saveData);
      const inventoryItem = backpack?.物品?.[item.物品ID];
      if (!inventoryItem || inventoryItem.数量 < quantity) {
        toast.error('物品数量不足');
        return false;
      }

      const originalQuantity = inventoryItem.数量;
      const itemToStore = JSON.parse(JSON.stringify(inventoryItem)); // Deep copy before modification

      // 执行使用操作
      if (inventoryItem.数量 === quantity) {
        // 完全使用完，删除物品
        delete backpack.物品[item.物品ID];
      } else {
        // 减少数量
        inventoryItem.数量 -= quantity;
      }

      // [新架构] 更新 gameStateStore 并保存到 IndexedDB
      gameStateStore.updateInventory({ 物品: backpack.物品 });
      await gameStateStore.saveGame();

      // 创建撤回数据
      const undoAction: UndoAction = {
        type: 'use',
        itemId: item.物品ID,
        itemName: item.名称,
        quantity,
        restoreData: {
          originalQuantity
        },
        itemData: itemToStore
      };
      this.undoActions.push(undoAction);
      this.saveUndoHistoryToStorage();

      // 添加到动作队列显示
      const consumableTypes = ['丹药', '材料', '符篆', '其他'];
      if (item.类型 === '符篆') {
        // 符篆只消一丝法力引动，不必撕：记成「激发」，正文里才好接着写那一记法术
        actionQueue.addAction({
          type: 'use',
          itemName: item.名称,
          itemType: item.类型,
          description: `以一丝法力激发 ${quantity} 张《${item.名称}》：${talismanEffectLine(item)}`
        });
      } else {
        const useEffect = (consumableTypes.includes(item.类型) && '使用效果' in item) ? item.使用效果 : item.描述 || '无特殊效果';
        actionQueue.addAction({
          type: 'use',
          itemName: item.名称,
          itemType: item.类型,
          description: `使用了 ${quantity} 个《${item.名称}》（效果：${useEffect}）`
        });
      }

      // toast.success(`使用了 ${quantity} 个《${item.名称}》`); // 弹窗逻辑已移至Store
      return true;

    } catch (error) {
      console.error('使用物品失败:', error);
      toast.error('使用失败');
      return false;
    }
  }
  
  /**
   * 丢弃物品 - 扣数量（为 0 删除）+ 记入行动队列，可撤回
   */
  async discardItem(item: Item, quantity: number = 1): Promise<boolean> {
    const actionQueue = useActionQueueStore();
    try {
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('存档数据不存在');
        return false;
      }

      const backpack = this.ensureRoleBackpack(saveData);
      const inventoryItem = backpack?.物品?.[item.物品ID];
      if (!inventoryItem || inventoryItem.数量 < quantity) {
        toast.error('物品数量不足');
        return false;
      }
      if (inventoryItem.已装备) {
        toast.warning('请先卸下装备后再丢弃');
        return false;
      }

      const originalQuantity = inventoryItem.数量;
      const itemToStore = JSON.parse(JSON.stringify(inventoryItem));
      if (inventoryItem.数量 === quantity) delete backpack.物品[item.物品ID];
      else inventoryItem.数量 -= quantity;

      gameStateStore.updateInventory({ 物品: backpack.物品 });
      await gameStateStore.saveGame();

      this.undoActions.push({
        type: 'discard',
        itemId: item.物品ID,
        itemName: item.名称,
        quantity,
        restoreData: { originalQuantity },
        itemData: itemToStore,
      });
      this.saveUndoHistoryToStorage();

      actionQueue.addAction({
        type: 'discard',
        itemName: item.名称,
        itemType: item.类型,
        description: `丢弃了 ${quantity} 个《${item.名称}》`,
      });
      return true;
    } catch (error) {
      console.error('丢弃物品失败:', error);
      toast.error('丢弃失败');
      return false;
    }
  }

  /**
   * 修炼功法 - 直接修改修炼状态并支持撤回
   */
  async cultivateItem(item: Item): Promise<boolean> {
    const actionQueue = useActionQueueStore();

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('存档数据不存在，无法修炼功法');
        return false;
      }

      if (item.类型 !== '功法') {
        toast.error('只能修炼功法类物品');
        return false;
      }

      // 获取背包物品对象
      const inventoryItems = this.ensureRoleBackpack(saveData).物品;
      if (!inventoryItems || typeof inventoryItems !== 'object') {
        toast.error('背包数据异常');
        return false;
      }

      let previousTechnique: CultivationTechniqueReference | null = null;

      // 检查是否已经在修炼其他功法
      const cultivationState = this.ensureRoleCultivation(saveData);
      const currentTechnique = cultivationState.修炼功法;
      if (currentTechnique && currentTechnique.物品ID !== item.物品ID) {
        // 保存完整的功法数据+进度
        previousTechnique = { ...currentTechnique };

        // 清除之前功法的已装备状态 - 使用响应式替换
        const previousId = currentTechnique.物品ID;
        const previousInventoryItem = inventoryItems[previousId];
        if (previousInventoryItem && previousInventoryItem.类型 === '功法') {
          inventoryItems[previousId] = {
            ...previousInventoryItem,
            已装备: false,
            修炼中: false
          };
        }
      }

      // 获取功法的完整数据作为基础
      const inventoryItem = inventoryItems[item.物品ID];
      if (!inventoryItem || inventoryItem.类型 !== '功法') {
        toast.error('物品不是功法类型');
        return false;
      }

      // 设置修炼功法 - 只存储引用（物品ID和名称）
      // 修炼进度存储在背包物品中，不存储在这里
      cultivationState.修炼功法 = {
        物品ID: inventoryItem.物品ID,
        名称: inventoryItem.名称
      };
      // [补审-2] 功法有三个等价指针，只改「修炼.修炼功法」不够：
      // 经验与增速优先读 功法.当前功法ID / 功法套装.主修，会出现「练着新书、经验记在旧书」。
      this.syncTechniquePointers(saveData, { 物品ID: inventoryItem.物品ID, 名称: inventoryItem.名称 });

      // 设置功法的已装备和修炼中标记 - 使用响应式替换
      inventoryItems[item.物品ID] = {
        ...inventoryItem,
        已装备: true,
        修炼中: true
      };
      // 移除时间戳记录，简化逻辑

      // 注意：修炼功法不从背包移除，功法和背包是独立的

      // [新架构] 更新 gameStateStore 并保存到 IndexedDB
      gameStateStore.loadFromSaveData(saveData);
      await gameStateStore.saveGame();

      // 创建撤回数据
      const undoAction: UndoAction = {
        type: 'cultivate',
        itemId: item.物品ID,
        itemName: item.名称,
        restoreData: {
          originalCultivationState: {
            previousTechnique,
            wasInInventory: true
          }
        }
      };
      this.undoActions.push(undoAction);
      this.saveUndoHistoryToStorage();
      
      // 添加到动作队列显示
      actionQueue.addAction({
        type: 'cultivate',
        itemName: item.名称,
        itemType: item.类型,
        description: previousTechnique 
          ? `开始修炼《${item.名称}》功法，停止修炼《${previousTechnique.名称}》`
          : `开始修炼《${item.名称}》功法`
      });
      
      // toast.success(`开始修炼《${item.名称}》`); // 弹窗逻辑已移至Store
      return true;
      
    } catch (error) {
      console.error('修炼功法失败:', error);
      toast.error('修炼功法失败');
      return false;
    }
  }
  
  /**
   * 停止修炼功法
   */
  async stopCultivation(item: Item): Promise<boolean> {
    const actionQueue = useActionQueueStore();

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('存档数据不存在');
        return false;
      }

      const cultivationState = this.ensureRoleCultivation(saveData);
      if (!cultivationState?.修炼功法) {
        toast.error('当前没有正在修炼的功法');
        return false;
      }

      const techniqueToStop = cultivationState.修炼功法;
      const techniqueId = techniqueToStop.物品ID;
      const techniqueName = techniqueToStop.名称;

      if (techniqueName !== item.名称) {
        toast.error('操作的功法与当前修炼的功法不符');
        return false;
      }

      // 获取背包物品对象
      const inventoryItems = this.ensureRoleBackpack(saveData).物品;
      if (!inventoryItems || typeof inventoryItems !== 'object') {
        toast.error('背包数据异常');
        return false;
      }

      const inventoryItem = inventoryItems[techniqueId];

      // 清空修炼槽位，设置修炼状态为false（设置为null）
      cultivationState.修炼功法 = null;
      // [补审-2] 三个指针一起清：只清修炼槽，增速仍按 当前功法ID / 主修 继续算，停修等于没停
      this.syncTechniquePointers(saveData, null);

      // 清除功法的已装备和修炼中标记 - 使用响应式替换
      if (inventoryItem && inventoryItem.类型 === '功法') {
        inventoryItems[techniqueId] = {
          ...inventoryItem,
          已装备: false,
          修炼中: false
        };
      }

      // 注意：停止修炼功法不放回背包，功法和背包是独立的

      // [新架构] 更新 gameStateStore 并保存到 IndexedDB
      gameStateStore.loadFromSaveData(saveData);
      await gameStateStore.saveGame();

      // 创建撤回数据 - 保存完整的功法数据+进度
      // [补审-3] 记录类型必须和队列动作一致（stop_cultivation）：写成 cultivate 的话
      // 界面按类型匹配不到这条队列动作，记录留在栈里，下一次「撤回」会把刚停的功法重新设为修炼中。
      const undoAction: UndoAction = {
        type: 'stop_cultivation',
        itemId: item.物品ID,
        itemName: item.名称,
        restoreData: {
          originalCultivationState: {
            previousTechnique: techniqueToStop ? { ...techniqueToStop } : null,
            wasInInventory: false
          }
        }
      };
      this.undoActions.push(undoAction);
      this.saveUndoHistoryToStorage();
      
      // 添加到动作队列显示
      actionQueue.addAction({
        type: 'stop_cultivation',
        itemName: item.名称,
        itemType: item.类型,
        description: `停止修炼《${item.名称}》功法`
      });
      
      // toast.success(`已停止修炼《${item.名称}》`); // 弹窗逻辑已移至Store
      return true;
      
    } catch (error) {
      console.error('停止修炼失败:', error);
      toast.error('停止修炼失败');
      return false;
    }
  }
  
  /**
   * 撤回上一个动作
   */
  async undoLastAction(): Promise<boolean> {
    if (this.undoActions.length === 0) {
      toast.info('未找到可撤回的动作记录，可能已清空或刷新后丢失');
      return false;
    }

    // [补审-6] 先看、后执行、成功了才出栈。
    // 原来先 pop 并写 localStorage 再执行：读不到存档 / 抛异常时记录已经没了，
    // 玩家想重试都没有依据。写盘失败也不再当成功。
    const lastAction = this.undoActions[this.undoActions.length - 1];
    const actionQueue = useActionQueueStore();

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('存档数据不存在');
        return false;
      }
      
      switch (lastAction.type) {
        case 'equip':
          await this.undoEquip(lastAction, saveData);
          break;
        case 'unequip':
          await this.undoUnequip(lastAction, saveData);
          break;
        case 'use':
        case 'discard':
          await this.undoUse(lastAction, saveData);
          break;
        case 'cultivate':
        case 'stop_cultivation':
          await this.undoCultivate(lastAction, saveData);
          break;
      }

      // 撤回改的是 saveData 副本，需要写回 store 并落盘
      gameStateStore.loadFromSaveData(saveData);
      const saved = await gameStateStore.saveGame();
      if (!saved) {
        toast.warning('撤回已生效，但写存档失败：请到存档页手动保存一次');
      }

      // 内存里的撤回成功了，这条记录才算用掉
      this.undoActions.pop();
      this.saveUndoHistoryToStorage();

      // 从动作队列中移除最后一个对应的动作
      const actions = actionQueue.pendingActions;
      for (let i = actions.length - 1; i >= 0; i--) {
        if (actions[i].itemName === lastAction.itemName && actions[i].type === lastAction.type) {
          actionQueue.removeAction(actions[i].id);
          break;
        }
      }
      
      // toast.success(`已撤回：${lastAction.itemName}`); // 弹窗逻辑已移至Store
      return true;
      
    } catch (error) {
      console.error('撤回动作失败:', error);
      toast.error('撤回失败');
      return false;
    }
  }

  /**
   * 按动作类型与物品名撤回（用于从动作队列点击撤回时）
   */
  async undoByItemName(type: UndoAction['type'], itemName: string): Promise<boolean> {
    if (this.undoActions.length === 0) {
      toast.info('未找到可撤回的动作记录，可能已清空或刷新后丢失');
      return false;
    }

    // 从后向前查找匹配的撤回记录
    let index = -1;
    for (let i = this.undoActions.length - 1; i >= 0; i--) {
      const a = this.undoActions[i];
      if (a.type === type && a.itemName === itemName) {
        index = i;
        break;
      }
    }

    if (index === -1) {
      toast.info('未找到该动作的撤回记录');
      return false;
    }

    // [补审-6] 与 undoLastAction 同一口径：先把记录留在栈里执行，成功后才出栈；
    // 写盘失败（saveGame 返回 false）不再当成功静默吞掉。
    const action = this.undoActions[index];

    try {
      // [新架构] 从 gameStateStore 获取存档数据
      const gameStateStore = useGameStateStore();
      const saveData = gameStateStore.toSaveData();
      if (!saveData) {
        toast.error('当前存档不存在，无法撤回');
        return false;
      }

      switch (action.type) {
        case 'equip':
          await this.undoEquip(action, saveData);
          break;
        case 'unequip':
          await this.undoUnequip(action, saveData);
          break;
        case 'use':
        case 'discard':
          await this.undoUse(action, saveData);
          break;
        case 'cultivate':
        case 'stop_cultivation':
          await this.undoCultivate(action, saveData);
          break;
        default:
          break;
      }

      // NEW: Also remove from the UI action queue
      const actionQueue = useActionQueueStore();
      const uiActions = actionQueue.pendingActions;
      // Find the corresponding UI action and remove it
      for (let i = uiActions.length - 1; i >= 0; i--) {
          if (uiActions[i].itemName === itemName && uiActions[i].type === type) {
              actionQueue.removeAction(uiActions[i].id);
              break; // Remove only one, the last one
          }
      }

      // [新架构] 更新 gameStateStore 并保存到 IndexedDB
      gameStateStore.loadFromSaveData(saveData);
      const saved = await gameStateStore.saveGame();
      if (!saved) {
        toast.warning('撤回已生效，但写存档失败：请到存档页手动保存一次');
      }

      // 内存里的撤回成功了，这条记录才算用掉
      const removed = this.undoActions.indexOf(action);
      if (removed !== -1) this.undoActions.splice(removed, 1);
      this.saveUndoHistoryToStorage();
      // toast.success(`已撤回：${action.itemName}`); // 弹窗逻辑已移至Store
      return true;
    } catch (error) {
      console.error('按名称撤回失败:', error);
      toast.error('撤回失败');
      return false;
    }
  }
  
  private async undoEquip(action: UndoAction, saveData: SaveData): Promise<void> {
    const equipmentSlots = this.ensureEquipmentSlots(saveData);
    const inventoryItems = this.ensureRoleBackpack(saveData).物品;
    const slotKey = this.slotOfEquipped(equipmentSlots, action.itemId);
    if (!slotKey) return;

    // 撤回装备 = 卸下装备
    equipmentSlots[slotKey] = null;

    // 清除物品的已装备标记
    if (inventoryItems?.[action.itemId]) {
      const inventoryItem = inventoryItems[action.itemId];
      inventoryItems[action.itemId] = { ...inventoryItem, 已装备: false };
    }

    // 被替换的那件放回它原来的槽
    const replaced = action.restoreData?.replacedItem;
    if (replaced) {
      equipmentSlots[action.restoreData?.replacedSlot ?? slotKey] = replaced.物品ID;
      if (inventoryItems?.[replaced.物品ID]) {
        const replacedInventoryItem = inventoryItems[replaced.物品ID];
        inventoryItems[replaced.物品ID] = { ...replacedInventoryItem, 已装备: true };
      }
    }

    // 槽位摆好了再对一次上限的账，别在半路上加或减
    const { reconcileEquipmentCaps } = await import('@/engine/rules/item/equipmentBonusApplier');
    reconcileEquipmentCaps(saveData);
  }

  /**
   * 从撤回历史中移除一个动作记录
   */
  removeUndoAction(type: string, itemName: string): void {
    const index = this.undoActions.findIndex(
      a => a.type === type && a.itemName === itemName
    );
    if (index !== -1) {
      this.undoActions.splice(index, 1);
      this.saveUndoHistoryToStorage();
      console.log('[撤销历史] 移除了一个已抵消的动作:', { type, itemName });
    }
  }
  
  private async undoUnequip(action: UndoAction, saveData: SaveData): Promise<void> {
    // 撤回卸下操作 = 重新装备
    if (!action.restoreData?.originalSlot) return;

    const originalSlot = action.restoreData.originalSlot;
    const equipmentSlots = this.ensureEquipmentSlots(saveData);

    // 重新装备到原来的槽位
    equipmentSlots[originalSlot] = action.itemId;

    // 设置物品的已装备标记
    const inventoryItems = this.ensureRoleBackpack(saveData).物品;
    if (inventoryItems?.[action.itemId]) {
      const inventoryItem = inventoryItems[action.itemId];
      inventoryItems[action.itemId] = { ...inventoryItem, 已装备: true };
    }

    // 槽位回到原处，上限按全身对一次账
    const { reconcileEquipmentCaps } = await import('@/engine/rules/item/equipmentBonusApplier');
    reconcileEquipmentCaps(saveData);
  }
  
  private async undoUse(action: UndoAction, saveData: SaveData): Promise<void> {
    if (action.itemData) {
        const backpack = this.ensureRoleBackpack(saveData);
        backpack.物品[action.itemId] = JSON.parse(JSON.stringify(action.itemData));
    } else {
        toast.warning('物品已完全消失，且无备份数据，无法恢复');
    }
  }
  
  private async undoCultivate(action: UndoAction, saveData: SaveData): Promise<void> {
    const cultivationState = action.restoreData?.originalCultivationState;
    if (!cultivationState) return;

    // 获取背包物品对象
    const inventoryItems = this.ensureRoleBackpack(saveData).物品;
    if (!inventoryItems || typeof inventoryItems !== 'object') {
      console.error('背包数据异常，无法撤回修炼');
      return;
    }

    const cultivation = this.ensureRoleCultivation(saveData);
    const currentId = String(cultivation.修炼功法?.物品ID || '');
    const targetId = String(cultivationState.previousTechnique?.物品ID || '');

    // [补审-4] 撤回前先把「刚切换上去的那本」的标记清掉。
    // 原来只恢复上一本，不动这一本，撤回后两本书同时挂着 已装备/修炼中，加成叠着算。
    if (currentId && currentId !== targetId && inventoryItems[currentId]?.类型 === '功法') {
      inventoryItems[currentId] = {
        ...inventoryItems[currentId],
        已装备: false,
        修炼中: false
      };
    }

    // 由于修炼功法不再涉及背包操作，撤回时只需要恢复修炼状态
    if (cultivationState.previousTechnique) {
      // 恢复之前的修炼功法 - previousTechnique 现在已包含完整的数据+进度
      const previousId = cultivationState.previousTechnique.物品ID;
      cultivation.修炼功法 = { ...cultivationState.previousTechnique };
      // [补审-2] 三个等价指针一起恢复，否则撤回后经验与增速仍指向另一本
      this.syncTechniquePointers(saveData, {
        物品ID: previousId,
        名称: cultivationState.previousTechnique.名称
      });

      // 标记背包中的功法为已装备和修炼中
      const previousItem = inventoryItems[previousId];
      if (previousItem && previousItem.类型 === '功法') {
        inventoryItems[previousId] = {
          ...previousItem,
          已装备: true,
          修炼中: true
        };
      }
    } else {
      // 清空修炼槽位
      cultivation.修炼功法 = null;
      this.syncTechniquePointers(saveData, null);
    }

  }
  
  /**
   * 清空撤回历史
   */
  clearUndoHistory(): void {
    this.undoActions = [];
    this.saveUndoHistoryToStorage();
  }
  
  /**
   * 获取可撤回动作数量
   */
  getUndoActionsCount(): number {
    return this.undoActions.length;
  }
  
  /**
   * 移除冲突的动作（装备/卸下互斥）
   */
  private removeConflictingActions(itemId: string, conflictType: 'equip' | 'unequip'): void {
    const actionQueue = useActionQueueStore();
    
    // 从显示队列中移除冲突的动作
    const conflictingActions = actionQueue.pendingActions.filter(action => 
      action.itemName && action.type === conflictType && 
      // 这里需要通过名称匹配，因为action中没有itemId
      this.findItemByName(action.itemName)?.物品ID === itemId
    );
    
    conflictingActions.forEach(action => {
      actionQueue.removeAction(action.id);
    });
    
    // 从撤回历史中移除对应的记录
    this.undoActions = this.undoActions.filter(undoAction => 
      !(undoAction.itemId === itemId && undoAction.type === conflictType)
    );
    this.saveUndoHistoryToStorage();
    
    if (conflictingActions.length > 0) {
      toast.info('已移除冲突的操作');
    }
  }
  
  /**
   * 通过名称查找物品（辅助函数）
   */
  private findItemByName(itemName: string): Item | null {
    const gameStateStore = useGameStateStore();
    const saveData = gameStateStore.toSaveData();
    if (!saveData) return null;

    const equipmentSlots = this.ensureEquipmentSlots(saveData);
    const inventoryItems = this.ensureRoleBackpack(saveData).物品;
    
    // 在背包中查找
    if (inventoryItems) {
      for (const item of Object.values(inventoryItems as Record<string, any>)) {
        if (item && typeof item === 'object' && (item as any).名称 === itemName) {
          return item as Item;
        }
      }
    }
    
    // 在装备槽位中查找（槽位存物品ID，需回查背包）
    for (const slotKey of EQUIP_SLOT_KEYS) {
      const equippedItemId = equipmentSlots[slotKey];
      if (!equippedItemId) continue;
      const equippedItem = inventoryItems?.[equippedItemId];
      if (equippedItem && equippedItem.名称 === itemName) return equippedItem;
    }
    
    return null;
  }
  
  /**
   * [已废弃] 同步装备栏到酒馆变量
   * 新架构中数据已在 gameStateStore 统一管理，无需单独同步
   */
  private async syncEquipmentToTavern(_saveData: SaveData): Promise<void> {
    console.warn('[装备同步] syncEquipmentToTavern 已废弃，新架构中数据由 gameStateStore 统一管理');
    // 保留空实现以兼容旧代码，避免调用出错
  }

  /**
   * [已废弃] 同步背包到酒馆变量
   * 新架构中数据已在 gameStateStore 统一管理，无需单独同步
   */
  private async syncInventoryToTavern(_saveData: SaveData): Promise<void> {
    console.warn('[背包同步] syncInventoryToTavern 已废弃，新架构中数据由 gameStateStore 统一管理');
    // 保留空实现以兼容旧代码，避免调用出错
  }

  /**
   * 撤回历史持久化
   */
  private saveUndoHistoryToStorage(): void {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.undoActions));
    } catch (e) {
      console.warn('[撤回历史] 保存失败:', e);
    }
  }

  private loadUndoHistoryFromStorage(): void {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.undoActions = parsed as UndoAction[];
        }
      }
    } catch (e) {
      console.warn('[撤回历史] 加载失败:', e);
    }
  }
}
