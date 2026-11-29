import { useCallback, useEffect, useState } from 'react'
import type { Point, PositionedDiagram } from '@core/render/layout.js'
import type { Comment, CommentTarget, Stage, Triage } from '@core/review/store.js'
import { ApiError, submit } from './api.js'
import type { Issue } from '@core/model/issues.js'
import type { Model } from '@core/model/schema.js'
import type { Pin } from './components/Diagram.js'

export type Draft = { target: CommentTarget; label: string }

/** Pin/list number: taken from the comment id (c3 -> 3), so removals never renumber. */
export const commentNumber = (id: string) => Number(id.slice(1)) || 0

const hash = (s: string) => {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}
export const draftKey = (model: Model | null | undefined, round: number | undefined) =>
  `threatify:draft:${model ? hash(model.title + model.scope.date + model.scope.request) : 'none'}:${round ?? 0}`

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
export function useComments(model: Model | null | undefined, round: number | undefined, diagram: PositionedDiagram | null) {
  const key = draftKey(model, round)
  const [pending, setPending] = useState<Comment[]>(() => read(key))
  const [draft, setDraft] = useState<Draft | null>(null)
  const [issues, setIssues] = useState<Issue[]>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setPending(read(key)) }, [key])
  const save = useCallback((next: Comment[]) => {
    setPending(next)
    try { next.length ? localStorage.setItem(key, JSON.stringify(next)) : localStorage.removeItem(key) } catch { /* draft persistence is best effort */ }
  }, [key])

  const add = (text: string) => {
    if (!draft) return
    const n = Math.max(0, ...pending.map(c => commentNumber(c.id))) + 1
    save([...pending, { id: `c${n}`, target: draft.target, text }])
    setDraft(null)
  }
  /** Sends the pending comments plus `extra` (stage change, triage); resolves true when the server accepted it. */
  const send = async (extra: { type: 'comments' | 'stage-change'; toStage?: Stage; triage: Triage[] } = { type: 'comments', triage: [] }) => {
    setError(null); setIssues([])
    try {
      await submit({ ...extra, comments: pending })
      save([])
      return true
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 422)) setIssues(e.issues)
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }
  const pins: Pin[] = pending.flatMap(c => {
    const p = pinPosition(diagram, c.target)
    return p ? [{ id: c.id, x: p.x, y: p.y, label: String(commentNumber(c.id)) }] : []
  })
  return { pending, draft, setDraft, add, remove: (id: string) => save(pending.filter(c => c.id !== id)), send, pins, issues, error }
}
