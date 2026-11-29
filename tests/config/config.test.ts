import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findModelsRoot, loadConfig, resolveRepoPath } from '../../src/config/config.js'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-cfg-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('config', () => {
  it('uses defaults when no files exist', async () => {
    expect(await loadConfig(dir)).toEqual({ modelsDir: 'security/threat-models', repos: [], cloud: [] })
  })

  it('local override path wins over threatify.yaml, merged by name/environment', async () => {
    await fs.writeFile(
      path.join(dir, 'threatify.yaml'),
      'repos:\n  - name: acme/a\n    path: ../a\n    remote: https://x/acme/a\n  - name: acme/b\n    path: ../b\ncloud:\n  - environment: prod\n    provider: aws\n    account: "1"\n',
    )
    await fs.writeFile(
      path.join(dir, 'threatify.local.yaml'),
      'repos:\n  - name: acme/a\n    path: /home/me/a\ncloud:\n  - environment: prod\n    provider: aws\n    account: "1"\n    profile: dev\n',
    )
    const cfg = await loadConfig(dir)
    expect(cfg.repos).toEqual([
      { name: 'acme/a', path: '/home/me/a', remote: 'https://x/acme/a' },
      { name: 'acme/b', path: '../b' },
    ])
    expect(cfg.cloud[0]!.profile).toBe('dev')
    expect(resolveRepoPath('acme/a', dir, cfg)).toBe('/home/me/a')
    expect(resolveRepoPath('acme/b', dir, cfg)).toBe(path.resolve(dir, '../b'))
    expect(resolveRepoPath('acme/c', dir, cfg)).toBeUndefined()
    expect(
      resolveRepoPath('acme/c', dir, cfg, { name: 'acme/c', path: 'c', commit: 'abcdef1', dirty: [] }),
    ).toBe(path.join(dir, 'c'))
  })

  it('findModelsRoot finds threatify.yaml from a nested dir, else .git, else start', async () => {
    const nested = path.join(dir, 'a', 'b')
    await fs.mkdir(nested, { recursive: true })
    expect(await findModelsRoot(nested)).toBe(nested)
    await fs.mkdir(path.join(dir, 'a', '.git'))
    expect(await findModelsRoot(nested)).toBe(path.join(dir, 'a'))
    await fs.writeFile(path.join(dir, 'threatify.yaml'), '')
    expect(await findModelsRoot(nested)).toBe(dir)
  })
})
