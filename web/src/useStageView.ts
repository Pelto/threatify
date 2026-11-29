import { useCallback, useEffect, useState } from 'react'
import type { Stage, Triage } from '@core/review/store.js'
import type { Model } from '@core/model/schema.js'
import { draftKey, type useComments } from './useComments.js'
import type { Selection } from './useWorkspace.js'

const read = (key: string): Triage[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(v) ? (v as Triage[]) : []
  } catch {
    return []
  }
}

/** Which stage tab is shown, the pending triage (persisted like the comment draft), and submitting both. */
export function useStageView(
  stage: Stage | undefined,
  comments: Pick<ReturnType<typeof useComments>, 'send'>,
  setSelection: (s: Selection) => void,
  live: Model | null,
  round: number | undefined,
) {
  const key = `${draftKey(live, round)}:triage`
  const [view, setView] = useState<Stage>('model')
  const [triage, setTriage] = useState<Triage[]>(() => read(key))
  useEffect(() => { if (stage) setView(stage) }, [stage])
  useEffect(() => { setTriage(read(key)) }, [key])

  const save = useCallback((next: Triage[]) => {
    setTriage(next)
    try { next.length ? localStorage.setItem(key, JSON.stringify(next)) : localStorage.removeItem(key) } catch { /* best effort */ }
  }, [key])
  const known = (list: Triage[]) => (live ? list.filter(t => live.threats.some(x => x.id === t.threat)) : list)

  // drop triage for threats that no longer exist in the live model
  useEffect(() => {
    const kept = known(triage)
    if (kept.length !== triage.length) save(kept)
  }, [live, triage]) // eslint-disable-line react-hooks/exhaustive-deps

  const valid = known(triage)
  const onTriage = (t: Triage) => save([...valid.filter(x => x.threat !== t.threat), t])
  const onClear = (id: string) => save(valid.filter(x => x.threat !== id))
  const submit = async (body: { type: 'comments' | 'stage-change'; toStage?: Stage }) => {
    if (await comments.send({ ...body, triage: valid })) save([])
  }
  const selectThreat = (id: string, switchView = false) => {
    setSelection({ kind: 'threat', id })
    if (switchView) setView('threats')
  }
  return { view, setView, triage: valid, onTriage, onClear, submit, selectThreat }
}

/** Diagram elements a selected threat points at, as the renderer's `changed` highlight. */
export const threatHighlight = (model: Model | null, selection: Selection) => {
  const t = selection?.kind === 'threat' ? model?.threats.find(x => x.id === selection.id) : undefined
  return t ? { added: [], changed: t.targets, removed: [] } : undefined
}
