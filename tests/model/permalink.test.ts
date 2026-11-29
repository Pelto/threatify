import { expect, test } from 'vitest'
import { permalink } from '../../src/model/permalink.js'

test('github scp-style remote with range', () => {
  expect(permalink('git@github.com:acme/orders-api.git', 'abc1234', 'infra/api.ts', 42, 58))
    .toBe('https://github.com/acme/orders-api/blob/abc1234/infra/api.ts#L42-L58')
})
test('github single line', () => {
  expect(permalink('https://github.com/acme/x', 'abc1234', 'a.ts', 7, 7))
    .toBe('https://github.com/acme/x/blob/abc1234/a.ts#L7')
})
test('gitlab https', () => {
  expect(permalink('https://gitlab.com/acme/orders-api', 'abc1234', 'a.ts', 3, 3))
    .toBe('https://gitlab.com/acme/orders-api/-/blob/abc1234/a.ts#L3')
})
test('gitlab range and subgroups', () => {
  expect(permalink('git@gitlab.com:org/sub/repo.git', 'abc1234', 'a.ts', 3, 5))
    .toBe('https://gitlab.com/org/sub/repo/-/blob/abc1234/a.ts#L3-5')
})
test('ssh:// remote', () => {
  expect(permalink('ssh://git@github.example.com/acme/x.git', 'abc1234', 'a.ts', 1, 1))
    .toBe('https://github.example.com/acme/x/blob/abc1234/a.ts#L1')
})
test('unknown host, missing or unparseable remote give null', () => {
  expect(permalink('https://bitbucket.org/acme/x.git', 'abc1234', 'a.ts', 1, 1)).toBeNull()
  expect(permalink(undefined, 'abc1234', 'a.ts', 1, 1)).toBeNull()
  expect(permalink('not a remote', 'abc1234', 'a.ts', 1, 1)).toBeNull()
})
