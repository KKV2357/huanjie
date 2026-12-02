/**
 * 回合 AI 步骤追踪
 *
 * [本地增强] 记录一个回合内依次发生的 AI 调用步骤（检索门控 → 向量检索 →
 * 正文生成 → 指令提取 → 输出质检），供顶栏小框展示"当前正在调用哪个模型
 * 做哪一步"；点击可展开本回合步骤清单与各自用时。全部步骤结束后延迟自动
 * 消失，用户发送下一条消息时重新开始记录。
 */
import { defineStore } from 'pinia'

export interface AiStep {
  id: number
  /** 步骤名：正文生成 / 指令提取 / 检索门控 / 向量检索 / 输出质检… */
  label: string
  /** 模型显示名：主 / 副 / Jev / 向量… */
  model: string
  start: number
  end: number | null
  failed: boolean
  /** 失败原因/备注（如「超时 15000ms」），面板悬停与失败行会展示 */
  note?: string
}

let seq = 0
/** 全部步骤结束后延迟多久自动隐藏 */
const AUTO_HIDE_MS = 1500

export const useAiStepStore = defineStore('aiStep', {
  state: () => ({
    steps: [] as AiStep[],
    visible: false,
    _hideTimer: null as ReturnType<typeof setTimeout> | null,
  }),

  getters: {
    /** 当前正在执行的步骤（可能有多个并发，取最早开始的） */
    currentStep(state): AiStep | undefined {
      const running = state.steps.filter((s) => s.end === null)
      return running.length ? running[0] : undefined
    },
    allDone(state): boolean {
      return state.steps.length > 0 && !state.steps.some((s) => s.end === null)
    },
  },

  actions: {
    /** 用户发送输入、开始新回合：清空上回合记录并重新显示 */
    beginRound() {
      if (this._hideTimer) {
        clearTimeout(this._hideTimer)
        this._hideTimer = null
      }
      this.steps = []
      this.visible = true
    },

    /** 记录一个步骤开始，返回步骤 id */
    begin(label: string, model: string): number {
      const id = ++seq
      this.steps.push({ id, label, model, start: Date.now(), end: null, failed: false })
      if (this._hideTimer) {
        clearTimeout(this._hideTimer)
        this._hideTimer = null
      }
      this.visible = true
      return id
    },

    /** 步骤结束 */
    end(id: number, failed = false, note?: string) {
      const s = this.steps.find((x) => x.id === id)
      if (!s || s.end !== null) return
      s.end = Date.now()
      s.failed = failed
      if (note) s.note = note
      this.scheduleHide()
    },

    /** 全部结束后延迟隐藏 */
    scheduleHide() {
      if (this.steps.some((s) => s.end === null)) return
      if (this._hideTimer) clearTimeout(this._hideTimer)
      this._hideTimer = setTimeout(() => {
        this.visible = false
        this._hideTimer = null
      }, AUTO_HIDE_MS)
    },
  },
})

/** 安全取 store（pinia 未就绪时返回 null，埋点绝不影响主流程） */
export function tryUseAiStepStore() {
  try {
    return useAiStepStore()
  } catch {
    return null
  }
}
