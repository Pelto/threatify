const REMOTE_PATTERNS = [
  /^[\w.-]+@([^:/\s]+):(.+)$/, // git@host:org/repo(.git)
  /^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(.+)$/, // https://host/org/repo, ssh://git@host/org/repo
]

export function parseRemote(remote: string): { host: string; repoPath: string } | null {
  for (const re of REMOTE_PATTERNS) {
    const m = re.exec(remote.trim())
    if (!m) continue
    const repoPath = m[2]!.replace(/\/+$/, '').replace(/\.git$/, '')
    if (!repoPath.includes('/')) return null
    return { host: m[1]!, repoPath }
  }
  return null
}

/** `org/repo` path of a remote URL, if it parses. */
export const remoteRepoName = (remote: string): string | undefined => parseRemote(remote)?.repoPath

/** Builds a GitHub/GitLab permalink to a line range, or null for unknown forges. */
export function permalink(
  remote: string | undefined,
  sha: string,
  path: string,
  start: number,
  end: number,
): string | null {
  if (!remote) return null
  const parsed = parseRemote(remote)
  if (!parsed) return null
  const host = parsed.host.toLowerCase()
  const base = `https://${parsed.host}/${parsed.repoPath}`
  if (host.includes('gitlab')) {
    return `${base}/-/blob/${sha}/${path}#L${start}${end > start ? `-${end}` : ''}`
  }
  if (host.includes('github')) {
    return `${base}/blob/${sha}/${path}#L${start}${end > start ? `-L${end}` : ''}`
  }
  return null
}
