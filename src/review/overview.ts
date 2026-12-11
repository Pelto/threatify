import { loadModel } from '../model/io.js'
import type { Issue } from '../model/issues.js'
import { validateFolder } from '../model/validate.js'
import { isDrafting, readDraft } from './store.js'
import { isUndecided, threadInModel, threadStatus, threatsBlockers } from './threadModel.js'
import { currentStage, readThreads, reviewStatus, type Stage, type ThreadTarget } from './threads.js'

/** A thread target as the CLI accepts it back: `element:orders-fn`, `stage:threats`, `canvas near orders-fn`. */
export function targetLabel(t: ThreadTarget): string {
  if (t.type === 'stage') return `stage:${t.stage}`
  if (t.type === 'canvas') return t.anchor ? `canvas near ${t.anchor.id}` : `canvas (${t.x}, ${t.y})`
  return `${t.type}:${t.id}`
}

const NEXT: Partial<Record<Stage, Stage>> = { model: 'threats', threats: 'mitigations', mitigations: 'done' }

/**
 * Everything the user can see and decide on the page, as plain data, so the whole review can also be run from the
 * terminal: threats and their triage, mitigations, every undecided proposal wherever it was posted, threads that
 * wait for the user, and what still stands in the way of the next stage.
 */
export async function overview(folder: string) {
  const loaded = await loadModel(folder)
  const model = loaded.ok ? loaded.model : null
  const f = await readThreads(folder)
  const draft = await readDraft(folder)
  const stage = currentStage(f)
  const current = reviewStatus(f, { drafting: isDrafting(draft), modelExists: loaded.ok || !loaded.issues.some(i => i.code === 'model-missing') })
  const errors: Issue[] = (await validateFolder(folder)).filter(i => i.level === 'error')

  const undecided = f.threads.flatMap(t =>
    t.messages.flatMap(m =>
      (m.changes ?? []).filter(isUndecided).map(c => ({
        change: c.id,
        thread: t.id,
        target: targetLabel(t.target),
        kind: c.kind,
        reason: c.reason,
        ops: c.ops.map(o => (o.op === 'add' ? `add ${o.entity} ${String((o.value as { id?: unknown } | null)?.id ?? '')}`.trim() : o.op === 'remove' ? `remove ${o.entity} ${o.id}` : `update ${o.entity === 'scope' ? 'scope' : `${o.entity} ${o.id}`}: ${Object.keys(o.set).join(', ')}`)),
        ...(c.kind === 'pushback' && c.message ? { message: c.message } : {}),
      })),
    ),
  )
  const threads = f.threads
    .filter(t => !model || threadInModel(model, t.target))
    .map(t => ({ thread: t.id, target: targetLabel(t.target), status: threadStatus(t, model, f.events), messages: t.messages.length }))
    .filter(t => t.status !== 'resolved' && t.messages > 0)

  const next = NEXT[stage]
  const blockers: string[] = []
  if (current.status === 'drafting') blockers.push('the first draft is not finished')
  if (errors.length) blockers.push(`the model has ${errors.length} error(s)`)
  if (next === 'mitigations' && model) blockers.push(...threatsBlockers(model, f))
  /** Not blocking, but lost on Finish: the page warns about the same. */
  const warnings =
    next === 'done' || stage === 'mitigations'
      ? [
          ...(undecided.length ? [`${undecided.length} proposed change(s) undecided; they are never applied after Finish`] : []),
          ...(threads.length ? [`${threads.length} thread(s) not resolved`] : []),
        ]
      : []

  return {
    stage,
    status: current.status,
    agentQueue: current.working,
    ...(next ? { next: { stage: next, ready: blockers.length === 0, blockers, warnings } } : {}),
    threats: (model?.threats ?? []).map(t => ({
      id: t.id,
      title: t.title,
      status: t.status,
      impact: t.impact,
      likelihood: t.likelihood,
      targets: t.targets,
      ...(t.rationale ? { rationale: t.rationale } : {}),
    })),
    mitigations: (model?.mitigations ?? []).map(m => ({ id: m.id, title: m.title, threats: m.threats, priority: m.priority })),
    undecided,
    threads,
    errors: errors.map(i => `${i.path}: ${i.message}`),
  }
}
