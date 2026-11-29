// @vitest-environment jsdom
import { beforeAll, expect, test } from 'vitest'
import { loadModel } from '../../src/model/io.js'
import type { Model } from '../../src/model/schema.js'
import { buildVisibleGraph } from '../../src/render/graph.js'
import { layoutDiagram, type PositionedDiagram } from '../../src/render/layout.js'
import { defaultLayoutState } from '../../src/render/layoutState.js'
import { renderSvg, threatBadges } from '../../src/render/svg.js'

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
