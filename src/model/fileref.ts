export interface FileRef {
  repo: string
  path: string
  start: number
  end: number
}

const FILE_REF = /^([^/:\s]+\/[^/:\s]+)\/(.+):(\d+)(?:-(\d+))?$/

/** Parses `org/repo/path/to/file:42` or `org/repo/path/to/file:42-58`. */
export function parseFileRef(ref: string): FileRef | null {
  const m = FILE_REF.exec(ref)
  if (!m) return null
  const segs = m[2]!.split('/')
  if (m[2]!.startsWith('/') || segs.includes('..')) return null
  const start = Number(m[3])
  const end = m[4] === undefined ? start : Number(m[4])
  if (start < 1 || end < start) return null
  return { repo: m[1]!, path: m[2]!, start, end }
}
