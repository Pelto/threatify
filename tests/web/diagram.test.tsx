// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { loadModel } from '../../src/model/io.js'
import { defaultLayoutState } from '../../src/render/layoutState.js'
import { Diagram } from '../../web/src/components/Diagram.js'
import { StageBar } from '../../web/src/components/StageBar.js'

afterEach(cleanup)

async function example() {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  return r.model
}

const noop = () => {}
const handlers = { onSelect: noop, onCanvasClick: noop, onNudge: noop, onToggleGroup: noop }

describe('Diagram', () => {
  it('selects an element on click', async () => {
    const model = await example()
    const onSelect = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onSelect={onSelect} />)
    const g = await vi.waitFor(() => {
      const el = container.querySelector('g[data-tf-id="orders-fn"]')
      expect(el).not.toBeNull()
      return el!
    })
    await userEvent.click(g)
    expect(onSelect).toHaveBeenCalledWith({ kind: 'element', id: 'orders-fn' })
  })

  it('treats a drag as a nudge, not a select', async () => {
    const model = await example()
    const onSelect = vi.fn()
    const onNudge = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onSelect={onSelect} onNudge={onNudge} />)
    const g = await vi.waitFor(() => {
      const el = container.querySelector('g[data-tf-id="orders-fn"]')
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.pointerDown(g, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(g, { clientX: 40, clientY: 25, pointerId: 1 })
    fireEvent.pointerUp(g, { clientX: 40, clientY: 25, pointerId: 1 })
    expect(onNudge).toHaveBeenCalledWith('orders-fn', 30, 15)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('ignores non-primary buttons for dragging', async () => {
    const model = await example()
    const onNudge = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onNudge={onNudge} />)
    const g = await vi.waitFor(() => {
      const el = container.querySelector('g[data-tf-id="orders-fn"]')
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.pointerDown(g, { clientX: 10, clientY: 10, pointerId: 1, button: 2 })
    fireEvent.pointerMove(g, { clientX: 40, clientY: 25, pointerId: 1 })
    fireEvent.pointerUp(g, { clientX: 40, clientY: 25, pointerId: 1 })
    expect(onNudge).not.toHaveBeenCalled()
  })

  it('renders pins in the overlay', async () => {
    const model = await example()
    const { container } = render(
      <Diagram model={model} layout={defaultLayoutState(model)} {...handlers} pins={[{ id: 'p1', x: 50, y: 60, label: '1' }]} />,
    )
    await vi.waitFor(() => expect(container.querySelector('g[data-tf-id="orders-fn"]')).not.toBeNull())
    expect(container.querySelector('.tf-overlay [data-pin-id="p1"]')).not.toBeNull()
  })
})

describe('StageBar', () => {
  it('shows the status line and error banner', () => {
    render(
      <StageBar stage="threats" status="awaiting-user" issues={[{ level: 'error', code: 'x', path: 'a.b', message: 'broken ref' }]} />,
    )
    expect(screen.getByText('Waiting for you')).toBeTruthy()
    expect(screen.getByText('Threats').tagName).toBe('B')
    expect(screen.getByRole('alert').textContent).toContain('broken ref')
  })
  it.each([
    ['drafting', 'Agent is drafting the model…'],
    ['agent-working', 'Agent is working on your comments…'],
    ['awaiting-decisions', 'Proposal ready — review it'],
  ] as const)('status %s', (status, text) => {
    render(<StageBar stage="model" status={status} />)
    expect(screen.getByText(text)).toBeTruthy()
  })
})
