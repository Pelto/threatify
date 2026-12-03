// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { useStageView } from '../../web/src/useStageView.js'
import { loadModel } from '../../src/model/io.js'
import { ThreatsTab } from '../../web/src/components/ThreatsTab.js'
import { MitigationsTab } from '../../web/src/components/MitigationsTab.js'
import { StageBar } from '../../web/src/components/StageBar.js'
import { EvidenceList } from '../../web/src/components/EvidenceList.js'
import { AgentWorking } from '../../web/src/components/AgentWorking.js'
import { agentWork, awaitingEntries, reviewCounts, threatsGate } from '../../web/src/agentWork.js'
import type { useThreads } from '../../web/src/useThreads.js'

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }))

const threads = (over: Partial<ReturnType<typeof useThreads>> = {}) =>
  ({
    forTarget: vi.fn(), canvasThreads: [], orphans: [], post: vi.fn(async () => {}), resolve: vi.fn(async () => {}),
    decide: vi.fn(async () => {}), preview: null, setPreview: vi.fn(), ...over,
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

const bar = { working: 0, queued: 0, listeningAt: null as string | null, gate: { threatsDone: true }, unresolved: 0, undecided: 0 }
const msg = (id: string, over: object = {}) => ({ id, author: 'user' as const, at: '2026-11-29T10:00:00.000Z', text: 'x', ...over })
const stageEvent = (over: object = {}) => ({ id: 'e-1', toStage: 'threats' as const, at: '2026-11-29T10:00:00.000Z', ...over })
const addThreat = (over: object = {}) => ({
  id: 'ch-1', kind: 'change' as const, reason: 'r', ops: [{ op: 'add' as const, entity: 'threat' as const, value: {} }], ...over,
})
const stageThread = (changes: object[]) => ({
  id: 'th-1', target: { type: 'stage' as const, stage: 'threats' as const }, resolved: false,
  messages: [msg('m-1', { author: 'agent', changes })],
})

describe('StageBar actions', () => {
  it('model stage: the button posts a stage change to threats', () => {
    const onStage = vi.fn()
    render(<StageBar {...bar} stage="model" status="awaiting-user" view="model" onView={() => {}} onStage={onStage} />)
    fireEvent.click(screen.getByRole('button', { name: /model looks right/i }))
    expect(onStage).toHaveBeenCalledWith('threats')
  })

  it('mitigations finishes', () => {
    const onStage = vi.fn()
    render(<StageBar {...bar} stage="mitigations" status="awaiting-user" view="mitigations" onStage={onStage} />)
    fireEvent.click(screen.getByRole('button', { name: /finish/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish anyway' }))
    expect(onStage).toHaveBeenCalledWith('done')
  })

  it('threats gate: disabled with an open threat, enabled when all triaged and the stage answered', async () => {
    const model = await example()
    const open = { ...model, threats: model.threats.map((t, i) => (i === 0 ? { ...t, status: 'open' as const } : t)) }
    const triaged = { ...model, threats: model.threats.map(t => ({ ...t, status: 'mitigate' as const })) }
    const answered = { threads: [], events: [stageEvent({ answeredBy: 'm-1' })] }
    expect(threatsGate(open, answered)).toBe(false)
    expect(threatsGate(triaged, { threads: [], events: [stageEvent()] })).toBe(false) // stage not answered
    expect(threatsGate(triaged, answered)).toBe(true)
    expect(threatsGate(triaged, { threads: [stageThread([addThreat()])], events: answered.events } as never)).toBe(false) // undecided add-threat
    expect(threatsGate(triaged, { threads: [stageThread([addThreat({ decision: { decision: 'reject', at: 'x' } })])], events: answered.events } as never)).toBe(true)
    const onStage = vi.fn()
    const { rerender } = render(<StageBar {...bar} gate={{ threatsDone: false }} stage="threats" status="awaiting-user" view="threats" onStage={onStage} />)
    const btn = () => screen.getByRole('button', { name: /threats triaged/i }) as HTMLButtonElement
    expect(btn().disabled).toBe(true)
    rerender(<StageBar {...bar} stage="threats" status="awaiting-user" view="threats" onStage={onStage} />)
    fireEvent.click(btn())
    expect(onStage).toHaveBeenCalledWith('mitigations')
  })

  describe('Finish confirmation', () => {
    const finishBar = (over: Record<string, unknown>, onStage = vi.fn()) => {
      render(<StageBar {...bar} stage="mitigations" status="awaiting-user" view="mitigations" onStage={onStage} {...over} />)
      return onStage
    }

    it('counts are shown on the button, which stays enabled', () => {
      finishBar({ unresolved: 2, undecided: 1 })
      const finish = screen.getByRole('button', { name: /finish/i }) as HTMLButtonElement
      expect(finish.textContent).toContain('2 unresolved')
      expect(finish.textContent).toContain('1 undecided')
      expect(finish.disabled).toBe(false)
    })

    it('warns about what will be lost and does not post until confirmed', () => {
      const onStage = finishBar({ unresolved: 3, undecided: 2 })
      fireEvent.click(screen.getByRole('button', { name: /^finish/i }))
      const dialog = screen.getByRole('alertdialog')
      expect(dialog.textContent).toContain('2 proposed changes are still undecided and will not be applied.')
      expect(dialog.textContent).toContain('3 threads are still open.')
      expect(dialog.textContent).toContain('the page becomes read-only')
      expect(onStage).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Finish anyway' }))
      fireEvent.click(screen.getByRole('button', { name: 'Finish anyway' }))
      expect(onStage).toHaveBeenCalledWith('done')
    })

    it('uses singular wording', () => {
      finishBar({ unresolved: 1, undecided: 1 })
      fireEvent.click(screen.getByRole('button', { name: /^finish/i }))
      const t = screen.getByRole('alertdialog').textContent
      expect(t).toContain('1 proposed change is still undecided')
      expect(t).toContain('1 thread is still open.')
    })

    it('Keep reviewing and Escape close it without posting', () => {
      const onStage = finishBar({ unresolved: 1, undecided: 0 })
      fireEvent.click(screen.getByRole('button', { name: /^finish/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Keep reviewing' }))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /^finish/i }))
      fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(onStage).not.toHaveBeenCalled()
    })

    it('with nothing outstanding it still asks, lightly', () => {
      const onStage = finishBar({ unresolved: 0, undecided: 0 })
      fireEvent.click(screen.getByRole('button', { name: /^finish/i }))
      const t = screen.getByRole('alertdialog').textContent!
      expect(t).toContain('Finishing ends the review; the page becomes read-only.')
      expect(t).not.toContain('undecided')
      expect(onStage).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Finish anyway' }))
      expect(onStage).toHaveBeenCalledWith('done')
    })

    it('other stage actions post immediately', () => {
      const onStage = finishBar({ stage: 'model', view: 'model', unresolved: 2 })
      fireEvent.click(screen.getByRole('button', { name: /model looks right/i }))
      expect(onStage).toHaveBeenCalledWith('threats')
    })
  })

  it('later tabs are disabled; an earlier tab switches view and offers Return', () => {
    const onView = vi.fn()
    const onStage = vi.fn()
    const { rerender } = render(<StageBar {...bar} stage="threats" status="awaiting-user" view="threats" onView={onView} onStage={onStage} />)
    expect((screen.getByRole('button', { name: 'Mitigations' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    expect(onView).toHaveBeenCalledWith('model')
    rerender(<StageBar {...bar} stage="threats" status="awaiting-user" view="model" onView={onView} onStage={onStage} />)
    fireEvent.click(screen.getByRole('button', { name: 'Return to Model' }))
    expect(onStage).toHaveBeenCalledWith('model')
  })

  it('done stage has no actions', () => {
    render(<StageBar {...bar} stage="done" status="awaiting-user" view="model" />)
    expect(screen.queryByRole('button', { name: /return to/i })).toBeNull()
  })
})

describe('threads awaiting the user', () => {
  const at = (n: number) => `2026-11-29T10:0${n}:00.000Z`
  const answered = (id: string, target: object, text: string, n = 1, over: object = {}) => ({
    id, target, resolved: false,
    messages: [msg(`${id}-q`, { answeredBy: `${id}-a`, at: at(0) }), msg(`${id}-a`, { author: 'agent', text, at: at(n) })], ...over,
  })

  it('awaitingEntries labels each awaiting thread with where it lives and the first line of the reply', async () => {
    const model = await example()
    const t1 = model.threats.find(t => t.id === 'T1')!
    const m1 = model.mitigations[0]!
    t1.status = 'open'
    const f = {
      threads: [
        answered('th-1', { type: 'element', id: 'orders-fn' }, '\n## It runs in a VPC\nmore detail', 1),
        answered('th-2', { type: 'threat', id: 'T1' }, 'Yes', 2),
        answered('th-3', { type: 'mitigation', id: m1.id }, 'Use a WAF', 3),
        answered('th-4', { type: 'canvas', x: 1, y: 2 }, 'That gap is fine', 4),
        answered('th-5', { type: 'stage', stage: 'threats' }, 'Threats are in', 5),
        answered('th-6', { type: 'element', id: 'gone-fn' }, 'orphan', 6), // not in the model
        answered('th-7', { type: 'element', id: 'api-gw' }, 'resolved', 7, { resolved: true }),
        { id: 'th-8', target: { type: 'flow', id: 'f1' }, resolved: false, messages: [msg('th-8-q')] }, // waiting for the agent
      ],
      events: [],
    }
    expect(awaitingEntries(model, f as never)).toEqual([
      { id: 'th-5', label: 'threats stage', excerpt: 'Threats are in', stage: 'threats' },
      { id: 'th-4', label: 'Canvas pin', excerpt: 'That gap is fine', stage: 'model' },
      { id: 'th-3', label: `${m1.id} · ${m1.title}`, excerpt: 'Use a WAF', stage: 'mitigations' },
      { id: 'th-2', label: `T1 · ${t1.title}`, excerpt: 'Yes', stage: 'threats' },
      { id: 'th-1', label: 'element orders-fn', excerpt: 'It runs in a VPC', stage: 'model' },
    ])
    t1.status = 'accepted' // triage resolves a threat thread
    expect(awaitingEntries(model, f as never).map(e => e.id)).not.toContain('th-2')
  })

  it('awaitingEntries leaves out a stage thread while its stage change is still being answered', async () => {
    const model = await example()
    const f = { threads: [answered('th-5', { type: 'stage', stage: 'threats' }, 'partial', 1)], events: [stageEvent()] }
    expect(awaitingEntries(model, f as never)).toEqual([])
  })

  const entries = [
    { id: 'th-1', label: 'element orders-fn', excerpt: 'It runs in a VPC', stage: 'model' as const },
    { id: 'th-2', label: 'M1 · Add a WAF', excerpt: 'Use a WAF', stage: 'mitigations' as const },
  ]

  it('StageBar shows no indicator when nothing awaits the user', () => {
    render(<StageBar {...bar} stage="threats" status="awaiting-user" view="threats" awaiting={[]} />)
    expect(screen.queryByRole('button', { name: /awaiting you/i })).toBeNull()
  })

  it('StageBar indicator toggles a list; an entry navigates; unreachable stages are disabled', () => {
    const onAwaiting = vi.fn()
    render(<StageBar {...bar} stage="threats" status="awaiting-user" view="threats" awaiting={entries} onAwaiting={onAwaiting} />)
    const toggle = screen.getByRole('button', { name: '2 awaiting you' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('region', { name: 'Threads awaiting you' })).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const list = screen.getByRole('region', { name: 'Threads awaiting you' })
    const later = within(list).getByRole('button', { name: /M1 · Add a WAF/ }) as HTMLButtonElement
    expect(later.disabled).toBe(true) // the Mitigations stage is not reached yet
    fireEvent.click(within(list).getByRole('button', { name: /element orders-fn.*It runs in a VPC/ }))
    expect(onAwaiting).toHaveBeenCalledWith('th-1')
    expect(screen.queryByRole('region', { name: 'Threads awaiting you' })).toBeNull() // closes after navigating
  })

  it('StageBar list closes on Escape', () => {
    render(<StageBar {...bar} stage="mitigations" status="awaiting-user" view="mitigations" awaiting={entries} />)
    fireEvent.click(screen.getByRole('button', { name: '2 awaiting you' }))
    fireEvent.keyDown(screen.getByRole('region', { name: 'Threads awaiting you' }), { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Threads awaiting you' })).toBeNull()
  })
})

describe('header listening state', () => {
  afterEach(() => vi.useRealTimers())
  it('shows "not listening" once the heartbeat is older than 30 s, re-evaluated on an interval', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-29T10:00:30.000Z'))
    const listeningAt = '2026-11-29T10:00:10.000Z' // 20 s old
    render(<StageBar {...bar} stage="model" status="agent-working" working={1} queued={1} listeningAt={listeningAt} />)
    expect(screen.queryByText('Agent is not listening')).toBeNull()
    act(() => { vi.advanceTimersByTime(15_000) })
    expect(screen.getByText('Agent is not listening')).toBeTruthy()
  })
  it('does not warn while the agent works on items it already picked up', () => {
    render(<StageBar {...bar} stage="model" status="agent-working" working={1} queued={0} listeningAt={null} />)
    expect(screen.getByText('Agent is working on 1 item…')).toBeTruthy()
    expect(screen.queryByText('Agent is not listening')).toBeNull()
  })
  it('shows it at once when never listening, and not when nothing is queued', () => {
    const { rerender } = render(<StageBar {...bar} stage="model" status="agent-working" working={2} queued={2} listeningAt={null} />)
    expect(screen.getByText('Agent is not listening')).toBeTruthy()
    rerender(<StageBar {...bar} stage="model" status="awaiting-user" working={0} listeningAt={null} />)
    expect(screen.queryByText('Agent is not listening')).toBeNull()
  })
})

it('hides triage buttons on mitigated threats but keeps the thread', async () => {
  const model = await example()
  const id = model.threats.find(t => t.status === 'mitigated')!.id
  render(<ThreatsTab model={model} threads={threads()} onTriage={async () => {}} />)
  const card = document.querySelector(`[data-threat="${id}"]`) as HTMLElement
  expect(card.querySelector('button[data-action]')).toBeNull()
  expect(card.querySelector('textarea[aria-label="Reply"]')).not.toBeNull()
})

describe('useStageView', () => {
  it('follows the server stage and selects threats', () => {
    const setSelection = vi.fn()
    const { result, rerender } = renderHook(({ stage }) => useStageView(stage, setSelection), { initialProps: { stage: 'model' as const } as { stage: 'model' | 'threats' } })
    expect(result.current.view).toBe('model')
    rerender({ stage: 'threats' })
    expect(result.current.view).toBe('threats')
    act(() => result.current.setView('model'))
    act(() => result.current.selectThreat('T1', true))
    expect(setSelection).toHaveBeenCalledWith({ kind: 'threat', id: 'T1' })
    expect(result.current.view).toBe('threats')
  })
})

describe('agent working on a stage change (issue #2)', () => {
  const current = (over: object) => ({ stage: 'model', status: 'agent-working', working: 1, ...over }) as never

  describe('agentWork', () => {
    it('returns the pending stage change while the agent works', () => {
      expect(agentWork(current({ pendingStage: { toStage: 'threats', since: '2026-11-29T10:00:00.000Z' } }))).toEqual({ toStage: 'threats', since: '2026-11-29T10:00:00.000Z' })
    })
    it('has no toStage for plain messages', () => {
      expect(agentWork(current({}))).toEqual({})
    })
    it('is undefined when nothing is queued', () => {
      expect(agentWork(current({ status: 'awaiting-user', working: 0 }))).toBeUndefined()
    })
  })

  it('reviewCounts counts open threads and undecided changes', async () => {
    const model = await example()
    const f = {
      threads: [
        stageThread([addThreat(), addThreat({ id: 'ch-2', decision: { decision: 'accept', at: 'x' } }), addThreat({ id: 'ch-3', stale: { error: 'e', at: 'x' } })]),
        { id: 'th-2', target: { type: 'element' as const, id: 'api-gw' }, resolved: true, messages: [msg('m-2')] },
      ],
      events: [],
    }
    expect(reviewCounts(model, f as never)).toEqual({ unresolved: 1, undecided: 1 })
  })

  it('reviewCounts ignores orphan threads', async () => {
    const model = await example()
    const f = { threads: [{ ...stageThread([addThreat()]), id: 'th-9', target: { type: 'element' as const, id: 'gone' }, resolved: false }], events: [] }
    expect(reviewCounts(model, f as never)).toEqual({ unresolved: 0, undecided: 0 })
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
})
