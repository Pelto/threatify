import { beforeAll, expect, test } from 'vitest'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import { applyItem } from '../../src/proposal/apply.js'
import { ChangeItemSchema, type ChangeItem } from '../../src/proposal/schema.js'

let base: Model
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('example failed to load')
  base = r.model
})

const AT = '2026-11-29T10:00:00Z'
const accept = { decision: 'accept' as const }
const change = (...ops: unknown[]): ChangeItem => ({ kind: 'change', reason: 'r', ops: ops as ChangeItem['ops'] })
const move = change({ op: 'update', entity: 'element', id: 'orders-fn', set: { boundary: 'vpc' } })
const pushbackOf = (): ChangeItem => ({
  kind: 'pushback', reason: 'r', message: 'm',
  evidence: [{ kind: 'file', ref: 'a.ts:1' }],
  ops: [{ op: 'add', entity: 'flow', value: { id: 'f6', from: 'authorizer-fn', to: 'orders-db', label: 'direct', evidence: [{ kind: 'file', ref: 'a.ts:1' }] } }],
})
const pushback = pushbackOf()

test('accept applies update without mutating input', () => {
  const before = structuredClone(base)
  const r = applyItem(base, move, accept, AT)
  expect(r.ok && r.model.elements.find(e => e.id === 'orders-fn')!.boundary).toBe('vpc')
  expect(base).toEqual(before)
})

test('reject leaves model equal', () => {
  const r = applyItem(base, move, { decision: 'reject' }, AT)
  expect(r.ok && r.model).toEqual(base)
})

test('accepting a pushback applies nothing', () => {
  const r = applyItem(base, pushback, accept, AT)
  expect(r.ok && r.model).toEqual(base)
})

test('override of pushback adds asserted evidence with the reason', () => {
  const r = applyItem(base, pushback, { decision: 'override', reason: 'I know' }, AT, 'ch-1')
  expect(r.ok && r.model.flows.find(f => f.id === 'f6')!.evidence.at(-1)).toEqual({ kind: 'asserted', reason: 'I know', by: 'user', at: AT })
})

test('override without reason is bad-decision', () => {
  const r = applyItem(base, pushback, { decision: 'override' }, AT)
  expect(!r.ok && r.issues.map(i => i.code)).toEqual(['bad-decision'])
})

test('override on a change is bad-decision', () => {
  const r = applyItem(base, move, { decision: 'override', reason: 'x' }, AT)
  expect(!r.ok && r.issues.map(i => i.code)).toEqual(['bad-decision'])
})

test('remove of a referenced element fails integrity and leaves input intact', () => {
  const before = structuredClone(base)
  const r = applyItem(base, change({ op: 'remove', entity: 'element', id: 'orders-db' }), accept, AT, 'ch-1')
  expect(!r.ok && r.issues.some(i => i.code === 'unknown-ref' && i.message.startsWith('ch-1: '))).toBe(true)
  expect(base).toEqual(before)
})

test('add existing id and update/remove unknown id', () => {
  const run = (op: unknown) => {
    const r = applyItem(base, change(op), accept, AT, 'ch-1')
    return !r.ok && r.issues.map(i => [i.code, i.path])
  }
  const existing = base.flows[0]!
  expect(run({ op: 'add', entity: 'flow', value: existing })).toEqual([['id-exists', 'ch-1.ops.0']])
  expect(run({ op: 'update', entity: 'element', id: 'nope', set: {} })).toEqual([['id-missing', 'ch-1.ops.0']])
  expect(run({ op: 'remove', entity: 'element', id: 'nope' })).toEqual([['id-missing', 'ch-1.ops.0']])
})

test('scope update merges', () => {
  const r = applyItem(base, change({ op: 'update', entity: 'scope', set: { environment: 'stage' } }), accept, AT)
  expect(r.ok && r.model.scope.environment).toBe('stage')
})

test('ChangeItemSchema rejects pushback without evidence', () => {
  expect(ChangeItemSchema.safeParse({ kind: 'pushback', reason: 'r', message: 'm', ops: [] }).success).toBe(false)
  expect(ChangeItemSchema.safeParse(pushbackOf()).success).toBe(true)
})

test('override that adds a mitigation applies without evidence', () => {
  const p: ChangeItem = {
    kind: 'pushback', reason: 'r', message: 'm', evidence: [{ kind: 'file', ref: 'a.ts:1' }],
    ops: [{ op: 'add', entity: 'mitigation', value: { id: 'M99', title: 't', threats: [base.threats[0]!.id], description: 'd', change: 'c', priority: 'low' } }],
  }
  const r = applyItem(base, p, { decision: 'override', reason: 'why' }, AT)
  expect(r.ok && r.model.mitigations.some(m => m.id === 'M99')).toBe(true)
})

test('update cannot change an id', () => {
  const r = applyItem(base, change({ op: 'update', entity: 'element', id: 'orders-fn', set: { id: 'x' } }), accept, AT, 'ch-1')
  expect(!r.ok && r.issues.map(i => [i.code, i.path])).toEqual([['id-immutable', 'ch-1.ops.0']])
})

test('pre-existing integrity errors are not blamed on an item', () => {
  const broken = structuredClone(base)
  broken.flows.find(f => f.id === 'f4')!.to = 'nope'
  expect(applyItem(broken, move, accept, AT).ok).toBe(true)
})
