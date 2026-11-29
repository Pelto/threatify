import ELK from 'elkjs/lib/elk.bundled.js'
import type { VisibleEdge, VisibleGraph, VisibleNode } from './graph.js'
import type { LayoutState } from './layoutState.js'

export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; width: number; height: number }
export type PositionedBoundary = Rect & { id: string; name: string; kind: string; depth: number }
export type PositionedEdge = VisibleEdge & {
  points: Point[]
  labelPos: Point
  crossings: (Point & { boundary: string })[]
}
export type PositionedDiagram = {
  width: number
  height: number
  boundaries: PositionedBoundary[]
  nodes: (Rect & VisibleNode)[]
  edges: PositionedEdge[]
}

const NODE_W = 150
const NODE_H = 56
const MARGIN = 20

type ElkNode = {
  id: string
  x?: number
  y?: number
  width?: number
  height?: number
  layoutOptions?: Record<string, string>
  children?: ElkNode[]
  edges?: ElkEdge[]
}
type ElkEdge = {
  id: string
  sources: string[]
  targets: string[]
  container?: string
  labels?: { text: string; width: number; height: number; x?: number; y?: number }[]
  sections?: { startPoint: Point; endPoint: Point; bendPoints?: Point[] }[]
}

const ROOT_ID = '__tf_root__'

/** Estimated edge label box (11px text); used both to reserve space in ELK and by tests. */
export function labelSize(text: string): { width: number; height: number } {
  return { width: Math.ceil(text.length * 6.5) + 4, height: 14 }
}

// NodeNext types the CJS `export =` default as the namespace; at runtime it is the constructor.
const elk = new (ELK as unknown as new () => { layout(g: unknown): Promise<unknown> })()

export async function layoutDiagram(graph: VisibleGraph, state: LayoutState): Promise<PositionedDiagram> {
  const bById = new Map(graph.boundaries.map(b => [b.id, b]))
  const used = new Set<string>()
  for (const n of graph.nodes) {
    for (let cur: string | undefined = n.boundary; cur && bById.has(cur) && !used.has(cur); cur = bById.get(cur)!.parent) {
      used.add(cur)
    }
  }
  const boundaries = graph.boundaries.filter(b => used.has(b.id))
  const depthOf = (id: string): number => {
    let d = 0
    for (let p = bById.get(id)?.parent; p && bById.has(p); p = bById.get(p)!.parent) d++
    return d
  }

  const elkB = new Map<string, ElkNode>()
  for (const b of boundaries) {
    elkB.set(b.id, {
      id: b.id,
      children: [],
      layoutOptions: { 'elk.padding': '[top=32,left=16,bottom=16,right=16]' },
    })
  }
  const root: ElkNode = {
    id: ROOT_ID,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90',
      'elk.spacing.nodeNode': '40',
      'elk.spacing.edgeLabel': '6',
    },
    children: [],
    edges: [],
  }
  for (const b of boundaries) {
    const parent = b.parent && elkB.has(b.parent) ? elkB.get(b.parent)! : root
    parent.children!.push(elkB.get(b.id)!)
  }
  for (const n of graph.nodes) {
    const parent = elkB.get(n.boundary) ?? root
    parent.children!.push({ id: n.id, width: NODE_W, height: NODE_H })
  }
  for (const e of graph.edges) root.edges!.push({
    id: e.id, sources: [e.from], targets: [e.to], labels: [{ text: e.label, ...labelSize(e.label) }],
  })

  const laid = (await elk.layout(root)) as ElkNode

  // Absolute origins of every laid-out node (ELK coordinates are parent-relative).
  const abs = new Map<string, Rect>()
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const r = { x: ox + (c.x ?? 0), y: oy + (c.y ?? 0), width: c.width ?? 0, height: c.height ?? 0 }
      abs.set(c.id, r)
      walk(c, r.x, r.y)
    }
  }
  walk(laid, 0, 0)
  const rootRect: Rect = { x: 0, y: 0, width: laid.width ?? 0, height: laid.height ?? 0 }

  const boundaryRects = new Map<string, Rect>()
  const outBoundaries: PositionedBoundary[] = boundaries.map(b => {
    const r = { ...abs.get(b.id)! }
    boundaryRects.set(b.id, r)
    return { ...r, id: b.id, name: b.name, kind: b.kind, depth: depthOf(b.id) }
  })

  const nudged = new Set<string>()
  const nodes = graph.nodes.map(n => {
    const r = { ...abs.get(n.id)! }
    const nudge = state.nudges[n.id]
    if (nudge) {
      const b = boundaryRects.get(n.boundary)
      const nx = r.x + nudge.dx
      const ny = r.y + nudge.dy
      r.x = b ? Math.min(Math.max(nx, b.x), b.x + b.width - r.width) : nx
      r.y = b ? Math.min(Math.max(ny, b.y), b.y + b.height - r.height) : ny
      nudged.add(n.id)
    }
    return { ...n, ...r }
  })
  const nodeById = new Map(nodes.map(n => [n.id, n]))

  const elkEdges = new Map((laid.edges ?? []).map(e => [e.id, e]))
  const edges: PositionedEdge[] = graph.edges.map(e => {
    let points: Point[]
    const from = nodeById.get(e.from)!
    const to = nodeById.get(e.to)!
    if (nudged.has(e.from) || nudged.has(e.to)) {
      points = [clipToRect(center(from), center(to), from), clipToRect(center(to), center(from), to)]
    } else {
      const elkEdge = elkEdges.get(e.id)
      const origin = (elkEdge?.container && elkEdge.container !== ROOT_ID ? abs.get(elkEdge.container) : rootRect) ?? rootRect
      const s = elkEdge?.sections?.[0]
      points = s
        ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map(p => ({ x: p.x + origin.x, y: p.y + origin.y }))
        : [clipToRect(center(from), center(to), from), clipToRect(center(to), center(from), to)]
    }
    const crossings = e.crosses.flatMap(id => {
      const r = boundaryRects.get(id)
      const p = r && firstBorderHit(points, r)
      return p ? [{ ...p, boundary: id }] : []
    })
    const l = !nudged.has(e.from) && !nudged.has(e.to) ? elkEdges.get(e.id)?.labels?.[0] : undefined
    const o = abs.get(elkEdges.get(e.id)?.container ?? '') ?? rootRect
    const labelPos = l?.x !== undefined && l.y !== undefined
      ? { x: o.x + l.x + l.width / 2, y: o.y + l.y + l.height / 2 }
      : labelPosition(points)
    return { ...e, points, labelPos, crossings }
  })

  let maxX = laid.width ?? 0
  let maxY = laid.height ?? 0
  for (const r of [...nodes, ...outBoundaries]) {
    maxX = Math.max(maxX, r.x + r.width)
    maxY = Math.max(maxY, r.y + r.height)
  }
  return { width: maxX + MARGIN, height: maxY + MARGIN, boundaries: outBoundaries, nodes, edges }
}

const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

// Point where the ray from inside `r` (at `from`) towards `toward` leaves the rect.
function clipToRect(from: Point, toward: Point, r: Rect): Point {
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  if (dx === 0 && dy === 0) return from
  const t = Math.min(
    dx === 0 ? Infinity : (r.width / 2) / Math.abs(dx),
    dy === 0 ? Infinity : (r.height / 2) / Math.abs(dy),
  )
  return { x: from.x + dx * t, y: from.y + dy * t }
}

function labelPosition(points: Point[]): Point {
  const i = Math.max(0, Math.floor((points.length - 1) / 2))
  const a = points[i]!
  const b = points[i + 1] ?? a
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function firstBorderHit(points: Point[], r: Rect): Point | undefined {
  const sides: [Point, Point][] = [
    [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }],
    [{ x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }],
    [{ x: r.x, y: r.y + r.height }, { x: r.x + r.width, y: r.y + r.height }],
    [{ x: r.x, y: r.y }, { x: r.x, y: r.y + r.height }],
  ]
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i]!
    const q = points[i + 1]!
    let best: { t: number; pt: Point } | undefined
    for (const [a, b] of sides) {
      const hit = segmentIntersect(p, q, a, b)
      if (hit && (!best || hit.t < best.t)) best = hit
    }
    if (best) return best.pt
  }
  return undefined
}

// Intersection of segments p-q and a-b; t is the position along p-q. Handles collinear overlap by
// returning the first shared point.
function segmentIntersect(p: Point, q: Point, a: Point, b: Point): { t: number; pt: Point } | undefined {
  const rx = q.x - p.x
  const ry = q.y - p.y
  const sx = b.x - a.x
  const sy = b.y - a.y
  const denom = rx * sy - ry * sx
  const eps = 1e-9
  if (Math.abs(denom) < eps) {
    // parallel: collinear overlap if on the same line
    if (Math.abs((a.x - p.x) * ry - (a.y - p.y) * rx) > eps) return undefined
    const len2 = rx * rx + ry * ry
    if (len2 === 0) return undefined
    const ta = ((a.x - p.x) * rx + (a.y - p.y) * ry) / len2
    const tb = ((b.x - p.x) * rx + (b.y - p.y) * ry) / len2
    const t = Math.max(0, Math.min(ta, tb))
    if (t > 1 || Math.max(ta, tb) < 0) return undefined
    return { t, pt: { x: p.x + rx * t, y: p.y + ry * t } }
  }
  const t = ((a.x - p.x) * sy - (a.y - p.y) * sx) / denom
  const u = ((a.x - p.x) * ry - (a.y - p.y) * rx) / denom
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return undefined
  return { t, pt: { x: p.x + rx * t, y: p.y + ry * t } }
}
