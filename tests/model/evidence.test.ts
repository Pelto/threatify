import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Config } from '../../src/config/config.js'
import { checkEvidence } from '../../src/model/evidence.js'
import { loadModel } from '../../src/model/io.js'
import type { Evidence, Model } from '../../src/model/schema.js'

const EXAMPLE = path.resolve('skills/threat-model/references/example')
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' }).trim()

let tmp: string, repo: string, folder: string, sha: string, config: Config, base: Model

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-ev-'))
  repo = path.join(tmp, 'orders-api')
  folder = path.join(tmp, 'model')
  await fs.mkdir(path.join(repo, 'infra'), { recursive: true })
  await fs.mkdir(path.join(folder, 'attachments'), { recursive: true })
  await fs.writeFile(path.join(repo, 'infra/api.ts'), Array.from({ length: 60 }, (_, i) => `line ${i + 1}\n`).join(''))
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  sha = git(repo, 'rev-parse', 'HEAD')
  config = { modelsDir: 'x', repos: [{ name: 'acme/orders-api', path: repo }], cloud: [] }
  const loaded = await loadModel(EXAMPLE)
  if (!loaded.ok) throw new Error('fixture invalid')
  base = structuredClone(loaded.model)
  base.boundaries = []
  base.flows = []
  base.principals = []
  base.threats = []
  base.mitigations = []
  base.elements = [{ ...base.elements[0]!, evidence: [{ kind: 'asserted', reason: 'r' }] }]
  base.scope.repos = [{ name: 'acme/orders-api', commit: sha, dirty: [] }]
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

const withEvidence = (m: Model, ...ev: Evidence[]): Model => {
  m.elements[0]!.evidence = ev
  return m
}
const file = (ref: string): Evidence => ({ kind: 'file', ref })
const run = (m: Model) => checkEvidence(m, folder, tmp, config)
const eid = () => base.elements[0]!.id

describe('checkEvidence', () => {
  it('accepts a valid ref', async () => {
    expect(await run(withEvidence(base, file('acme/orders-api/infra/api.ts:48')))).toEqual([])
    expect(await run(withEvidence(base, file('acme/orders-api/infra/api.ts:1-60')))).toEqual([])
  })

  it('reports line-out-of-range with a path at the evidence entry', async () => {
    const issues = await run(withEvidence(base, { kind: 'asserted', reason: 'r' }, file('acme/orders-api/infra/api.ts:61')))
    expect(issues).toMatchObject([{ level: 'error', code: 'line-out-of-range', path: `elements.${eid()}.evidence.1` }])
  })

  it('reports file-not-found', async () => {
    const issues = await run(withEvidence(base, file('acme/orders-api/infra/nope.ts:1')))
    expect(issues.map(i => i.code)).toEqual(['file-not-found'])
  })

  it('reports bad-file-ref and repo-not-in-scope', async () => {
    expect((await run(withEvidence(base, file('nonsense')))).map(i => i.code)).toEqual(['bad-file-ref'])
    const issues = await run(withEvidence(base, file('other/repo/a.ts:1')))
    expect(issues).toMatchObject([{ level: 'error', code: 'repo-not-in-scope' }])
  })

  it('warns only (unverifiable) when the snapshot commit is absent from the repo', async () => {
    base.scope.repos[0]!.commit = 'deadbeef'
    const issues = await run(withEvidence(base, file('acme/orders-api/infra/api.ts:48')))
    expect(issues).toMatchObject([{ level: 'warning', code: 'unverifiable' }])
  })

  it('warns unverifiable when there is no local path or it is not a git repo', async () => {
    config.repos = []
    expect((await run(withEvidence(base, file('acme/orders-api/infra/api.ts:48'))))[0]).toMatchObject({ level: 'warning', code: 'unverifiable' })
    await fs.mkdir(path.join(tmp, 'plain'))
    config.repos = [{ name: 'acme/orders-api', path: path.join(tmp, 'plain') }]
    expect((await run(withEvidence(base, file('acme/orders-api/infra/api.ts:48'))))[0]).toMatchObject({ level: 'warning', code: 'unverifiable' })
  })

  it('checks dirty files against the working tree and warns', async () => {
    await fs.appendFile(path.join(repo, 'infra/api.ts'), 'extra\n'.repeat(5))
    base.scope.repos[0]!.dirty = ['infra/api.ts']
    const issues = await run(withEvidence(base, file('acme/orders-api/infra/api.ts:63')))
    expect(issues.map(i => i.code)).toEqual(['dirty-evidence'])
    const over = await run(withEvidence(base, file('acme/orders-api/infra/api.ts:66')))
    expect(over.map(i => i.code)).toEqual(['dirty-evidence', 'line-out-of-range'])
  })

  it('rejects traversal refs and dirty symlinks escaping the repo', async () => {
    expect((await run(withEvidence(base, file('acme/orders-api/../../x:1')))).map(i => i.code)).toEqual(['bad-file-ref'])
    await fs.writeFile(path.join(tmp, 'outside.txt'), 'a\nb\n')
    await fs.symlink(path.join(tmp, 'outside.txt'), path.join(repo, 'link.txt'))
    base.scope.repos[0]!.dirty = ['link.txt']
    const issues = await run(withEvidence(base, file('acme/orders-api/link.txt:1')))
    expect(issues.map(i => i.code)).toEqual(['dirty-evidence', 'file-not-found'])
  })

  it('checks existing controls with a precise path', async () => {
    base.threats = [
      {
        id: 'T1', title: 't', targets: [eid()], stride: ['S'], narrative: 'n',
        evidence: [{ kind: 'asserted', reason: 'r' }],
        existingControls: [{ description: 'd', evidence: [{ kind: 'asserted', reason: 'r' }, file('acme/orders-api/infra/api.ts:99')] }],
        likelihood: 'low', impact: 'low', status: 'open',
      },
    ]
    const issues = await run(base)
    expect(issues[0]!.path).toBe('threats.T1.existingControls.0.evidence.1')
  })

  const verified = (extra: Partial<Extract<Evidence, { kind: 'verified' }>>): Evidence => ({
    kind: 'verified', method: 'cli', description: 'd', at: '2026-01-01T00:00:00Z', ...extra,
  })

  it('validates attachments', async () => {
    await fs.writeFile(path.join(folder, 'attachments/ok.txt'), 'x')
    await fs.writeFile(path.join(tmp, 'secrets.txt'), 'x')
    expect(await run(withEvidence(base, verified({ attachment: 'attachments/ok.txt' })))).toEqual([])
    for (const a of ['../secrets.txt', 'attachments/missing.txt', 'attachments/../../secrets.txt']) {
      expect((await run(withEvidence(base, verified({ attachment: a })))).map(i => i.code)).toEqual(['attachment-missing'])
    }
  })

  it('flags possible secrets but not the redaction marker', async () => {
    const hit = await run(withEvidence(base, verified({ output: '"token": "abcd1234efgh"' })))
    expect(hit).toMatchObject([{ level: 'warning', code: 'possible-secret' }])
    expect(await run(withEvidence(base, verified({ output: '"token": "«redacted»"' })))).toEqual([])
    expect((await run(withEvidence(base, verified({ output: 'AKIAABCDEFGHIJKLMNOP' })))).length).toBe(1)
  })
})

describe('checkEvidence extras', () => {
  it('treats a dirty entry ending in / as a directory prefix', async () => {
    await fs.appendFile(path.join(repo, 'infra/api.ts'), 'extra\n'.repeat(5))
    base.scope.repos[0]!.dirty = ['infra/']
    const issues = await run(withEvidence(base, file('acme/orders-api/infra/api.ts:63')))
    expect(issues.map(i => i.code)).toEqual(['dirty-evidence'])
  })

  it('resolves refs against a models root that is itself the repo (matched by origin remote), without config', async () => {
    git(repo, 'remote', 'add', 'origin', 'git@github.com:acme/orders-api.git')
    config.repos = []
    const issues = await checkEvidence(withEvidence(base, file('acme/orders-api/infra/api.ts:48')), folder, repo, config)
    expect(issues).toEqual([])
    const over = await checkEvidence(withEvidence(base, file('acme/orders-api/infra/api.ts:61')), folder, repo, config)
    expect(over.map(i => i.code)).toEqual(['line-out-of-range'])
  })

  it('falls back to the models root directory name when there is no remote', async () => {
    config.repos = []
    const issues = await checkEvidence(withEvidence(base, file('acme/orders-api/infra/api.ts:48')), folder, repo, config)
    expect(issues).toEqual([])
    const other = await checkEvidence(withEvidence(base, file('acme/orders-api/infra/api.ts:48')), folder, path.join(tmp, 'model'), config)
    expect(other[0]).toMatchObject({ code: 'unverifiable' })
  })

  it('does not match a root whose remote names a different repo', async () => {
    git(repo, 'remote', 'add', 'origin', 'git@github.com:acme/other.git')
    config.repos = []
    const issues = await checkEvidence(withEvidence(base, file('acme/orders-api/infra/api.ts:48')), folder, repo, config)
    expect(issues[0]).toMatchObject({ code: 'unverifiable' })
  })
})
