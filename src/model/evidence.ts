import fs from 'node:fs/promises'
import path from 'node:path'
import { resolveRepo, type Config } from '../config/config.js'
import { parseFileRef } from './fileref.js'
import { hasCommit, isGitWorkTree, showFile } from './git.js'
import type { Issue } from './issues.js'
import type { Evidence, Model } from './schema.js'

const SECRET_PATTERNS: RegExp[] = [
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(password|secret|token|api[_-]?key)[\"']?\s*[:=]\s*(?![\"']?«redacted»)\S{8,}/i,
  /AccountKey=/,
  /xox[bp]-/,
  /gh[po]_[A-Za-z0-9]{36}/,
]

/** True when the text matches a known secret shape (keys, tokens, passwords). */
export const looksLikeSecret = (text: string): boolean => SECRET_PATTERNS.some(re => re.test(text))

function countLines(text: string): number {
  if (text === '') return 0
  const n = text.split('\n').length
  return text.endsWith('\n') ? n - 1 : n
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory()
  } catch {
    return false
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p)
    return true
  } catch {
    return false
  }
}

export async function checkEvidence(model: Model, folder: string, root: string, config: Config): Promise<Issue[]> {
  return checkEvidenceLists(model, folder, root, config, [])
}

/** Checks every evidence list in the model, plus `extra` lists (e.g. pushback evidence) under their own path prefixes. */
export async function checkEvidenceLists(
  model: Model,
  folder: string,
  root: string,
  config: Config,
  extra: { prefix: string; list: Evidence[] }[],
  includeModel = true,
): Promise<Issue[]> {
  const issues: Issue[] = []
  const push = (level: Issue['level'], code: string, p: string, message: string): void => {
    issues.push({ level, code, path: p, message })
  }

  const checkOne = async (ev: Evidence, p: string): Promise<void> => {
    if (ev.kind === 'file') {
      const ref = parseFileRef(ev.ref)
      if (!ref) return push('error', 'bad-file-ref', p, `"${ev.ref}" is not a valid file reference (org/repo/path:42 or :42-58)`)
      const snap = model.scope.repos.find(r => r.name === ref.repo)
      if (!snap) return push('error', 'repo-not-in-scope', p, `repo ${ref.repo} is not listed in scope.repos`)
      const repoPath = await resolveRepo(ref.repo, root, config, snap)
      if (!repoPath || !(await isDir(repoPath)) || !(await isGitWorkTree(repoPath))) {
        return push('warning', 'unverifiable', p, `no local git checkout for ${ref.repo}; ${ev.ref} not verified`)
      }
      const dirty = snap.dirty.some(d => (d.endsWith('/') ? ref.path.startsWith(d) : d === ref.path))
      let content: string | null
      if (dirty) {
        push('warning', 'dirty-evidence', p, `${ref.path} had uncommitted changes when the model was made; checked against the working tree`)
        try {
          const realRoot = await fs.realpath(repoPath)
          const realFile = await fs.realpath(path.join(repoPath, ref.path))
          content = realFile.startsWith(realRoot + path.sep) ? await fs.readFile(realFile, 'utf8') : null
        } catch {
          content = null
        }
      } else {
        if (!(await hasCommit(repoPath, snap.commit))) {
          return push('warning', 'unverifiable', p, `commit ${snap.commit} not found in ${ref.repo}; ${ev.ref} not verified`)
        }
        content = await showFile(repoPath, snap.commit, ref.path)
      }
      if (content === null) return push('error', 'file-not-found', p, `${ref.path} not found in ${ref.repo}${dirty ? '' : ` at ${snap.commit}`}`)
      const lines = countLines(content)
      if (ref.end > lines) push('error', 'line-out-of-range', p, `${ev.ref} is beyond the end of the file (${lines} lines)`)
    } else if (ev.kind === 'verified') {
      if (ev.attachment !== undefined) {
        const abs = path.resolve(folder, ev.attachment)
        const attDir = path.resolve(folder, 'attachments')
        if (!ev.attachment.startsWith('attachments/') || !abs.startsWith(attDir + path.sep) || !(await exists(abs))) {
          push('error', 'attachment-missing', p, `attachment ${ev.attachment} must be an existing file under attachments/`)
        }
      }
      if (ev.output !== undefined && looksLikeSecret(ev.output)) {
        push('warning', 'possible-secret', p, 'output looks like it contains a secret; replace it with «redacted»')
      }
    }
  }

  const checkList = async (prefix: string, list: Evidence[]) => {
    for (const [i, ev] of list.entries()) await checkOne(ev, `${prefix}.evidence.${i}`)
  }

  if (includeModel) await checkModelLists()
  for (const x of extra) await checkList(x.prefix, x.list)
  return issues

  async function checkModelLists(): Promise<void> {
    for (const b of model.boundaries) await checkList(`boundaries.${b.id}`, b.evidence)
    for (const e of model.elements) await checkList(`elements.${e.id}`, e.evidence)
    for (const f of model.flows) await checkList(`flows.${f.id}`, f.evidence)
    for (const pr of model.principals) await checkList(`principals.${pr.id}`, pr.evidence)
    for (const t of model.threats) {
      await checkList(`threats.${t.id}`, t.evidence)
      for (const [i, c] of t.existingControls.entries()) await checkList(`threats.${t.id}.existingControls.${i}`, c.evidence)
    }
  }
}
