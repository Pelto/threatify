import { useCallback, useEffect, useRef, useState } from 'react'
import type { LayoutState } from '@core/render/layoutState.js'
import { connectChanges, getState, putLayout, type AppState } from './api.js'

export type Selection = { kind: 'element' | 'flow' | 'boundary' | 'threat' | 'mitigation'; id: string } | null

export function useWorkspace() {
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const mounted = useRef(true)
  const refresh = useCallback(async () => {
    const mine = ++seq.current
    try {
      const next = await getState()
      if (!mounted.current || mine !== seq.current) return // unmounted or superseded by a newer request
      setState(next)
      setError(null)
    } catch (e) {
      if (!mounted.current || mine !== seq.current) return
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => {
    mounted.current = true
    void refresh()
    const off = connectChanges(() => void refresh())
    return () => {
      mounted.current = false
      off()
    }
  }, [refresh])
  return { state, refresh, error }
}

/** Layout shown on screen: optimistic local edits on top of the server copy; persisted via PUT /api/layout. */
export function useLayout(server: LayoutState | undefined) {
  const [local, setLocal] = useState<LayoutState | undefined>()
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setLocal(undefined), [server])
  const layout = local ?? server
  const update = (next: LayoutState) => {
    setLocal(next)
    setError(null)
    putLayout(next).catch(e => {
      setLocal(undefined)
      setError(`Could not save layout: ${e instanceof Error ? e.message : String(e)}`)
    })
  }
  return {
    layout,
    error,
    nudge: (id: string, dx: number, dy: number) => layout && update({ ...layout, nudges: { ...layout.nudges, [id]: { dx, dy } } }),
    toggleGroup: (id: string) =>
      layout &&
      update({ ...layout, expanded: layout.expanded.includes(id) ? layout.expanded.filter(x => x !== id) : [...layout.expanded, id] }),
  }
}
