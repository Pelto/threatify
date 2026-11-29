import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { ConflictError, decide, deriveStatus, findPending, isDrafting, listRounds, readDraft, recordProgress, submit } from '../../src/review/store.js'

const EX = 'skills/threat-model/references/example'
let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-store-'))
  const r = await loadModel(EX)
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
})

const status = async () => deriveStatus(true, await listRounds(dir))
const comment = { type: 'comments' as const, comments: [{ id: 'c1', target: { type: 'canvas' as const, x: 1, y: 2 }, text: 'hi' }], triage: [] }
const proposalYaml = `round: 1
items:
  - id: i1
    kind: change
    reason: r
    ops:
      - { op: update, entity: element, id: orders-fn, set: { boundary: vpc } }
`

test('no model is drafting; model without rounds awaits user', async () => {
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-empty-'))
  expect(deriveStatus(false, await listRounds(empty))).toEqual({ stage: 'model', status: 'drafting', round: 0 })
  expect(await status()).toEqual({ stage: 'model', status: 'awaiting-user', round: 0 })
})

test('submit writes round-01 and a second submit conflicts', async () => {
  const r = await submit(dir, comment)
  expect(r.ok).toBe(true)
  const file = JSON.parse(await fs.readFile(path.join(dir, 'review/round-01/comments.json'), 'utf8'))
  expect(file.round).toBe(1)
  expect((await status()).status).toBe('agent-working')
  expect((await findPending(dir))?.round).toBe(1)
  expect((await findPending(dir))?.round).toBe(1)
  await expect(submit(dir, comment)).rejects.toBeInstanceOf(ConflictError)
})

test('proposal then accept-all updates model and writes decisions', async () => {
  await submit(dir, comment)
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), proposalYaml)
  expect((await status()).status).toBe('awaiting-decisions')
  await expect(decide(dir, 2, [])).rejects.toBeInstanceOf(ConflictError)
  expect(await decide(dir, 1, [{ item: 'i1', decision: 'accept' }])).toEqual({ ok: true })
  const m = await loadModel(dir)
  expect(m.ok && m.model.elements.find(e => e.id === 'orders-fn')!.boundary).toBe('vpc')
  const d = JSON.parse(await fs.readFile(path.join(dir, 'review/round-01/decisions.json'), 'utf8'))
  expect(d.round).toBe(1)
  expect((await status()).status).toBe('awaiting-user')
})

test('invalid proposal yaml gives proposalIssues; decide fails and writes nothing', async () => {
  await submit(dir, comment)
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), 'items: [unclosed')
  const rounds = await listRounds(dir)
  expect(rounds[0]!.proposalIssues?.length).toBeGreaterThan(0)
  expect((await status()).status).toBe('awaiting-decisions')
  const before = await fs.readFile(path.join(dir, 'model.yaml'))
  const r = await decide(dir, 1, [])
  expect(r.ok).toBe(false)
  expect(await fs.readFile(path.join(dir, 'model.yaml'))).toEqual(before)
})

test('accepted triage without rationale fails and creates no round', async () => {
  const r = await submit(dir, { type: 'comments', comments: [], triage: [{ threat: 'T1', status: 'accepted' }] })
  expect(r.ok === false && r.issues.some(i => i.code === 'missing-rationale')).toBe(true)
  expect((await fs.readdir(path.join(dir, 'review'))).filter(n => n.startsWith('round-'))).toEqual([])
})

test('unknown targets and threats are rejected', async () => {
  const r = await submit(dir, { type: 'comments', comments: [{ id: 'c', target: { type: 'element', id: 'nope' }, text: 't' }], triage: [{ threat: 'T999', status: 'open' }] })
  expect(r.ok === false && r.issues.map(i => i.code).sort()).toEqual(['unknown-target', 'unknown-threat'])
})

test('malformed comments.json is skipped but still counted for numbering', async () => {
  await fs.mkdir(path.join(dir, 'review/round-03'), { recursive: true })
  await fs.writeFile(path.join(dir, 'review/round-03/comments.json'), '{oops')
  expect(await listRounds(dir)).toEqual([])
  const r = await submit(dir, comment)
  expect(r.ok && r.submission.round).toBe(4)
})

test('stage-change moves stage', async () => {
  await submit(dir, { type: 'stage-change', toStage: 'threats', comments: [], triage: [] })
  expect((await status()).stage).toBe('threats')
})

test('concurrent submits: one wins, one conflicts, one round dir', async () => {
  const rs = await Promise.allSettled([submit(dir, comment), submit(dir, comment)])
  expect(rs.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const bad = rs.find(r => r.status === 'rejected') as PromiseRejectedResult
  expect(bad.reason).toBeInstanceOf(ConflictError)
  expect((await fs.readdir(path.join(dir, 'review'))).filter(n => n.startsWith('round-'))).toEqual(['round-01'])
})

test('concurrent decides: one wins, one conflicts', async () => {
  await submit(dir, comment)
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), proposalYaml)
  const d = [{ item: 'i1', decision: 'accept' as const }]
  const rs = await Promise.allSettled([decide(dir, 1, d), decide(dir, 1, d)])
  expect(rs.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  expect((rs.find(r => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError)
})

test('decide rejected by applyDecisions leaves model bytes and writes no decisions.json', async () => {
  await submit(dir, comment)
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), proposalYaml)
  const before = await fs.readFile(path.join(dir, 'model.yaml'))
  const r = await decide(dir, 1, [{ item: 'i1', decision: 'override' }])
  expect(r.ok).toBe(false)
  expect(await fs.readFile(path.join(dir, 'model.yaml'))).toEqual(before)
  await expect(fs.stat(path.join(dir, 'review/round-01/decisions.json'))).rejects.toThrow()
})

test('draft log: open draft blocks submit, done opens review, reopen and close after review', async () => {
  const t0 = new Date('2026-11-29T10:00:00Z')
  await recordProgress(dir, { message: 'Reading infra/' }, t0)
  await recordProgress(dir, { message: 'Found the orders Lambda', ids: ['orders-fn'] }, new Date('2026-11-29T10:01:00Z'))
  let draft = await readDraft(dir)
  expect(draft).toMatchObject({ startedAt: t0.toISOString(), done: false })
  expect(draft!.entries.map(e => e.ids)).toEqual([undefined, ['orders-fn']])
  const drafting = async () => deriveStatus(true, await listRounds(dir), isDrafting(await readDraft(dir), await listRounds(dir)))
  expect((await drafting()).status).toBe('drafting')
  await expect(submit(dir, comment)).rejects.toBeInstanceOf(ConflictError)

  await recordProgress(dir, { message: 'Draft complete', done: true })
  expect((await drafting()).status).toBe('awaiting-user')
  await recordProgress(dir, { message: 'One more thing' })
  expect((await drafting()).status).toBe('drafting')
  await recordProgress(dir, { message: 'Done again', done: true })
  draft = await readDraft(dir)
  expect(draft!.entries).toHaveLength(5)
  expect(draft!.startedAt).toBe(t0.toISOString())

  expect((await submit(dir, comment)).ok).toBe(true)
  await expect(recordProgress(dir, { message: 'late' })).rejects.toBeInstanceOf(ConflictError)
})

test('malformed draft.json is ignored', async () => {
  await fs.mkdir(path.join(dir, 'review'), { recursive: true })
  await fs.writeFile(path.join(dir, 'review/draft.json'), '{nope')
  expect(await readDraft(dir)).toBeUndefined()
  expect((await submit(dir, comment)).ok).toBe(true)
})
