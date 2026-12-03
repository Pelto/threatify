// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { loadModel } from '../../src/model/io.js'
import { defaultLayoutState } from '../../src/render/layoutState.js'
import { Diagram } from '../../web/src/components/Diagram.js'
import { fitView } from '../../web/src/zoom.js'
import { StageBar } from '../../web/src/components/StageBar.js'
import { threadPins } from '../../web/src/pins.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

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
    expect(container.querySelector('.tf-overlay .pin-resolved')).toBeNull()
  })

  it('mutes resolved pins', async () => {
    const model = await example()
    const { container } = render(
      <Diagram model={model} layout={defaultLayoutState(model)} {...handlers} pins={[{ id: 'p1', x: 50, y: 60, label: '1', resolved: true }]} />,
    )
    await vi.waitFor(() => expect(container.querySelector('g[data-tf-id="orders-fn"]')).not.toBeNull())
    expect(container.querySelector('.tf-overlay [data-pin-id="p1"]')!.classList.contains('pin-resolved')).toBe(true)
  })

  it('marks pins of threads awaiting the user', async () => {
    const model = await example()
    const { container } = render(
      <Diagram model={model} layout={defaultLayoutState(model)} {...handlers} pins={[{ id: 'p1', x: 50, y: 60, label: '1', awaiting: true }, { id: 'p2', x: 80, y: 60, label: '1' }]} />,
    )
    await vi.waitFor(() => expect(container.querySelector('g[data-tf-id="orders-fn"]')).not.toBeNull())
    expect(container.querySelector('.tf-overlay [data-pin-id="p1"]')!.classList.contains('pin-awaiting')).toBe(true)
    expect(container.querySelector('.tf-overlay [data-pin-id="p2"]')!.classList.contains('pin-awaiting')).toBe(false)
  })
})

describe('threadPins', () => {
  const at = '2026-01-01T00:00:00Z'
  const canvas = (id: string, over: object) => ({ id, target: { type: 'canvas' as const, x: 1, y: 2 }, resolved: false, messages: [], ...over })
  it('flags threads the agent has answered and the user has not resolved', () => {
    const user = { id: 'm-1', author: 'user' as const, at, text: 'q', answeredBy: 'm-2' }
    const agent = { id: 'm-2', author: 'agent' as const, at, text: 'a' }
    const pins = threadPins(null, [
      canvas('th-1', { messages: [user, agent] }),
      canvas('th-2', { messages: [{ ...user, answeredBy: undefined }] }),
      canvas('th-3', { messages: [user, agent], resolved: true }),
    ])
    expect(pins.map(p => [p.id, !!p.awaiting, !!p.resolved])).toEqual([['th-1', true, false], ['th-2', false, false], ['th-3', false, true]])
  })
})

describe('Diagram zoom and pan', () => {
  const ready = async (container: HTMLElement) => {
    await vi.waitFor(() => expect(container.querySelector('g[data-tf-id="orders-fn"]')).not.toBeNull())
    const svg = container.querySelector<SVGSVGElement>('svg.tf-root')!
    return {
      svg,
      viewport: container.querySelector<HTMLElement>('.diagram')!,
      bg: container.querySelector<SVGRectElement>('rect.tf-bg')!,
      w: Number(svg.getAttribute('width')),
      h: Number(svg.getAttribute('height')),
    }
  }
  /** The current view, read back from the stage's size and transform. */
  const view = (container: HTMLElement) => {
    const stage = container.querySelector<HTMLElement>('.diagram-stage')!
    const w = Number(container.querySelector('svg.tf-root')!.getAttribute('width'))
    const m = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(stage.style.transform)!
    return { k: parseFloat(stage.style.width) / w, x: Number(m[1]), y: Number(m[2]) }
  }
  const level = () => screen.getByTitle('Zoom level').textContent
  /** Make the diagram's screen box `scale` times its natural size at (left, top), as a zoomed browser layout would. */
  const placeSvg = (svg: SVGSVGElement, left: number, top: number, sx: number, sy = sx) => {
    const w = Number(svg.getAttribute('width'))
    const h = Number(svg.getAttribute('height'))
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left, top, x: left, y: top, width: w * sx, height: h * sy, right: left + w * sx, bottom: top + h * sy, toJSON: () => ({}),
    } as DOMRect)
  }
  const sizeViewport = (el: HTMLElement, width: number, height: number) => {
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: height })
  }

  it('zooms with the buttons and resets to 100%', async () => {
    const model = await example()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} />)
    const { w } = await ready(container)
    expect(level()).toBe('100%')
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(level()).toBe('125%')
    expect(parseFloat(container.querySelector<HTMLElement>('.diagram-stage')!.style.width)).toBeCloseTo(w * 1.25)
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(level()).toBe('80%')
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(view(container)).toEqual({ k: 1, x: 16, y: 16 })
  })

  it('fits the diagram to the viewport', async () => {
    const model = await example()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} />)
    const { viewport, w, h } = await ready(container)
    sizeViewport(viewport, 300, 200)
    await userEvent.click(screen.getByRole('button', { name: 'Fit to view' }))
    const fit = fitView(w, h, 300, 200)
    expect(view(container).k).toBeCloseTo(fit.k)
    expect(view(container).x).toBeCloseTo(fit.x)
    expect(view(container).y).toBeCloseTo(fit.y)
    expect(level()).toBe(`${Math.round(fit.k * 100)}%`)
  })

  it('opens fitted to the viewport and keeps the zoom across re-layouts', async () => {
    const model = await example()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('diagram') ? 400 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('diagram') ? 300 : 0
    })
    const layout = defaultLayoutState(model)
    const onLayout = vi.fn()
    const { container, rerender } = render(<Diagram model={model} layout={layout} {...handlers} onLayout={onLayout} />)
    const { w, h } = await ready(container)
    const fit = fitView(w, h, 400, 300)
    expect(view(container).k).toBeCloseTo(fit.k)
    expect(view(container).x).toBeCloseTo(fit.x)

    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    const zoomed = view(container)
    rerender(<Diagram model={model} layout={{ ...layout, nudges: { 'orders-fn': { dx: 5, dy: 5 } } }} {...handlers} onLayout={onLayout} />)
    await vi.waitFor(() => expect(onLayout).toHaveBeenCalledTimes(2))
    expect(view(container)).toEqual(zoomed)
  })

  it('zooms around the cursor on ctrl or cmd + wheel without scrolling the page', async () => {
    const model = await example()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} />)
    const { viewport } = await ready(container)
    const before = view(container)
    const under = (v: typeof before) => ({ x: (200 - v.x) / v.k, y: (100 - v.y) / v.k })
    expect(fireEvent.wheel(viewport, { deltaY: -100, ctrlKey: true, clientX: 200, clientY: 100 })).toBe(false)
    const after = view(container)
    expect(after.k).toBeGreaterThan(1)
    expect(under(after).x).toBeCloseTo(under(before).x)
    expect(under(after).y).toBeCloseTo(under(before).y)
    fireEvent.wheel(viewport, { deltaY: 100, metaKey: true, clientX: 200, clientY: 100 })
    expect(view(container).k).toBeLessThan(after.k)
  })

  it('pans on a plain wheel or trackpad scroll', async () => {
    const model = await example()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} />)
    const { viewport } = await ready(container)
    const before = view(container)
    expect(fireEvent.wheel(viewport, { deltaX: 10, deltaY: 30 })).toBe(false)
    expect(view(container)).toEqual({ k: before.k, x: before.x - 10, y: before.y - 30 })
  })

  it('zooms on a Safari trackpad pinch', async () => {
    const model = await example()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} />)
    const { viewport } = await ready(container)
    const gesture = (type: string, scale: number) =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: 50, clientY: 50 })
    fireEvent(viewport, gesture('gesturestart', 1))
    const change = gesture('gesturechange', 2)
    fireEvent(viewport, change)
    expect(change.defaultPrevented).toBe(true)
    expect(level()).toBe('200%')
  })

  it('pans when dragging empty canvas, without placing a pin', async () => {
    const model = await example()
    const onCanvasClick = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onCanvasClick={onCanvasClick} />)
    const { bg } = await ready(container)
    const before = view(container)
    fireEvent.pointerDown(bg, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(bg, { clientX: 40, clientY: 30, pointerId: 1 })
    fireEvent.pointerMove(bg, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(bg, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.click(bg, { clientX: 60, clientY: 40 })
    expect(view(container)).toEqual({ k: before.k, x: before.x + 50, y: before.y + 30 })
    expect(onCanvasClick).not.toHaveBeenCalled()
    // the next plain click places a pin again
    fireEvent.pointerDown(bg, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(bg, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.click(bg, { clientX: 60, clientY: 40 })
    expect(onCanvasClick).toHaveBeenCalledTimes(1)
  })

  it('treats a movement under the threshold as a click that places a pin', async () => {
    const model = await example()
    const onCanvasClick = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onCanvasClick={onCanvasClick} />)
    const { bg } = await ready(container)
    const before = view(container)
    fireEvent.pointerDown(bg, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(bg, { clientX: 11, clientY: 12, pointerId: 1 })
    fireEvent.pointerUp(bg, { clientX: 11, clientY: 12, pointerId: 1 })
    fireEvent.click(bg, { clientX: 11, clientY: 12 })
    expect(view(container)).toEqual(before)
    expect(onCanvasClick).toHaveBeenCalledTimes(1)
  })

  it('pans when dragging a boundary, without selecting it', async () => {
    const model = await example()
    const onSelect = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onSelect={onSelect} />)
    await ready(container)
    const boundary = container.querySelector('g[data-tf-kind="boundary"] rect')!
    const before = view(container)
    fireEvent.pointerDown(boundary, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(boundary, { clientX: 30, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(boundary, { clientX: 30, clientY: 10, pointerId: 1 })
    fireEvent.click(boundary, { clientX: 30, clientY: 10 })
    expect(view(container).x).toBe(before.x + 20)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('does not place a pin when using the zoom controls or clicking outside the diagram', async () => {
    const model = await example()
    const onCanvasClick = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onCanvasClick={onCanvasClick} />)
    const { viewport } = await ready(container)
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await userEvent.dblClick(screen.getByRole('button', { name: 'Zoom out' }))
    fireEvent.click(viewport, { clientX: 5, clientY: 5 })
    expect(onCanvasClick).not.toHaveBeenCalled()
  })

  it('maps canvas clicks to diagram units at zoom != 1 via the bounding box fallback', async () => {
    const model = await example()
    const onCanvasClick = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onCanvasClick={onCanvasClick} />)
    const { svg, bg } = await ready(container)
    expect(typeof svg.getScreenCTM).not.toBe('function') // jsdom: exercises the fallback
    placeSvg(svg, 100, 50, 2)
    fireEvent.click(bg, { clientX: 140, clientY: 110 })
    expect(onCanvasClick).toHaveBeenLastCalledWith({ x: 20, y: 30 })
    // each axis uses its own scale
    placeSvg(svg, 100, 50, 2, 3)
    fireEvent.click(bg, { clientX: 140, clientY: 110 })
    expect(onCanvasClick).toHaveBeenLastCalledWith({ x: 20, y: 20 })
  })

  it('maps canvas clicks through getScreenCTM when the browser provides it', async () => {
    const model = await example()
    const onCanvasClick = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onCanvasClick={onCanvasClick} />)
    const { svg, bg } = await ready(container)
    Object.assign(svg, { getScreenCTM: () => ({ a: 2, d: 2, e: 100, f: 50 }) })
    fireEvent.click(bg, { clientX: 140, clientY: 110 })
    expect(onCanvasClick).toHaveBeenCalledWith({ x: 20, y: 30 })
  })

  it('nudges by diagram units, not screen pixels, when zoomed', async () => {
    const model = await example()
    const onNudge = vi.fn()
    const { container } = render(<Diagram model={model} layout={defaultLayoutState(model)} {...handlers} onNudge={onNudge} />)
    const { svg } = await ready(container)
    placeSvg(svg, 100, 50, 2)
    const g = container.querySelector('g[data-tf-id="orders-fn"]')!
    const before = view(container)
    fireEvent.pointerDown(g, { clientX: 110, clientY: 60, pointerId: 1 })
    fireEvent.pointerMove(g, { clientX: 170, clientY: 90, pointerId: 1 })
    fireEvent.pointerUp(g, { clientX: 170, clientY: 90, pointerId: 1 })
    expect(onNudge).toHaveBeenCalledWith('orders-fn', 30, 15)
    expect(view(container)).toEqual(before) // dragging an element does not pan
  })
})

describe('StageBar', () => {
  const base = { working: 0, queued: 0, listeningAt: null, gate: { threatsDone: true }, unresolved: 0, undecided: 0 }
  it('shows the status line and error banner', () => {
    render(
      <StageBar {...base} stage="threats" status="awaiting-user" issues={[{ level: 'error', code: 'x', path: 'a.b', message: 'broken ref' }]} />,
    )
    expect(screen.getByText('Waiting for you')).toBeTruthy()
    expect(screen.getByText('Threats').tagName).toBe('B')
    expect(screen.getByRole('alert').textContent).toContain('broken ref')
  })
  it.each([
    ['drafting', 0, 'Agent is drafting the model…'],
    ['agent-working', 1, 'Agent is working on 1 item…'],
    ['agent-working', 3, 'Agent is working on 3 items…'],
  ] as const)('status %s with %i queued', (status, working, text) => {
    render(<StageBar {...base} stage="model" status={status} working={working} queued={working} listeningAt={new Date().toISOString()} />)
    expect(screen.getByText(text)).toBeTruthy()
  })
})
