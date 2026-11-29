import type { RoundInfo, Stage, Status } from '@core/review/store.js'

export type AgentWork = {
  /** Target of the pending stage change; absent for a comment round. */
  toStage?: Stage
  /** When the pending round was submitted (ISO time). */
  since?: string
}

/** What the agent is busy with, from the latest round; undefined when it is not working. */
export function agentWork(status: Status, rounds: RoundInfo[]): AgentWork | undefined {
  if (status !== 'agent-working' && status !== 'drafting') return undefined
  const s = rounds.at(-1)?.submission
  if (!s) return {}
  return { ...(s.type === 'stage-change' && s.toStage ? { toStage: s.toStage } : {}), since: s.submittedAt }
}
