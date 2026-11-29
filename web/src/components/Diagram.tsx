import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { Model } from '@core/model/schema.js'
import { buildVisibleGraph } from '@core/render/graph.js'
import { layoutDiagram, type PositionedDiagram, type Point } from '@core/render/layout.js'
import type { LayoutState } from '@core/render/layoutState.js'
import { renderSvg, type Badge, type RenderOpts } from '@core/render/svg.js'
import type { Selection } from '../useWorkspace.js'

export type Pin = { id: string; x: number; y: number; label: string }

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
}

const DRAG_THRESHOLD = 3

/** Convert client pixels to SVG user units. Falls back to bounding-box scaling where getScreenCTM is missing (jsdom). */
function clientToSvg(svg: SVGSVGElement | null, x: number, y: number): Point {
  if (!svg) return { x, y }
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null
  if (ctm && ctm.a !== 0 && ctm.d !== 0) return { x: (x - ctm.e) / ctm.a, y: (y - ctm.f) / ctm.d }
  const rect = svg.getBoundingClientRect()
  const w = Number(svg.getAttribute('width')) || 0
  const k = rect.width > 0 && w > 0 ? w / rect.width : 1
  return { x: (x - rect.left) * k, y: (y - rect.top) * k }
}

const target = (e: { target: EventTarget | null }) =>
  (e.target as Element | null)?.closest?.('[data-tf-kind]') as SVGGElement | null

export function Diagram(props: DiagramProps) {
  const { model, layout, badges, highlight, selected, pins = [] } = props
  const [diagram, setDiagram] = useState<PositionedDiagram | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)

  useEffect(() => {
    let live = true
    void layoutDiagram(buildVisibleGraph(model, layout), layout).then(d => {
      if (!live) return
      setDiagram(d)
      props.onLayout?.(d)
    })
    return () => { live = false }
  }, [model, layout])

  // The markup comes from our own renderer, which escapes every model string, so injecting it is safe.
  const markup = useMemo(
    () => (diagram ? renderSvg(diagram, { badges, highlight, selected }) : ''),
    [diagram, badges, highlight, selected],
  )
  const svgEl = () => host.current?.querySelector<SVGSVGElement>('svg.tf-root') ?? null

  const onClick = (e: MouseEvent) => {
    if (suppressClick.current) { suppressClick.current = false; return }
    const g = target(e)
    if (!g) return props.onCanvasClick(clientToSvg(svgEl(), e.clientX, e.clientY))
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

  const onPointerDown = (e: React.PointerEvent) => {
    suppressClick.current = false
    if (e.button !== 0) return
    const g = target(e)
    if (!g || g.dataset.tfKind !== 'element') return
    const id = g.dataset.tfId!
    const start = clientToSvg(svgEl(), e.clientX, e.clientY)
    const base = layout.nudges[id] ?? { dx: 0, dy: 0 }
    let delta: Point | null = null
    const move = (ev: PointerEvent) => {
      const p = clientToSvg(svgEl(), ev.clientX, ev.clientY)
      const d = { x: p.x - start.x, y: p.y - start.y }
      if (!delta && Math.hypot(d.x, d.y) < DRAG_THRESHOLD) return
      delta = d
      g.setAttribute('transform', `translate(${d.x} ${d.y})`)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (!delta) return // a plain click: handled by onClick as a select
      suppressClick.current = true
      props.onNudge(id, base.dx + delta.x, base.dy + delta.y)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const w = diagram ? Math.ceil(diagram.width) : 0
  const h = diagram ? Math.ceil(diagram.height) : 0
  return (
    <div className="diagram" ref={host} onClick={onClick} onDoubleClick={onDoubleClick} onPointerDown={onPointerDown}>
      {!diagram && <p className="muted loading">Laying out diagram…</p>}
      <div className="diagram-svg" dangerouslySetInnerHTML={{ __html: markup }} />
      {diagram && (
        <svg className="tf-overlay" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
          {pins.map(p => (
            <g key={p.id} data-pin-id={p.id} className="pin">
              <circle cx={p.x} cy={p.y} r={10} />
              <text x={p.x} y={p.y + 4} textAnchor="middle">{p.label}</text>
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}
