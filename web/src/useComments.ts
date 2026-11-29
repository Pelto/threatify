import { useCallback, useEffect, useState } from 'react'
import type { Point, PositionedDiagram } from '@core/render/layout.js'
import type { Comment, CommentTarget } from '@core/review/store.js'
import { ApiError, submit } from './api.js'
import type { Issue } from '@core/model/issues.js'
import type { Pin } from './components/Diagram.js'

export type Draft = { target: CommentTarget; label: string }

const read = (key: string): Comment[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(v) ? (v as Comment[]) : []
  } catch {
    return []
  }
}

export function pinPosition(d: PositionedDiagram | null, t: CommentTarget): Point | null {
  if (t.type === 'canvas') return t.x === undefined || t.y === undefined ? null : { x: t.x, y: t.y }
  if (!d) return null
  if (t.type === 'element') {
    const n = d.nodes.find(x => x.id === t.id)
    return n ? { x: n.x + n.width, y: n.y } : null
  }
  if (t.type === 'flow') {
    const e = d.edges.find(x => x.id === t.id)
    return e ? e.labelPos : null
  }
  if (t.type === 'boundary') {
    const b = d.boundaries.find(x => x.id === t.id)
    return b ? { x: b.x + 12, y: b.y + 12 } : null
  }
  return null // threats and mitigations are not drawn on the diagram
}

/** Pending comments for one model + round, persisted to localStorage as a draft. */
export function useComments(title: string | undefined, round: number | undefined, diagram: PositionedDiagram | null) {
  const key = `threatify:comments:${title ?? ''}:${round ?? 0}`
  const [pending, setPending] = useState<Comment[]>(() => read(key))
  const [draft, setDraft] = useState<Draft | null>(null)
  const [issues, setIssues] = useState<Issue[]>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setPending(read(key)); setDraft(null) }, [key])
  const save = useCallback((next: Comment[]) => {
    setPending(next)
    try { next.length ? localStorage.setItem(key, JSON.stringify(next)) : localStorage.removeItem(key) } catch { /* draft persistence is best effort */ }
  }, [key])

  const add = (text: string) => {
    if (!draft) return
    const n = Math.max(0, ...pending.map(c => Number(c.id.slice(1)) || 0)) + 1
    save([...pending, { id: `c${n}`, target: draft.target, text }])
    setDraft(null)
  }
  const send = async () => {
    setError(null); setIssues([])
    try {
      await submit({ type: 'comments', comments: pending, triage: [] })
      save([])
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 422)) setIssues(e.issues)
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const pins: Pin[] = pending.flatMap((c, i) => {
    const p = pinPosition(diagram, c.target)
    return p ? [{ id: c.id, x: p.x, y: p.y, label: String(i + 1) }] : []
  })
  return { pending, draft, setDraft, add, remove: (id: string) => save(pending.filter(c => c.id !== id)), send, pins, issues, error }
}
