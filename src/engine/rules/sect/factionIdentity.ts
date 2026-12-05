/**
 * 势力身份判定
 *
 * 背景：世界地图 JSON 里 `sub_regions`（国家/省/州/地区）在导入时曾被逐条转成
 * 「势力」，于是势力页里出现了「海南省」「加利福利亚州」「澳门特别行政区」这种条目。
 * 国家、行政区、地理点**不是**势力，这个判定必须集中在一处，不能散在导入代码里。
 *
 * 口径（按玩家要求）：
 *   · 势力只来自：世界书里的势力条目、主角所属、正文提及后登记过的
 *   · 国家 / 省市区 / 山川湖海等地理实体 → 一律不算势力
 *   · 散修、无门无派、路人 → 不是势力名，也不能作为成员归属
 */

/** 明确的地理/行政区后缀：出现即判定「不是势力」 */
const ADMIN_GEO_SUFFIX = /(省|市|县|区|州|国|自治区|特别行政区|地区|地方|郡|道|洲|洋|海|河|江|湖|港|湾|街|路|巷|平原|高原|盆地|沙漠|戈壁|山脉|群岛|半岛|森林|遗址|秘境|洞天|禁地|关隘)$/

/**
 * 偏地理、但也可能被用作势力名的后缀。
 * 这些词单独结尾时按「地理点」处理（保守），因为「青云山」「天墉城」「药王谷」
 * 绝大多数时候是地点；真正的宗门/世家几乎都会带 宗/门/派/阁/殿/庄/堡 这类强特征。
 */
const SOFT_GEO_SUFFIX = /(山|峰|岭|峡|关|城|镇|村|岛|谷|府|原|壁|滩|林)$/

/** 势力强特征后缀 */
const FACTION_SUFFIX = /(宗|门|派|教|帮|会|盟|阁|殿|堂|楼|庄|堡|寨|营|军|社|团|局|司|署|院|观|寺|庵|家|族|世家|商会|集团|公司|协会|学会|同盟|联盟|势力|组织|佣兵团)$/

/** 类型字段里，明确属于「非势力」的取值 */
const NON_FACTION_TYPES = new Set([
  '国家', '地区', '区域', '大陆', '洲', '省份', '行政区', '城池', '城镇', '村落',
  '秘境', '险地', '坊市', '洞府', '山门', '遗迹', '地理', '地点',
])

/** 类型字段里，明确属于「势力」的取值（AI 生成时写法五花八门，这里尽量收全） */
const FACTION_TYPES = new Set([
  '宗门', '修仙宗门', '魔道宗门', '中立宗门', '隐世宗门', '门派', '门派势力', '道门', '佛门', '魔门',
  '正派', '邪派', '教派', '帮派', '世家', '修仙世家', '商会', '商会组织', '商行', '财团',
  '散修联盟', '散修组织', '妖族势力', '妖盟', '魔道势力', '王朝', '朝堂', '军团', '军阀',
  '组织', '公司', '集团', '协会', '公国', '避难所', '佣兵团', '势力',
])

/** 「没有门派」的各种写法：不能当成势力名，也不能当成归属 */
const NO_FACTION_NAMES = new Set([
  '', '无', '无势力', '无宗门', '无门无派', '无门派', '散修', '散人', '未加入',
  '未入门派', '路人', '路人甲', '普通路人', '村民', '百姓', '民众', '无关',
  '-', '—', '/', '未知', '不详',
])

/** 归一化势力名：散修/无门派/路人一律返回空串 */
export function normalizeFactionName(raw: unknown): string {
  const s = String(raw ?? '').trim()
  return NO_FACTION_NAMES.has(s) ? '' : s
}

/** 是不是「没有门派」的这一类（散修、路人、大爷大妈……） */
export function isFactionless(raw: unknown): boolean {
  return normalizeFactionName(raw) === ''
}

/** 名字看起来是不是地理实体 / 行政区（国家、省、市、州、山川湖海…） */
export function isGeographicName(raw: unknown): boolean {
  const name = String(raw ?? '').trim()
  if (!name) return false
  if (ADMIN_GEO_SUFFIX.test(name)) return true
  // 势力强特征优先于软地理后缀：「青云山庄」「天机阁」不该因为含「山」被误杀
  if (FACTION_SUFFIX.test(name)) return false
  return SOFT_GEO_SUFFIX.test(name)
}

/**
 * 名字看起来是不是势力。
 * 顺序很重要：先排地理/行政区，再看势力特征，最后对软地理后缀判否。
 */
export function looksLikeFactionName(raw: unknown): boolean {
  const name = String(raw ?? '').trim()
  if (!name || isFactionless(name)) return false
  if (isGeographicName(name)) return false
  if (FACTION_SUFFIX.test(name)) return true
  return false
}

/** 判断一条「势力信息」记录是否真的是势力（类型优先，其次看势力特征字段，最后看名字） */
export function isRealFaction(entry: { 名称?: unknown; 类型?: unknown } | null | undefined): boolean {
  if (!entry) return false
  const name = normalizeFactionName(entry.名称)
  if (!name) return false

  const e = entry as any
  const type = String(entry.类型 ?? '').trim()

  // 国家级/行政区的类型直接否决，哪怕它带着「领导层」也不能算宗门
  if (type && NON_FACTION_TYPES.has(type)) return false
  if (type && FACTION_TYPES.has(type)) return true

  // 有宗门系统才有的字段，说明剧情里真的把它当势力登记过
  const hasFactionPayload = !!(
    e.领导层 || e.leadership || e.成员数量 || e.人员名册 ||
    (Array.isArray(e.加入条件) && e.加入条件.length) || e.可否加入 === true
  )
  if (hasFactionPayload) return true

  // 没类型、没字段：只能靠名字。名字像个地名就当区域，不冒充势力
  return looksLikeFactionName(name)
}

/**
 * 把 worldInfo.势力信息 里混进去的国家/行政区/地名搬到 区域信息。
 *
 * 老存档是旧导入逻辑写坏的（105 条「海南省」「加利福利亚州」），
 * 这里不动存档文件的其它内容，只做一次搬运 —— 势力页、AI 提示词、
 * 势力统计从此都读不到这些地名，但地图仍然能按 区域边界 把它们画出来。
 *
 * @returns 是否发生了改动（true 表示调用方应该顺手存一次档）
 */
export function demoteGeographicFactions(worldInfo: any): boolean {
  if (!worldInfo || typeof worldInfo !== 'object') return false
  const list = worldInfo.势力信息
  if (!Array.isArray(list) || !list.length) return false

  const keep: any[] = []
  const moved: any[] = []
  for (const f of list) {
    if (isRealFaction(f)) keep.push(f)
    else moved.push({ ...f, 类型: '地区', 区域边界: f?.区域边界 || f?.势力范围 || f?.territoryBounds })
  }
  if (!moved.length) return false

  worldInfo.势力信息 = keep
  worldInfo.区域信息 = [...(Array.isArray(worldInfo.区域信息) ? worldInfo.区域信息 : []), ...moved]
  return true
}
