import { useState } from 'react'
import { buildVisibleGraph } from '@core/render/graph.js'
import { threatBadges } from '@core/render/svg.js'
import { Diagram } from './components/Diagram.js'
import { Inspector, Section } from './components/Inspector.js'
import { StageBar } from './components/StageBar.js'
import { useLayout, useWorkspace, type Selection } from './useWorkspace.js'

export function App() {
  const { state, error } = useWorkspace()
  const [selection, setSelection] = useState<Selection>(null)
  const { layout, nudge, toggleGroup } = useLayout(state?.layout)

  if (!state) return <div className="boot">{error ? `Cannot reach the server: ${error}` : 'Loading…'}</div>
  const { model, issues, current } = state
  const badges = model && layout ? threatBadges(model, buildVisibleGraph(model, layout)) : undefined

  return (
    <div className="app">
      <header className="header">
        <span className="brand">Threatify</span>
        <StageBar stage={current.stage} status={current.status} issues={issues} />
      </header>
      {error && <div className="banner-error" role="alert">Connection problem: {error}</div>}
      <main className="main">
        <div className="canvas">
          {model && layout ? (
            <Diagram
              model={model}
              layout={layout}
              badges={badges}
              selected={selection?.id}
              onSelect={setSelection}
              onCanvasClick={() => setSelection(null)}
              onNudge={nudge}
              onToggleGroup={toggleGroup}
            />
          ) : (
            <p className="muted boot">No model yet — the agent is still drafting.</p>
          )}
        </div>
        <aside className="side">
          <Section title="Inspector">{model && <Inspector model={model} selection={selection} />}</Section>
          {/* Tasks 13-14 add comments, proposals, threats and mitigations as further <Section>s here. */}
        </aside>
      </main>
    </div>
  )
}
