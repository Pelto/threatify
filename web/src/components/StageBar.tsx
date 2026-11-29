import type { Issue } from '@core/model/issues.js'
import type { Comment, Stage, Status, Triage } from '@core/review/store.js'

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

/** What the agent does after a stage change; other rounds keep the generic text. */
const WORKING_TEXT: Partial<Record<Stage, string>> = {
  threats: 'Agent is identifying threats…',
  mitigations: 'Agent is proposing mitigations…',
}

const statusText = (status: Status, toStage?: Stage) =>
  (status === 'agent-working' && toStage && WORKING_TEXT[toStage]) || STATUS_TEXT[status]

const ACTIONS: Partial<Record<Stage, { label: string; to: Stage }>> = {
  model: { label: 'Model looks right → Threats', to: 'threats' },
  threats: { label: 'Threats triaged → Mitigations', to: 'mitigations' },
  mitigations: { label: 'Finish', to: 'done' },
}

export type StageChange = { type: 'stage-change'; toStage: Stage; comments: Comment[]; triage: Triage[] }

export type StageBarProps = {
  stage: Stage
  status: Status
  /** Target of the stage change the agent is working on, if any. */
  toStage?: Stage
  issues?: Issue[]
  /** The tab being looked at; defaults to the server's stage. */
  view?: Stage
  comments?: Comment[]
  triage?: Triage[]
  onView?: (stage: Stage) => void
  onSubmit?: (change: StageChange) => void
}

export function StageBar({ stage, status, toStage, issues = [], view = stage, comments = [], triage = [], onView, onSubmit }: StageBarProps) {
  const errors = issues.filter(i => i.level === 'error')
  const reached = (id: Stage) => id === stage || STAGES.findIndex(s => s.id === id) < STAGES.findIndex(s => s.id === stage) || stage === 'done'
  const ready = status === 'awaiting-user'
  const go = (toStage: Stage) => onSubmit?.({ type: 'stage-change', toStage, comments, triage })
  const action = view === stage ? ACTIONS[stage] : undefined
  const unsent = comments.length + triage.length
  const back = stage === 'done' ? undefined : STAGES.find(s => s.id === view && view !== stage && reached(s.id))
  return (
    <>
      <div className="stagebar">
        <nav className="stages" aria-label="Stage">
          {STAGES.map((s, i) => (
            <span key={s.id}>
              {i > 0 && <span className="sep"> › </span>}
              <button type="button" className="tab" aria-current={s.id === view ? 'page' : undefined} disabled={!reached(s.id)} onClick={() => onView?.(s.id)}>
                {s.id === view ? <b>{s.label}</b> : s.label}
              </button>
            </span>
          ))}
        </nav>
        {action && <button type="button" className="primary" disabled={!ready} onClick={() => go(action.to)}>{action.label}</button>}
        {back && <button type="button" className="primary" disabled={!ready} onClick={() => go(back.id)}>Return to {back.label}{unsent > 0 && ` (sends ${unsent} pending)`}</button>}
        {unsent > 0 && <span className="unsent">{unsent} unsent</span>}
        <span className={`status status-${status}`}>{statusText(status, toStage)}</span>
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
