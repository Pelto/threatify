import type { Model } from '@core/model/schema.js'
import { isThreadResolved, threadInModel, threadStatus } from '@core/review/threadModel.js'
import type { Change, Stage, Thread, ThreadsFile, reviewStatus } from '@core/review/threads.js'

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
  const live = f.threads.filter(t => !model || threadInModel(model, t.target)) // orphan threads render read-only
  const unresolved = live.filter(t => t.messages.length > 0 && !isThreadResolved(t, model)).length
  const undecided = live.reduce((n, t) => n + t.messages.reduce((k, m) => k + (m.changes?.filter(isUndecided).length ?? 0), 0), 0)
  return { unresolved, undecided }
}

/** A thread the agent has answered that now waits for the user, as listed in the header. */
export type AwaitingEntry = {
  /** Thread id. */
  id: string
  /** Where the thread lives, e.g. `element orders-fn`, `T3 · <title>`, `Canvas pin near orders-fn`, `threats stage`. */
  label: string
  /** First line of the agent's latest message. */
  excerpt: string
  /** The stage tab the thread is shown on. */
  stage: Stage
}

function entryFor(model: Model | null, t: Thread): Omit<AwaitingEntry, 'excerpt'> {
  const target = t.target
  if (target.type === 'canvas') return { id: t.id, label: target.anchor ? `Canvas pin near ${target.anchor.id}` : 'Canvas pin', stage: 'model' }
  if (target.type === 'stage') return { id: t.id, label: `${target.stage} stage`, stage: target.stage }
  if (target.type === 'threat' || target.type === 'mitigation') {
    const items: { id: string; title: string }[] = target.type === 'threat' ? model?.threats ?? [] : model?.mitigations ?? []
    const title = items.find(x => x.id === target.id)?.title
    return { id: t.id, label: title ? `${target.id} · ${title}` : target.id, stage: target.type === 'threat' ? 'threats' : 'mitigations' }
  }
  return { id: t.id, label: `${target.type} ${target.id}`, stage: 'model' }
}

const firstLine = (text: string) => (text.split('\n').map(l => l.replace(/^[\s#>*\-]+/, '').trim()).find(Boolean) ?? '')

/** Threads awaiting the user (the agent answered, not resolved), latest answer first; orphan threads are left out. */
export function awaitingEntries(model: Model | null, f: ThreadsFile): AwaitingEntry[] {
  const last = (t: Thread) => t.messages.filter(m => m.author === 'agent').at(-1)
  return f.threads
    .filter(t => (!model || threadInModel(model, t.target)) && threadStatus(t, model, f.events) === 'awaiting')
    .map(t => ({ t, reply: last(t)! }))
    .sort((a, b) => b.reply.at.localeCompare(a.reply.at))
    .map(({ t, reply }) => ({ ...entryFor(model, t), excerpt: firstLine(reply.text) }))
}
