import { useEffect, useState } from 'react'
import type { Stage, Triage } from '@core/review/store.js'
import type { Model } from '@core/model/schema.js'
import type { useComments } from './useComments.js'
import type { Selection } from './useWorkspace.js'

/** Which stage tab is shown, the pending triage, and submitting both together with the pending comments. */
export function useStageView(stage: Stage | undefined, comments: ReturnType<typeof useComments>, setSelection: (s: Selection) => void) {
  const [view, setView] = useState<Stage>('model')
  const [triage, setTriage] = useState<Triage[]>([])
  useEffect(() => { if (stage) setView(stage) }, [stage])

  const onTriage = (t: Triage) => setTriage(cur => [...cur.filter(x => x.threat !== t.threat), t])
  const submit = async (body: { type: 'comments' | 'stage-change'; toStage?: Stage }) => {
    if (await comments.send({ ...body, triage })) setTriage([])
  }
  const selectThreat = (id: string, switchView = false) => {
    setSelection({ kind: 'threat', id })
    if (switchView) setView('threats')
  }
  return { view, setView, triage, onTriage, submit, selectThreat }
}

/** Diagram elements a selected threat points at, as the renderer's `changed` highlight. */
export const threatHighlight = (model: Model | null, selection: Selection) => {
  const t = selection?.kind === 'threat' ? model?.threats.find(x => x.id === selection.id) : undefined
  return t ? { added: [], changed: t.targets, removed: [] } : undefined
}
