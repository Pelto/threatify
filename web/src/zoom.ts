/**
 * Diagram viewport maths. A view places the diagram inside the viewport:
 * viewport pixel = (x, y) + k * diagram user unit.
 */
export type View = { k: number; x: number; y: number }

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 4
/** Factor for one press of the zoom buttons. */
export const ZOOM_STEP = 1.25
/** Gap kept around the diagram when fitting, in viewport pixels. */
export const FIT_PADDING = 16

export const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))

/** 100% zoom, top-left aligned. */
export const resetView = (): View => ({ k: 1, x: FIT_PADDING, y: FIT_PADDING })

/** Scale a w x h diagram to fit a vw x vh viewport, centred. Falls back to resetView when either size is unknown. */
export function fitView(w: number, h: number, vw: number, vh: number): View {
  if (!(w > 0 && h > 0 && vw > 0 && vh > 0)) return resetView()
  const k = clampZoom(Math.min((vw - 2 * FIT_PADDING) / w, (vh - 2 * FIT_PADDING) / h))
  return { k, x: (vw - w * k) / 2, y: (vh - h * k) / 2 }
}

/** Zoom to scale k, keeping the diagram point under viewport pixel (px, py) fixed. */
export function zoomAt(v: View, k: number, px: number, py: number): View {
  const next = clampZoom(k)
  const r = next / v.k
  return { k: next, x: px - (px - v.x) * r, y: py - (py - v.y) * r }
}

export const panBy = (v: View, dx: number, dy: number): View => ({ ...v, x: v.x + dx, y: v.y + dy })

/** Diagram pixels that must stay inside the viewport, so a pan or zoom can never lose the diagram entirely. */
export const KEEP_VISIBLE = 48

/** Limit the translation so at least KEEP_VISIBLE pixels of a w x h diagram stay in a vw x vh viewport. */
export function constrain(v: View, w: number, h: number, vw: number, vh: number): View {
  if (!(w > 0 && h > 0 && vw > 0 && vh > 0)) return v
  const clamp = (t: number, size: number, view: number) => {
    const keep = Math.min(KEEP_VISIBLE, size, view)
    return Math.min(view - keep, Math.max(keep - size, t))
  }
  return { k: v.k, x: clamp(v.x, w * v.k, vw), y: clamp(v.y, h * v.k, vh) }
}

/** Wheel deltas in pixels, whatever deltaMode the browser reports (0 pixels, 1 lines, 2 pages). */
export function wheelPixels(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>, page: number): { dx: number; dy: number } {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page : 1
  // Shift + wheel scrolls sideways on a mouse with only a vertical wheel.
  if (e.shiftKey && e.deltaX === 0) return { dx: e.deltaY * unit, dy: 0 }
  return { dx: e.deltaX * unit, dy: e.deltaY * unit }
}

/**
 * Zoom factor for a ctrl/cmd + wheel event. Trackpad pinches arrive as many small ctrl + wheel deltas, a mouse
 * wheel as a few large ones; capping each delta keeps a wheel notch close to one button step while pinches stay smooth.
 */
export const wheelZoomFactor = (dy: number) => Math.exp(-Math.max(-25, Math.min(25, dy)) * 0.01)
