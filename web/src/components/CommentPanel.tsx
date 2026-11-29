import { useEffect, useRef, useState } from 'react'
import type { Comment } from '@core/review/store.js'
import { commentNumber } from '../useComments.js'

const targetName = (c: Comment) => (c.target.type === 'canvas' ? 'canvas' : `${c.target.type} ${c.target.id}`)

export function CommentBox({ label, onSave, onCancel }: { label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [label])
  return (
    <div className="comment-box">
      <label>
        Comment on {label}
        <textarea
          ref={ref}
          autoFocus
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') onCancel()
            else if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (text.trim()) onSave(text.trim())
            }
          }}
        />
      </label>
      <span className="muted">Enter saves, Esc cancels</span>
    </div>
  )
}

export type CommentPanelProps = { pending: Comment[]; triageCount?: number; onRemove: (id: string) => void; onSend: () => void; disabled: boolean }

export function CommentPanel({ pending, triageCount = 0, onRemove, onSend, disabled }: CommentPanelProps) {
  const total = pending.length + triageCount
  return (
    <div className="comments">
      {pending.length === 0 && <p className="muted">Click an item or the canvas to add a comment.</p>}
      <ol className="comment-list">
        {pending.map(c => (
          <li key={c.id} data-comment={c.id}>
            <span className="pin-num">{commentNumber(c.id)}</span>
            <span className="muted">{targetName(c)}</span> {c.text}{' '}
            <button type="button" aria-label={`Remove comment ${commentNumber(c.id)}`} onClick={() => onRemove(c.id)}>×</button>
          </li>
        ))}
      </ol>
      <button type="button" className="primary" disabled={disabled || total === 0} onClick={onSend}>
        Send to agent{total > 0 && ` (${pending.length} comment${pending.length === 1 ? '' : 's'}, ${triageCount} triage)`}
      </button>
    </div>
  )
}
