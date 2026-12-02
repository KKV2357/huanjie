/**
 * 势力登记的「延迟一回合」队列
 *
 * 背景：`checkTurnInfoGate` 原本只在分步模式下、拿到第 1 步正文之后调用，
 * 判到势力信息才给第 2 步注入登记指令。一次性生成没有第 2 步可注入，
 * 而正文模型按次计费、不能为了门控多发一次请求。
 *
 * 折中：本回合用真实正文判定，判到就排进队列，**下一回合**的请求里补登记。
 * 玩家输入判不出来也没关系——判定依据是正文而不是输入，所以不会漏，只会晚一回合。
 *
 * 存储是覆盖 + 按位合并：连续多回合都有信息时，三项布尔取并集，
 * 一次注入就能把所有待补的内容说清，不会因为覆盖而丢掉前一轮。
 */

export interface PendingTurnInfo {
  /** 最近一次被判出的时间 */
  at: string
  /** 透露了势力成员信息（姓名/职位/修为） */
  memberInfo: boolean
  /** 透露了势力档案新信息（规模/立场/特色/所在地/事件） */
  factionDesc: boolean
  /** 有人物上场/离场/死亡或重大状态变化 */
  npcPresence: boolean
  /**
   * 上一回合正文摘录（最多 400 字）。
   * 补录时一并带上，否则模型看不到上一回合到底写了什么，只能靠摘要猜，容易漏登记或编造。
   */
  excerpt: string
}

const KEY = 'huanjie_pending_turn_info_v1'

export function peekTurnInfo(): PendingTurnInfo | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (!p || typeof p !== 'object') return null
    if (!p.memberInfo && !p.factionDesc && !p.npcPresence) return null
    return {
      at: String(p.at || ''),
      memberInfo: p.memberInfo === true,
      factionDesc: p.factionDesc === true,
      npcPresence: p.npcPresence === true,
      excerpt: String(p.excerpt || '')
    }
  } catch {
    return null
  }
}

/** 入队；已有待补条目时按位合并，避免连续回合互相覆盖 */
export function enqueueTurnInfo(info: Omit<PendingTurnInfo, 'at' | 'excerpt'> & { excerpt?: string }): PendingTurnInfo | null {
  const prev = peekTurnInfo()
  const next: PendingTurnInfo = {
    at: new Date().toISOString(),
    memberInfo: (prev?.memberInfo || info.memberInfo) === true,
    factionDesc: (prev?.factionDesc || info.factionDesc) === true,
    npcPresence: (prev?.npcPresence || info.npcPresence) === true,
    excerpt: (info.excerpt || prev?.excerpt || '').slice(0, 400)
  }
  if (!next.memberInfo && !next.factionDesc && !next.npcPresence) return null
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* localStorage 不可用就当没排队，不影响本回合 */
  }
  return next
}

export function clearTurnInfo(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}
