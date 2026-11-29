import { useState } from 'react'
import type { Issue } from '@core/model/issues.js'
import type { Model } from '@core/model/schema.js'
import type { Decision, Proposal } from '@core/proposal/schema.js'
import { EvidenceList } from './EvidenceList.js'
import { opLine } from '../proposalPreview.js'

export type ProposalViewProps = {
  proposal: Proposal
  issues?: Issue[]
  model?: Model | null
  onSubmit: (decisions: Decision[]) => void
  /** Called with the tentative decisions whenever they change (drives the diagram preview). */
  onChange?: (decisions: Decision[]) => void
}

export function ProposalView({ proposal, issues = [], model, onSubmit, onChange }: ProposalViewProps) {
  const [decided, setDecided] = useState<Record<string, Decision>>({})
  const apply = (next: Record<string, Decision>) => {
    setDecided(next)
    onChange?.(Object.values(next))
  }
  const set = (item: string, decision: Decision['decision'], reason?: string) =>
    apply({ ...decided, [item]: reason === undefined ? { item, decision } : { item, decision, reason } })

  if (issues.length > 0) {
    return (
      <ul className="issues" role="alert">
        {issues.map((i, n) => <li key={n}><code>{i.path}</code> {i.message}</li>)}
      </ul>
    )
  }
  const complete = proposal.items.every(i => {
    const d = decided[i.id]
    return d && (d.decision !== 'override' || d.reason?.trim())
  })
  const acceptAll = () =>
    apply({ ...decided, ...Object.fromEntries(proposal.items.filter(i => i.kind === 'change').map(i => [i.id, { item: i.id, decision: 'accept' } as Decision])) })

  if (proposal.items.length === 0) {
    return (
      <div className="proposal">
        {proposal.message && <p>{proposal.message}</p>}
        <button type="button" className="primary" onClick={() => onSubmit([])}>Acknowledge</button>
      </div>
    )
  }

  return (
    <div className="proposal">
      {proposal.message && <p>{proposal.message}</p>}
      {proposal.items.map(item => {
        const d = decided[item.id]
        return (
          <div key={item.id} className={`proposal-item ${item.kind}`} data-item={item.id} data-decision={d?.decision}>
            <div><strong>{item.kind === 'pushback' ? 'Pushback' : 'Change'}</strong> {item.reason}
              {item.comment && <span className="muted"> (comment {item.comment.replace(/^c/, '#')})</span>}</div>
            {item.ops.map((op, n) => {
              const l = opLine(op, model)
              return <div key={n} className="op" title={l.title}>{l.text}</div>
            })}
            {item.kind === 'pushback' && (
              <>
                <p>{item.message}</p>
                <EvidenceList items={item.evidence ?? []} />
                <button type="button" aria-pressed={d?.decision === 'accept'} onClick={() => set(item.id, 'accept')}>Agree</button>
                <button type="button" aria-pressed={d?.decision === 'override'} onClick={() => set(item.id, 'override', d?.reason ?? '')}>Override</button>
                {d?.decision === 'override' && (
                  <input placeholder="Reason for overriding" value={d.reason ?? ''} onChange={e => set(item.id, 'override', e.target.value)} />
                )}
              </>
            )}
            {item.kind === 'change' && (
              <>
                <button type="button" aria-pressed={d?.decision === 'accept'} onClick={() => set(item.id, 'accept')}>Accept</button>
                <button type="button" aria-pressed={d?.decision === 'reject'} onClick={() => set(item.id, 'reject')}>Reject</button>
              </>
            )}
          </div>
        )
      })}
      <button type="button" className="primary" onClick={acceptAll}>Accept all changes</button>{' '}
      <button type="button" className="primary" disabled={!complete} onClick={() => onSubmit(proposal.items.map(i => decided[i.id]!))}>Submit decisions</button>
    </div>
  )
}
