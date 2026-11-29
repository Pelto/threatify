import { ENTITY_COLLECTION, type Model } from '@core/model/schema.js'
import type { Issue } from '@core/model/issues.js'
import { applyDecisions } from '@core/proposal/apply.js'
import type { Decision, Op, Proposal } from '@core/proposal/schema.js'
import type { RenderOpts } from '@core/render/svg.js'

type Highlight = NonNullable<RenderOpts['highlight']>
export type Preview = { ok: true; model: Model; highlight: Highlight } | { ok: false; issues: Issue[] }

const MAX = 40
const short = (s: string) => (s.length > MAX ? `${s.slice(0, MAX)}…` : s)

/** A value as readable text: missing as (none), records as `k: v, k2: v2`, arrays comma-separated. */
export function fmtValue(v: unknown): string {
  if (v === undefined || v === null) return '(none)'
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map(fmtValue).join(', ')
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${fmtValue(x)}`).join(', ')
  return String(v)
}

/** A readable line for one op. `title` carries the untruncated text when any value was shortened. */
export function opLine(op: Op, model?: Model | null): { text: string; title?: string } {
  if (op.op === 'add') {
    const v = (op.value ?? {}) as Record<string, unknown>
    const detail = op.entity === 'flow' ? `${fmtValue(v.from)} → ${fmtValue(v.to)}` : fmtValue(v.name ?? v.title ?? '')
    return { text: ['+ add', op.entity, fmtValue(v.id), op.entity === 'flow' || detail ? detail : ''].filter(Boolean).join(' ') }
  }
  if (op.op === 'remove') return { text: `− remove ${op.entity} ${op.id}` }
  const label = op.entity === 'scope' ? 'scope' : op.id
  const current = model
    ? op.entity === 'scope'
      ? (model.scope as Record<string, unknown>)
      : (model[ENTITY_COLLECTION[op.entity]] as unknown as Record<string, unknown>[]).find(e => e.id === op.id)
    : undefined
  const fields = Object.entries(op.set).map(([k, v]) => {
    const oldText = current ? fmtValue(current[k]) : undefined
    const newText = fmtValue(v)
    return {
      full: `${k} ${oldText === undefined ? '' : `${oldText} → `}${newText}`,
      shown: `${k} ${oldText === undefined ? '' : `${short(oldText)} → `}${short(newText)}`,
    }
  })
  const shown = fields.map(f => f.shown).join(', ')
  const full = fields.map(f => f.full).join(', ')
  const text = `~ update ${label}: ${shown}`
  return full === shown ? { text } : { text, title: `${label}: ${full}` }
}

const addedId = (op: Op) => (op.op === 'add' ? [fmtValue((op.value as { id?: unknown } | null)?.id)] : [])

/**
 * Preview: undecided items (and overrides still missing a reason) count as accept. Remove ops are not applied,
 * so the removed entities stay in the preview model and are shown with the `removed` highlight.
 */
export function previewOf(model: Model, proposal: Proposal, tentative: Decision[]): Preview {
  const byItem = new Map(
    tentative.filter(d => !(d.decision === 'override' && !d.reason?.trim())).map(d => [d.item, d]),
  )
  const effective = proposal.items.map(i => byItem.get(i.id) ?? { item: i.id, decision: 'accept' as const })
  const withoutRemoves: Proposal = {
    ...proposal,
    items: proposal.items.map(i => ({ ...i, ops: i.ops.filter(o => o.op !== 'remove') })),
  }
  const r = applyDecisions(model, withoutRemoves, effective, new Date().toISOString())
  if (!r.ok) return r
  const highlight: Highlight = { added: [], changed: [], removed: [] }
  for (const item of proposal.items) {
    const d = byItem.get(item.id)?.decision ?? 'accept'
    if (!(d === 'override' || (d === 'accept' && item.kind === 'change'))) continue
    for (const op of item.ops) {
      if (op.op === 'add') highlight.added.push(...addedId(op))
      else if (op.op === 'remove') highlight.removed.push(op.id)
      else if (op.entity !== 'scope') highlight.changed.push(op.id)
    }
  }
  return { ok: true, model: r.model, highlight }
}
