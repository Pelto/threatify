---
name: threat-model
description: Use when the user asks to threat model something (a flow, component, function, service or whole system), or asks what could go wrong security-wise in a cloud design. Drafts an evidence-backed model, opens a local review workspace, and walks through threats and mitigations with the user.
---

# Threat model

You produce a snapshot threat model of what exists now, as a folder of plain files in the user's repo. You draft it from code, IaC and read-only cloud queries. The user watches the draft take shape on a local web page while you investigate, then reviews it there. You and the user refine it together through the CLI's file protocol, then you render a Markdown document.

## The CLI

Call it as `<skill dir>/../../bin/threatify`, where `<skill dir>` is the "Base directory for this skill" path you were given when this skill loaded. Resolve it to an absolute path once and reuse it. Below, `threatify` means that path.

- The first call builds the package (`npm ci` and `npm run build`, progress on stderr). It may take several minutes. Node 22 or newer is required. Do not interrupt it. Run `threatify --help` once first, with a long Bash tool timeout (10 minutes, `timeout: 600000`), so the build finishes before you rely on the CLI.
- Exit codes: `0` ok, `1` errors (read the output and fix), `2` `await-review` timed out. `await-review --timeout 0` with nothing waiting prints `{"status":"none"}` and exits `0`.
- `<folder>` below is the model folder, e.g. `security/threat-models/2026-11-29-orders-api`.

| Command | Use |
|---|---|
| `threatify init` | create `threatify.yaml` (and git-ignore `threatify.local.yaml`) |
| `threatify new <slug>` | create the dated model folder, prints its path |
| `threatify validate <folder>` | check schema, references and evidence. Prints `error`/`warning` lines |
| `threatify serve <folder>` | start the workspace, prints `{"url","port","pid"}` |
| `threatify progress <folder> "<finding>" [--ids a,b]` | log a drafting finding to the page's feed. `--ids` highlights those model items |
| `threatify progress <folder> "<summary>" --done` | end the draft: validates the model (refuses on errors) and opens it for review |
| `threatify await-review <folder> [--timeout 540] [--new]` | block until the user has something for you (messages, stage changes, triage, stale changes), prints one JSON line. `--new` skips items you already picked up |
| `threatify thread <folder> <th-N>` | print a whole thread, full change ops included |
| `threatify reply <folder> <th-N\|e-N\|type:id\|stage> --file <md\|-> [--changes <yaml>] [--final]` | answer a thread, a stage event, or an item (`element:<id>`, `flow:`, `boundary:`, `threat:`, `mitigation:`) or `stage` (finds or opens its thread) with markdown, optionally attaching changes to the model. `--final` on `e-N` marks the stage event answered |
| `threatify render <folder>` | write `README.md` and `diagram.svg`. Refuses if the model has errors |
| `threatify stop <folder>` | stop the workspace server |

## Rules

Read these before you start. They are what separates a useful model from noise.

1. **Evidence on everything.** Every boundary, element, flow, principal, threat and existing control has at least one evidence entry, of one of four kinds: `file`, `resource`, `verified`, `asserted`. Formats and examples are in `references/schema.md`. `file` refs are `org/repo/path:line` or `org/repo/path:start-end`, and `org/repo` must be in `scope.repos` with a commit. Repo names are exactly `org/repo` (two parts): GitLab subgroups are not supported yet.
2. **Never invent evidence.** Cite a file and line only after you read that line at the snapshot commit. Record a `verified` entry only for a check you actually ran or the user actually did. If you cannot back a claim, ask the user and record `asserted` with their reason.
3. **Validate after every write.** Run `threatify validate <folder>` after every write to `model.yaml`. `reply` checks the changes you attach against the current model and refuses a broken one. Fix all errors before continuing. Treat `possible-secret` warnings as errors: `reply` refuses a reply whose text, change reasons, pushback messages or evidence output look like a secret.
4. **Edit `model.yaml` directly only for the first draft** (until `progress --done`). After that, change the model only through `reply --changes`: the user accepts or rejects each change on the page and the server applies it. Never touch `README.md` or `diagram.svg`. They are generated.
5. **Push back, never silently comply.** If a user message contradicts the evidence (the message says the function is outside the VPC, the IaC says it is inside), attach a `pushback` item quoting the evidence. The user may override it on the page with a reason. Do not apply the change yourself, and do not argue again once they override.
6. **Check existing controls first.** Before you raise a threat, look for controls that already cover it (config, IAM conditions, WAF, validation in code, network placement). If they cover it, record the threat with status `mitigated`, list them in `existingControls` with evidence, and move on. Do not leave covered threats open.
7. **No generic STRIDE filler.** No "an attacker could spoof X" per arrow. Each threat names a concrete element, flow or boundary, describes the attack in terms of this system in `narrative`, cites the code or IaC it rests on, and carries likelihood and impact. Set `checklistRef` when a checklist item prompted it. Fewer, specific, evidenced threats beat many vague ones.
8. **Cloud access is read-only.** Follow `references/cloud-readonly.md`. Name the profile and account to the user before the first call. Redact secrets, env var values, tokens and connection strings to `«redacted»`, and store only the excerpt that supports the claim.
9. **One environment per model.** Default to `prod`. If the request or repo does not make it clear, ask. Resolve per-environment IaC config for that environment (see `references/discovery.md`).
10. **Drift.** When IaC (`file`) and the deployed state (`verified`) disagree about the same property, record both, model the deployed value, and raise the drift as a threat.
11. **Ask in the terminal, one question at a time.** Use it for scope ambiguity, sources, environment and missing repo paths. Do not ask the user to read files you can read.
12. **Always include the workspace link.** Any terminal message that points the user at the page (workspace opened, draft ready, reply posted, stage answered, await timed out, final summary while the server runs) contains the full URL from `serve`, `?key=` included, as a clickable link. Never write "on the page" or "in the workspace" without it: the user should never have to ask for the link. If you no longer have it, run `threatify serve <folder>` (idempotent: it prints the running server's URL). The key goes only in terminal messages to the user, never in `progress` text, replies, model files or commits.

## Workflow

Work through these in order. Stages can be revisited.

### 1. Scope

- [ ] Parse the request. If it is ambiguous (several candidate flows or services), ask one question.
- [ ] Choose the C4 level: whole system, container level; a service or component, container level with that component expanded; a flow, the elements on its path with the flow in `focus`; a function, component level around that function.
- [ ] Choose the environment (rule 9).
- [ ] Decide which repo hosts the models. In a multi-repo session, ask the user which one, defaulting to the current repo. Run `init` and `new` from the root of that repo (`cd` there first): they find `threatify.yaml` and `modelsDir` relative to the working directory.
- [ ] If there is no `threatify.yaml` at the repo root, ask the user about sources (see step 3), then run `threatify init` and offer to record repos and cloud targets in it. Machine-specific repo paths belong in `threatify.local.yaml`, which `init` git-ignores. Format: `modelsDir`, `repos: [{name: org/repo, path, remote}]`, `cloud: [{environment, provider, account, region, profile}]`.
- [ ] Run `threatify new <slug>` (slug from the request, e.g. `orders-api`). It prints an absolute path. Use that path as `<folder>` for the rest of the session, from any working directory.

### 2. Open the workspace

Open it now, before you investigate, so the user watches the model being built instead of waiting.

- [ ] Run `threatify serve <folder>`. It prints `{"url","port","pid"}`. The port is deterministic per folder unless you pass `--port`. It runs fine with no `model.yaml` yet.
- [ ] **Post the link to the user right away**, as your very next message after `serve` returns and before any other command: the full URL, including the `?key=` part, as a clickable link. Tell them the diagram fills in as you go and that you'll ask for feedback when the draft is done. Do not hold it back until you have run `progress` or started investigating. Keep the URL: you repeat it in every later message that points at the page (rule 12).
- [ ] Run `threatify progress <folder> "<what you are about to do>"` (for example `"Scoping the orders flow in prod: reading infra/ first"`). This puts the page into drafting mode: it shows a live feed and blocks review until you finish the draft.

### 3. Discover and draft (live)

Build `model.yaml` in passes and report as you go. The page reloads on every write. Aim for an update at least every minute or two: long silent stretches are what this stage is designed to avoid.

- [ ] **Establish the sources.** Ask which apply: this repo, other repos, things set up manually (no code), or a mix. Any of these is fine, and `scope.repos` may be empty for a manual model. Repos come from `threatify.yaml`, from the request, and from references you find in code (see `references/discovery.md`, "Cross-repo signals"). For a repo you don't know the path of, ask the user for its local path.
- [ ] **Record each repo.** For every repo you will cite: `git -C <path> rev-parse HEAD` for `commit`, `git -C <path> remote get-url origin` for `remote`, and `git -C <path> status --porcelain` for `dirty` (list the dirty files). Put them in `scope.repos` with `name: org/repo`, which is exactly the two-part `org/repo` form (GitLab subgroups such as `group/sub/repo` are not supported yet). Also record `path` for every repo: the repo root, absolute or relative to the models root. Without it, `validate` cannot verify that repo's file evidence. Add the other repos' paths to `threatify.local.yaml` too.
- [ ] **Read the IaC first, then the application code.** Use `references/discovery.md` for where things live per stack, and to resolve the chosen environment's config. Cover boundaries (account, region, network, subnet, perimeter), elements, flows, principals (trust and permissions), auth checkpoints and notable config.
- [ ] **Verify against the cloud** where something is not in IaC, may have drifted, or is security-relevant enough to confirm. Follow rule 8. Record `verified` and `resource` evidence, and fill `scope.cloud`.
- [ ] **Write `<folder>/model.yaml` incrementally**, with evidence on everything, using `references/schema.md`. `references/example/model.yaml` is a complete worked example (API Gateway, custom authorizer, Lambda, DynamoDB, S3). Keys in schema order. Flows connect concrete elements, not C4 group elements. Suggested passes: scope, boundaries and elements first, then flows, then principals and auth checkpoints, then config and drift. Each write adds whole items with their evidence, so every intermediate model is valid.
- [ ] **After every write, run `threatify validate <folder>`** and fix errors before the next step (rule 3). Then log what you found: `threatify progress <folder> "<finding>" --ids <ids it added or changed>`. Also log notable steps that do not change the model yet (`"Checking the deployed Lambda config in account 1234 (read-only)"`).
- [ ] Progress messages are one short sentence the user can read at a glance. Name the thing and where it came from: `"Found public REST API orders-api (infra/api.tf:12)"`, `"Lambda orders-fn runs inside the VPC (deployed config matches IaC)"`. They follow rule 8: no secrets, values or tokens. `progress` refuses text that looks like a secret.
- [ ] Warnings: investigate each. `unverifiable` means the repo is not cloned locally and is acceptable, but if `validate` reports many of them, set `path` on each repo in `scope.repos` (or in `threatify.local.yaml`) so they get verified.
- [ ] **Finish the draft:** `threatify progress <folder> "Draft complete: <n> elements, <n> flows, <n> boundaries" --done`. It validates first and refuses while the model has errors. Only then does review start and will `await-review` wait (it exits `1` while the draft is open).
- [ ] Ask for feedback in the terminal in one or two lines, starting with the workspace link: the draft is ready at `<url>`, review the diagram on the Model tab, start a thread on anything wrong or missing (each message goes to you as soon as it is posted), then use the stage button to move on to Threats when the model looks right.

### 4. The review loop

Once review starts, `progress` is closed. The user talks to you in threads on the page (one per element, flow, boundary, threat, mitigation or canvas pin, plus one per stage), and everything they send queues up for you. Change the model only through `reply --changes` (rule 4).

Repeat until the review is done:

- [ ] Run `threatify await-review <folder> --timeout 540` with a Bash tool timeout above 540 seconds (for example `timeout: 590000`), or run it in the background if your harness supports background commands that notify on exit, and wait for the notification. See "Reading await-review" below.
- [ ] Answer **every** item it returned with `threatify reply`, then await again. Answer thread items before stage items. A thread reply answers the pending items it received from `await-review`; anything posted since stays pending. Items you do not answer come back on the next plain `await-review` (`--new` skips items already picked up, stale changes included once you have picked them up).
- [ ] Write the reply as a short markdown file and run `threatify reply <folder> th-N --file reply.md` (use `--file -` for stdin). Add `--changes changes.yaml` when the model should change (format in `references/schema.md`, "Replies and changes"). `reply` refuses a reply whose changes do not validate, prints the errors and exits `1`: fix them and send again. Warnings (for example an unverifiable file reference) are printed to stderr and the reply is still posted. Each change item must apply on its own against the current model: the user decides items one at a time, in any order, so put dependent ops (an add and the update that references it) in the same item, never in separate items.
- [ ] To propose a change the user asked for in the terminal, or to raise something about an item, reply on the item's thread: `threatify reply <folder> element:orders-fn --file reply.md [--changes changes.yaml]` (`stage` when it is about adding something; the item must already exist). The page lists it under "awaiting you".
- [ ] Tell the user in one line that the reply is on the page, with the workspace link, then await again.

### 5. Model stage (stage: model)

Answer the user's messages as in step 4. The user moves on with the Threats button, which queues a stage event. If `await-review` times out repeatedly, check that the server still runs (`threatify serve <folder>` is idempotent and prints the URL again) and post the link to the user again.

### 6. Threats (stage: threats)

You enter this stage when `await-review` returns a stage item with `toStage: "threats"`. Answer it in the stage thread with `threatify reply <folder> e-N`: the new threats go in as `add` changes, one item per threat, each with a short `reason`. Work incrementally (see "Stage work is incremental").

- [ ] Read `references/checklists/core.md`, plus the checklist for each provider in the model (`aws.md`, `azure.md`, `gcp.md`).
- [ ] Sweep the model as `core.md` describes: STRIDE per element kind, extra care at boundary-crossing flows and auth checkpoints, and the cross-cutting themes. Add the provider checklist items that apply.
- [ ] For each candidate, apply rules 6 and 7: look for existing controls first, then write a specific, evidenced threat. Status `mitigated` if controls cover it, otherwise `open`. Use `T1`, `T2`, ... ids that do not clash with existing ones or with proposals still undecided.
- [ ] If the user revisits the stage (forward again after Return), add only what is missing. Do not re-sweep.

The user sets a status on each threat on the page (`mitigate`, `accepted`, `not-applicable`, or leaves `open`) with a rationale for accepted and not-applicable. The server applies that to `model.yaml` itself. Do not re-apply it and do not write ops for it. Respond to messages in a threat's thread as in "Responding to messages".

### 7. Mitigations (stage: mitigations)

You enter this stage on a stage item with `toStage: "mitigations"`. Answer it in the stage thread with the mitigations as `add` changes, incrementally.

- [ ] For every threat with status `mitigate`, propose a mitigation (`M1`, `M2`, ...): `threats` (the ids), `targets`, a `description`, a concrete `change` sketch naming the files and IaC or code to change, and `priority`. Each mitigation should map cleanly onto a ticket. Mitigations have no `evidence` field.
- [ ] A `mitigate` threat with no mitigation gives an `unmitigated` warning: resolve it.
- [ ] **Triage items.** In this stage, when the user changes a threat's status to or from `mitigate`, a `triage` item arrives in that threat's thread. Add the mitigation (an `add` change) for a threat now marked `mitigate`, remove the mitigation (a `remove` change, plus updates to anything that referenced it) for one no longer marked, or reply briefly if nothing needs to change.

### 8. Finish (stage: done)

You get a stage item with `toStage: "done"`.

- [ ] Reply to the event with a short final message and no changes: `threatify reply <folder> e-N --file final.md --final`. This is required: it releases the page from the waiting state. Do it before `render`.
- [ ] Run `threatify validate <folder>`. The user can no longer decide changes at this point, so fix any errors yourself now (or, if one needs a decision, tell the user in your final reply what to change). `render` refuses to run while the model has errors.
- [ ] Run `threatify render <folder>`. It writes `README.md` and `diagram.svg`.
- [ ] Run `threatify stop <folder>`.
- [ ] Summarise in the terminal: the folder path, counts by status (`open`, `mitigated`, `mitigate`, `accepted`, `not-applicable`), the number of mitigations, and the top open items (high impact first). Mention that ticketing is up to the user: each mitigation in `model.yaml` and the README is self-contained, so offer to file them through whatever tracker is connected.

## Reading await-review

`await-review` prints one JSON line.

```json
{"status":"pending","stage":"model","threads":[{"thread":"th-3","target":{"type":"element","id":"orders-fn"},"history":[],"pending":[{"type":"message","id":"m-7","text":"This is not in the VPC","explain":false}]}],"stages":[]}
```

- `status: "timeout"` with exit code `2`: nothing arrived. Run the same command again. Repeat as long as the user may still be reviewing. With `--timeout 0` and nothing waiting you get `{"status":"none"}` and exit `0`. It exits `1` while the draft is still open.
- `stage`: the current stage (`model`, `threats`, `mitigations`, `done`).
- `threads[]`: one group per thread with something pending. `thread` is the id (`th-N`) you reply to, `target` is what it is about (`type` is `element`, `flow`, `boundary`, `threat`, `mitigation`, `canvas` or `stage`; for a `canvas` thread read `anchor` and `near` to see what the user points at, and if neither is set ask in the reply what they mean), and `history` is the context: the last 8 messages of the thread that are not themselves pending (`omitted: n` says how many older ones were dropped). Changes in history are compact (`id`, `kind`, `reason`, `ops` as `op`/`entity`/`id` without values, `decision`, `stale`); run `threatify thread <folder> <th-N>` to read the whole thread with full ops.
- `threads[].pending[]`, each of these needs an answer:
  - `message`: a user message, with `explain: true` when it is one of the fixed Explain questions (see "Explain answers").
  - `stale`: a change you proposed that no longer applies because the model moved on. It carries the `error`, and its `kind`, `reason`, `ops` (and `message` for a pushback). Send a replacement change, or explain why none is needed.
  - `triage`: the user changed a threat's status to or from `mitigate` in the mitigations stage (see step 7).
  - `rejected`: the user rejected your change `change` and gave a `reason`. Revise per the reason and propose again, or explain why not; do not re-send the same change unchanged.
- `stages[]`: `{event, toStage}`. Answer with `reply <folder> <event>`.

Before answering, re-read the current `model.yaml`: the server may have applied decisions since you last looked.

## Responding to messages

For each user message, decide:

1. **The message is right or the model was incomplete.** Check the code or cloud if needed. Attach a `change` item with ops and evidence for anything you add. If the user knows something that nothing in code or cloud shows, add `asserted` evidence with their reason.
2. **The message contradicts the evidence.** Attach a `pushback` item: `message` explaining, `evidence` with the entries that contradict the message (file refs you have read, or a fresh read-only check). Offer the correction the user probably wanted as `ops` only if they override. See rule 5.
3. **The message is a question or needs nothing changed.** Just answer in the reply text, with no change item.

Keep the changes small and each item self-explanatory: the user accepts or rejects them one by one on a diff. Undecided changes block nothing.

## Reply style

- Short markdown. Lead with the answer. Quote file refs and values, not whole files.
- Use mermaid for attack paths (a `sequenceDiagram`) and for before/after of a change (a `flowchart`). Keep each diagram small, a handful of nodes. Never redraw the whole model.
- Follow rule 8: no secrets, values or tokens. `reply` refuses text that looks like a secret. A reply is at most 20,000 characters.

## Explain answers

The page has an Explain button on every thread except canvas pins and stage threads. It arrives as a `message` with `explain: true` and one of these fixed questions. Answer in the reply. An explanation stays in the thread: do not write it into the model unless the user asks, and then it comes back as a normal change.

- **Threat** ("How would this attack materialize?"): a concrete, step-by-step scenario grounded in the evidence: the entry point, what the attacker needs first (prerequisites), each hop, and the outcome. Cite the file or resource for each hop. Add a mermaid `sequenceDiagram` where the hops between actors help.
- **Mitigation** ("How does this change stop the attack, and what does it leave uncovered?"): at which hop of the attack path it breaks it, how, and what remains: residual risk and attacks it does not touch. A before/after `flowchart` can help.
- **Element, flow or boundary** ("What is this, how does it work here, and what about it matters for security?"): what it is in this system (from the code and IaC, not a generic definition), how it connects to its neighbours, and the security-relevant parts: trust, auth, data, exposure, and any threats that rest on it.

## Stage work is incremental

A stage item stays unanswered until you reply to it with `--final`. Do not wait until the sweep is complete to post.

- Post the threats (or mitigations) in several `threatify reply <folder> e-N --file part.md --changes part.yaml` calls as you sweep (for example one per element or checklist area), so they appear on the page while you work. Each call posts in the stage thread.
- Between those calls run `threatify await-review <folder> --new --timeout 0`. It returns only items you have not picked up yet, or `{"status":"none"}`. Answer what it returns first (thread items before stage items): a quick question waits for one pass, not the whole stage.
- The last call carries `--final`.
- A newer stage event supersedes an unanswered one: it is no longer delivered, so answer the latest.

## Reference files

- `references/schema.md`: every `model.yaml` field and enum, the four evidence kinds, the reply and change-item format, and the `await-review` output.
- `references/discovery.md`: where components, boundaries and principals live per IaC stack, per-environment config, cross-repo signals.
- `references/cloud-readonly.md`: allowed and forbidden cloud commands, redaction.
- `references/checklists/core.md`, `aws.md`, `azure.md`, `gcp.md`: design-level threat checklists. Item ids such as `AWS-APIGW-01` go in `checklistRef`.
- `references/example/model.yaml`: a complete worked example.

When the user catches something a checklist missed, offer to add a line to the right checklist at the end.
