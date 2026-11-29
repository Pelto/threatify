import { useMemo, useState } from 'react'
import type { PositionedDiagram } from '@core/render/layout.js'
import { buildVisibleGraph } from '@core/render/graph.js'
import { threatBadges } from '@core/render/svg.js'
import { Diagram } from './components/Diagram.js'
import { Inspector, Section } from './components/Inspector.js'
import { CommentBox, CommentPanel } from './components/CommentPanel.js'
import { ProposalView } from './components/ProposalView.js'
import { StageBar } from './components/StageBar.js'
import { useComments } from './useComments.js'
import { useProposal } from './useProposal.js'
import { useLayout, useWorkspace, type Selection } from './useWorkspace.js'

export function App() {
  const { state, error } = useWorkspace()
  const [selection, setSelection] = useState<Selection>(null)
  const { layout, nudge, toggleGroup, error: layoutError } = useLayout(state?.layout)

  const [diagram, setDiagram] = useState<PositionedDiagram | null>(null)
  const status = state?.current.status ?? 'drafting'
  const live = state?.model ?? null
  const comments = useComments(live, state?.current.round, diagram)
  const proposal = useProposal(live, state?.rounds ?? [], status)
  const previewing = proposal.preview?.ok ? proposal.preview : null
  const model = previewing?.model ?? live
  const badges = useMemo(() => (model && layout ? threatBadges(model, buildVisibleGraph(model, layout)) : undefined), [model, layout])

  if (!state) return <div className="boot">{error ? `Cannot reach the server: ${error}` : 'Loading…'}</div>
  const { issues, current } = state

  return (
    <div className="app">
      <header className="header">
        <span className="brand">Threatify</span>
        <StageBar stage={current.stage} status={current.status} issues={issues} />
      </header>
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
              highlight={previewing?.highlight}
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
            <p className="muted boot">No model yet — the agent is still drafting.</p>
          )}
        </div>
        <aside className="side">
          <Section title="Inspector">{live && <Inspector model={live} selection={selection} />}</Section>
          <Section title="Your comments">
            {selection && comments.draft?.label !== selection.id && (
              <button type="button" onClick={() => comments.setDraft({ target: { type: selection.kind, id: selection.id }, label: selection.id })}>
                Add comment on {selection.id}
              </button>
            )}
            {comments.draft && <CommentBox label={comments.draft.label} onSave={comments.add} onCancel={() => comments.setDraft(null)} />}
            <CommentPanel pending={comments.pending} onRemove={comments.remove} onSend={() => void comments.send()} disabled={status !== 'awaiting-user'} />
            {comments.error && <p className="banner-error" role="alert">{comments.error}</p>}
            {comments.issues.map((i, n) => <p key={n} className="banner-error">{i.message}</p>)}
          </Section>
          {proposal.open && (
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
          {/* Task 14 adds threats and mitigations as further <Section>s here. */}
        </aside>
      </main>
    </div>
  )
}
