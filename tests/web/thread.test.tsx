// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Change, Message, Thread as ThreadData, ThreadTarget } from '@core/review/threads.js'
import { Thread } from '../../web/src/components/Thread.js'
import type { useThreads } from '../../web/src/useThreads.js'

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }))

afterEach(cleanup)

const target: ThreadTarget = { type: 'element', id: 'api' }
const msg = (m: Partial<Message> & { id: string; author: Message['author'] }): Message => ({ at: '2026-01-01T00:00:00Z', text: '', ...m })
const thread = (messages: Message[], extra: Partial<ThreadData> = {}): ThreadData => ({ id: 'th-1', target, resolved: false, messages, ...extra })
const change = (c: Partial<Change> = {}): Change => ({ id: 'ch-1', kind: 'change', reason: 'because', ops: [], ...c }) as Change

const actions = (over: Partial<ReturnType<typeof useThreads>> = {}) =>
  ({
    forTarget: vi.fn(), canvasThreads: [], orphans: [], post: vi.fn(async () => {}), resolve: vi.fn(async () => {}),
    decide: vi.fn(async () => {}), preview: null, setPreview: vi.fn(), ...over,
  }) as ReturnType<typeof useThreads>

const view = (t: ThreadData | undefined, a = actions(), tg: ThreadTarget = target) =>
  render(<Thread target={tg} thread={t} model={null} actions={a} />)

describe('Thread', () => {
  it('renders agent markdown', () => {
    const { container } = view(thread([msg({ id: 'm-1', author: 'agent', text: '**bold** reply' })]))
    expect(container.querySelector('strong')?.textContent).toBe('bold')
  })

  it('renders hostile agent markdown inert', () => {
    const text = '<img src=x onerror="alert(1)"><script>alert(2)</script>[x](javascript:alert(3))\n\n<a onclick="alert(4)" href="https://e.com">y</a>'
    const { container } = view(thread([msg({ id: 'm-1', author: 'agent', text })]))
    expect(container.querySelector('script, img')).toBeNull()
    expect(container.querySelector('[onclick], [onerror]')).toBeNull()
    expect(container.innerHTML).not.toContain('javascript:')
  })

  it('Enter posts and Shift+Enter adds a newline', async () => {
    const a = actions()
    view(undefined, a)
    const box = screen.getByLabelText('Reply') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(a.post).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(a.post).toHaveBeenCalledWith(target, 'hello', undefined)
    await waitFor(() => expect(box.value).toBe(''))
  })

  it('keeps the text when the post fails', async () => {
    const a = actions({ post: vi.fn(async () => { throw new Error('boom') }) })
    view(undefined, a)
    const box = screen.getByLabelText('Reply') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(box.readOnly).toBe(false))
    expect(box.value).toBe('hello')
  })

  it('double Enter while posting sends once', async () => {
    let done!: () => void
    const a = actions({ post: vi.fn(() => new Promise<void>(r => { done = r })) })
    view(undefined, a)
    const box = screen.getByLabelText('Reply')
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(a.post).toHaveBeenCalledTimes(1)
    expect((box as HTMLTextAreaElement).readOnly).toBe(true)
    done()
    await waitFor(() => expect((box as HTMLTextAreaElement).readOnly).toBe(false))
  })

  it('Explain posts the fixed threat text', () => {
    const a = actions()
    const tg: ThreadTarget = { type: 'threat', id: 't1' }
    view(undefined, a, tg)
    fireEvent.click(screen.getByText('Explain'))
    expect(a.post).toHaveBeenCalledWith(tg, 'How would this attack materialize?', true)
  })

  it('hides Explain when the pending message is already an explain', () => {
    view(thread([msg({ id: 'm-1', author: 'user', text: 'q', explain: true })]))
    expect(screen.queryByText('Explain')).toBeNull()
  })

  it('no Explain on canvas threads', () => {
    view(undefined, actions(), { type: 'canvas', x: 1, y: 2 })
    expect(screen.queryByText('Explain')).toBeNull()
  })

  it('accept calls decide', () => {
    const a = actions()
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [change()] })]), a)
    fireEvent.click(screen.getByText('Accept'))
    expect(a.decide).toHaveBeenCalledWith('ch-1', { decision: 'accept' })
  })

  it('override needs a reason', () => {
    const a = actions()
    const pb = change({ kind: 'pushback', message: 'No.', evidence: [{ kind: 'asserted', reason: 'seen' }] })
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [pb] })]), a)
    fireEvent.click(screen.getByText('Override'))
    const confirm = screen.getByText('Confirm override') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('Reason for overriding'), { target: { value: ' my reason ' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(a.decide).toHaveBeenCalledWith('ch-1', { decision: 'override', reason: 'my reason' })
  })

  it('Reject reveals an optional reason input; confirm sends it trimmed, empty sends none', () => {
    const a = actions()
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [change()] })]), a)
    fireEvent.click(screen.getByText('Reject'))
    expect(a.decide).not.toHaveBeenCalled()
    const input = screen.getByPlaceholderText('Why? (optional — the agent will see it)')
    fireEvent.change(input, { target: { value: ' not like that ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(a.decide).toHaveBeenCalledWith('ch-1', { decision: 'reject', reason: 'not like that' })
  })

  it('Reject with an empty reason sends no reason', () => {
    const a = actions()
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [change()] })]), a)
    fireEvent.click(screen.getByText('Reject'))
    fireEvent.click(screen.getByText('Reject'))
    expect(a.decide).toHaveBeenCalledWith('ch-1', { decision: 'reject' })
  })

  it('stale change shows the error and no buttons', () => {
    const c = change({ stale: { error: 'element api is gone', at: 'x' } })
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [c] })]))
    expect(screen.getByText('No longer applies')).toBeTruthy()
    expect(screen.getByText('element api is gone')).toBeTruthy()
    expect(screen.queryByText('Accept')).toBeNull()
  })

  it('decided change shows the decision and no buttons', () => {
    const c = change({ decision: { decision: 'accept', at: 'x' } })
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [c] })]))
    expect(screen.getByText('Accepted')).toBeTruthy()
    expect(screen.queryByText('Reject')).toBeNull()
  })

  it('hover previews a change', () => {
    const a = actions()
    const c = change()
    const { container } = view(thread([msg({ id: 'm-1', author: 'agent', changes: [c] })]), a)
    fireEvent.mouseEnter(container.querySelector('.thread-change')!)
    expect(a.setPreview).toHaveBeenCalledWith(c)
    fireEvent.mouseLeave(container.querySelector('.thread-change')!)
    expect(a.setPreview).toHaveBeenLastCalledWith(null)
  })

  it('clears the preview when the previewed change is decided', () => {
    const a = actions()
    const c = change()
    const decided = { ...c, decision: { decision: 'accept', at: 'x' } } as Change
    const t = (ch: Change) => thread([msg({ id: 'm-1', author: 'agent', changes: [ch] })])
    const { rerender } = view(t(c), actions({ preview: c, setPreview: a.setPreview }))
    expect(a.setPreview).not.toHaveBeenCalled()
    rerender(<Thread target={target} thread={t(decided)} model={null} actions={actions({ preview: c, setPreview: a.setPreview })} />)
    expect(a.setPreview).toHaveBeenCalledWith(null)
  })

  it('keeps focus in the reply box while posting', async () => {
    const a = actions({ post: vi.fn(() => new Promise<void>(r => setTimeout(r, 10))) })
    view(undefined, a)
    const box = screen.getByLabelText('Reply') as HTMLTextAreaElement
    box.focus()
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(document.activeElement).toBe(box)
    await waitFor(() => expect(box.value).toBe(''))
    expect(document.activeElement).toBe(box)
  })

  it('resolved thread collapses and expands', () => {
    view(thread([msg({ id: 'm-1', author: 'user', text: 'hi', answeredBy: 'm-2' }), msg({ id: 'm-2', author: 'agent', text: 'yo' })], { resolved: true }))
    expect(screen.queryByText('yo')).toBeNull()
    fireEvent.click(screen.getByText('Resolved · 2 messages'))
    expect(screen.getByText('yo')).toBeTruthy()
  })

  it('queued and replying status lines', () => {
    const { unmount } = view(thread([msg({ id: 'm-1', author: 'user', text: 'hi' })]))
    expect(screen.getByText('Waiting for the agent')).toBeTruthy()
    unmount()
    view(thread([msg({ id: 'm-1', author: 'user', text: 'hi', pickedUpAt: 'x' })]))
    expect(screen.getByText('Agent is replying…')).toBeTruthy()
  })

  it('awaiting status line once the agent has answered', () => {
    const answered = [msg({ id: 'm-1', author: 'user', text: 'hi', answeredBy: 'm-2' }), msg({ id: 'm-2', author: 'agent', text: 'yo' }), msg({ id: 'm-3', author: 'event', text: 'an event' })]
    const { container, unmount } = view(thread(answered))
    expect(screen.getByText('Awaiting you — reply, or resolve when done')).toBeTruthy()
    expect(container.querySelector('.thread')!.getAttribute('data-status')).toBe('awaiting')
    unmount()
    const tg: ThreadTarget = { type: 'threat', id: 'T1' }
    const m = { ...({ elements: [], flows: [], boundaries: [], mitigations: [] } as object), threats: [{ id: 'T1', status: 'open' }] } as never
    const { unmount: u2 } = render(<Thread target={tg} thread={thread(answered, { target: tg })} model={m} actions={actions()} />)
    expect(screen.getByText('Awaiting you — reply, or triage the threat')).toBeTruthy()
    u2()
    render(<Thread target={target} thread={thread(answered)} model={null} actions={actions()} readOnly />)
    expect(screen.queryByText(/Awaiting you/)).toBeNull() // nothing to do on a read-only page
  })

  it('no awaiting line while the user spoke last', () => {
    view(thread([msg({ id: 'm-1', author: 'agent', text: 'yo' }), msg({ id: 'm-2', author: 'user', text: 'hi', answeredBy: 'm-9' })]))
    expect(screen.queryByText(/Awaiting you/)).toBeNull()
  })

  it('a stage thread with an open stage event shows the agent as busy, not awaiting', () => {
    const tg: ThreadTarget = { type: 'stage', stage: 'threats' }
    const t = thread([msg({ id: 'm-1', author: 'agent', text: 'progress' })], { target: tg })
    const events = [{ id: 'e-1', toStage: 'threats' as const, at: 'x', pickedUpAt: 'y' }]
    const { unmount } = render(<Thread target={tg} thread={t} model={null} actions={actions()} events={events} />)
    expect(screen.getByText('Agent is replying…')).toBeTruthy()
    expect(screen.queryByText(/Awaiting you/)).toBeNull()
    unmount()
    render(<Thread target={tg} thread={t} model={null} actions={actions()} events={[{ ...events[0]!, answeredBy: 'm-1' }]} />)
    expect(screen.getByText('Awaiting you — reply, or resolve when done')).toBeTruthy()
  })

  it('a decide failure shows only under its own thread', async () => {
    const a = actions({ decide: vi.fn(async () => { throw new Error('already decided') }) })
    const c = change()
    render(
      <>
        <div data-testid="one"><Thread target={target} thread={thread([msg({ id: 'm-1', author: 'agent', changes: [c] })])} model={null} actions={a} /></div>
        <div data-testid="two"><Thread target={{ type: 'flow', id: 'f' }} thread={thread([], { id: 'th-2', target: { type: 'flow', id: 'f' } })} model={null} actions={a} /></div>
      </>,
    )
    fireEvent.click(screen.getByText('Accept'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('already decided'))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByTestId('two').querySelector('[role="alert"]')).toBeNull()
  })

  it('double-clicking Accept decides once', async () => {
    let finish!: () => void
    const a = actions({ decide: vi.fn(() => new Promise<void>(r => { finish = r })) })
    view(thread([msg({ id: 'm-1', author: 'agent', changes: [change()] })]), a)
    const btn = screen.getByText('Accept') as HTMLButtonElement
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(a.decide).toHaveBeenCalledTimes(1)
    expect(btn.disabled).toBe(true)
    finish()
    await waitFor(() => expect(btn.disabled).toBe(false))
  })

  it('a resolve failure shows in that thread', async () => {
    const a = actions({ resolve: vi.fn(async () => { throw new Error('locked') }) })
    view(thread([msg({ id: 'm-1', author: 'user', text: 'hi' })]), a)
    fireEvent.click(screen.getByText('Resolve'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('locked'))
  })

  it('a resolved thread holding an undecided change is not collapsed', () => {
    view(thread([msg({ id: 'm-1', author: 'agent', text: 'one more threat', changes: [change()] })], { resolved: true }))
    expect(screen.queryByText(/Resolved ·/)).toBeNull()
    expect(screen.getByText('Accept')).toBeTruthy()
  })

  it('a collapsed resolved thread still shows a pending question', () => {
    const m = { ...({ elements: [], flows: [], boundaries: [], mitigations: [] } as object), threats: [{ id: 'T1', status: 'accepted' }] } as never
    const tg: ThreadTarget = { type: 'threat', id: 'T1' }
    render(<Thread target={tg} thread={thread([msg({ id: 'm-1', author: 'user', text: 'q' })], { target: tg })} model={m} actions={actions()} />)
    expect(screen.getByText(/Resolved · 1 message/)).toBeTruthy()
    expect(screen.getByText(/Waiting for the agent/)).toBeTruthy()
  })
})
