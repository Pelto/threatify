import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { validateFolder } from '../../src/model/validate.js'
import { submit } from '../../src/review/store.js'

test('validates a pending proposal with a proposal. prefix', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-val-'))
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
  await submit(dir, { type: 'comments', comments: [], triage: [] })
  await fs.writeFile(
    path.join(dir, 'review/round-01/proposal.yaml'),
    `round: 1
items:
  - id: i1
    kind: change
    reason: r
    ops:
      - { op: update, entity: element, id: nope, set: { boundary: vpc } }
`,
  )
  const issues = await validateFolder(dir)
  expect(issues.some(i => i.level === 'error' && i.path.startsWith('proposal.'))).toBe(true)
})

test('errors when the pending proposal round does not match its folder', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-val-'))
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
  await submit(dir, { type: 'comments', comments: [], triage: [] })
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), 'round: 2\nitems: []\n')
  const issues = await validateFolder(dir)
  expect(issues.some(i => i.level === 'error' && i.code === 'proposal-round-mismatch')).toBe(true)
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), 'round: 1\nitems: []\n')
  expect((await validateFolder(dir)).some(i => i.code === 'proposal-round-mismatch')).toBe(false)
})

async function pendingFolder(proposalYaml: (m: import('../../src/model/schema.js').Model) => string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-val-'))
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
  await submit(dir, { type: 'comments', comments: [], triage: [] })
  await fs.writeFile(path.join(dir, 'review/round-01/proposal.yaml'), proposalYaml(r.model))
  return dir
}

test('evidence-checks the model a pending proposal would produce (new issues only, proposal. prefix)', async () => {
  const { stringify } = await import('yaml')
  const dir = await pendingFolder(m => stringify({
    round: 1,
    items: [{ id: 'i1', kind: 'change', reason: 'r', ops: [{ op: 'add', entity: 'element', value: { ...m.elements[0], id: 'brand-new', evidence: [{ kind: 'file', ref: 'nope/repo/a.ts:1' }] } }] }],
  }))
  const issues = await validateFolder(dir)
  const hit = issues.filter(i => i.code === 'repo-not-in-scope')
  expect(hit).toHaveLength(1)
  expect(hit[0]!.path).toBe('proposal.elements.brand-new.evidence.0')
  // baseline issues of the current model are not repeated under proposal.
  const baseline = issues.filter(i => !i.path.startsWith('proposal.'))
  expect(issues.filter(i => i.path.startsWith('proposal.') && baseline.some(b => b.code === i.code && `proposal.${b.path}` === i.path))).toEqual([])
})

test('evidence-checks pushback item evidence', async () => {
  const { stringify } = await import('yaml')
  const dir = await pendingFolder(() => stringify({
    round: 1,
    items: [{ id: 'p1', kind: 'pushback', reason: 'r', message: 'm', ops: [], evidence: [{ kind: 'verified', method: 'cli', description: 'd', at: '2026-11-29T10:00:00Z', output: 'password=hunter2hunter2' }] }],
  }))
  const issues = await validateFolder(dir)
  expect(issues).toContainEqual(expect.objectContaining({ code: 'possible-secret', path: 'proposal.items.p1.evidence.0' }))
})
