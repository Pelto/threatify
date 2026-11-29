// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { loadModel } from '../../src/model/io.js'
import type { Proposal } from '../../src/proposal/schema.js'
import { ProposalView } from '../../web/src/components/ProposalView.js'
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
    const bad: Proposal = { round: 1, items: [{ id: 'q', kind: 'change', reason: 'r', ops: [{ op: 'remove', entity: 'flow', id: 'nope' }] }] }
    expect(previewOf(m, bad, []).ok).toBe(false)
  })
})
