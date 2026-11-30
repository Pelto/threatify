import { useEffect, useState } from 'react'
import type { Model } from '@core/model/schema.js'
import type { Stage } from '@core/review/threads.js'
import type { Selection } from './useWorkspace.js'

/** Which stage tab is shown (it follows the server's stage when that changes) and threat selection. */
export function useStageView(stage: Stage | undefined, setSelection: (s: Selection) => void) {
  const [view, setView] = useState<Stage>('model')
  useEffect(() => { if (stage) setView(stage) }, [stage])
  const selectThreat = (id: string, switchView = false) => {
    setSelection({ kind: 'threat', id })
    if (switchView) setView('threats')
  }
  return { view, setView, selectThreat }
}

/** Diagram elements a selected threat points at, as the renderer's `changed` highlight. */
export const threatHighlight = (model: Model | null, selection: Selection) => {
  const t = selection?.kind === 'threat' ? model?.threats.find(x => x.id === selection.id) : undefined
  return t ? { added: [], changed: t.targets, removed: [] } : undefined
}
