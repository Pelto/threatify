import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import type { ChangeItem } from '../../src/proposal/schema.js'
import { ConflictError } from '../../src/review/store.js'
import {
  EXPLAIN_TEXT,
  NotFoundError,
  currentStage,
  decideChange,
  markPickedUp,
  compactHistory,
  pendingItems,
  postMessage,
  postStageEvent,
  postToThread,
  readThreads,
  reply,
  reviewStatus,
  setResolved,
  isThreadResolved,
  threadStatus,
  triage,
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

test('a canvas target keeps its anchor and near context, and pending items carry them to the agent', async () => {
  const c = {
    type: 'canvas' as const, x: 300, y: 120,
    anchor: { type: 'element' as const, id: 'orders-fn', dx: 10, dy: -4 },
    near: { boundary: 'aws', elements: ['orders-fn', 'orders-db'], flows: ['f1'] },
  }
  await postMessage(dir, c, { text: 'what about here?' })
  const f = await readThreads(dir)
  expect(f.threads[0]!.target).toEqual(c)
  const p = pendingItems(f)
  expect(p.threads[0]!.target).toEqual(c)
  expect(compactHistory(p.threads[0]!).target).toEqual(c)
  // older canvas threads without the context still read
  await postMessage(dir, { type: 'canvas', x: 1, y: 2 }, { text: 'plain' })
  expect((await readThreads(dir)).threads[1]!.target).toEqual({ type: 'canvas', x: 1, y: 2 })
})

test('malformed canvas anchors and near lists are refused', async () => {
  const bad = [
    { anchor: { type: 'threat', id: 'T1', dx: 0, dy: 0 } },
    { anchor: { type: 'element', id: '', dx: 0, dy: 0 } },
    { anchor: { type: 'element', id: 'a', dx: '1', dy: 0 } },
    { anchor: { type: 'element', id: 'a', dx: 0, dy: 0, extra: 1 } },
    { near: { elements: ['a', 'b', 'c', 'd'], flows: [] } },
    { near: { elements: [], flows: [''] } },
    { near: { elements: [] } },
    { near: { boundary: '', elements: [], flows: [] } },
  ]
  for (const extra of bad) {
    await expect(postMessage(dir, { type: 'canvas', x: 1, y: 2, ...extra } as never, { text: 'a' })).rejects.toBeInstanceOf(ConflictError)
  }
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

test('a threat thread cannot be resolved or reopened directly', async () => {
  await postMessage(dir, { type: 'threat', id: 'T1' }, { text: 'a' })
  await expect(setResolved(dir, 'th-1', true)).rejects.toBeInstanceOf(ConflictError)
  await expect(setResolved(dir, 'th-1', false)).rejects.toBeInstanceOf(ConflictError)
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

// ---- agent side -------------------------------------------------------------

const move = { kind: 'change' as const, reason: 'r', ops: [{ op: 'update' as const, entity: 'element' as const, id: 'orders-fn', set: { boundary: 'vpc' } }] }
const T = { type: 'threat' as const, id: 'T1' }
const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s))

test('pendingItems lists unanswered messages and stages', async () => {
  await postMessage(dir, el, { text: 'q1' }, at(1))
  await postToThread(dir, 'th-1', { text: 'q2', explain: false }, at(2))
  await postStageEvent(dir, 'threats', at(3))
  const p = pendingItems(await readThreads(dir))
  expect(p.stages).toEqual([{ event: 'e-1', toStage: 'threats' }])
  expect(p.threads).toHaveLength(1)
  expect(p.threads[0]!.thread).toBe('th-1')
  expect(p.threads[0]!.history).toEqual([])
  expect(p.threads[0]!.pending).toEqual([
    { type: 'message', id: 'm-1', text: 'q1', explain: false },
    { type: 'message', id: 'm-2', text: 'q2', explain: false },
  ])
})

test('compactHistory keeps the last 8 messages and reduces changes to op/entity/id', async () => {
  const msg = (n: number, extra: object = {}) => ({ id: `m-${n}`, author: 'user' as const, at: 'x', text: `t${n}`, pickedUpAt: 'p', ...extra })
  const ch = {
    id: 'ch-1',
    kind: 'change' as const,
    reason: 'r',
    evidence: [{ kind: 'asserted' as const, reason: 'n' }],
    ops: [
      { op: 'add' as const, entity: 'threat' as const, value: { id: 'T1', narrative: 'long' } },
      { op: 'update' as const, entity: 'scope' as const, set: { a: 1 } },
      { op: 'remove' as const, entity: 'flow' as const, id: 'f1' },
    ],
    decision: { decision: 'reject' as const, reason: 'no', at: 'x' },
    stale: { error: 'gone', at: 'x', pickedUpAt: 'p' },
  }
  const history = [...Array.from({ length: 10 }, (_, i) => msg(i + 1)), { ...msg(11), author: 'agent' as const, answeredBy: 'm-1', notify: true, changes: [ch] }]
  const out = compactHistory({ thread: 'th-1', target: el, history, pending: [] })
  expect(out.omitted).toBe(3)
  expect(out.history.map(m => m.id)).toEqual(['m-4', 'm-5', 'm-6', 'm-7', 'm-8', 'm-9', 'm-10', 'm-11'])
  expect(out.history[0]).toEqual({ id: 'm-4', author: 'user', at: 'x', text: 't4' })
  expect(out.history[7]!.changes).toEqual([
    {
      id: 'ch-1',
      kind: 'change',
      reason: 'r',
      ops: [{ op: 'add', entity: 'threat', id: 'T1' }, { op: 'update', entity: 'scope' }, { op: 'remove', entity: 'flow', id: 'f1' }],
      decision: { decision: 'reject', reason: 'no', at: 'x' },
      stale: { error: 'gone' },
    },
  ])
  expect(compactHistory({ thread: 'th-1', target: el, history: history.slice(0, 8), pending: [] })).not.toHaveProperty('omitted')
})

test('newOnly skips picked-up items', async () => {
  await postMessage(dir, el, { text: 'q1' })
  await postStageEvent(dir, 'threats')
  await markPickedUp(dir, pendingItems(await readThreads(dir)), at(5))
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages[0]!.pickedUpAt).toBe(at(5).toISOString())
  expect(pendingItems(f, { newOnly: true })).toEqual({ threads: [], stages: [] })
  expect(pendingItems(f).threads).toHaveLength(1)
  await postToThread(dir, 'th-1', { text: 'q2' })
  const again = pendingItems(await readThreads(dir), { newOnly: true })
  expect(again.threads[0]!.pending.map(x => 'id' in x && x.id)).toEqual(['m-2'])
  expect(again.threads[0]!.history.map(m => m.id)).toEqual(['m-1'])
})

test('reply answers only items the agent picked up; later posts stay pending', async () => {
  await postMessage(dir, el, { text: 'first question' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await postToThread(dir, 'th-1', { text: 'follow-up' })
  await reply(dir, 'th-1', { text: 'answer' })
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages.map(m => m.answeredBy)).toEqual(['m-3', undefined, undefined])
  expect(pendingItems(f).threads[0]!.pending.map(x => 'id' in x && x.id)).toEqual(['m-2'])
  expect(threadStatus(f.threads[0]!, null)).toBe('queued')
})

test('a voluntary reply with nothing picked up marks nothing answered', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'extra' })
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages.map(m => m.answeredBy)).toEqual([undefined, undefined])
  expect(pendingItems(f).threads[0]!.pending).toHaveLength(1)
})

test('reply answers every picked-up item in the thread at once', async () => {
  for (const t of ['a', 'b', 'c']) await postMessage(dir, el, { text: t })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  const r = await reply(dir, 'th-1', { text: 'answer' })
  expect(r).toEqual({ thread: 'th-1', message: 'm-4' })
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages.slice(0, 3).map(m => m.answeredBy)).toEqual(['m-4', 'm-4', 'm-4'])
  expect(f.threads[0]!.messages[3]!.author).toBe('agent')
  expect(pendingItems(f).threads).toEqual([])
})

test('reply refuses a secret, 20001 chars, and a change whose op targets a missing id', async () => {
  await postMessage(dir, el, { text: 'q' })
  const before = await fs.readFile(path.join(dir, 'review/threads.json'), 'utf8')
  const bad = { kind: 'change' as const, reason: 'r', ops: [{ op: 'update' as const, entity: 'element' as const, id: 'nope', set: {} }] }
  const cases: [{ text: string; changes?: (typeof bad)[] }, string][] = [
    [{ text: 'password: hunter2hunter2' }, 'possible-secret'],
    [{ text: 'x'.repeat(20_001) }, 'reply-too-long'],
    [{ text: 'ok', changes: [bad] }, 'id-missing'],
  ]
  for (const [input, code] of cases) {
    const r = await reply(dir, 'th-1', input)
    expect('ok' in r && r.ok === false && r.issues.map(i => i.code)).toEqual([code])
  }
  expect(await fs.readFile(path.join(dir, 'review/threads.json'), 'utf8')).toBe(before)
  await expect(reply(dir, 'th-9', { text: 'x' })).rejects.toBeInstanceOf(NotFoundError)
})

test('reply refuses possible-secret in evidence output, change reason and pushback message', async () => {
  await postMessage(dir, el, { text: 'q' })
  const before = await fs.readFile(path.join(dir, 'review/threads.json'), 'utf8')
  const leak = 'password: hunter2hunter2'
  const ev = { kind: 'verified' as const, method: 'cli', description: 'd', at: '2026-01-01T00:00:00Z', output: leak }
  const pushback = { kind: 'pushback' as const, reason: 'r', ops: [], message: 'm', evidence: [ev] }
  const cases: [ChangeItem, string][] = [
    [{ ...pushback, message: leak, evidence: [{ kind: 'asserted' as const, reason: 'seen' }] }, 'changes.0.message'],
    [{ ...move, reason: leak }, 'changes.0.reason'],
    [pushback, 'changes.0.evidence.0'],
  ]
  for (const [change, p] of cases) {
    const r = await reply(dir, 'th-1', { text: 'ok', changes: [change] })
    expect('ok' in r && r.issues.map(i => [i.code, i.path])).toEqual([['possible-secret', p]])
  }
  expect(await fs.readFile(path.join(dir, 'review/threads.json'), 'utf8')).toBe(before)
})

test('reply returns non-secret warnings on success', async () => {
  await postMessage(dir, el, { text: 'q' })
  const pb = { kind: 'pushback' as const, reason: 'r', ops: [], message: 'm', evidence: [{ kind: 'file' as const, ref: 'acme/orders-api/src/x.ts:1' }] }
  const r = await reply(dir, 'th-1', { text: 'ok', changes: [pb] })
  expect('ok' in r).toBe(false)
  expect(r).toMatchObject({ thread: 'th-1', warnings: [{ level: 'warning', code: 'unverifiable' }] })
})

test('a malformed threads.json is never overwritten', async () => {
  await postMessage(dir, el, { text: 'q' })
  const file = path.join(dir, 'review/threads.json')
  await fs.writeFile(file, '{ not json')
  await expect(postMessage(dir, el, { text: 'more' })).rejects.toBeInstanceOf(ConflictError)
  await expect(reply(dir, 'th-1', { text: 'x' })).rejects.toThrow(/threads\.json/)
  expect(await fs.readFile(file, 'utf8')).toBe('{ not json')
  await fs.writeFile(file, '{"threads":[{"bad":1}],"events":[]}')
  await expect(postMessage(dir, el, { text: 'more' })).rejects.toBeInstanceOf(ConflictError)
  expect(await fs.readFile(file, 'utf8')).toBe('{"threads":[{"bad":1}],"events":[]}')
  expect((await readThreads(dir)).threads).toEqual([])
})

test('reply attaches changes with ids', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'a', changes: [move, move] })
  const m = (await readThreads(dir)).threads[0]!.messages.at(-1)!
  expect(m.changes!.map(c => c.id)).toEqual(['ch-1', 'ch-2'])
})

test('stage reply without final keeps the event pending; with final answers it', async () => {
  await postStageEvent(dir, 'threats')
  const r = await reply(dir, 'e-1', { text: 'working' })
  expect(r).toEqual({ thread: 'th-1', message: 'm-1' })
  let f = await readThreads(dir)
  expect(f.threads[0]!.target).toEqual({ type: 'stage', stage: 'threats' })
  expect(pendingItems(f).stages).toHaveLength(1)
  await reply(dir, 'e-1', { text: 'done', final: true })
  f = await readThreads(dir)
  expect(f.threads).toHaveLength(1)
  expect(f.events[0]!.answeredBy).toBe('m-2')
  expect(pendingItems(f).stages).toEqual([])
})

test('reply and markPickedUp work in the done stage but not while drafting', async () => {
  await postMessage(dir, el, { text: 'q' })
  await postStageEvent(dir, 'done')
  await expect(postMessage(dir, el, { text: 'more' })).rejects.toBeInstanceOf(ConflictError)
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await reply(dir, 'e-1', { text: 'bye', final: true })
  await writeDraft(false)
  await expect(reply(dir, 'th-1', { text: 'x' })).rejects.toBeInstanceOf(ConflictError)
  await expect(markPickedUp(dir, { threads: [], stages: [] })).rejects.toBeInstanceOf(ConflictError)
})

test('decideChange accept updates model.yaml and logs an event', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'a', changes: [move] })
  expect(await decideChange(dir, 'ch-1', { decision: 'accept' }, at(9))).toEqual({ ok: true })
  const m = await loadModel(dir)
  expect(m.ok && m.model.elements.find(e => e.id === 'orders-fn')!.boundary).toBe('vpc')
  const msgs = (await readThreads(dir)).threads[0]!.messages
  expect(msgs.at(-1)).toMatchObject({ author: 'event', text: 'Change accepted' })
  expect(msgs[1]!.changes![0]!.decision).toEqual({ decision: 'accept', at: at(9).toISOString() })
  await expect(decideChange(dir, 'ch-1', { decision: 'reject' })).rejects.toBeInstanceOf(ConflictError)
  await expect(decideChange(dir, 'ch-7', { decision: 'reject' })).rejects.toBeInstanceOf(NotFoundError)
})

test('decideChange reject records without touching the model', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'a', changes: [move] })
  const before = await fs.readFile(path.join(dir, 'model.yaml'), 'utf8')
  await decideChange(dir, 'ch-1', { decision: 'reject' })
  expect(await fs.readFile(path.join(dir, 'model.yaml'), 'utf8')).toBe(before)
  expect((await readThreads(dir)).threads[0]!.messages[1]!.changes![0]!.decision!.decision).toBe('reject')
})

test('rejecting with a reason notifies the agent via a rejected pending item that reply answers', async () => {
  await postMessage(dir, el, { text: 'q' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await reply(dir, 'th-1', { text: 'a', changes: [move] })
  await decideChange(dir, 'ch-1', { decision: 'reject', reason: '  not like that  ' })
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages[1]!.changes![0]!.decision).toMatchObject({ decision: 'reject', reason: 'not like that' })
  expect(f.threads[0]!.messages[2]).toMatchObject({ author: 'event', text: 'Change rejected: not like that', notify: true, rejects: 'ch-1' })
  const p = pendingItems(f)
  expect(p.threads[0]!.pending).toEqual([{ type: 'rejected', id: 'm-3', change: 'ch-1', reason: 'not like that' }])
  await markPickedUp(dir, p)
  await reply(dir, 'th-1', { text: 'revised' })
  expect(pendingItems(await readThreads(dir)).threads).toEqual([])
})

test('rejecting without a reason (or whitespace) logs a plain event that is not delivered', async () => {
  await postMessage(dir, el, { text: 'q' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await reply(dir, 'th-1', { text: 'a', changes: [move] })
  await decideChange(dir, 'ch-1', { decision: 'reject', reason: '   ' })
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages[1]!.changes![0]!.decision!.reason).toBeUndefined()
  expect(f.threads[0]!.messages[2]).toMatchObject({ author: 'event', text: 'Change rejected' })
  expect(f.threads[0]!.messages[2]!.notify).toBeUndefined()
  expect(pendingItems(f).threads).toEqual([])
})

test('a change that no longer applies becomes stale and is pending until the next reply', async () => {
  const r = await loadModel(dir)
  if (!r.ok) throw new Error('fixture')
  r.model.elements.push({ ...r.model.elements.find(e => e.id === 'orders-fn')!, id: 'tmp-el' })
  await saveModel(dir, r.model)
  await postMessage(dir, el, { text: 'q' })
  const remove = { kind: 'change' as const, reason: 'r', ops: [{ op: 'remove' as const, entity: 'element' as const, id: 'tmp-el' }] }
  const rename = { kind: 'change' as const, reason: 'r', ops: [{ op: 'update' as const, entity: 'element' as const, id: 'tmp-el', set: { name: 'X' } }] }
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  expect(await reply(dir, 'th-1', { text: 'a', changes: [remove] })).toHaveProperty('message')
  await postToThread(dir, 'th-1', { text: 'also' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  expect(await reply(dir, 'th-1', { text: 'b', changes: [rename] })).toHaveProperty('message')
  expect(await decideChange(dir, 'ch-1', { decision: 'accept' })).toEqual({ ok: true })
  const modelBefore = await fs.readFile(path.join(dir, 'model.yaml'), 'utf8')
  const s = await decideChange(dir, 'ch-2', { decision: 'accept' })
  expect(s).toMatchObject({ ok: false, stale: true })
  expect(await fs.readFile(path.join(dir, 'model.yaml'), 'utf8')).toBe(modelBefore)
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages.at(-1)!.text).toMatch(/^Change no longer applies: /)
  const stale = pendingItems(f).threads[0]!.pending.find(p => p.type === 'stale')
  expect(stale).toMatchObject({ type: 'stale', change: 'ch-2', kind: 'change', reason: 'r', ops: rename.ops })
  const hist = pendingItems(f).threads[0]!.history.map(m => m.id)
  expect(hist).toContain('m-3')
  expect(hist).toContain('m-5')
  expect(pendingItems(f, { newOnly: true }).threads).toHaveLength(1)
  expect(reviewStatus(f, { drafting: false, modelExists: true })).toMatchObject({ working: 1, queued: 1 })
  // once the agent has picked the stale change up it is no longer queued, but is still owed an answer
  await markPickedUp(dir, pendingItems(f, { newOnly: true }))
  const g = await readThreads(dir)
  expect(g.threads[0]!.messages.flatMap(m => m.changes ?? []).find(c => c.id === 'ch-2')!.stale!.pickedUpAt).toBeTruthy()
  expect(pendingItems(g, { newOnly: true })).toEqual({ threads: [], stages: [] })
  expect(pendingItems(g).threads[0]!.pending.some(p => p.type === 'stale')).toBe(true)
  expect(reviewStatus(g, { drafting: false, modelExists: true })).toMatchObject({ working: 1, queued: 0 })
  expect(threadStatus(g.threads[0]!, null)).toBe('replying')
  await expect(decideChange(dir, 'ch-2', { decision: 'accept' })).rejects.toBeInstanceOf(ConflictError)
  await reply(dir, 'th-1', { text: 'sorry' })
  expect(pendingItems(await readThreads(dir)).threads).toEqual([])
})

const pushback = {
  kind: 'pushback' as const, reason: 'r', message: 'm', evidence: [{ kind: 'file' as const, ref: 'acme/orders-api/src/orders/handler.ts:1' }],
  ops: [{ op: 'add' as const, entity: 'flow' as const, value: { id: 'f6', from: 'authorizer-fn', to: 'orders-db', label: 'direct', evidence: [{ kind: 'file', ref: 'acme/orders-api/src/orders/handler.ts:1' }] } }],
}

test('decideChange override asserts evidence and logs the trimmed reason', async () => {
  await postMessage(dir, el, { text: 'q' })
  expect(await reply(dir, 'th-1', { text: 'a', changes: [pushback] })).toHaveProperty('message')
  expect(await decideChange(dir, 'ch-1', { decision: 'override', reason: '  I know  ' }, at(9))).toEqual({ ok: true })
  const m = await loadModel(dir)
  expect(m.ok && m.model.flows.find(x => x.id === 'f6')!.evidence.at(-1)).toMatchObject({ kind: 'asserted', reason: '  I know  ', by: 'user' })
  expect((await readThreads(dir)).threads[0]!.messages.at(-1)).toMatchObject({ author: 'event', text: 'Override: I know' })
})

test('override on a change is refused', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'a', changes: [move] })
  await expect(decideChange(dir, 'ch-1', { decision: 'override', reason: 'x' })).rejects.toBeInstanceOf(ConflictError)
  expect((await readThreads(dir)).threads[0]!.messages[1]!.changes![0]!.decision).toBeUndefined()
})

test('triage requires a rationale for accepted', async () => {
  const r = await triage(dir, { threat: 'T1', status: 'accepted', rationale: '  ' })
  expect(!r.ok && r.issues[0]!.code).toBe('rationale-required')
  expect((await readThreads(dir)).threads).toEqual([])
  await expect(triage(dir, { threat: 'T99', status: 'mitigate' })).rejects.toBeInstanceOf(NotFoundError)
  expect(await triage(dir, { threat: 'T1', status: 'accepted', rationale: 'low risk' })).toEqual({ ok: true })
  const m = await loadModel(dir)
  const t = m.ok && m.model.threats.find(x => x.id === 'T1')!
  expect(t && [t.status, t.rationale]).toEqual(['accepted', 'low risk'])
  const msg = (await readThreads(dir)).threads[0]!.messages[0]!
  expect(msg).toMatchObject({ author: 'event', text: 'You marked this Accepted: low risk' })
  expect(msg.notify).toBeUndefined()
})

test('triage in the mitigations stage notifies the agent; in threats it does not', async () => {
  await postStageEvent(dir, 'threats')
  await triage(dir, { threat: 'T1', status: 'mitigate' })
  expect((await readThreads(dir)).threads[0]!.messages[0]!.notify).toBeUndefined()
  await postStageEvent(dir, 'mitigations')
  await triage(dir, { threat: 'T1', status: 'accepted', rationale: 'fine' })
  const msgs = (await readThreads(dir)).threads[0]!.messages
  expect(msgs[1]).toMatchObject({ text: 'You marked this Accepted: fine', notify: true })
  expect(pendingItems(await readThreads(dir)).threads[0]!.pending).toEqual([{ type: 'triage', id: 'm-2', text: 'You marked this Accepted: fine' }])
  await triage(dir, { threat: 'T1', status: 'not-applicable', rationale: 'n/a' })
  expect((await readThreads(dir)).threads[0]!.messages[2]!.notify).toBeUndefined()
})

test('threadStatus of a threat thread follows the threat status', async () => {
  await postMessage(dir, T, { text: 'q' })
  const f = await readThreads(dir)
  const m = await loadModel(dir)
  if (!m.ok) throw new Error('fixture')
  expect(threadStatus(f.threads[0]!, m.model)).toBe('queued')
  m.model.threats.find(x => x.id === 'T1')!.status = 'accepted'
  expect(threadStatus(f.threads[0]!, m.model)).toBe('queued') // a pending question is not hidden by triage
  expect(isThreadResolved(f.threads[0]!, m.model)).toBe(true)
  await markPickedUp(dir, pendingItems(f))
  const g = await readThreads(dir)
  m.model.threats.find(x => x.id === 'T1')!.status = 'open'
  expect(threadStatus(g.threads[0]!, m.model)).toBe('replying')
  await reply(dir, 'th-1', { text: 'a' })
  const answered = (await readThreads(dir)).threads[0]!
  expect(threadStatus(answered, m.model)).toBe('awaiting')
  m.model.threats.find(x => x.id === 'T1')!.status = 'accepted'
  expect(threadStatus(answered, m.model)).toBe('resolved') // a triaged threat is resolved, not awaiting
})

test('threadStatus of an item thread follows its resolved flag', async () => {
  await postMessage(dir, el, { text: 'q' })
  await setResolved(dir, 'th-1', true)
  expect(threadStatus((await readThreads(dir)).threads[0]!, null)).toBe('queued') // the unanswered question still shows
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await reply(dir, 'th-1', { text: 'a' })
  expect(threadStatus((await readThreads(dir)).threads[0]!, null)).toBe('resolved')
})

test('threadStatus is awaiting once the agent has the last word, until the user replies or resolves', async () => {
  await postMessage(dir, el, { text: 'q' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await reply(dir, 'th-1', { text: 'a' })
  expect(threadStatus((await readThreads(dir)).threads[0]!, null)).toBe('awaiting')
  await postMessage(dir, el, { text: 'follow-up' })
  expect(threadStatus((await readThreads(dir)).threads[0]!, null)).toBe('queued') // pending wins
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await reply(dir, 'th-1', { text: 'b' })
  expect(threadStatus((await readThreads(dir)).threads[0]!, null)).toBe('awaiting')
  await setResolved(dir, 'th-1', true)
  expect(threadStatus((await readThreads(dir)).threads[0]!, null)).toBe('resolved') // resolved wins
})

test('threadStatus ignores event lines when deciding who spoke last', () => {
  const at = '2026-01-01T00:00:00Z'
  const t = (messages: object[]) => ({ id: 'th-1', target: el, resolved: false, messages }) as never
  const user = { id: 'm-1', author: 'user', at, text: 'q', answeredBy: 'm-2' }
  const agent = { id: 'm-2', author: 'agent', at, text: 'a' }
  const event = { id: 'm-3', author: 'event', at, text: 'You rejected ch-1' }
  expect(threadStatus(t([user, agent, event]), null)).toBe('awaiting')
  expect(threadStatus(t([agent, user]), null)).toBe('idle') // answered elsewhere, but the user spoke last
  expect(threadStatus(t([event]), null)).toBe('idle')
  expect(threadStatus(t([]), null)).toBe('idle')
})

test('a stage thread is awaiting after a final stage reply; an open stage event keeps it pending', async () => {
  await postStageEvent(dir, 'threats')
  await reply(dir, 'e-1', { text: 'working' })
  let f = await readThreads(dir)
  expect(threadStatus(f.threads[0]!, null)).toBe('awaiting') // without the events, only the messages count
  expect(threadStatus(f.threads[0]!, null, f.events)).toBe('queued')
  await markPickedUp(dir, pendingItems(f))
  f = await readThreads(dir)
  expect(threadStatus(f.threads[0]!, null, f.events)).toBe('replying')
  await reply(dir, 'e-1', { text: 'done', final: true })
  f = await readThreads(dir)
  expect(threadStatus(f.threads[0]!, null, f.events)).toBe('awaiting')
})

test('reviewStatus counts working items and exposes pendingStage', async () => {
  const base = { drafting: false, modelExists: true }
  expect(reviewStatus(await readThreads(dir), base)).toEqual({ stage: 'model', status: 'awaiting-user', working: 0, queued: 0 })
  await postMessage(dir, el, { text: 'q' })
  await postStageEvent(dir, 'threats', at(4))
  expect(reviewStatus(await readThreads(dir), base)).toEqual({
    stage: 'threats', status: 'agent-working', working: 2, queued: 2, pendingStage: { toStage: 'threats', since: at(4).toISOString() },
  })
  expect(reviewStatus(await readThreads(dir), { drafting: true, modelExists: true }).status).toBe('drafting')
  const picked = pendingItems(await readThreads(dir))
  await markPickedUp(dir, picked)
  expect(reviewStatus(await readThreads(dir), base)).toMatchObject({ working: 2, queued: 0 })
})

test('reviewStatus counts pending items, not threads', async () => {
  await postMessage(dir, el, { text: 'one' })
  await postMessage(dir, el, { text: 'two' })
  await postMessage(dir, { type: 'stage', stage: 'model' }, { text: 'three' })
  const f = await readThreads(dir)
  expect(f.threads.length).toBeLessThan(pendingItems(f).threads.reduce((n, t) => n + t.pending.length, 0))
  expect(reviewStatus(f, { drafting: false, modelExists: true })).toMatchObject({ working: 3, queued: 3 })
})

const addThreat = (id: string): ChangeItem => ({
  kind: 'change',
  reason: 'r',
  ops: [
    {
      op: 'add',
      entity: 'threat',
      value: {
        id,
        title: 'New threat',
        targets: ['orders-fn'],
        stride: ['T'],
        narrative: 'A narrative.',
        evidence: [{ kind: 'asserted', reason: 'seen' }],
        likelihood: 'low',
        impact: 'low',
        status: 'open',
      },
    },
  ],
})

test('reply warns id-pending when an undecided proposal already adds the same id, and still posts', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'a', changes: [addThreat('T9')] })
  const r = await reply(dir, 'th-1', { text: 'b', changes: [addThreat('T9')] })
  expect(r).toHaveProperty('message')
  const w = (r as { warnings?: { level: string; code: string; path: string; message: string }[] }).warnings!
  expect(w).toHaveLength(1)
  expect(w[0]).toMatchObject({ level: 'warning', code: 'id-pending', path: 'changes.0.ops.0' })
  expect(w[0]!.message).toContain('ch-1')
  expect(w[0]!.message).toContain('th-1')
  expect((await readThreads(dir)).threads[0]!.messages.flatMap(m => m.changes ?? [])).toHaveLength(2)
})

test('reply refuses the same id added twice in one reply (cumulative validation already errors)', async () => {
  await postMessage(dir, el, { text: 'q' })
  const r = await reply(dir, 'th-1', { text: 'a', changes: [addThreat('T9'), addThreat('T9')] })
  expect(r).toHaveProperty('ok', false)
})

test('reply does not warn about a decided or stale earlier proposal', async () => {
  await postMessage(dir, el, { text: 'q' })
  await reply(dir, 'th-1', { text: 'a', changes: [addThreat('T9'), addThreat('T8')] })
  await decideChange(dir, 'ch-1', { decision: 'reject' })
  const f = await readThreads(dir)
  f.threads[0]!.messages.flatMap(m => m.changes ?? []).find(c => c.id === 'ch-2')!.stale = { error: 'x', at: 'now' }
  await fs.writeFile(path.join(dir, 'review/threads.json'), JSON.stringify(f))
  const r = await reply(dir, 'th-1', { text: 'b', changes: [addThreat('T9'), addThreat('T8')] })
  expect(r).toEqual({ thread: 'th-1', message: 'm-4', changes: ['ch-3', 'ch-4'] })
})

const replyOk = async (...a: Parameters<typeof reply>) => {
  const r = await reply(...a)
  if ('ok' in r) throw new Error('reply refused')
  return r
}

test('reply on a target finds or creates the item thread', async () => {
  const created = await replyOk(dir, 'element:orders-fn', { text: 'raising' })
  expect(created).toEqual({ thread: 'th-1', message: 'm-1' })
  expect((await readThreads(dir)).threads[0]!.target).toEqual(el)
  const found = await replyOk(dir, 'element:orders-fn', { text: 'again' })
  expect(found).toEqual({ thread: 'th-1', message: 'm-2' })
  expect((await readThreads(dir)).threads).toHaveLength(1)
  await postMessage(dir, { type: 'flow', id: (await loadFirst('flows')) }, { text: 'q' })
  expect((await replyOk(dir, 'th-2', { text: 'x' })).thread).toBe('th-2')
})

const loadFirst = async (k: 'flows' | 'boundaries' | 'threats' | 'mitigations') => {
  const r = await loadModel(dir)
  if (!r.ok) throw new Error('fixture')
  return r.model[k][0]!.id
}

test('reply accepts every item type as a target', async () => {
  for (const [type, k] of [['flow', 'flows'], ['boundary', 'boundaries'], ['threat', 'threats'], ['mitigation', 'mitigations']] as const) {
    const id = await loadFirst(k)
    await reply(dir, `${type}:${id}`, { text: 'hi' })
    expect((await readThreads(dir)).threads.some(t => t.target.type === type && 'id' in t.target && t.target.id === id)).toBe(true)
  }
})

test('target reply marks only picked-up items answered', async () => {
  await postMessage(dir, el, { text: 'q1' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  await postMessage(dir, el, { text: 'q2' })
  await reply(dir, 'element:orders-fn', { text: 'a' })
  const ms = (await readThreads(dir)).threads[0]!.messages
  expect(ms[0]!.answeredBy).toBe('m-3')
  expect(ms[1]!.answeredBy).toBeUndefined()
})

test('reply on a missing item says to reply on stage to add it, and writes nothing', async () => {
  await expect(reply(dir, 'element:nope', { text: 'x' })).rejects.toThrow(
    'element "nope" does not exist in the model; to propose adding it, reply on stage',
  )
  await expect(reply(dir, 'element:nope', { text: 'x' })).rejects.toBeInstanceOf(NotFoundError)
  expect((await readThreads(dir)).threads).toEqual([])
})

test('stage targets: current stage, named past stage, not future or done', async () => {
  await postStageEvent(dir, 'threats')
  expect((await replyOk(dir, 'stage', { text: 'a' })).thread).toBe('th-1')
  expect((await replyOk(dir, 'stage:threats', { text: 'b' })).thread).toBe('th-1')
  expect((await replyOk(dir, 'stage:model', { text: 'c' })).thread).toBe('th-2')
  await expect(reply(dir, 'stage:mitigations', { text: 'x' })).rejects.toThrow(/not reached/)
  await expect(reply(dir, 'stage:done', { text: 'x' })).rejects.toBeInstanceOf(ConflictError)
  await postStageEvent(dir, 'done')
  await expect(reply(dir, 'stage', { text: 'x' })).rejects.toBeInstanceOf(ConflictError)
})

test('reply refuses unknown target forms, canvas targets and --final outside e-N', async () => {
  await expect(reply(dir, 'canvas:1', { text: 'x' })).rejects.toBeInstanceOf(ConflictError)
  await expect(reply(dir, 'bogus', { text: 'x' })).rejects.toBeInstanceOf(ConflictError)
  await expect(reply(dir, 'element:', { text: 'x' })).rejects.toBeInstanceOf(ConflictError)
  await postMessage(dir, el, { text: 'q' })
  await expect(reply(dir, 'th-1', { text: 'x', final: true })).rejects.toThrow(/only valid/)
  await expect(reply(dir, 'element:orders-fn', { text: 'x', final: true })).rejects.toThrow(/only valid/)
  expect((await readThreads(dir)).threads[0]!.messages).toHaveLength(1)
})

test('target reply validates text and changes like a thread reply', async () => {
  const r = await reply(dir, 'element:orders-fn', { text: 'ok', changes: [move] })
  expect('ok' in r).toBe(false)
  expect((await readThreads(dir)).threads[0]!.messages[0]!.changes).toHaveLength(1)
  expect(await reply(dir, 'element:orders-fn', { text: '  ' })).toMatchObject({ ok: false })
})

const threatAdd = (id: string): ChangeItem =>
  ({
    kind: 'change',
    reason: `add ${id}`,
    ops: [{
      op: 'add',
      entity: 'threat',
      value: {
        id, title: 'Replay of signed URLs', targets: ['orders-fn'], stride: ['T'], narrative: 'n',
        evidence: [{ kind: 'asserted', by: 'user', reason: 'r' }], likelihood: 'low', impact: 'low', status: 'open',
      },
    }],
  }) as ChangeItem

test('a reply with changes reopens a thread the user resolved, so the proposal is not hidden', async () => {
  await postStageEvent(dir, 'threats')
  const first = await reply(dir, 'e-1', { text: 'first batch' })
  if ('ok' in first) throw new Error('reply failed')
  await setResolved(dir, first.thread, true)
  await reply(dir, 'e-1', { text: 'a plain note' })
  expect((await readThreads(dir)).threads[0]!.resolved).toBe(true) // text alone leaves it resolved
  const r = await reply(dir, 'e-1', { text: 'one more', changes: [threatAdd('T90')], final: true })
  if ('ok' in r) throw new Error(JSON.stringify(r.issues))
  expect(r.changes).toEqual(['ch-1'])
  expect((await readThreads(dir)).threads[0]!.resolved).toBe(false)
})

test('threatsBlockers names what holds the threats stage', async () => {
  const { threatsBlockers } = await import('../../src/review/threadModel.js')
  const m = await loadModel(dir)
  if (!m.ok) throw new Error('fixture')
  await postStageEvent(dir, 'threats')
  expect(threatsBlockers(m.model, await readThreads(dir))).toContain('the agent has not finished proposing threats')
  await reply(dir, 'e-1', { text: 'done', changes: [threatAdd('T90')], final: true })
  const b = threatsBlockers(m.model, await readThreads(dir))
  expect(b).toContain('proposed threat T90 (ch-1) is undecided')
  expect(b.some(x => x.includes('finished'))).toBe(false)
})

test('decisions and triage made in the terminal say so; a terminal reject reason still reaches the agent', async () => {
  await postMessage(dir, el, { text: 'q' })
  await markPickedUp(dir, pendingItems(await readThreads(dir)))
  const upd = (reason: string): ChangeItem => ({ kind: 'change', reason, ops: [{ op: 'update', entity: 'element', id: 'orders-fn', set: { name: reason } }] }) as ChangeItem
  await reply(dir, 'th-1', { text: 'a', changes: [upd('x'), upd('y')] })
  expect(await decideChange(dir, 'ch-1', { decision: 'accept', via: 'terminal' })).toEqual({ ok: true })
  expect(await decideChange(dir, 'ch-2', { decision: 'reject', reason: 'wrong name', via: 'terminal' })).toEqual({ ok: true })
  const f = await readThreads(dir)
  expect(f.threads[0]!.messages.filter(m => m.author === 'event').map(m => m.text)).toEqual([
    'Change accepted (in the terminal)',
    'Change rejected (in the terminal): wrong name',
  ])
  const pending = pendingItems(f).threads[0]!.pending
  expect(pending).toContainEqual({ type: 'rejected', id: expect.any(String), change: 'ch-2', reason: 'wrong name' })
  const m = await loadModel(dir)
  if (!m.ok) throw new Error('fixture')
  const t = m.model.threats[0]!.id
  expect(await triage(dir, { threat: t, status: 'accepted', rationale: 'low value', via: 'terminal' })).toEqual({ ok: true })
  const tt = (await readThreads(dir)).threads.find(x => x.target.type === 'threat')!
  expect(tt.messages.at(-1)!.text).toBe('You marked this Accepted (in the terminal): low value')
})
