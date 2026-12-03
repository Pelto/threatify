import type { Point, PositionedDiagram, Rect } from '@core/render/layout.js'
import { threadStatus } from '@core/review/threadModel.js'
import type { CanvasAnchor, CanvasNear, CanvasTarget, Thread, ThreadTarget } from '@core/review/threads.js'
import type { Pin } from './components/Diagram.js'

type DiagramItem = { type: CanvasAnchor['type']; id: string }

/** The point an element, flow or boundary pin is drawn at; null when the item is not on the diagram. */
function itemPoint(d: PositionedDiagram, t: DiagramItem): Point | null {
  if (t.type === 'element') {
    const n = d.nodes.find(x => x.id === t.id)
    return n ? { x: n.x + n.width, y: n.y } : null
  }
  if (t.type === 'flow') {
    // a merged edge carries several flows under the id of its first
    const e = d.edges.find(x => x.id === t.id) ?? d.edges.find(x => x.flowIds.includes(t.id))
    return e ? e.labelPos : null
  }
  const b = d.boundaries.find(x => x.id === t.id)
  return b ? { x: b.x + 12, y: b.y + 12 } : null
}

/**
 * Where a thread target is drawn on the diagram; null for targets that are not on it (threats, mitigations, stages).
 * A canvas pin follows its anchor item while that is on the diagram, else stays at its stored point.
 */
export function pinPosition(d: PositionedDiagram | null, t: ThreadTarget): Point | null {
  if (t.type === 'canvas') {
    const ref = d && t.anchor ? itemPoint(d, t.anchor) : null
    return ref ? { x: ref.x + t.anchor!.dx, y: ref.y + t.anchor!.dy } : { x: t.x, y: t.y }
  }
  if (!d) return null
  if (t.type === 'element' || t.type === 'flow' || t.type === 'boundary') return itemPoint(d, { type: t.type, id: t.id })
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

/** The canvas thread whose pin, where it is drawn on `d`, is under `pt`, if any. */
export function canvasThreadAt(d: PositionedDiagram | null, threads: Thread[], pt: Point): Thread | undefined {
  return threads.find(t => {
    if (t.target.type !== 'canvas') return false
    const p = pinPosition(d, t.target)!
    return Math.hypot(p.x - pt.x, p.y - pt.y) <= HIT
  })
}

/** How far a point is that an element node may be from the click and still anchor the pin. */
const ELEMENT_REACH = 80
/** Ditto for a flow label. */
const FLOW_REACH = 60
/** How far items may be to be named in `near`. */
const NEAR_REACH = 200
const NEAR_MAX = 3

const contains = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height
/** Distance from `p` to the box `r`; 0 inside it. */
const toRect = (r: Rect, p: Point) =>
  Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height))
const toSegment = (a: Point, b: Point, p: Point) => {
  const lx = b.x - a.x
  const ly = b.y - a.y
  const len2 = lx * lx + ly * ly
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * lx + (p.y - a.y) * ly) / len2))
  return Math.hypot(a.x + lx * t - p.x, a.y + ly * t - p.y)
}
const toPath = (pts: Point[], p: Point) =>
  pts.length === 1 ? Math.hypot(pts[0]!.x - p.x, pts[0]!.y - p.y) : pts.slice(1).reduce((m, b, i) => Math.min(m, toSegment(pts[i]!, b, p)), Infinity)

/** `items` within `reach` of `p` by `dist`, nearest first. */
function nearest<T>(items: T[], dist: (x: T) => number, reach: number): T[] {
  return items.map(x => ({ x, d: dist(x) })).filter(e => e.d <= reach).sort((a, b) => a.d - b.d).map(e => e.x)
}

/** The innermost boundary containing `p`: deepest first, then smallest. */
function innermostBoundary(d: PositionedDiagram, p: Point) {
  return d.boundaries
    .filter(b => contains(b, p))
    .sort((a, b) => b.depth - a.depth || a.width * a.height - b.width * b.height)[0]
}

/**
 * A canvas target for a click at `pt`: the point (rounded) plus, read off the current diagram, the item the pin
 * belongs to with the pin's offset from it (so the pin follows the item when the layout changes), and what lies
 * around it for the agent. Anchor: the element node containing or nearest the point, else the nearest flow label,
 * else the innermost boundary containing it.
 */
export function canvasTarget(d: PositionedDiagram | null, pt: Point): CanvasTarget {
  const p = { x: Math.round(pt.x), y: Math.round(pt.y) }
  const target: CanvasTarget = { type: 'canvas', ...p }
  if (!d) return target

  const nodes = nearest(d.nodes, n => toRect(n, p), NEAR_REACH)
  const boundary = innermostBoundary(d, p)
  const item: DiagramItem | undefined =
    (nodes[0] && toRect(nodes[0], p) <= ELEMENT_REACH ? { type: 'element', id: nodes[0].id } : undefined) ??
    nearest(d.edges, e => Math.hypot(e.labelPos.x - p.x, e.labelPos.y - p.y), FLOW_REACH).map(e => ({ type: 'flow' as const, id: e.id }))[0] ??
    (boundary ? { type: 'boundary', id: boundary.id } : undefined)
  const ref = item && itemPoint(d, item)
  if (item && ref) target.anchor = { ...item, dx: Math.round(p.x - ref.x), dy: Math.round(p.y - ref.y) }

  const near: CanvasNear = {
    ...(boundary ? { boundary: boundary.id } : {}),
    elements: nodes.slice(0, NEAR_MAX).map(n => n.id),
    flows: [...new Set(nearest(d.edges, e => toPath(e.points, p), NEAR_REACH).flatMap(e => e.flowIds))].slice(0, NEAR_MAX),
  }
  if (near.boundary || near.elements.length > 0 || near.flows.length > 0) target.near = near
  return target
}
