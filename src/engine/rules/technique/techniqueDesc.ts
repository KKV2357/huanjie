/**
 * 功法描述的固定句式，全项目唯一一份。
 *
 * 只讲三件事：什么属性、能修到哪一境、要哪些灵根。
 *   「此法为风属性功法，可修炼至金丹期，需身具金灵根和水灵根者方可修炼。」
 * 品级不写进描述，它由层数算出，页面另有品级 chip。
 *
 * 现算而不是交给模型：三样原料都能从存档字段推出来（属性标签、层数、灵根）。
 * 模型写描述时会顺手复述品级，和层数对不上就成了「描述说上品、标签写精良」。
 * 模型原文只留作风味注，见 techniqueFlavorOf。
 */

import { requiredRootsOf } from '@/shared/data/spiritRoots';
import { realmCapOfLayers, techniqueElementsOf, totalLayersOf, type TechniqueBookLike } from '@/engine/rules/technique/techniqueLayers';

/** 描述需要读的字段：属性标签 / 通用 / 层数 */
export interface TechniqueDescSource extends TechniqueBookLike {
  通用?: boolean;
  名称?: string;
  描述?: string;
}

export interface TechniqueDescParts {
  /** 属性文案：'风' / '水、金' / ''（通用或读不出属性） */
  属性: string;
  /** 境界天花板：'金丹'（不带「期」） */
  境界: string;
  /** 需要具备的五行灵根，已按「金木水火土」排好 */
  所需灵根: string[];
  /** 通用功法（《炼气诀》这类）,不挑灵根 */
  通用: boolean;
}

/**
 * 拆出描述句需要的三样原料。
 * 属性走「全备」判据：标「风」= 水+金，所以所需灵根会是 ['金','水']，
 * 与玩家给的那句「需身具金灵根和水灵根」完全对得上。
 */
export function techniqueDescPartsOf(book: TechniqueDescSource | null | undefined): TechniqueDescParts {
  const 通用 = (book as any)?.通用 === true;
  const tags = 通用 ? [] : techniqueElementsOf(book);
  const roots = requiredRootsOf(tags).五行 as string[];
  return {
    属性: tags.join('、'),
    境界: realmCapOfLayers(totalLayersOf(book)),
    所需灵根: roots,
    通用,
  };
}

/** 「金灵根」/「金灵根和水灵根」/「金灵根、水灵根和火灵根」 */
function joinRoots(roots: readonly string[]): string {
  const names = roots.map((r) => `${r}灵根`);
  if (!names.length) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join('、')}和${names[names.length - 1]}`;
}

/** 功法描述正文（模板句） */
export function techniqueDescOf(book: TechniqueDescSource | null | undefined): string {
  const p = techniqueDescPartsOf(book);
  const head = p.通用 || !p.属性 ? '此法不分属性' : `此法为${p.属性}属性功法`;
  const realm = `可修炼至${p.境界}期`;
  const tail = p.所需灵根.length
    ? `需身具${joinRoots(p.所需灵根)}者方可修炼。`
    : '凡入道者皆可修炼。';
  return `${head}，${realm}，${tail}`;
}

/**
 * 该丢掉的句子：凡是**复述**品级 / 属性 / 灵根 / 境界的，都不要。
 * 这些都是页面别处已经结构化展示过的信息，留在风味注里只会互相矛盾。
 */
const RESTATE = /(品质|品级|品阶|常见|普通|精良|优秀|稀世|史诗|传说|神话|凡品|黄品|玄品|地品|天品|圣品|仙品|道品|上品|中品|下品|极品|残缺|属性功法|方可修炼|灵根|可修炼至|可修至|能修至)/;

/**
 * 风味注：模型原来写的 描述，滤掉复述结构化信息的句子后剩下的部分。
 * 全被滤掉（或短得没意义）时返回空串，页面上就不显示第二行。
 */
export function techniqueFlavorOf(book: TechniqueDescSource | null | undefined): string {
  const raw = String((book as any)?.描述 ?? '').trim();
  if (!raw) return '';
  const kept = raw
    .split(/(?<=[。！？；])/)
    .filter((s) => s.trim() && !RESTATE.test(s))
    .join('')
    .trim();
  if (kept.length < 4) return '';
  // 与模板句一字不差时也别重复
  if (kept === techniqueDescOf(book)) return '';
  return kept;
}

/** 是不是功法条目（背包里只有功法才走模板句） */
export function isTechniqueItem(item: any): boolean {
  return item?.类型 === '功法' || Array.isArray(item?.层级) || Number(item?.总层数) > 0;
}
