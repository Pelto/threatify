// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { Thread, ThreadTarget } from '@core/review/threads.js'

const api = vi.hoisted(() => ({
  postThread: vi.fn(async () => ({})),
  postMessage: vi.fn(async () => ({})),
  resolveThread: vi.fn(async () => ({})),
  decideChange: vi.fn(async () => ({})),
}))
vi.mock('../../web/src/api.js', () => ({ ...api, ApiError: class extends Error {} }))

import { useThreads } from '../../web/src/useThreads.js'

afterEach(() => { cleanup(); vi.clearAllMocks() })

const th = (id: string, target: ThreadTarget): Thread => ({ id, target, resolved: false, messages: [] })
const state = (threads: Thread[]) =>
  ({ model: { elements: [{ id: 'api' }], flows: [], boundaries: [], threats: [], mitigations: [] }, threads: { threads, events: [] } }) as never

const hook = (threads: Thread[]) => renderHook(() => useThreads(state(threads))).result

describe('useThreads', () => {
  it('forTarget matches items and stages, never canvas', () => {
    const r = hook([th('th-1', { type: 'element', id: 'api' }), th('th-2', { type: 'stage', stage: 'threats' }), th('th-3', { type: 'canvas', x: 1, y: 2 })])
    expect(r.current.forTarget({ type: 'element', id: 'api' })?.id).toBe('th-1')
    expect(r.current.forTarget({ type: 'flow', id: 'api' })).toBeUndefined()
    expect(r.current.forTarget({ type: 'stage', stage: 'threats' })?.id).toBe('th-2')
    expect(r.current.forTarget({ type: 'stage', stage: 'model' })).toBeUndefined()
    expect(r.current.forTarget({ type: 'canvas', x: 1, y: 2 })).toBeUndefined()
    expect(r.current.canvasThreads.map(t => t.id)).toEqual(['th-3'])
  })

  it('orphans lists only item threads missing from the model', () => {
    const r = hook([
      th('th-1', { type: 'element', id: 'api' }),
      th('th-2', { type: 'element', id: 'gone' }),
      th('th-3', { type: 'stage', stage: 'model' }),
      th('th-4', { type: 'canvas', x: 0, y: 0 }),
    ])
    expect(r.current.orphans.map(t => t.id)).toEqual(['th-2'])
  })

  it('post appends to an existing thread and creates otherwise', async () => {
    const r = hook([th('th-1', { type: 'element', id: 'api' }), th('th-3', { type: 'canvas', x: 1, y: 2 })])
    await act(() => r.current.post({ type: 'element', id: 'api' }, 'hi'))
    expect(api.postMessage).toHaveBeenCalledWith('th-1', { text: 'hi' })
    expect(api.postThread).not.toHaveBeenCalled()
    const flow: ThreadTarget = { type: 'flow', id: 'f' }
    await act(() => r.current.post(flow, 'new', true))
    expect(api.postThread).toHaveBeenCalledWith({ target: flow, text: 'new', explain: true })
    const canvas: ThreadTarget = { type: 'canvas', x: 1, y: 2 }
    await act(() => r.current.post(canvas, 'c'))
    expect(api.postThread).toHaveBeenLastCalledWith({ target: canvas, text: 'c' })
    expect(api.postMessage).toHaveBeenCalledTimes(1)
  })
})
