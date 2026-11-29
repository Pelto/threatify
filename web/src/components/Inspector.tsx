import type { ReactNode } from 'react'
import { boundariesCrossed, boundaryChain } from '@core/render/graph.js'
import type { Evidence, Model } from '@core/model/schema.js'
import type { Selection } from '../useWorkspace.js'

/** A titled block in the side panel; Tasks 13-14 add more of these next to the Inspector. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

const EVIDENCE_LABEL = { file: 'code', resource: 'resource', verified: 'verified', asserted: 'asserted' } as const

function evidenceText(e: Evidence): string {
  switch (e.kind) {
    case 'file': return e.ref
    case 'resource': return e.id
    case 'verified': return `${e.description} (${e.method}, ${e.at})`
    case 'asserted': return e.reason
  }
}

function EvidenceList({ items }: { items: Evidence[] }) {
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

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="kv"><dt>{label}</dt><dd>{children}</dd></div>
)

function boundaryNames(model: Model, ids: string[]) {
  return ids.map(id => {
    const b = model.boundaries.find(x => x.id === id)
    return (
      <span key={id} className="chip" title={b?.name}>
        <code>{id}</code> {b?.name}
      </span>
    )
  })
}

function Principal({ model, id }: { model: Model; id: string }) {
  const p = model.principals.find(x => x.id === id)
  if (!p) return <code>{id}</code>
  return (
    <div className="principal">
      <code>{p.id}</code> <span className="muted">{p.kind}{p.name ? ` · ${p.name}` : ''}</span>
      {p.trust.length > 0 && <div className="muted">trust: {p.trust.join(', ')}</div>}
      <ul>
        {p.permissions.map((perm, i) => (
          <li key={i} className={perm.broad ? 'warn' : undefined}>
            {perm.broad && <span title="broad permission">⚠ </span>}
            <code>{perm.actions.join(', ')}</code> on <code>{perm.resources.join(', ')}</code>
            {perm.note && <span className="muted"> — {perm.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function Inspector({ model, selection }: { model: Model; selection: Selection }) {
  const hint = <p className="muted">Select an element, flow or boundary in the diagram.</p>
  if (!selection) return hint

  if (selection.kind === 'element') {
    const e = model.elements.find(x => x.id === selection.id)
    if (!e) return hint
    return (
      <div className="inspector">
        <h4>{e.name} {e.authCheckpoint && <span className="chip chip-auth">auth checkpoint</span>}</h4>
        <dl>
          <Row label="kind">{e.kind} · {e.c4}</Row>
          {e.tech && <Row label="tech"><code>{e.tech}</code></Row>}
          <Row label="boundary">{boundaryNames(model, boundaryChain(model, e.boundary).reverse())}</Row>
          {e.principal && <Row label="principal"><Principal model={model} id={e.principal} /></Row>}
          {Object.entries(e.notable ?? {}).map(([k, v]) => <Row key={k} label={k}>{v}</Row>)}
        </dl>
        <EvidenceList items={e.evidence} />
      </div>
    )
  }

  if (selection.kind === 'flow') {
    const f = model.flows.find(x => x.id === selection.id)
    if (!f) return hint
    const from = model.elements.find(x => x.id === f.from)
    const to = model.elements.find(x => x.id === f.to)
    const crossed = from && to ? boundariesCrossed(model, from.boundary, to.boundary) : []
    return (
      <div className="inspector">
        <h4>{f.label}</h4>
        <dl>
          <Row label="from → to"><code>{f.from}</code> → <code>{f.to}</code></Row>
          {f.protocol && <Row label="protocol">{f.protocol}</Row>}
          {f.authn && <Row label="authn">{f.authn}</Row>}
          {f.encrypted !== undefined && <Row label="encrypted">{f.encrypted ? 'yes' : <span className="warn">⚠ no</span>}</Row>}
          {f.data && <Row label="data">{f.data.description} <span className="chip">{f.data.classification}</span></Row>}
          <div className="kv" data-testid="crossed">
            <dt>crosses</dt>
            <dd>{crossed.length ? boundaryNames(model, crossed) : <span className="muted">no boundaries</span>}</dd>
          </div>
        </dl>
        <EvidenceList items={f.evidence} />
      </div>
    )
  }

  if (selection.kind === 'boundary') {
    const b = model.boundaries.find(x => x.id === selection.id)
    if (!b) return hint
    return (
      <div className="inspector">
        <h4>{b.name}</h4>
        <dl>
          <Row label="kind">{b.kind}</Row>
          {b.provider && <Row label="provider">{b.provider}</Row>}
          {b.native && <Row label="native"><code>{b.native}</code></Row>}
          <Row label="nesting">{boundaryNames(model, boundaryChain(model, b.id).reverse())}</Row>
        </dl>
        <EvidenceList items={b.evidence} />
      </div>
    )
  }

  // threat / mitigation detail arrives with Task 14
  return hint
}
