import { findModelsRoot, loadConfig } from '../config/config.js'
import { applyDecisions } from '../proposal/apply.js'
import { listRounds } from '../review/store.js'
import { checkEvidence } from './evidence.js'
import { checkIntegrity } from './integrity.js'
import { loadModel } from './io.js'
import type { Issue } from './issues.js'

export async function validateFolder(folder: string, opts: { includeProposal?: boolean } = {}): Promise<Issue[]> {
  const loaded = await loadModel(folder)
  if (!loaded.ok) return loaded.issues
  const { model } = loaded
  const root = await findModelsRoot(folder)
  const issues = [...checkIntegrity(model), ...(await checkEvidence(model, folder, root, await loadConfig(root)))]

  if (opts.includeProposal === false) return issues
  const latest = (await listRounds(folder)).at(-1)
  if (latest && (latest.proposal || latest.proposalIssues) && !latest.decisions) {
    const prefix = (i: Issue): Issue => ({ ...i, path: `proposal.${i.path}` })
    issues.push(...(latest.proposalIssues ?? []).map(prefix))
    if (latest.proposal && latest.proposal.round !== latest.round) {
      issues.push({
        level: 'error',
        code: 'proposal-round-mismatch',
        path: 'proposal.round',
        message: `proposal.yaml says round ${latest.proposal.round} but sits in round-${String(latest.round).padStart(2, '0')}`,
      })
    }
    if (latest.proposal) {
      const decisions = latest.proposal.items.map(i => ({ item: i.id, decision: 'accept' as const }))
      const r = applyDecisions(model, latest.proposal, decisions, new Date().toISOString())
      if (!r.ok) issues.push(...r.issues.map(prefix))
    }
  }
  return issues
}
