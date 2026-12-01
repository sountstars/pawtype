// AI 编程助手(Claude Code / Codex)的状态汇总:可能同时开着好几个会话,
// 有一个在等你确认就算「等确认」,否则有一个在干活就算「干活中」

export type AgentSource = 'claude' | 'codex'
export type AgentState = 'idle' | 'working' | 'waiting'

/** Rust 端转过来的单条事件 */
export interface AgentEvent {
  source: AgentSource
  state: 'working' | 'waiting' | 'done' | 'ended'
  session: string
  /** 等确认时是哪个工具 */
  detail: string
}

interface Session {
  source: AgentSource
  state: 'working' | 'waiting'
  detail: string
  at: number
}

/** 干活中超过这么久没有新事件,当它已经停了(助手被强退时收不到 Stop) */
export const WORKING_STALE_MS = 10 * 60_000
/** 等确认超过这么久还没人理,也当它没了,免得猫一直举着爪子 */
export const WAITING_STALE_MS = 60 * 60_000

export interface AgentSummary {
  state: AgentState
  source: AgentSource | null
  detail: string
  /** 正在干活 / 等确认的会话数 */
  sessions: number
}

/** update 的结果:这条事件让整体状态发生了什么变化,猫据此出提醒 */
export type AgentChange = 'started' | 'waiting' | 'done' | null

export class AgentTracker {
  private sessions = new Map<string, Session>()

  /** 收一条事件,返回需要提醒的变化 */
  update(e: AgentEvent, now: number): AgentChange {
    const before = this.summary(now).state
    const key = `${e.source}:${e.session || 'default'}`
    const prev = this.sessions.get(key)
    switch (e.state) {
      case 'working':
        this.sessions.set(key, { source: e.source, state: 'working', detail: '', at: now })
        break
      case 'waiting':
        this.sessions.set(key, { source: e.source, state: 'waiting', detail: e.detail, at: now })
        break
      case 'done':
      case 'ended':
        this.sessions.delete(key)
        break
    }
    const after = this.summary(now).state
    if (e.state === 'waiting' && prev?.state !== 'waiting') return 'waiting'
    // 「干完了」只在这个会话之前确实在忙时提醒一次:会话结束、重复的 Stop 都不再喵
    if (e.state === 'done' && prev) return 'done'
    if (before === 'idle' && after === 'working') return 'started'
    return null
  }

  summary(now: number): AgentSummary {
    for (const [key, s] of this.sessions) {
      const limit = s.state === 'waiting' ? WAITING_STALE_MS : WORKING_STALE_MS
      if (now - s.at > limit) this.sessions.delete(key)
    }
    const all = [...this.sessions.values()]
    const waiting = all.filter((s) => s.state === 'waiting').sort((a, b) => b.at - a.at)[0]
    const working = all.filter((s) => s.state === 'working').sort((a, b) => b.at - a.at)[0]
    const top = waiting ?? working
    return {
      state: waiting ? 'waiting' : working ? 'working' : 'idle',
      source: top?.source ?? null,
      detail: waiting?.detail ?? '',
      sessions: all.length,
    }
  }

  clear() {
    this.sessions.clear()
  }
}

export const agentName = (source: AgentSource | null) => (source === 'codex' ? 'Codex' : 'Claude')
