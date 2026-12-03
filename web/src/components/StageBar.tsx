import { useEffect, useRef, useState } from 'react'
import type { Issue } from '@core/model/issues.js'
import type { Stage } from '@core/review/threads.js'

const STAGES: { id: Stage; label: string }[] = [
  { id: 'model', label: 'Model' },
  { id: 'threats', label: 'Threats' },
  { id: 'mitigations', label: 'Mitigations' },
]

const ACTIONS: Partial<Record<Stage, { label: string; to: Stage }>> = {
  model: { label: 'Model looks right → Threats', to: 'threats' },
  threats: { label: 'Threats triaged → Mitigations', to: 'mitigations' },
  mitigations: { label: 'Finish', to: 'done' },
}

const NOT_LISTENING_MS = 30_000
const TICK_MS = 5_000

export type StageBarProps = {
  stage: Stage
  status: 'drafting' | 'agent-working' | 'awaiting-user'
  /** Items the agent has not answered yet. */
  working: number
  /** Items it has not picked up yet; the agent is only 'not listening' when these wait. */
  queued: number
  /** mtime of review/.listening; null when the agent has never listened. */
  listeningAt: string | null
  issues?: Issue[]
  /** The tab being looked at; defaults to the server's stage. */
  view?: Stage
  gate: { threatsDone: boolean }
  /** Open threads and undecided changes; shown on the action buttons, never blocking. */
  unresolved: number
  undecided: number
  onView?: (stage: Stage) => void
  onStage?: (toStage: Stage) => void
}

function statusText(status: StageBarProps['status'], working: number): string {
  if (status === 'drafting') return 'Agent is drafting the model…'
  if (working > 0) return `Agent is working on ${working} ${working === 1 ? 'item' : 'items'}…`
  return 'Waiting for you'
}

const countText = (unresolved: number, undecided: number) =>
  [unresolved > 0 && `${unresolved} unresolved`, undecided > 0 && `${undecided} undecided`].filter(Boolean).map(t => ` · ${t}`).join('')

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Inline confirmation before the irreversible Finish; states what will be lost. */
function FinishConfirm({ unresolved, undecided, onConfirm, onCancel }: { unresolved: number; undecided: number; onConfirm: () => void; onCancel: () => void }) {
  const primary = useRef<HTMLButtonElement>(null)
  useEffect(() => primary.current?.focus(), [])
  const lost = [
    undecided > 0 && `${plural(undecided, 'proposed change is', 'proposed changes are')} still undecided and will not be applied.`,
    unresolved > 0 && `${plural(unresolved, 'thread is', 'threads are')} still open.`,
  ].filter(Boolean)
  return (
    <div className="banner-confirm" role="alertdialog" aria-labelledby="finish-title" onKeyDown={e => e.key === 'Escape' && onCancel()}>
      <strong id="finish-title">Finish the review?</strong>
      <p>{[...lost, 'Finishing ends the review; the page becomes read-only.'].join(' ')}</p>
      <div className="confirm-actions">
        <button type="button" className="primary" ref={primary} onClick={onConfirm}>Finish anyway</button>
        <button type="button" onClick={onCancel}>Keep reviewing</button>
      </div>
    </div>
  )
}

/** True when `listeningAt` is missing or older than 30 s; re-evaluated every 5 s. */
function useNotListening(listeningAt: string | null, active: boolean): boolean {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(id)
  }, [active])
  if (!active) return false
  return listeningAt === null || now - Date.parse(listeningAt) > NOT_LISTENING_MS
}

export function StageBar({ stage, status, working, queued, listeningAt, issues = [], view = stage, gate, unresolved, undecided, onView, onStage }: StageBarProps) {
  const errors = issues.filter(i => i.level === 'error')
  const reached = (id: Stage) => id === stage || STAGES.findIndex(s => s.id === id) < STAGES.findIndex(s => s.id === stage) || stage === 'done'
  const drafting = status === 'drafting'
  const notListening = useNotListening(listeningAt, queued > 0 && !drafting)
  const [confirming, setConfirming] = useState(false)
  const action = view === stage ? ACTIONS[stage] : undefined
  const gated = stage === 'threats' && !gate.threatsDone
  const counts = stage === 'threats' ? '' : countText(unresolved, undecided)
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
        {action && (
          <button type="button" className="primary" disabled={drafting || gated} title={gated ? 'Triage every open threat and decide proposed threats first' : undefined} onClick={() => (action.to === 'done' ? setConfirming(true) : onStage?.(action.to))}>
            {action.label}{counts}
          </button>
        )}
        {back && <button type="button" className="primary" disabled={drafting} onClick={() => onStage?.(back.id)}>Return to {back.label}</button>}
        <span className={`status status-${status}`}>{statusText(status, working)}</span>
        {notListening && <span className="status not-listening" role="status">Agent is not listening</span>}
      </div>
      {confirming && action?.to === 'done' && (
        <FinishConfirm unresolved={unresolved} undecided={undecided} onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); onStage?.('done') }} />
      )}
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
