import { useState } from 'react'
import type { Model, Threat } from '@core/model/schema.js'
import { EvidenceList } from './EvidenceList.js'
import { AgentWorking } from './AgentWorking.js'
import { Thread } from './Thread.js'
import type { useThreads } from '../useThreads.js'

type TriageInput = { threat: string; status: 'mitigate' | 'accepted' | 'not-applicable'; rationale?: string }

const GROUPS: [Threat['status'], string][] = [
  ['open', 'Open'],
  ['mitigate', 'Mitigate'],
  ['accepted', 'Accepted'],
  ['not-applicable', 'Not applicable'],
  ['mitigated', 'Mitigated'],
]
const STRIDE = { S: 'Spoofing', T: 'Tampering', R: 'Repudiation', I: 'Info disclosure', D: 'DoS', E: 'Elevation' } as const

/** Card/count colour class: impact while the threat still matters, green or grey once it is dealt with. */
export function severity(t: Threat): 'h' | 'm' | 'l' | 'ok' | 'na' {
  if (t.status === 'mitigated') return 'ok'
  if (t.status === 'not-applicable') return 'na'
  return t.impact === 'high' ? 'h' : t.impact === 'med' ? 'm' : 'l'
}

export type ThreatsTabProps = {
  model: Model
  threads: ReturnType<typeof useThreads>
  /** Applies to model.yaml immediately. */
  onTriage: (t: TriageInput) => Promise<void>
  readOnly?: boolean
  selected?: string
  onSelect?: (id: string) => void
  /** The agent is identifying threats (pending stage change to threats). */
  working?: boolean
  /** When that stage change was posted, for the elapsed counter. */
  since?: string
}

type CardProps = Pick<ThreatsTabProps, 'model' | 'threads' | 'onTriage' | 'onSelect' | 'readOnly'> & { t: Threat; selected: boolean }

function ThreatCard({ t, model, threads, selected, onTriage, onSelect, readOnly }: CardProps) {
  const [asking, setAsking] = useState<'accepted' | 'not-applicable' | null>(null)
  const [rationale, setRationale] = useState('')
  const [missing, setMissing] = useState(false)
  // mitigated status comes from existing controls, so there is nothing to triage
  const triageable = !readOnly && t.status !== 'mitigated'
  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn() }
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const run = async (input: TriageInput): Promise<boolean> => {
    if (busy) return false
    setBusy(true); setFailure(null)
    try { await onTriage(input); return true } catch (e) { setFailure(e instanceof Error ? e.message : String(e)); return false } finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!asking) return
    if (!rationale.trim()) return setMissing(true)
    if (await run({ threat: t.id, status: asking, rationale: rationale.trim() })) { setAsking(null); setRationale(''); setMissing(false) }
  }
  const mitigate = () => {
    setAsking(null); setRationale(''); setMissing(false)
    void run({ threat: t.id, status: 'mitigate' })
  }
  return (
    <div className={`thr thr-${severity(t)}${selected ? ' thr-selected' : ''}`} data-threat={t.id} onClick={() => onSelect?.(t.id)}>
      <h5>{t.id} · {t.title}</h5>
      <p>{t.narrative}</p>
      <EvidenceList items={t.evidence} />
      {t.existingControls.length > 0 && (
        <div>
          <div className="lbl">existing controls</div>
          {t.existingControls.map((c, i) => <div key={i}>{c.description}<EvidenceList items={c.evidence} /></div>)}
        </div>
      )}
      <div>
        {t.stride.map(s => <span key={s} className="chip">{STRIDE[s]}</span>)}
        {t.checklistRef?.map(r => <span key={r} className="chip"><code>{r}</code></span>)}
        <span className="chip">{t.impact} impact · {t.likelihood} likelihood</span>
      </div>
      {t.rationale && <p className="muted">Rationale: {t.rationale}</p>}
      <div className="btns">
        {triageable && (
          <>
            <button type="button" data-action="mitigate" aria-pressed={t.status === 'mitigate'} disabled={busy} onClick={stop(mitigate)}>Mitigate</button>
            <button type="button" data-action="accepted" aria-pressed={t.status === 'accepted'} disabled={busy} onClick={stop(() => setAsking('accepted'))}>Accept risk</button>
            <button type="button" data-action="not-applicable" aria-pressed={t.status === 'not-applicable'} disabled={busy} onClick={stop(() => setAsking('not-applicable'))}>Not applicable</button>
          </>
        )}
      </div>
      {failure && !asking && <p className="banner-error" role="alert">{failure}</p>}
      {asking && triageable && (
        <div className="rationale" onClick={e => e.stopPropagation()}>
          <label>
            Rationale ({asking === 'accepted' ? 'why accept this risk' : 'why it does not apply'})
            <textarea value={rationale} onChange={e => { setRationale(e.target.value); setMissing(false) }} />
          </label>
          {missing && <p className="banner-error" role="alert">A rationale is required.</p>}
          {failure && <p className="banner-error" role="alert">{failure}</p>}
          <button type="button" className="primary" disabled={busy} onClick={() => void confirm()}>Confirm</button>
          <button type="button" onClick={() => { setAsking(null); setMissing(false) }}>Cancel</button>
        </div>
      )}
      <div onClick={e => e.stopPropagation()}>
        <Thread target={{ type: 'threat', id: t.id }} thread={threads.forTarget({ type: 'threat', id: t.id })} model={model} readOnly={readOnly} actions={threads} />
      </div>
    </div>
  )
}

export function ThreatsTab({ model, threads, onTriage, readOnly, selected, onSelect, working, since }: ThreatsTabProps) {
  const open = model.threats.filter(t => t.status === 'open' || t.status === 'mitigate')
  const count = (impact: Threat['impact']) => open.filter(t => t.impact === impact).length
  const empty = model.threats.length === 0
  return (
    <div className="threats">
      {working && <AgentWorking label="Agent is identifying threats…" since={since} />}
      {!(working && empty) && <div className="sum">
        <span><b className="c-h">{count('high')}</b> high</span>
        <span><b className="c-m">{count('med')}</b> medium</span>
        <span><b className="c-l">{count('low')}</b> low</span>
        <span><b className="c-ok">{model.threats.filter(t => t.status === 'mitigated').length}</b> mitigated</span>
        <span className="muted">{model.threats.filter(t => t.status === 'accepted').length} accepted</span>
      </div>}
      {empty && !working && <p className="muted">No threats proposed yet.</p>}
      {GROUPS.map(([status, heading]) => {
        const ts = model.threats.filter(t => t.status === status)
        if (ts.length === 0) return null
        return (
          <div key={status}>
            <h4>{heading}</h4>
            {ts.map(t => (
              <ThreatCard key={t.id} t={t} model={model} threads={threads} selected={selected === t.id} onTriage={onTriage} readOnly={readOnly} onSelect={onSelect} />
            ))}
          </div>
        )
      })}
    </div>
  )
}
