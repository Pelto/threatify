import { z, type ZodType } from 'zod'

const nonEmpty = z.string().min(1)

const FileEvidenceSchema = z.strictObject({
  kind: z.literal('file'),
  ref: nonEmpty,
  note: z.string().optional(),
})
const ResourceEvidenceSchema = z.strictObject({
  kind: z.literal('resource'),
  id: nonEmpty,
  provider: z.string().optional(),
  note: z.string().optional(),
})
const VerifiedEvidenceSchema = z.strictObject({
  kind: z.literal('verified'),
  method: nonEmpty,
  description: nonEmpty,
  at: z.iso.datetime({ offset: true }),
  command: z.string().optional(),
  account: z.string().optional(),
  region: z.string().optional(),
  profile: z.string().optional(),
  output: z.string().optional(),
  attachment: z.string().optional(),
  resource: z.string().optional(),
})
const AssertedEvidenceSchema = z.strictObject({
  kind: z.literal('asserted'),
  reason: nonEmpty,
  by: z.string().optional(),
  at: z.string().optional(),
})

export const EvidenceSchema = z.discriminatedUnion('kind', [
  FileEvidenceSchema,
  ResourceEvidenceSchema,
  VerifiedEvidenceSchema,
  AssertedEvidenceSchema,
])
export type Evidence = z.infer<typeof EvidenceSchema>

const evidenceList = z.array(EvidenceSchema).min(1)

export const BoundarySchema = z.strictObject({
  id: nonEmpty,
  name: nonEmpty,
  kind: z.enum([
    'internet', 'org', 'org-unit', 'account', 'resource-group', 'region', 'network',
    'subnet', 'perimeter', 'cluster', 'namespace', 'saas', 'other',
  ]),
  provider: z.string().optional(),
  native: z.string().optional(),
  parent: z.string().optional(),
  evidence: evidenceList,
})
export type Boundary = z.infer<typeof BoundarySchema>

export const ElementSchema = z.strictObject({
  id: nonEmpty,
  name: nonEmpty,
  kind: z.enum(['external', 'process', 'store']),
  tech: z.string().optional(),
  c4: z.enum(['system', 'container', 'component']),
  parent: z.string().optional(),
  boundary: nonEmpty,
  principal: z.string().optional(),
  authCheckpoint: z.boolean().optional(),
  notable: z.record(z.string(), z.string()).optional(),
  evidence: evidenceList,
})
export type Element = z.infer<typeof ElementSchema>

export const FlowSchema = z.strictObject({
  id: nonEmpty,
  from: nonEmpty,
  to: nonEmpty,
  label: nonEmpty,
  protocol: z.string().optional(),
  data: z.strictObject({ description: z.string(), classification: z.string() }).optional(),
  authn: z.string().optional(),
  encrypted: z.boolean().optional(),
  evidence: evidenceList,
})
export type Flow = z.infer<typeof FlowSchema>

export const PrincipalSchema = z.strictObject({
  id: nonEmpty,
  name: z.string().optional(),
  provider: z.string().optional(),
  kind: nonEmpty,
  trust: z.array(z.string()),
  permissions: z.array(
    z.strictObject({
      actions: z.array(z.string()),
      resources: z.array(z.string()),
      broad: z.boolean().optional(),
      note: z.string().optional(),
    }),
  ),
  evidence: evidenceList,
})
export type Principal = z.infer<typeof PrincipalSchema>

const level = z.enum(['low', 'med', 'high'])

export const ThreatSchema = z.strictObject({
  id: z.string().regex(/^T\d+$/),
  title: nonEmpty,
  targets: z.array(z.string()).min(1),
  stride: z.array(z.enum(['S', 'T', 'R', 'I', 'D', 'E'])).min(1),
  checklistRef: z.array(z.string()).optional(),
  narrative: nonEmpty,
  evidence: evidenceList,
  existingControls: z.array(z.strictObject({ description: nonEmpty, evidence: evidenceList })).default([]),
  likelihood: level,
  impact: level,
  status: z.enum(['open', 'mitigated', 'mitigate', 'accepted', 'not-applicable']),
  rationale: z.string().optional(),
})
export type Threat = z.infer<typeof ThreatSchema>

export const MitigationSchema = z.strictObject({
  id: z.string().regex(/^M\d+$/),
  title: nonEmpty,
  threats: z.array(z.string()).min(1),
  targets: z.array(z.string()).default([]),
  description: nonEmpty,
  change: nonEmpty,
  priority: level,
  owner: z.string().optional(),
})
export type Mitigation = z.infer<typeof MitigationSchema>

export const RepoSnapshotSchema = z.strictObject({
  name: z.string().regex(/^[^/\s]+\/[^/\s]+$/),
  path: z.string().optional(),
  remote: z.string().optional(),
  commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  dirty: z.array(z.string()).default([]),
})
export type RepoSnapshot = z.infer<typeof RepoSnapshotSchema>

export const CloudTargetSchema = z.strictObject({
  provider: nonEmpty,
  account: nonEmpty,
  region: z.string().optional(),
  profile: z.string().optional(),
})
export type CloudTarget = z.infer<typeof CloudTargetSchema>

export const ScopeSchema = z.strictObject({
  request: nonEmpty,
  interpretation: nonEmpty,
  focus: z.array(z.string()).default([]),
  level: z.enum(['system', 'container', 'component']),
  environment: z.string().default('prod'),
  date: z.iso.date(),
  repos: z.array(RepoSnapshotSchema).default([]),
  cloud: z.array(CloudTargetSchema).default([]),
})
export type Scope = z.infer<typeof ScopeSchema>

export const ModelSchema = z.strictObject({
  version: z.literal(1),
  title: nonEmpty,
  scope: ScopeSchema,
  boundaries: z.array(BoundarySchema),
  elements: z.array(ElementSchema),
  flows: z.array(FlowSchema),
  principals: z.array(PrincipalSchema).default([]),
  threats: z.array(ThreatSchema).default([]),
  mitigations: z.array(MitigationSchema).default([]),
})
export type Model = z.infer<typeof ModelSchema>

export type EntityKind = 'boundary' | 'element' | 'flow' | 'principal' | 'threat' | 'mitigation'

export const ENTITY_COLLECTION: Record<EntityKind, keyof Model> = {
  boundary: 'boundaries',
  element: 'elements',
  flow: 'flows',
  principal: 'principals',
  threat: 'threats',
  mitigation: 'mitigations',
}

export const ENTITY_SCHEMA: Record<EntityKind, ZodType> = {
  boundary: BoundarySchema,
  element: ElementSchema,
  flow: FlowSchema,
  principal: PrincipalSchema,
  threat: ThreatSchema,
  mitigation: MitigationSchema,
}
