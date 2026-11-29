# Threatify: design

Date: 2026-11-29
Status: approved (2026-11-29)

## Intent

Threatify is an AI-assisted threat modelling tool for cloud applications. The user asks the agent to "threat model X", where X is a flow, a component, a function or a whole system. The agent drafts a model of the system from the code and infrastructure. The user and agent then refine it together on a local web page, identify threats, and decide on mitigations.

**Why:** the user has done threat models by hand before and wants to check their own cloud app designs for things they missed. It starts as a personal tool. It may later be introduced to the user's team, so its output must make sense to someone who wasn't in the session.

**What a threat model is here:** a snapshot of "what we have now". It is not a living document that is kept in sync with the code. Keeping models current may become a future use case, but it is out of scope.

## Goals

- One skill, invoked as "threat model X", that takes the user from nothing to a finished threat model folder in the repo.
- The agent does the heavy lifting: it discovers components, flows, trust boundaries and IAM from code and IaC, draws the diagram, proposes threats and checks for existing controls. The user corrects and decides.
- A local web page that is the shared workspace: it shows the model as a diagram, and is where the user gives feedback that flows back to the agent.
- Cloud first. Trust boundaries (cloud account, region, VPC, subnet), principals and IAM roles, and auth layers (API Gateway, custom authorizers, Cognito and so on) are visible, first-class parts of the model, never folded into a generic box.
- Threats are specific and evidenced. Each one names the concrete component, the attack in terms of this system, and the code or IaC lines it rests on. Generic STRIDE filler is a failure.
- Output that stands alone: a Markdown document readable on GitHub/GitLab without the tool.
- **Flexible sources.** A session can draw on any mix of these, and none of them is required:
  - one repository;
  - several repositories (a system's infra and services are often spread out, and one flow can cross services in different repos);
  - things set up manually, with no code at all, learned from the cloud account and from the user.

  The models themselves may live in the code repo or in a dedicated threat-model repository.
- **Deployed reality, not just code.** Where something isn't in IaC, or might have drifted, the agent can verify it against the live cloud account with read-only commands and record what it ran and what it saw.

## Non-goals (v1)

- Keeping threat models up to date as the code changes, or diffing snapshots.
- Multi-user, real-time collaboration on the page.
- Integrations: ticket trackers, PDF export, running scanners such as Prowler or Checkov.
  - Ticketing is deliberately left to whatever the agent session is already connected to (GitHub, Linear, Jira MCPs and so on). Once a model is done, the user asks the agent to file tickets.
  - The tool's only obligation is to make that easy: each mitigation in `model.yaml` and the README is self-contained (title, threat it addresses, affected resources, change sketch, priority), so it maps cleanly onto a ticket.
- Free-hand drawing. The diagram is always generated from the model.

## Anti-goals

These make it a failure even if it technically works:

- **Noise.** A long list of generic "an attacker could spoof X" entries, one per arrow. Threats that existing controls already cover must appear as mitigated, with evidence, not as open gaps.
- **A yes-man agent.** If the user's correction contradicts the code ("Orders λ isn't in the VPC" when IaC says it is), the agent pushes back with the evidence instead of silently complying.
- **Made-up evidence.** Every `file` evidence reference must point to a real file and line at the snapshot commit, and every other kind must carry its required fields. Validation enforces this.
- **Tool-owned data.** Everything lives in the repo as plain files. The tool must work with nothing but the model folder.
- **An insecure local server.** This is a security tool. The server binds to localhost only and requires a per-session secret.

## Approaches considered

1. **Skill + local CLI/server, file-based protocol (chosen).** The agent edits files in the model folder with its normal tools. A small `threatify` CLI serves the page, validates and renders the model, and blocks waiting for the user's review. The page writes comments to files the agent reads.
   - Pros: the repo folder is the single source of truth. No special agent tooling is needed. Easy to ship as a Claude Code plugin.
   - Cons: the agent must hold a blocking command open while the user reviews.
2. **Local server that is also an MCP server.** Typed tools (`get_model`, `propose_changes`, `await_review`).
   - Pros: schema-enforced edits, and any MCP client can use it.
   - Cons: more to build, per-user server registration, and the files on disk stop being the obvious place to edit.
   - Not chosen. It can be added later as a layer over the same files.
3. **Static page regenerated each round, no server.**
   - Cheapest, but the back-and-forth is clunky, which defeats the purpose.
   - Rejected.

The user picked approach 1.

## Core concepts

The modelling notation is **C4 for zoom, DFD for semantics**:

- C4 levels (context, container, component) decide how much detail a model shows. This is what lets X be anything from "the whole system" down to "one function".
- Each level is drawn as a data flow diagram. Elements are external entities, processes and data stores. Flows connect them. Trust boundaries nest around them. Element types map onto STRIDE categories, which gives threat discovery a systematic backbone.
- Cloud specifics sit on top: boundary kinds, principals/IAM, auth checkpoints and data classification.

### Model entities

- **Element**
  - `id`, `name`, `kind`: one of `external`, `process`, `store`.
  - `tech`: e.g. `aws:lambda`, `aws:apigateway:rest`, `aws:dynamodb`, `aws:s3`, `postgres`.
  - `c4`: one of `system`, `container`, `component`.
  - Optional `parent` (for C4 nesting: a container inside a system, a component inside a container).
  - `boundary`: the innermost boundary it sits in.
  - Optional `principal`: the IAM role it runs as.
  - Optional `authCheckpoint`: true when the element authenticates or authorizes traffic, e.g. an API Gateway or an authorizer λ. These are drawn distinctly.
  - `notable`: key security-relevant config, e.g. cache TTL, WAF on/off, public access.
  - `evidence`: file:line refs.
- **Boundary**
  - `id`, `name`, optional `provider` (`aws`, `azure`, `gcp`, …) and `native` label.
  - `kind`: one of the cloud-neutral kinds below.

    | Kind | AWS | Azure | GCP |
    |---|---|---|---|
    | `internet` | | | |
    | `org` | organization | tenant | organization |
    | `org-unit` | OU | management group | folder |
    | `account` | account | subscription | project |
    | `resource-group` | — | resource group | — |
    | `region` | | | |
    | `network` | VPC | VNet | VPC |
    | `subnet` | | | |
    | `perimeter` | — | — | VPC Service Controls |
    | `cluster` | | | |
    | `namespace` | | | |
    | `saas` | | | |
    | `other` | | | |
  - Optional `parent` boundary (boundaries nest).
  - `evidence`.
- **Flow**
  - `id`, `from`, `to`, `label`, `protocol`.
  - `data`: what moves, with a classification such as `public`, `internal`, `pii`, `secret` or `payment`.
  - `authn`: how the caller is authenticated (e.g. `jwt`, `iam-sigv4`, `api-key`, `none`).
  - `encrypted`: in transit, yes/no.
  - `evidence`.
  - The renderer computes which boundaries a flow crosses. It is not stored.
- **Principal**
  - `id`, `provider`, and `kind`: AWS IAM role or user, Azure managed identity or service principal, GCP service account, or a workload identity.
  - `trust`: who can assume, impersonate or federate into it. Examples: an AWS trust policy, Azure federated credentials, GCP `iam.serviceAccountUser` / `serviceAccountTokenCreator` bindings.
  - `permissions`: a summarised list of actions/roles and the resources or scopes they apply to, with wildcards, broad built-in roles and inherited grants called out.
  - `evidence`.
- **Threat**
  - `id` (`T1`, `T2` …), `title`.
  - `targets`: element, flow or boundary ids.
  - `stride`: one or more categories, used as tags.
  - Optional `checklistRef`: the checklist item id(s) that prompted it, e.g. `AWS-APIGW-03`. Used to see over time which items earn their place.
  - `narrative`: the concrete attack against this system.
  - `evidence`.
  - `existingControls`: each with evidence.
  - `likelihood` and `impact`: `low`, `med` or `high`.
  - `status`: one of
    - `open`
    - `mitigated` (existing controls cover it)
    - `mitigate` (the user decided to fix it)
    - `accepted` (with a rationale)
    - `not-applicable` (with a rationale)
- **Mitigation**
  - `id` (`M1` …), `threats`: the ids it addresses.
  - `description`.
  - `change`: a sketch of the code or IaC change.
  - `priority`, and an optional `owner`.
- **Scope**
  - The user's original request, in their words.
  - The agent's interpretation: which elements are in focus, and the C4 level.
  - `environment`.
  - `repos`: one entry per repository consulted, each with:
    - `name` (`org/repo`), local `path`, and remote URL;
    - `commit`: the SHA the snapshot was taken at;
    - `dirty`: a flag plus the list of dirty files.
  - `cloud`: the accounts, regions and CLI profiles queried, if any.
  - `date`.
- **Evidence.** Every element, boundary, flow, principal, threat and existing control carries one or more evidence entries. Each entry has one of four kinds:
  - **`file`**
    - Reference format: `org/repo/path/to/file.ts:42` (or a line range, `:42-58`).
    - The `org/repo` must be listed in scope `repos`, and the line is checked at that repo's snapshot commit.
  - **`resource`**
    - A cloud resource identifier in whatever native form the provider uses:
      - an AWS ARN (`arn:aws:lambda:eu-north-1:123456789012:function:orders`);
      - an Azure resource ID (`/subscriptions/…/resourceGroups/…/providers/…`);
      - a GCP resource name (`projects/…/locations/…/functions/…`);
      - or any other stable identifier (a Cloudflare zone id, a SaaS tenant/app id).
    - It takes an optional `provider` and optional `note`.
    - It anchors an element or principal to the real thing. It is not checked by `validate` beyond being non-empty.
  - **`verified`**: a flexible record of how something was confirmed when it isn't (only) in code. Fields:
    - `method`: free text, with common values `command`, `console`, `api`, `screenshot`, `asked-owner`.
    - `description`: what was checked and what was seen.
    - Optional `command`, plus the profile/account/region it ran against.
    - Optional `output`: an excerpt, verbatim but redacted (see constraints).
    - Optional `attachment`: a path under `attachments/`, e.g. a console screenshot.
    - Optional `resource`: the identifier it is about.
    - A timestamp.
    - Only `method`, `description` and the timestamp are required, so a manual console check is as valid as a CLI command. Example:
      - method: `command`
      - command: `aws apigateway get-authorizers --rest-api-id abc123`
      - account: prod, region: eu-north-1
      - output: `"authorizerResultTtlInSeconds": 300`
    - It is recorded as a historical fact for the snapshot. It is never re-run by `validate`.
  - **`asserted`**
    - The user said so, with their stated reason.
    - Used when the user knows something that nothing else shows, or overrides the agent's pushback.
  - The README marks each kind distinctly, so a reader can see which claims are backed by code, by a resource reference, by a recorded check, or by someone's word.
  - **Drift.** When a `file` and a `verified` entry disagree about the same property (IaC says TTL 0, deployed says 300), the agent records both and raises it as a finding. The deployed value is what the model uses.

Elements outside the scope that touch in-scope elements are kept and drawn de-emphasised, so boundary crossings at the edge of the scope stay visible.

### Containment: boundaries win (my call)

C4 parent/child and trust boundaries are two trees that often cross. The drawn containment, and therefore ELK's hierarchy, is the **boundary tree**. Trust boundaries are what threat modelling is about.

C4 nesting is a zoom/collapse mechanism layered on top:

- When a C4 group is collapsed, it is drawn as a single node in the lowest common boundary of its children.
- Flows to its children are merged onto it.
- Its crossing markers are computed from the merged flows.
- When expanded, the children are drawn in their own boundaries, and the group is shown only as a subtle tag or colour on its members, not as a box.

### One diagram per model (my call)

Each model has one diagram, with a saved expansion state:

- The scope sets the default expansion. For a whole system, systems start expanded to container level. "Context and container" in the workflow means that starting state, not two diagrams.
- `layout.yaml` stores the expansion state plus nudges keyed by element id.
- `diagram.svg` exports the saved state.
- Threat badges on a collapsed child attach to the collapsed group, with a count.

### Environment (my call)

A model describes one deployed environment, recorded in scope as `environment`, e.g. `prod`, plus its account(s) and region(s).

- The default is production. The agent asks if the environment can't be inferred.
- Discovery resolves per-environment config (Terraform vars/workspaces, CDK context, SAM parameters) for that environment.

### Evidence and the snapshot commits (my call)

- `file` evidence is validated against **that repo's snapshot commit** using `git -C <path> show <sha>:<file>`, not the working tree. Old models therefore stay valid as code moves on.
- If a repo isn't cloned locally at validation time, its evidence is reported as "unverifiable", not as a failure. This keeps `validate` usable in a separate models repo's CI.
- If a repo is dirty while modelling, its entry in scope records the dirty files. Evidence in those files is validated against the working tree and flagged in the README.
- README evidence links are permalinks (`.../blob/<sha>/<file>#L<n>`, or GitLab's `/-/blob/` form) built from each repo's remote when it is a recognised GitHub or GitLab host. Otherwise they are plain text references.

## Where things live

The **models repo** is whichever repository holds the threat models:

- the code repo itself, for a self-contained app; or
- a dedicated threat-model repository, when the system spans repos.

A `threatify.yaml` at its root (created by `threatify init`) records:

- `modelsDir`: default `security/threat-models`.
- **Known source repos.** Each has an `org/repo` name and a local path. The local path is relative or absolute; machine-specific paths go in an optional git-ignored `threatify.local.yaml` override.
- Optional **known cloud targets.** Each is an environment name mapped to an account id, region and CLI profile.

When the skill runs in a repo without `threatify.yaml`, it uses the current repo as the models repo. At scoping, it asks what the sources are: this repo, other repos, manually set-up resources, or a mix. It offers to record any repos and cloud targets in `threatify.yaml`. Each of the three ways of working is first-class:

- **Within one repo.** The current repo is the only source.
- **Across repos.** Several source repos are registered, and evidence spans them.
- **Manual setup.** There are no source repos at all. The model is built from read-only cloud queries and from the user's description, with `resource`, `verified` and `asserted` evidence. `scope.repos` may be empty.

The source repos need not share a parent directory. If a repo the agent needs isn't registered, it asks for its local path.

## Output layout

Each threat model gets its own folder inside `modelsDir`:

```
security/threat-models/2026-11-29-orders-api/
  README.md          # root document (generated)
  model.yaml         # source of truth: scope, elements, boundaries, flows, principals, threats, mitigations
  layout.yaml        # manual position nudges (optional)
  diagram.svg        # exported diagram (generated)
  review/            # the review history
    round-01/comments.json
    round-01/proposal.yaml
    round-01/decisions.json
    ...
  attachments/       # anything else the user adds
```

- The folder name is `YYYY-MM-DD-<slug>`, so snapshots sort by date and never overwrite each other.
- The slug comes from X. A same-day collision gets a `-2` suffix.
- The root file is `README.md` so it renders when someone browses the folder (my call). The user asked only for "a .md file".
- `README.md` and `diagram.svg` are generated from `model.yaml` by `threatify render`. They are never hand-edited.
- The README contains:
  - Front matter: date, commit, scope and status.
  - The scope statement and the embedded diagram.
  - A table of elements, flows and boundaries.
  - IAM principals.
  - Threats, grouped by status, with evidence links.
  - Mitigations as a to-do list.
  - A short "corrections made during review" section, drawn from `review/`.

## The workflow

The skill drives this sequence. Stages can be revisited.

1. **Scope.** Parse X.
   - If it is ambiguous (several candidate flows or services), ask the user one question in the terminal.
   - Record the scope and the commit SHA.
   - Choose the C4 level:
     - Whole system: context and container.
     - A service or component: container, with that component expanded.
     - A flow: the elements on the path, with that flow highlighted.
     - A function: component level, around that function.
2. **Discover and draft.**
   - Establish the sources: source repos (if any), cloud accounts to query (if any), and what the user will describe by hand. Repos come from those registered in `threatify.yaml`, any the scope names, and any the agent finds references to. Examples of such references: a Lambda ARN imported from another stack, an EventBridge bus owned by another service, a shared authorizer package. Ask for the local paths of unknown ones.
   - Record each repo's commit.
   - Read the IaC first (CDK, Terraform, SAM, CloudFormation, Serverless), then the application code.
   - Where something isn't in IaC, or is security-relevant enough to confirm, verify it against the cloud, typically with **read-only** CLI commands (see constraints). Record `verified` evidence, plus `resource` identifiers (ARN, Azure resource ID, GCP resource name, …) for the real resources.
   - Write `model.yaml` with evidence on everything.
   - Run `threatify validate`.
3. **Open the workspace.**
   - `threatify serve <folder>` starts the server on 127.0.0.1 with a random port and a random session key.
   - The skill gives the user the full URL, including the key.
4. **Model review loop** (stage: Model).
   - The agent runs `threatify await-review <folder>`. It blocks until the user submits a batch of comments, then prints them as JSON and exits.
   - The agent responds with `review/round-NN/proposal.yaml`, a list of operations (add, update or remove an entity, each with a short reason). It does not edit `model.yaml` directly.
   - If a comment contradicts the evidence, the proposal includes a `pushback` entry quoting the evidence instead of an operation. The user can override a pushback on the page with a short reason. The override applies the change with `asserted` evidence that carries that reason.
   - The page shows the proposal as a diff. The user accepts or rejects each operation, or all at once. The server applies the accepted ones to `model.yaml` and writes `decisions.json`. The agent then awaits again.
   - The user ends the stage with a "Model looks right → Threats" action. `await-review` reports that as a stage-change event.
5. **Threats.**
   - The agent works through the model using the checklists in the skill: STRIDE per element kind and per boundary-crossing flow, plus the core checklist and the checklist for each provider in the model.
   - For each candidate threat it first looks for existing controls. If they cover the threat, it records the threat as `mitigated` with evidence.
   - It writes the threats into `model.yaml` through a proposal, and they appear on the page.
6. **Threat triage loop** (stage: Threats).
   - The user sets a status on each threat (`mitigate`, `accepted`, `not-applicable`), and comments on any. Accepted and not-applicable need a rationale.
   - The same await, propose and decide cycle as step 4 applies.
7. **Mitigations** (stage: Mitigations).
   - The agent proposes a mitigation for each `mitigate` threat, with a concrete code or IaC change sketch. The user reviews them in the same loop.
8. **Finish.** `threatify render` writes `README.md` and `diagram.svg`. The skill stops the server and summarises the result in the terminal: counts by status, and the top open items.

`await-review` must survive the agent's command timeouts.
- It takes `--timeout <seconds>` and exits with a distinct code and message on timeout. The skill tells the agent to re-run it in that case.
- Where the harness supports background commands that notify on exit, the skill may use that instead.

## The web page

Three stage tabs: **Model › Threats › Mitigations**.

- **Diagram canvas.**
  - Boundaries are nested dashed containers, with network boundaries (VPC, subnet) styled distinctly.
  - Elements are drawn by kind: external entity as a box, process as rounded, store as open-ended. Auth checkpoints are highlighted.
  - Flows are labelled arrows. A marker shows where a flow crosses a boundary.
  - The principal name is shown on each element.
  - C4 nesting is shown as expandable groups.
  - Layout is automatic with ELK (`elkjs`, layered, hierarchical) so nested boundaries lay out properly. The user can drag elements to nudge them, and nudges are saved to `layout.yaml`.
- **Comment pins.** Click an element, flow, boundary or empty canvas to drop a comment. Pending comments are listed in the side panel. "Send to agent" submits the batch as a review round.
- **Inspector.** Selecting an item shows its full details: principal and permissions, notable config, data classification, and evidence links as file:line.
- **Proposal view.** When the agent responds, the panel shows its operations as a readable diff, plus any pushback entries. The user can accept or reject each one, or accept all. The diagram previews the change.
- **Threats tab.**
  - Threat badges on their targets, coloured by severity, with mitigated ones shown in green.
  - A list grouped by status, with narrative, evidence, tags and the triage buttons.
- **Mitigations tab.** A list of mitigations linked to their threats, with the change sketch.
- **Live updates.** The server watches the folder and pushes changes over a WebSocket, so the agent's edits appear without a reload. A status line shows whether the agent is waiting for review or working.

The mockups from the brainstorming session (option B with A's inspector, plus the threats stage) are the reference look. They are saved in `docs/superpowers/specs/mockups/`.

## The CLI: `threatify`

| Command | Purpose |
|---|---|
| `threatify serve <folder>` | Start the local server for one model folder. Prints the URL as JSON. |
| `threatify await-review <folder> [--timeout s]` | Block until the user submits a review round or a stage change. Print it as JSON. |
| `threatify validate <folder>` | Schema check and referential integrity (every id resolves). Also checks `file` evidence: the repo is in scope, and the file and line exist at the snapshot commit (or "unverifiable" if the repo isn't cloned locally). Also checks `resource`, `verified` and `asserted` evidence have their required fields, and that `verified` attachments exist. |
| `threatify render <folder>` | Write `README.md` and `diagram.svg` from `model.yaml`. |
| `threatify init` | Create `threatify.yaml` in the current repo (models dir, source repos, cloud targets). |
| `threatify new <slug>` | Create the dated folder skeleton under `modelsDir`. |
| `threatify stop <folder>` | Stop the server. |

- The diagram renderer (ELK layout plus SVG generation) is a pure TypeScript module. The browser and `render` share it, so the exported SVG matches the page.
- The proposal format is shared too: one module applies operations to a model, used by both the server and validation.

## The skill

`threat-model` (invoked as "threat model X" or `/threatify X`). It contains:

- The workflow above, with the rules:
  - Evidence on everything.
  - Check existing controls before raising a threat.
  - Push back with evidence.
  - Never edit `model.yaml` directly after the first draft; propose instead.
- The `model.yaml` schema reference with a small worked example (API Gateway + custom authorizer + Lambda + DynamoDB/RDS).
- **Reference checklists** in `skills/threat-model/references/checklists/`. These are Markdown data the agent reads, not code.
  - **Short and curated.** They list the design-level threats people and agents commonly miss, not config hygiene. Each item links to authoritative docs for depth. The agent's own knowledge covers the rest.
  - Files:
    - `core.md`: cloud-neutral. STRIDE per element kind and per boundary crossing; cross-cutting themes such as edge auth and what happens when it fails, tenant isolation, secrets, logging, egress, and the CI/CD deploy path.
    - `aws.md`, `azure.md` and `gcp.md`: 30–50 provider-specific items each.
  - Every item has:
    - a stable id;
    - what it applies to;
    - the threat in attack terms, with a STRIDE tag;
    - what to check, both in IaC and with read-only verification;
    - what counts as already mitigated;
    - a reference link.
  - They grow from use. When the user catches something the agent missed, a line gets added.
- IaC discovery hints for CDK, Terraform, OpenTofu, Pulumi, SAM, CloudFormation, Serverless, Bicep/ARM, and GCP Deployment Manager / Config Connector.

## Packaging

- A single npm package containing the CLI, server, web UI build and shared renderer.
- A Claude Code plugin that bundles the skill and calls the CLI via `npx`, or a pinned local install.
- The team rollout path is installing the plugin.

## Constraints

- TypeScript throughout. Node LTS.
- Web UI: React + Vite. The diagram is drawn as SVG by the shared renderer, not by a diagramming library's own renderer.
- The server is localhost only, protected by a per-session key in the URL (exchanged for a cookie), with no remote access.
- Everything is plain files in the models repo. No database. The `threatify` tool itself makes no network calls beyond localhost.
- **Cloud access is read-only and done by the agent, not the tool.**
  - The skill limits the agent to read-only calls (AWS `describe-*`/`get-*`/`list-*` and IAM policy simulation; `az … show`/`list`; `gcloud … describe`/`list`/`get-iam-policy`; and similar), using the user's existing CLI profile. It never mutates anything.
  - It states which profile/account it will query before the first call.
  - Credentials are never written to the model.
- **Redaction.** Command output excerpts are redacted before they are stored: environment variable values, secrets, tokens, keys and connection strings are replaced with `«redacted»`. A Lambda's configuration, for example, includes its environment variables. Only the excerpt that supports the claim is stored, not the full output.
- `model.yaml` must stay readable and hand-editable: stable ids, and no generated noise in it.

## Decided by the user

- AI-assisted threat modelling as a skill: "threat model X", where X is a flow, a component, a function or the whole system.
- A local web page as the shared workspace for modelling and feedback.
- Cloud focus, with boundaries, IAM and auth layers (API GW + custom authorizer) visible.
- Snapshots, not living documents.
- Output in `security/threat-models/X/`, one folder per model, with a root `.md` file.
- Interaction: the agent drafts, the user pins comments and sends them as a batch, and the agent replies with proposals the user accepts or rejects (option B), plus the inspector panel (from option A).
- The agent pushes back with evidence. Comments are saved with the model.
- The threat stage as mocked up: threats pinned to diagram targets, existing controls checked first, triage statuses, and mitigations tied to code.
- Approach 1 (skill + CLI/server, file protocol).
- Ticket and tracker integrations are out of scope. The agent session's own MCPs handle them after the model is done.
- Flexible sources: a session may be within one repo, across repos, or about manually set-up things with no code. Models may be stored in a dedicated threat-model repository.
- Evidence:
  - Found in a file: referenced as `org/repo/<file>:line`.
  - Not in IaC: referenced by the action taken to verify it, e.g. the command run and the output observed. This must be flexible, not tied to CLI commands only.
  - A resource identifier is valid evidence: an AWS ARN, or the equivalent in other clouds.
  - The user's own say-so, with a reason (the `asserted` kind), was proposed and not objected to.

## My calls (open to override)

- C4 levels for zoom, DFD semantics per level.
- The dated folder name, `README.md` as the root file, and `model.yaml` as the source of truth with the Markdown generated.
- Agent edits after the first draft go through proposals rather than direct edits.
- ELK auto-layout with saved nudges.
- STRIDE plus short curated checklists (core, AWS, Azure, GCP) as the threat method.
- The model is cloud-neutral, and v1 covers AWS, Azure and GCP at equal checklist depth. AWS gets tested against real systems first.
- Simple low/med/high ratings for likelihood and impact (no CVSS or DREAD).
- Boundaries decide the drawn containment, and C4 is only collapse/expand.
- One diagram per model, with a saved expansion state.
- One environment per model, prod by default.
- Evidence is validated against each repo's snapshot commit, and missing clones count as "unverifiable".
- Models repo config is `threatify.yaml`, with a git-ignored local override for machine paths.
- Cloud verification is read-only, done by the agent through the user's CLI profile, with output excerpts redacted. Drift between IaC and deployed state is raised as a finding.
- `verified` evidence is a historical record and is never re-run.
- The four evidence kinds (`file`, `resource`, `verified`, `asserted`) and their required fields, with `verified` kept deliberately loose.

## Left to the builder

- The exact `model.yaml` schema field names and the validation library (e.g. zod).
- The WebSocket and file-watching implementation.
- Visual styling details within the mockups' direction.
- How the CLI is distributed inside the plugin (npx versus a bundled binary).
- The order of building, with one suggestion: get the model → diagram → comment → proposal loop working end to end before the threat stages.
