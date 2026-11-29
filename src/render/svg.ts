import type { Model } from '../model/schema.js'
import { visibleIdFor, type VisibleGraph } from './graph.js'
import type { PositionedDiagram } from './layout.js'
import { stripControl } from './sanitize.js'

export type Severity = 'high' | 'med' | 'low' | 'ok'
export type Badge = { target: string; text: string; severity: Severity }
export type RenderOpts = {
  badges?: Badge[]
  highlight?: { added: string[]; changed: string[]; removed: string[] }
  selected?: string
}

const ORDER: Severity[] = ['high', 'med', 'low', 'ok']

export function threatBadges(model: Model, graph: VisibleGraph): Badge[] {
  const byTarget = new Map<string, { ids: string[]; worst: Severity }>()
  for (const t of model.threats) {
    const sev: Severity = t.status === 'mitigated' || t.status === 'not-applicable' ? 'ok' : t.impact
    const visible = new Set(t.targets.map(x => visibleIdFor(graph, x)).filter((x): x is string => !!x))
    for (const target of visible) {
      const cur = byTarget.get(target)
      if (!cur) byTarget.set(target, { ids: [t.id], worst: sev })
      else {
        cur.ids.push(t.id)
        if (ORDER.indexOf(sev) < ORDER.indexOf(cur.worst)) cur.worst = sev
      }
    }
  }
  return [...byTarget].map(([target, v]) => ({
    target,
    text: v.ids.length === 1 ? v.ids[0]! : String(v.ids.length),
    severity: v.worst,
  }))
}

const esc = (s: string) =>
  stripControl(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const n = (v: number) => Math.round(v * 10) / 10

export const STYLE = `
.tf-root{--bg:#fff;--fg:#1f2933;--muted:#6b7785;--line:#8794a3;--node:#f7f9fb;--bnd:#8794a3;--net:#e07b00;--auth:#2563eb;--bad:#d92d20;--hi:#d92d20;--med:#e07b00;--low:#b7a100;--ok:#2e9d57;--add:#2e9d57;--chg:#b7791f;--sel:#2563eb}
@media (prefers-color-scheme: dark){.tf-root{--bg:#14181d;--fg:#e6eaee;--muted:#9aa5b1;--line:#7b8794;--node:#1f262e;--bnd:#7b8794;--net:#f59e0b;--auth:#60a5fa;--bad:#f87171;--hi:#f87171;--med:#fb923c;--low:#facc15;--ok:#4ade80;--add:#4ade80;--chg:#fbbf24;--sel:#60a5fa}}
.tf-root .tf-bg{fill:var(--bg)}
.tf-root text{font:12px system-ui,sans-serif;fill:var(--fg)}
.tf-root .tf-boundary rect{fill:none;stroke:var(--bnd);stroke-width:1.5;stroke-dasharray:6 4}
.tf-root .tf-boundary-network rect{stroke:var(--net)}
.tf-root .tf-boundary-title{font-size:11px;font-weight:600;fill:var(--muted)}
.tf-root .tf-node-shape{fill:var(--node);stroke:var(--line);stroke-width:1.5}
.tf-root .tf-auth .tf-node-shape{stroke:var(--auth);stroke-width:2.5}
.tf-root .tf-sub,.tf-root .tf-tag{font-size:10px;fill:var(--muted)}
.tf-root .tf-deemph{opacity:0.45}
.tf-root .tf-edge-line{fill:none;stroke:var(--line);stroke-width:1.5}
.tf-root .tf-arrow{fill:var(--line);stroke:none}
.tf-root .tf-edge-label{font-size:11px;fill:var(--muted);paint-order:stroke;stroke:var(--bg);stroke-width:3px}
.tf-root .tf-crossing{fill:var(--bad);stroke:var(--bg);stroke-width:1}
.tf-root .tf-badge circle,.tf-root .tf-badge rect{stroke:var(--bg);stroke-width:1.5}
.tf-root .tf-badge text{fill:#fff;font-size:10px;font-weight:700;text-anchor:middle}
.tf-root .tf-sev-high{fill:var(--hi)}.tf-root .tf-sev-med{fill:var(--med)}.tf-root .tf-sev-low{fill:var(--low)}.tf-root .tf-sev-ok{fill:var(--ok)}
.tf-root .tf-added .tf-node-shape,.tf-root .tf-added .tf-edge-line,.tf-root .tf-boundary.tf-added rect{stroke:var(--add);stroke-width:3}
.tf-root .tf-added .tf-arrow{fill:var(--add)}
.tf-root .tf-changed .tf-node-shape,.tf-root .tf-changed .tf-edge-line,.tf-root .tf-boundary.tf-changed rect{stroke:var(--chg);stroke-width:3}
.tf-root .tf-changed .tf-arrow{fill:var(--chg)}
.tf-root .tf-removed{opacity:0.6}
.tf-root .tf-removed .tf-node-shape,.tf-root .tf-removed .tf-edge-line,.tf-root .tf-boundary.tf-removed rect{stroke:var(--bad);stroke-width:3;stroke-dasharray:3 3}
.tf-root .tf-removed .tf-arrow{fill:var(--bad)}
.tf-root .tf-selected .tf-node-shape,.tf-root .tf-selected .tf-edge-line,.tf-root .tf-boundary.tf-selected rect{stroke:var(--sel);stroke-width:3}
.tf-root .tf-selected .tf-arrow{fill:var(--sel)}
.tf-root [data-tf-kind]{cursor:pointer}
`

export function renderSvg(d: PositionedDiagram, opts: RenderOpts = {}): string {
  const hl = opts.highlight
  const cls = (id: string, ...base: string[]) => {
    const c = [...base]
    if (hl?.added.includes(id)) c.push('tf-added')
    if (hl?.changed.includes(id)) c.push('tf-changed')
    if (hl?.removed.includes(id)) c.push('tf-removed')
    if (opts.selected === id) c.push('tf-selected')
    return c.join(' ')
  }
  const out: string[] = []
  const w = Math.ceil(d.width)
  const h = Math.ceil(d.height)
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" class="tf-root" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`)
  out.push(`<style>${STYLE}</style><rect class="tf-bg" width="${w}" height="${h}"/>`)

  const sorted = [...d.boundaries].sort((a, b) => a.depth - b.depth)
  for (const b of sorted) {
    const net = b.kind === 'network' || b.kind === 'subnet' ? 'tf-boundary-network' : ''
    out.push(
      `<g class="${cls(b.id, 'tf-boundary', net)}" data-tf-kind="boundary" data-tf-id="${esc(b.id)}">` +
      `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.width)}" height="${n(b.height)}" rx="6"/>` +
      `<text class="tf-boundary-title" x="${n(b.x + 10)}" y="${n(b.y + 18)}">${esc(b.name)}</text></g>`,
    )
  }

  for (const e of d.edges) {
    const pts = e.points.map(p => `${n(p.x)},${n(p.y)}`).join(' ')
    const last = e.points.at(-1)!
    const prev = e.points.at(-2) ?? last
    const ang = Math.atan2(last.y - prev.y, last.x - prev.x)
    const arrow = [0, 1, 2].map(i => {
      const [r, a] = i === 0 ? [0, 0] : [9, ang + Math.PI + (i === 1 ? 0.4 : -0.4)]
      return `${n(last.x + r * Math.cos(a))},${n(last.y + r * Math.sin(a))}`
    }).join(' ')
    out.push(
      `<g class="${cls(e.id, 'tf-flow')}" data-tf-kind="flow" data-tf-id="${esc(e.id)}">` +
      `<polyline class="tf-edge-line" points="${pts}"/><polygon class="tf-arrow" points="${arrow}"/>` +
      `<text class="tf-edge-label" x="${n(e.labelPos.x)}" y="${n(e.labelPos.y + 4)}" text-anchor="middle">${esc(e.label)}</text>` +
      e.crossings.map(c => `<circle class="tf-crossing" cx="${n(c.x)}" cy="${n(c.y)}" r="4"/>`).join('') +
      `</g>`,
    )
  }

  for (const nd of d.nodes) {
    const { x, y, width: nw, height: nh } = nd
    let shape: string
    if (nd.kind === 'external') {
      shape = `<rect class="tf-node-shape" x="${n(x)}" y="${n(y)}" width="${n(nw)}" height="${n(nh)}"/>`
    } else if (nd.kind === 'process') {
      shape = `<rect class="tf-node-shape" x="${n(x)}" y="${n(y)}" width="${n(nw)}" height="${n(nh)}" rx="22"/>`
    } else {
      shape = `<rect x="${n(x)}" y="${n(y)}" width="${n(nw)}" height="${n(nh)}" fill="transparent" stroke="none" pointer-events="all"/>` +
        `<line class="tf-node-shape" x1="${n(x)}" y1="${n(y + 6)}" x2="${n(x + nw)}" y2="${n(y + 6)}"/>` +
        `<line class="tf-node-shape" x1="${n(x)}" y1="${n(y + nh - 6)}" x2="${n(x + nw)}" y2="${n(y + nh - 6)}"/>`
    }
    const cx = n(x + nw / 2)
    const lines = [
      ...(nd.groupTag ? [{ t: nd.groupTag, c: 'tf-tag' }] : []),
      { t: nd.label, c: '' },
      ...(nd.sublabel ? [{ t: nd.sublabel, c: 'tf-sub' }] : []),
    ]
    const top = y + nh / 2 - ((lines.length - 1) * 14) / 2 + 4
    const text = lines.map((l, i) =>
      `<text${l.c ? ` class="${l.c}"` : ''} x="${cx}" y="${n(top + i * 14)}" text-anchor="middle">${esc(l.t)}</text>`).join('')
    out.push(
      `<g class="${cls(nd.id, 'tf-node', `tf-${nd.kind}`, nd.authCheckpoint ? 'tf-auth' : '', nd.deemphasised ? 'tf-deemph' : '')}" ` +
      `data-tf-kind="element" data-tf-id="${esc(nd.id)}">${shape}${text}</g>`,
    )
  }

  const anchors = new Map<string, { x: number; y: number }>()
  for (const b of d.boundaries) anchors.set(b.id, { x: b.x + b.width, y: b.y })
  for (const e of d.edges) anchors.set(e.id, { x: e.labelPos.x, y: e.labelPos.y - 18 }) // just above the label box
  for (const nd of d.nodes) anchors.set(nd.id, { x: nd.x + nd.width, y: nd.y })
  for (const b of opts.badges ?? []) {
    const p = anchors.get(b.target)
    if (!p) continue
    const bw = Math.max(18, b.text.length * 7 + 8)
    out.push(
      `<g class="tf-badge" data-tf-kind="badge" data-tf-id="${esc(b.target)}">` +
      `<rect class="tf-sev-${b.severity}" x="${n(p.x - bw / 2)}" y="${n(p.y - 9)}" width="${bw}" height="18" rx="9"/>` +
      `<text x="${n(p.x)}" y="${n(p.y + 4)}">${esc(b.text)}</text></g>`,
    )
  }
  out.push('</svg>')
  return out.join('\n')
}
