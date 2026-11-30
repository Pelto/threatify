// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useStageView } from '../../web/src/useStageView.js'
import { draftKey } from '../../web/src/useComments.js'
import { loadModel } from '../../src/model/io.js'
import { ThreatsTab } from '../../web/src/components/ThreatsTab.js'
import { MitigationsTab } from '../../web/src/components/MitigationsTab.js'
import { StageBar } from '../../web/src/components/StageBar.js'
import { EvidenceList } from '../../web/src/components/EvidenceList.js'
import { AgentWorking } from '../../web/src/components/AgentWorking.js'
import { agentWork } from '../../web/src/agentWork.js'
import type { useThreads } from '../../web/src/useThreads.js'

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }))

const threads = (over: Partial<ReturnType<typeof useThreads>> = {}) =>
  ({
    forTarget: vi.fn(), canvasThreads: [], orphans: [], post: vi.fn(async () => {}), resolve: vi.fn(async () => {}),
    decide: vi.fn(async () => {}), error: null, preview: null, setPreview: vi.fn(), ...over,
  }) as ReturnType<typeof useThreads>

afterEach(cleanup)

async function example() {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  return r.model
}

describe('ThreatsTab', () => {
  it('groups threats by status', async () => {
    const model = await example()
    render(<ThreatsTab model={model} threads={threads()} onTriage={async () => {}} />)
    for (const h of ['Open', 'Mitigate', 'Mitigated']) expect(screen.getByRole('heading', { name: h })).toBeTruthy()
  })

  it('requires a rationale to accept a risk', async () => {
    const model = await example()
    const onTriage = vi.fn(async () => {})
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} />)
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
    const onTriage = vi.fn(async () => {})
    const onSelect = vi.fn()
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} onSelect={onSelect} />)
    const card = document.querySelector('[data-threat="T1"]') as HTMLElement
    fireEvent.click(card.querySelector('button[data-action="mitigate"]')!)
    expect(onTriage).toHaveBeenCalledWith({ threat: 'T1', status: 'mitigate' })
    fireEvent.click(card)
    expect(onSelect).toHaveBeenCalledWith('T1')
  })

  it('Mitigate closes an open rationale box', async () => {
    const model = await example()
    const onTriage = vi.fn(async () => {})
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} />)
    const card = document.querySelector('[data-threat="T1"]') as HTMLElement
    fireEvent.click(card.querySelector('button[data-action="accepted"]')!)
    expect(screen.getByLabelText(/rationale/i)).toBeTruthy()
    fireEvent.click(card.querySelector('button[data-action="mitigate"]')!)
    expect(screen.queryByLabelText(/rationale/i)).toBeNull()
    expect(onTriage).toHaveBeenCalledWith({ threat: 'T1', status: 'mitigate' })
  })
})

describe('threat and mitigation threads', () => {
  it('Mitigate calls onTriage immediately and shows no pending note', async () => {
    const model = await example()
    const onTriage = vi.fn(async () => {})
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} />)
    fireEvent.click(document.querySelector('[data-threat="T1"] button[data-action="mitigate"]')!)
    expect(onTriage).toHaveBeenCalledOnce()
    expect(onTriage).toHaveBeenCalledWith({ threat: 'T1', status: 'mitigate' })
    expect(document.querySelector('.pending-triage')).toBeNull()
  })

  it('pressed state follows model status', async () => {
    const model = await example()
    const t = model.threats.find(x => x.status === 'open')!
    const as = (status: typeof t.status) => ({ ...model, threats: model.threats.map(x => (x.id === t.id ? { ...x, status } : x)) })
    const pressed = () => ['mitigate', 'accepted', 'not-applicable'].map(a => document.querySelector(`[data-threat="${t.id}"] button[data-action="${a}"]`)?.getAttribute('aria-pressed'))
    const { rerender } = render(<ThreatsTab model={as('open')} threads={threads()} onTriage={async () => {}} />)
    expect(pressed()).toEqual(['false', 'false', 'false'])
    rerender(<ThreatsTab model={as('accepted')} threads={threads()} onTriage={async () => {}} />)
    expect(pressed()).toEqual(['false', 'true', 'false'])
    rerender(<ThreatsTab model={as('mitigate')} threads={threads()} onTriage={async () => {}} />)
    expect(pressed()).toEqual(['true', 'false', 'false'])
  })

  it('each threat card has its thread with Explain', async () => {
    const model = await example()
    const forTarget = vi.fn()
    render(<ThreatsTab model={model} threads={threads({ forTarget })} onTriage={async () => {}} />)
    for (const t of model.threats) {
      const card = document.querySelector(`[data-threat="${t.id}"]`)!
      expect(card.querySelector('.thread')).not.toBeNull()
      expect(forTarget).toHaveBeenCalledWith({ type: 'threat', id: t.id })
    }
    const card = document.querySelector('[data-threat="T1"]')!
    expect(card.querySelector('.thread')!.textContent).toContain('Explain')
  })

  it('each mitigation card has its thread', async () => {
    const model = await example()
    const forTarget = vi.fn()
    render(<MitigationsTab model={model} threads={threads({ forTarget })} />)
    for (const m of model.mitigations) {
      expect(document.querySelector(`[data-mitigation="${m.id}"] .thread`)).not.toBeNull()
      expect(forTarget).toHaveBeenCalledWith({ type: 'mitigation', id: m.id })
    }
  })
})

describe('triage failures and in-flight guard', () => {
  it('a rejected accept keeps the rationale box and text and shows the error', async () => {
    const model = await example()
    const onTriage = vi.fn(async () => { throw new Error('rationale required') })
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} />)
    const card = document.querySelector('[data-threat="T1"]') as HTMLElement
    fireEvent.click(card.querySelector('button[data-action="accepted"]')!)
    fireEvent.change(screen.getByLabelText(/rationale/i), { target: { value: 'because' } })
    fireEvent.click(screen.getByRole('button', { name: /confirm/i }))
    await waitFor(() => expect(screen.getByText('rationale required')).toBeTruthy())
    expect((screen.getByLabelText(/rationale/i) as HTMLTextAreaElement).value).toBe('because')
  })

  it('a rejected Mitigate is handled and shown on the card', async () => {
    const model = await example()
    const onTriage = vi.fn(async () => { throw new Error('network down') })
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} />)
    fireEvent.click(document.querySelector('[data-threat="T1"] button[data-action="mitigate"]')!)
    await waitFor(() => expect(screen.getByText('network down')).toBeTruthy())
  })

  it('buttons are disabled while a triage is in flight', async () => {
    const model = await example()
    let finish!: () => void
    const onTriage = vi.fn(() => new Promise<void>(r => { finish = r }))
    render(<ThreatsTab model={model} threads={threads()} onTriage={onTriage} />)
    const btn = document.querySelector('[data-threat="T1"] button[data-action="mitigate"]') as HTMLButtonElement
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(onTriage).toHaveBeenCalledOnce()
    expect(btn.disabled).toBe(true)
    finish()
    await waitFor(() => expect(btn.disabled).toBe(false))
  })
})

describe('MitigationsTab', () => {
  it('clicking a linked threat id selects it', async () => {
    const model = await example()
    const onSelectThreat = vi.fn()
    render(<MitigationsTab model={model} threads={threads()} onSelectThreat={onSelectThreat} />)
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
  it('hides triage buttons on mitigated threats but keeps the thread', async () => {
    const model = await example()
    const id = model.threats.find(t => t.status === 'mitigated')!.id
    render(<ThreatsTab model={model} threads={threads()} onTriage={async () => {}} />)
    const card = document.querySelector(`[data-threat="${id}"]`) as HTMLElement
    expect(card.querySelector('button[data-action]')).toBeNull()
    expect(card.querySelector('textarea[aria-label="Reply"]')).not.toBeNull()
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

describe('agent working on a stage change (issue #2)', () => {
  const round = (n: number, type: 'comments' | 'stage-change', toStage?: 'threats' | 'mitigations' | 'done' | 'model', extra: object = {}) =>
    ({ round: n, dir: `review/round-0${n}`, submission: { round: n, stage: 'model', type, ...(toStage ? { toStage } : {}), submittedAt: '2026-11-29T10:00:00.000Z', comments: [], triage: [] }, ...extra }) as never

  describe('agentWork', () => {
    it('returns the pending stage change while the agent works', () => {
      expect(agentWork('agent-working', [round(1, 'stage-change', 'threats')])).toEqual({ toStage: 'threats', since: '2026-11-29T10:00:00.000Z' })
      expect(agentWork('drafting', [round(1, 'stage-change', 'mitigations')])).toEqual({ toStage: 'mitigations', since: '2026-11-29T10:00:00.000Z' })
    })
    it('has no toStage for a comment round', () => {
      expect(agentWork('agent-working', [round(1, 'comments')])).toEqual({ since: '2026-11-29T10:00:00.000Z' })
    })
    it('is undefined when the agent is not working', () => {
      expect(agentWork('awaiting-decisions', [round(1, 'stage-change', 'threats')])).toBeUndefined()
      expect(agentWork('awaiting-user', [round(1, 'stage-change', 'threats')])).toBeUndefined()
      expect(agentWork('drafting', [])).toEqual({})
    })
  })

  const empty = async () => ({ ...(await example()), threats: [], mitigations: [] })

  it('ThreatsTab shows a spinner instead of the empty state and zero counts', async () => {
    render(<ThreatsTab model={await empty()} threads={threads()} onTriage={async () => {}} working />)
    expect(screen.getByRole('status').textContent).toBe('Agent is identifying threats…')
    expect(screen.queryByText('No threats proposed yet.')).toBeNull()
    expect(document.querySelector('.threats .sum')).toBeNull()
  })

  it('ThreatsTab shows the empty state only when the agent is not working', async () => {
    render(<ThreatsTab model={await empty()} threads={threads()} onTriage={async () => {}} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('No threats proposed yet.')).toBeTruthy()
    expect(document.querySelector('.threats .sum')).not.toBeNull()
  })

  it('ThreatsTab keeps existing threats listed under the spinner', async () => {
    render(<ThreatsTab model={await example()} threads={threads()} onTriage={async () => {}} working />)
    expect(screen.getByRole('status').textContent).toBe('Agent is identifying threats…')
    expect(document.querySelector('[data-threat="T1"]')).not.toBeNull()
  })

  it('MitigationsTab shows a spinner instead of the empty state', async () => {
    const { rerender } = render(<MitigationsTab model={await empty()} threads={threads()} working />)
    expect(screen.getByRole('status').textContent).toBe('Agent is proposing mitigations…')
    expect(screen.queryByText('No mitigations proposed yet.')).toBeNull()
    rerender(<MitigationsTab model={await empty()} threads={threads()} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('No mitigations proposed yet.')).toBeTruthy()
  })

  it('the spinner counts elapsed time since the submission', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-11-29T10:00:05.000Z'))
      render(<AgentWorking label="Agent is identifying threats…" since="2026-11-29T10:00:00.000Z" />)
      expect(screen.getByText('0:05 elapsed')).toBeTruthy()
      act(() => vi.advanceTimersByTime(60_000))
      expect(screen.getByText('1:05 elapsed')).toBeTruthy()
      act(() => vi.advanceTimersByTime(3_600_000))
      expect(screen.getByText('1:01:05 elapsed')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('the spinner omits the counter without a valid start time', () => {
    render(<AgentWorking label="Agent is identifying threats…" />)
    expect(screen.queryByText(/elapsed/)).toBeNull()
  })

  it('StageBar status text names the stage the agent is working towards', () => {
    const { rerender } = render(<StageBar stage="threats" status="agent-working" toStage="threats" />)
    expect(screen.getByText('Agent is identifying threats…')).toBeTruthy()
    rerender(<StageBar stage="mitigations" status="agent-working" toStage="mitigations" />)
    expect(screen.getByText('Agent is proposing mitigations…')).toBeTruthy()
    rerender(<StageBar stage="threats" status="agent-working" />)
    expect(screen.getByText('Agent is working on your comments…')).toBeTruthy()
    rerender(<StageBar stage="threats" status="awaiting-user" toStage="threats" />)
    expect(screen.getByText('Waiting for you')).toBeTruthy()
  })
})
