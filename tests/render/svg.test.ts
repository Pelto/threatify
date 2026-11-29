// @vitest-environment jsdom
import { beforeAll, expect, test } from 'vitest'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import { buildVisibleGraph } from '../../src/render/graph.js'
import { layoutDiagram, type PositionedDiagram } from '../../src/render/layout.js'
import { defaultLayoutState } from '../../src/render/layoutState.js'
import { renderSvg, STYLE, threatBadges } from '../../src/render/svg.js'

let model: Model
let d: PositionedDiagram
beforeAll(async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  model = r.model
  const state = defaultLayoutState(model)
  d = await layoutDiagram(buildVisibleGraph(model, state), state)
})

test('renders well-formed self-contained SVG', () => {
  const svg = renderSvg(d)
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(doc.querySelector('parsererror')).toBeNull()
  const root = doc.documentElement
  expect(root.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg')
  expect(root.getAttribute('viewBox')).toBeTruthy()
  expect(svg).toContain('data-tf-id="authorizer-fn"')
  expect(svg).toContain('@media (prefers-color-scheme: dark)')
  expect(doc.querySelectorAll('circle.tf-crossing')).toHaveLength(3)
  expect(doc.querySelector('[data-tf-kind="boundary"][data-tf-id="vpc"]')).not.toBeNull()
  expect(doc.querySelector('[data-tf-kind="flow"][data-tf-id="f1"]')).not.toBeNull()
  expect(doc.querySelectorAll('.tf-auth').length).toBeGreaterThan(0)
})

test('escapes text', () => {
  const evil = structuredClone(d)
  evil.nodes[0]!.label = '<script>alert(1)</script>'
  const svg = renderSvg(evil)
  expect(svg).not.toContain('<script>')
  expect(svg).toContain('&lt;script&gt;')
  expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')).toBeNull()
})

test('highlight, selection and badges', () => {
  const svg = renderSvg(d, {
    badges: [{ target: 'authorizer-fn', text: 'T1', severity: 'high' }],
    highlight: { added: ['orders-fn'], changed: ['f1'], removed: ['vpc'] },
    selected: 'api-gw',
  })
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(doc.querySelector('.tf-added[data-tf-id="orders-fn"]')).not.toBeNull()
  expect(doc.querySelector('.tf-changed[data-tf-id="f1"]')).not.toBeNull()
  expect(doc.querySelector('.tf-removed[data-tf-id="vpc"]')).not.toBeNull()
  expect(doc.querySelector('.tf-selected[data-tf-id="api-gw"]')).not.toBeNull()
  expect(doc.querySelector('[data-tf-kind="badge"][data-tf-id="authorizer-fn"]')?.textContent).toContain('T1')
})

test('threatBadges on the example', () => {
  const g = buildVisibleGraph(model, defaultLayoutState(model))
  const badges = threatBadges(model, g)
  expect(badges).toContainEqual({ target: 'authorizer-fn', text: 'T1', severity: 'high' })
  expect(badges.find(b => b.target === 'receipts-bucket')!.severity).toBe('ok')
  expect(badges.find(b => b.target === 'f1')!.severity).toBe('med')
})

test('threatBadges collapse onto a merged node with the worst severity', () => {
  const g = buildVisibleGraph(model, { expanded: [], nudges: {} })
  const b = threatBadges(model, g).find(x => x.target === 'orders-system')!
  expect(b).toEqual({ target: 'orders-system', text: '2', severity: 'high' })
})

const rules = () => [...STYLE.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(m => m[1]!.trim()).filter(sel => !sel.startsWith('@media'))

test('every style selector is scoped under .tf-root', () => {
  expect(rules().length).toBeGreaterThan(10)
  for (const sel of rules()) for (const part of sel.split(',')) expect(part.trim().startsWith('.tf-root')).toBe(true)
})

test('highlight and selection classes style edge lines and arrowheads', () => {
  for (const c of ['tf-added', 'tf-changed', 'tf-removed', 'tf-selected']) {
    expect(rules().some(r => r.includes(`.${c}`) && r.includes('.tf-edge-line'))).toBe(true)
    expect(rules().some(r => r.includes(`.${c}`) && r.includes('.tf-arrow'))).toBe(true)
  }
  expect(renderSvg(d)).toContain('class="tf-arrow"')
})

test('store hit rect is clickable', () => {
  expect(renderSvg(d)).toContain('pointer-events="all"')
})

test('strips control characters, lone CR and line/paragraph separators', () => {
  const evil = structuredClone(d)
  evil.nodes[0]!.label = 'a\u0001b\u0008c\rd\u2028e\u2029f\u007fg\u0085h'
  const svg = renderSvg(evil)
  // eslint-disable-next-line no-control-regex
  expect(svg).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/)
  expect(svg).toContain('abcdefgh')
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(doc.querySelector('parsererror')).toBeNull()
})
