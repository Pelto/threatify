import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { decide, submit } from '../../src/review/store.js'

const REPO = path.resolve(__dirname, '../..')
const CLI = path.join(REPO, 'src/cli/index.ts')
const EX = path.join(REPO, 'skills/threat-model/references/example')

function run(cwd: string, ...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile('npx', ['tsx', CLI, ...args], { cwd }, (e, stdout, stderr) => {
      resolve({ code: e ? ((e as { code?: number }).code ?? 1) : 0, stdout, stderr })
    })
  })
}

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-cli-'))
})
async function modelFolder(): Promise<string> {
  const f = path.join(dir, 'm')
  await fs.mkdir(f, { recursive: true })
  const r = await loadModel(EX)
  if (!r.ok) throw new Error('fixture')
  await saveModel(f, r.model)
  await fs.cp(path.join(EX, 'attachments'), path.join(f, 'attachments'), { recursive: true })
  return f
}

test('new creates folders, collision suffix, slugifies', async () => {
  const a = await run(dir, 'new', 'orders-api', '--date', '2026-11-29')
  expect(a.code).toBe(0)
  expect(a.stdout.trim()).toBe(path.join(dir, 'security/threat-models/2026-11-29-orders-api'))
  const b = await run(dir, 'new', 'orders-api', '--date', '2026-11-29')
  expect(path.basename(b.stdout.trim())).toBe('2026-11-29-orders-api-2')
  const c = await run(dir, 'new', 'Orders API!!', '--date', '2026-11-30')
  expect(path.basename(c.stdout.trim())).toBe('2026-11-30-orders-api')
  expect((await run(dir, 'new', 'x', '--date', 'nope')).code).toBe(1)
  expect((await run(dir, 'new', 'x', '--date', '2026-02-31')).code).toBe(1)
}, 30000)

test('init writes config once and gitignores local file once', async () => {
  expect((await run(dir, 'init')).code).toBe(0)
  expect(await fs.readFile(path.join(dir, 'threatify.yaml'), 'utf8')).toContain('modelsDir: security/threat-models')
  expect((await run(dir, 'init')).code).toBe(1)
  const gi = await fs.readFile(path.join(dir, '.gitignore'), 'utf8')
  expect(gi.split('\n').filter(l => l === 'threatify.local.yaml')).toHaveLength(1)
}, 30000)

test('validate: warnings exit 0, errors exit 1', async () => {
  const f = await modelFolder()
  const ok = await run(dir, 'validate', f)
  expect(ok.code).toBe(0)
  expect(ok.stdout).toContain('unverifiable')
  const j = JSON.parse((await run(dir, 'validate', f, '--json')).stdout)
  expect(j.some((i: { code: string }) => i.code === 'unverifiable')).toBe(true)
  const r = await loadModel(f)
  if (!r.ok) throw new Error('x')
  r.model.flows.find(x => x.id === 'f4')!.to = 'nope'
  await saveModel(f, r.model)
  const bad = await run(dir, 'validate', f)
  expect(bad.code).toBe(1)
  expect(bad.stdout).toMatch(/^error /m)
}, 30000)

test('example validates cleanly (exit 0)', async () => {
  expect((await run(dir, 'validate', EX)).code).toBe(0)
}, 30000)

test('render writes README.md and diagram.svg; refuses on errors', async () => {
  const f = await modelFolder()
  expect((await run(dir, 'render', f)).code).toBe(0)
  expect(await fs.readFile(path.join(f, 'diagram.svg'), 'utf8')).toContain('data-tf-id="api-gw"')
  await fs.stat(path.join(f, 'README.md'))
  const r = await loadModel(f)
  if (!r.ok) throw new Error('x')
  r.model.flows.find(x => x.id === 'f4')!.to = 'nope'
  await saveModel(f, r.model)
  expect((await run(dir, 'render', f)).code).toBe(1)
}, 30000)

test('await-review times out, then returns the pending round repeatedly', async () => {
  const f = await modelFolder()
  const t = await run(dir, 'await-review', f, '--timeout', '1')
  expect(t.code).toBe(2)
  expect(t.stdout.trim()).toBe('{"status":"timeout"}')
  const s = await submit(f, { type: 'comments', comments: [{ id: 'c1', target: { type: 'canvas', x: 1, y: 2 }, text: 'hi' }], triage: [] })
  expect(s.ok).toBe(true)
  for (let i = 0; i < 2; i++) {
    const r = await run(dir, 'await-review', f, '--timeout', '5')
    expect(r.code).toBe(0)
    const out = JSON.parse(r.stdout)
    expect(out).toMatchObject({ status: 'submitted', round: 1, stage: 'model', type: 'comments' })
    expect(out.comments).toHaveLength(1)
    expect(out.previousDecisions).toBeUndefined()
  }
}, 60000)

test('render ignores a malformed pending proposal; validate reports it', async () => {
  const f = await modelFolder()
  await submit(f, { type: 'comments', comments: [], triage: [] })
  await fs.writeFile(path.join(f, 'review/round-01/proposal.yaml'), 'round: [not valid\n  - : :')
  expect((await run(dir, 'render', f)).code).toBe(0)
  expect((await run(dir, 'validate', f)).code).toBe(1)
}, 30000)

test('await-review includes previousDecisions of the prior round', async () => {
  const f = await modelFolder()
  await submit(f, { type: 'comments', comments: [], triage: [] })
  await fs.writeFile(
    path.join(f, 'review/round-01/proposal.yaml'),
    `round: 1
items:
  - id: i1
    kind: change
    reason: r
    ops:
      - { op: update, entity: element, id: orders-fn, set: { boundary: vpc } }
`,
  )
  expect(await decide(f, 1, [{ item: 'i1', decision: 'accept' }])).toEqual({ ok: true })
  expect((await submit(f, { type: 'comments', comments: [], triage: [] })).ok).toBe(true)
  const r = await run(dir, 'await-review', f, '--timeout', '5')
  expect(r.code).toBe(0)
  const out = JSON.parse(r.stdout)
  const d = JSON.parse(await fs.readFile(path.join(f, 'review/round-01/decisions.json'), 'utf8'))
  expect(out.round).toBe(2)
  expect(out.previousDecisions).toEqual(d.decisions)
}, 60000)

test('validate summarises many unverifiable file refs with a hint; --json stays plain', async () => {
  const out = await run(dir, 'validate', EX)
  expect(out.stdout).toMatch(/\d+ file reference\(s\) could not be verified.*scope\.repos.*threatify\.local\.yaml/s)
  expect(JSON.parse((await run(dir, 'validate', EX, '--json')).stdout).every((i: { code: string }) => i.code !== 'unverifiable-summary')).toBe(true)
})

test('progress logs findings, refuses secrets and a broken model on --done, and gates await-review', async () => {
  const f = path.join(dir, 'empty')
  await fs.mkdir(f, { recursive: true })
  const first = await run(dir, 'progress', f, 'Reading infra/ for the prod stack')
  expect(first.code).toBe(0)
  expect(JSON.parse(first.stdout)).toEqual({ status: 'drafting', entries: 1 })
  expect((await run(dir, 'progress', f, 'token=abcdefghijklmnop')).code).toBe(1)
  const early = await run(dir, 'progress', f, 'Draft complete', '--done')
  expect(early.code).toBe(1)
  expect(early.stderr).toContain('model-missing')
  const wait = await run(dir, 'await-review', f, '--timeout', '1')
  expect(wait.code).toBe(1)
  expect(wait.stderr).toContain('--done')

  const m = await modelFolder()
  expect((await run(dir, 'progress', m, 'Found API and Lambda', '--ids', 'api, orders-fn')).code).toBe(0)
  const done = await run(dir, 'progress', m, 'Draft complete', '--done')
  expect(done.code).toBe(0)
  expect(JSON.parse(done.stdout)).toEqual({ status: 'done', entries: 2 })
  const draft = JSON.parse(await fs.readFile(path.join(m, 'review/draft.json'), 'utf8'))
  expect(draft.entries[0].ids).toEqual(['api', 'orders-fn'])
  expect((await run(dir, 'await-review', m, '--timeout', '1')).code).toBe(2)
}, 60000)
