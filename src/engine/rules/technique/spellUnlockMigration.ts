/**
 * [R67] 旧存档「功法法术全部解锁」的一次性迁移。
 *
 * 【为什么单独成文件】
 *   原先这段逻辑埋在 dataRepair.repairSaveData 里，只在「手动修复存档」和「AI 回合结算」两处跑。
 *   普通读档（characterStore.loadGame）根本不走 repairSaveData，于是玩家打开存档、点开功法页，
 *   法术还压在后面的层上——看起来就像迁移没生效。迁移必须挂在读档那一刻。
 *
 * 【为什么是「一次性」而不是每次读档都抹平】
 *   玩家要的是「现有存档里的法术全解锁」，而新写的书仍按 R66 口径（优秀以上允许留 1 个压轴）。
 *   若每次都抹，那条规则就名存实亡。
 *
 * 【为什么还要记「已放行功法」名单】
 *   一次性标记只管「第一次」。但旧书在后面回合里被 AI 重写（补写 解锁层=3）时会重新锁上，
 *   而此时标记已在，逻辑不会再跑。所以第一次把放行过的书 id 记下来，之后每次读档对这批书
 *   再抹一遍；新书不在名单里，压轴照旧生效。
 *
 * 标记：元数据.迁移.R67法术全解锁 = true（兼容旧标记）
 *       元数据.迁移.R67已放行功法 = [物品ID...]
 */

import { unlockAllSpellLayers } from '@/engine/rules/technique/techniqueSpellPolicy';

export interface SpellUnlockMigrationResult {
  /** 本次是否改动了存档（调用方据此决定是否重算掌握技能、是否落盘） */
  changed: boolean;
  /** 被放行的法术道数 */
  released: number;
  /** 被放行的书本数 */
  books: number;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

/** 这本书现在的数据是否还「锁着」——任一法术解锁层>1、或层级里还写着解锁技能、或已解锁技能不全 */
function bookNeedsRelease(book: Record<string, any>): { needs: boolean; names: string[] } {
  const skills = Array.isArray(book.功法技能) ? (book.功法技能 as Record<string, any>[]) : [];
  const names = skills
    .map((s) => (typeof s?.技能名称 === 'string' ? s.技能名称.trim() : ''))
    .filter((v) => v.length > 0);
  const hasLockedSkill = skills.some((s) => Math.floor(num(s?.解锁层) || 1) > 1);
  const layersStillSayUnlock =
    Array.isArray(book.层级) &&
    (book.层级 as Record<string, any>[]).some((l) => Array.isArray(l?.解锁技能) && l.解锁技能.length > 0);
  const unlockedNames = Array.isArray(book.已解锁技能) ? (book.已解锁技能 as unknown[]).filter((v) => typeof v === 'string') : [];
  const namesIncomplete = names.some((n) => !unlockedNames.includes(n));
  return { needs: hasLockedSkill || layersStillSayUnlock || namesIncomplete, names };
}

/**
 * 就地把存档里「已放行」功法的法术全部放开。
 * 首次调用放行全部功法并记名单；之后只对名单里的书再抹一遍。
 * 返回新对象，不改原引用以外的东西（就地改的是存档里那本书的引用，符合修复层惯例）。
 */
export function migrateLegacySpellUnlock(saveData: any): SpellUnlockMigrationResult {
  const items = saveData?.角色?.背包?.物品 as Record<string, any> | undefined;
  const meta = saveData?.元数据;
  if (!items || typeof items !== 'object' || !meta || typeof meta !== 'object') {
    return { changed: false, released: 0, books: 0 };
  }

  const migration =
    meta.迁移 && typeof meta.迁移 === 'object' ? (meta.迁移 as Record<string, any>) : {};
  const recorded: string[] = Array.isArray(migration.R67已放行功法)
    ? (migration.R67已放行功法 as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  const firstRun = migration.R67法术全解锁 !== true;

  let changed = false;
  let released = 0;
  let books = 0;
  const newlyReleased: string[] = [];

  for (const [id, item] of Object.entries(items)) {
    if (!item || item.类型 !== '功法' || !Array.isArray(item.功法技能) || item.功法技能.length === 0) continue;
    const inList = recorded.includes(id);
    if (!firstRun && !inList) continue; // 新书：压轴照旧生效

    const before = bookNeedsRelease(item);
    const { book } = unlockAllSpellLayers(item);
    const need = before.needs;

    if (need) {
      items[id] = book;
      released += (item.功法技能 as Record<string, any>[]).filter((s) => Math.floor(num(s?.解锁层) || 1) > 1).length;
      books += 1;
      changed = true;
      // 角色.功法.功法进度 是权威镜像，一起补齐；漏了会出现「书里全解、法术进度里还锁着」
      const progress = saveData?.角色?.功法?.功法进度?.[id];
      if (progress && typeof progress === 'object') {
        progress.已解锁技能 = [...((book as any).已解锁技能 as string[])];
      }
    }

    if (firstRun && !inList) {
      newlyReleased.push(id);
      changed = true;
    }
  }

  if (firstRun) {
    migration.R67法术全解锁 = true;
    migration.R67已放行功法 = [...new Set([...recorded, ...newlyReleased])];
    meta.迁移 = migration;
    changed = true;
  } else if (newlyReleased.length > 0) {
    migration.R67已放行功法 = [...new Set([...recorded, ...newlyReleased])];
    meta.迁移 = migration;
    changed = true;
  }

  return { changed, released, books };
}
