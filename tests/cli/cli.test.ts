import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { loadModel, saveModel } from '../../src/model/io.js'
import { markPickedUp, pendingItems, postMessage, postStageEvent, readThreads } from '../../src/review/threads.js'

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

test('await-review times out, prints pending threads and marks them picked up', async () => {
  const f = await modelFolder()
  const t = await run(dir, 'await-review', f, '--timeout', '1')
  expect(t.code).toBe(2)
  expect(t.stdout.trim()).toBe('{"status":"timeout"}')
  await postMessage(f, { type: 'element', id: 'api' }, { text: 'why?' })
  await postStageEvent(f, 'threats')
  const r = await run(dir, 'await-review', f, '--timeout', '5')
  expect(r.code).toBe(0)
  const out = JSON.parse(r.stdout)
  expect(out).toMatchObject({ status: 'pending', stage: 'threats', stages: [{ event: 'e-1', toStage: 'threats' }] })
  expect(out.threads).toHaveLength(1)
  expect(out.threads[0]).toMatchObject({ thread: 'th-1', pending: [{ type: 'message', id: 'm-1', text: 'why?' }] })
  const stored = await readThreads(f)
  expect(stored.threads[0]!.messages[0]!.pickedUpAt).toBeTruthy()
  expect(stored.events[0]!.pickedUpAt).toBeTruthy()
  const again = await run(dir, 'await-review', f, '--new', '--timeout', '0')
  expect(again.code).toBe(0)
  expect(again.stdout.trim()).toBe('{"status":"none"}')
  const plain = await run(dir, 'await-review', f, '--timeout', '0')
  expect(JSON.parse(plain.stdout).threads[0].pending[0].id).toBe('m-1')
}, 60000)

test('thread prints the whole thread; exit 1 when missing', async () => {
  const f = await modelFolder()
  await postMessage(f, { type: 'element', id: 'api' }, { text: 'why?' })
  const r = await run(dir, 'thread', f, 'th-1')
  expect(r.code).toBe(0)
  expect(JSON.parse(r.stdout)).toMatchObject({ thread: 'th-1', target: { type: 'element', id: 'api' }, resolved: false, messages: [{ id: 'm-1', text: 'why?' }] })
  const bad = await run(dir, 'thread', f, 'th-9')
  expect(bad.code).toBe(1)
  expect(bad.stderr).toContain('th-9')
}, 30000)

test('await-review touches review/.listening', async () => {
  const f = await modelFolder()
  expect((await run(dir, 'await-review', f, '--timeout', '0')).code).toBe(0)
  const file = path.join(f, 'review/.listening')
  expect((await fs.stat(file)).mtimeMs).toBeGreaterThan(Date.now() - 20000)
  const old = new Date(Date.now() - 60000)
  await fs.utimes(file, old, old)
  await run(dir, 'await-review', f, '--timeout', '0')
  expect((await fs.stat(file)).mtimeMs).toBeGreaterThan(Date.now() - 20000)
}, 60000)

test('reply posts markdown from a file and from stdin', async () => {
  const f = await modelFolder()
  await postMessage(f, { type: 'element', id: 'api' }, { text: 'why?' })
  await markPickedUp(f, pendingItems(await readThreads(f)))
  const md = path.join(dir, 'r.md')
  await fs.writeFile(md, 'Because **reasons**.')
  const a = await run(dir, 'reply', f, 'th-1', '--file', md)
  expect(a.code).toBe(0)
  expect(JSON.parse(a.stdout)).toEqual({ thread: 'th-1', message: 'm-2' })
  expect((await fs.stat(path.join(f, 'review', '.listening'))).isFile()).toBe(true) // reply is a heartbeat too
  const b = await new Promise<{ code: number; stdout: string }>(resolve => {
    const p = execFile('npx', ['tsx', CLI, 'reply', f, 'th-1', '--file', '-'], (e, stdout) =>
      resolve({ code: e ? ((e as { code?: number }).code ?? 1) : 0, stdout }),
    )
    p.stdin!.end('From stdin.')
  })
  expect(b.code).toBe(0)
  expect(JSON.parse(b.stdout)).toEqual({ thread: 'th-1', message: 'm-3' })
  const msgs = (await readThreads(f)).threads[0]!.messages
  expect(msgs.map(m => [m.author, m.text])).toEqual([['user', 'why?'], ['agent', 'Because **reasons**.'], ['agent', 'From stdin.']])
  expect(msgs[0]!.answeredBy).toBe('m-2')
  expect((await run(dir, 'reply', f, 'th-9', '--file', md)).code).toBe(1)
}, 60000)

test('reply with --changes validates ops', async () => {
  const f = await modelFolder()
  await postMessage(f, { type: 'element', id: 'api' }, { text: 'move it' })
  const md = path.join(dir, 'r.md')
  await fs.writeFile(md, 'Proposing a change.')
  const bad = path.join(dir, 'bad.yaml')
  await fs.writeFile(bad, `- kind: change
  reason: r
  ops:
    - { op: update, entity: element, id: nope, set: { boundary: vpc } }
`)
  const before = await fs.readFile(path.join(f, 'review/threads.json'), 'utf8')
  const r = await run(dir, 'reply', f, 'th-1', '--file', md, '--changes', bad)
  expect(r.code).toBe(1)
  expect(r.stderr).toContain('id-missing')
  expect(await fs.readFile(path.join(f, 'review/threads.json'), 'utf8')).toBe(before)
  const good = path.join(dir, 'good.yaml')
  await fs.writeFile(good, `- kind: change
  reason: r
  ops:
    - { op: update, entity: element, id: orders-fn, set: { boundary: vpc } }
`)
  const ok = await run(dir, 'reply', f, 'th-1', '--file', md, '--changes', good)
  expect(ok.code).toBe(0)
  expect((await readThreads(f)).threads[0]!.messages[1]!.changes).toHaveLength(1)
}, 60000)

test('reply refuses a secret in a change and prints other warnings to stderr', async () => {
  const f = await modelFolder()
  await postMessage(f, { type: 'element', id: 'api' }, { text: 'why?' })
  const md = path.join(dir, 'r.md')
  await fs.writeFile(md, 'Answer.')
  const secret = path.join(dir, 'secret.yaml')
  await fs.writeFile(secret, `- kind: change
  reason: "password: hunter2hunter2"
  ops: []
`)
  const before = await fs.readFile(path.join(f, 'review/threads.json'), 'utf8')
  const r = await run(dir, 'reply', f, 'th-1', '--file', md, '--changes', secret)
  expect(r.code).toBe(1)
  expect(r.stderr).toContain('possible-secret')
  expect(await fs.readFile(path.join(f, 'review/threads.json'), 'utf8')).toBe(before)
}, 60000)

test('reply to a stage event needs --final to answer it', async () => {
  const f = await modelFolder()
  await postStageEvent(f, 'threats')
  const md = path.join(dir, 'r.md')
  await fs.writeFile(md, 'Threats are ready.')
  expect((await run(dir, 'reply', f, 'e-1', '--file', md)).code).toBe(0)
  expect((await readThreads(f)).events[0]!.answeredBy).toBeUndefined()
  expect((await run(dir, 'await-review', f, '--timeout', '0')).stdout).toContain('"stages":[{"event":"e-1"')
  expect((await run(dir, 'reply', f, 'e-1', '--file', md, '--final')).code).toBe(0)
  expect((await readThreads(f)).events[0]!.answeredBy).toBeTruthy()
  expect((await run(dir, 'await-review', f, '--timeout', '0')).stdout.trim()).toBe('{"status":"none"}')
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

test('reply opens an item thread from a target', async () => {
  const f = await modelFolder()
  const md = path.join(dir, 'r2.md')
  await fs.writeFile(md, 'Raising this.')
  const a = await run(dir, 'reply', f, 'element:orders-fn', '--file', md)
  expect(a.code).toBe(0)
  expect(JSON.parse(a.stdout)).toEqual({ thread: 'th-1', message: 'm-1' })
  expect((await readThreads(f)).threads[0]!.target).toEqual({ type: 'element', id: 'orders-fn' })
  const b = await run(dir, 'reply', f, 'element:nope', '--file', md)
  expect(b.code).toBe(1)
  expect(b.stderr).toContain('reply on stage')
  expect((await run(dir, 'reply', f, 'th-1', '--file', md, '--final')).code).toBe(1)
}, 60000)

test('the whole review can be driven from the terminal: status, decide, triage, resolve, stage', async () => {
  const f = await modelFolder()
  const md = path.join(dir, 'r.md')
  await fs.writeFile(md, 'Threats so far.')
  const json = (s: string) => JSON.parse(s.trim().split('\n').at(-1)!)

  // the user says "move on to threats" in the terminal
  expect((await run(dir, 'stage', f, 'mitigations')).stderr).toContain('one stage at a time')
  const toThreats = await run(dir, 'stage', f, 'threats')
  expect(toThreats.code).toBe(0)
  expect(json(toThreats.stdout)).toEqual({ event: 'e-1', toStage: 'threats' })

  // the agent proposes a threat and finishes the sweep; reply prints the change ids to relay in the terminal
  const changes = path.join(dir, 'c.yaml')
  await fs.writeFile(changes, `- kind: change
  reason: new threat
  ops:
    - op: add
      entity: threat
      value:
        id: T9
        title: Replay of order requests
        targets: [orders-fn]
        stride: [T]
        narrative: n
        evidence: [{ kind: asserted, by: user, reason: r }]
        likelihood: low
        impact: low
        status: open
`)
  const posted = await run(dir, 'reply', f, 'e-1', '--file', md, '--changes', changes, '--final')
  expect(json(posted.stdout).changes).toEqual(['ch-1'])

  // status shows everything the page does, including why the stage cannot move on
  let s = json((await run(dir, 'status', f)).stdout)
  expect(s.stage).toBe('threats')
  expect(s.undecided).toMatchObject([{ change: 'ch-1', target: 'stage:threats', ops: ['add threat T9'] }])
  expect(s.next).toMatchObject({ stage: 'mitigations', ready: false })
  expect(s.next.blockers).toEqual(['proposed threat T9 (ch-1) is undecided', 'threat T1 is open'])
  const blocked = await run(dir, 'stage', f, 'mitigations')
  expect(blocked.code).toBe(1)
  expect(blocked.stderr).toContain('threat T1 is open')

  // the user decides and triages in the terminal
  expect((await run(dir, 'decide', f, 'ch-1')).stderr).toContain('exactly one of')
  expect(json((await run(dir, 'decide', f, 'ch-1', '--accept')).stdout)).toEqual({ change: 'ch-1', decision: 'accept' })
  expect((await run(dir, 'decide', f, 'ch-1', '--accept')).stderr).toContain('already decided')
  const noReason = await run(dir, 'triage', f, 'T1', 'accepted')
  expect(noReason.code).toBe(1)
  expect(noReason.stderr).toContain('rationale-required')
  expect((await run(dir, 'triage', f, 'T1', 'nope')).code).toBe(1)
  expect((await run(dir, 'triage', f, 'T1', 'accepted', '--rationale', 'internal only')).code).toBe(0)
  expect((await run(dir, 'triage', f, 'T9', 'mitigate')).code).toBe(0)
  const model = await loadModel(f)
  if (!model.ok) throw new Error('model')
  expect(model.model.threats.find(t => t.id === 'T1')).toMatchObject({ status: 'accepted', rationale: 'internal only' })
  expect(model.model.threats.find(t => t.id === 'T9')!.status).toBe('mitigate')
  const events = (await readThreads(f)).threads.flatMap(t => t.messages).filter(m => m.author === 'event').map(m => m.text)
  expect(events).toContain('Change accepted (in the terminal)')
  expect(events).toContain('You marked this Accepted (in the terminal): internal only')

  s = json((await run(dir, 'status', f)).stdout)
  expect(s.next).toMatchObject({ stage: 'mitigations', ready: true, blockers: [] })
  expect(json((await run(dir, 'stage', f, 'mitigations')).stdout)).toEqual({ event: 'e-2', toStage: 'mitigations' })

  // threads: resolve and reopen; a threat thread is resolved by triage only
  const resolved = await run(dir, 'resolve', f, 'th-1')
  expect(json(resolved.stdout)).toEqual({ thread: 'th-1', resolved: true })
  expect(json((await run(dir, 'resolve', f, 'th-1', '--reopen')).stdout)).toEqual({ thread: 'th-1', resolved: false })
  const threatThread = (await readThreads(f)).threads.find(t => t.target.type === 'threat')!.id
  expect((await run(dir, 'resolve', f, threatThread)).stderr).toContain('triaging')

  // Finish warns about what is lost, like the page's confirmation; afterwards the review is read-only
  await run(dir, 'reply', f, 'e-2', '--file', md, '--final')
  const done = await run(dir, 'stage', f, 'done')
  expect(done.code).toBe(0)
  expect(done.stderr).toContain('not resolved')
  expect((await run(dir, 'triage', f, 'T9', 'accepted', '--rationale', 'x')).stderr).toContain('the review is done')
}, 120000)
