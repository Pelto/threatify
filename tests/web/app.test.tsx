// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { loadModel } from '../../src/model/io.js'
import { buildVisibleGraph } from '../../src/render/graph.js'
import { layoutDiagram } from '../../src/render/layout.js'
import { defaultLayoutState } from '../../src/render/layoutState.js'
import type { Thread } from '../../src/review/threads.js'

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }))

const api = vi.hoisted(() => ({
  getState: vi.fn(),
  connectChanges: vi.fn(() => () => {}),
  postThread: vi.fn(async () => ({})),
  postMessage: vi.fn(async () => ({})),
  resolveThread: vi.fn(async () => ({})),
  decideChange: vi.fn(async () => ({})),
  postTriage: vi.fn(async () => ({})),
  postStage: vi.fn(async () => ({})),
  putLayout: vi.fn(async () => ({})),
}))
vi.mock('../../web/src/api.js', () => ({ ...api, ApiError: class extends Error {} }))

import { App } from '../../web/src/App.js'

const T0 = '2026-11-29T10:00:00.000Z'
const msg = (id: string, over: object = {}) => ({ id, author: 'user' as const, at: T0, text: `text ${id}`, ...over })

async function fixture(threads: Thread[] = [], over: { listeningAt?: string | null; working?: number } = {}) {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  const working = over.working ?? 0
  return {
    model: r.model,
    issues: [],
    layout: defaultLayoutState(r.model),
    draft: null,
    threads: { threads, events: [] },
    current: { stage: 'model', status: working > 0 ? 'agent-working' : 'awaiting-user', working, queued: working },
    listeningAt: over.listeningAt ?? null,
  }
}

const show = async (state: Awaited<ReturnType<typeof fixture>>) => {
  api.getState.mockResolvedValue(state)
  const out = render(<App />)
  await screen.findByRole('heading', { name: /Discussion/ })
  await waitFor(() => expect(out.container.querySelector('g[data-tf-id="orders-fn"]')).not.toBeNull())
  return out
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('App', () => {
  it('stage thread shows at the top of the side panel', async () => {
    const stage: Thread = { id: 'th-1', target: { type: 'stage', stage: 'model' }, resolved: false, messages: [msg('m-1', { text: 'Is the queue in scope?' })] }
    const { container } = await show(await fixture([stage]))
    const side = container.querySelector('aside.side')!
    expect(side.firstElementChild!.querySelector('h3')!.textContent).toMatch(/Discussion/)
    expect(within(side.firstElementChild as HTMLElement).getByText('Is the queue in scope?')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /explain/i })).toBeNull()
  })

  it('selecting orders-fn shows its thread', async () => {
    const t: Thread = { id: 'th-2', target: { type: 'element', id: 'orders-fn' }, resolved: false, messages: [msg('m-2', { text: 'Why a VPC?' })] }
    const { container } = await show(await fixture([t]))
    expect(screen.queryByText('Why a VPC?')).toBeNull()
    fireEvent.click(container.querySelector('g[data-tf-id="orders-fn"]')!)
    expect(await screen.findByText('Why a VPC?')).toBeTruthy()
  })

  it('canvas click opens a composer and posting calls postThread with a canvas target', async () => {
    const { container } = await show(await fixture())
    fireEvent.click(container.querySelector('rect.tf-bg')!, { clientX: 11, clientY: 12 })
    const section = (await screen.findByRole('heading', { name: 'Canvas thread' })).parentElement!
    const box = within(section).getByLabelText('Reply')
    fireEvent.change(box, { target: { value: 'what is this gap?' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(api.postThread).toHaveBeenCalledWith({ target: expect.objectContaining({ type: 'canvas', x: 11, y: 12 }), text: 'what is this gap?' }))
  })

  it('a new canvas thread carries the item it is anchored to and what is near it', async () => {
    const s = await fixture()
    const d = await layoutDiagram(buildVisibleGraph(s.model, s.layout), s.layout)
    const n = d.nodes.find(x => x.id === 'orders-fn')!
    const { container } = await show(s)
    // just below orders-fn, on empty canvas
    const pt = { x: Math.round(n.x + n.width / 2), y: Math.round(n.y + n.height + 10) }
    fireEvent.click(container.querySelector('rect.tf-bg')!, { clientX: pt.x, clientY: pt.y })
    const section = (await screen.findByRole('heading', { name: 'Canvas thread' })).parentElement!
    const box = within(section).getByLabelText('Reply')
    fireEvent.change(box, { target: { value: 'and here?' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(api.postThread).toHaveBeenCalledTimes(1))
    const { target } = (api.postThread.mock.calls[0] as unknown as [{ target: Record<string, unknown> }])[0]
    expect(target).toMatchObject({
      type: 'canvas', ...pt,
      anchor: { type: 'element', id: 'orders-fn', dx: Math.round(pt.x - n.x - n.width), dy: Math.round(pt.y - n.y) },
      near: { elements: expect.arrayContaining(['orders-fn']) },
    })
    expect((target.near as { elements: string[] }).elements[0]).toBe('orders-fn')
    expect((target.near as { boundary?: string }).boundary).toBe(n.boundary)
  })

  it('canvas threads are pinned and a click on the pin shows the thread', async () => {
    const t: Thread = { id: 'th-3', target: { type: 'canvas', x: 11, y: 12 }, resolved: false, messages: [msg('m-3', { text: 'pinned note' }), msg('m-4')] }
    const { container } = await show(await fixture([t]))
    await waitFor(() => expect(container.querySelector('[data-pin-id="th-3"] text')!.textContent).toBe('2'))
    fireEvent.click(container.querySelector('rect.tf-bg')!, { clientX: 12, clientY: 13 })
    expect(await screen.findByText('pinned note')).toBeTruthy()
    expect(api.postThread).not.toHaveBeenCalled()
  })

  it('orphan threads are listed under Threads on removed items', async () => {
    const t: Thread = { id: 'th-4', target: { type: 'element', id: 'gone-fn' }, resolved: false, messages: [msg('m-5', { text: 'about a removed lambda' })] }
    await show(await fixture([t]))
    const heading = screen.getByRole('heading', { name: 'Threads on removed items' })
    const list = heading.parentElement!
    expect(within(list).getByText(/element gone-fn/)).toBeTruthy()
    expect(within(list).queryByLabelText('Reply')).toBeNull() // read-only
  })

  it('shows "not listening" after 30 s with queued items', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-11-29T10:00:30.000Z'))
    const listeningAt = '2026-11-29T10:00:10.000Z'
    api.getState.mockResolvedValue(await fixture([], { working: 2, listeningAt }))
    render(<App />)
    await screen.findByText('Agent is working on 2 items…')
    expect(screen.queryByText('Agent is not listening')).toBeNull()
    act(() => { vi.advanceTimersByTime(16_000) })
    expect(screen.getByText('Agent is not listening')).toBeTruthy()
  })

  it('replying in a shown canvas thread posts to that thread, not a new one', async () => {
    const t: Thread = { id: 'th-3', target: { type: 'canvas', x: 11, y: 12 }, resolved: false, messages: [msg('m-3', { text: 'pinned note' })] }
    const { container } = await show(await fixture([t]))
    fireEvent.click(container.querySelector('rect.tf-bg')!, { clientX: 12, clientY: 13 })
    const section = (await screen.findByRole('heading', { name: 'Canvas thread' })).parentElement!
    const box = within(section).getByLabelText('Reply')
    fireEvent.change(box, { target: { value: 'my answer' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(api.postMessage).toHaveBeenCalledWith('th-3', { text: 'my answer' }))
    expect(api.postThread).not.toHaveBeenCalled()
  })

  it('after the first post the composer becomes the created thread', async () => {
    api.postThread.mockResolvedValueOnce({ thread: { id: 'th-9', target: { type: 'canvas', x: 11, y: 12 }, resolved: false, messages: [msg('m-9')] }, message: msg('m-9') } as never)
    const { container } = await show(await fixture())
    fireEvent.click(container.querySelector('rect.tf-bg')!, { clientX: 11, clientY: 12 })
    const section = (await screen.findByRole('heading', { name: 'Canvas thread' })).parentElement!
    const box = within(section).getByLabelText('Reply')
    fireEvent.change(box, { target: { value: 'first' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(api.postThread).toHaveBeenCalledTimes(1))
    const created: Thread = { id: 'th-9', target: { type: 'canvas', x: 11, y: 12 }, resolved: false, messages: [msg('m-9', { text: 'first' })] }
    api.getState.mockResolvedValue({ ...(await fixture([created])) })
    await act(async () => { for (const call of api.connectChanges.mock.calls) (call as unknown as [() => void])[0]() })
    await screen.findByText('first') // the panel now shows the created thread
    const box2 = within(screen.getByRole('heading', { name: 'Canvas thread' }).parentElement!).getByLabelText('Reply')
    fireEvent.change(box2, { target: { value: 'second' } })
    fireEvent.keyDown(box2, { key: 'Enter' })
    await waitFor(() => expect(api.postMessage).toHaveBeenCalledWith('th-9', { text: 'second' }))
    expect(api.postThread).toHaveBeenCalledTimes(1)
  })

  it('no composer opens while drafting', async () => {
    const s = await fixture()
    s.current = { stage: 'model', status: 'drafting', working: 0, queued: 0 } as never
    const { container } = await show(s)
    fireEvent.click(container.querySelector('rect.tf-bg')!, { clientX: 11, clientY: 12 })
    expect(screen.queryByRole('heading', { name: 'Canvas thread' })).toBeNull()
  })

  it('a selected item that disappears leaves a read-only thread and does not crash', async () => {
    const t: Thread = { id: 'th-2', target: { type: 'element', id: 'orders-fn' }, resolved: false, messages: [msg('m-2', { text: 'Why a VPC?' })] }
    const s = await fixture([t])
    const { container } = await show(s)
    fireEvent.click(container.querySelector('g[data-tf-id="orders-fn"]')!)
    await screen.findByText('Why a VPC?')
    expect(screen.getAllByLabelText('Reply')).toHaveLength(2)
    const gone = { ...s, model: { ...s.model, elements: s.model.elements.filter(e => e.id !== 'orders-fn'), flows: [], threats: [], mitigations: [] } }
    api.getState.mockResolvedValue(gone)
    await act(async () => { for (const call of api.connectChanges.mock.calls) (call as unknown as [() => void])[0]() })
    await waitFor(() => expect(screen.getAllByLabelText('Reply')).toHaveLength(1))
  })

  describe('threads awaiting the user', () => {
    const answered = (id: string, target: Thread['target'], text: string): Thread => ({
      id, target, resolved: false, messages: [msg(`${id}-q`, { answeredBy: `${id}-a` }), msg(`${id}-a`, { author: 'agent', text })],
    })
    const atStage = async (threads: Thread[], stage = 'mitigations') => {
      const s = await fixture(threads)
      s.current = { ...s.current, stage }
      return s
    }
    const openList = () => {
      fireEvent.click(screen.getByRole('button', { name: /awaiting you/ }))
      return screen.getByRole('region', { name: 'Threads awaiting you' })
    }
    const tab = (name: string) => screen.getByRole('button', { name })
    let scrolled: Element[]
    const original = Element.prototype.scrollIntoView
    beforeEach(() => {
      scrolled = []
      Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this) }
    })
    afterEach(() => { Element.prototype.scrollIntoView = original })

    it('marks the pin and lists the thread in the header', async () => {
      const { container } = await show(await fixture([answered('th-1', { type: 'element', id: 'orders-fn' }, 'It runs in a VPC')]))
      await waitFor(() => expect(container.querySelector('[data-pin-id="th-1"]')!.classList.contains('pin-awaiting')).toBe(true))
      expect(within(openList()).getByText('element orders-fn')).toBeTruthy()
    })

    it('an element entry selects the item on the Model tab and shows its thread', async () => {
      await show(await atStage([answered('th-1', { type: 'element', id: 'orders-fn' }, 'It runs in a VPC')]))
      expect(tab('Mitigations').getAttribute('aria-current')).toBe('page')
      fireEvent.click(within(openList()).getByRole('button', { name: /element orders-fn/ }))
      expect(tab('Model').getAttribute('aria-current')).toBe('page')
      const inspector = screen.getByRole('heading', { name: 'Inspector' }).parentElement!
      expect(within(inspector).getByText('It runs in a VPC')).toBeTruthy()
      expect(within(inspector).getByText('Awaiting you — reply, or resolve when done')).toBeTruthy()
    })

    it('a threat entry opens the Threats tab, selects the threat and scrolls its card into view', async () => {
      await show(await atStage([answered('th-1', { type: 'threat', id: 'T1' }, 'Revocation takes 5 minutes')]))
      fireEvent.click(within(openList()).getByRole('button', { name: /T1 · Authorizer cache/ }))
      expect(tab('Threats').getAttribute('aria-current')).toBe('page')
      const card = document.querySelector('[data-threat="T1"]')!
      expect(card.classList.contains('thr-selected')).toBe(true)
      await waitFor(() => expect(scrolled).toContain(card))
    })

    it('a mitigation entry opens the Mitigations tab and scrolls to its card', async () => {
      await show(await atStage([answered('th-1', { type: 'mitigation', id: 'M1' }, 'A WAF rule caps it')]))
      fireEvent.click(tab('Model'))
      fireEvent.click(within(openList()).getByRole('button', { name: /M1 · Add a WAF/ }))
      expect(tab('Mitigations').getAttribute('aria-current')).toBe('page')
      await waitFor(() => expect(scrolled).toContain(document.querySelector('[data-mitigation="M1"]')))
    })

    it('a canvas entry opens that canvas thread on the Model tab', async () => {
      await show(await atStage([answered('th-1', { type: 'canvas', x: 11, y: 12 }, 'That gap is fine')]))
      fireEvent.click(within(openList()).getByRole('button', { name: /Canvas pin/ }))
      expect(tab('Model').getAttribute('aria-current')).toBe('page')
      const section = screen.getByRole('heading', { name: 'Canvas thread' }).parentElement!
      expect(within(section).getByText('That gap is fine')).toBeTruthy()
    })

    it('an anchored canvas entry is labelled with the item it is pinned near', async () => {
      const target = { type: 'canvas' as const, x: 11, y: 12, anchor: { type: 'element' as const, id: 'orders-fn', dx: 5, dy: 5 } }
      await show(await atStage([answered('th-1', target, 'That gap is fine')]))
      expect(within(openList()).getByRole('button', { name: /Canvas pin near orders-fn/ })).toBeTruthy()
    })

    it('a stage entry switches to that stage', async () => {
      await show(await atStage([answered('th-1', { type: 'stage', stage: 'threats' }, 'Threats are in')]))
      fireEvent.click(within(openList()).getByRole('button', { name: /threats stage/ }))
      expect(tab('Threats').getAttribute('aria-current')).toBe('page')
      expect(screen.getByRole('heading', { name: 'Discussion · threats' })).toBeTruthy()
    })

    it('nothing awaits the user once the review is finished', async () => {
      await show(await atStage([answered('th-1', { type: 'stage', stage: 'done' }, 'Rendering the README')], 'done'))
      expect(screen.queryByRole('button', { name: /awaiting you/ })).toBeNull()
    })
  })
})
