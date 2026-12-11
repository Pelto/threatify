import path from 'node:path'
import { z } from 'zod'
import { looksLikeSecret } from '../model/evidence.js'
import type { Issue } from '../model/issues.js'
import { loadModel, serializeModel } from '../model/io.js'
import type { Model } from '../model/schema.js'
import { checkChanges } from '../model/validate.js'
import { applyItem } from '../proposal/apply.js'
import { ChangeItemSchema, changeItemFields, pushbackRules, type ChangeItem } from '../proposal/schema.js'
import { EXPLAIN_TEXT, isAskedOfAgent, isThreadResolved, threadStatus, type ThreadStatus } from './threadModel.js'
import {
  ConflictError,
  isDrafting,
  parseJson,
  readDraft,
  readOptional,
  reviewDir,
  withReviewLock,
  writeFileAtomic,
} from './store.js'

const nonEmpty = z.string().min(1)
const StageSchema = z.enum(['model', 'threats', 'mitigations', 'done'])
export type Stage = z.infer<typeof StageSchema>

const ItemTypeSchema = z.enum(['element', 'flow', 'boundary', 'threat', 'mitigation'])

/** The diagram item a canvas pin belongs to, and the pin's offset from that item's pin point. */
export const CanvasAnchorSchema = z.strictObject({
  type: z.enum(['element', 'flow', 'boundary']),
  id: nonEmpty,
  dx: z.number(),
  dy: z.number(),
})
/** What lay around a canvas pin when it was placed, nearest first: context for the agent. */
export const CanvasNearSchema = z.strictObject({
  boundary: nonEmpty.optional(),
  elements: z.array(nonEmpty).max(3),
  flows: z.array(nonEmpty).max(3),
})
export const CanvasTargetSchema = z.strictObject({
  type: z.literal('canvas'),
  x: z.number(),
  y: z.number(),
  anchor: CanvasAnchorSchema.optional(),
  near: CanvasNearSchema.optional(),
})
export type CanvasAnchor = z.infer<typeof CanvasAnchorSchema>
export type CanvasNear = z.infer<typeof CanvasNearSchema>
export type CanvasTarget = z.infer<typeof CanvasTargetSchema>

const ThreadTargetSchema = z.union([
  z.strictObject({ type: ItemTypeSchema, id: nonEmpty }),
  CanvasTargetSchema,
  z.strictObject({ type: z.literal('stage'), stage: StageSchema }),
])
export type ThreadTarget = z.infer<typeof ThreadTargetSchema>

const DecisionSchema = z.strictObject({
  decision: z.enum(['accept', 'reject', 'override']),
  reason: z.string().optional(),
  at: nonEmpty,
})
export type Decision = z.infer<typeof DecisionSchema>

const ChangeSchema = z
  .strictObject({
    ...changeItemFields,
    id: nonEmpty,
    decision: DecisionSchema.optional(),
    stale: z.strictObject({ error: z.string(), at: nonEmpty, pickedUpAt: z.string().optional(), answeredBy: z.string().optional() }).optional(),
  })
  .superRefine(pushbackRules)
export type Change = ChangeItem & {
  id: string
  decision?: Decision
  stale?: { error: string; at: string; pickedUpAt?: string; answeredBy?: string }
}

const MessageSchema = z.strictObject({
  id: nonEmpty,
  author: z.enum(['user', 'agent', 'event']),
  at: nonEmpty,
  text: z.string(),
  explain: z.boolean().optional(),
  notify: z.boolean().optional(),
  rejects: nonEmpty.optional(),
  pickedUpAt: z.string().optional(),
  answeredBy: z.string().optional(),
  changes: z.array(ChangeSchema).optional(),
})
export type Message = {
  id: string
  author: 'user' | 'agent' | 'event'
  at: string
  text: string
  explain?: boolean
  notify?: boolean
  /** On a notify event: the id of the change the user rejected with a reason. */
  rejects?: string
  pickedUpAt?: string
  answeredBy?: string
  changes?: Change[]
}

const ThreadSchema = z.strictObject({
  id: nonEmpty,
  target: ThreadTargetSchema,
  resolved: z.boolean(),
  messages: z.array(MessageSchema),
})
export type Thread = z.infer<typeof ThreadSchema>

const StageEventSchema = z.strictObject({
  id: nonEmpty,
  toStage: StageSchema,
  at: nonEmpty,
  pickedUpAt: z.string().optional(),
  answeredBy: z.string().optional(),
  superseded: z.boolean().optional(),
})
export type StageEvent = z.infer<typeof StageEventSchema>

const ThreadsFileSchema = z.strictObject({ threads: z.array(ThreadSchema), events: z.array(StageEventSchema) })
export type ThreadsFile = z.infer<typeof ThreadsFileSchema>

export class NotFoundError extends Error {}

export { EXPLAIN_TEXT, isThreadResolved, threadStatus, type ThreadStatus }


const threadsFile = (folder: string) => path.join(reviewDir(folder), 'threads.json')
const empty = (): ThreadsFile => ({ threads: [], events: [] })

/** The thread store; a missing or malformed file reads as empty. */
export async function readThreads(folder: string): Promise<ThreadsFile> {
  const text = await readOptional(threadsFile(folder))
  if (text === undefined) return empty()
  const json = parseJson(text, 'threads.json')
  if (!json.ok) return empty()
  const f = ThreadsFileSchema.safeParse(json.value)
  return f.success ? f.data : empty()
}

/** Like `readThreads`, but a file that exists and fails to parse or validate throws, so a write never overwrites it. */
async function readThreadsStrict(folder: string): Promise<ThreadsFile> {
  const text = await readOptional(threadsFile(folder))
  if (text === undefined) return empty()
  const json = parseJson(text, 'threads.json')
  const f = json.ok ? ThreadsFileSchema.safeParse(json.value) : undefined
  if (!f?.success) throw new ConflictError('review/threads.json could not be parsed or validated; fix or remove it before continuing')
  return f.data
}

/** The last non-superseded stage event's target stage, else 'model'. */
export function currentStage(f: ThreadsFile): Stage {
  return f.events.filter(e => !e.superseded).at(-1)?.toStage ?? 'model'
}

/** Next `${prefix}-N` where N is max existing + 1. */
export function nextId(prefix: string, ids: Iterable<string>): string {
  let max = 0
  for (const id of ids) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(id)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${prefix}-${max + 1}`
}

const allMessageIds = (f: ThreadsFile) => f.threads.flatMap(t => t.messages.map(m => m.id))

type MutateOpts<T> = {
  /** Agent-side operations keep working once the review is done, so the agent can answer the done event. */
  agent?: boolean
  /** Return false to leave threads.json untouched (default: always write). */
  write?: (result: T) => boolean
}

async function mutate<T>(folder: string, fn: (f: ThreadsFile) => T | Promise<T>, opts: MutateOpts<T> = {}): Promise<T> {
  return withReviewLock(folder, async () => {
    if (isDrafting(await readDraft(folder))) throw new ConflictError('the first draft is not finished; review has not started')
    const f = await readThreadsStrict(folder)
    if (!opts.agent && currentStage(f) === 'done') throw new ConflictError('the review is done')
    const result = await fn(f)
    if (opts.write?.(result) !== false) await writeFileAtomic(threadsFile(folder), JSON.stringify(f, null, 2) + '\n')
    return result
  })
}

type PostInput = { text: string; explain?: boolean }

function appendUser(f: ThreadsFile, thread: Thread, input: PostInput, now: Date): Message {
  const message: Message = {
    id: nextId('m', allMessageIds(f)),
    author: 'user',
    at: now.toISOString(),
    text: input.text.trim(),
    ...(input.explain ? { explain: true } : {}),
  }
  thread.messages.push(message)
  if (thread.target.type !== 'threat') thread.resolved = false
  return message
}

function checkInput(target: ThreadTarget, input: PostInput): void {
  if (!input.text.trim()) throw new ConflictError('message text is empty')
  if (input.explain) {
    if (target.type === 'canvas' || target.type === 'stage') throw new ConflictError('Explain is only available on items')
    if (input.text.trim() !== EXPLAIN_TEXT[target.type]) throw new ConflictError('explain text must be the fixed question')
  }
}

const sameTarget = (a: ThreadTarget, b: ThreadTarget): boolean => {
  if (a.type === 'canvas' || b.type === 'canvas') return false
  if (a.type === 'stage') return b.type === 'stage' && a.stage === b.stage
  return b.type === a.type && 'id' in b && a.id === b.id
}

export function postMessage(
  folder: string,
  target: ThreadTarget,
  input: PostInput,
  now: Date = new Date(),
): Promise<{ thread: Thread; message: Message }> {
  const parsedTarget = ThreadTargetSchema.safeParse(target)
  if (!parsedTarget.success) return Promise.reject(new ConflictError('invalid thread target'))
  return mutate(folder, f => {
    checkInput(parsedTarget.data, input)
    let thread = f.threads.find(t => sameTarget(t.target, parsedTarget.data))
    if (!thread) {
      thread = { id: nextId('th', f.threads.map(t => t.id)), target: parsedTarget.data, resolved: false, messages: [] }
      f.threads.push(thread)
    }
    return { thread, message: appendUser(f, thread, input, now) }
  })
}

export function postToThread(
  folder: string,
  threadId: string,
  input: PostInput,
  now: Date = new Date(),
): Promise<{ thread: Thread; message: Message }> {
  return mutate(folder, f => {
    const thread = f.threads.find(t => t.id === threadId)
    if (!thread) throw new NotFoundError(`thread ${threadId} does not exist`)
    checkInput(thread.target, input)
    return { thread, message: appendUser(f, thread, input, now) }
  })
}

export function setResolved(folder: string, threadId: string, resolved: boolean): Promise<Thread> {
  return mutate(folder, f => {
    const thread = f.threads.find(t => t.id === threadId)
    if (!thread) throw new NotFoundError(`thread ${threadId} does not exist`)
    if (thread.target.type === 'threat') throw new ConflictError('a threat thread is resolved by triaging the threat')
    thread.resolved = resolved
    return thread
  })
}

export function postStageEvent(folder: string, toStage: Stage, now: Date = new Date()): Promise<StageEvent> {
  return mutate(folder, f => {
    for (const e of f.events) if (!e.answeredBy && !e.superseded) e.superseded = true
    const event: StageEvent = { id: nextId('e', f.events.map(e => e.id)), toStage, at: now.toISOString() }
    f.events.push(event)
    return event
  })
}

// ---- agent side -------------------------------------------------------------

export type PendingThread = {
  thread: string
  target: ThreadTarget
  history: Message[]
  pending: (
    | { type: 'message'; id: string; text: string; explain: boolean }
    | { type: 'stale'; change: string; error: string; kind: 'change' | 'pushback'; reason: string; ops: ChangeItem['ops']; message?: string }
    | { type: 'triage'; id: string; text: string }
    | { type: 'rejected'; id: string; change: string; reason: string }
  )[]
}
export type PendingStage = { event: string; toStage: Stage }
export type Pending = { threads: PendingThread[]; stages: PendingStage[] }

/** What the agent still owes an answer to. `newOnly` drops items it has already picked up (an unanswered stale change counts until it is picked up). */
export function pendingItems(f: ThreadsFile, opts: { newOnly?: boolean } = {}): Pending {
  const fresh = (x: { pickedUpAt?: string | undefined }) => !opts.newOnly || !x.pickedUpAt
  const threads: PendingThread[] = []
  for (const t of f.threads) {
    const pending: PendingThread['pending'] = []
    const pendingIds = new Set<string>()
    for (const m of t.messages) {
      if (isAskedOfAgent(m) && fresh(m)) {
        pending.push(
          m.author === 'user'
            ? { type: 'message', id: m.id, text: m.text, explain: m.explain === true }
            : m.rejects
              ? { type: 'rejected', id: m.id, change: m.rejects, reason: m.text.replace(/^Change rejected(?: \(in the terminal\))?: /, '') }
              : { type: 'triage', id: m.id, text: m.text },
        )
        pendingIds.add(m.id)
      }
      for (const c of m.changes ?? []) {
        if (c.stale && !c.stale.answeredBy && fresh(c.stale)) {
          pending.push({
            type: 'stale',
            change: c.id,
            error: c.stale.error,
            kind: c.kind,
            reason: c.reason,
            ops: c.ops,
            ...(c.kind === 'pushback' && c.message ? { message: c.message } : {}),
          })
        }
      }
    }
    if (pending.length) threads.push({ thread: t.id, target: t.target, history: t.messages.filter(m => !pendingIds.has(m.id)), pending })
  }
  const stages = f.events
    .filter(e => !e.answeredBy && !e.superseded && fresh(e))
    .map(e => ({ event: e.id, toStage: e.toStage }))
  return { threads, stages }
}

export const HISTORY_LIMIT = 8

type CompactOp = { op: 'add' | 'update' | 'remove'; entity: string; id?: string }
type CompactChange = {
  id: string
  kind: 'change' | 'pushback'
  reason: string
  ops: CompactOp[]
  message?: string
  decision?: Decision
  stale?: { error: string }
}
export type CompactMessage = { id: string; author: Message['author']; at: string; text: string; explain?: boolean; changes?: CompactChange[] }
export type CompactThread = Omit<PendingThread, 'history'> & { history: CompactMessage[]; omitted?: number }

const compactOp = (op: ChangeItem['ops'][number]): CompactOp => {
  const id = op.op === 'add' ? addedId(op) : 'id' in op ? op.id : undefined
  return { op: op.op, entity: op.entity, ...(id !== undefined ? { id } : {}) }
}

/** The output form of a pending thread for the agent: the last `HISTORY_LIMIT` history messages, change ops reduced to op/entity/id, bookkeeping dropped. */
export function compactHistory(t: PendingThread, limit = HISTORY_LIMIT): CompactThread {
  const kept = t.history.slice(-limit)
  const omitted = t.history.length - kept.length
  const history = kept.map((m): CompactMessage => ({
    id: m.id,
    author: m.author,
    at: m.at,
    text: m.text,
    ...(m.explain ? { explain: true } : {}),
    ...(m.changes
      ? {
          changes: m.changes.map((c): CompactChange => ({
            id: c.id,
            kind: c.kind,
            reason: c.reason,
            ops: c.ops.map(compactOp),
            ...(c.kind === 'pushback' && c.message ? { message: c.message } : {}),
            ...(c.decision ? { decision: c.decision } : {}),
            ...(c.stale ? { stale: { error: c.stale.error } } : {}),
          })),
        }
      : {}),
  }))
  return { ...t, history, ...(omitted > 0 ? { omitted } : {}) }
}

/** Stamps `pickedUpAt` on the messages, stale changes and stage events in `items`. */
export function markPickedUp(folder: string, items: Pending, now: Date = new Date()): Promise<void> {
  const messageIds = new Set(items.threads.flatMap(t => t.pending.flatMap(p => (p.type === 'stale' ? [] : [p.id]))))
  const staleIds = new Set(items.threads.flatMap(t => t.pending.flatMap(p => (p.type === 'stale' ? [p.change] : []))))
  const eventIds = new Set(items.stages.map(s => s.event))
  const at = now.toISOString()
  return mutate(
    folder,
    f => {
      for (const m of f.threads.flatMap(t => t.messages)) {
        if (messageIds.has(m.id) && !m.pickedUpAt) m.pickedUpAt = at
        for (const c of m.changes ?? []) if (c.stale && staleIds.has(c.id) && !c.stale.pickedUpAt) c.stale.pickedUpAt = at
      }
      for (const e of f.events) if (eventIds.has(e.id) && !e.pickedUpAt) e.pickedUpAt = at
    },
    { agent: true },
  )
}

const MAX_REPLY = 20_000
const issue = (code: string, p: string, message: string): Issue => ({ level: 'error', code, path: p, message })

function findOrCreateThread(f: ThreadsFile, target: ThreadTarget): Thread {
  let thread = f.threads.find(t => sameTarget(t.target, target))
  if (!thread) {
    thread = { id: nextId('th', f.threads.map(t => t.id)), target, resolved: false, messages: [] }
    f.threads.push(thread)
  }
  return thread
}

const appendEvent = (f: ThreadsFile, thread: Thread, text: string, at: string, notify = false, rejects?: string): Message => {
  const m: Message = { id: nextId('m', allMessageIds(f)), author: 'event', at, text, ...(notify ? { notify: true } : {}), ...(rejects ? { rejects } : {}) }
  thread.messages.push(m)
  return m
}

const addedId = (op: ChangeItem['ops'][number]): string | undefined => {
  if (op.op !== 'add' || typeof op.value !== 'object' || op.value === null) return undefined
  const id = (op.value as { id?: unknown }).id
  return typeof id === 'string' ? id : undefined
}

/** Warns when an add op re-proposes an entity id that an undecided, non-stale change already adds. Not an error: the user may reject one of them. */
function pendingIdClashes(f: ThreadsFile, changes: ChangeItem[]): Issue[] {
  const pending = f.threads.flatMap(t =>
    t.messages.flatMap(m => (m.changes ?? []).filter(c => !c.decision && !c.stale).map(c => ({ c, thread: t.id }))),
  )
  const out: Issue[] = []
  for (const [n, item] of changes.entries()) {
    for (const [k, op] of item.ops.entries()) {
      const id = addedId(op)
      if (id === undefined || op.op !== 'add') continue
      const hit = pending.find(p => p.c.ops.some(o => o.op === 'add' && o.entity === op.entity && addedId(o) === id))
      if (hit) {
        out.push({
          level: 'warning',
          code: 'id-pending',
          path: `changes.${n}.ops.${k}`,
          message: `${op.entity} "${id}" is already proposed in ${hit.c.id} (${hit.thread}), still undecided; pick another id or update that proposal`,
        })
      }
    }
  }
  return out
}

const STAGE_ORDER: Stage[] = ['model', 'threats', 'mitigations', 'done']
const REPLY_ITEM_TYPES = ['element', 'flow', 'boundary', 'threat', 'mitigation'] as const

/** `type:id`, `stage` (current stage) or `stage:<name>` (not beyond the current stage). */
function parseReplyTarget(to: string, current: Stage): { type: (typeof REPLY_ITEM_TYPES)[number]; id: string } | { type: 'stage'; stage: Stage } {
  const [kind, ...rest] = to.split(':')
  const id = rest.join(':')
  if (kind === 'stage') {
    const stage = id === '' ? current : (id as Stage)
    if (!['model', 'threats', 'mitigations'].includes(stage)) {
      throw new ConflictError(id === '' ? 'the review is done; there is no stage thread to reply on' : `"${id}" is not a stage you can reply on (model, threats or mitigations)`)
    }
    if (STAGE_ORDER.indexOf(stage) > STAGE_ORDER.indexOf(current)) throw new ConflictError(`the review has not reached the ${stage} stage yet`)
    return { type: 'stage', stage }
  }
  const type = REPLY_ITEM_TYPES.find(t => t === kind)
  if (!type || !id) {
    throw new ConflictError(`"${to}" is not a thread id, event id or target (th-N, e-N, ${REPLY_ITEM_TYPES.map(t => `${t}:<id>`).join(', ')}, stage, stage:<name>)`)
  }
  return { type, id }
}

/** The agent answers a thread (`th-N`), a stage event (`e-N`) or a target (`type:id`, `stage`; found or created), optionally proposing changes. Nothing is written on invalid input. */
export function reply(
  folder: string,
  to: string,
  input: { text: string; changes?: ChangeItem[]; final?: boolean },
  now: Date = new Date(),
): Promise<{ thread: string; message: string; changes?: string[]; warnings?: Issue[] } | { ok: false; issues: Issue[] }> {
  return mutate(
    folder,
    async f => {
      let thread: Thread | undefined
      let event: StageEvent | undefined
      let targetOf: ReturnType<typeof parseReplyTarget> | undefined
      if (to.startsWith('e-')) {
        event = f.events.find(e => e.id === to)
        if (!event) throw new NotFoundError(`${to} does not exist`)
      } else if (/^th-\d+$/.test(to)) {
        if (input.final) throw new ConflictError('--final is only valid when replying to a stage event (e-N)')
        thread = f.threads.find(t => t.id === to)
        if (!thread) throw new NotFoundError(`${to} does not exist`)
      } else {
        if (input.final) throw new ConflictError('--final is only valid when replying to a stage event (e-N)')
        targetOf = parseReplyTarget(to, currentStage(f))
        if (targetOf.type !== 'stage') {
          const loaded = await loadModel(folder)
          if (!loaded.ok) throw new ConflictError('model.yaml cannot be loaded')
          const { type, id } = targetOf
          const items: { id: string }[] = {
            element: loaded.model.elements,
            flow: loaded.model.flows,
            boundary: loaded.model.boundaries,
            threat: loaded.model.threats,
            mitigation: loaded.model.mitigations,
          }[type]
          if (!items.some(x => x.id === id)) {
            throw new NotFoundError(`${type} "${id}" does not exist in the model; to propose adding it, reply on stage`)
          }
        }
      }

      const issues: Issue[] = []
      const text = input.text.trim()
      if (!text) issues.push(issue('reply-empty', 'text', 'reply text is empty'))
      else if (text.length > MAX_REPLY) issues.push(issue('reply-too-long', 'text', `reply text is over ${MAX_REPLY} characters`))
      else if (looksLikeSecret(text)) issues.push(issue('possible-secret', 'text', 'reply looks like it contains a secret; replace it with «redacted»'))
      const changes: ChangeItem[] = []
      for (const [n, c] of (input.changes ?? []).entries()) {
        const p = ChangeItemSchema.safeParse(c)
        if (p.success) {
          changes.push(p.data)
          const secret = (field: string, v: string | undefined) => {
            if (v && looksLikeSecret(v)) issues.push(issue('possible-secret', `changes.${n}.${field}`, `${field} looks like it contains a secret; replace it with «redacted»`))
          }
          secret('reason', p.data.reason)
          secret('message', p.data.message)
        } else issues.push(...p.error.issues.map(i => issue('schema', ['changes', n, ...i.path].join('.'), i.message)))
      }
      if (issues.length === 0 && changes.length) {
        const loaded = await loadModel(folder)
        if (!loaded.ok) throw new ConflictError('model.yaml cannot be loaded')
        issues.push(...(await checkChanges(folder, loaded.model, changes)))
        issues.push(...pendingIdClashes(f, changes))
      }
      // a possible-secret warning is an error here: nothing the agent writes may carry a secret into the review or model
      if (issues.some(i => i.level === 'error' || i.code === 'possible-secret')) return { ok: false as const, issues }

      const target = thread ?? findOrCreateThread(f, targetOf ?? { type: 'stage', stage: event!.toStage })
      const changeIds = new Set(f.threads.flatMap(t => t.messages.flatMap(m => (m.changes ?? []).map(c => c.id))))
      const stamped: Change[] = changes.map(c => {
        const id = nextId('ch', changeIds)
        changeIds.add(id)
        return { ...c, id }
      })
      const message: Message = {
        id: nextId('m', allMessageIds(f)),
        author: 'agent',
        at: now.toISOString(),
        text,
        ...(stamped.length ? { changes: stamped } : {}),
      }
      if (!event) {
        for (const m of target.messages) {
          // only what the agent received via await-review; anything posted since stays pending
          if (isAskedOfAgent(m) && m.pickedUpAt) m.answeredBy = message.id
          for (const c of m.changes ?? []) if (c.stale && c.stale.pickedUpAt && !c.stale.answeredBy) c.stale.answeredBy = message.id
        }
      } else if (input.final) event!.answeredBy = message.id
      // a proposal needs a decision, so it must not sit hidden in a thread the user resolved earlier
      if (stamped.length && target.target.type !== 'threat') target.resolved = false
      target.messages.push(message)
      return {
        thread: target.id,
        message: message.id,
        ...(stamped.length ? { changes: stamped.map(c => c.id) } : {}),
        ...(issues.length ? { warnings: issues } : {}),
      }
    },
    { agent: true, write: r => !('ok' in r) },
  )
}

/** Where the user made a decision: on the page (default) or in the terminal, through the agent. */
export type Via = 'page' | 'terminal'
const viaText = (via: Via | undefined) => (via === 'terminal' ? ' (in the terminal)' : '')

type ChangeDecision = { decision: 'accept' | 'reject' | 'override'; reason?: string; via?: Via }

/** Records the user's decision on a proposed change; accept/override apply it to model.yaml in the same lock. */
export function decideChange(
  folder: string,
  changeId: string,
  d: ChangeDecision,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; stale: true; issues: Issue[] }> {
  const at = now.toISOString()
  return mutate(folder, async f => {
    const thread = f.threads.find(t => t.messages.some(m => m.changes?.some(c => c.id === changeId)))
    const change = thread?.messages.flatMap(m => m.changes ?? []).find(c => c.id === changeId)
    if (!thread || !change) throw new NotFoundError(`change ${changeId} does not exist`)
    if (change.decision) throw new ConflictError(`change ${changeId} is already decided`)
    if (change.stale) throw new ConflictError(`change ${changeId} no longer applies`)

    const loaded = await loadModel(folder)
    if (!loaded.ok) throw new ConflictError('model.yaml cannot be loaded')
    const r = applyItem(loaded.model, change, d, at, changeId)
    if (!r.ok) {
      if (r.issues[0]?.code === 'bad-decision') throw new ConflictError(r.issues[0].message)
      const error = r.issues[0]!.message
      change.stale = { error, at }
      appendEvent(f, thread, `Change no longer applies: ${error}`, at)
      return { ok: false as const, stale: true as const, issues: r.issues }
    }
    if (r.model !== loaded.model) await writeFileAtomic(path.join(folder, 'model.yaml'), serializeModel(r.model))
    const reason = d.reason?.trim()
    const via = viaText(d.via)
    change.decision = { decision: d.decision, ...(reason ? { reason } : {}), at }
    if (d.decision === 'accept') appendEvent(f, thread, `Change accepted${via}`, at)
    else if (d.decision === 'reject') {
      // the agent reads the reason from this text (pendingItems strips the prefix), so `via` goes before the colon
      if (reason) appendEvent(f, thread, `Change rejected${via}: ${reason}`, at, true, changeId)
      else appendEvent(f, thread, `Change rejected${via}`, at)
    }
    else if (d.decision === 'override') appendEvent(f, thread, `Override${via}: ${d.reason!.trim()}`, at)
    return { ok: true as const }
  })
}

const TRIAGE_LABEL = { mitigate: 'Mitigate', accepted: 'Accepted', 'not-applicable': 'Not applicable' } as const

/** The user triages a threat: status and rationale go to model.yaml, an event to the threat's thread. */
export function triage(
  folder: string,
  input: { threat: string; status: 'mitigate' | 'accepted' | 'not-applicable'; rationale?: string; via?: Via },
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; issues: Issue[] }> {
  const at = now.toISOString()
  return mutate(folder, async f => {
    const loaded = await loadModel(folder)
    if (!loaded.ok) throw new ConflictError('model.yaml cannot be loaded')
    const model = structuredClone(loaded.model)
    const threat = model.threats.find(t => t.id === input.threat)
    if (!threat) throw new NotFoundError(`threat ${input.threat} does not exist`)
    const rationale = input.rationale?.trim()
    if (input.status !== 'mitigate' && !rationale) {
      return { ok: false as const, issues: [issue('rationale-required', 'rationale', `a rationale is required to mark a threat ${TRIAGE_LABEL[input.status].toLowerCase()}`)] }
    }
    const was = threat.status
    threat.status = input.status
    if (rationale) threat.rationale = rationale
    else delete threat.rationale
    await writeFileAtomic(path.join(folder, 'model.yaml'), serializeModel(model))

    const thread = findOrCreateThread(f, { type: 'threat', id: threat.id })
    const notify = currentStage(f) === 'mitigations' && (was === 'mitigate') !== (input.status === 'mitigate')
    appendEvent(f, thread, `You marked this ${TRIAGE_LABEL[input.status]}${viaText(input.via)}${rationale ? `: ${rationale}` : ''}`, at, notify)
    return { ok: true as const }
  }, { write: r => r.ok })
}

export function reviewStatus(
  f: ThreadsFile,
  opts: { drafting: boolean; modelExists: boolean },
): { stage: Stage; status: 'drafting' | 'agent-working' | 'awaiting-user'; working: number; queued: number; pendingStage?: { toStage: Stage; since: string } } {
  const pending = pendingItems(f)
  const count = (p: typeof pending) => p.threads.reduce((n, t) => n + t.pending.length, 0) + p.stages.length
  const working = count(pending)
  const fresh = pendingItems(f, { newOnly: true })
  const queued = count(fresh)
  const stage = currentStage(f)
  const status = opts.drafting || !opts.modelExists ? 'drafting' : working > 0 ? 'agent-working' : 'awaiting-user'
  const last = pending.stages.at(-1)
  const event = last && f.events.find(e => e.id === last.event)
  return { stage, status, working, queued, ...(event ? { pendingStage: { toStage: event.toStage, since: event.at } } : {}) }
}
