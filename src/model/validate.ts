import { findModelsRoot, loadConfig, type Config } from '../config/config.js'
import { applyItem } from '../proposal/apply.js'
import type { ChangeItem } from '../proposal/schema.js'
import { checkEvidence, checkEvidenceLists } from './evidence.js'
import { checkIntegrity } from './integrity.js'
import { loadModel } from './io.js'
import type { Issue } from './issues.js'
import type { Model } from './schema.js'

const key = (i: Issue) => `${i.code}\0${i.path}\0${i.message}`

type Entry = { path: string; item: ChangeItem }

/** Applies every entry as accepted, in order; returns apply/integrity errors, else the evidence issues the result would add. */
async function checkEntries(
  folder: string,
  { root, config }: { root: string; config: Config },
  model: Model,
  entries: Entry[],
  baseline: Issue[],
): Promise<Issue[]> {
  const at = new Date().toISOString()
  let next = model
  for (const { path, item } of entries) {
    const r = applyItem(next, item, { decision: 'accept' }, at, path)
    if (!r.ok) return r.issues
    next = r.model
  }
  // evidence the changes would introduce: new issues in the resulting model, plus pushback evidence
  const known = new Set(baseline.map(key))
  const fresh = (await checkEvidence(next, folder, root, config)).filter(i => !known.has(key(i)))
  const pushback = entries
    .filter(e => e.item.kind === 'pushback' && e.item.evidence?.length)
    .map(e => ({ prefix: e.path, list: e.item.evidence! }))
  return [...fresh, ...(await checkEvidenceLists(model, folder, root, config, pushback, false))]
}

/** Dry-runs thread-reply changes against the current model; paths read `changes.<index>...`. */
export async function checkChanges(folder: string, model: Model, items: ChangeItem[]): Promise<Issue[]> {
  const root = await findModelsRoot(folder)
  const config = await loadConfig(root)
  const baseline = await checkEvidence(model, folder, root, config)
  return checkEntries(folder, { root, config }, model, items.map((item, n) => ({ path: `changes.${n}`, item })), baseline)
}

export async function validateFolder(folder: string): Promise<Issue[]> {
  const loaded = await loadModel(folder)
  if (!loaded.ok) return loaded.issues
  const { model } = loaded
  const root = await findModelsRoot(folder)
  const config = await loadConfig(root)
  return [...checkIntegrity(model), ...(await checkEvidence(model, folder, root, config))]
}
