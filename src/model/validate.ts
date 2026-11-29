import { findModelsRoot, loadConfig } from '../config/config.js'
import { applyDecisions } from '../proposal/apply.js'
import { listRounds } from '../review/store.js'
import { checkEvidence, checkEvidenceLists } from './evidence.js'
import { checkIntegrity } from './integrity.js'
import { loadModel } from './io.js'
import type { Issue } from './issues.js'

export async function validateFolder(folder: string, opts: { includeProposal?: boolean } = {}): Promise<Issue[]> {
  const loaded = await loadModel(folder)
  if (!loaded.ok) return loaded.issues
  const { model } = loaded
  const root = await findModelsRoot(folder)
  const config = await loadConfig(root)
  const baseline = await checkEvidence(model, folder, root, config)
  const issues = [...checkIntegrity(model), ...baseline]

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
      else {
        // evidence the proposal would introduce: new issues in the resulting model, plus pushback evidence
        const key = (i: Issue) => `${i.code}\0${i.path}\0${i.message}`
        const known = new Set(baseline.map(key))
        const fresh = (await checkEvidence(r.model, folder, root, config)).filter(i => !known.has(key(i)))
        issues.push(...fresh.map(prefix))
        const pushback = latest.proposal.items
          .filter(i => i.kind === 'pushback' && i.evidence?.length)
          .map(i => ({ prefix: `items.${i.id}`, list: i.evidence! }))
        issues.push(...(await checkEvidenceLists(model, folder, root, config, pushback, false)).map(prefix))
      }
    }
  }
  return issues
}
