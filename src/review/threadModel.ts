import type { Model } from '../model/schema.js'
import type { Message, Thread } from './threads.js'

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

export function threadStatus(t: Thread, model: Model | null): ThreadStatus {
  if (t.target.type === 'threat') {
    const target = t.target
    const threat = 'id' in target ? model?.threats.find(x => x.id === target.id) : undefined
    if (threat) return threat.status !== 'open' ? 'resolved' : queueState(t)
  }
  return t.resolved ? 'resolved' : queueState(t)
}

function queueState(t: Thread): 'idle' | 'queued' | 'replying' {
  const asked = t.messages.filter(isAskedOfAgent)
  const stale = t.messages.some(m => m.changes?.some(c => c.stale && !c.stale.answeredBy))
  if (asked.length === 0 && !stale) return 'idle'
  return asked.some(m => m.pickedUpAt) ? 'replying' : 'queued'
}
