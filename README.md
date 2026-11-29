# Threatify

AI-assisted, cloud-aware threat modelling. You ask your agent to "threat model X", where X is a flow, component, function, service or a whole system. The agent drafts an evidence-backed model from your code, IaC and read-only cloud queries. You refine it on a local web page, decide on threats and mitigations, and end up with a Markdown document and diagram in your repo.

- Threats are specific: each names a concrete element, the attack in terms of your system, and the code or IaC lines it rests on.
- Existing controls are checked first, so covered threats show as mitigated rather than as noise.
- The agent pushes back with evidence when a correction contradicts the code.
- Everything is plain files. The tool makes no network calls beyond localhost, and cloud access is read-only and done by the agent, never by the tool.

## Install as a Claude Code plugin

Requires Node 22 or newer.

From a local clone:

```
/plugin marketplace add <path to this repo>
/plugin install threatify@threatify
```

From GitHub:

```
/plugin marketplace add Pelto/threatify
/plugin install threatify@threatify
```

The first run of the CLI builds the package (`npm ci` and `npm run build`, progress on stderr), so the first call can take a minute.

Then ask: "threat model the orders API", "what could go wrong security-wise in this design?". The `threat-model` skill drives the whole workflow.

## Workflow

1. **Scope:** parse the request, pick the C4 level and environment, create the model folder.
2. **Open the workspace:** a local page on `127.0.0.1` with a per-session key, opened before the investigation starts.
3. **Discover and draft, live:** the agent reads IaC and code, verifies against the cloud read-only, and builds `model.yaml` in passes. The diagram grows on the page as it goes, next to a feed of short findings. When the draft is complete the agent asks for your feedback.
4. **Model review:** pin comments on the diagram, the agent answers with proposals you accept or reject.
5. **Threats and triage:** the agent proposes threats, you set `mitigate`, `accepted` or `not-applicable`.
6. **Mitigations:** the agent proposes a concrete change for each threat you want fixed.
7. **Finish:** `README.md` and `diagram.svg` are generated.

## CLI

The skill calls `bin/threatify`, which builds on first run. You can use it directly too.

| Command | Purpose |
|---|---|
| `threatify init` | create `threatify.yaml` (models dir, source repos, cloud targets) and git-ignore `threatify.local.yaml` |
| `threatify new <slug>` | create the dated model folder under `modelsDir` |
| `threatify validate <folder>` | schema, references, evidence (files and lines at the snapshot commit) and the pending proposal. Exit 1 on errors |
| `threatify serve <folder>` | start the review server, prints `{"url","port","pid"}` as JSON |
| `threatify progress <folder> "<finding>" [--ids a,b] [--done]` | log a drafting finding to the page's feed (`--ids` highlights those items). `--done` validates the model and opens it for review |
| `threatify await-review <folder> [--timeout s]` | block until the user submits a round. Exit 2 on timeout (default 540 s) |
| `threatify render <folder>` | write `README.md` and `diagram.svg` from the model. Refuses if the model has errors |
| `threatify stop <folder>` | stop the server |

## Configuration

`threatify.yaml` at the root of the models repo:

```yaml
modelsDir: security/threat-models
repos:
  - name: acme/orders-api
    path: ../orders-api
cloud:
  - environment: prod
    provider: aws
    account: "123456789012"
    region: eu-west-1
    profile: prod-readonly
```

Machine-specific paths go in `threatify.local.yaml` (git-ignored), which overrides by repo `name` and cloud `environment`. The models repo can be the code repo itself or a dedicated threat-model repo. Sources can be one repo, several, or none (a manual setup described by read-only cloud queries and by you).

## Model folder

```
security/threat-models/2026-11-29-orders-api/
  README.md          generated: scope, diagram, tables, threats, mitigations
  model.yaml         source of truth
  layout.yaml        diagram nudges and expansion state (optional)
  diagram.svg        generated
  review/draft.json  the agent's drafting feed (findings while the first draft was built)
  review/round-01/   comments.json, proposal.yaml, decisions.json per round
  attachments/       screenshots and other files cited as evidence
```

The folder is a snapshot of what existed at the recorded commits. It is not kept in sync with the code. After the first draft, `model.yaml` changes only through reviewed proposals.

## Development

```
npm ci
npm run build       # tsc + web build into dist/
npm test            # vitest
npm run typecheck
npm run e2e         # playwright
```

Schema and workflow reference: `skills/threat-model/references/schema.md`. Design: `docs/superpowers/specs/2026-11-29-threatify-design.md`.
