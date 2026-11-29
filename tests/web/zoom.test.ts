import { describe, expect, it } from 'vitest'
import { FIT_PADDING, KEEP_VISIBLE, MAX_ZOOM, MIN_ZOOM, constrain, fitView, panBy, resetView, wheelPixels, wheelZoomFactor, zoomAt } from '../../web/src/zoom.js'

describe('zoom maths', () => {
  it('fits a wide diagram to the viewport width, centred vertically', () => {
    const v = fitView(1000, 200, 532, 532)
    expect(v.k).toBeCloseTo((532 - 2 * FIT_PADDING) / 1000)
    expect(v.x).toBeCloseTo(FIT_PADDING)
    expect(v.y).toBeCloseTo((532 - 200 * v.k) / 2)
  })

  it('fits a tall diagram to the viewport height', () => {
    const v = fitView(100, 2000, 800, 432)
    expect(v.k).toBeCloseTo(400 / 2000)
    expect(v.y).toBeCloseTo(FIT_PADDING)
  })

  it('clamps fit to the zoom range and falls back to reset without a size', () => {
    expect(fitView(10, 10, 4000, 4000).k).toBe(MAX_ZOOM)
    expect(fitView(100000, 100000, 400, 400).k).toBe(MIN_ZOOM)
    expect(fitView(100, 100, 0, 0)).toEqual(resetView())
    expect(resetView().k).toBe(1)
  })

  it('zooms around a fixed point', () => {
    const v = { k: 1, x: 10, y: 20 }
    const z = zoomAt(v, 2, 110, 70)
    expect(z.k).toBe(2)
    // diagram point (100, 50) was under (110, 70) and still is
    expect(z.x + 100 * z.k).toBeCloseTo(110)
    expect(z.y + 50 * z.k).toBeCloseTo(70)
  })

  it('clamps zoomAt and keeps the point fixed at the clamp', () => {
    const z = zoomAt({ k: 3, x: 0, y: 0 }, 100, 300, 300)
    expect(z.k).toBe(MAX_ZOOM)
    expect(z.x + 100 * z.k).toBeCloseTo(300)
    expect(zoomAt({ k: 0.2, x: 0, y: 0 }, 0.001, 0, 0).k).toBe(MIN_ZOOM)
  })

  it('pans', () => {
    expect(panBy({ k: 2, x: 1, y: 2 }, 5, -7)).toEqual({ k: 2, x: 6, y: -5 })
  })

  it('keeps part of the diagram in the viewport', () => {
    // 200 x 100 diagram at 2x in a 400 x 300 viewport
    expect(constrain({ k: 2, x: -10000, y: 10000 }, 200, 100, 400, 300)).toEqual({ k: 2, x: KEEP_VISIBLE - 400, y: 300 - KEEP_VISIBLE })
    expect(constrain({ k: 2, x: 5, y: -5 }, 200, 100, 400, 300)).toEqual({ k: 2, x: 5, y: -5 })
    // unknown sizes leave the view alone
    expect(constrain({ k: 1, x: -9999, y: 0 }, 200, 100, 0, 0)).toEqual({ k: 1, x: -9999, y: 0 })
  })

  it('normalises wheel deltas', () => {
    expect(wheelPixels({ deltaX: 1, deltaY: 2, deltaMode: 0, shiftKey: false }, 500)).toEqual({ dx: 1, dy: 2 })
    expect(wheelPixels({ deltaX: 0, deltaY: 3, deltaMode: 1, shiftKey: false }, 500)).toEqual({ dx: 0, dy: 48 })
    expect(wheelPixels({ deltaX: 0, deltaY: 1, deltaMode: 2, shiftKey: false }, 500)).toEqual({ dx: 0, dy: 500 })
    expect(wheelPixels({ deltaX: 0, deltaY: 40, deltaMode: 0, shiftKey: true }, 500)).toEqual({ dx: 40, dy: 0 })
  })

  it('zooms in on a negative wheel delta, capped per event', () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1)
    expect(wheelZoomFactor(100)).toBeLessThan(1)
    expect(wheelZoomFactor(-1000)).toBe(wheelZoomFactor(-100))
    expect(wheelZoomFactor(0)).toBe(1)
  })
})
