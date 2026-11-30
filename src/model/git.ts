import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

let execCount = 0
const cache = new Map<string, Promise<unknown>>()

/** Number of git processes spawned so far (for tests). */
export const gitExecCount = (): number => execCount
export const clearGitCache = (): void => cache.clear()

/** Caches immutable (commit-addressed) results by the full tuple; never use for working-tree reads. */
function cached<T>(key: string[], fn: () => Promise<T>): Promise<T> {
  const k = JSON.stringify(key)
  let hit = cache.get(k) as Promise<T> | undefined
  if (!hit) {
    hit = fn()
    cache.set(k, hit)
  }
  return hit
}

async function git(repoPath: string, args: string[]): Promise<string> {
  execCount++
  const { stdout } = await exec('git', ['-C', repoPath, ...args], { maxBuffer: 64 * 1024 * 1024 })
  return stdout
}

/** Memoized per path while it is a work tree (a negative answer is not kept: the checkout may appear later). */
export function isGitWorkTree(repoPath: string): Promise<boolean> {
  return cached(['isGitWorkTree', repoPath], async () => {
    try {
      return (await git(repoPath, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true'
    } catch {
      return false
    }
  }).then(yes => {
    if (!yes) cache.delete(JSON.stringify(['isGitWorkTree', repoPath]))
    return yes
  })
}

export function hasCommit(repoPath: string, sha: string): Promise<boolean> {
  return cached(['hasCommit', repoPath, sha], async () => {
    try {
      await git(repoPath, ['cat-file', '-e', `${sha}^{commit}`])
      return true
    } catch {
      return false
    }
  }).then(found => {
    if (!found) cache.delete(JSON.stringify(['hasCommit', repoPath, sha])) // a missing commit may arrive after a fetch
    return found
  })
}

/** File content at a commit, or null if it cannot be read. */
export function showFile(repoPath: string, sha: string, file: string): Promise<string | null> {
  return cached(['showFile', repoPath, sha, file], async () => {
    try {
      return await git(repoPath, ['show', `${sha}:${file}`])
    } catch {
      return null
    }
  })
}

/** `git remote get-url origin`, or undefined. */
export async function originUrl(repoPath: string): Promise<string | undefined> {
  try {
    return (await git(repoPath, ['remote', 'get-url', 'origin'])).trim() || undefined
  } catch {
    return undefined
  }
}

export async function repoInfo(repoPath: string): Promise<{ commit: string; remote?: string; dirty: string[] }> {
  const commit = (await git(repoPath, ['rev-parse', 'HEAD'])).trim()
  let remote: string | undefined
  try {
    remote = (await git(repoPath, ['remote', 'get-url', 'origin'])).trim() || undefined
  } catch {
    remote = undefined
  }
  const status = await git(repoPath, ['status', '--porcelain=v1', '-z'])
  const dirty: string[] = []
  const entries = status.split('\0').filter(Boolean)
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!
    dirty.push(e.slice(3))
    if (e[0] === 'R' || e[0] === 'C') i++ // next entry is the rename source
  }
  return { commit, ...(remote ? { remote } : {}), dirty }
}
