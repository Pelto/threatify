import { ENTITY_COLLECTION, type Model } from '../model/schema.js'
import type { Message, StageEvent, Thread, ThreadTarget } from './threads.js'

// Pure (no Node imports) so the web bundle can import it without pulling in fs.

export const EXPLAIN_TEXT: Record<'threat' | 'mitigation' | 'element' | 'flow' | 'boundary', string> = {
  threat: 'How would this attack materialize?',
  mitigation: 'How does this change stop the attack, and what does it leave uncovered?',
  element: 'What is this, how does it work here, and what about it matters for security?',
  flow: 'What is this, how does it work here, and what about it matters for security?',
  boundary: 'What is this, how does it work here, and what about it matters for security?',
}

/** A user message or a notify event the agent has not answered yet. */
export const isAskedOfAgent = (m: Message): boolean => !m.answeredBy && (m.author === 'user' || (m.author === 'event' && m.notify === true))

/** `awaiting`: the agent has answered and the thread waits for the user to reply or resolve it. */
export type ThreadStatus = 'idle' | 'queued' | 'replying' | 'awaiting' | 'resolved'

/** Whether the thread counts as resolved: a threat thread follows the threat's triage, other threads their `resolved` flag. */
export function isThreadResolved(t: Thread, model: Model | null): boolean {
  if (t.target.type === 'threat') {
    const target = t.target
    const threat = 'id' in target ? model?.threats.find(x => x.id === target.id) : undefined
    if (threat) return threat.status !== 'open'
  }
  return t.resolved
}

/**
 * Display status, in order of precedence: a pending question (queued/replying) is never hidden; then resolved;
 * then awaiting when the agent spoke last (event lines do not count). Pass the stage events so that a stage
 * thread whose stage change the agent is still answering counts as pending, not awaiting.
 */
export function threadStatus(t: Thread, model: Model | null, events: StageEvent[] = []): ThreadStatus {
  const q = queueState(t, events)
  if (q !== 'idle') return q
  if (isThreadResolved(t, model)) return 'resolved'
  return t.messages.filter(m => m.author !== 'event').at(-1)?.author === 'agent' ? 'awaiting' : 'idle'
}

function queueState(t: Thread, events: StageEvent[]): 'idle' | 'queued' | 'replying' {
  const asked = t.messages.filter(isAskedOfAgent)
  const stale = t.messages.flatMap(m => m.changes ?? []).filter(c => c.stale && !c.stale.answeredBy)
  const target = t.target
  const stage = target.type === 'stage' ? events.filter(e => e.toStage === target.stage && !e.answeredBy && !e.superseded) : []
  if (asked.length === 0 && stale.length === 0 && stage.length === 0) return 'idle'
  return asked.some(m => m.pickedUpAt) || stale.some(c => c.stale!.pickedUpAt) || stage.some(e => e.pickedUpAt) ? 'replying' : 'queued'
}

/** False for an item thread whose item is no longer in the model; canvas and stage threads are always on the page. */
export function threadInModel(model: Model, target: ThreadTarget): boolean {
  if (target.type === 'canvas' || target.type === 'stage') return true
  return (model[ENTITY_COLLECTION[target.type]] as { id: string }[]).some(e => e.id === target.id)
}

/** A proposed change nobody has decided and that still applies. */
export const isUndecided = (c: { decision?: unknown; stale?: unknown }): boolean => !c.decision && !c.stale

/** True when the thread holds a proposed change that still waits for a decision. */
export const hasUndecided = (t: Thread): boolean => t.messages.some(m => (m.changes ?? []).some(isUndecided))

/**
 * Why the review cannot move from threats to mitigations yet, one line per reason; empty when it can.
 * The agent must have answered the threats stage event, no threat proposed in the threats stage thread may be
 * undecided, and no threat may be open. The page and the CLI share this rule.
 */
export function threatsBlockers(model: Model, f: { threads: Thread[]; events: StageEvent[] }): string[] {
  const out: string[] = []
  const event = f.events.filter(e => e.toStage === 'threats' && !e.superseded).at(-1)
  if (!event?.answeredBy) out.push('the agent has not finished proposing threats')
  const stageThread = f.threads.find(t => t.target.type === 'stage' && t.target.stage === 'threats')
  for (const m of stageThread?.messages ?? []) {
    for (const c of m.changes ?? []) {
      if (!isUndecided(c)) continue
      const ids = c.ops.flatMap(o => (o.op === 'add' && o.entity === 'threat' ? [String((o.value as { id?: unknown } | null)?.id ?? '?')] : []))
      if (ids.length) out.push(`proposed threat ${ids.join(', ')} (${c.id}) is undecided`)
    }
  }
  for (const t of model.threats) if (t.status === 'open') out.push(`threat ${t.id} is open`)
  return out
}
