import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { ConflictError } from '../../src/review/store.js'
import {
  EXPLAIN_TEXT,
  NotFoundError,
  currentStage,
  postMessage,
  postStageEvent,
  postToThread,
  readThreads,
  setResolved,
} from '../../src/review/threads.js'

const EX = 'skills/threat-model/references/example'
let dir: string
const writeDraft = async (done: boolean) => {
  await fs.mkdir(path.join(dir, 'review'), { recursive: true })
  await fs.writeFile(
    path.join(dir, 'review/draft.json'),
    JSON.stringify({ startedAt: '2026-01-01T00:00:00Z', done, entries: [] }),
  )
}
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-threads-'))
  const r = await loadModel(EX)
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
  await writeDraft(true)
})

const el = { type: 'element' as const, id: 'orders-fn' }

test('postMessage creates one thread per item and appends to it', async () => {
  const a = await postMessage(dir, el, { text: 'one' })
  const b = await postMessage(dir, el, { text: ' two ' })
  expect(a.thread.id).toBe('th-1')
  expect(a.message.id).toBe('m-1')
  expect(b.thread.id).toBe('th-1')
  expect(b.message.id).toBe('m-2')
  expect(b.message.text).toBe('two')
  const f = await readThreads(dir)
  expect(f.threads).toHaveLength(1)
  expect(f.threads[0]!.messages.map(m => m.id)).toEqual(['m-1', 'm-2'])
  expect(f.threads[0]!.messages[0]!.author).toBe('user')
})

test('empty text is refused', async () => {
  await expect(postMessage(dir, el, { text: '   ' })).rejects.toBeInstanceOf(ConflictError)
})

test('canvas posts always open a new thread', async () => {
  const c = { type: 'canvas' as const, x: 1, y: 2 }
  expect((await postMessage(dir, c, { text: 'a' })).thread.id).toBe('th-1')
  expect((await postMessage(dir, c, { text: 'b' })).thread.id).toBe('th-2')
})

test('posting reopens a resolved thread', async () => {
  await postMessage(dir, el, { text: 'a' })
  expect((await setResolved(dir, 'th-1', true)).resolved).toBe(true)
  const r = await postMessage(dir, el, { text: 'b' })
  expect(r.thread.resolved).toBe(false)
  await setResolved(dir, 'th-1', true)
  expect((await postToThread(dir, 'th-1', { text: 'c' })).thread.resolved).toBe(false)
  await expect(setResolved(dir, 'th-9', true)).rejects.toBeInstanceOf(NotFoundError)
  await expect(postToThread(dir, 'th-9', { text: 'c' })).rejects.toBeInstanceOf(NotFoundError)
})

test('explain requires the fixed text and an item target', async () => {
  await expect(postMessage(dir, { type: 'threat', id: 'T1' }, { text: 'other', explain: true })).rejects.toBeInstanceOf(ConflictError)
  await expect(
    postMessage(dir, { type: 'canvas', x: 0, y: 0 }, { text: EXPLAIN_TEXT.threat, explain: true }),
  ).rejects.toBeInstanceOf(ConflictError)
  const r = await postMessage(dir, { type: 'threat', id: 'T1' }, { text: EXPLAIN_TEXT.threat, explain: true })
  expect(r.message.explain).toBe(true)
})

test('stage event supersedes an unanswered one and sets the stage', async () => {
  expect(currentStage(await readThreads(dir))).toBe('model')
  const e1 = await postStageEvent(dir, 'threats')
  const e2 = await postStageEvent(dir, 'mitigations')
  expect(e1.id).toBe('e-1')
  expect(e2.id).toBe('e-2')
  const f = await readThreads(dir)
  expect(f.events[0]!.superseded).toBe(true)
  expect(f.events[1]!.superseded).toBeUndefined()
  expect(currentStage(f)).toBe('mitigations')
})

test('refuses while drafting and once done', async () => {
  await writeDraft(false)
  await expect(postMessage(dir, el, { text: 'a' })).rejects.toBeInstanceOf(ConflictError)
  await expect(postStageEvent(dir, 'threats')).rejects.toBeInstanceOf(ConflictError)
  await writeDraft(true)
  await postMessage(dir, el, { text: 'a' })
  await postStageEvent(dir, 'done')
  await expect(postMessage(dir, el, { text: 'b' })).rejects.toBeInstanceOf(ConflictError)
  await expect(postToThread(dir, 'th-1', { text: 'b' })).rejects.toBeInstanceOf(ConflictError)
  await expect(setResolved(dir, 'th-1', true)).rejects.toBeInstanceOf(ConflictError)
  await expect(postStageEvent(dir, 'model')).rejects.toBeInstanceOf(ConflictError)
})

test('concurrent posts are not lost', async () => {
  await Promise.all(Array.from({ length: 10 }, (_, i) => postMessage(dir, el, { text: `m${i}` })))
  const f = await readThreads(dir)
  expect(f.threads).toHaveLength(1)
  const ids = f.threads[0]!.messages.map(m => m.id)
  expect(ids).toHaveLength(10)
  expect(new Set(ids).size).toBe(10)
})

test('stage target threads are one per stage', async () => {
  const a = await postMessage(dir, { type: 'stage', stage: 'model' }, { text: 'a' })
  const b = await postMessage(dir, { type: 'stage', stage: 'model' }, { text: 'b' })
  const c = await postMessage(dir, { type: 'stage', stage: 'threats' }, { text: 'c' })
  expect(b.thread.id).toBe(a.thread.id)
  expect(c.thread.id).not.toBe(a.thread.id)
})

test('malformed threads.json reads as empty', async () => {
  await fs.writeFile(path.join(dir, 'review/threads.json'), '{not json')
  expect(await readThreads(dir)).toEqual({ threads: [], events: [] })
  await fs.writeFile(path.join(dir, 'review/threads.json'), '{"threads":"x"}')
  expect(await readThreads(dir)).toEqual({ threads: [], events: [] })
})
