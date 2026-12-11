import { useEffect, useMemo, useState } from 'react'
import type { PositionedDiagram } from '@core/render/layout.js'
import { buildVisibleGraph } from '@core/render/graph.js'
import { threatBadges } from '@core/render/svg.js'
import type { CanvasTarget, Thread as ThreadData, ThreadTarget } from '@core/review/threads.js'
import { Diagram } from './components/Diagram.js'
import { Inspector, Section } from './components/Inspector.js'
import { ThreatsTab } from './components/ThreatsTab.js'
import { MitigationsTab } from './components/MitigationsTab.js'
import { StageBar } from './components/StageBar.js'
import { Thread } from './components/Thread.js'
import { DraftFeed, DraftReady, draftHighlight } from './components/DraftFeed.js'
import { threadInModel } from '@core/review/threadModel.js'
import { useThreads } from './useThreads.js'
import { postStage, postTriage } from './api.js'
import { threatHighlight, useStageView } from './useStageView.js'
import { agentWork, awaitingEntries, reviewCounts } from './agentWork.js'
import { threatsBlockers } from '@core/review/threadModel.js'
import { canvasTarget, canvasThreadAt, threadPins } from './pins.js'
import { previewOf } from './proposalPreview.js'
import { useLayout, useWorkspace, type Selection } from './useWorkspace.js'

/** Scrolls the card with `data-<attr>="<id>"` into view, if it is rendered. */
function scrollToCard(attr: 'threat' | 'mitigation', id: string) {
  const card = Array.from(document.querySelectorAll<HTMLElement>(`[data-${attr}]`)).find(e => e.dataset[attr] === id)
  card?.scrollIntoView?.({ block: 'nearest' })
}

const targetLabel = (t: ThreadTarget): string =>
  t.type === 'canvas' ? (t.anchor ? `Canvas pin near ${t.anchor.id}` : `Canvas (${t.x}, ${t.y})`) : t.type === 'stage' ? `${t.stage} stage` : `${t.type} ${t.id}`

export function App() {
  const { state, error } = useWorkspace()
  const [selection, setSelection] = useState<Selection>(null)
  const { layout, nudge, toggleGroup, error: layoutError } = useLayout(state?.layout)

  const [diagram, setDiagram] = useState<PositionedDiagram | null>(null)
  /** The canvas target (point, anchor, context) a new thread is being composed for, or the id of the canvas thread being shown. */
  const [composer, setComposer] = useState<CanvasTarget | null>(null)
  const [canvasThread, setCanvasThread] = useState<string | null>(null)
  const [stageError, setStageError] = useState<string | null>(null)
  /** A threat or mitigation card to scroll to once its tab has rendered. */
  const [scrollTo, setScrollTo] = useState<{ attr: 'threat' | 'mitigation'; id: string } | null>(null)
  const status = state?.current.status ?? 'drafting'
  const live = state?.model ?? null
  const draft = state?.draft ?? null
  const drafting = status === 'drafting'
  const threads = useThreads(state)
  const onTriage = async (t: Parameters<typeof postTriage>[0]) => { await postTriage(t) } // rejects on failure; the card shows the error
  const preview = live && threads.preview ? previewOf(live, threads.preview) : null
  const previewing = preview?.ok ? preview : null
  const model = previewing?.model ?? live
  const sv = useStageView(state?.current.stage, setSelection)
  const showBadges = sv.view === 'threats' || sv.view === 'mitigations'
  const badges = useMemo(() => (showBadges && model && layout ? threatBadges(model, buildVisibleGraph(model, layout)) : undefined), [showBadges, model, layout])
  const allThreads = state?.threads.threads
  const canvasThreads = threads.canvasThreads
  useEffect(() => {
    if (!scrollTo) return
    scrollToCard(scrollTo.attr, scrollTo.id)
    setScrollTo(null)
  }, [scrollTo])
  const pins = useMemo(() => {
    // Pin rule: element/flow/boundary threads are shown only while unresolved (the item itself stays selectable);
    // canvas threads have no other way to be reached, so they always keep a pin, drawn muted once resolved.
    const items = (allThreads ?? []).filter(t => !t.resolved && (t.target.type === 'element' || t.target.type === 'flow' || t.target.type === 'boundary'))
    return threadPins(diagram, [...items, ...canvasThreads])
  }, [diagram, allThreads, canvasThreads])

  if (!state) return <div className="boot">{error ? `Cannot reach the server: ${error}` : 'Loading…'}</div>
  const { issues, current } = state
  const work = agentWork(current)
  const readOnly = current.stage === 'done'
  const counts = reviewCounts(live, state.threads)
  const blockers = live ? threatsBlockers(live, state.threads) : null
  // a finished review is read-only and a draft cannot be answered yet, so nothing awaits the user then
  const awaiting = readOnly || drafting ? [] : awaitingEntries(live, state.threads)
  const stageTarget: ThreadTarget = { type: 'stage', stage: sv.view }
  const itemTarget: ThreadTarget | null =
    selection && selection.kind !== 'threat' && selection.kind !== 'mitigation' ? { type: selection.kind, id: selection.id } : null
  const shownCanvas: ThreadData | undefined = canvasThread ? state.threads.threads.find(t => t.id === canvasThread) : undefined
  const itemGone = itemTarget !== null && live !== null && !threadInModel(live, itemTarget)
  // the first post in a new canvas thread turns the composer into that thread
  const composerActions = { ...threads, post: async (...a: Parameters<typeof threads.post>) => {
    const t = (await threads.post(...a)) as ThreadData | undefined
    if (t) { setComposer(null); setCanvasThread(t.id) }
    return t
  } }
  /** Shows an awaiting thread where it lives: its item, card, canvas pin or stage tab. */
  const openThread = (id: string) => {
    const t = state.threads.threads.find(x => x.id === id)
    if (!t) return
    const target = t.target
    setComposer(null)
    setCanvasThread(null)
    if (target.type === 'stage') sv.setView(target.stage)
    else if (target.type === 'canvas') { sv.setView('model'); setSelection(null); setCanvasThread(t.id) }
    else if (target.type === 'threat') { sv.selectThreat(target.id, true); setScrollTo({ attr: 'threat', id: target.id }) }
    else if (target.type === 'mitigation') { sv.setView('mitigations'); setScrollTo({ attr: 'mitigation', id: target.id }) }
    else { sv.setView('model'); setSelection({ kind: target.type, id: target.id }) }
  }
  const onStage = (toStage: Parameters<typeof postStage>[0]) => {
    setStageError(null)
    postStage(toStage).catch(e => setStageError(e instanceof Error ? e.message : String(e)))
  }

  return (
    <div className="app">
      <header className="header">
        <span className="brand">Threatify</span>
        <StageBar
          stage={current.stage}
          status={current.status}
          working={current.working}
          queued={current.queued}
          listeningAt={state.listeningAt}
          issues={drafting ? [] : issues /* mid-draft errors are transient; progress --done refuses a broken model */}
          view={sv.view}
          gate={{ threatsDone: blockers !== null && blockers.length === 0, blockers: blockers ?? [] }}
          unresolved={counts.unresolved}
          undecided={counts.undecided}
          awaiting={awaiting}
          onAwaiting={openThread}
          onView={sv.setView}
          onStage={onStage}
        />
      </header>
      {error && <div className="banner-error" role="alert">Connection problem: {error}</div>}
      {layoutError && <div className="banner-error" role="alert">{layoutError}</div>}
      {stageError && <div className="banner-error" role="alert">{stageError}</div>}
      <main className="main">
        <div className="canvas">
          {model && layout ? (
            <Diagram
              model={model}
              layout={layout}
              badges={badges}
              selected={selection?.id}
              highlight={previewing?.highlight ?? draftHighlight(draft, drafting) ?? threatHighlight(live, selection)}
              follow={drafting}
              pins={pins}
              onLayout={setDiagram}
              onSelect={s => { setSelection(s); setComposer(null); setCanvasThread(null) }}
              onCanvasClick={pt => {
                setSelection(null)
                const hit = canvasThreadAt(diagram, canvasThreads, pt)
                setComposer(hit || readOnly || drafting ? null : canvasTarget(diagram, pt))
                setCanvasThread(hit?.id ?? null)
              }}
              onNudge={nudge}
              onToggleGroup={toggleGroup}
            />
          ) : (
            <p className="muted boot">
              {draft ? 'Nothing on the diagram yet. It fills in as the agent finds things.' : 'No model yet — the agent is still drafting.'}
            </p>
          )}
        </div>
        <aside className="side">
          <Section title={`Discussion · ${sv.view}`}>
            <Thread key={`stage-${sv.view}`} target={stageTarget} thread={threads.forTarget(stageTarget)} model={live} readOnly={readOnly || drafting} actions={threads} events={state.threads.events} />
            {threads.orphans.length > 0 && (
              <div className="orphans">
                <h5>Threads on removed items</h5>
                {threads.orphans.map(t => (
                  <details key={t.id}>
                    <summary>{targetLabel(t.target)} · {t.messages.length} {t.messages.length === 1 ? 'message' : 'messages'}</summary>
                    <Thread target={t.target} thread={t} model={live} readOnly actions={threads} collapsible={false} />
                  </details>
                ))}
              </div>
            )}
          </Section>
          {(composer || shownCanvas) && (
            <Section title="Canvas thread">
              {composer
                ? <Thread key={`new-${composer.x}-${composer.y}`} target={composer} model={live} actions={composerActions} collapsible={false} />
                : shownCanvas && <Thread key={shownCanvas.id} target={shownCanvas.target} thread={shownCanvas} model={live} readOnly={readOnly} actions={threads} />}
            </Section>
          )}
          {sv.view === 'model' && draft && drafting && (
            <Section title="Agent findings">
              <DraftFeed draft={draft} drafting model={live} onSelect={setSelection} />
            </Section>
          )}
          {sv.view === 'model' && draft?.done && state.threads.threads.length === 0 && state.threads.events.length === 0 && !drafting && <DraftReady />}
          {sv.view === 'model' && (
            <Section title="Inspector">
              {live && <Inspector model={live} selection={selection} />}
              {itemTarget && live && (
                <Thread key={`${itemTarget.type}-${'id' in itemTarget ? itemTarget.id : ''}`} target={itemTarget} thread={threads.forTarget(itemTarget)} model={live} readOnly={readOnly || drafting || itemGone} actions={threads} />
              )}
            </Section>
          )}
          {sv.view === 'threats' && live && (
            <Section title="Threats">
              <ThreatsTab model={live} threads={threads} onTriage={onTriage} readOnly={readOnly} selected={selection?.kind === 'threat' ? selection.id : undefined} onSelect={id => sv.selectThreat(id)} working={work?.toStage === 'threats'} since={work?.since} />
            </Section>
          )}
          {sv.view === 'done' && (
            <Section title="Done">
              <p>The model is finished. The agent will now render the README. Use the tabs above to look back through the stages (read-only).</p>
            </Section>
          )}
          {sv.view === 'mitigations' && live && (
            <Section title="Mitigations">
              <MitigationsTab model={live} threads={threads} readOnly={readOnly} onSelectThreat={id => sv.selectThreat(id, true)} working={work?.toStage === 'mitigations'} since={work?.since} />
            </Section>
          )}
          {sv.view === 'model' && draft && !drafting && (
            <Section title="Draft log">
              <DraftFeed draft={draft} drafting={false} model={live} onSelect={setSelection} />
            </Section>
          )}
        </aside>
      </main>
    </div>
  )
}
