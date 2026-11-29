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
