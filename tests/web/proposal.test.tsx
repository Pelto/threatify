// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { loadModel } from '../../src/model/io.js'
import type { Proposal } from '../../src/proposal/schema.js'
import { ProposalView } from '../../web/src/components/ProposalView.js'
import { useProposal } from '../../web/src/useProposal.js'
import type { RoundInfo } from '../../src/review/store.js'
import { opLine, previewOf } from '../../web/src/proposalPreview.js'

afterEach(cleanup)

const model = async () => {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  return r.model
}

const proposal: Proposal = {
  round: 1,
  items: [
    { id: 'p1', kind: 'change', reason: 'add the missing flow', comment: 'c1', ops: [
      { op: 'add', entity: 'flow', value: { id: 'f6', from: 'authorizer-fn', to: 'orders-db', label: 'Policy lookup', protocol: 'HTTPS', data: { description: 'policy', classification: 'internal' }, authn: 'iam', encrypted: true, evidence: [{ kind: 'asserted', reason: 'x', by: 'agent', at: '2026-01-01' }] } },
    ] },
    { id: 'p2', kind: 'change', reason: 'move it', ops: [{ op: 'update', entity: 'element', id: 'orders-fn', set: { boundary: 'vpc' } }] },
    { id: 'p3', kind: 'pushback', reason: 'already there', ops: [], message: 'the queue exists', evidence: [{ kind: 'asserted', reason: 'seen', by: 'agent', at: '2026-01-01' } as never] },
  ],
}

describe('ProposalView', () => {
  it('Accept all then Submit accepts every change item', () => {
    const onSubmit = vi.fn()
    render(<ProposalView proposal={proposal} onSubmit={onSubmit} />)
    expect((screen.getByRole('button', { name: /submit decisions/i }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /accept all changes/i }))
    fireEvent.click(screen.getByRole('button', { name: /^agree/i }))
    fireEvent.click(screen.getByRole('button', { name: /submit decisions/i }))
    expect(onSubmit).toHaveBeenCalledWith([
      { item: 'p1', decision: 'accept' },
      { item: 'p2', decision: 'accept' },
      { item: 'p3', decision: 'accept' },
    ])
  })

  it('override needs a reason', () => {
    const onSubmit = vi.fn()
    render(<ProposalView proposal={proposal} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: /accept all changes/i }))
    fireEvent.click(screen.getByRole('button', { name: /^override/i }))
    const submit = screen.getByRole('button', { name: /submit decisions/i }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(/reason/i), { target: { value: 'prod differs' } })
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    expect(onSubmit.mock.calls[0]![0]).toContainEqual({ item: 'p3', decision: 'override', reason: 'prod differs' })
  })

  it('shows issues and no submit button', () => {
    render(<ProposalView proposal={proposal} issues={[{ level: 'error', code: 'x', path: 'items.p1', message: 'broken proposal' }]} onSubmit={() => {}} />)
    expect(screen.getByText(/broken proposal/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /submit decisions/i })).toBeNull()
  })

  it('an empty proposal shows its message and an Acknowledge button that submits empty decisions', () => {
    const onSubmit = vi.fn()
    render(<ProposalView proposal={{ round: 3, message: 'Review complete', items: [] }} onSubmit={onSubmit} />)
    expect(screen.getByText('Review complete')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /submit decisions/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /acknowledge/i }))
    expect(onSubmit).toHaveBeenCalledWith([])
  })

  it('renders readable op lines with the old value from the model', async () => {
    const m = await model()
    render(<ProposalView proposal={proposal} model={m} onSubmit={() => {}} />)
    expect(screen.getByText('+ add flow f6 authorizer-fn → orders-db')).toBeTruthy()
    expect(screen.getByText(/~ update orders-fn:/).textContent).toMatch(/boundary .* → vpc/)
  })
})

describe('opLine', () => {
  it('truncates long values with a tooltip', async () => {
    const m = await model()
    const long = 'x'.repeat(60)
    const l = opLine({ op: 'update', entity: 'element', id: 'orders-fn', set: { name: long } }, m)
    expect(l.text.length).toBeLessThan(120)
    expect(l.text).toContain('…')
    expect(l.title).toContain(long)
  })
})

describe('previewOf', () => {
  it('previews undecided as accept and computes highlight', async () => {
    const m = await model()
    const p = previewOf(m, proposal, [])
    expect(p.ok).toBe(true)
    if (p.ok) {
      expect(p.model.flows.some(f => f.id === 'f6')).toBe(true)
      expect(p.highlight).toEqual({ added: ['f6'], changed: ['orders-fn'], removed: [] })
    }
  })

  it('respects a tentative reject', async () => {
    const m = await model()
    const p = previewOf(m, proposal, [{ item: 'p1', decision: 'reject' }])
    expect(p.ok && p.highlight.added).toEqual([])
  })

  it('reports failure', async () => {
    const m = await model()
    const bad: Proposal = { round: 1, items: [{ id: 'q', kind: 'change', reason: 'r', ops: [{ op: 'update', entity: 'flow', id: 'nope', set: { label: 'x' } }] }] }
    expect(previewOf(m, bad, []).ok).toBe(false)
  })
})

describe('preview rulings', () => {
  it('treats an override without a reason as undecided (previews as accept)', async () => {
    const m = await model()
    const p = previewOf(m, proposal, [{ item: 'p3', decision: 'override', reason: '' }])
    expect(p.ok).toBe(true)
  })

  it('keeps removed entities in the preview with a removed highlight', async () => {
    const m = await model()
    const rm: Proposal = { round: 1, items: [{ id: 'r', kind: 'change', reason: 'drop', ops: [
      { op: 'remove', entity: 'flow', id: 'f5' },
      { op: 'remove', entity: 'element', id: 'receipts-bucket' },
    ] }] }
    const p = previewOf(m, rm, [])
    expect(p.ok).toBe(true)
    if (p.ok) {
      expect(p.model.elements.some(e => e.id === 'receipts-bucket')).toBe(true)
      expect(p.model.flows.some(f => f.id === 'f5')).toBe(true)
      expect(p.highlight.removed).toEqual(expect.arrayContaining(['f5', 'receipts-bucket']))
    }
  })

  it('resets tentative decisions when the open proposal round changes', async () => {
    const m = await model()
    const info = (round: number): RoundInfo => ({ round, dir: '', submission: {} as never, proposal: { ...proposal, round } })
    const { result, rerender } = renderHook(({ rounds }) => useProposal(m, rounds, 'awaiting-decisions'), { initialProps: { rounds: [info(1)] } })
    const { act } = await import('@testing-library/react')
    act(() => result.current.setTentative([{ item: 'p1', decision: 'reject' }]))
    expect(result.current.preview?.ok && result.current.preview.highlight.added).toEqual([])
    rerender({ rounds: [info(1), info(2)] })
    expect(result.current.preview?.ok && result.current.preview.highlight.added).toEqual(['f6'])
  })
})

describe('opLine values', () => {
  it('shows missing values as (none) and records as key: value', async () => {
    const m = await model()
    const l = opLine({ op: 'update', entity: 'element', id: 'orders-fn', set: { notable: { vpc: 'none', x: 1 }, tech: ['a', 'b'] } }, m)
    expect(l.text).toContain('vpc: none, x: 1')
    expect(l.text).toContain('(none) →')
    expect(l.text).toContain('a, b')
    expect(l.text).not.toContain('{')
  })
})

describe('comment numbering', () => {
  it('shows the number from the id after a removal, in pins, list and proposal', async () => {
    const { useComments } = await import('../../web/src/useComments.js')
    const { CommentPanel } = await import('../../web/src/components/CommentPanel.js')
    const { act } = await import('@testing-library/react')
    const m = await model()
    localStorage.clear()
    const { result } = renderHook(() => useComments(m, 1, null))
    act(() => result.current.setDraft({ target: { type: 'canvas', x: 1, y: 2 }, label: 'canvas' }))
    act(() => result.current.add('one'))
    act(() => result.current.setDraft({ target: { type: 'canvas', x: 3, y: 4 }, label: 'canvas' }))
    act(() => result.current.add('two'))
    act(() => result.current.remove('c1'))
    expect(result.current.pins.map(p => p.label)).toEqual(['2'])
    render(<CommentPanel pending={result.current.pending} onRemove={() => {}} onSend={() => {}} disabled={false} />)
    expect(document.querySelector('.pin-num')?.textContent).toBe('2')
    cleanup()
    render(<ProposalView proposal={{ ...proposal, items: [{ ...proposal.items[0]!, comment: 'c2' }] }} onSubmit={() => {}} />)
    expect(screen.getByText(/comment #2/)).toBeTruthy()
    localStorage.clear()
  })

  it('keys drafts by model identity, not only the title', async () => {
    const { draftKey } = await import('../../web/src/useComments.js')
    const m = await model()
    const other = structuredClone(m)
    other.scope.request = 'something else'
    expect(draftKey(m, 1)).not.toBe(draftKey(other, 1))
    expect(draftKey(m, 1)).toBe(draftKey(structuredClone(m), 1))
  })
})
