import { ENTITY_COLLECTION, type Model } from '../model/schema.js'
import type { Message, Thread, ThreadTarget } from './threads.js'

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

export type ThreadStatus = 'idle' | 'queued' | 'replying' | 'resolved'

/** Whether the thread counts as resolved: a threat thread follows the threat's triage, other threads their `resolved` flag. */
export function isThreadResolved(t: Thread, model: Model | null): boolean {
  if (t.target.type === 'threat') {
    const target = t.target
    const threat = 'id' in target ? model?.threats.find(x => x.id === target.id) : undefined
    if (threat) return threat.status !== 'open'
  }
  return t.resolved
}

/** Display status: a pending question (queued/replying) wins over resolved, so it is never hidden. */
export function threadStatus(t: Thread, model: Model | null): ThreadStatus {
  const q = queueState(t)
  if (q !== 'idle') return q
  return isThreadResolved(t, model) ? 'resolved' : 'idle'
}

function queueState(t: Thread): 'idle' | 'queued' | 'replying' {
  const asked = t.messages.filter(isAskedOfAgent)
  const stale = t.messages.flatMap(m => m.changes ?? []).filter(c => c.stale && !c.stale.answeredBy)
  if (asked.length === 0 && stale.length === 0) return 'idle'
  return asked.some(m => m.pickedUpAt) || stale.some(c => c.stale!.pickedUpAt) ? 'replying' : 'queued'
}

/** False for an item thread whose item is no longer in the model; canvas and stage threads are always on the page. */
export function threadInModel(model: Model, target: ThreadTarget): boolean {
  if (target.type === 'canvas' || target.type === 'stage') return true
  return (model[ENTITY_COLLECTION[target.type]] as { id: string }[]).some(e => e.id === target.id)
}
