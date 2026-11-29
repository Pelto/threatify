import { beforeAll, expect, test } from 'vitest'
import { parse } from 'yaml'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import { renderReadme } from '../../src/render/readme.js'
import type { RoundInfo } from '../../src/review/store.js'

let model: Model
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  model = r.model
})

const opts = { diagramFile: 'diagram.svg' }
const clone = () => structuredClone(model)

function round(proposalItems: any[], decisions: any[]): RoundInfo {
  return {
    round: 2,
    dir: '/x',
    submission: {} as any,
    proposal: { round: 2, items: proposalItems },
    decisions: { round: 2, decidedAt: 'now', decisions },
  }
}

test('front matter parses and counts threats by status', () => {
  const out = renderReadme(model, [], opts)
  const fm = parse(out.split('---')[1]!)
  expect(fm.title).toBe('Orders system')
  expect(fm.date).toBe('2026-11-29')
  expect(fm.environment).toBe('prod')
  expect(fm.repos).toEqual(['acme/orders-api@0123456789ab'])
  expect(fm.threats.open).toBe(1)
  expect(fm.threats.mitigate).toBe(1)
  expect(fm.threats.mitigated).toBe(1)
})

test('sections appear in order', () => {
  const out = renderReadme(model, [], opts)
  const marks = [
    '# Orders system', '![diagram](diagram.svg)', '## Elements', '## Flows', '## Boundaries',
    '## Principals', '## Threats', '### Open', '### Mitigate', '### Mitigated', '## Mitigations',
    '## Corrections made during review',
  ]
  const idx = marks.map(m => out.indexOf(m))
  expect(idx.every(i => i >= 0)).toBe(true)
  expect([...idx].sort((a, b) => a - b)).toEqual(idx)
  expect(out).not.toContain('### Accepted')
  expect(out).toContain('#### T1 · Authorizer cache lets a revoked token keep working')
  expect(out).toContain('- [ ] **M1 · Add a WAF rate-based rule to the prod stage** (med) — addresses T3')
  expect(out).toContain('⚠')
})

test('flows list crossed boundaries', () => {
  const out = renderReadme(model, [], opts)
  const row = out.split('\n').find(l => l.startsWith('| f1 '))!
  expect(row).toContain('internet')
  expect(row).toContain('aws-prod')
})

test('plain file ref without remote', () => {
  const out = renderReadme(model, [], opts)
  expect(out).toContain('`code`')
  expect(out).toContain('acme/orders-api/infra/api.ts:66')
  expect(out).not.toContain('](http')
})

test('permalink with remote, uncommitted marker', () => {
  const m = clone()
  m.scope.repos[0]!.remote = 'git@github.com:acme/orders-api.git'
  m.scope.repos[0]!.dirty = ['infra/api.ts']
  const out = renderReadme(m, [], opts)
  expect(out).toContain(
    '[acme/orders-api/infra/api.ts:66](<https://github.com/acme/orders-api/blob/0123456789abcdef0123456789abcdef01234567/infra/api.ts#L66>) (uncommitted)',
  )
})

test('deterministic', () => {
  expect(renderReadme(model, [], opts)).toBe(renderReadme(model, [], opts))
})

test('escapes table cells and html in titles', () => {
  const m = clone()
  m.elements[2]!.name = 'a|b\nc <script>'
  m.threats[0]!.title = 'x <img> y'
  const out = renderReadme(m, [], opts)
  expect(out).toContain('a\\|b<br>c &lt;script&gt;')
  expect(out).toContain('#### T1 · x &lt;img&gt; y')
  expect(out).not.toContain('<script>')
})

test('change block fence outgrows backticks', () => {
  const m = clone()
  m.mitigations[0]!.change = 'use ```ts\ncode\n```'
  const out = renderReadme(m, [], opts)
  expect(out).toContain('  ````change\n  use ```ts\n  code\n  ```\n  ````')
})

test('empty sections say None', () => {
  const m = clone()
  m.principals = []
  m.threats = []
  m.mitigations = []
  const out = renderReadme(m, [], opts)
  expect(out).toMatch(/## Principals\n\nNone\./)
  expect(out).toMatch(/## Threats\n\nNone\./)
  expect(out).toMatch(/## Mitigations\n\nNone\./)
  expect(out).toMatch(/## Corrections made during review\n\nNone\./)
})

test('corrections: accepted change, override, upheld pushback, rejected skipped', () => {
  const rounds = [
    round(
      [
        { id: 'a', kind: 'change', reason: 'Fix the flow label', ops: [] },
        { id: 'b', kind: 'pushback', reason: 'Looks fine', message: 'Cache is off', ops: [], evidence: [] },
        { id: 'c', kind: 'pushback', reason: 'WAF exists', message: 'WAF is there', ops: [], evidence: [] },
        { id: 'd', kind: 'change', reason: 'Rejected one', ops: [] },
      ],
      [
        { item: 'a', decision: 'accept' },
        { item: 'b', decision: 'override', reason: 'I know it is on' },
        { item: 'c', decision: 'accept' },
        { item: 'd', decision: 'reject' },
      ],
    ),
  ]
  const out = renderReadme(model, rounds, opts)
  expect(out).toContain('Round 2: Fix the flow label')
  expect(out).toContain('Round 2 (override): Looks fine — user: I know it is on')
  expect(out).toContain('Round 2 (agent pushback upheld): WAF is there')
  expect(out).not.toContain('Rejected one')
})

test('link URL cannot break out of the link destination', () => {
  const m = clone()
  m.scope.repos[0]!.remote = 'git@github.com:acme/orders-api.git'
  m.threats[0]!.evidence = [{ kind: 'file', ref: 'acme/orders-api/x) ![i](http://evil:3' }]
  const out = renderReadme(m, [], opts)
  expect(out).not.toContain('![i](http://evil')
  expect(out).toContain('(<https://github.com/acme/orders-api/blob/')
  expect(out).toContain('x)%20!%5Bi%5D(http%3A//evil#L3>')
})

test('whitespace or angle brackets in remote drop the link', () => {
  const m = clone()
  m.scope.repos[0]!.remote = 'https://github.com/acme/orders api.git'
  const out = renderReadme(m, [], opts)
  expect(out).not.toContain('](<')
  expect(out).toContain('acme/orders-api/infra/api.ts:66')
})

test('code spans neutralise backticks and newlines', () => {
  const m = clone()
  m.threats[0]!.evidence = [{
    kind: 'verified', method: 'cli', description: 'd', at: '2026-11-29T10:00:00Z',
    command: 'echo `id` $(whoami)\nnext',
  }]
  const out = renderReadme(m, [], opts)
  expect(out).toContain('`` echo `id` $(whoami) next ``')
})

test('multi-line free text stays inside a blockquote', () => {
  const m = clone()
  m.threats[0]!.narrative = 'first\n## Fake\n---\n- item'
  const out = renderReadme(m, [], opts)
  expect(out).toContain('> first\n> ## Fake\n> ---\n> - item')
  expect(out.match(/^## /gm)).toHaveLength(7)
})

test('evidence kinds have distinct markers', () => {
  const m = clone()
  m.threats[0]!.evidence = [
    { kind: 'verified', method: 'aws-cli', description: 'No WAF', at: '2026-11-29T10:00:00Z', command: 'aws x' },
    { kind: 'asserted', reason: 'Told by team' },
    { kind: 'resource', id: 'arn:aws:s3:::b' },
  ]
  const out = renderReadme(m, [], opts)
  expect(out).toContain('- `verified` aws-cli: No WAF `aws x`')
  expect(out).toContain('- `asserted` Told by team')
  expect(out).toContain('- `resource` `arn:aws:s3:::b`')
})

test('uncommitted marker without a remote', () => {
  const m = clone()
  m.scope.repos[0]!.dirty = ['infra/api.ts']
  const out = renderReadme(m, [], opts)
  expect(out).toContain('`code` acme/orders-api/infra/api.ts:66 (uncommitted)')
})

test('mitigation targets are listed', () => {
  const out = renderReadme(model, [], opts)
  expect(out).toContain('— addresses T3 — targets api-gw — Throttle')
})

test('principals section carries the broad-grant warning', () => {
  const out = renderReadme(model, [], opts)
  const sec = out.slice(out.indexOf('## Principals'), out.indexOf('## Threats'))
  expect(sec).toContain('- ⚠ `rds-db:connect` on `*`')
  expect(sec.match(/⚠/g)).toHaveLength(1)
})

test('empty tables print None.', () => {
  const m = clone()
  m.flows = []
  const out = renderReadme(m, [], opts)
  expect(out).toMatch(/## Flows\n\nNone\./)
})

test('strips control characters, lone CR and U+2028/2029 from free text', () => {
  const m = clone()
  m.threats[0]!.title = 'x\u0001y\rz\u2028w\u2029v\u0000u'
  m.elements[2]!.name = 'n\u001bm\u007fk'
  const out = renderReadme(m, [], opts)
  // eslint-disable-next-line no-control-regex
  expect(out).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\r]/)
  expect(out).toContain('#### T1 · xyzwvu')
  expect(out).toContain('nmk')
})
