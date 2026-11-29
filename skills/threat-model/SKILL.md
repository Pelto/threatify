---
name: threat-model
description: Use when the user asks to threat model something (a flow, component, function, service or whole system), or asks what could go wrong security-wise in a cloud design. Drafts an evidence-backed model, opens a local review workspace, and walks through threats and mitigations with the user.
---

# Threat model

You produce a snapshot threat model of what exists now, as a folder of plain files in the user's repo. You draft it from code, IaC and read-only cloud queries. The user watches the draft take shape on a local web page while you investigate, then reviews it there. You and the user refine it together through the CLI's file protocol, then you render a Markdown document.

## The CLI

Call it as `<skill dir>/../../bin/threatify`, where `<skill dir>` is the "Base directory for this skill" path you were given when this skill loaded. Resolve it to an absolute path once and reuse it. Below, `threatify` means that path.

- The first call builds the package (`npm ci` and `npm run build`, progress on stderr). It may take several minutes. Node 22 or newer is required. Do not interrupt it. Run `threatify --help` once first, with a long Bash tool timeout (10 minutes, `timeout: 600000`), so the build finishes before you rely on the CLI.
- Exit codes: `0` ok, `1` errors (read the output and fix), `2` `await-review` timed out.
- `<folder>` below is the model folder, e.g. `security/threat-models/2026-11-29-orders-api`.

| Command | Use |
|---|---|
| `threatify init` | create `threatify.yaml` (and git-ignore `threatify.local.yaml`) |
| `threatify new <slug>` | create the dated model folder, prints its path |
| `threatify validate <folder>` | check schema, references, evidence and the pending proposal. Prints `error`/`warning` lines |
| `threatify serve <folder>` | start the workspace, prints `{"url","port","pid"}` |
| `threatify progress <folder> "<finding>" [--ids a,b]` | log a drafting finding to the page's feed. `--ids` highlights those model items |
| `threatify progress <folder> "<summary>" --done` | end the draft: validates the model (refuses on errors) and opens it for review |
| `threatify await-review <folder> --timeout 540` | block until the user submits, prints one JSON line |
| `threatify render <folder>` | write `README.md` and `diagram.svg`. Refuses if the model has errors |
| `threatify stop <folder>` | stop the workspace server |

## Rules

Read these before you start. They are what separates a useful model from noise.

1. **Evidence on everything.** Every boundary, element, flow, principal, threat and existing control has at least one evidence entry, of one of four kinds: `file`, `resource`, `verified`, `asserted`. Formats and examples are in `references/schema.md`. `file` refs are `org/repo/path:line` or `org/repo/path:start-end`, and `org/repo` must be in `scope.repos` with a commit. Repo names are exactly `org/repo` (two parts): GitLab subgroups are not supported yet.
2. **Never invent evidence.** Cite a file and line only after you read that line at the snapshot commit. Record a `verified` entry only for a check you actually ran or the user actually did. If you cannot back a claim, ask the user and record `asserted` with their reason.
3. **Validate after every write.** Run `threatify validate <folder>` after every write to `model.yaml` or a proposal. Fix all errors before continuing. Treat `possible-secret` warnings as errors.
4. **Edit `model.yaml` directly only for the first draft** (until `progress --done`). After that, all changes go through a proposal: write `review/round-NN/proposal.yaml` for the pending round, then run `validate` (it also checks the pending proposal). Never touch `README.md` or `diagram.svg`. They are generated.
5. **Push back, never silently comply.** If a user comment contradicts the evidence (the comment says the function is outside the VPC, the IaC says it is inside), write a `pushback` item quoting the evidence. The user may override it on the page with a reason. Do not apply the change yourself, and do not argue again once they override.
6. **Check existing controls first.** Before you raise a threat, look for controls that already cover it (config, IAM conditions, WAF, validation in code, network placement). If they cover it, record the threat with status `mitigated`, list them in `existingControls` with evidence, and move on. Do not leave covered threats open.
7. **No generic STRIDE filler.** No "an attacker could spoof X" per arrow. Each threat names a concrete element, flow or boundary, describes the attack in terms of this system in `narrative`, cites the code or IaC it rests on, and carries likelihood and impact. Set `checklistRef` when a checklist item prompted it. Fewer, specific, evidenced threats beat many vague ones.
8. **Cloud access is read-only.** Follow `references/cloud-readonly.md`. Name the profile and account to the user before the first call. Redact secrets, env var values, tokens and connection strings to `«redacted»`, and store only the excerpt that supports the claim.
9. **One environment per model.** Default to `prod`. If the request or repo does not make it clear, ask. Resolve per-environment IaC config for that environment (see `references/discovery.md`).
10. **Drift.** When IaC (`file`) and the deployed state (`verified`) disagree about the same property, record both, model the deployed value, and raise the drift as a threat.
11. **Ask in the terminal, one question at a time.** Use it for scope ambiguity, sources, environment and missing repo paths. Do not ask the user to read files you can read.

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
- [ ] Run `threatify progress <folder> "<what you are about to do>"` (for example `"Scoping the orders flow in prod: reading infra/ first"`). This puts the page into drafting mode: it shows a live feed and blocks review until you finish the draft.
- [ ] Give the user the full URL, including the `?key=` part, and tell them the diagram fills in as you go and that you'll ask for feedback when the draft is done. Do not paste the key anywhere else.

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
- [ ] **Finish the draft:** `threatify progress <folder> "Draft complete: <n> elements, <n> flows, <n> boundaries" --done`. It validates first and refuses while the model has errors. Only then can the user submit, and only then will `await-review` wait (it exits `1` while the draft is open).
- [ ] Ask for feedback in the terminal in one or two lines: the draft is ready on the page, review the diagram on the Model tab, pin comments on anything wrong or missing, then click "Send to agent" (or "Model looks right → Threats").

### 4. Model review loop (stage: model)

Once review starts (the first submission), `progress` is closed: further changes go through proposals.

Repeat until the user moves to Threats:

- [ ] Run `threatify await-review <folder> --timeout 540` with a Bash tool timeout above 540 seconds (for example `timeout: 590000`), or run it in the background if your harness supports background commands that notify on exit, and wait for the notification. See "Reading a submission" below.
- [ ] Handle the submission (below). A `comments` round gets a proposal. Every submitted round gets a `proposal.yaml`, including stage changes (steps 5, 7 and 8).
- [ ] Write `<folder>/review/round-NN/proposal.yaml`, where `NN` is the `round` number from the submission, zero padded (`round: 2` is `round-02`). Format in `references/schema.md`, "Proposals".
- [ ] Run `threatify validate <folder>`. Fix errors in the proposal.
- [ ] Tell the user in one line that the proposal is on the page, then await again.

### 5. Threats (stage: threats)

You enter this stage when a submission has `type: "stage-change"` and `toStage: "threats"`. That submission still needs a proposal: the proposal carries the new threats as `add` ops. Do the work below, write `review/round-NN/proposal.yaml`, run `validate`, and await again.

- [ ] Read `references/checklists/core.md`, plus the checklist for each provider in the model (`aws.md`, `azure.md`, `gcp.md`).
- [ ] Sweep the model as `core.md` describes: STRIDE per element kind, extra care at boundary-crossing flows and auth checkpoints, and the cross-cutting themes. Add the provider checklist items that apply.
- [ ] For each candidate, apply rules 6 and 7: look for existing controls first, then write a specific, evidenced threat. Status `mitigated` if controls cover it, otherwise `open`. Use `T1`, `T2`, ... ids that do not clash with existing ones.
- [ ] Put the threats in the proposal as `add` ops, one item per threat with a short `reason`.

### 6. Threat triage loop (stage: threats)

- [ ] The user sets a status on each threat on the page (`mitigate`, `accepted`, `not-applicable`, or leaves `open`) with a rationale for accepted and not-applicable, and may comment. Their triage arrives in the submission's `triage` array, and the server has already applied it to `model.yaml`. Read it from the submission. Do not re-apply it, and do not write ops for it.
- [ ] Respond to comments with proposal items (change or pushback), exactly as in step 4. Await again.

### 7. Mitigations (stage: mitigations)

You enter this stage on a `stage-change` submission with `toStage: "mitigations"`. It also needs a proposal, carrying the mitigations as `add` ops.

- [ ] For every threat with status `mitigate`, propose a mitigation (`M1`, `M2`, ...): `threats` (the ids), `targets`, a `description`, a concrete `change` sketch naming the files and IaC or code to change, and `priority`. Each mitigation should map cleanly onto a ticket. Mitigations have no `evidence` field.
- [ ] Write the proposal, run `validate`, await again, and handle comments as in step 4. A `mitigate` threat with no mitigation gives an `unmitigated` warning: resolve it.

### 8. Finish

You get a `stage-change` submission with `toStage: "done"`. Like every round, it gets a proposal.

- [ ] Write `<folder>/review/round-NN/proposal.yaml` as the empty proposal: `round: <NN>`, a short `message`, and `items: []`. For example:

  ```yaml
  round: 4
  message: Review complete, rendering the final document
  items: []
  ```

  This is required: it releases the page from the waiting state. Write it before `render`.
- [ ] Run `threatify validate <folder>`. Fix any errors with the user. `render` refuses to run while the model has errors, because it validates the model.
- [ ] Run `threatify render <folder>`. It writes `README.md` and `diagram.svg`.
- [ ] Run `threatify stop <folder>`.
- [ ] Summarise in the terminal: the folder path, counts by status (`open`, `mitigated`, `mitigate`, `accepted`, `not-applicable`), the number of mitigations, and the top open items (high impact first). Mention that ticketing is up to the user: each mitigation in `model.yaml` and the README is self-contained, so offer to file them through whatever tracker is connected.

## Reading a submission

`await-review` prints one JSON line.

```json
{"status":"submitted","round":2,"stage":"model","type":"comments","comments":[{"id":"cm-1","target":{"type":"element","id":"orders-fn"},"text":"This is not in the VPC"}],"triage":[],"previousDecisions":[{"item":"c1","decision":"accept"}]}
```

- `status: "timeout"` with exit code `2`: nothing was submitted. Run the same command again. Repeat as long as the user may still be reviewing. If several rounds in a row time out, check that the server still runs (`threatify serve <folder>` is idempotent and prints the URL again) and tell the user where to find it.
- `round`: the round number. Your proposal goes in `review/round-NN/proposal.yaml` with that number, and the proposal's own `round` field must equal it (`validate` reports `proposal-round-mismatch` otherwise).
- `stage`: the stage the user was in (`model`, `threats`, `mitigations`, `done`). `type` is `comments` or `stage-change`. `toStage` is present on a stage change.
- `comments[]`: each has an `id`, a `target` (`type` is `element`, `flow`, `boundary`, `threat`, `mitigation` or `canvas`, with an `id`, or `x`/`y` for the canvas) and the `text`. Answer every comment: a change item, a pushback item, or a short `reason` saying why no change is needed. Put the comment id in the item's `comment` field.
- `triage[]`: `{threat, status, rationale?}` decisions the user made. Already applied by the server.
- `previousDecisions[]`: the user's decisions on your last round's items. Read them: a rejected item means the user disagreed, so do not re-propose it unchanged. An overridden pushback means the user asserted it: accept the new state.

Before answering comments, re-read the current `model.yaml`: the server may have applied decisions since you last looked.

## Responding to comments

For each comment, decide:

1. **The comment is right or the model was incomplete.** Check the code or cloud if needed. Write a `change` item with ops and evidence for anything you add. If the user knows something that nothing in code or cloud shows, add `asserted` evidence with their reason.
2. **The comment contradicts the evidence.** Write a `pushback` item: `message` explaining, `evidence` with the entries that contradict the comment (file refs you have read, or a fresh read-only check). Offer the correction the user probably wanted as `ops` only if they override. See rule 5.
3. **The comment is a question or needs nothing changed.** Write a `change` item with `ops: []` and an informative `reason`.

Keep the proposal small and each item self-explanatory: the user accepts or rejects item by item on a diff.

## Reference files

- `references/schema.md`: every `model.yaml` field and enum, the four evidence kinds, the proposal and decision formats.
- `references/discovery.md`: where components, boundaries and principals live per IaC stack, per-environment config, cross-repo signals.
- `references/cloud-readonly.md`: allowed and forbidden cloud commands, redaction.
- `references/checklists/core.md`, `aws.md`, `azure.md`, `gcp.md`: design-level threat checklists. Item ids such as `AWS-APIGW-01` go in `checklistRef`.
- `references/example/model.yaml`: a complete worked example.

When the user catches something a checklist missed, offer to add a line to the right checklist at the end.
