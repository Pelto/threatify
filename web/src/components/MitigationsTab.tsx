import type { CommentTarget } from '@core/review/store.js'
import type { Model } from '@core/model/schema.js'
import { AgentWorking } from './AgentWorking.js'

export type MitigationsTabProps = {
  model: Model
  onComment: (target: CommentTarget) => void
  onSelectThreat?: (id: string) => void
  /** The agent is proposing mitigations (pending stage change to mitigations). */
  working?: boolean
  /** When that round was submitted, for the elapsed counter. */
  since?: string
}

export function MitigationsTab({ model, onComment, onSelectThreat, working, since }: MitigationsTabProps) {
  const spinner = working && <AgentWorking label="Agent is proposing mitigations…" since={since} />
  if (model.mitigations.length === 0) return spinner || <p className="muted">No mitigations proposed yet.</p>
  return (
    <div className="mitigations">
      {spinner}
      {model.mitigations.map(m => (
        <div key={m.id} className={`thr thr-${m.priority === 'high' ? 'h' : m.priority === 'med' ? 'm' : 'l'}`} data-mitigation={m.id}>
          <h5>{m.id} · {m.title}</h5>
          <div>
            <span className="chip">{m.priority} priority</span>
            {m.owner && <span className="chip">owner {m.owner}</span>}
            {m.threats.map(id => (
              <button key={id} type="button" className="chip chip-link" aria-label={id} title={`Show ${id} in Threats`} onClick={() => onSelectThreat?.(id)}>{id}</button>
            ))}
            {m.targets.map(id => <span key={id} className="chip"><code>{id}</code></span>)}
          </div>
          <p>{m.description}</p>
          <div className="lbl">change</div>
          <pre className="change">{m.change}</pre>
          <div className="btns"><button type="button" onClick={() => onComment({ type: 'mitigation', id: m.id })}>Comment</button></div>
        </div>
      ))}
    </div>
  )
}
