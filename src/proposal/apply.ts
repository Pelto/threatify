import { checkIntegrity } from '../model/integrity.js'
import type { Issue } from '../model/issues.js'
import { ENTITY_COLLECTION, ENTITY_SCHEMA, ScopeSchema, type Model } from '../model/schema.js'
import type { ChangeItem, Decision, Op, Proposal } from './schema.js'

type Result = { ok: true; model: Model } | { ok: false; issues: Issue[] }
type Entity = { id: string; evidence: unknown[] }

const err = (code: string, path: string, message: string): Issue => ({ level: 'error', code, path, message })

// Mitigations have no evidence field, so an override applies their ops without asserted evidence.
function appendAsserted(entity: Entity, asserted: (() => unknown) | undefined): void {
  if (asserted && Array.isArray(entity.evidence)) entity.evidence.push(asserted())
}

function applyOp(model: Model, op: Op, path: string, asserted: (() => unknown) | undefined): Issue | undefined {
  if (op.entity === 'scope') {
    if (op.op !== 'update') return err('bad-op', path, 'scope only supports update')
    const parsed = ScopeSchema.safeParse({ ...model.scope, ...op.set })
    if (!parsed.success) return err('invalid-entity', path, parsed.error.message)
    model.scope = parsed.data
    return undefined
  }
  const list = model[ENTITY_COLLECTION[op.entity]] as unknown as Entity[]
  const schema = ENTITY_SCHEMA[op.entity]
  const index = op.op === 'add' ? list.findIndex(e => e.id === (op.value as Entity | null)?.id) : list.findIndex(e => e.id === op.id)
  if (op.op === 'add') {
    if (index >= 0) return err('id-exists', path, `${op.entity} "${list[index]!.id}" already exists`)
    const parsed = schema.safeParse(op.value)
    if (!parsed.success) return err('invalid-entity', path, parsed.error.message)
    const entity = parsed.data as Entity
    appendAsserted(entity, asserted)
    list.push(entity)
    return undefined
  }
  if (index < 0) return err('id-missing', path, `${op.entity} "${op.id}" does not exist`)
  if (op.op === 'remove') {
    list.splice(index, 1)
    return undefined
  }
  if ('id' in op.set) return err('id-immutable', path, 'ids are stable and cannot be changed by update')
  const parsed = schema.safeParse({ ...list[index], ...op.set })
  if (!parsed.success) return err('invalid-entity', path, parsed.error.message)
  const entity = parsed.data as Entity
  appendAsserted(entity, asserted)
  list[index] = entity
  return undefined
}

type ItemDecision = { decision: 'accept' | 'reject' | 'override'; reason?: string }

const key = (i: Issue) => `${i.code}\0${i.path}\0${i.message}`

/**
 * Applies one item under a decision. Only an accepted change or an overridden pushback touches the model;
 * the input is never mutated and is returned as-is when nothing applies. Issue paths start at `path`,
 * and its last segment labels integrity errors.
 */
export function applyItem(model: Model, item: ChangeItem, d: ItemDecision, at: string, path = 'change'): Result {
  const label = path.split('.').at(-1)!
  if (d.decision === 'override' && (item.kind !== 'pushback' || !d.reason?.trim())) {
    return {
      ok: false,
      issues: [err('bad-decision', path, item.kind !== 'pushback'
        ? `override is only valid on a pushback ("${label}" is a change)`
        : `override of "${label}" needs a non-empty reason`)],
    }
  }
  const applies = d.decision === 'override' || (d.decision === 'accept' && item.kind === 'change')
  if (!applies) return { ok: true, model }

  const asserted = d.decision === 'override' ? () => ({ kind: 'asserted', reason: d.reason, by: 'user', at }) : undefined
  const baseline = new Set(checkIntegrity(model).map(key))
  const next = structuredClone(model)
  for (const [n, op] of item.ops.entries()) {
    const issue = applyOp(next, op, `${path}.ops.${n}`, asserted)
    if (issue) return { ok: false, issues: [issue] }
  }
  const broken = checkIntegrity(next).filter(i => i.level === 'error' && !baseline.has(key(i)))
  if (broken.length) return { ok: false, issues: broken.map(i => ({ ...i, message: `${label}: ${i.message}` })) }
  return { ok: true, model: next }
}

export function applyDecisions(model: Model, proposal: Proposal, decisions: Decision[], decidedAt: string): Result {
  const issues: Issue[] = []
  const byItem = new Map<string, Decision[]>()
  for (const d of decisions) byItem.set(d.item, [...(byItem.get(d.item) ?? []), d])

  for (const item of proposal.items) {
    const ds = byItem.get(item.id) ?? []
    if (ds.length !== 1) {
      issues.push(err('undecided-item', `items.${item.id}`, ds.length === 0 ? `no decision for item "${item.id}"` : `${ds.length} decisions for item "${item.id}"`))
    }
  }
  if (issues.length) return { ok: false, issues }

  // bad-decision is reported for every item up front; applying then stops at the first failure
  for (const item of proposal.items) {
    const r = applyItem(model, item, byItem.get(item.id)![0]!, decidedAt, `items.${item.id}`)
    if (!r.ok && r.issues[0]?.code === 'bad-decision') issues.push(...r.issues)
  }
  if (issues.length) return { ok: false, issues }

  let next = model
  for (const item of proposal.items) {
    const r = applyItem(next, item, byItem.get(item.id)![0]!, decidedAt, `items.${item.id}`)
    if (!r.ok) return r
    next = r.model
  }
  return { ok: true, model: next === model ? structuredClone(model) : next }
}
