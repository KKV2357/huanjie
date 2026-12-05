/**
 * 读取「修士的灵根属性」——功法准入与元素抗性的统一入口。
 *
 * 存档里灵根挂在 `角色.身份.灵根`，但各处传进来的形态不一：
 *   - 完整 SaveData（含 角色.身份）
 *   - gameStateStore.character（已拍平的 身份 字段）
 *   - 单个灵根对象 / 字符串（「金木火灵根」「血灵根」）
 * 这里全部兜住，属性缺失时由 parseRootElements 从名字反解。
 */
import { parseRootElements, practiceElements, clampPoints, type ElementKey } from '@/shared/data/spiritRoots';

const tryKeys = (obj: any, keys: string[]): unknown => {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
};

/** 从任意角色/存档对象里取可修五行属性（单项点数 ≥10 者） */
export function rootElementsOf(source: unknown): ElementKey[] {
  if (!source) return [];
  if (typeof source === 'string') return parseRootElements(source);
  if (typeof source !== 'object') return [];

  const obj = source as Record<string, any>;

  // 新模型：灵根本体/角色直接带 五行点数
  const pointsRaw = tryKeys(obj, ['五行点数', '灵根点数']);
  if (pointsRaw && typeof pointsRaw === 'object') {
    const els = practiceElements(clampPoints(pointsRaw));
    if (els.length) return els;
  }
  // 完整存档：角色.身份.灵根.五行点数
  const charPoints = tryKeys(obj.角色 ?? {}, ['五行点数', '灵根点数']) ?? tryKeys(obj.角色?.身份 ?? {}, ['五行点数', '灵根点数']);
  if (charPoints && typeof charPoints === 'object') {
    const els = practiceElements(clampPoints(charPoints));
    if (els.length) return els;
  }

  // 只给了灵根本体
  const direct = tryKeys(obj, ['灵根', '灵根属性', '属性', '五行']);
  if (direct !== undefined) {
    const els = parseRootElements(direct);
    if (els.length) return els;
  }

  // 完整存档：角色.身份.灵根
  if (obj.角色) {
    const els = parseRootElements(tryKeys(obj.角色, ['灵根']) ?? tryKeys(obj.角色?.身份, ['灵根']));
    if (els.length) return els;
  }

  // gameStateStore.character 形态：身份被拍平到顶层
  if (obj.身份) {
    const els = parseRootElements(tryKeys(obj.身份, ['灵根']));
    if (els.length) return els;
  }

  // 灵根本体对象（{ 名称:'血灵根' }）
  return parseRootElements(obj);
}

/** 存档里的灵根原始对象（给「详情」展示用） */
export function spiritRootOf(source: unknown): unknown {
  if (!source || typeof source !== 'object') return source;
  const obj = source as Record<string, any>;
  return (
    obj.灵根 ??
    obj.角色?.灵根 ??
    obj.角色?.身份?.灵根 ??
    obj.身份?.灵根 ??
    null
  );
}
