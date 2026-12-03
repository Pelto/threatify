import type { Point, PositionedDiagram } from '@core/render/layout.js'
import { threadStatus } from '@core/review/threadModel.js'
import type { Thread, ThreadTarget } from '@core/review/threads.js'
import type { Pin } from './components/Diagram.js'

/** Where a thread target is drawn on the diagram; null for targets that are not on it (threats, mitigations, stages). */
export function pinPosition(d: PositionedDiagram | null, t: ThreadTarget): Point | null {
  if (t.type === 'canvas') return { x: t.x, y: t.y }
  if (!d) return null
  if (t.type === 'element') {
    const n = d.nodes.find(x => x.id === t.id)
    return n ? { x: n.x + n.width, y: n.y } : null
  }
  if (t.type === 'flow') {
    const e = d.edges.find(x => x.id === t.id)
    return e ? e.labelPos : null
  }
  if (t.type === 'boundary') {
    const b = d.boundaries.find(x => x.id === t.id)
    return b ? { x: b.x + 12, y: b.y + 12 } : null
  }
  return null
}

/** One pin per thread that is on the diagram, labelled with its message count and flagged when resolved or awaiting the user. */
export function threadPins(d: PositionedDiagram | null, threads: Thread[]): Pin[] {
  return threads.flatMap(t => {
    const p = pinPosition(d, t.target)
    if (!p) return []
    // pinned threads are never threat threads, so no model is needed to tell resolved from awaiting
    const flag = t.resolved ? { resolved: true } : threadStatus(t, null) === 'awaiting' ? { awaiting: true } : {}
    return [{ id: t.id, x: p.x, y: p.y, label: String(t.messages.length), ...flag }]
  })
}

const HIT = 14

/** The canvas thread whose pin is under `pt`, if any. */
export function canvasThreadAt(threads: Thread[], pt: Point): Thread | undefined {
  return threads.find(t => t.target.type === 'canvas' && Math.hypot(t.target.x - pt.x, t.target.y - pt.y) <= HIT)
}
