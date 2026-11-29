import path from 'node:path'
import { expect, test } from 'vitest'
import { BoundarySchema, ElementSchema, EvidenceSchema } from '../../src/model/schema.js'
import { loadModel } from '../../src/model/io.js'

const EXAMPLE = 'skills/threat-model/references/example/model.yaml'
const asserted = [{ kind: 'asserted', reason: 'x' }]

test('example model parses', async () => {
  const r = await loadModel(path.dirname(EXAMPLE))
  expect(r.ok).toBe(true)
  if (r.ok) expect(r.model.elements.map(e => e.id)).toContain('authorizer-fn')
})

test('verified evidence requires method, description, at', () => {
  expect(EvidenceSchema.safeParse({ kind: 'verified', method: 'console' }).success).toBe(false)
  expect(
    EvidenceSchema.safeParse({ kind: 'verified', method: 'console', description: 'saw it', at: '2026-11-29T10:00:00Z' }).success,
  ).toBe(true)
})

test('unknown boundary kind and unknown keys are rejected', () => {
  expect(BoundarySchema.safeParse({ id: 'b', name: 'b', kind: 'vpc', evidence: asserted }).success).toBe(false)
  expect(BoundarySchema.safeParse({ id: 'b', name: 'b', kind: 'network', colour: 'red', evidence: asserted }).success).toBe(false)
  expect(BoundarySchema.safeParse({ id: 'b', name: 'b', kind: 'network', evidence: asserted }).success).toBe(true)
})

test('element without evidence is rejected', () => {
  const el = { id: 'e', name: 'e', kind: 'process', c4: 'container', boundary: 'b' }
  expect(ElementSchema.safeParse({ ...el, evidence: [] }).success).toBe(false)
  expect(ElementSchema.safeParse({ ...el, evidence: asserted }).success).toBe(true)
})
