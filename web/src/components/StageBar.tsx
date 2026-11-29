import type { Issue } from '@core/model/issues.js'
import type { Stage, Status } from '@core/review/store.js'

const STAGES: { id: Stage; label: string }[] = [
  { id: 'model', label: 'Model' },
  { id: 'threats', label: 'Threats' },
  { id: 'mitigations', label: 'Mitigations' },
]

const STATUS_TEXT: Record<Status, string> = {
  drafting: 'Agent is drafting the model…',
  'agent-working': 'Agent is working on your comments…',
  'awaiting-decisions': 'Proposal ready — review it',
  'awaiting-user': 'Waiting for you',
}

export function StageBar({ stage, status, issues = [] }: { stage: Stage; status: Status; issues?: Issue[] }) {
  const errors = issues.filter(i => i.level === 'error')
  return (
    <>
      <div className="stagebar">
        <nav className="stages" aria-label="Stage">
          {STAGES.map((s, i) => (
            <span key={s.id}>
              {i > 0 && <span className="sep"> › </span>}
              {s.id === stage ? <b>{s.label}</b> : <span>{s.label}</span>}
            </span>
          ))}
        </nav>
        <span className={`status status-${status}`}>{STATUS_TEXT[status]}</span>
      </div>
      {errors.length > 0 && (
        <div className="banner-error" role="alert">
          <strong>{errors.length} problem{errors.length > 1 ? 's' : ''} in the model</strong>
          <ul>
            {errors.map((e, i) => (
              <li key={i}>
                <code>{e.path}</code> {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
