import { useCallback, useMemo, useState } from 'react'
import { threadInModel } from '@core/review/threadModel.js'
import type { Change, Thread, ThreadTarget } from '@core/review/threads.js'
import { ApiError, decideChange, postMessage, postThread, resolveThread, type AppState } from './api.js'

const sameTarget = (a: ThreadTarget, b: ThreadTarget): boolean => {
  if (a.type === 'canvas' || b.type === 'canvas') return false
  if (a.type === 'stage' || b.type === 'stage') return a.type === b.type && 'stage' in a && 'stage' in b && a.stage === b.stage
  return a.type === b.type && a.id === b.id
}

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e))

/** Thread lookups and actions for the review page. Failed actions set `error`; `post` also rethrows so the reply box keeps its text. */
export function useThreads(state: AppState | null) {
  const threads = state?.threads.threads
  const model = state?.model ?? null
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<Change | null>(null)

  const forTarget = useCallback((t: ThreadTarget) => threads?.find(x => sameTarget(x.target, t)), [threads])
  const canvasThreads = useMemo(() => (threads ?? []).filter(t => t.target.type === 'canvas'), [threads])
  const orphans = useMemo<Thread[]>(
    () => (model ? (threads ?? []).filter(t => !threadInModel(model, t.target)) : []),
    [threads, model],
  )

  /** Replies in thread `threadId` when given (canvas threads have no target lookup), else finds or creates the target's thread. */
  const post = async (target: ThreadTarget, text: string, explain?: boolean, threadId?: string): Promise<Thread | void> => {
    setError(null)
    const id = threadId ?? forTarget(target)?.id
    const body = explain ? { text, explain } : { text }
    try {
      const r = id ? await postMessage(id, body) : await postThread({ target, ...body })
      return (r as { thread?: Thread } | undefined)?.thread
    } catch (e) {
      setError(message(e))
      throw e
    }
  }
  const resolve = async (id: string, resolved: boolean) => {
    setError(null)
    try { await resolveThread(id, resolved) } catch (e) { setError(message(e)) }
  }
  const decide = async (change: string, d: { decision: 'accept' | 'reject' | 'override'; reason?: string }) => {
    setError(null)
    try { await decideChange(change, d) } catch (e) { setError(message(e)) } finally { setPreview(null) }
  }
  return { forTarget, canvasThreads, orphans, post, resolve, decide, error, preview, setPreview }
}
