import path from 'node:path'
import { z } from 'zod'
import { EvidenceSchema } from '../model/schema.js'
import { OpSchema } from '../proposal/schema.js'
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

const ThreadTargetSchema = z.union([
  z.strictObject({ type: ItemTypeSchema, id: nonEmpty }),
  z.strictObject({ type: z.literal('canvas'), x: z.number(), y: z.number() }),
  z.strictObject({ type: z.literal('stage'), stage: StageSchema }),
])
export type ThreadTarget = z.infer<typeof ThreadTargetSchema>

const DecisionSchema = z.strictObject({
  decision: z.enum(['accept', 'reject', 'override']),
  reason: z.string().optional(),
  at: nonEmpty,
})
export type Decision = z.infer<typeof DecisionSchema>

/** A proposal item minus its id and comment: what the agent attaches to a reply. */
export const ChangeItemSchema = z.strictObject({
  kind: z.enum(['change', 'pushback']),
  reason: nonEmpty,
  ops: z.array(OpSchema),
  message: z.string().optional(),
  evidence: z.array(EvidenceSchema).optional(),
})
export type ChangeItem = z.infer<typeof ChangeItemSchema>

const pushbackRules = (item: ChangeItem, ctx: z.RefinementCtx) => {
  if (item.kind !== 'pushback') return
  if (!item.message) ctx.addIssue({ code: 'custom', path: ['message'], message: 'a pushback requires a message' })
  if (!item.evidence?.length) {
    ctx.addIssue({ code: 'custom', path: ['evidence'], message: 'a pushback requires at least one evidence entry' })
  }
}

const ChangeSchema = ChangeItemSchema.extend({
  id: nonEmpty,
  decision: DecisionSchema.optional(),
  stale: z.strictObject({ error: z.string(), at: nonEmpty, answeredBy: z.string().optional() }).optional(),
}).superRefine(pushbackRules)
export type Change = ChangeItem & {
  id: string
  decision?: Decision
  stale?: { error: string; at: string; answeredBy?: string }
}

const MessageSchema = z.strictObject({
  id: nonEmpty,
  author: z.enum(['user', 'agent', 'event']),
  at: nonEmpty,
  text: z.string(),
  explain: z.boolean().optional(),
  notify: z.boolean().optional(),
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

export const EXPLAIN_TEXT: Record<'threat' | 'mitigation' | 'element' | 'flow' | 'boundary', string> = {
  threat: 'How would this attack materialize?',
  mitigation: 'How does this change stop the attack, and what does it leave uncovered?',
  element: 'What is this, how does it work here, and what about it matters for security?',
  flow: 'What is this, how does it work here, and what about it matters for security?',
  boundary: 'What is this, how does it work here, and what about it matters for security?',
}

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

async function mutate<T>(folder: string, fn: (f: ThreadsFile) => T): Promise<T> {
  return withReviewLock(folder, async () => {
    if (isDrafting(await readDraft(folder), [])) throw new ConflictError('the first draft is not finished; review has not started')
    const f = await readThreads(folder)
    if (currentStage(f) === 'done') throw new ConflictError('the review is done')
    const result = fn(f)
    await writeFileAtomic(threadsFile(folder), JSON.stringify(f, null, 2) + '\n')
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
