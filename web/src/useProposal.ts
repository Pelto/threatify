import { useEffect, useMemo, useState } from 'react'
import type { Issue } from '@core/model/issues.js'
import type { Model } from '@core/model/schema.js'
import type { Decision } from '@core/proposal/schema.js'
import type { RoundInfo, Status } from '@core/review/store.js'
import { ApiError, decide } from './api.js'
import { previewOf } from './proposalPreview.js'

/** The open proposal (latest round with a proposal and no decisions) plus the tentative-decision preview. */
export function useProposal(model: Model | null, rounds: RoundInfo[], status: Status) {
  const open = status === 'awaiting-decisions' ? [...rounds].reverse().find(r => (r.proposal || r.proposalIssues) && !r.decisions) : undefined
  const [tentative, setTentative] = useState<Decision[]>([])
  const [issues, setIssues] = useState<Issue[]>([])
  const [error, setError] = useState<string | null>(null)
  const openRound = open?.round
  useEffect(() => { setTentative([]); setIssues([]); setError(null) }, [openRound])
  const preview = useMemo(() => (model && open?.proposal ? previewOf(model, open.proposal, tentative) : null), [model, open?.proposal, tentative])
  const submitDecisions = async (decisions: Decision[]) => {
    if (!open) return
    setError(null); setIssues([])
    try {
      await decide({ round: open.round, decisions })
      setTentative([])
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 422)) setIssues(e.issues)
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return { open, setTentative, preview, issues, error, submitDecisions }
}
