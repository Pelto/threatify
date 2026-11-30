import { useMemo, useState } from 'react'
import type { CommentTarget } from '@core/review/store.js'
import type { PositionedDiagram } from '@core/render/layout.js'
import { buildVisibleGraph } from '@core/render/graph.js'
import { threatBadges } from '@core/render/svg.js'
import { Diagram } from './components/Diagram.js'
import { Inspector, Section } from './components/Inspector.js'
import { CommentBox, CommentPanel } from './components/CommentPanel.js'
import { ProposalView } from './components/ProposalView.js'
import { ThreatsTab } from './components/ThreatsTab.js'
import { MitigationsTab } from './components/MitigationsTab.js'
import { StageBar } from './components/StageBar.js'
import { DraftFeed, DraftReady, draftHighlight } from './components/DraftFeed.js'
import { useThreads } from './useThreads.js'
import { postTriage } from './api.js'
import { useComments } from './useComments.js'
import { threatHighlight, useStageView } from './useStageView.js'
import { useProposal } from './useProposal.js'
import { agentWork } from './agentWork.js'
import { useLayout, useWorkspace, type Selection } from './useWorkspace.js'

export function App() {
  const { state, error } = useWorkspace()
  const [selection, setSelection] = useState<Selection>(null)
  const { layout, nudge, toggleGroup, error: layoutError } = useLayout(state?.layout)

  const [diagram, setDiagram] = useState<PositionedDiagram | null>(null)
  const status = state?.current.status ?? 'drafting'
  const round = state?.rounds.at(-1)?.round ?? 0
  const live = state?.model ?? null
  const draft = state?.draft ?? null
  const drafting = status === 'drafting'
  const threads = useThreads(state)
  const [triageError, setTriageError] = useState<string | null>(null)
  const onTriage = async (t: Parameters<typeof postTriage>[0]) => {
    setTriageError(null)
    try { await postTriage(t) } catch (e) { setTriageError(e instanceof Error ? e.message : String(e)) }
  }
  const comments = useComments(live, round, diagram)
  const proposal = useProposal(live, state?.rounds ?? [], status)
  const previewing = proposal.preview?.ok ? proposal.preview : null
  const model = previewing?.model ?? live
  const sv = useStageView(state?.current.stage, comments, setSelection, live, round)
  const showBadges = sv.view === 'threats' || sv.view === 'mitigations'
  const commentOn = (target: CommentTarget) => comments.setDraft({ target, label: target.id ?? 'the canvas' })
  const badges = useMemo(() => (showBadges && model && layout ? threatBadges(model, buildVisibleGraph(model, layout)) : undefined), [showBadges, model, layout])

  if (!state) return <div className="boot">{error ? `Cannot reach the server: ${error}` : 'Loading…'}</div>
  const { issues, current } = state
  const work = agentWork(current.status, state.rounds)

  return (
    <div className="app">
      <header className="header">
        <span className="brand">Threatify</span>
        <StageBar
          stage={current.stage}
          status={current.status}
          toStage={work?.toStage}
          issues={drafting ? [] : issues /* mid-draft errors are transient; progress --done refuses a broken model */}
          view={sv.view}
          comments={comments.pending}
          triage={sv.triage}
          onView={sv.setView}
          onSubmit={c => void sv.submit(c)}
        />
      </header>
      {triageError && <div className="banner-error" role="alert">{triageError}</div>}
      {error && <div className="banner-error" role="alert">Connection problem: {error}</div>}
      {layoutError && <div className="banner-error" role="alert">{layoutError}</div>}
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
              pins={comments.pins}
              onLayout={setDiagram}
              onSelect={setSelection}
              onCanvasClick={pt => {
                setSelection(null)
                comments.setDraft({ target: { type: 'canvas', x: Math.round(pt.x), y: Math.round(pt.y) }, label: 'the canvas' })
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
          {sv.view === 'model' && draft && drafting && (
            <Section title="Agent findings">
              <DraftFeed draft={draft} drafting model={live} onSelect={setSelection} />
            </Section>
          )}
          {sv.view === 'model' && draft?.done && state.rounds.length === 0 && status === 'awaiting-user' && <DraftReady />}
          {sv.view === 'model' && <Section title="Inspector">{live && <Inspector model={live} selection={selection} />}</Section>}
          {sv.view === 'threats' && live && (
            <Section title="Threats">
              <ThreatsTab model={live} threads={threads} onTriage={onTriage} readOnly={current.stage === 'done'} selected={selection?.kind === 'threat' ? selection.id : undefined} onSelect={id => sv.selectThreat(id)} working={work?.toStage === 'threats'} since={work?.since} />
            </Section>
          )}
          {sv.view === 'done' && (
            <Section title="Done">
              <p>The model is finished. The agent will now render the README. Use the tabs above to look back through the stages (read-only).</p>
            </Section>
          )}
          {sv.view === 'mitigations' && live && (
            <Section title="Mitigations">
              <MitigationsTab model={live} threads={threads} readOnly={current.stage === 'done'} onSelectThreat={id => sv.selectThreat(id, true)} working={work?.toStage === 'mitigations'} since={work?.since} />
            </Section>
          )}
          <Section title="Your comments">
            {selection && comments.draft?.label !== selection.id && (
              <button type="button" onClick={() => comments.setDraft({ target: { type: selection.kind, id: selection.id }, label: selection.id })}>
                Add comment on {selection.id}
              </button>
            )}
            {comments.draft && <CommentBox label={comments.draft.label} onSave={comments.add} onCancel={() => comments.setDraft(null)} />}
            <CommentPanel pending={comments.pending} triageCount={sv.triage.length} onRemove={comments.remove} onSend={() => void sv.submit({ type: 'comments' })} disabled={status !== 'awaiting-user'} />
            {comments.error && <p className="banner-error" role="alert">{comments.error}</p>}
            {comments.issues.map((i, n) => <p key={n} className="banner-error">{i.message}</p>)}
          </Section>
          {sv.view === 'model' && draft && !drafting && (
            <Section title="Draft log">
              <DraftFeed draft={draft} drafting={false} model={live} onSelect={setSelection} />
            </Section>
          )}
          {proposal.open && current.stage !== 'done' && (
            <Section title="Agent proposes">
              {proposal.preview && !proposal.preview.ok && <p className="banner-error" role="alert">Preview failed, showing the current model: {proposal.preview.issues.map(i => i.message).join('; ')}</p>}
              {proposal.error && <p className="banner-error" role="alert">{proposal.error}</p>}
              {proposal.issues.map((i, n) => <p key={n} className="banner-error">{i.message}</p>)}
              {(proposal.open.proposal || proposal.open.proposalIssues) && (
                <ProposalView
                  key={proposal.open.round}
                  proposal={proposal.open.proposal ?? { round: proposal.open.round, items: [] }}
                  issues={proposal.open.proposalIssues}
                  model={live}
                  onChange={proposal.setTentative}
                  onSubmit={d => void proposal.submitDecisions(d)}
                />
              )}
            </Section>
          )}
        </aside>
      </main>
    </div>
  )
}
