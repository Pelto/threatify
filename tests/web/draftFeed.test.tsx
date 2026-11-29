// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { loadModel } from '../../src/model/io.js'
import type { Draft } from '../../src/review/store.js'
import { DraftFeed, draftHighlight } from '../../web/src/components/DraftFeed.js'

afterEach(cleanup)

const draft: Draft = {
  startedAt: '2026-11-29T10:00:00Z',
  done: false,
  entries: [
    { at: '2026-11-29T10:00:05Z', message: 'Reading infra/' },
    { at: '2026-11-29T10:01:00Z', message: 'Found the orders Lambda', ids: ['orders-fn', 'nope'] },
  ],
}

describe('DraftFeed', () => {
  it('lists findings newest first with a spinner and selectable ids while drafting', async () => {
    const r = await loadModel('skills/threat-model/references/example')
    if (!r.ok) throw new Error('fixture')
    const onSelect = vi.fn()
    const { container } = render(<DraftFeed draft={draft} drafting model={r.model} onSelect={onSelect} />)
    expect(screen.getByRole('status').textContent).toContain('investigating')
    const items = [...container.querySelectorAll('.draft-feed li')].map(li => li.querySelector('.draft-msg')?.textContent)
    expect(items).toEqual(['Found the orders Lambda', 'Reading infra/'])
    expect(container.querySelector('.draft-latest')?.textContent).toContain('orders Lambda')
    fireEvent.click(screen.getByRole('button', { name: 'orders-fn' }))
    expect(onSelect).toHaveBeenCalledWith({ kind: 'element', id: 'orders-fn' })
    expect(screen.queryByRole('button', { name: 'nope' })).toBeNull()
  })

  it('collapses into a log once drafting is over', () => {
    const { container } = render(<DraftFeed draft={{ ...draft, done: true }} drafting={false} model={null} onSelect={() => {}} />)
    expect(container.querySelector('details summary')?.textContent).toBe('2 findings while drafting')
    expect(container.querySelector('.spinner')).toBeNull()
  })

  it('highlights the latest finding only while drafting', () => {
    expect(draftHighlight(draft, true)).toEqual({ added: ['orders-fn', 'nope'], changed: [], removed: [] })
    expect(draftHighlight(draft, false)).toBeUndefined()
    expect(draftHighlight({ ...draft, entries: [draft.entries[0]!] }, true)).toBeUndefined()
  })
})
