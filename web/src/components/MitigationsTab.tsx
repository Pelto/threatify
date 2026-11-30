import type { Model } from '@core/model/schema.js'
import { AgentWorking } from './AgentWorking.js'
import { Thread } from './Thread.js'
import type { useThreads } from '../useThreads.js'

export type MitigationsTabProps = {
  model: Model
  threads: ReturnType<typeof useThreads>
  readOnly?: boolean
  onSelectThreat?: (id: string) => void
  /** The agent is proposing mitigations (pending stage change to mitigations). */
  working?: boolean
  /** When that stage change was posted, for the elapsed counter. */
  since?: string
}

export function MitigationsTab({ model, threads, readOnly, onSelectThreat, working, since }: MitigationsTabProps) {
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
          <Thread target={{ type: 'mitigation', id: m.id }} thread={threads.forTarget({ type: 'mitigation', id: m.id })} model={model} readOnly={readOnly} actions={threads} />
        </div>
      ))}
    </div>
  )
}
