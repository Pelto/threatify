import { describe, expect, it } from 'vitest'
import type { PositionedDiagram } from '../../src/render/layout.js'
import type { Thread } from '../../src/review/threads.js'
import { canvasTarget, canvasThreadAt, pinPosition } from '../../web/src/pins.js'

const node = (id: string, x: number, y: number, boundary = 'vpc') => ({
  id, label: id, kind: 'process' as const, authCheckpoint: false, boundary, collapsed: false, memberIds: [], deemphasised: false,
  x, y, width: 100, height: 50,
})
const edge = (id: string, from: string, to: string, points: { x: number; y: number }[], labelPos: { x: number; y: number }, flowIds = [id]) => ({
  id, from, to, label: id, flowIds, crosses: [], points, labelPos, crossings: [],
})

/**
 * aws (0,0 600x400) contains vpc (20,20 300x200).
 * a (40,60 100x50) and b (200,60 100x50) in vpc; c (400,300 100x50) in aws only.
 * flow f1 a→b along y=85 (label at 170,75); flow f2 b→c with label at 350,200.
 */
function diagram(over: Partial<PositionedDiagram> = {}): PositionedDiagram {
  return {
    width: 700,
    height: 500,
    boundaries: [
      { id: 'aws', name: 'AWS', kind: 'cloud', depth: 0, x: 0, y: 0, width: 600, height: 400 },
      { id: 'vpc', name: 'VPC', kind: 'network', depth: 1, x: 20, y: 20, width: 300, height: 200 },
    ],
    nodes: [node('a', 40, 60), node('b', 200, 60), node('c', 400, 300, 'aws')],
    edges: [
      edge('f1', 'a', 'b', [{ x: 140, y: 85 }, { x: 200, y: 85 }], { x: 170, y: 75 }),
      edge('f2', 'b', 'c', [{ x: 300, y: 110 }, { x: 300, y: 325 }, { x: 400, y: 325 }], { x: 350, y: 200 }, ['f2', 'f3']),
    ],
    ...over,
  }
}

describe('canvasTarget', () => {
  it('anchors to the element node containing the point, offset from its pin point (top right)', () => {
    const t = canvasTarget(diagram(), { x: 60.4, y: 70.6 })
    expect(t).toMatchObject({ type: 'canvas', x: 60, y: 71, anchor: { type: 'element', id: 'a', dx: -80, dy: 11 } })
    expect(t.near).toEqual({ boundary: 'vpc', elements: ['a', 'b'], flows: ['f1'] })
  })

  it('anchors to the nearest element node within reach', () => {
    // 30 px below a, far from any flow label
    const t = canvasTarget(diagram(), { x: 60, y: 140 })
    expect(t.anchor).toEqual({ type: 'element', id: 'a', dx: -80, dy: 80 })
    expect(t.near?.elements[0]).toBe('a')
  })

  it('anchors to the nearest flow label when no element node is close', () => {
    const t = canvasTarget(diagram(), { x: 360, y: 210 })
    expect(t.anchor).toEqual({ type: 'flow', id: 'f2', dx: 10, dy: 10 })
    expect(t.near).toEqual({ boundary: 'aws', elements: ['c', 'b'], flows: ['f2', 'f3'] })
  })

  it('anchors to the innermost boundary containing the point when nothing else is close', () => {
    const d = diagram({ nodes: [node('c', 400, 300, 'aws')], edges: [] })
    const t = canvasTarget(d, { x: 150, y: 180 })
    expect(t.anchor).toEqual({ type: 'boundary', id: 'vpc', dx: 118, dy: 148 })
    expect(t.near).toEqual({ boundary: 'vpc', elements: [], flows: [] })
  })

  it('has no anchor or near context far from everything', () => {
    const t = canvasTarget(diagram(), { x: 690, y: 490 })
    expect(t).toEqual({ type: 'canvas', x: 690, y: 490 })
  })

  it('caps near lists at three, nearest first', () => {
    const many = [node('n1', 0, 0), node('n2', 0, 60), node('n3', 0, 120), node('n4', 0, 180)]
    const t = canvasTarget(diagram({ nodes: many, edges: [], boundaries: [] }), { x: 50, y: 25 })
    expect(t.near?.elements).toEqual(['n1', 'n2', 'n3'])
  })

  it('without a diagram is a bare point', () => {
    expect(canvasTarget(null, { x: 1.2, y: 2.7 })).toEqual({ type: 'canvas', x: 1, y: 3 })
  })
})

describe('pinPosition for canvas targets', () => {
  const anchored = { type: 'canvas' as const, x: 60, y: 140, anchor: { type: 'element' as const, id: 'a', dx: -80, dy: 80 } }

  it('is the anchor pin point plus the offset', () => {
    expect(pinPosition(diagram(), anchored)).toEqual({ x: 60, y: 140 })
  })

  it('follows the anchor element when it is nudged', () => {
    const d = diagram({ nodes: [node('a', 90, 100), node('b', 200, 60)] })
    expect(pinPosition(d, anchored)).toEqual({ x: 110, y: 180 })
  })

  it('follows a flow label and a boundary', () => {
    const d = diagram({
      edges: [edge('f2', 'b', 'c', [], { x: 380, y: 260 }, ['f2', 'f3'])],
      boundaries: [{ id: 'vpc', name: 'VPC', kind: 'network', depth: 1, x: 50, y: 50, width: 300, height: 200 }],
    })
    expect(pinPosition(d, { type: 'canvas', x: 0, y: 0, anchor: { type: 'flow', id: 'f2', dx: 10, dy: 10 } })).toEqual({ x: 390, y: 270 })
    expect(pinPosition(d, { type: 'canvas', x: 0, y: 0, anchor: { type: 'flow', id: 'f3', dx: 10, dy: 10 } })).toEqual({ x: 390, y: 270 })
    expect(pinPosition(d, { type: 'canvas', x: 0, y: 0, anchor: { type: 'boundary', id: 'vpc', dx: 118, dy: 148 } })).toEqual({ x: 180, y: 210 })
  })

  it('falls back to the stored point when the anchor is gone or there is no diagram', () => {
    const d = diagram({ nodes: [node('b', 200, 60)] })
    expect(pinPosition(d, anchored)).toEqual({ x: 60, y: 140 })
    expect(pinPosition(null, { ...anchored, x: 5, y: 6 })).toEqual({ x: 5, y: 6 })
    expect(pinPosition(diagram(), { type: 'canvas', x: 5, y: 6 })).toEqual({ x: 5, y: 6 })
  })
})

describe('canvasThreadAt', () => {
  const thread = (id: string, target: Thread['target']): Thread => ({ id, target, resolved: false, messages: [] })

  it('hits the pin where it is drawn, following its anchor', () => {
    const t = thread('th-1', { type: 'canvas', x: 60, y: 140, anchor: { type: 'element', id: 'a', dx: -80, dy: 80 } })
    const moved = diagram({ nodes: [node('a', 90, 100)] })
    expect(canvasThreadAt(moved, [t], { x: 112, y: 178 })?.id).toBe('th-1')
    expect(canvasThreadAt(moved, [t], { x: 60, y: 140 })).toBeUndefined()
    expect(canvasThreadAt(null, [t], { x: 60, y: 140 })?.id).toBe('th-1')
  })
})
