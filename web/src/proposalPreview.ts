import { ENTITY_COLLECTION, type Model } from '@core/model/schema.js'
import type { Issue } from '@core/model/issues.js'
import { applyDecisions } from '@core/proposal/apply.js'
import type { Decision, Op, Proposal } from '@core/proposal/schema.js'
import type { RenderOpts } from '@core/render/svg.js'

type Highlight = NonNullable<RenderOpts['highlight']>
export type Preview = { ok: true; model: Model; highlight: Highlight } | { ok: false; issues: Issue[] }

const MAX = 40
const fmt = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v) ?? 'undefined')
const short = (s: string) => (s.length > MAX ? `${s.slice(0, MAX)}…` : s)

/** A readable line for one op. `title` carries the untruncated text when any value was shortened. */
export function opLine(op: Op, model?: Model | null): { text: string; title?: string } {
  if (op.op === 'add') {
    const v = (op.value ?? {}) as Record<string, unknown>
    const detail = op.entity === 'flow' ? `${fmt(v.from)} → ${fmt(v.to)}` : v.name ?? v.title ?? ''
    return { text: `+ add ${op.entity} ${fmt(v.id)} ${fmt(detail)}`.trimEnd().replace(/ ""$/, '') }
  }
  if (op.op === 'remove') return { text: `− remove ${op.entity} ${op.id}` }
  const id = op.entity === 'scope' ? 'scope' : op.id
  const current = model
    ? op.entity === 'scope'
      ? (model.scope as Record<string, unknown>)
      : (model[ENTITY_COLLECTION[op.entity]] as unknown as Record<string, unknown>[]).find(e => e.id === op.id)
    : undefined
  const parts = Object.entries(op.set).map(([k, v]) => ({
    full: `${k} ${current ? `${fmt(current[k])} → ` : '→ '}${fmt(v)}`,
    shown: `${k} ${current ? `${short(fmt(current[k]))} → ` : '→ '}${short(fmt(v))}`,
  }))
  const text = `~ update ${op.entity === 'scope' ? '' : `${id}: `}${parts.map(p => p.shown).join(', ')}`.replace('update : ', 'update scope: ')
  const full = parts.map(p => p.full).join(', ')
  return full === parts.map(p => p.shown).join(', ') ? { text } : { text, title: `${id}: ${full}` }
}

const addedId = (op: Op) => (op.op === 'add' ? [fmt((op.value as { id?: unknown } | null)?.id)] : [])

/** Preview: undecided items count as accept; highlight comes from the ops that would be applied. */
export function previewOf(model: Model, proposal: Proposal, tentative: Decision[]): Preview {
  const byItem = new Map(tentative.map(d => [d.item, d]))
  const effective = proposal.items.map(i => byItem.get(i.id) ?? { item: i.id, decision: 'accept' as const })
  const r = applyDecisions(model, proposal, effective, new Date().toISOString())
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
