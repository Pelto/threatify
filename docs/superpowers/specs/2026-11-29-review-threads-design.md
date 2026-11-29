# Review threads

Date: 2026-11-29. Builds on `2026-11-29-threatify-design.md`, replacing its batched review loop.

## Intent

The review page should be where the user and the agent actually discuss the model. Today the user falls back to the terminal chat for discussion because it is immediate and conversational, while the page only offers one-line comments that queue at the bottom of the sidebar, a "Send to agent" button, and a separate "Agent proposes" section of accept/reject items. The goal is that discussing a threat, mitigation or model item on the page feels as natural as the terminal: comment where you are, get an answer in place, keep going.

The model for this is a code review tool (the user referenced diffo): threads attached to the thing under discussion, replies inline, resolve when done.

## Goals

- Every threat, mitigation and diagram item (element, flow, boundary) has a thread, shown where the item is shown. Canvas pins create their own positional threads. Each tab also has a general discussion thread at its top for remarks not tied to one item.
- A message the user posts goes to the agent immediately. No batching, no Send button.
- The agent replies in markdown, including fenced ` ```mermaid ` blocks rendered as diagrams.
- An agent reply can carry model changes (and pushbacks), decided inline in the thread.
- An **Explain** button on every thread (except canvas pins) asks the agent a fixed, per-type question.
- The user can keep posting in other threads while the agent works on one.
- Threads end resolved. On a threat, resolving *is* triage.
- Threads persist in the model folder.

## Non-goals

- Multiple threads per item (one thread per item; canvas pins are each their own).
- Editing or deleting posted messages.
- Multi-user review, notifications, or anything beyond one user and one agent on localhost.
- Commenting while the first draft is still being written (drafting mode and its feed are unchanged; threads open when `progress --done` runs, as submissions do today).
- Migrating in-flight reviews that use `review/round-NN/`. The tool is pre-1.0; old round folders are ignored.

## Anti-goals

- Anything that makes the user wait for a whole batch before seeing an answer, or blocks one thread on another.
- An undecided change in one thread blocking other work.
- Agent replies that are walls of text or redraw the whole model (the main diagram already shows it).
- Markdown or mermaid content able to run script on the page.

## Approaches

- **A. Replace rounds with threads (chosen).** A thread store replaces review rounds. `await-review` returns all unanswered messages and stage events; the agent answers with a `reply` command; decisions apply per change, immediately. Chosen because it is the only option that delivers concurrency and per-thread immediacy, which is the point.
- **B. Rounds underneath, one message per round.** Least backend change, but rounds are strictly sequential (server refuses input while a round is open; all items must be decided before the next round), which defeats the goal. Rejected.
- **C. MCP server.** Rejected for the same reasons as in the original design.

## Behaviour

### Threads

- A thread has a target: `element | flow | boundary | threat | mitigation` with an id, `canvas` with x/y, or `stage` with the stage name (the general thread of a tab).
- Messages: `user`, `agent`, or `event` (system lines such as "You marked this Accepted: <rationale>", "Change accepted", "Moved to Mitigations").
- Thread state as shown on the page: *idle*, *queued* (user message not yet picked up), *agent replying* (picked up by `await-review`, no reply yet), *resolved*.
- A reply box sits on the thread. Enter sends, Shift+Enter is a newline. Plain textarea; the user's text is shown as markdown too.
- Resolved threads collapse to one line. Posting in a resolved thread reopens it.

### Where threads appear

- **Threats tab:** under each threat card. The card's Mitigate / Accept risk / Not applicable buttons are the thread's resolution (see below). Plus Explain.
- **Mitigations tab:** under each mitigation card, with Resolve and Explain.
- **Model tab:** selecting an element, flow or boundary shows its thread in the side panel under the Inspector. Clicking empty canvas drops a pin and opens a new canvas thread. Diagram pins show for items with unresolved threads, labelled with the message count.
- **Each tab:** a stage discussion thread at the top of the side panel.

### Resolving

- **Threat threads are resolved by triage.** Mitigate, Accept risk (rationale required) and Not applicable (rationale required) set the threat's status and resolve its thread. Mitigate means the threat gets a mitigation in the next stage. Triage applies to `model.yaml` immediately on click (no pending state, no undo button; clicking a different choice changes it, and the change is logged as an event line). Threats the agent records as `mitigated` by existing controls start resolved.
- **A threat thread's resolved state is derived from the threat's status** (`open` = unresolved, anything else = resolved), not stored in `threads.json`. Posting in a triaged threat's thread is allowed and expands it, but does not change the status or reopen it; if the discussion changes the user's mind, they click a different triage choice. A threat set back to `open` by an accepted agent change becomes unresolved again. *(Designer's call.)*
- **Triage reaching the agent:** during the threats stage, triage is not delivered (the agent reads it from the model at the next stage event). Once the stage is mitigations, a triage change that moves a threat to or away from `mitigate` is queued to the agent as an item ("You marked T3 Mitigate"), which it answers in that threat's thread with a mitigation `add` change, a `remove` change, or a short reply. *(Designer's call.)*
- **Mitigation, model-item, canvas and stage threads** have a plain Resolve button.
- **Stage gate:** "Threats triaged → Mitigations" is enabled only when the threats stage event has been answered, no `add threat` change in the Threats stage thread is undecided, and every threat is resolved (no `open` threats). The model and mitigations stage buttons show a count of unresolved threads and undecided changes but do not block. *(Builder note: the threats gate follows from "each thread needs to be resolved"; the softer behaviour elsewhere is the designer's call.)*

### Agent replies and changes

- A reply is markdown, at most 20,000 characters, refused if `looksLikeSecret` matches (same rule as `progress`).
- A reply may carry a list of change items, using today's proposal item shape: `kind: change | pushback`, `reason`, `ops`, and for pushback `message` + `evidence`. Item ids are assigned by the server (`ch-1`, `ch-2`, … unique per folder).
- In the thread, each change renders as today's op lines with Accept / Reject, or for pushback Agree / Override (override needs a reason, and applies the ops with `asserted` evidence, as `applyDecisions` does now).
- A decision applies to `model.yaml` immediately, validated against the current model. If it no longer applies (an earlier accept changed things), the server refuses, the thread shows the error as an event line, and the change is marked *stale*; that stale marking is delivered to the agent as an unanswered item so it can redo it. The next agent reply in that thread answers it (with a replacement change or an explanation); the stale change stays visible but undecidable.
- Undecided changes block nothing.
- While a change is hovered or expanded, the diagram previews it (reuse `previewOf`).
- `reply` validates the change items' ops against the current model before accepting the reply (same checks `validate` runs on a proposal today), so a broken change never reaches the page.

### Explain

A button on every thread except canvas pins. It posts a user message flagged `explain: true` with fixed text:

| Target | Text |
|---|---|
| threat | How would this attack materialize? |
| mitigation | How does this change stop the attack, and what does it leave uncovered? |
| element, flow, boundary | What is this, how does it work here, and what about it matters for security? |
| stage | Not offered. |

The skill tells the agent what a good answer is for each: for a threat, a concrete step-by-step scenario grounded in the evidence (entry point, attacker prerequisites, each hop, outcome), with a mermaid sequence diagram where it helps. Explanations stay in the thread; they are not written into the model unless the user asks, in which case it comes back as a normal change.

### Stage changes

- The stage buttons stay in the header. Clicking one posts a stage event (`toStage`) to the queue; the agent answers it in that tab's stage thread.
- Threats stage: the agent answers in the Threats stage thread with the new threats as `add` changes, one item per threat. It posts them **incrementally**, several replies as it sweeps (for example one per element or checklist area), so threats appear while it works, as the first draft does. The stage event counts as answered when the agent replies with `--final`. Mitigations stage: same with mitigations. Done: a short final reply with no changes, after which the agent renders. *(Designer's call: accept-per-threat matches the current protocol; see "Left to the builder" for the alternative.)*
- **Messages before stage work.** The skill tells the agent to answer user messages before stage events, and between incremental stage replies to run `await-review --new --timeout 0`, which returns only items not yet picked up, and answer those first. A quick question then waits for one sweep pass, not the whole stage. *(Designer's call.)*
- **Several stage events:** a newer stage event supersedes an unanswered one (the old one is marked superseded and is no longer delivered). Revisiting a stage (forward again after a Return) adds only what is missing; it does not re-sweep.
- "Return to <stage>" stays in the header as navigation plus a stage event; it no longer "sends pending", since nothing is pending.
- The existing AgentWorking spinner on the Threats and Mitigations tabs keys off the pending stage event.

### Header status

- "Agent is working on N messages" while anything is queued or picked up; "Waiting for you" otherwise; drafting text unchanged.
- "Agent is not listening" when there are queued messages and no `await-review` has polled for 30 s. `await-review` touches `review/.listening` (mtime) while it waits; the server reads its mtime. The watcher ignores this file.

## Protocol (agent side)

### Storage

`review/threads.json`, written atomically under the existing `withReviewLock`, schema-validated with zod like the other review files:

```json
{
  "threads": [
    {
      "id": "th-3",
      "target": { "type": "threat", "id": "T3" },
      "resolved": false,
      "messages": [
        { "id": "m-7", "author": "user", "at": "…", "text": "Isn't the authorizer caching for 5m?", "explain": false, "pickedUpAt": "…" },
        { "id": "m-8", "author": "agent", "at": "…", "replyTo": "m-7", "text": "Yes, `ttl: 300` in …",
          "changes": [ { "id": "ch-4", "kind": "change", "reason": "…", "ops": [ … ], "decision": { "decision": "accept", "at": "…" } } ] },
        { "id": "m-9", "author": "event", "at": "…", "text": "You marked this Mitigate" }
      ]
    }
  ],
  "events": [ { "id": "e-2", "type": "stage-change", "toStage": "threats", "at": "…", "pickedUpAt": "…", "answeredBy": "m-12" } ]
}
```

Stage is derived from the stage events (last answered or pending `toStage`), replacing derivation from rounds.

### `threatify await-review <folder> [--timeout s]`

- Blocks until there is at least one unanswered item: user messages, stage events, stale changes, and (in the mitigations stage) triage changes. Then prints them all as one JSON line, grouped by thread, and marks them `pickedUpAt`. Already picked-up but unanswered items are included again on the next call (crash-safe; the skill says to answer everything before awaiting again).
- `--new` returns only items not yet picked up (used between incremental stage replies, with `--timeout 0`, which returns `{"status":"none"}` immediately when there is nothing).
- Each thread group carries the thread id, the target, the thread's prior messages (so the agent has context), and `explain` when set.
- Exits 1 while drafting, 2 on timeout, as now.

### `threatify reply <folder> <thread-or-event> --file reply.md [--changes changes.yaml] [--final]`

- On a thread: answers every unanswered item in it (all pending user messages, any stale change, any triage item) with one reply.
- On a stage event: posts in that stage's thread. The event stays unanswered (and the spinner stays) until a reply with `--final`.
- `--changes` is a YAML list of change items.
- Validates length, secrets, change schema and op applicability; prints errors and exits 1 on failure. On success prints `{"thread","message"}`.
- `--file -` reads stdin.

### `validate`

Still validates `model.yaml`; it no longer looks for a pending `proposal.yaml`.

### Removed

`review/round-NN/` (comments.json, proposal.yaml, decisions.json), `/api/submit` and `/api/decide` with their round semantics, `findPending`, the proposal section of the page, `CommentPanel`, the localStorage comment and triage drafts.

## Page ↔ server API

- `POST /api/threads` create a thread (canvas pin, or first message on an item without one) with a first message.
- `POST /api/threads/:id/messages` post a user message (`text`, `explain`).
- `POST /api/threads/:id/resolve` and `/reopen`.
- `POST /api/changes/:id/decide` `{decision, reason?}`.
- `POST /api/triage` `{threat, status, rationale?}` applies to `model.yaml`, resolves the thread, logs an event line.
- `POST /api/stage` `{toStage}` queues a stage event.
- `GET /api/state` returns threads and events instead of rounds; WebSocket "changed" push unchanged.

All refuse (409) while drafting. None refuse because the agent is working.

## Rendering markdown and mermaid

- Markdown via a small renderer (e.g. `marked`), output sanitised with DOMPurify. Links open in a new tab with `rel="noopener noreferrer"`. Raw HTML in markdown is stripped.
- ` ```mermaid ` blocks are rendered with `mermaid` loaded by dynamic import the first time a message contains one (separate Vite chunk), `securityLevel: 'strict'`, theme following the page. A parse failure shows the source in a code block with the error underneath.
- Must work under the existing CSP (`default-src 'self'`, `style-src 'unsafe-inline'`); no CDN loads.

## README

"Corrections made during review" is built from threads: accepted changes, overridden pushbacks (with the user's reason) and upheld pushbacks, each prefixed with the thread's target (`T3:` / `orders-fn:`). Triage rationales are already in the model.

## Skill changes

Rewrite steps 4–8 and "Reading a submission" / "Responding to comments" in `skills/threat-model/SKILL.md` around `await-review` → `reply`:

- Answer every item from `await-review` with `reply` before awaiting again.
- Replies are short markdown. Use mermaid for attack paths (sequence) and before/after of a change (flowchart); keep diagrams small and never redraw the whole model.
- Explain answers per target type, as above.
- Comment-handling rules (change / pushback / no-change reply) and rules 1–11 stay; "proposal" becomes "changes attached to a reply".
- Stage events are answered in the stage thread with the new threats or mitigations as changes.
- Update `references/schema.md`: replace "Proposals" with the reply and change-item format and the `await-review` output.

## Constraints

- Node 22, React 19, Vite, zod 4, vitest, playwright, as now. New runtime deps for the page only: a markdown renderer, DOMPurify, mermaid.
- All writes to `review/threads.json` and `model.yaml` go through `withReviewLock`; the CLI and the server both write.
- Existing security posture of the server (guard, key cookie, CSP, sanitising) is kept.

## Left to the builder

- Component structure, styling and exact copy, within the behaviour above.
- How stale changes are presented beyond "marked stale, error shown".
- Whether `reply` also accepts `--message` for very short replies.
- Test split; at minimum unit tests for the thread store, the CLI commands and the API, component tests for threads/markdown, and an updated e2e loop.
- If accepting threats one by one proves tedious in practice, an "Accept all" on a stage reply (as today's "Accept all changes") is acceptable.
