// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Comment } from '../../src/review/store.js'
import { CommentBox, CommentPanel } from '../../web/src/components/CommentPanel.js'

afterEach(cleanup)

const pending: Comment[] = [
  { id: 'c1', target: { type: 'element', id: 'orders-fn' }, text: 'why admin?' },
  { id: 'c2', target: { type: 'canvas', x: 5, y: 6 }, text: 'missing queue' },
]

describe('CommentPanel', () => {
  it('Send calls onSend when enabled', () => {
    const onSend = vi.fn()
    render(<CommentPanel pending={pending} onRemove={() => {}} onSend={onSend} disabled={false} />)
    fireEvent.click(screen.getByRole('button', { name: /send to agent/i }))
    expect(onSend).toHaveBeenCalledOnce()
  })

  it('Send is disabled while the agent is working or when nothing is pending', () => {
    const { rerender } = render(<CommentPanel pending={pending} onRemove={() => {}} onSend={() => {}} disabled />)
    expect((screen.getByRole('button', { name: /send to agent/i }) as HTMLButtonElement).disabled).toBe(true)
    rerender(<CommentPanel pending={[]} onRemove={() => {}} onSend={() => {}} disabled={false} />)
    expect((screen.getByRole('button', { name: /send to agent/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('removes a comment', () => {
    const onRemove = vi.fn()
    render(<CommentPanel pending={pending} onRemove={onRemove} onSend={() => {}} disabled={false} />)
    fireEvent.click(screen.getAllByRole('button', { name: /remove comment/i })[1]!)
    expect(onRemove).toHaveBeenCalledWith('c2')
  })
})

describe('CommentBox', () => {
  it('Enter saves, Escape cancels', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()
    render(<CommentBox label="orders-fn" onSave={onSave} onCancel={onCancel} />)
    const box = screen.getByRole('textbox')
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSave).toHaveBeenCalledWith('hello')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalled()
  })

  it('does not save empty text', () => {
    const onSave = vi.fn()
    render(<CommentBox label="x" onSave={onSave} onCancel={() => {}} />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
  })
})
