// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { ApiError, connectChanges, getState, type AppState } from '../../web/src/api.js'
import { useLayout, useWorkspace } from '../../web/src/useWorkspace.js'

class FakeWS {
  static all: FakeWS[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: (() => void) | null = null
  constructor(readonly url: string) { FakeWS.all.push(this) }
  close() {}
}

const mkState = (round: number) =>
  ({ model: null, issues: [], layout: { expanded: [], nudges: {} }, threads: { threads: [], events: [] }, listeningAt: null, current: { stage: 'model', status: 'drafting', working: round, queued: round } }) as AppState
const res = (status: number, body: string) => new Response(body, { status })

beforeEach(() => {
  FakeWS.all = []
  vi.stubGlobal('WebSocket', FakeWS)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('connectChanges', () => {
  it('resyncs on reconnect but not on first open', () => {
    vi.useFakeTimers()
    const onChange = vi.fn()
    connectChanges(onChange)
    FakeWS.all[0]!.onopen!()
    expect(onChange).not.toHaveBeenCalled()
    FakeWS.all[0]!.onclose!()
    vi.advanceTimersByTime(1000)
    expect(FakeWS.all).toHaveLength(2)
    FakeWS.all[1]!.onopen!()
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

describe('call error handling', () => {
  it('reports HTTP status for a non-JSON error body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(502, '<html>bad gateway</html>')))
    await expect(getState()).rejects.toMatchObject({ status: 502, message: 'HTTP 502' })
    await expect(getState()).rejects.toBeInstanceOf(ApiError)
  })
})

describe('useWorkspace', () => {
  it('applies only the latest response when responses arrive out of order', async () => {
    const pending: ((r: Response) => void)[] = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(r => pending.push(r))))
    const { result } = renderHook(() => useWorkspace())
    act(() => void result.current.refresh())
    expect(pending).toHaveLength(2)
    await act(async () => pending[1]!(res(200, JSON.stringify(mkState(2)))))
    await act(async () => pending[0]!(res(200, JSON.stringify(mkState(1)))))
    await waitFor(() => expect(result.current.state?.current.working).toBe(2))
  })
})

describe('useLayout', () => {
  it('surfaces a failed layout save', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(500, JSON.stringify({ error: 'disk full' }))))
    const server = { expanded: [], nudges: {} }
    const { result } = renderHook(() => useLayout(server))
    act(() => result.current.nudge('a', 1, 2))
    await waitFor(() => expect(result.current.error).toContain('disk full'))
    expect(result.current.layout).toBe(server)
  })
})
