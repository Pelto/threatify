import type { Element, Model } from '../model/schema.js'
import type { LayoutState } from './layoutState.js'

export type VisibleNode = {
  id: string
  label: string
  sublabel?: string
  kind: 'external' | 'process' | 'store'
  authCheckpoint: boolean
  boundary: string
  collapsed: boolean
  memberIds: string[]
  groupTag?: string
  deemphasised: boolean
}
export type VisibleEdge = { id: string; from: string; to: string; label: string; flowIds: string[]; crosses: string[] }
export type VisibleGraph = {
  boundaries: { id: string; name: string; kind: string; parent?: string }[]
  nodes: VisibleNode[]
  edges: VisibleEdge[]
}

export function boundaryChain(model: Model, boundaryId: string): string[] {
  const byId = new Map(model.boundaries.map(b => [b.id, b]))
  const chain: string[] = []
  let cur: string | undefined = boundaryId
  while (cur !== undefined && byId.has(cur) && !chain.includes(cur)) {
    chain.push(cur)
    cur = byId.get(cur)!.parent
  }
  return chain
}

export function boundariesCrossed(model: Model, fromBoundary: string, toBoundary: string): string[] {
  const a = boundaryChain(model, fromBoundary)
  const b = boundaryChain(model, toBoundary)
  return [...a.filter(x => !b.includes(x)), ...b.filter(x => !a.includes(x))]
}

export function lowestCommonBoundary(model: Model, ids: string[]): string | undefined {
  if (ids.length === 0) return undefined
  const chains = ids.map(id => boundaryChain(model, id))
  return chains[0]!.find(c => chains.every(ch => ch.includes(c)))
}

export function buildVisibleGraph(model: Model, state: LayoutState): VisibleGraph {
  const els = new Map(model.elements.map(e => [e.id, e]))
  const children = new Map<string, Element[]>()
  for (const e of model.elements) {
    if (e.parent) children.set(e.parent, [...(children.get(e.parent) ?? []), e])
  }
  const expanded = new Set(state.expanded)
  const isGroup = (id: string) => children.has(id)

  const ancestors = (e: Element): Element[] => {
    const out: Element[] = []
    let cur = e.parent ? els.get(e.parent) : undefined
    while (cur && !out.includes(cur)) {
      out.unshift(cur) // topmost first
      cur = cur.parent ? els.get(cur.parent) : undefined
    }
    return out
  }
  const descendants = (id: string, seen = new Set<string>()): Element[] => {
    const out: Element[] = []
    for (const c of children.get(id) ?? []) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      out.push(c, ...descendants(c.id, seen))
    }
    return out
  }

  // Visible representative of an element: topmost collapsed ancestor, else itself (unless an expanded group).
  const repOf = (e: Element): string | undefined => {
    const collapsed = ancestors(e).find(a => !expanded.has(a.id))
    if (collapsed) return collapsed.id
    if (isGroup(e.id) && expanded.has(e.id)) return undefined
    return e.id
  }

  const focus = new Set(model.scope.focus)
  const nodes: VisibleNode[] = []
  for (const e of model.elements) {
    if (repOf(e) !== e.id) continue
    const collapsed = isGroup(e.id)
    const members = collapsed ? descendants(e.id) : []
    const boundary = collapsed
      ? lowestCommonBoundary(model, members.map(m => m.boundary)) ?? e.boundary
      : e.boundary
    const tag = ancestors(e).at(-1)
    nodes.push({
      id: e.id,
      label: e.name,
      ...((e.principal ?? e.tech) !== undefined ? { sublabel: e.principal ?? e.tech } : {}),
      kind: e.kind,
      authCheckpoint: e.authCheckpoint ?? false,
      boundary,
      collapsed,
      memberIds: collapsed ? members.map(m => m.id) : [e.id],
      ...(tag ? { groupTag: tag.name } : {}),
      deemphasised: focus.size > 0 && ![e.id, ...members.map(m => m.id)].some(id => focus.has(id)),
    })
  }

  const nodeBoundary = new Map(nodes.map(n => [n.id, n.boundary]))
  const edges: VisibleEdge[] = []
  const byPair = new Map<string, VisibleEdge>()
  for (const f of model.flows) {
    const a = els.get(f.from)
    const b = els.get(f.to)
    if (!a || !b) continue
    const from = repOf(a)
    const to = repOf(b)
    // Flows connect concrete elements, not C4 groups: a flow whose endpoint is an expanded
    // group has no visible node and is dropped on purpose.
    if (!from || !to || from === to) continue
    const crosses = boundariesCrossed(model, nodeBoundary.get(from)!, nodeBoundary.get(to)!)
    const key = JSON.stringify([from, to])
    const existing = byPair.get(key)
    if (existing) {
      existing.label += `, ${f.label}`
      existing.flowIds.push(f.id)
      for (const c of crosses) if (!existing.crosses.includes(c)) existing.crosses.push(c)
    } else {
      const edge: VisibleEdge = { id: f.id, from, to, label: f.label, flowIds: [f.id], crosses }
      byPair.set(key, edge)
      edges.push(edge)
    }
  }

  return {
    boundaries: model.boundaries.map(b => ({
      id: b.id, name: b.name, kind: b.kind, ...(b.parent ? { parent: b.parent } : {}),
    })),
    nodes,
    edges,
  }
}

export function visibleIdFor(graph: VisibleGraph, entityId: string): string | undefined {
  const node = graph.nodes.find(n => n.id === entityId || n.memberIds.includes(entityId))
  if (node) return node.id
  const edge = graph.edges.find(e => e.flowIds.includes(entityId))
  if (edge) return edge.id
  if (graph.boundaries.some(b => b.id === entityId)) return entityId
  return undefined
}
