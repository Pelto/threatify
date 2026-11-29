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
    '[acme/orders-api/infra/api.ts:66](https://github.com/acme/orders-api/blob/0123456789abcdef0123456789abcdef01234567/infra/api.ts#L66) (uncommitted)',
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
