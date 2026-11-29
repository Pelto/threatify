import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import {
  boundariesCrossed, boundaryChain, buildVisibleGraph, lowestCommonBoundary, visibleIdFor,
} from '../../src/render/graph.js'
import { defaultLayoutState, loadLayout, saveLayout } from '../../src/render/layoutState.js'

let model: Model
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  model = r.model
})

test('default state expands groups above scope level', () => {
  expect(defaultLayoutState(model)).toEqual({ expanded: ['orders-system'], nudges: {} })
})

test('default graph: members shown with groupTag, 5 edges', () => {
  const g = buildVisibleGraph(model, defaultLayoutState(model))
  expect(g.nodes).toHaveLength(6)
  expect(g.nodes.find(n => n.id === 'orders-system')).toBeUndefined()
  expect(g.nodes.find(n => n.id === 'api-gw')!.groupTag).toBe('Orders system')
  expect(g.nodes.find(n => n.id === 'mobile-app')!.groupTag).toBeUndefined()
  expect(g.nodes.find(n => n.id === 'authorizer-fn')!.sublabel).toBe('authz-ro')
  expect(g.nodes.find(n => n.id === 'api-gw')!.sublabel).toBe('aws:apigateway:rest')
  expect(g.edges).toHaveLength(5)
  expect(g.boundaries.map(b => b.id)).toEqual(['internet', 'aws-prod', 'vpc'])
  expect(g.edges.find(e => e.id === 'f1')!.crosses.sort()).toEqual(['aws-prod', 'internet'])
  expect(g.edges.find(e => e.id === 'f4')!.crosses).toEqual(['vpc'])
})

test('collapsed group', () => {
  const g = buildVisibleGraph(model, { expanded: [], nudges: {} })
  const n = g.nodes.find(x => x.id === 'orders-system')!
  expect(g.nodes).toHaveLength(2)
  expect(n.collapsed).toBe(true)
  expect(n.boundary).toBe('aws-prod')
  expect([...n.memberIds].sort()).toEqual(['api-gw', 'authorizer-fn', 'orders-db', 'orders-fn', 'receipts-bucket'])
  expect(g.edges.map(e => [e.id, e.from, e.to])).toEqual([['f1', 'mobile-app', 'orders-system']])
  expect(visibleIdFor(g, 'authorizer-fn')).toBe('orders-system')
  expect(visibleIdFor(g, 'f1')).toBe('f1')
  expect(visibleIdFor(g, 'f2')).toBeUndefined()
  expect(visibleIdFor(g, 'vpc')).toBe('vpc')
  expect(visibleIdFor(g, 'nope')).toBeUndefined()
})

test('deemphasis follows focus', () => {
  const g = buildVisibleGraph(model, defaultLayoutState(model))
  expect(g.nodes.find(n => n.id === 'orders-db')!.deemphasised).toBe(true)
  expect(g.nodes.find(n => n.id === 'api-gw')!.deemphasised).toBe(false)
})

test('flows with the same endpoints merge', () => {
  const m = structuredClone(model)
  m.flows.push({ ...m.flows.find(f => f.id === 'f4')!, id: 'f6', label: 'Migrate' })
  const g = buildVisibleGraph(m, defaultLayoutState(m))
  const e = g.edges.find(x => x.id === 'f4')!
  expect(e.flowIds).toEqual(['f4', 'f6'])
  expect(e.label).toBe('Read and write orders, Migrate')
  expect(g.edges).toHaveLength(5)
  expect(visibleIdFor(g, 'f6')).toBe('f4')
})

test('nested collapsed ancestor is topmost representative', () => {
  const m = structuredClone(model)
  const gw = m.elements.find(e => e.id === 'api-gw')!
  m.elements.push({ ...gw, id: 'auth-mw', name: 'Auth middleware', c4: 'component', parent: 'api-gw', authCheckpoint: undefined })
  const g = buildVisibleGraph(m, { expanded: ['orders-system'], nudges: {} })
  const n = g.nodes.find(x => x.id === 'api-gw')!
  expect(n.collapsed).toBe(true)
  expect(n.memberIds).toEqual(['auth-mw'])
  expect(visibleIdFor(g, 'auth-mw')).toBe('api-gw')
  const g2 = buildVisibleGraph(m, { expanded: [], nudges: {} })
  expect(visibleIdFor(g2, 'auth-mw')).toBe('orders-system')
  const g3 = buildVisibleGraph(m, { expanded: ['orders-system', 'api-gw'], nudges: {} })
  expect(g3.nodes.find(x => x.id === 'auth-mw')!.groupTag).toBe('API Gateway')
})

test('boundary helpers', () => {
  expect(boundaryChain(model, 'vpc')).toEqual(['vpc', 'aws-prod'])
  expect(boundariesCrossed(model, 'internet', 'vpc').sort()).toEqual(['aws-prod', 'internet', 'vpc'])
  expect(boundariesCrossed(model, 'aws-prod', 'aws-prod')).toEqual([])
  expect(lowestCommonBoundary(model, ['vpc', 'aws-prod'])).toBe('aws-prod')
  expect(lowestCommonBoundary(model, ['internet', 'vpc'])).toBeUndefined()
  expect(lowestCommonBoundary(model, [])).toBeUndefined()
})

test('layout load/save and fallbacks', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-layout-'))
  expect(await loadLayout(dir, model)).toEqual(defaultLayoutState(model))
  await saveLayout(dir, { expanded: ['orders-system', 'api-gw', 'ghost'], nudges: { 'api-gw': { dx: 1, dy: 2 }, ghost: { dx: 3, dy: 4 } } })
  expect(await loadLayout(dir, model)).toEqual({ expanded: ['orders-system'], nudges: { 'api-gw': { dx: 1, dy: 2 } } })
  await fs.writeFile(path.join(dir, 'layout.yaml'), 'expanded: 5\n')
  expect(await loadLayout(dir, model)).toEqual(defaultLayoutState(model))
  await fs.writeFile(path.join(dir, 'layout.yaml'), ': : [\n')
  expect(await loadLayout(dir, model)).toEqual(defaultLayoutState(model))
})

test('crossings follow the visible endpoint boundaries', () => {
  const g = buildVisibleGraph(model, { expanded: [], nudges: {} })
  expect(g.edges[0]!.crosses.sort()).toEqual(['aws-prod', 'internet'])
  const m = structuredClone(model)
  m.elements.find(e => e.id === 'api-gw')!.boundary = 'vpc'
  const g2 = buildVisibleGraph(m, { expanded: [], nudges: {} })
  expect(g2.nodes.find(n => n.id === 'orders-system')!.boundary).toBe('aws-prod')
  expect(g2.edges[0]!.crosses.sort()).toEqual(['aws-prod', 'internet'])
  const g3 = buildVisibleGraph(m, defaultLayoutState(m))
  expect(g3.edges.find(e => e.id === 'f1')!.crosses.sort()).toEqual(['aws-prod', 'internet', 'vpc'])
})

test('flows to an expanded group are dropped; collapsed they map to the group', () => {
  const m = structuredClone(model)
  m.flows.push({ ...m.flows.find(f => f.id === 'f1')!, id: 'f9', to: 'orders-system' })
  const g = buildVisibleGraph(m, defaultLayoutState(m))
  expect(g.edges.some(e => e.flowIds.includes('f9'))).toBe(false)
  expect(visibleIdFor(g, 'f9')).toBeUndefined()
  const g2 = buildVisibleGraph(m, { expanded: [], nudges: {} })
  expect(g2.edges).toHaveLength(1)
  expect(g2.edges[0]!.flowIds).toEqual(['f1', 'f9'])
  expect(visibleIdFor(g2, 'f9')).toBe('f1')
})
