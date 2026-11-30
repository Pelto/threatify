import type { Model } from '@core/model/schema.js'
import { threadInModel, threadStatus } from '@core/review/threadModel.js'
import type { Change, Stage, ThreadsFile, reviewStatus } from '@core/review/threads.js'

export type AgentWork = {
  /** Target of the stage change the agent has not yet answered. */
  toStage?: Stage
  /** When that stage change was posted (ISO time). */
  since?: string
}

/** What the agent is busy with, from the server's status; undefined when it has nothing queued. */
export function agentWork(current: ReturnType<typeof reviewStatus>): AgentWork | undefined {
  if (current.pendingStage) return { toStage: current.pendingStage.toStage, since: current.pendingStage.since }
  return current.working > 0 ? {} : undefined
}

const isUndecided = (c: Change) => !c.decision && !c.stale

/** Threats stage may be left when the agent has answered the stage event, no proposed threat awaits a decision, and no threat is open. */
export function threatsGate(model: Model, f: ThreadsFile): boolean {
  const event = f.events.filter(e => e.toStage === 'threats' && !e.superseded).at(-1)
  if (!event?.answeredBy) return false
  const stageThread = f.threads.find(t => t.target.type === 'stage' && t.target.stage === 'threats')
  const pendingAdd = stageThread?.messages.some(m =>
    m.changes?.some(c => isUndecided(c) && c.ops.some(o => o.op === 'add' && o.entity === 'threat')),
  )
  return !pendingAdd && !model.threats.some(t => t.status === 'open')
}

/** Header counts: threads still open, and proposed changes nobody has decided. */
export function reviewCounts(model: Model | null, f: ThreadsFile): { unresolved: number; undecided: number } {
  const unresolved = f.threads.filter(t => t.messages.length > 0 && (!model || threadInModel(model, t.target)) && threadStatus(t, model) !== 'resolved').length
  const undecided = f.threads.reduce((n, t) => n + t.messages.reduce((k, m) => k + (m.changes?.filter(isUndecided).length ?? 0), 0), 0)
  return { unresolved, undecided }
}
