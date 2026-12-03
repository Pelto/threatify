import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { Model } from '@core/model/schema.js'
import { buildVisibleGraph } from '@core/render/graph.js'
import { layoutDiagram, type PositionedDiagram, type Point } from '@core/render/layout.js'
import type { LayoutState } from '@core/render/layoutState.js'
import { renderSvg, type Badge, type RenderOpts } from '@core/render/svg.js'
import type { Selection } from '../useWorkspace.js'
import {
  MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, constrain, fitView, panBy, resetView, wheelPixels, wheelZoomFactor, zoomAt, type View,
} from '../zoom.js'

export type Pin = { id: string; x: number; y: number; label: string; /** drawn muted */ resolved?: boolean; /** the agent answered; drawn in the accent colour */ awaiting?: boolean }

export type DiagramProps = {
  model: Model
  layout: LayoutState
  badges?: Badge[]
  highlight?: RenderOpts['highlight']
  selected?: string
  pins?: Pin[]
  /** Called whenever a new layout has been computed, so callers can position pins. */
  onLayout?: (d: PositionedDiagram) => void
  onSelect: (sel: Selection) => void
  onCanvasClick: (pt: Point) => void
  /** Receives the new absolute nudge for the element (existing nudge plus the drag distance). */
  onNudge: (id: string, dx: number, dy: number) => void
  onToggleGroup: (id: string) => void
  /** Re-fit after every new layout (while the agent is still adding to the model), until the user zooms or pans. */
  follow?: boolean
}

/** Pointer travel (client pixels for panning, diagram units for nudging) before a press counts as a drag, not a click. */
const DRAG_THRESHOLD = 3

/**
 * Convert client pixels to SVG user units. Uses getScreenCTM, which accounts for the zoom; falls back to
 * bounding-box scaling where it is missing (jsdom).
 */
function clientToSvg(svg: SVGSVGElement | null, x: number, y: number): Point {
  if (!svg) return { x, y }
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null
  if (ctm && ctm.a !== 0 && ctm.d !== 0) return { x: (x - ctm.e) / ctm.a, y: (y - ctm.f) / ctm.d }
  const rect = svg.getBoundingClientRect()
  const w = Number(svg.getAttribute('width')) || 0
  const h = Number(svg.getAttribute('height')) || 0
  const kx = rect.width > 0 && w > 0 ? w / rect.width : 1
  const ky = rect.height > 0 && h > 0 ? h / rect.height : kx
  return { x: (x - rect.left) * kx, y: (y - rect.top) * ky }
}

const target = (e: { target: EventTarget | null }) =>
  (e.target as Element | null)?.closest?.('[data-tf-kind]') as SVGGElement | null

/** Safari's trackpad pinch: non-standard gesture events carrying the pinch scale. */
type GestureEvent = Event & { scale: number; clientX: number; clientY: number }

export function Diagram(props: DiagramProps) {
  const { model, layout, badges, highlight, selected, pins = [] } = props
  const [diagram, setDiagram] = useState<PositionedDiagram | null>(null)
  const [view, setViewState] = useState<View>(resetView)
  const [panning, setPanning] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)
  const fitted = useRef(false)
  /** The user zoomed or panned since the last fit; stops `follow` from re-fitting under them. */
  const moved = useRef(false)
  const size = useRef({ w: 0, h: 0 })
  const viewRef = useRef(view)

  const w = diagram ? Math.ceil(diagram.width) : 0
  const h = diagram ? Math.ceil(diagram.height) : 0
  size.current = { w, h }

  /** Apply a view change, keeping part of the diagram on screen. */
  const setView = (next: (v: View) => View, byUser = true) => {
    if (byUser) moved.current = true
    setViewState(v => {
      const el = viewport.current
      const r = constrain(next(v), size.current.w, size.current.h, el?.clientWidth ?? 0, el?.clientHeight ?? 0)
      viewRef.current = r
      return r
    })
  }
  /** Viewport-relative position of a client point. */
  const local = (x: number, y: number) => {
    const r = viewport.current?.getBoundingClientRect()
    return { x: x - (r?.left ?? 0), y: y - (r?.top ?? 0) }
  }
  const fit = () => {
    moved.current = false
    setView(() => fitView(size.current.w, size.current.h, viewport.current?.clientWidth ?? 0, viewport.current?.clientHeight ?? 0), false)
  }
  const zoomBy = (f: number) => {
    const el = viewport.current
    setView(v => zoomAt(v, v.k * f, (el?.clientWidth ?? 0) / 2, (el?.clientHeight ?? 0) / 2))
  }

  useEffect(() => {
    let live = true
    void layoutDiagram(buildVisibleGraph(model, layout), layout).then(d => {
      if (!live) return
      setDiagram(d)
      props.onLayout?.(d)
    })
    return () => { live = false }
  }, [model, layout])

  // Open fitted to the viewport. Later layouts (edits, nudges, collapsing) keep the user's zoom and pan,
  // except while following a growing draft.
  useLayoutEffect(() => {
    if (!diagram || (fitted.current && !(props.follow && !moved.current))) return
    fitted.current = true
    fit()
  }, [diagram])

  // Wheel and gesture listeners must be non-passive to stop the browser scrolling or zooming the whole page.
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { dx, dy } = wheelPixels(e, el.clientHeight)
      if (e.ctrlKey || e.metaKey) {
        const p = local(e.clientX, e.clientY)
        setView(v => zoomAt(v, v.k * wheelZoomFactor(dy), p.x, p.y))
      } else setView(v => panBy(v, -dx, -dy))
    }
    let base = 1
    const onGestureStart = (e: Event) => { e.preventDefault(); base = viewRef.current.k }
    const onGestureChange = (e: Event) => {
      e.preventDefault()
      const g = e as GestureEvent
      const p = local(g.clientX, g.clientY)
      setView(v => zoomAt(v, base * g.scale, p.x, p.y))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', onGestureStart)
    el.addEventListener('gesturechange', onGestureChange)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', onGestureStart)
      el.removeEventListener('gesturechange', onGestureChange)
    }
  }, [])

  // The markup comes from our own renderer, which escapes every model string, so injecting it is safe.
  const markup = useMemo(
    () => (diagram ? renderSvg(diagram, { badges, highlight, selected }) : ''),
    [diagram, badges, highlight, selected],
  )
  const svgEl = () => host.current?.querySelector<SVGSVGElement>('svg.tf-root') ?? null

  const onClick = (e: MouseEvent) => {
    if (suppressClick.current) { suppressClick.current = false; return }
    const g = target(e)
    if (!g) {
      // Only clicks on the diagram itself place a canvas pin, not the empty viewport around it.
      if (host.current?.contains(e.target as Node)) props.onCanvasClick(clientToSvg(svgEl(), e.clientX, e.clientY))
      return
    }
    const kind = g.dataset.tfKind
    if (kind === 'element' || kind === 'flow' || kind === 'boundary') props.onSelect({ kind, id: g.dataset.tfId! })
  }

  const onDoubleClick = (e: MouseEvent) => {
    const g = target(e)
    if (g?.dataset.tfKind !== 'element') return
    const id = g.dataset.tfId!
    const node = diagram?.nodes.find(n => n.id === id)
    const parent = model.elements.find(x => x.id === id)?.parent
    if (node?.collapsed) props.onToggleGroup(id)
    else if (parent) props.onToggleGroup(parent)
  }

  /** Track one press on window until release; `move` returns whether the press has become a drag. */
  const track = (move: (ev: PointerEvent) => boolean, end: (dragged: boolean, cancelled: boolean) => void) => {
    let dragged = false
    const onMove = (ev: PointerEvent) => { dragged = move(ev) || dragged }
    const finish = (cancelled: boolean) => () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      if (dragged) suppressClick.current = true // the click that follows a drag is not a select or a pin
      end(dragged, cancelled)
    }
    const up = finish(false)
    const cancel = finish(true)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' && !e.isPrimary) return // a second finger: no multi-touch gestures yet
    suppressClick.current = false
    if (e.button !== 0) return
    const g = target(e)
    if (g?.dataset.tfKind === 'element') return nudge(g, e)
    // Anything else (background, boundary, flow, empty viewport) pans once dragged past the threshold.
    const sx = e.clientX
    const sy = e.clientY
    let last: { x: number; y: number } | null = null
    track(
      ev => {
        if (!last && Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_THRESHOLD) return false
        if (!last) { last = { x: sx, y: sy }; setPanning(true) }
        const dx = ev.clientX - last.x
        const dy = ev.clientY - last.y
        last = { x: ev.clientX, y: ev.clientY }
        setView(v => panBy(v, dx, dy))
        return true
      },
      () => setPanning(false),
    )
  }

  const nudge = (g: SVGGElement, e: React.PointerEvent) => {
    const id = g.dataset.tfId!
    const start = clientToSvg(svgEl(), e.clientX, e.clientY)
    const base = layout.nudges[id] ?? { dx: 0, dy: 0 }
    let delta: Point | null = null
    track(
      ev => {
        const p = clientToSvg(svgEl(), ev.clientX, ev.clientY)
        const d = { x: p.x - start.x, y: p.y - start.y }
        if (!delta && Math.hypot(d.x, d.y) < DRAG_THRESHOLD) return false
        delta = d
        g.setAttribute('transform', `translate(${d.x} ${d.y})`)
        return true
      },
      (dragged, cancelled) => {
        if (!dragged || !delta) return // a plain click: handled by onClick as a select
        if (cancelled) return g.removeAttribute('transform')
        props.onNudge(id, base.dx + delta.x, base.dy + delta.y)
      },
    )
  }

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  return (
    <div
      className={`diagram${panning ? ' panning' : ''}`}
      ref={viewport}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
    >
      {!diagram && <p className="muted loading">Laying out diagram…</p>}
      <div
        className="diagram-stage"
        ref={host}
        style={{ width: w * view.k, height: h * view.k, transform: `translate(${view.x}px, ${view.y}px)` }}
      >
        <div className="diagram-svg" dangerouslySetInnerHTML={{ __html: markup }} />
        {diagram && (
          <svg className="tf-overlay" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
            {pins.map(p => (
              <g key={p.id} data-pin-id={p.id} className={p.resolved ? 'pin pin-resolved' : p.awaiting ? 'pin pin-awaiting' : 'pin'}>
                <circle cx={p.x} cy={p.y} r={10} />
                <text x={p.x} y={p.y + 4} textAnchor="middle">{p.label}</text>
              </g>
            ))}
          </svg>
        )}
      </div>
      {diagram && (
        <div className="diagram-zoom" role="toolbar" aria-label="Diagram zoom" onClick={stop} onDoubleClick={stop} onPointerDown={stop}>
          <button type="button" aria-label="Zoom out" title="Zoom out (Ctrl/⌘ + wheel)" disabled={view.k <= MIN_ZOOM} onClick={() => zoomBy(1 / ZOOM_STEP)}>−</button>
          <span className="zoom-level" title="Zoom level">{Math.round(view.k * 100)}%</span>
          <button type="button" aria-label="Zoom in" title="Zoom in (Ctrl/⌘ + wheel)" disabled={view.k >= MAX_ZOOM} onClick={() => zoomBy(ZOOM_STEP)}>+</button>
          <button type="button" title="Fit the diagram to the view" onClick={fit}>Fit to view</button>
          <button type="button" title="Show at 100%" onClick={() => setView(resetView)}>Reset</button>
        </div>
      )}
    </div>
  )
}
