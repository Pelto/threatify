import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Issue } from '../model/issues.js'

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
/** True while the agent is still building the first draft: a draft log exists and is not done. */
export const isDrafting = (draft: Draft | undefined): boolean => draft !== undefined && !draft.done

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
  if ((await readOptional(path.join(reviewDir(folder), 'threads.json'))) !== undefined) {
    throw new ConflictError('review has started; draft progress is closed, changes go through threads')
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

/** Creates `review/.listening` if missing and bumps its mtime: the page reads it to show the agent is alive (waiting or replying). */
export async function touchListening(folder: string): Promise<void> {
  const file = path.join(reviewDir(folder), '.listening')
  await fs.mkdir(path.dirname(file), { recursive: true })
  try {
    const now = new Date()
    await fs.utimes(file, now, now)
  } catch {
    await fs.writeFile(file, '')
  }
}
