import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { createModelFolder } from '../../src/folder/create.js'

test('creates dated slug folder with collision suffix and gitkeeps', async () => {
  const base = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'tf-create-')), 'models')
  const a = await createModelFolder(base, 'orders-api', '2026-11-29')
  const b = await createModelFolder(base, 'Orders API!!', '2026-11-29')
  const c = await createModelFolder(base, 'orders-api', '2026-11-29')
  expect(path.basename(a)).toBe('2026-11-29-orders-api')
  expect(path.basename(b)).toBe('2026-11-29-orders-api-2')
  expect(path.basename(c)).toBe('2026-11-29-orders-api-3')
  await fs.stat(path.join(a, 'review/.gitkeep'))
  await fs.stat(path.join(a, 'attachments/.gitkeep'))
  expect((await fs.readFile(path.join(a, 'review/.gitignore'), 'utf8')).split('\n')).toEqual(expect.arrayContaining(['.listening', '.lock']))
})

test('rejects slugs that slugify to empty', async () => {
  await expect(createModelFolder(os.tmpdir(), '!!!', '2026-11-29')).rejects.toThrow()
})
