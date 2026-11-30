import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { validateFolder } from '../../src/model/validate.js'

test('a stray review/round-01/proposal.yaml is ignored', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-val-'))
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  await saveModel(dir, r.model)
  const before = await validateFolder(dir)
  await fs.mkdir(path.join(dir, 'review/round-01'), { recursive: true })
  await fs.writeFile(
    path.join(dir, 'review/round-01/proposal.yaml'),
    `round: 2
items:
  - id: i1
    kind: change
    reason: r
    ops:
      - { op: update, entity: element, id: nope, set: { boundary: vpc } }
`,
  )
  expect(await validateFolder(dir)).toEqual(before)
})
