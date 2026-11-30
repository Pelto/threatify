import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { ConflictError, isDrafting, readDraft, recordProgress } from '../../src/review/store.js'
import { postMessage } from '../../src/review/threads.js'

const EX = 'skills/threat-model/references/example'
let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-store-'))
  const r = await loadModel(EX)
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
})

test('draft log: open draft blocks posting, done opens review, reopen and close after review', async () => {
  const t0 = new Date('2026-11-29T10:00:00Z')
  await recordProgress(dir, { message: 'Reading infra/' }, t0)
  await recordProgress(dir, { message: 'Found the orders Lambda', ids: ['orders-fn'] }, new Date('2026-11-29T10:01:00Z'))
  let draft = await readDraft(dir)
  expect(draft).toMatchObject({ startedAt: t0.toISOString(), done: false })
  expect(draft!.entries.map(e => e.ids)).toEqual([undefined, ['orders-fn']])
  const drafting = async () => isDrafting(await readDraft(dir))
  expect(await drafting()).toBe(true)
  await expect(postMessage(dir, { type: 'element', id: 'orders-fn' }, { text: 'hi' })).rejects.toBeInstanceOf(ConflictError)

  await recordProgress(dir, { message: 'Draft complete', done: true })
  expect(await drafting()).toBe(false)
  await recordProgress(dir, { message: 'One more thing' })
  expect(await drafting()).toBe(true)
  await recordProgress(dir, { message: 'Done again', done: true })
  draft = await readDraft(dir)
  expect(draft!.entries).toHaveLength(5)
  expect(draft!.startedAt).toBe(t0.toISOString())

  await postMessage(dir, { type: 'element', id: 'orders-fn' }, { text: 'hi' })
  await expect(recordProgress(dir, { message: 'late' })).rejects.toBeInstanceOf(ConflictError)
})

test('malformed draft.json is ignored', async () => {
  await fs.mkdir(path.join(dir, 'review'), { recursive: true })
  await fs.writeFile(path.join(dir, 'review/draft.json'), '{nope')
  expect(await readDraft(dir)).toBeUndefined()
  await postMessage(dir, { type: 'element', id: 'orders-fn' }, { text: 'hi' })
})
