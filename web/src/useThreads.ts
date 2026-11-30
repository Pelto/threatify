import { useCallback, useMemo, useState } from 'react'
import { threadInModel } from '@core/review/threadModel.js'
import type { Change, Thread, ThreadTarget } from '@core/review/threads.js'
import { ApiError, decideChange, postMessage, postThread, resolveThread, type AppState } from './api.js'

const sameTarget = (a: ThreadTarget, b: ThreadTarget): boolean => {
  if (a.type === 'canvas' || b.type === 'canvas') return false
  if (a.type === 'stage' || b.type === 'stage') return a.type === b.type && 'stage' in a && 'stage' in b && a.stage === b.stage
  return a.type === b.type && a.id === b.id
}

/** Thread lookups and actions for the review page. Failed actions rethrow so the calling thread shows its own error; errors are never shared between threads. */
export function useThreads(state: AppState | null) {
  const threads = state?.threads.threads
  const model = state?.model ?? null
  const [preview, setPreview] = useState<Change | null>(null)

  const forTarget = useCallback((t: ThreadTarget) => threads?.find(x => sameTarget(x.target, t)), [threads])
  const canvasThreads = useMemo(() => (threads ?? []).filter(t => t.target.type === 'canvas'), [threads])
  const orphans = useMemo<Thread[]>(
    () => (model ? (threads ?? []).filter(t => !threadInModel(model, t.target)) : []),
    [threads, model],
  )

  /** Replies in thread `threadId` when given (canvas threads have no target lookup), else finds or creates the target's thread. */
  const post = async (target: ThreadTarget, text: string, explain?: boolean, threadId?: string): Promise<Thread | void> => {
    const id = threadId ?? forTarget(target)?.id
    const body = explain ? { text, explain } : { text }
    const r = id ? await postMessage(id, body) : await postThread({ target, ...body })
    return (r as { thread?: Thread } | undefined)?.thread
  }
  const resolve = (id: string, resolved: boolean) => resolveThread(id, resolved).then(() => undefined)
  const decide = async (change: string, d: { decision: 'accept' | 'reject' | 'override'; reason?: string }) => {
    try {
      await decideChange(change, d)
    } catch (e) {
      // a stale change is a normal outcome: the thread's event line says why, so it is not an error
      if (!(e instanceof ApiError && e.status === 422 && e.issues.length > 0)) throw e
    } finally {
      setPreview(null)
    }
  }
  return { forTarget, canvasThreads, orphans, post, resolve, decide, preview, setPreview }
}
