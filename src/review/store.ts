import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { z } from 'zod'
import { checkIntegrity } from '../model/integrity.js'
import { loadModel, serializeModel } from '../model/io.js'
import { hasErrors, type Issue } from '../model/issues.js'
import type { Model } from '../model/schema.js'
import { applyDecisions } from '../proposal/apply.js'
import { DecisionsSchema, ProposalSchema, type Decision, type Decisions, type Proposal } from '../proposal/schema.js'

const StageSchema = z.enum(['model', 'threats', 'mitigations', 'done'])
export type Stage = z.infer<typeof StageSchema>

const CommentTargetSchema = z.strictObject({
  type: z.enum(['element', 'flow', 'boundary', 'threat', 'mitigation', 'canvas']),
  id: z.string().min(1).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
})
export type CommentTarget = z.infer<typeof CommentTargetSchema>

const CommentSchema = z.strictObject({ id: z.string().min(1), target: CommentTargetSchema, text: z.string() })
export type Comment = z.infer<typeof CommentSchema>

const TriageSchema = z.strictObject({
  threat: z.string().min(1),
  status: z.enum(['open', 'mitigate', 'accepted', 'not-applicable']),
  rationale: z.string().optional(),
})
export type Triage = z.infer<typeof TriageSchema>

const SubmissionSchema = z.strictObject({
  round: z.number().int().min(1),
  stage: StageSchema,
  type: z.enum(['comments', 'stage-change']),
  toStage: StageSchema.optional(),
  submittedAt: z.string().min(1),
  comments: z.array(CommentSchema),
  triage: z.array(TriageSchema),
})
export type Submission = z.infer<typeof SubmissionSchema>

const SubmitInputSchema = z.strictObject({
  type: z.enum(['comments', 'stage-change']),
  toStage: StageSchema.optional(),
  comments: z.array(CommentSchema),
  triage: z.array(TriageSchema),
})
export type SubmitInput = z.infer<typeof SubmitInputSchema>

export type RoundInfo = {
  round: number
  dir: string
  submission: Submission
  proposal?: Proposal
  proposalIssues?: Issue[]
  decisions?: Decisions
}
export type Status = 'drafting' | 'agent-working' | 'awaiting-decisions' | 'awaiting-user'

const DraftEntrySchema = z.strictObject({
  at: z.string().min(1),
  message: z.string().min(1),
  /** Model ids the finding added or touched; the page highlights them. */
  ids: z.array(z.string().min(1)).optional(),
})
export type DraftEntry = z.infer<typeof DraftEntrySchema>

const DraftSchema = z.strictObject({
  startedAt: z.string().min(1),
  /** Set once the agent declares the first draft complete; review can start only then. */
  done: z.boolean(),
  entries: z.array(DraftEntrySchema),
})
/** The agent's running log of findings while it drafts the first model (review/draft.json). */
export type Draft = z.infer<typeof DraftSchema>

export class ConflictError extends Error {}

const err = (code: string, p: string, message: string): Issue => ({ level: 'error', code, path: p, message })
const zodIssues = (e: z.ZodError, code: string, file: string): Issue[] =>
  e.issues.map(i => err(code, [file, ...i.path].join('.'), i.message))

const tmpName = (file: string) => path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`)

export async function writeFileAtomic(file: string, text: string): Promise<void> {
  const tmp = tmpName(file)
  try {
    await fs.writeFile(tmp, text)
    await fs.rename(tmp, file)
  } catch (e) {
    await fs.rm(tmp, { force: true })
    throw e
  }
}

const chains = new Map<string, Promise<unknown>>()
const STALE_MS = 30_000
const RETRY_MS = 50
const WAIT_MS = 2_000

async function acquireLockFile(lock: string): Promise<void> {
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    try {
      const h = await fs.open(lock, 'wx')
      await h.close()
      return
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    try {
      const st = await fs.stat(lock)
      if (Date.now() - st.mtimeMs > STALE_MS) {
        await fs.rm(lock, { force: true })
        continue
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw e
    }
    if (Date.now() >= deadline) throw new ConflictError('review is locked by another operation')
    await new Promise(r => setTimeout(r, RETRY_MS))
  }
}

/** Serialises mutating operations: per-folder promise chain in-process plus review/.lock across processes. */
export async function withReviewLock<T>(folder: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(folder)
  const prev = chains.get(key) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(async () => {
    await fs.mkdir(reviewDir(folder), { recursive: true })
    const lock = path.join(reviewDir(folder), '.lock')
    await acquireLockFile(lock)
    try {
      return await fn()
    } finally {
      await fs.rm(lock, { force: true })
    }
  })
  chains.set(key, run)
  try {
    return await run
  } finally {
    if (chains.get(key) === run) chains.delete(key)
  }
}

export async function readOptional(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}

export function parseJson(text: string, file: string): { ok: true; value: unknown } | { ok: false; issues: Issue[] } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (e) {
    return { ok: false, issues: [err('json-syntax', file, (e as Error).message)] }
  }
}

export const reviewDir = (folder: string) => path.join(folder, 'review')
const roundName = (n: number) => `round-${String(n).padStart(2, '0')}`

async function roundNumbers(folder: string): Promise<number[]> {
  let names: string[]
  try {
    names = await fs.readdir(reviewDir(folder))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  return names
    .map(n => /^round-(\d+)$/.exec(n))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(m => Number(m[1]))
    .sort((a, b) => a - b)
}

async function readRound(folder: string, round: number): Promise<RoundInfo | undefined> {
  const dir = path.join(reviewDir(folder), roundName(round))
  const commentsText = await readOptional(path.join(dir, 'comments.json'))
  if (commentsText === undefined) return undefined // missing or malformed comments.json: skip the round
  const json = parseJson(commentsText, 'comments.json')
  if (!json.ok) return undefined // unparseable submission: skip the round
  const s = SubmissionSchema.safeParse(json.value)
  if (!s.success) return undefined
  const info: RoundInfo = { round, dir, submission: s.data }

  const proposalText = await readOptional(path.join(dir, 'proposal.yaml'))
  if (proposalText !== undefined) {
    const doc = parseDocument(proposalText)
    if (doc.errors.length > 0) {
      info.proposalIssues = doc.errors.map(e => err('yaml-syntax', 'proposal.yaml', e.message))
    } else {
      const p = ProposalSchema.safeParse(doc.toJS())
      if (p.success) info.proposal = p.data
      else info.proposalIssues = zodIssues(p.error, 'schema', 'proposal.yaml')
    }
  }

  const decisionsText = await readOptional(path.join(dir, 'decisions.json'))
  if (decisionsText !== undefined) {
    const j = parseJson(decisionsText, 'decisions.json')
    const d = j.ok ? DecisionsSchema.safeParse(j.value) : undefined
    if (d?.success) info.decisions = d.data // malformed decisions are treated as absent
  }
  return info
}

export async function listRounds(folder: string): Promise<RoundInfo[]> {
  const rounds: RoundInfo[] = []
  for (const n of await roundNumbers(folder)) {
    const r = await readRound(folder, n)
    if (r) rounds.push(r)
  }
  return rounds
}

/** True while the agent is still building the first draft: a draft log exists, is not done, and review has not started. */
export const isDrafting = (draft: Draft | undefined, rounds: RoundInfo[]): boolean =>
  draft !== undefined && !draft.done && rounds.length === 0

export function deriveStatus(
  modelExists: boolean,
  rounds: RoundInfo[],
  drafting = false,
): { stage: Stage; status: Status; round: number } {
  let stage: Stage = 'model'
  for (const r of rounds) {
    if (r.submission.type === 'stage-change' && r.submission.toStage) stage = r.submission.toStage
  }
  const latest = rounds.at(-1)
  const round = latest?.round ?? 0
  let status: Status
  if (!modelExists || drafting) status = 'drafting'
  else if (!latest) status = 'awaiting-user'
  else if (!latest.proposal && !latest.proposalIssues) status = 'agent-working'
  else if (!latest.decisions) status = 'awaiting-decisions'
  else status = 'awaiting-user'
  return { stage, status, round }
}

export async function findPending(folder: string): Promise<RoundInfo | undefined> {
  const latest = (await listRounds(folder)).at(-1)
  return latest && !latest.proposal && !latest.proposalIssues ? latest : undefined
}

const draftFile = (folder: string) => path.join(reviewDir(folder), 'draft.json')

/** The draft log, or undefined when there is none or it is malformed. */
export async function readDraft(folder: string): Promise<Draft | undefined> {
  const text = await readOptional(draftFile(folder))
  if (text === undefined) return undefined
  const json = parseJson(text, 'draft.json')
  if (!json.ok) return undefined
  const d = DraftSchema.safeParse(json.value)
  return d.success ? d.data : undefined
}

export type ProgressInput = { message: string; ids?: string[]; done?: boolean }

async function recordProgressLocked(folder: string, input: ProgressInput, now: Date): Promise<Draft> {
  if ((await listRounds(folder)).length > 0) {
    throw new ConflictError('review has started; draft progress is closed, changes go through proposals')
  }
  const at = now.toISOString()
  const prev = await readDraft(folder)
  const entry: DraftEntry = { at, message: input.message, ...(input.ids?.length ? { ids: input.ids } : {}) }
  const draft: Draft = { startedAt: prev?.startedAt ?? at, done: input.done ?? false, entries: [...(prev?.entries ?? []), entry] }
  await writeFileAtomic(draftFile(folder), JSON.stringify(draft, null, 2) + '\n')
  return draft
}

/** Append a finding to the draft log. `done` ends drafting; a later entry without it reopens the draft. */
export function recordProgress(folder: string, input: ProgressInput, now: Date = new Date()): Promise<Draft> {
  return withReviewLock(folder, () => recordProgressLocked(folder, input, now))
}

async function modelState(folder: string) {
  const loaded = await loadModel(folder)
  const exists = loaded.ok || !loaded.issues.some(i => i.code === 'model-missing')
  return { loaded, exists }
}

function validateTargets(model: Model, input: SubmitInput): Issue[] {
  const ids: Record<string, Set<string>> = {
    element: new Set(model.elements.map(e => e.id)),
    flow: new Set(model.flows.map(f => f.id)),
    boundary: new Set(model.boundaries.map(b => b.id)),
    threat: new Set(model.threats.map(t => t.id)),
    mitigation: new Set(model.mitigations.map(m => m.id)),
  }
  const issues: Issue[] = []
  input.comments.forEach((c, i) => {
    const { type, id } = c.target
    if (type === 'canvas') return
    if (id !== undefined && !ids[type]!.has(id)) {
      issues.push(err('unknown-target', `comments.${i}.target.id`, `${type} "${id}" does not exist`))
    }
  })
  input.triage.forEach((t, i) => {
    if (!ids.threat!.has(t.threat)) issues.push(err('unknown-threat', `triage.${i}.threat`, `threat "${t.threat}" does not exist`))
  })
  return issues
}

async function submitLocked(
  folder: string,
  input: { type: Submission['type']; toStage?: Stage; comments: Comment[]; triage: Triage[] },
  now: Date = new Date(),
): Promise<{ ok: true; submission: Submission } | { ok: false; issues: Issue[] }> {
  const { loaded, exists } = await modelState(folder)
  const rounds = await listRounds(folder)
  const state = deriveStatus(exists, rounds, isDrafting(await readDraft(folder), rounds))
  if (state.status !== 'awaiting-user') throw new ConflictError(`cannot submit while status is ${state.status}`)
  if (!loaded.ok) return { ok: false, issues: loaded.issues }

  const parsed = SubmitInputSchema.safeParse(input)
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error, 'schema', 'submission') }
  const data = parsed.data
  if (data.type === 'stage-change' && !data.toStage) {
    return { ok: false, issues: [err('schema', 'submission.toStage', 'a stage-change requires toStage')] }
  }
  const targetIssues = validateTargets(loaded.model, data)
  if (targetIssues.length > 0) return { ok: false, issues: targetIssues }

  const model = structuredClone(loaded.model)
  for (const t of data.triage) {
    const threat = model.threats.find(x => x.id === t.threat)!
    threat.status = t.status
    if (t.rationale !== undefined) threat.rationale = t.rationale
  }
  const integrity = checkIntegrity(model)
  if (hasErrors(integrity)) return { ok: false, issues: integrity }

  const round = Math.max(0, ...(await roundNumbers(folder))) + 1
  const submission: Submission = {
    round,
    stage: state.stage,
    type: data.type,
    ...(data.toStage ? { toStage: data.toStage } : {}),
    submittedAt: now.toISOString(),
    comments: data.comments,
    triage: data.triage,
  }
  const dir = path.join(reviewDir(folder), roundName(round))
  await fs.mkdir(dir, { recursive: true })
  await writeFileAtomic(path.join(dir, 'comments.json'), JSON.stringify(submission, null, 2) + '\n')
  if (data.triage.length > 0) await writeFileAtomic(path.join(folder, 'model.yaml'), serializeModel(model))
  return { ok: true, submission }
}

async function decideLocked(
  folder: string,
  round: number,
  decisions: Decision[],
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; issues: Issue[] }> {
  const { loaded, exists } = await modelState(folder)
  const rounds = await listRounds(folder)
  const state = deriveStatus(exists, rounds)
  if (state.status !== 'awaiting-decisions' || state.round !== round) {
    throw new ConflictError(`round ${round} is not awaiting decisions (latest: round ${state.round}, ${state.status})`)
  }
  const latest = rounds.at(-1)!
  if (!latest.proposal) return { ok: false, issues: latest.proposalIssues ?? [] }
  if (!loaded.ok) return { ok: false, issues: loaded.issues }

  const decidedAt = now.toISOString()
  const applied = applyDecisions(loaded.model, latest.proposal, decisions, decidedAt)
  if (!applied.ok) return { ok: false, issues: applied.issues }

  const record: Decisions = { round, decidedAt, decisions }
  const modelFile = path.join(folder, 'model.yaml')
  const decisionsFile = path.join(latest.dir, 'decisions.json')
  const tmpModel = tmpName(modelFile)
  const tmpDecisions = tmpName(decisionsFile)
  try {
    await fs.writeFile(tmpModel, serializeModel(applied.model))
    await fs.writeFile(tmpDecisions, JSON.stringify(record, null, 2) + '\n')
    // Residual window accepted: a crash between these two back-to-back renames leaves
    // the model updated without decisions.json.
    await fs.rename(tmpModel, modelFile)
    await fs.rename(tmpDecisions, decisionsFile)
  } finally {
    await fs.rm(tmpModel, { force: true })
    await fs.rm(tmpDecisions, { force: true })
  }
  return { ok: true }
}

export function submit(
  folder: string,
  input: { type: Submission['type']; toStage?: Stage; comments: Comment[]; triage: Triage[] },
  now: Date = new Date(),
): Promise<{ ok: true; submission: Submission } | { ok: false; issues: Issue[] }> {
  return withReviewLock(folder, () => submitLocked(folder, input, now))
}

export function decide(
  folder: string,
  round: number,
  decisions: Decision[],
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; issues: Issue[] }> {
  return withReviewLock(folder, () => decideLocked(folder, round, decisions, now))
}
