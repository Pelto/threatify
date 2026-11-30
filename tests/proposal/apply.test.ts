import { beforeAll, expect, test } from 'vitest'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import { applyDecisions, applyItem } from '../../src/proposal/apply.js'
import { ProposalSchema, type Proposal } from '../../src/proposal/schema.js'

let base: Model
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('example failed to load')
  base = r.model
})

const AT = '2026-11-29T10:00:00Z'
const move: Proposal = {
  round: 1,
  items: [{ id: 'i1', kind: 'change', reason: 'r', ops: [{ op: 'update', entity: 'element', id: 'orders-fn', set: { boundary: 'vpc' } }] }],
}
const flowItem = (kind: 'change' | 'pushback'): Proposal => ({
  round: 1,
  items: [{
    id: 'p1', kind, reason: 'r', message: 'm',
    evidence: [{ kind: 'file', ref: 'a.ts:1' }],
    ops: [{ op: 'add', entity: 'flow', value: { id: 'f6', from: 'authorizer-fn', to: 'orders-db', label: 'direct', evidence: [{ kind: 'file', ref: 'a.ts:1' }] } }],
  }],
})

test('accept applies update without mutating input', () => {
  const before = structuredClone(base)
  const r = applyDecisions(base, move, [{ item: 'i1', decision: 'accept' }], AT)
  expect(r.ok && r.model.elements.find(e => e.id === 'orders-fn')!.boundary).toBe('vpc')
  expect(base).toEqual(before)
})

test('reject leaves model equal', () => {
  const r = applyDecisions(base, move, [{ item: 'i1', decision: 'reject' }], AT)
  expect(r.ok && r.model).toEqual(base)
})

test('accepting a pushback applies nothing', () => {
  const r = applyDecisions(base, flowItem('pushback'), [{ item: 'p1', decision: 'accept' }], AT)
  expect(r.ok && r.model).toEqual(base)
})

test('override of pushback adds asserted evidence', () => {
  const r = applyDecisions(base, flowItem('pushback'), [{ item: 'p1', decision: 'override', reason: 'I know' }], AT)
  expect(r.ok).toBe(true)
  if (!r.ok) return
  const f = r.model.flows.find(x => x.id === 'f6')!
  expect(f.evidence.at(-1)).toEqual({ kind: 'asserted', reason: 'I know', by: 'user', at: AT })
})

test('override without reason is bad-decision', () => {
  const r = applyDecisions(base, flowItem('pushback'), [{ item: 'p1', decision: 'override' }], AT)
  expect(!r.ok && r.issues.map(i => i.code)).toEqual(['bad-decision'])
})

test('override on a change is bad-decision', () => {
  const r = applyDecisions(base, move, [{ item: 'i1', decision: 'override', reason: 'x' }], AT)
  expect(!r.ok && r.issues.map(i => i.code)).toEqual(['bad-decision'])
})

test('missing decision is undecided-item', () => {
  const r = applyDecisions(base, move, [], AT)
  expect(!r.ok && r.issues.map(i => i.code)).toEqual(['undecided-item'])
})

test('remove of a referenced element fails integrity and leaves input intact', () => {
  const before = structuredClone(base)
  const p: Proposal = { round: 1, items: [{ id: 'i1', kind: 'change', reason: 'r', ops: [{ op: 'remove', entity: 'element', id: 'orders-db' }] }] }
  const r = applyDecisions(base, p, [{ item: 'i1', decision: 'accept' }], AT)
  expect(!r.ok && r.issues.some(i => i.code === 'unknown-ref' && i.message.startsWith('i1: '))).toBe(true)
  expect(base).toEqual(before)
})

test('add existing id and update/remove unknown id', () => {
  const mk = (op: unknown): Proposal => ({ round: 1, items: [{ id: 'i1', kind: 'change', reason: 'r', ops: [op as never] }] })
  const run = (op: unknown) => {
    const r = applyDecisions(base, mk(op), [{ item: 'i1', decision: 'accept' }], AT)
    return !r.ok && r.issues.map(i => [i.code, i.path])
  }
  const existing = base.flows[0]!
  expect(run({ op: 'add', entity: 'flow', value: existing })).toEqual([['id-exists', 'items.i1.ops.0']])
  expect(run({ op: 'update', entity: 'element', id: 'nope', set: {} })).toEqual([['id-missing', 'items.i1.ops.0']])
  expect(run({ op: 'remove', entity: 'element', id: 'nope' })).toEqual([['id-missing', 'items.i1.ops.0']])
})

test('scope update merges', () => {
  const p: Proposal = { round: 1, items: [{ id: 'i1', kind: 'change', reason: 'r', ops: [{ op: 'update', entity: 'scope', set: { environment: 'stage' } }] }] }
  const r = applyDecisions(base, p, [{ item: 'i1', decision: 'accept' }], AT)
  expect(r.ok && r.model.scope.environment).toBe('stage')
})

test('ProposalSchema rejects pushback without evidence', () => {
  const p = { round: 1, items: [{ id: 'p', kind: 'pushback', reason: 'r', message: 'm', ops: [] }] }
  expect(ProposalSchema.safeParse(p).success).toBe(false)
  expect(ProposalSchema.safeParse(flowItem('pushback')).success).toBe(true)
})

test('override that adds a mitigation applies without evidence', () => {
  const p: Proposal = {
    round: 1,
    items: [{
      id: 'p1', kind: 'pushback', reason: 'r', message: 'm', evidence: [{ kind: 'file', ref: 'a.ts:1' }],
      ops: [{ op: 'add', entity: 'mitigation', value: { id: 'M99', title: 't', threats: [base.threats[0]!.id], description: 'd', change: 'c', priority: 'low' } }],
    }],
  }
  const r = applyDecisions(base, p, [{ item: 'p1', decision: 'override', reason: 'why' }], AT)
  expect(r.ok && r.model.mitigations.some(m => m.id === 'M99')).toBe(true)
})

test('update cannot change an id', () => {
  const p: Proposal = { round: 1, items: [{ id: 'i1', kind: 'change', reason: 'r', ops: [{ op: 'update', entity: 'element', id: 'orders-fn', set: { id: 'x' } }] }] }
  const r = applyDecisions(base, p, [{ item: 'i1', decision: 'accept' }], AT)
  expect(!r.ok && r.issues.map(i => [i.code, i.path])).toEqual([['id-immutable', 'items.i1.ops.0']])
})

test('pre-existing integrity errors are not blamed on an item', () => {
  const broken = structuredClone(base)
  broken.flows.find(f => f.id === 'f4')!.to = 'nope'
  const r = applyDecisions(broken, move, [{ item: 'i1', decision: 'accept' }], AT)
  expect(r.ok).toBe(true)
})

const change = move.items[0]!
const pushback = flowItem('pushback').items[0]!

test('applyItem accept applies the ops without mutating the input', () => {
  const before = structuredClone(base)
  const r = applyItem(base, change, { decision: 'accept' }, AT)
  expect(r.ok && r.model.elements.find(e => e.id === 'orders-fn')!.boundary).toBe('vpc')
  expect(base).toEqual(before)
})

test('applyItem reject leaves the model unchanged', () => {
  const r = applyItem(base, change, { decision: 'reject' }, AT)
  expect(r.ok && r.model).toEqual(base)
})

test('applyItem override on a change is bad-decision', () => {
  const r = applyItem(base, change, { decision: 'override', reason: 'x' }, AT)
  expect(!r.ok && r.issues.map(i => i.code)).toEqual(['bad-decision'])
})

test('applyItem override on a pushback appends asserted evidence with the reason', () => {
  const r = applyItem(base, pushback, { decision: 'override', reason: 'I know' }, AT, 'ch-1')
  expect(r.ok && r.model.flows.find(f => f.id === 'f6')!.evidence.at(-1)).toEqual({ kind: 'asserted', reason: 'I know', by: 'user', at: AT })
})
