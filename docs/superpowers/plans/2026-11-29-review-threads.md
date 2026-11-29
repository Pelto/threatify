# Review Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace batched review rounds with per-item threads: the user posts on a threat, mitigation, diagram item, canvas pin or stage, the agent answers in place with markdown (and mermaid), and model changes are decided inline.

**Architecture:** A new thread store (`src/review/threads.ts`, file `review/threads.json`) replaces round folders. The page talks to it through new `/api/threads…`, `/api/changes…`, `/api/triage`, `/api/stage` routes. The agent talks to it through a rewritten `await-review` and a new `reply` command. Both sides write under the existing `withReviewLock`. The web UI gets a `Thread` component that renders markdown via `marked` + DOMPurify, with mermaid loaded lazily.

**Tech Stack:** Node 22, TypeScript, zod 4, commander, React 19, Vite, vitest + Testing Library (jsdom), Playwright. New deps: `marked@^18.3.0`, `dompurify@^3.5.0`, `mermaid@^12.4.0`.

**Spec:** `docs/superpowers/specs/2026-11-29-review-threads-design.md` (read it first; the plan cites its sections).

## Global Constraints

- Every write to `review/threads.json` or `model.yaml` goes through `withReviewLock` (exported from `src/review/store.ts`). The CLI and the server both write.
- Reply text: max 20,000 characters; refused if `looksLikeSecret` (`src/model/evidence.ts`) matches.
- All user-facing API routes return 409 while drafting (`isDrafting`) and when the stage is `done`. None refuse because the agent is working.
- "Agent is not listening": queued items exist and `review/.listening` mtime is older than 30 s. The server's watcher ignores `review/.listening`.
- Explain texts, exactly: threat `How would this attack materialize?`; mitigation `How does this change stop the attack, and what does it leave uncovered?`; element/flow/boundary `What is this, how does it work here, and what about it matters for security?`. No Explain on canvas or stage threads.
- Mermaid: dynamic `import('mermaid')` (own Vite chunk), `securityLevel: 'strict'`, no CDN. Must render under the existing CSP in `src/server/server.ts` (do not loosen it; if mermaid needs more, stop and report).
- Markdown: raw HTML stripped, output sanitised with DOMPurify, links `target="_blank" rel="noopener noreferrer"`.
- Ids: threads `th-N`, messages `m-N`, changes `ch-N`, stage events `e-N`, each N = max existing + 1 within `threads.json`.
- No migration of `review/round-NN/`; it is ignored.
- Run `npm run typecheck` and `npm test` green at the end of every task.

## Review Focus

1. Mermaid under the page's real CSP: a reply with a ` ```mermaid ` block renders an `<svg>` in the thread with no CSP console errors (e2e, Task 10).
2. Hostile markdown: `<img src=x onerror=…>`, `<script>`, `[x](javascript:alert(1))` and `<a onclick>` in an agent reply render inert (Task 6 test).
3. Concurrent writers: a page post and a CLI `reply` at the same time both land; neither message is lost (Task 1 test with `Promise.all`).
4. Agent not running: messages posted with no `await-review` running stay queued, the header shows "Agent is not listening" after 30 s, and the next `await-review` delivers them (Tasks 3 and 8 tests).
5. Thread on an item that an accepted change removed: the thread is still reachable (listed under "Threads on removed items" in the stage thread area) and the page does not crash (Task 8 test).

---

## File structure

| File | Responsibility |
|---|---|
| `src/review/threads.ts` (new) | Thread schemas, read/write of `threads.json`, all user- and agent-side operations, pending-item derivation, status derivation |
| `src/review/store.ts` (modify) | Keep lock, atomic write, draft log (`recordProgress`, `readDraft`, `isDrafting`). Export `withReviewLock`, `writeFileAtomic`, `ConflictError`. Remove rounds, `submit`, `decide`, `findPending`, `deriveStatus`, comment/submission schemas |
| `src/proposal/apply.ts` (modify) | Export `applyItem` for one change item; `applyDecisions` removed with rounds |
| `src/proposal/schema.ts` (modify) | Keep `OpSchema`, `ProposalItemSchema` (rename export `ChangeItemSchema`, without `id`/`comment`); drop round-level schemas |
| `src/model/validate.ts` (modify) | Drop pending-proposal checks; add `checkChanges(folder, model, items)` |
| `src/render/readme.ts` (modify) | Corrections from threads |
| `src/server/routes.ts`, `src/server/server.ts` (modify) | New routes, new state shape, watcher ignores `.listening` |
| `src/cli/commands/awaitReview.ts` (rewrite), `src/cli/commands/reply.ts` (new), `src/cli/index.ts` | Agent protocol |
| `web/src/markdown.tsx` (new) | `<Markdown text>` with lazy mermaid |
| `web/src/components/Thread.tsx` (new) | One thread: messages, change items, reply box, Explain/Resolve |
| `web/src/useThreads.ts` (new) | Lookup and actions over `state.threads` |
| `web/src/components/ThreatsTab.tsx`, `MitigationsTab.tsx`, `StageBar.tsx`, `App.tsx`, `api.ts`, `agentWork.ts` (modify) | Integration |
| Delete | `web/src/components/CommentPanel.tsx`, `ProposalView.tsx`, `web/src/useComments.ts`, `useProposal.ts`, `useStageView.ts` triage-draft parts, `tests/web/comments.test.tsx`, `tests/web/proposal.test.tsx` |
| `skills/threat-model/SKILL.md`, `references/schema.md` | Agent instructions |

---

### Task 1: Thread store — schema, persistence, user-side operations

**Files:**
- Create: `src/review/threads.ts`
- Modify: `src/review/store.ts` (export `withReviewLock`, `writeFileAtomic`, `readOptional`, `parseJson`, `reviewDir`; leave round code in place until Task 4)
- Test: `tests/review/threads.test.ts`

**Interfaces:**
- Produces (all in `src/review/threads.ts`):
  ```ts
  export type ThreadTarget =
    | { type: 'element' | 'flow' | 'boundary' | 'threat' | 'mitigation'; id: string }
    | { type: 'canvas'; x: number; y: number }
    | { type: 'stage'; stage: 'model' | 'threats' | 'mitigations' | 'done' }
  export type Decision = { decision: 'accept' | 'reject' | 'override'; reason?: string; at: string }
  export type Change = ChangeItem & { id: string; decision?: Decision; stale?: { error: string; at: string; answeredBy?: string } }
  export type Message = {
    id: string; author: 'user' | 'agent' | 'event'; at: string; text: string
    explain?: boolean        // user only
    notify?: boolean         // event only: deliver to the agent (triage in mitigations stage)
    pickedUpAt?: string      // user / notify events
    answeredBy?: string      // user / notify events: the agent message id
    changes?: Change[]       // agent only
  }
  export type Thread = { id: string; target: ThreadTarget; resolved: boolean; messages: Message[] }
  export type StageEvent = { id: string; toStage: Stage; at: string; pickedUpAt?: string; answeredBy?: string; superseded?: boolean }
  export type ThreadsFile = { threads: Thread[]; events: StageEvent[] }
  export type Stage = 'model' | 'threats' | 'mitigations' | 'done'

  export const EXPLAIN_TEXT: Record<'threat' | 'mitigation' | 'element' | 'flow' | 'boundary', string>
  export async function readThreads(folder: string): Promise<ThreadsFile>   // missing or malformed file → { threads: [], events: [] }
  export function currentStage(f: ThreadsFile): Stage                      // last non-superseded event's toStage, else 'model'
  export function postMessage(folder: string, target: ThreadTarget, input: { text: string; explain?: boolean }, now?: Date): Promise<{ thread: Thread; message: Message }>
  export function postToThread(folder: string, threadId: string, input: { text: string; explain?: boolean }, now?: Date): Promise<{ thread: Thread; message: Message }>
  export function setResolved(folder: string, threadId: string, resolved: boolean): Promise<Thread>
  export function postStageEvent(folder: string, toStage: Stage, now?: Date): Promise<StageEvent>
  export class NotFoundError extends Error {}
  ```
- Rules: `postMessage` finds the thread for an item/stage target (one per `type`+`id` or `stage`) or creates it; a canvas target always creates a new thread. Posting reopens a resolved non-threat thread. `explain: true` requires `text === EXPLAIN_TEXT[target.type]` and an item target (else throw `ConflictError`). `postStageEvent` marks any unanswered, non-superseded event `superseded: true`. All mutations refuse with `ConflictError` while drafting or when `currentStage` is `done`. Text trimmed, empty refused.

- [ ] **Step 1: Write failing tests** in `tests/review/threads.test.ts` (same fixture setup as `tests/review/store.test.ts`; write a `review/draft.json` with `done: true` where needed):
  - `postMessage creates one thread per item and appends to it`: two posts on `{type:'element',id:'orders-fn'}` → one thread `th-1` with messages `m-1`, `m-2`; `readThreads` round-trips.
  - `canvas posts always open a new thread`: two canvas posts → `th-1`, `th-2`.
  - `posting reopens a resolved thread`: `setResolved(th-1, true)` then post → `resolved === false`.
  - `explain requires the fixed text and an item target`: `explain:true` with other text rejects `ConflictError`; on canvas rejects; on threat with `EXPLAIN_TEXT.threat` resolves.
  - `stage event supersedes an unanswered one and sets the stage`: post `threats` then `mitigations` → first has `superseded: true`, `currentStage` = `mitigations`.
  - `refuses while drafting and once done`: draft `done:false` → `ConflictError`; after a `done` event → `ConflictError`.
  - `concurrent posts are not lost`: `Promise.all` of 10 posts on one element → 10 messages, distinct ids.
  - `malformed threads.json reads as empty`.

- [ ] **Step 2: Run** `npx vitest run tests/review/threads.test.ts` — expect FAIL (module missing).

- [ ] **Step 3: Implement** `src/review/threads.ts`: zod schemas mirroring the types (strict objects), `ChangeItem` from `ChangeItemSchema` (Task 2 renames; for now import `ProposalItemSchema` and `.omit({ id: true, comment: true })`), file write via `writeFileAtomic` inside `withReviewLock`, id helper `nextId(prefix, ids)`.

- [ ] **Step 4: Run** the test file — expect PASS. Run `npm run typecheck`.

- [ ] **Step 5: Commit** `feat: thread store with user-side operations`

### Task 2: Thread store — agent side, decisions, triage, status

**Files:**
- Modify: `src/review/threads.ts`, `src/proposal/apply.ts`, `src/proposal/schema.ts`, `src/model/validate.ts`
- Test: `tests/review/threads.test.ts`, `tests/proposal/apply.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  ```ts
  // src/proposal/schema.ts
  export const ChangeItemSchema  // ProposalItemSchema without id/comment, same pushback refinement
  export type ChangeItem
  // src/proposal/apply.ts
  export function applyItem(model: Model, item: ChangeItem, d: { decision: 'accept' | 'reject' | 'override'; reason?: string }, at: string, path?: string): { ok: true; model: Model } | { ok: false; issues: Issue[] }
  // src/model/validate.ts
  export async function checkChanges(folder: string, model: Model, items: ChangeItem[]): Promise<Issue[]>  // applies all as accepted in order, returns apply/integrity errors plus fresh evidence issues and pushback evidence issues (the logic now inside validateFolder's proposal branch)
  // src/review/threads.ts
  export type PendingThread = { thread: string; target: ThreadTarget; history: Message[]; pending: (
      | { type: 'message'; id: string; text: string; explain: boolean }
      | { type: 'stale'; change: string; error: string }
      | { type: 'triage'; id: string; text: string } )[] }
  export type PendingStage = { event: string; toStage: Stage }
  export function pendingItems(f: ThreadsFile, opts?: { newOnly?: boolean }): { threads: PendingThread[]; stages: PendingStage[] }
  export function markPickedUp(folder: string, items: ReturnType<typeof pendingItems>, now?: Date): Promise<void>
  export function reply(folder: string, to: string /* th-N or e-N */, input: { text: string; changes?: ChangeItem[]; final?: boolean }, now?: Date): Promise<{ thread: string; message: string } | { ok: false; issues: Issue[] }>
  export function decideChange(folder: string, changeId: string, d: { decision: 'accept' | 'reject' | 'override'; reason?: string }, now?: Date): Promise<{ ok: true } | { ok: false; stale: true; issues: Issue[] }>
  export function triage(folder: string, input: { threat: string; status: 'mitigate' | 'accepted' | 'not-applicable'; rationale?: string }, now?: Date): Promise<{ ok: true } | { ok: false; issues: Issue[] }>
  export type ThreadStatus = 'idle' | 'queued' | 'replying' | 'resolved'
  export function threadStatus(t: Thread, model: Model | null): ThreadStatus   // threat threads: resolved iff threat status !== 'open'
  export function reviewStatus(f: ThreadsFile, opts: { drafting: boolean; modelExists: boolean }): { stage: Stage; status: 'drafting' | 'agent-working' | 'awaiting-user'; working: number; pendingStage?: { toStage: Stage; since: string } }
  ```
- Rules:
  - `pendingItems`: user messages and `notify` events without `answeredBy`, stale changes without `answeredBy`, events without `answeredBy` and not superseded. `newOnly` keeps only those without `pickedUpAt` (stale has none, always counts as new until answered). `history` = thread messages before the first pending one.
  - `reply` to `th-N`: validates text (non-empty, ≤ 20,000, not `looksLikeSecret`) and changes (`ChangeItemSchema`, then `checkChanges` against the current model; any `error` → return issues, write nothing). Appends an agent message with changes ids `ch-N`; sets `answeredBy` on every pending item in the thread. Reply to `e-N`: posts in the stage thread for `toStage` (created if missing); sets the event's `answeredBy` only when `final`. Unknown id → `NotFoundError`.
  - `decideChange`: refuses a decided or stale change (`ConflictError`); `reject` just records. `accept`/`override` → `applyItem` on the current model; on success write `model.yaml` and the decision, append an event message `Change accepted` / `Override: <reason>`; on failure mark `stale` with the first issue message, append event `Change no longer applies: <msg>`, return `{ok:false, stale:true}`.
  - `triage`: unknown threat → `NotFoundError`; `accepted`/`not-applicable` without a non-empty rationale → `{ok:false, issues:[{code:'rationale-required'…}]}`. Writes status + rationale to `model.yaml`, appends event `You marked this <Mitigate|Accepted|Not applicable>[: rationale]` to the threat's thread (created if missing), with `notify: true` when `currentStage === 'mitigations'` and the status moves to or from `mitigate`.
  - `reviewStatus.working` = number of pending threads + pending stages.

- [ ] **Step 1: Failing tests**:
  - `applyItem` in `tests/proposal/apply.test.ts`: accept applies ops; reject leaves the model unchanged; override on a change returns `bad-decision`; override on a pushback appends `asserted` evidence with the reason.
  - threads tests: `pendingItems lists unanswered messages and stages`; `newOnly skips picked-up items`; `reply answers every pending item in the thread at once` (3 user messages, one reply → all `answeredBy` set, `pendingItems` empty); `reply refuses a secret, 20001 chars, and a change whose op targets a missing id` (nothing written); `stage reply without final keeps the event pending; with final answers it`; `decideChange accept updates model.yaml and logs an event`; `a change that no longer applies becomes stale and is pending until the next reply` (two changes removing then updating the same element; accept first, accept second → stale; `pendingItems` contains `{type:'stale'}`; next reply clears it); `triage requires a rationale for accepted`; `triage in the mitigations stage notifies the agent; in threats it does not`; `threadStatus of a threat thread follows the threat status`; `reviewStatus counts working items and exposes pendingStage`.

- [ ] **Step 2: Run** — expect FAIL.

- [ ] **Step 3: Implement.** Extract `applyItem` from `applyDecisions` (keep `applyDecisions` delegating until Task 4 deletes it). Move the proposal branch of `validateFolder` into `checkChanges`; `validateFolder` keeps calling the old branch until Task 4.

- [ ] **Step 4: Run** `npm test` — PASS; `npm run typecheck`.

- [ ] **Step 5: Commit** `feat: agent replies, inline decisions and triage in the thread store`

### Task 3: CLI — `await-review` rewrite and `reply`

**Files:**
- Rewrite: `src/cli/commands/awaitReview.ts`
- Create: `src/cli/commands/reply.ts`; register in `src/cli/index.ts`
- Test: `tests/cli/cli.test.ts`

**Interfaces:**
- Consumes: `pendingItems`, `markPickedUp`, `reply`, `readThreads`, `currentStage` (Task 2).
- Produces CLI contracts:
  - `await-review <folder> [--timeout 540] [--new]`: polls every 500 ms; touches `review/.listening` (create if missing, `fs.utimes`) at start and at least every 5 s while waiting. When pending is non-empty prints one line `{"status":"pending","stage":<stage>,"threads":[PendingThread…],"stages":[PendingStage…]}`, calls `markPickedUp`, exits 0. Timeout: `{"status":"timeout"}` exit 2, except `--timeout 0` with nothing pending prints `{"status":"none"}` exit 0. Drafting: exit 1 with the existing message.
  - `reply <folder> <th-N|e-N> --file <path|-> [--changes <yaml file>] [--final]`: `--changes` file is a YAML list of change items. Success prints `{"thread":"th-N","message":"m-N"}` exit 0; issues print `error <code> <path>: <message>` lines to stderr, exit 1; unknown id exit 1.

- [ ] **Step 1: Failing tests** in `tests/cli/cli.test.ts` (seed via `postMessage`/`postStageEvent` with a done draft):
  - `await-review prints pending threads and marks them picked up`; a second `--new --timeout 0` prints `{"status":"none"}`; a second plain call with `--timeout 0` prints the same item again.
  - `await-review touches review/.listening`.
  - `reply posts markdown from a file and from stdin` (stdin via `execFile` input).
  - `reply with --changes validates ops` (bad op → exit 1, stderr contains `id-missing`, `threads.json` unchanged).
  - `reply to a stage event needs --final to answer it`.
  - Delete the old await-review round tests.

- [ ] **Step 2: Run** `npx vitest run tests/cli/cli.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: await-review returns pending thread items; reply command`

### Task 4: Server routes, README and validate on threads

Round code stays in place (the web still imports its types) until Task 8 deletes it.

**Files:**
- Modify: `src/server/routes.ts`, `src/server/server.ts` (watcher ignores `review/.listening`), `src/model/validate.ts` (drop proposal branch and `includeProposal` option), `src/render/readme.ts`, `src/cli/commands/render.ts`, `web/src/api.ts` (add `threads`, `listeningAt` to `AppState`; `current` becomes `reviewStatus`'s type)
- Test: `tests/server/server.test.ts`, `tests/model/validate.test.ts`, `tests/render/readme.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces HTTP API (JSON bodies; 404 unknown thread/change, 409 `ConflictError`, 422 `{issues}`):
  - `GET /api/state` → `{ model, issues, layout, draft, threads: ThreadsFile, current: ReturnType<typeof reviewStatus>, listeningAt: string | null }` (`listeningAt` = mtime ISO of `review/.listening`).
  - `POST /api/threads` `{ target, text, explain? }` → `{ thread, message }`
  - `POST /api/threads/:id/messages` `{ text, explain? }` → `{ thread, message }`
  - `POST /api/threads/:id/resolve` / `/reopen` → `{ thread }` (409 on a threat thread: resolve by triage)
  - `POST /api/changes/:id/decide` `{ decision, reason? }` → `{}` or 422 `{ issues, stale: true }`
  - `POST /api/triage` `{ threat, status, rationale? }` → `{}`
  - `POST /api/stage` `{ toStage }` → `{ event }`
  - `/api/submit` and `/api/decide` are removed in Task 8.
- README: `corrections(threads: ThreadsFile): string[]`, `renderReadme(model, threads, opts)`. Lines: `<label>: <reason>` for accepted changes, `<label> (override): <reason> — user: <reason>` for overridden pushbacks, `<label> (agent pushback upheld): <message>` for accepted pushbacks, where label is the target id, `canvas`, or the stage name. `render` command reads threads via `readThreads`.

- [ ] **Step 1: Failing tests**: server tests for each route (happy path + 409 while drafting + 404 unknown) and that touching `review/.listening` sends no WebSocket `changed` event within 300 ms; readme test `corrections come from thread decisions`; validate test that a stray `review/round-01/proposal.yaml` is ignored.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `state()` returns `current: reviewStatus(...)`, keeps `rounds` for now. Where the web reads `current.round` or the old `Status` values, adjust minimally so `npm run typecheck` passes (Tasks 7–8 replace those components).
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat: thread API routes; README corrections from threads`

### Task 5: Markdown and mermaid rendering

**Files:**
- Create: `web/src/markdown.tsx`
- Modify: `package.json` (deps), `web/src/styles.css`
- Test: `tests/web/markdown.test.tsx`

**Interfaces:**
- Produces: `export function Markdown({ text }: { text: string }): JSX.Element` — renders `marked.parse(text, { async: false, gfm: true, breaks: true })` with an `html` renderer override that returns `''` (raw HTML dropped), sanitised by `DOMPurify.sanitize(…, { ADD_ATTR: ['target'] })` with a hook that sets `target="_blank" rel="noopener noreferrer"` on `<a>`. Code blocks with lang `mermaid` render as `<div class="mermaid-block" data-src>`; an effect dynamically imports `mermaid`, calls `initialize({ startOnLoad: false, securityLevel: 'strict', theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default' })` once, and `render(uniqueId, src)` per block. On error: `<pre><code>{src}</code></pre>` plus `<p class="mermaid-error">{message}</p>`.

- [ ] **Step 1: `npm install marked@^18.3.0 dompurify@^3.5.0 mermaid@^12.4.0`**
- [ ] **Step 2: Failing tests**: `renders bold, code and lists`; `drops script, img onerror, inline handlers and javascript: links` (assert no `script`, no `onerror`/`onclick` attributes, `a[href^="javascript"]` absent); `links open in a new tab with noopener`; `mermaid block renders the svg from mermaid.render` (`vi.mock('mermaid', …)` returning `{ default: { initialize, render: async () => ({ svg: '<svg data-ok></svg>' }) } }`, wait for `svg[data-ok]`); `mermaid parse error shows source and error`.
- [ ] **Step 3: Run** — FAIL. **Step 4: Implement.** **Step 5: Run** — PASS; `npm run build` succeeds and `dist/web/assets` contains a separate mermaid chunk.
- [ ] **Step 6: Commit** `feat: markdown and lazy mermaid rendering for thread messages`

### Task 6: Thread component

**Files:**
- Create: `web/src/components/Thread.tsx`, `web/src/useThreads.ts`
- Modify: `web/src/api.ts` (client calls), `web/src/styles.css`
- Test: `tests/web/thread.test.tsx`

**Interfaces:**
- Consumes: `Markdown` (Task 5), API (Task 4), `opLine` (`web/src/proposalPreview.ts`), `EvidenceList`, `threadStatus` (import from `@core/review/threads.js`).
- Produces:
  ```ts
  // api.ts
  export const postThread: (body: { target: ThreadTarget; text: string; explain?: boolean }) => Promise<{ thread: Thread; message: Message }>
  export const postMessage: (thread: string, body: { text: string; explain?: boolean }) => Promise<…>
  export const resolveThread: (thread: string, resolved: boolean) => Promise<…>
  export const decideChange: (change: string, body: { decision; reason? }) => Promise<object>
  export const postTriage: (body: { threat; status; rationale? }) => Promise<object>
  export const postStage: (toStage: Stage) => Promise<{ event: StageEvent }>
  // useThreads.ts
  export function useThreads(state: AppState | null): {
    forTarget(t: ThreadTarget): Thread | undefined
    canvasThreads: Thread[]
    orphans: Thread[]            // item threads whose target id is not in the model
    post(target: ThreadTarget, text: string, explain?: boolean): Promise<void>
    resolve(id: string, resolved: boolean): Promise<void>
    decide(change: string, d: { decision; reason? }): Promise<void>
    error: string | null
    preview: Change | null; setPreview(c: Change | null): void   // drives diagram preview
  }
  // Thread.tsx
  export type ThreadProps = { target: ThreadTarget; thread?: Thread; model: Model | null; readOnly?: boolean; actions: ReturnType<typeof useThreads>; collapsible?: boolean }
  export function Thread(props: ThreadProps): JSX.Element
  ```
- Behaviour (spec "Threads", "Agent replies and changes", "Explain"): messages oldest first; user and agent text through `Markdown`; event messages as one muted line. Status line: `queued` → "Waiting for the agent", `replying` → "Agent is replying…". Reply box: Enter sends, Shift+Enter newline, disabled while the post is in flight, cleared on success, kept on error. Explain button (item targets only) posts `EXPLAIN_TEXT[type]` with `explain: true`; hidden when the thread's last pending message is already an explain. Resolve button on non-threat threads; a resolved thread collapses to one line "Resolved · N messages" that expands on click. Change items: op lines, Accept/Reject (change) or Agree/Override + reason input (pushback, Override confirm disabled until reason non-empty); decided → shows the decision, no buttons; stale → shows "No longer applies" and the error. Hover/focus on a change item calls `setPreview`.

- [ ] **Step 1: Failing tests** (render `Thread` with a fixture thread and a stub `actions` of `vi.fn()`s): `renders agent markdown`; `Enter posts and Shift+Enter adds a newline`; `double Enter while posting sends once`; `Explain posts the fixed threat text`; `no Explain on canvas threads`; `accept and reject call decide`; `override needs a reason`; `stale change shows the error and no buttons`; `resolved thread collapses and expands`; `queued and replying status lines`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: thread component with inline decisions and Explain`

### Task 7: Threats and Mitigations tabs on threads

**Files:**
- Modify: `web/src/components/ThreatsTab.tsx`, `web/src/components/MitigationsTab.tsx`
- Test: `tests/web/threats.test.tsx` (rewrite triage/comment cases)

**Interfaces:**
- Consumes: `Thread`, `useThreads`, `postTriage`.
- Produces:
  ```ts
  ThreatsTabProps = { model: Model; threads: ReturnType<typeof useThreads>; onTriage: (t: { threat: string; status: 'mitigate' | 'accepted' | 'not-applicable'; rationale?: string }) => Promise<void>; readOnly?: boolean; selected?: string; onSelect?: (id: string) => void; working?: boolean; since?: string }
  MitigationsTabProps = { model: Model; threads: ReturnType<typeof useThreads>; readOnly?: boolean; onSelectThreat?: (id: string) => void; working?: boolean; since?: string }
  ```
- Behaviour: remove `pendingTriage`, `onClear`, the "Pending:" line, the Comment button. Triage buttons call `onTriage` immediately (rationale box unchanged for accepted / not-applicable); `aria-pressed` reflects the threat's current status. Each card renders `<Thread target={{type:'threat',id}} …/>` under its body (collapsed when resolved). Mitigation cards likewise with `type:'mitigation'`.

- [ ] **Step 1: Failing tests**: `Mitigate calls onTriage immediately`; `accept still requires a rationale` (existing test adapted); `pressed state follows model status`; `each threat card has its thread with Explain`; `each mitigation card has its thread`; drop tests of pending triage and `CommentPanel`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: threads and immediate triage on threat and mitigation cards`

### Task 8: App integration — model stage, stage threads, header, cleanup

**Files:**
- Modify: `web/src/App.tsx`, `web/src/components/StageBar.tsx`, `web/src/agentWork.ts`, `web/src/useStageView.ts` (keep only `view`/`setView`/`selectThreat`; triage storage removed), `web/src/useComments.ts` → replace with pin helpers in `web/src/pins.ts` (`pinPosition` moves there)
- Delete: `web/src/components/CommentPanel.tsx`, `web/src/components/ProposalView.tsx`, `web/src/useProposal.ts`, `web/src/useComments.ts`, `tests/web/comments.test.tsx`, `tests/web/proposal.test.tsx`
- Delete backend rounds: `/api/submit` and `/api/decide` routes; from `src/review/store.ts` everything round-related (`submit`, `decide`, `listRounds`, `findPending`, `deriveStatus`, `RoundInfo`, comment/submission/triage schemas); `applyDecisions` in `src/proposal/apply.ts`; `ProposalSchema`, `DecisionSchema`, `DecisionsSchema` in `src/proposal/schema.ts`; `rounds` from `/api/state`; round tests in `tests/review/store.test.ts`, `tests/proposal/apply.test.ts`, `tests/server/server.test.ts`, `tests/cli/cli.test.ts`
- Test: `tests/web/app.test.tsx` (new), `tests/web/threats.test.tsx` (StageBar and agentWork cases), `tests/server/server.test.ts` (`/api/submit` and `/api/decide` → 404)

**Interfaces:**
- Consumes: everything above; `previewOf` from `web/src/proposalPreview.ts` (adapt its signature to `previewOf(model, change: ChangeItem)` returning the same `{ ok, model, highlight }` shape).
- Produces:
  ```ts
  StageBarProps = { stage: Stage; status: 'drafting' | 'agent-working' | 'awaiting-user'; working: number; listeningAt: string | null; pendingStage?: { toStage: Stage; since: string }; issues?: Issue[]; view?: Stage; gate: { threatsDone: boolean }; unresolved: number; undecided: number; onView?: (s: Stage) => void; onStage?: (toStage: Stage) => void }
  export function threatsGate(model: Model, f: ThreadsFile): boolean   // in web/src/agentWork.ts: threats event answered (final), no undecided add-threat change in the threats stage thread, no open threats
  export function agentWork(current: ReturnType<typeof reviewStatus>): { toStage?: Stage; since?: string } | undefined
  ```
- Behaviour:
  - Header status: drafting text unchanged; `working > 0` → "Agent is working on N message(s)…"; else "Waiting for you"; plus "Agent is not listening" when `working > 0` and `listeningAt` is null or older than 30 s (re-evaluate on a 5 s interval).
  - "Threats triaged → Mitigations" disabled unless `threatsGate`. Model / Mitigations action buttons show `· N unresolved · M undecided` when non-zero, never disabled by them. "Return to <stage>" posts a stage event; no "sends pending" text, no "unsent" badge.
  - Side panel top: the stage thread for the current view (`{type:'stage', stage: view}`), no Explain. Below it on the Model tab: Inspector, then the selected item's `Thread` (element/flow/boundary). Clicking empty canvas opens a new-thread composer for that point (a `Thread` with no `thread` and a canvas target); diagram pins = unresolved item threads (label = message count) + canvas threads (label = message count) via `pinPosition`; clicking a canvas pin shows its thread in the side panel.
  - "Threads on removed items" section (in the stage thread area) lists `orphans`, each as a collapsed `Thread`, read-only.
  - Diagram preview: when `threads.preview` is set, pass `previewOf(live, preview)` model/highlight to `Diagram`, as the proposal preview did.
  - Remove "Your comments", "Agent proposes", localStorage drafts.

- [ ] **Step 1: Failing tests** in `tests/web/app.test.tsx` (mock `getState` / `connectChanges` from `api.js` with `vi.mock`, state fixtures built with the example model): `stage thread shows at the top of the side panel`; `selecting orders-fn shows its thread`; `canvas click opens a composer and posting calls postThread with a canvas target`; `orphan threads are listed under Threads on removed items`; `not listening appears after 30 s with queued items` (fake timers, `listeningAt` 31 s old); StageBar: `threats gate disabled with an open threat, enabled when all triaged and the stage answered`; `undecided count is shown but does not disable Finish`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement**, delete the listed files. **Step 4: Run** `npm test`, `npm run typecheck`, `npm run build` — PASS.
- [ ] **Step 5: Commit** `feat: threaded review across all stages; remove batch comments and proposals UI`

### Task 9: Skill and schema reference

**Files:**
- Modify: `skills/threat-model/SKILL.md`, `skills/threat-model/references/schema.md`
- Test: `tests/skill/skill.test.ts`

**Interfaces:** documents Tasks 2–3 contracts exactly.

- Content (spec "Skill changes"):
  - CLI table: replace the `await-review` row; add `threatify reply <folder> <th-N|e-N> --file <md|-> [--changes <yaml>] [--final]`; `validate` row loses "and the pending proposal".
  - Rules 4 and 5: "proposal" → "changes attached to a reply"; rule 4: after `progress --done`, change the model only through `reply --changes`.
  - Replace steps 4–8, "Reading a submission", "Responding to comments" with: the loop (`await-review` → answer every thread and stage item with `reply` → await again; answer thread items before stage items); incremental stage work (post threats/mitigations in several `reply e-N --changes` calls, `await-review --new --timeout 0` between them and answer what it returns, last call with `--final`); Explain answers per target type (threat: step-by-step scenario grounded in evidence — entry point, prerequisites, each hop, outcome — with a mermaid `sequenceDiagram` where it helps; mitigation: how it breaks that path and what remains; element/flow/boundary: what it is here and what matters for security); triage items in the mitigations stage (add or remove the mitigation, or reply briefly); stale items (send a replacement change or explain); reply style (short markdown, small mermaid diagrams for attack paths and before/after, never redraw the whole model); Done stage (final reply with no changes, then `render`, `stop`).
  - `schema.md`: replace "Proposals" with "Replies and changes" (change item YAML list format, pushback requirements) and "await-review output" (the JSON shape with one example).
- [ ] **Step 1: Failing test** in `tests/skill/skill.test.ts`: `SKILL.md documents reply and not proposal.yaml` (contains `threatify reply`, `--final`, `await-review --new`; does not contain `proposal.yaml` or `round-NN`); `schema.md change example parses with ChangeItemSchema` (extract the first ```yaml block under "Replies and changes", parse, validate each item).
- [ ] **Step 2: Run** — FAIL. **Step 3: Edit the docs.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `docs: skill review loop on threads and replies`

### Task 10: End-to-end loop

**Files:**
- Rewrite: `tests/e2e/loop.spec.ts`

- [ ] **Step 1: Write the spec** (uses `startServe`, `cli` from `tests/e2e/serve.ts`; collect `page.on('console')` errors):
  1. Click `[data-tf-id="orders-fn"]`, type "Orders λ is outside the VPC" in its thread, Enter. `await-review --timeout 10` → `threads[0].target` = `{type:'element',id:'orders-fn'}`, `pending[0].text` matches. The thread shows "Agent is replying…".
  2. `reply <th> --file -` with markdown containing `**VPC**` and a ` ```mermaid\nsequenceDiagram\n  A->>B: hi\n``` ` block, plus `--changes` with one `update element orders-fn` change. The page shows bold "VPC", an `svg` inside the thread, and an Accept button. No console messages containing `Content Security Policy`.
  3. Click Accept → `model.yaml` has the update; thread shows "Change accepted".
  4. Click "Model looks right → Threats"; `await-review` → `stages[0].toStage === 'threats'`; reply to the event with one `add threat` change and `--final`. Accept it in the Threats stage thread; the threat card appears with its thread.
  5. Click Explain on the card → `await-review` item has `explain: true` and the fixed text.
  6. Mitigate the threat → `model.yaml` status `mitigate` immediately; "Threats triaged → Mitigations" becomes enabled.
- [ ] **Step 2: Run** `npm run build && npm run e2e` — PASS (also `zoom.spec.ts`).
- [ ] **Step 3: Commit** `test: e2e review loop on threads`
