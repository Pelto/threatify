import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Model } from '@core/model/schema.js'
import { EXPLAIN_TEXT, hasUndecided, isAskedOfAgent, isThreadResolved, threadStatus } from '@core/review/threadModel.js'
import type { Change, Message, StageEvent, Thread as ThreadData, ThreadTarget } from '@core/review/threads.js'
import { opLine } from '../proposalPreview.js'
import { Markdown } from '../markdown.js'
import { EvidenceList } from './EvidenceList.js'
import type { useThreads } from '../useThreads.js'

export type ThreadProps = {
  target: ThreadTarget
  thread?: ThreadData
  model: Model | null
  readOnly?: boolean
  actions: ReturnType<typeof useThreads>
  collapsible?: boolean
  /** Stage events, so a stage thread shows the agent as busy while it answers a stage change. */
  events?: StageEvent[]
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const DECISION_LABEL = { accept: 'Accepted', reject: 'Rejected', override: 'Overridden' } as const

type Shared = { model: Model | null; readOnly: boolean; actions: ThreadProps['actions'] }

function ChangeItem({ change, model, readOnly, actions }: Shared & { change: Change }) {
  const [overriding, setOverriding] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const pushback = change.kind === 'pushback'
  const open = !change.decision && !change.stale
  // a change that stops being open (decided, stale) never gets a mouseleave/blur, so drop its preview here
  useEffect(() => {
    if (!open && actions.preview?.id === change.id) actions.setPreview(null)
  }, [open, actions.preview, change.id])
  const decide = async (d: { decision: 'accept' | 'reject' | 'override'; reason?: string }) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await actions.decide(change.id, d)
    } catch (e) {
      setError(errorText(e))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const rejectDecision = () => (rejectReason.trim() ? { decision: 'reject' as const, reason: rejectReason.trim() } : { decision: 'reject' as const })
  const previewHandlers = open ? { onMouseEnter: () => actions.setPreview(change), onMouseLeave: () => actions.setPreview(null), onFocus: () => actions.setPreview(change), onBlur: () => actions.setPreview(null) } : {}
  return (
    <div className={`thread-change ${change.kind}`} data-change={change.id} {...previewHandlers}>
      <div><strong>{pushback ? 'Pushback' : 'Change'}</strong> {change.reason}</div>
      {change.ops.map((op, n) => {
        const l = opLine(op, model)
        return <div key={n} className="op" title={l.title}>{l.text}</div>
      })}
      {pushback && change.message && <Markdown text={change.message} />}
      {pushback && <EvidenceList items={change.evidence ?? []} />}
      {change.decision && (
        <div className="muted">{DECISION_LABEL[change.decision.decision]}{change.decision.reason ? `: ${change.decision.reason}` : ''}</div>
      )}
      {change.stale && <div role="alert" className="stale"><strong>No longer applies</strong> <span>{change.stale.error}</span></div>}
      {open && !readOnly && (
        <div className="btns">
          <button type="button" disabled={busy} onClick={() => void decide({ decision: 'accept' })}>{pushback ? 'Agree' : 'Accept'}</button>{' '}
          {pushback
            ? <button type="button" aria-pressed={overriding} onClick={() => setOverriding(o => !o)}>Override</button>
            : !rejecting && <button type="button" disabled={busy} onClick={() => setRejecting(true)}>Reject</button>}
          {pushback && overriding && (
            <div>
              <input placeholder="Reason for overriding" value={reason} onChange={e => setReason(e.target.value)} />{' '}
              <button type="button" disabled={busy || !reason.trim()} onClick={() => void decide({ decision: 'override', reason: reason.trim() })}>Confirm override</button>
            </div>
          )}
          {!pushback && rejecting && (
            <div>
              <input
                autoFocus
                placeholder="Why? (optional — the agent will see it)"
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    if (!busy) void decide(rejectDecision())
                  }
                }}
              />{' '}
              <button type="button" disabled={busy} onClick={() => void decide(rejectDecision())}>Reject</button>{' '}
              <button type="button" disabled={busy} onClick={() => setRejecting(false)}>Cancel</button>
            </div>
          )}
        </div>
      )}
      {error && <div role="alert" className="error">{error}</div>}
    </div>
  )
}

function MessageView({ m, ...rest }: Shared & { m: Message }) {
  if (m.author === 'event') return <div className="thread-event muted">{m.text}</div>
  return (
    <div className={`thread-msg ${m.author}`} data-author={m.author}>
      <div className="thread-who muted">{m.author === 'user' ? 'You' : 'Agent'}</div>
      <Markdown text={m.text} />
      {m.changes?.map(c => <ChangeItem key={c.id} change={c} {...rest} />)}
    </div>
  )
}

export function Thread({ target, thread, model, readOnly = false, actions, collapsible = true, events }: ThreadProps) {
  const [text, setText] = useState('')
  const [posting, setPosting] = useState(false)
  const busy = useRef(false)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const status = thread ? threadStatus(thread, model, events) : 'idle'
  const messages = thread?.messages ?? []
  const itemTarget = target.type !== 'canvas' && target.type !== 'stage' ? target : undefined

  // a proposed change still waiting for a decision is never hidden behind the collapsed view
  if (thread && isThreadResolved(thread, model) && collapsible && !expanded && !hasUndecided(thread)) {
    return (
      <div className="thread resolved" data-status={status}>
        <button type="button" className="link" onClick={() => setExpanded(true)}>Resolved · {messages.length} {messages.length === 1 ? 'message' : 'messages'}</button>
        {status === 'queued' && <span className="thread-status muted"> · Waiting for the agent</span>}
        {status === 'replying' && <span className="thread-status muted"> · Agent is replying…</span>}
      </div>
    )
  }

  const send = async (body: string, explain?: boolean) => {
    if (busy.current || !body.trim()) return
    busy.current = true
    setPosting(true)
    setError(null)
    try {
      if (thread) await actions.post(target, body, explain, thread.id)
      else await actions.post(target, body, explain)
      if (!explain) setText('')
    } catch (e) {
      setError(errorText(e)) // the reply text stays
    } finally {
      busy.current = false
      setPosting(false)
    }
  }
  const resolve = async (resolved: boolean) => {
    setError(null)
    try { await actions.resolve(thread!.id, resolved) } catch (e) { setError(errorText(e)) }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send(text)
    }
  }
  const lastAsked = messages.filter(isAskedOfAgent).at(-1)
  const canExplain = itemTarget && !readOnly && !lastAsked?.explain
  const canResolve = thread && !readOnly && target.type !== 'threat'

  return (
    <div className="thread" data-status={status}>
      {messages.map(m => <MessageView key={m.id} m={m} model={model} readOnly={readOnly} actions={actions} />)}
      {status === 'queued' && <div className="thread-status muted">Waiting for the agent</div>}
      {status === 'replying' && <div className="thread-status muted">Agent is replying…</div>}
      {status === 'awaiting' && !readOnly && (
        <div className="thread-status awaiting">Awaiting you — reply, or {target.type === 'threat' ? 'triage the threat' : 'resolve when done'}</div>
      )}
      {error && <div role="alert" className="error">{error}</div>}
      {!readOnly && (
        <textarea
          aria-label="Reply"
          placeholder="Write a message (Enter to send, Shift+Enter for a new line)"
          value={text}
          readOnly={posting}
          onChange={e => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
      <div className="btns">
        {canExplain && <button type="button" disabled={posting} onClick={() => void send(EXPLAIN_TEXT[itemTarget.type], true)}>Explain</button>}{' '}
        {canResolve && thread.resolved && <button type="button" onClick={() => void resolve(false)}>Reopen</button>}
        {canResolve && !thread.resolved && <button type="button" onClick={() => void resolve(true)}>Resolve</button>}
      </div>
    </div>
  )
}
