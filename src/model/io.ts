import fs from 'node:fs/promises'
import path from 'node:path'
import { parseDocument, stringify } from 'yaml'
import type { Issue } from './issues.js'
import { ModelSchema, type Model } from './schema.js'

export type LoadResult = { ok: true; model: Model } | { ok: false; issues: Issue[] }

const MODEL_FILE = 'model.yaml'

export async function loadModel(folder: string): Promise<LoadResult> {
  const file = path.join(folder, MODEL_FILE)
  let text: string
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: false, issues: [{ level: 'error', code: 'model-missing', path: MODEL_FILE, message: `${file} not found` }] }
    }
    throw e
  }
  const doc = parseDocument(text)
  if (doc.errors.length > 0) {
    return {
      ok: false,
      issues: doc.errors.map(err => ({ level: 'error', code: 'yaml-syntax', path: MODEL_FILE, message: err.message })),
    }
  }
  const parsed = ModelSchema.safeParse(doc.toJS())
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map(i => ({
        level: 'error',
        code: 'schema',
        path: i.path.join('.'),
        message: i.message,
      })),
    }
  }
  return { ok: true, model: parsed.data }
}

export function serializeModel(model: Model): string {
  // Parsing re-emits keys in schema declaration order.
  const ordered = ModelSchema.parse(model)
  return stringify(ordered, { lineWidth: 0, keepUndefined: false })
}

export async function saveModel(folder: string, model: Model): Promise<void> {
  await fs.writeFile(path.join(folder, MODEL_FILE), serializeModel(model))
}
