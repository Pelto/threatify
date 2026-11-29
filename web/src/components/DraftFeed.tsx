import type { Model } from '@core/model/schema.js'
import type { Draft } from '@core/review/store.js'
import type { RenderOpts } from '@core/render/svg.js'
import type { Selection } from '../useWorkspace.js'
import { AgentWorking } from './AgentWorking.js'

type Kind = 'element' | 'flow' | 'boundary'

function kindOf(model: Model | null, id: string): Kind | undefined {
  if (!model) return undefined
  if (model.elements.some(e => e.id === id)) return 'element'
  if (model.flows.some(f => f.id === id)) return 'flow'
  if (model.boundaries.some(b => b.id === id)) return 'boundary'
  return undefined
}

/** While drafting, the items the latest finding touched are highlighted on the diagram. */
export function draftHighlight(draft: Draft | null, drafting: boolean): RenderOpts['highlight'] | undefined {
  const ids = drafting ? draft?.entries.at(-1)?.ids : undefined
  return ids?.length ? { added: ids, changed: [], removed: [] } : undefined
}

const time = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export type DraftFeedProps = {
  draft: Draft
  drafting: boolean
  model: Model | null
  onSelect: (sel: Selection) => void
}

function Entries({ draft, model, onSelect, live }: Omit<DraftFeedProps, 'drafting'> & { live: boolean }) {
  const entries = [...draft.entries].reverse()
  return (
    <ol className="draft-feed" aria-live={live ? 'polite' : undefined}>
      {entries.map((e, i) => (
        <li key={draft.entries.length - i} className={live && i === 0 ? 'draft-latest' : undefined}>
          <span className="draft-time">{time(e.at)}</span>
          <span className="draft-msg">{e.message}</span>
          {e.ids && e.ids.length > 0 && (
            <span className="draft-ids">
              {e.ids.map(id => {
                const kind = kindOf(model, id)
                return kind ? (
                  <button key={id} type="button" className="chip-link" onClick={() => onSelect({ kind, id })}>{id}</button>
                ) : (
                  <code key={id}>{id}</code>
                )
              })}
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}

/** The agent's findings as it drafts the first model, newest first. */
export function DraftFeed({ draft, drafting, model, onSelect }: DraftFeedProps) {
  if (drafting) {
    return (
      <>
        <AgentWorking label="Agent is investigating and building the model…" since={draft.startedAt} />
        <Entries draft={draft} model={model} onSelect={onSelect} live />
      </>
    )
  }
  return (
    <details className="draft-log">
      <summary>{draft.entries.length} finding{draft.entries.length === 1 ? '' : 's'} while drafting</summary>
      <Entries draft={draft} model={model} onSelect={onSelect} live={false} />
    </details>
  )
}

/** Shown once the draft is done and before the first review round. */
export function DraftReady() {
  return (
    <div className="draft-ready" role="status">
      <strong>The draft model is ready for your feedback.</strong>
      <p>Check the diagram for anything wrong or missing. Click an item or the canvas to pin a comment, then use <b>Send to agent</b>. If it all looks right, go on to Threats.</p>
    </div>
  )
}
