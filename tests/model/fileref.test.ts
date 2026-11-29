import { expect, test } from 'vitest'
import { parseFileRef } from '../../src/model/fileref.js'

test('parses single line', () => {
  expect(parseFileRef('acme/orders-api/infra/api.ts:48')).toEqual({ repo: 'acme/orders-api', path: 'infra/api.ts', start: 48, end: 48 })
})
test('parses range', () => {
  expect(parseFileRef('acme/orders-api/infra/api.ts:42-58')?.end).toBe(58)
})
test('rejects malformed input', () => {
  expect(parseFileRef('infra/api.ts:48')).toBeNull()
  expect(parseFileRef('acme/orders-api/infra/api.ts')).toBeNull()
  expect(parseFileRef('acme/orders-api/a.ts:9-3')).toBeNull()
  expect(parseFileRef('acme/orders-api/a.ts:0')).toBeNull()
  expect(parseFileRef('acme/orders-api/a.ts:x')).toBeNull()
})
test('rejects traversal and absolute paths', () => {
  expect(parseFileRef('acme/orders-api/../../x:1')).toBeNull()
  expect(parseFileRef('acme/orders-api/a/../b.ts:1')).toBeNull()
  expect(parseFileRef('acme/orders-api//etc/passwd:1')).toBeNull()
})
