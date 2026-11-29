// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { CommentPanel } from '../../web/src/components/CommentPanel.js'
import { useStageView } from '../../web/src/useStageView.js'
import { draftKey } from '../../web/src/useComments.js'
import { loadModel } from '../../src/model/io.js'
import { ThreatsTab } from '../../web/src/components/ThreatsTab.js'
import { MitigationsTab } from '../../web/src/components/MitigationsTab.js'
import { StageBar } from '../../web/src/components/StageBar.js'
import { EvidenceList } from '../../web/src/components/EvidenceList.js'

afterEach(cleanup)

async function example() {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  return r.model
}

describe('ThreatsTab', () => {
  it('groups threats by status', async () => {
    const model = await example()
    render(<ThreatsTab model={model} pendingTriage={[]} onTriage={() => {}} onComment={() => {}} />)
    for (const h of ['Open', 'Mitigate', 'Mitigated']) expect(screen.getByRole('heading', { name: h })).toBeTruthy()
  })

  it('requires a rationale to accept a risk', async () => {
    const model = await example()
    const onTriage = vi.fn()
    render(<ThreatsTab model={model} pendingTriage={[]} onTriage={onTriage} onComment={() => {}} />)
    const card = document.querySelector('[data-threat="T1"]') as HTMLElement
    fireEvent.click(card.querySelector('button[data-action="accepted"]')!)
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }))
    expect(onTriage).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/rationale/i), { target: { value: 'low value data' } })
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }))
    expect(onTriage).toHaveBeenCalledWith({ threat: 'T1', status: 'accepted', rationale: 'low value data' })
  })

  it('Mitigate needs no rationale and a card click selects the threat', async () => {
    const model = await example()
    const onTriage = vi.fn()
    const onSelect = vi.fn()
    render(<ThreatsTab model={model} pendingTriage={[]} onTriage={onTriage} onComment={() => {}} onSelect={onSelect} />)
    const card = document.querySelector('[data-threat="T1"]') as HTMLElement
    fireEvent.click(card.querySelector('button[data-action="mitigate"]')!)
    expect(onTriage).toHaveBeenCalledWith({ threat: 'T1', status: 'mitigate' })
    fireEvent.click(card)
    expect(onSelect).toHaveBeenCalledWith('T1')
  })
})

describe('MitigationsTab', () => {
  it('clicking a linked threat id selects it', async () => {
    const model = await example()
    const onSelectThreat = vi.fn()
    render(<MitigationsTab model={model} onComment={() => {}} onSelectThreat={onSelectThreat} />)
    const m = model.mitigations[0]!
    fireEvent.click(screen.getAllByRole('button', { name: m.threats[0]! })[0]!)
    expect(onSelectThreat).toHaveBeenCalledWith(m.threats[0])
  })
})

describe('EvidenceList', () => {
  it('labels evidence kinds', () => {
    const { container } = render(<EvidenceList items={[{ kind: 'asserted', reason: 'told by owner' }]} />)
    expect(container.querySelector('[data-evidence="asserted"]')?.textContent).toContain('told by owner')
  })
})

describe('StageBar actions', () => {
  it('model stage: the button submits a stage change to threats with pending items', () => {
    const onSubmit = vi.fn()
    const comments = [{ id: 'c1', target: { type: 'canvas' as const }, text: 'x' }]
    render(<StageBar stage="model" status="awaiting-user" view="model" comments={comments} triage={[]} onView={() => {}} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: /model looks right/i }))
    expect(onSubmit).toHaveBeenCalledWith({ type: 'stage-change', toStage: 'threats', comments, triage: [] })
  })

  it('threats and mitigations stages offer their buttons; mitigations finishes', () => {
    const onSubmit = vi.fn()
    const { rerender } = render(<StageBar stage="threats" status="awaiting-user" view="threats" onView={() => {}} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: /threats triaged/i }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ toStage: 'mitigations' }))
    rerender(<StageBar stage="mitigations" status="awaiting-user" view="mitigations" onView={() => {}} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: /finish/i }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ toStage: 'done' }))
  })

  it('action buttons are disabled unless awaiting-user', () => {
    render(<StageBar stage="model" status="agent-working" view="model" onView={() => {}} onSubmit={() => {}} />)
    expect((screen.getByRole('button', { name: /model looks right/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('later tabs are disabled; an earlier tab switches view and offers Return', () => {
    const onView = vi.fn()
    const onSubmit = vi.fn()
    const { rerender } = render(<StageBar stage="threats" status="awaiting-user" view="threats" onView={onView} onSubmit={onSubmit} />)
    expect((screen.getByRole('button', { name: 'Mitigations' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    expect(onView).toHaveBeenCalledWith('model')
    rerender(<StageBar stage="threats" status="awaiting-user" view="model" onView={onView} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: /return to model/i }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ type: 'stage-change', toStage: 'model' }))
  })
})

describe('fix round 1', () => {
  it('pressed triage button toggles off and the pending note has undo', async () => {
    const model = await example()
    const onClear = vi.fn()
    render(<ThreatsTab model={model} pendingTriage={[{ threat: 'T1', status: 'mitigate' }]} onTriage={() => {}} onClear={onClear} onComment={() => {}} />)
    const card = document.querySelector('[data-threat="T1"]') as HTMLElement
    fireEvent.click(card.querySelector('button[data-action="mitigate"]')!)
    expect(onClear).toHaveBeenCalledWith('T1')
    fireEvent.click(screen.getByRole('button', { name: /undo/i }))
    expect(onClear).toHaveBeenCalledTimes(2)
  })

  it('hides triage buttons on mitigated threats but keeps Comment', async () => {
    const model = await example()
    const id = model.threats.find(t => t.status === 'mitigated')!.id
    render(<ThreatsTab model={model} pendingTriage={[]} onTriage={() => {}} onComment={() => {}} />)
    const card = document.querySelector(`[data-threat="${id}"]`) as HTMLElement
    expect(card.querySelector('button[data-action]')).toBeNull()
    expect(card.textContent).toContain('Comment')
  })

  it('Send is enabled by triage alone and labelled with counts', () => {
    const onSend = vi.fn()
    render(<CommentPanel pending={[]} triageCount={1} onRemove={() => {}} onSend={onSend} disabled={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send to agent (0 comments, 1 triage)' }))
    expect(onSend).toHaveBeenCalledOnce()
  })

  it('StageBar shows unsent count and Return mentions pending', () => {
    const triage = [{ threat: 'T1', status: 'mitigate' as const }]
    render(<StageBar stage="threats" status="awaiting-user" view="model" triage={triage} onView={() => {}} onSubmit={() => {}} />)
    expect(screen.getByText('1 unsent')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Return to Model (sends 1 pending)' })).toBeTruthy()
  })

  it('done stage has no actions', () => {
    render(<StageBar stage="done" status="awaiting-user" view="model" onView={() => {}} onSubmit={() => {}} />)
    expect(screen.queryByRole('button', { name: /return to/i })).toBeNull()
  })

  describe('useStageView', () => {
    const comments = { pending: [], send: vi.fn(async () => true) } as never
    it('restores triage from storage and drops stale ids', async () => {
      const model = await example()
      const key = `${draftKey(model, 1)}:triage`
      localStorage.setItem(key, JSON.stringify([{ threat: 'T1', status: 'mitigate' }, { threat: 'T99', status: 'mitigate' }]))
      const { result } = renderHook(() => useStageView('threats', comments, () => {}, model, 1))
      await waitFor(() => expect(result.current.triage).toEqual([{ threat: 'T1', status: 'mitigate' }]))
      await waitFor(() => expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ threat: 'T1', status: 'mitigate' }]))
      localStorage.clear()
    })
    it('submit omits stale triage', async () => {
      const model = await example()
      const send = vi.fn(async () => true)
      const { result } = renderHook(() => useStageView('threats', { pending: [], send } as never, () => {}, model, 1))
      act(() => result.current.onTriage({ threat: 'T99', status: 'mitigate' }))
      await act(() => result.current.submit({ type: 'comments' }))
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ triage: [] }))
      localStorage.clear()
    })
  })
})
