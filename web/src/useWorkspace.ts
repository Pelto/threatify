import { useCallback, useEffect, useState } from 'react'
import type { LayoutState } from '@core/render/layoutState.js'
import { connectChanges, getState, putLayout, type AppState } from './api.js'

export type Selection = { kind: 'element' | 'flow' | 'boundary' | 'threat' | 'mitigation'; id: string } | null

export function useWorkspace() {
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    try {
      setState(await getState())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => {
    void refresh()
    return connectChanges(() => void refresh())
  }, [refresh])
  return { state, refresh, error }
}

/** Layout shown on screen: optimistic local edits on top of the server copy; persisted via PUT /api/layout. */
export function useLayout(server: LayoutState | undefined) {
  const [local, setLocal] = useState<LayoutState | undefined>()
  useEffect(() => setLocal(undefined), [server])
  const layout = local ?? server
  const update = (next: LayoutState) => {
    setLocal(next)
    void putLayout(next).catch(() => setLocal(undefined))
  }
  return {
    layout,
    nudge: (id: string, dx: number, dy: number) => layout && update({ ...layout, nudges: { ...layout.nudges, [id]: { dx, dy } } }),
    toggleGroup: (id: string) =>
      layout &&
      update({ ...layout, expanded: layout.expanded.includes(id) ? layout.expanded.filter(x => x !== id) : [...layout.expanded, id] }),
  }
}
