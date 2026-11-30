import type { Issue } from '@core/model/issues.js'
import type { Model } from '@core/model/schema.js'
import type { LayoutState } from '@core/render/layoutState.js'
import type { Draft, RoundInfo } from '@core/review/store.js'
import type { Change, Message, Stage, StageEvent, Thread, ThreadTarget, ThreadsFile, reviewStatus } from '@core/review/threads.js'

export type AppState = {
  model: Model | null
  issues: Issue[]
  layout: LayoutState
  rounds: RoundInfo[]
  /** The agent's drafting log; null when the model was not drafted live. */
  draft?: Draft | null
  threads: ThreadsFile
  current: ReturnType<typeof reviewStatus>
  /** mtime of review/.listening (the agent's await-review heartbeat); null when never listening. */
  listeningAt: string | null
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly issues: Issue[] = []) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    if (res.ok) throw new ApiError(res.status, 'invalid JSON response')
    throw new ApiError(res.status, `HTTP ${res.status}`)
  }
  if (!res.ok) {
    throw new ApiError(res.status, String(body.error ?? `HTTP ${res.status}`), (body.issues as Issue[] | undefined) ?? [])
  }
  return body as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const getState = () => call<AppState>('/api/state')
export const submit = (body: unknown) => call<{ submission: unknown }>('/api/submit', json('POST', body))
export const decide = (body: { round: number; decisions: unknown[] }) => call<object>('/api/decide', json('POST', body))
export const putLayout = (state: LayoutState) => call<object>('/api/layout', json('PUT', state))

export const postThread = (body: { target: ThreadTarget; text: string; explain?: boolean }) =>
  call<{ thread: Thread; message: Message }>('/api/threads', json('POST', body))
export const postMessage = (thread: string, body: { text: string; explain?: boolean }) =>
  call<{ thread: Thread; message: Message }>(`/api/threads/${encodeURIComponent(thread)}/messages`, json('POST', body))
export const resolveThread = (thread: string, resolved: boolean) =>
  call<{ thread: Thread }>(`/api/threads/${encodeURIComponent(thread)}/${resolved ? 'resolve' : 'reopen'}`, json('POST', {}))
export const decideChange = (change: string, body: { decision: NonNullable<Change['decision']>['decision']; reason?: string }) =>
  call<object>(`/api/changes/${encodeURIComponent(change)}/decide`, json('POST', body))
export const postTriage = (body: { threat: string; status: 'mitigate' | 'accepted' | 'not-applicable'; rationale?: string }) =>
  call<object>('/api/triage', json('POST', body))
export const postStage = (toStage: Stage) => call<{ event: StageEvent }>('/api/stage', json('POST', { toStage }))

/** Subscribe to server "changed" events. Reconnects after 1 s; returns an unsubscribe function. */
export function connectChanges(onChange: () => void): () => void {
  let ws: WebSocket | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let everOpened = false
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
    ws.onopen = () => {
      // events sent while the socket was down are lost, so resync after a reconnect
      if (everOpened) onChange()
      everOpened = true
    }
    ws.onmessage = () => onChange()
    ws.onclose = () => {
      if (!closed) timer = setTimeout(open, 1000)
    }
  }
  open()
  return () => {
    closed = true
    clearTimeout(timer)
    ws?.close()
  }
}
