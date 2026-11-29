import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'

const EXAMPLE_DIR = 'skills/threat-model/references/example'
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'threatify-io-'))

test('missing model.yaml -> model-missing', async () => {
  const r = await loadModel(await tmp())
  expect(r.ok).toBe(false)
  if (!r.ok) expect(r.issues[0].code).toBe('model-missing')
})

test('bad YAML -> yaml-syntax issue, no throw', async () => {
  const dir = await tmp()
  await fs.writeFile(path.join(dir, 'model.yaml'), 'elements: [')
  const r = await loadModel(dir)
  expect(r.ok).toBe(false)
  if (!r.ok) expect(r.issues[0].code).toBe('yaml-syntax')
})

test('schema error reports dotted path', async () => {
  const dir = await tmp()
  const src = await fs.readFile(path.join(EXAMPLE_DIR, 'model.yaml'), 'utf8')
  const lines = src.split('\n')
  const i = lines.findIndex(l => l.trim() === 'kind: external')
  lines[i] = lines[i].replace('external', 'lambda')
  await fs.writeFile(path.join(dir, 'model.yaml'), lines.join('\n'))
  const r = await loadModel(dir)
  expect(r.ok).toBe(false)
  if (!r.ok) {
    const issue = r.issues.find(x => x.code === 'schema')
    expect(issue?.path).toBe('elements.0.kind')
  }
})

test('save then load round-trips and keeps key order', async () => {
  const loaded = await loadModel(EXAMPLE_DIR)
  expect(loaded.ok).toBe(true)
  if (!loaded.ok) return
  const dir = await tmp()
  await saveModel(dir, loaded.model)
  const again = await loadModel(dir)
  expect(again.ok && again.model).toEqual(loaded.model)
  const lines = (await fs.readFile(path.join(dir, 'model.yaml'), 'utf8')).split('\n')
  expect(lines[0]).toBe('version: 1')
  expect(lines[1].startsWith('title:')).toBe(true)
})
