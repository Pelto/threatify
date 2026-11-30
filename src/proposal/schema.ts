import { z } from 'zod'
import { EvidenceSchema } from '../model/schema.js'

const nonEmpty = z.string().min(1)
const EntityKindSchema = z.enum(['boundary', 'element', 'flow', 'principal', 'threat', 'mitigation'])

const AddOp = z.strictObject({ op: z.literal('add'), entity: EntityKindSchema, value: z.unknown() })
const UpdateOp = z.strictObject({
  op: z.literal('update'),
  entity: EntityKindSchema,
  id: nonEmpty,
  set: z.record(z.string(), z.unknown()),
})
const UpdateScopeOp = z.strictObject({
  op: z.literal('update'),
  entity: z.literal('scope'),
  set: z.record(z.string(), z.unknown()),
})
const RemoveOp = z.strictObject({ op: z.literal('remove'), entity: EntityKindSchema, id: nonEmpty })

export const OpSchema = z.union([AddOp, UpdateOp, UpdateScopeOp, RemoveOp])
export type Op = z.infer<typeof OpSchema>

/** The fields a change item and a proposal item share. */
export const changeItemFields = {
  kind: z.enum(['change', 'pushback']),
  reason: nonEmpty,
  ops: z.array(OpSchema),
  message: z.string().optional(),
  evidence: z.array(EvidenceSchema).optional(),
}

type PushbackShape = { kind: 'change' | 'pushback'; message?: string | undefined; evidence?: unknown[] | undefined }

/** A pushback must explain itself and carry evidence. Shared by every item schema (zod forbids `.omit` on refined objects). */
export const pushbackRules = (item: PushbackShape, ctx: z.RefinementCtx): void => {
  if (item.kind !== 'pushback') return
  if (!item.message) ctx.addIssue({ code: 'custom', path: ['message'], message: 'a pushback requires a message' })
  if (!item.evidence?.length) {
    ctx.addIssue({ code: 'custom', path: ['evidence'], message: 'a pushback requires at least one evidence entry' })
  }
}

export const ProposalItemSchema = z
  .strictObject({ id: nonEmpty, comment: z.string().optional(), ...changeItemFields })
  .superRefine(pushbackRules)
export type ProposalItem = z.infer<typeof ProposalItemSchema>

/** A proposal item without id and comment: what the agent attaches to a thread reply. */
export const ChangeItemSchema = z.strictObject(changeItemFields).superRefine(pushbackRules)
export type ChangeItem = z.infer<typeof ChangeItemSchema>

export const ProposalSchema = z.strictObject({
  round: z.number().int().min(1),
  message: z.string().optional(),
  items: z.array(ProposalItemSchema),
})
export type Proposal = z.infer<typeof ProposalSchema>

export const DecisionSchema = z.strictObject({
  item: nonEmpty,
  decision: z.enum(['accept', 'reject', 'override']),
  reason: z.string().optional(),
})
export type Decision = z.infer<typeof DecisionSchema>

export const DecisionsSchema = z.strictObject({
  round: z.number().int().min(1),
  decidedAt: nonEmpty,
  decisions: z.array(DecisionSchema),
})
export type Decisions = z.infer<typeof DecisionsSchema>
