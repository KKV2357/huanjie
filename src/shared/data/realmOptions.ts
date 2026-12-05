/**
 * 创角可选的修为境界
 *
 * 即 cost = (境界层级 - 1) × 3 + 阶段序号 + 1，凡人单独为 0 点；
 * 练气 1/2/3、筑基 4/5/6、金丹 7/8/9 …… 最后一个可选境界（渡劫后期）为 24 点。
 *
 * 境界名沿用局内 realms.ts 的写法（练气/筑基/金丹…），避免存档里出现两套叫法。
 */
import { REALM_DEFINITIONS } from '@/shared/data/realms'

export interface RealmOption {
  /** 展示与存档用的完整名称，如「练气后期」 */
  label: string
  /** 境界名，与 realms.ts 一致，如「练气」 */
  name: string
  /** 阶段，如「初期」；凡人为空串 */
  stage: string
  /** 境界层级，凡人 0，练气 1…… */
  level: number
  /** 消耗的天赋点 */
  cost: number
}

const STAGES = ['初期', '中期', '后期'] as const

function buildOptions(): RealmOption[] {
  const options: RealmOption[] = []

  for (const realm of REALM_DEFINITIONS) {
    if (realm.level === 0) {
      options.push({ label: realm.name, name: realm.name, stage: '', level: 0, cost: 0 })
      continue
    }
    STAGES.forEach((stage, index) => {
      options.push({
        label: `${realm.name}${stage}`,
        name: realm.name,
        stage,
        level: realm.level,
        // 凡人占 level 0，练气才是 level 1，所以练气阶段要从「第 0 档」算起
        cost: (realm.level - 1) * 3 + index + 1,
      })
    })
  }

  return options
}

export const REALM_OPTIONS: RealmOption[] = buildOptions()

export const DEFAULT_REALM_LABEL = '凡人'

/** 按完整名称找境界，找不到时回退凡人 */
export function findRealmOption(label: string | undefined | null): RealmOption {
  return REALM_OPTIONS.find((item) => item.label === label) || REALM_OPTIONS[0]
}
