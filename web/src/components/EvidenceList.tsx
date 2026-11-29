import type { Evidence } from '@core/model/schema.js'

const EVIDENCE_LABEL = { file: 'code', resource: 'resource', verified: 'verified', asserted: 'asserted' } as const

function evidenceText(e: Evidence): string {
  switch (e.kind) {
    case 'file': return e.ref
    case 'resource': return e.id
    case 'verified': return `${e.description} (${e.method}, ${e.at})`
    case 'asserted': return e.reason
  }
}

export function EvidenceList({ items }: { items: Evidence[] }) {
  if (items.length === 0) return null
  return (
    <ul className="evidence">
      {items.map((e, i) => (
        <li key={i} data-evidence={EVIDENCE_LABEL[e.kind]}>
          <span className={`chip chip-${e.kind}`}>{EVIDENCE_LABEL[e.kind]}</span> <code>{evidenceText(e)}</code>
          {'note' in e && e.note ? <span className="muted"> — {e.note}</span> : null}
        </li>
      ))}
    </ul>
  )
}
