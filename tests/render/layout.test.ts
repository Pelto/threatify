import { beforeAll, expect, test } from 'vitest'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import { buildVisibleGraph } from '../../src/render/graph.js'
import { labelSize, layoutDiagram, type PositionedDiagram, type Rect } from '../../src/render/layout.js'
import { defaultLayoutState } from '../../src/render/layoutState.js'

let model: Model
let d: PositionedDiagram
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  model = r.model
  const state = defaultLayoutState(model)
  d = await layoutDiagram(buildVisibleGraph(model, state), state)
})

const inside = (a: Rect, b: Rect) =>
  a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
const dist = (p: { x: number; y: number }, r: Rect) => {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width))
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height))
  return Math.hypot(dx, dy)
}

test('nodes lie inside their boundary and boundaries nest', () => {
  for (const n of d.nodes) {
    const b = d.boundaries.find(x => x.id === n.boundary)!
    expect(inside(n, b)).toBe(true)
  }
  const vpc = d.boundaries.find(b => b.id === 'vpc')!
  expect(inside(vpc, d.boundaries.find(b => b.id === 'aws-prod')!)).toBe(true)
  expect(vpc.depth).toBe(1)
  expect(d.boundaries.find(b => b.id === 'internet')!.depth).toBe(0)
  expect(d.width).toBeGreaterThan(0)
})

test('edge endpoints touch their node rects and labelPos is set', () => {
  for (const e of d.edges) {
    const from = d.nodes.find(n => n.id === e.from)!
    const to = d.nodes.find(n => n.id === e.to)!
    expect(dist(e.points[0]!, from)).toBeLessThan(1)
    expect(dist(e.points.at(-1)!, to)).toBeLessThan(1)
    expect(Number.isFinite(e.labelPos.x)).toBe(true)
  }
})

test('crossings per edge', () => {
  expect(d.edges.find(e => e.id === 'f1')!.crossings).toHaveLength(2)
  expect(d.edges.find(e => e.id === 'f4')!.crossings).toHaveLength(1)
  expect(d.edges.find(e => e.id === 'f4')!.crossings[0]!.boundary).toBe('vpc')
})

test('nudge is clamped inside the boundary and re-routes edges straight', async () => {
  const state = { ...defaultLayoutState(model), nudges: { 'orders-fn': { dx: 5000, dy: 0 } } }
  const n = await layoutDiagram(buildVisibleGraph(model, state), state)
  const node = n.nodes.find(x => x.id === 'orders-fn')!
  expect(inside(node, n.boundaries.find(b => b.id === 'aws-prod')!)).toBe(true)
  const f3 = n.edges.find(e => e.id === 'f3')!
  expect(f3.points).toHaveLength(2)
  expect(dist(f3.points[1]!, node)).toBeLessThan(1)
})

test('empty boundaries are omitted', async () => {
  const g = buildVisibleGraph(model, defaultLayoutState(model))
  g.nodes = g.nodes.filter(n => n.boundary !== 'vpc')
  g.edges = g.edges.filter(e => e.id !== 'f4')
  const r = await layoutDiagram(g, defaultLayoutState(model))
  expect(r.boundaries.find(b => b.id === 'vpc')).toBeUndefined()
})

test('edge labels do not overlap nodes', () => {
  for (const e of d.edges) {
    const { width, height } = labelSize(e.label)
    const box = { x: e.labelPos.x - width / 2, y: e.labelPos.y - height / 2, width, height }
    for (const n of d.nodes) {
      const overlap = box.x < n.x + n.width && box.x + box.width > n.x && box.y < n.y + n.height && box.y + box.height > n.y
      expect(overlap, `${e.id} label overlaps ${n.id}`).toBe(false)
    }
  }
})

test('a model id of "root" does not collide with the ELK root', async () => {
  const m = structuredClone(model)
  m.boundaries.push({ id: 'root', name: 'Root', kind: 'network', parent: 'aws-prod', evidence: m.boundaries[2]!.evidence })
  m.elements.find(e => e.id === 'orders-fn')!.boundary = 'root'
  const state = defaultLayoutState(m)
  const r = await layoutDiagram(buildVisibleGraph(m, state), state)
  const b = r.boundaries.find(x => x.id === 'root')!
  expect(inside(r.nodes.find(x => x.id === 'orders-fn')!, b)).toBe(true)
  expect(inside(b, r.boundaries.find(x => x.id === 'aws-prod')!)).toBe(true)
  for (const e of r.edges) expect(dist(e.points[0]!, r.nodes.find(n => n.id === e.from)!)).toBeLessThan(1)
})
