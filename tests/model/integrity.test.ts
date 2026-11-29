import { beforeAll, expect, test } from 'vitest'
import { checkIntegrity } from '../../src/model/integrity.js'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'

let base: Model
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('example failed to load')
  base = r.model
})

const triples = (m: Model) => checkIntegrity(m).map(i => ({ code: i.code, level: i.level, path: i.path }))

test('example has no issues', () => {
  expect(checkIntegrity(base)).toEqual([])
})

test('unknown flow target', () => {
  const m = structuredClone(base)
  m.flows.find(f => f.id === 'f4')!.to = 'nope'
  expect(triples(m)).toEqual([{ code: 'unknown-ref', level: 'error', path: 'flows.f4.to' }])
})

test('duplicate id across collections', () => {
  const m = structuredClone(base)
  m.elements.push({ ...m.elements[0], id: 'x' })
  m.flows.push({ ...m.flows[0], id: 'x' })
  const dups = triples(m).filter(t => t.code === 'duplicate-id')
  expect(dups.length).toBeGreaterThan(0)
  expect(dups[0].level).toBe('error')
})

test('boundary parent cycle', () => {
  const m = structuredClone(base)
  const b = m.boundaries.find(x => x.id === 'vpc')!
  b.parent = 'vpc'
  expect(triples(m)).toContainEqual({ code: 'cycle', level: 'error', path: 'boundaries.vpc.parent' })
})

test('accepted without rationale', () => {
  const m = structuredClone(base)
  const t = m.threats.find(x => x.id === 'T1')!
  t.status = 'accepted'
  delete t.rationale
  expect(triples(m)).toContainEqual({ code: 'missing-rationale', level: 'error', path: 'threats.T1.rationale' })
})

test('deleting M1 leaves T3 unmitigated', () => {
  const m = structuredClone(base)
  m.mitigations = m.mitigations.filter(x => x.id !== 'M1')
  expect(triples(m)).toEqual([{ code: 'unmitigated', level: 'warning', path: 'threats.T3.status' }])
})

test('self flow and mitigation-status warnings', () => {
  const m = structuredClone(base)
  m.flows[0].to = m.flows[0].from
  m.threats.find(x => x.id === 'T3')!.status = 'open'
  const t = triples(m)
  expect(t).toContainEqual({ code: 'self-flow', level: 'warning', path: 'flows.f1.to' })
  expect(t).toContainEqual({ code: 'mitigation-status', level: 'warning', path: 'mitigations.M1.threats' })
})

test('unknown refs in threats, mitigations, scope', () => {
  const m = structuredClone(base)
  m.threats[0].targets = ['ghost']
  m.mitigations[0].threats = ['T99']
  m.scope.focus = ['ghost']
  const paths = triples(m).filter(t => t.code === 'unknown-ref').map(t => t.path)
  expect(paths).toEqual(expect.arrayContaining(['threats.T1.targets', 'mitigations.M1.threats', 'scope.focus']))
})
