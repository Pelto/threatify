import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

async function git(repoPath: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', ['-C', repoPath, ...args], { maxBuffer: 64 * 1024 * 1024 })
  return stdout
}

export async function isGitWorkTree(repoPath: string): Promise<boolean> {
  try {
    return (await git(repoPath, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true'
  } catch {
    return false
  }
}

export async function hasCommit(repoPath: string, sha: string): Promise<boolean> {
  try {
    await git(repoPath, ['cat-file', '-e', `${sha}^{commit}`])
    return true
  } catch {
    return false
  }
}

/** File content at a commit, or null if it cannot be read. */
export async function showFile(repoPath: string, sha: string, file: string): Promise<string | null> {
  try {
    return await git(repoPath, ['show', `${sha}:${file}`])
  } catch {
    return null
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
