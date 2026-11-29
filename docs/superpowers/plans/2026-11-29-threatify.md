# Threatify Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `threatify` CLI, local web workspace and `threat-model` skill. Together they let an agent and a user build an evidence-backed, cloud-aware threat model in a dated folder of plain files.

**Architecture:**
- A single TypeScript package. Pure core modules, all file-based with no database:
  - model schema, integrity and evidence checks;
  - proposal application;
  - the review-round store;
  - the diagram graph, ELK layout and SVG rendering;
  - README rendering.
- The CLI and a localhost HTTP/WebSocket server sit on top of the core.
- A React/Vite page reuses the same renderer in the browser.
- The skill drives the agent through the file protocol: `model.yaml`, plus `review/round-NN/{comments.json, proposal.yaml, decisions.json}`.

**Tech Stack:**
- Node ≥ 22, TypeScript (strict, ESM).
- Libraries: zod, yaml, elkjs, commander, ws, React 18, Vite.
- Testing: vitest (+ jsdom, @testing-library/react), @playwright/test.

**Spec:** `docs/superpowers/specs/2026-11-29-threatify-design.md`

## Global Constraints

- TypeScript throughout, `"strict": true`, ESM (`"type": "module"`). `"engines": { "node": ">=22" }`.
- Web UI: React + Vite. The diagram is drawn as SVG by the shared renderer (`src/render/*`), not by a diagramming library's own renderer.
- The server binds `127.0.0.1` only and needs a per-session key: a 32-byte random hex string, passed as `?key=` in the URL and exchanged for an `HttpOnly; SameSite=Strict` cookie.
- The `threatify` tool makes no network calls beyond localhost. All state is plain files in the model folder. Runtime files (pid/port/key) live in `os.tmpdir()/threatify/`, never in the repo.
- Git is invoked with `execFile` (no shell) and argument arrays only.
- `model.yaml` stays hand-editable: keys are written in schema order, there are no generated fields, and ids are stable.
- Model folder layout: `README.md`, `model.yaml`, `layout.yaml`, `diagram.svg`, `review/round-NN/{comments.json,proposal.yaml,decisions.json}`, `attachments/`. The folder name is `YYYY-MM-DD-<slug>`, and a same-day collision gets a `-2` suffix (then `-3`, and so on).
- Config: `threatify.yaml` at the models-repo root (`modelsDir` default `security/threat-models`, `repos`, `cloud`), plus an optional git-ignored `threatify.local.yaml` that overrides by repo `name` / cloud `environment`.
- CLI exit codes: `0` ok, `1` errors, `2` await-review timeout. `await-review --timeout` defaults to 540 s.
- Evidence kinds: `file` (`org/repo/path:42` or `:42-58`), `resource`, `verified` (requires `method`, `description` and `at`), `asserted` (requires `reason`).
- The literal `«redacted»` is the redaction marker.

## Review Focus

1. **A hand-edited `model.yaml` with a YAML syntax error or schema error while the server runs.** The page shows the issues instead of going blank, the server keeps running, and `await-review` is unaffected. Test in Task 11.
2. **A request with a foreign `Host` or `Origin`** (DNS rebinding, a malicious page in another tab) is rejected with 403 even when it carries a valid cookie. Test in Task 11.
3. **An agent-written `proposal.yaml` that is malformed, or whose ops break integrity** (removing an element that flows still reference). The page shows the problem, `decide` returns issues, and `model.yaml` is byte-for-byte unchanged. Tests in Tasks 5 and 6.
4. **A double submit, or a submit while the agent is still working**, gets 409. Re-running `await-review` after a timeout returns the same pending round, so it is idempotent. Tests in Tasks 6 and 10.
5. **Evidence pointing at a repo that is missing locally, a shallow clone without the commit, or a force-pushed SHA** gives an `unverifiable` warning, never an error. A line past the end of the file is an error. Test in Task 4.

---

## File structure

```
package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts  playwright.config.ts
bin/threatify                      # shell wrapper: builds on first run, then execs dist/cli/index.js
.claude-plugin/plugin.json         # Claude Code plugin manifest
.claude-plugin/marketplace.json    # lets `/plugin marketplace add Pelto/threatify` work
src/
  model/schema.ts      zod schemas + types for the whole model
  model/io.ts          loadModel / saveModel (YAML, schema key order)
  model/issues.ts      Issue type + helpers
  model/integrity.ts   referential integrity, cycles, rationale rules
  model/fileref.ts     parse `org/repo/path:42-58`
  model/permalink.ts   GitHub/GitLab permalinks from a remote URL
  model/git.ts         execFile git helpers
  model/evidence.ts    evidence checks (git-backed file refs, attachments, secret heuristics)
  model/validate.ts    validateFolder = load + integrity + evidence + pending proposal dry-run
  config/config.ts     threatify.yaml / threatify.local.yaml, findModelsRoot, resolveRepoPath
  folder/create.ts     createModelFolder (dated slug, collision suffix)
  proposal/schema.ts   Proposal / Decision schemas
  proposal/apply.ts    applyDecisions
  review/store.ts      rounds on disk, deriveStatus, submit, decide, findPending
  render/layoutState.ts  LayoutState, defaultLayoutState, load/saveLayout
  render/graph.ts      buildVisibleGraph (boundary tree + C4 collapse), crossings
  render/layout.ts     layoutDiagram (elkjs) → PositionedDiagram
  render/svg.ts        renderSvg, threatBadges
  render/readme.ts     renderReadme
  server/runtime.ts    runtime file in os.tmpdir()
  server/server.ts     startServer: static web, /api/*, /ws, auth, watcher, idle exit
  cli/index.ts         commander wiring
  cli/commands/*.ts    one file per command
web/
  index.html  vite.config.ts
  src/main.tsx  src/App.tsx  src/api.ts  src/useWorkspace.ts  src/styles.css
  src/components/{Diagram,Inspector,CommentPanel,ProposalView,ThreatsTab,MitigationsTab,StageBar}.tsx
skills/threat-model/
  SKILL.md
  references/schema.md  references/discovery.md  references/cloud-readonly.md
  references/example/model.yaml        # canonical worked example; also the test fixture
  references/checklists/{core,aws,azure,gcp}.md   # already written
tests/            mirrors src/ (unit + integration); tests/e2e/loop.spec.ts
```

---

### Task 1: Scaffold, model schema and YAML I/O

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `src/model/schema.ts`, `src/model/issues.ts`, `src/model/io.ts`, `skills/threat-model/references/example/model.yaml`
- Test: `tests/model/schema.test.ts`, `tests/model/io.test.ts`

**Interfaces:**
- Produces (`src/model/issues.ts`): `type Issue = { level: 'error' | 'warning'; code: string; path: string; message: string }`; `hasErrors(issues: Issue[]): boolean`.
- Produces (`src/model/schema.ts`), as zod schemas plus inferred types with the same names minus `Schema`:
  - `EvidenceSchema`: discriminated on `kind`:
    - `file{ref, note?}`
    - `resource{id, provider?, note?}`
    - `verified{method, description, at (ISO datetime), command?, account?, region?, profile?, output?, attachment?, resource?}`
    - `asserted{reason, by?, at?}`
  - `evidence: Evidence[]` is required with min 1 on boundary, element, flow, principal, threat and existing control.
  - `BoundarySchema`:
    - `{id, name, kind, provider?, native?, parent?, evidence}`
    - `kind` ∈ `internet | org | org-unit | account | resource-group | region | network | subnet | perimeter | cluster | namespace | saas | other`
  - `ElementSchema`:
    - `{id, name, kind: external|process|store, tech?, c4: system|container|component, parent?, boundary, principal?, authCheckpoint?: boolean, notable?: Record<string,string>, evidence}`
  - `FlowSchema`:
    - `{id, from, to, label, protocol?, data?: {description, classification: string}, authn?, encrypted?: boolean, evidence}`
  - `PrincipalSchema`:
    - `{id, name?, provider?, kind: string, trust: string[], permissions: {actions: string[], resources: string[], broad?: boolean, note?: string}[], evidence}`
  - `ThreatSchema`:
    - `{id: /^T\d+$/, title, targets: string[] (min 1), stride: ('S'|'T'|'R'|'I'|'D'|'E')[] (min 1), checklistRef?: string[], narrative, evidence, existingControls: {description, evidence}[] = [], likelihood: low|med|high, impact: low|med|high, status: open|mitigated|mitigate|accepted|not-applicable, rationale?}`
  - `MitigationSchema`:
    - `{id: /^M\d+$/, title, threats: string[] (min 1), targets: string[] = [], description, change, priority: low|med|high, owner?}`
  - `ScopeSchema`:
    - `{request, interpretation, focus: string[] = [], level: system|container|component, environment = 'prod', date: YYYY-MM-DD, repos: RepoSnapshot[] = [], cloud: CloudTarget[] = []}`
    - `RepoSnapshot = {name: /^[^/\s]+\/[^/\s]+$/, path?, remote?, commit: /^[0-9a-f]{7,40}$/, dirty: string[] = []}`
    - `CloudTarget = {provider, account, region?, profile?}`
  - `ModelSchema`:
    - `{version: 1, title, scope, boundaries, elements, flows, principals = [], threats = [], mitigations = []}`
  - `type EntityKind = 'boundary' | 'element' | 'flow' | 'principal' | 'threat' | 'mitigation'`
  - `ENTITY_COLLECTION: Record<EntityKind, keyof Model>` (`boundary → 'boundaries'`, …)
  - `ENTITY_SCHEMA: Record<EntityKind, ZodType>`
  - All object schemas are `.strict()`, so unknown keys are schema errors.
- Produces (`src/model/io.ts`):
  - `type LoadResult = { ok: true; model: Model } | { ok: false; issues: Issue[] }`
  - `loadModel(folder: string): Promise<LoadResult>`. It reports a missing file as code `model-missing`, YAML syntax as `yaml-syntax`, and schema problems as `schema` with a dotted path.
  - `saveModel(folder: string, model: Model): Promise<void>`. It writes keys in schema declaration order, `lineWidth: 0`, and omits `undefined`.

The example model is the canonical fixture. Every later test uses these exact ids.
- **Boundaries:**
  - `internet` (internet)
  - `aws-prod` (account, provider aws, native "AWS account 123456789012")
  - `vpc` (network, parent `aws-prod`)
- **Elements:**
  - `mobile-app`: external, `internet`, c4 container.
  - `orders-system`: name "Orders system", process, c4 system, `aws-prod`.
  - `api-gw`: process, `aws:apigateway:rest`, authCheckpoint, parent `orders-system`, `aws-prod`, notable `waf: off`.
  - `authorizer-fn`: process, `aws:lambda`, authCheckpoint, parent `orders-system`, `aws-prod`, principal `authz-ro`, notable `resultsCacheTtl: "300"`.
  - `orders-fn`: process, `aws:lambda`, parent `orders-system`, `aws-prod`, principal `orders-rw`.
  - `orders-db`: store, `aws:rds:postgres`, parent `orders-system`, `vpc`.
  - `receipts-bucket`: store, `aws:s3`, parent `orders-system`, `aws-prod`.
  - Every element except `mobile-app` and `orders-system` has c4 container.
- **Flows:**
  - `f1` mobile-app→api-gw (HTTPS, authn jwt, data pii)
  - `f2` api-gw→authorizer-fn (invoke)
  - `f3` api-gw→orders-fn (invoke)
  - `f4` orders-fn→orders-db (SQL/TLS, pii)
  - `f5` orders-fn→receipts-bucket (PutObject)
- **Principals:** `authz-ro` and `orders-rw`.
- **Threats:**
  - `T1`: authorizer cache, targets `authorizer-fn`, open, high/high.
  - `T2`: bucket public, targets `receipts-bucket`, mitigated, with an existing control.
  - `T3`: no edge rate limit, targets `f1`, status mitigate.
- **Mitigation:** `M1` → `T3`.
- **Scope:**
  - level `container`, focus `[api-gw, authorizer-fn, orders-fn]`, environment `prod`.
  - repos: `[{name: acme/orders-api, commit: 0123456789abcdef0123456789abcdef01234567}]`.
- **Evidence:** use every kind at least once. The `file` refs use `acme/orders-api/infra/api.ts:48`.

- [ ] **Step 1: Scaffold the package.** Create:
  - `package.json`:
    - name `threatify`, `"type": "module"`, `bin: { "threatify": "dist/cli/index.js" }`
    - scripts: `build` = `tsc -p tsconfig.build.json && vite build web`, `test` = `vitest run`, `e2e` = `playwright test`, `typecheck` = `tsc --noEmit`
  - `tsconfig.json` (strict, `module: NodeNext`, `jsx: react-jsx`, includes `src`, `web/src`, `tests`).
  - `tsconfig.build.json` (`src` only → `dist`).
  - `vitest.config.ts` (environment `node`; jsdom tests opt in with `// @vitest-environment jsdom`).

  Install `zod yaml elkjs commander ws react react-dom` and dev `typescript vitest jsdom @testing-library/react @testing-library/user-event @types/node @types/ws @types/react @types/react-dom vite @vitejs/plugin-react @playwright/test tsx`.

- [ ] **Step 2: Write failing tests**

```ts
// tests/model/schema.test.ts
const EXAMPLE = 'skills/threat-model/references/example/model.yaml'
test('example model parses', async () => {
  const r = await loadModel(path.dirname(EXAMPLE))
  expect(r.ok).toBe(true)
  if (r.ok) expect(r.model.elements.map(e => e.id)).toContain('authorizer-fn')
})
test('verified evidence requires method, description, at', () => {
  expect(EvidenceSchema.safeParse({ kind: 'verified', method: 'console' }).success).toBe(false)
  expect(EvidenceSchema.safeParse({ kind: 'verified', method: 'console', description: 'saw it', at: '2026-11-29T10:00:00Z' }).success).toBe(true)
})
test('unknown boundary kind and unknown keys are rejected', () => {
  expect(BoundarySchema.safeParse({ id: 'b', name: 'b', kind: 'vpc', evidence: [{ kind: 'asserted', reason: 'x' }] }).success).toBe(false)
  expect(BoundarySchema.safeParse({ id: 'b', name: 'b', kind: 'network', colour: 'red', evidence: [{ kind: 'asserted', reason: 'x' }] }).success).toBe(false)
})
test('element without evidence is rejected', () => { /* evidence: [] → success false */ })

// tests/model/io.test.ts
test('missing model.yaml → model-missing', async () => { /* tmp dir → issues[0].code === 'model-missing' */ })
test('bad YAML → yaml-syntax issue, no throw', async () => { /* write "elements: [" */ })
test('schema error reports dotted path', async () => { /* element kind 'lambda' → issue.path === 'elements.0.kind' */ })
test('save then load round-trips and keeps key order', async () => {
  // load example, save to tmp, reload → deep equal; first line of file is 'version: 1', then 'title:'
})
```

- [ ] **Step 3: Run, expect FAIL** — `npx vitest run tests/model` → fails (modules missing).
- [ ] **Step 4: Implement** `schema.ts`, `issues.ts`, `io.ts` and the example `model.yaml` per the Interfaces above. Use `yaml`'s `parseDocument` for syntax errors (`doc.errors`) and `zodIssue.path.join('.')` for paths.
- [ ] **Step 5: Run, expect PASS** — `npx vitest run tests/model`.
- [ ] **Step 6: Commit** — `git add -A && git commit -m "feat: model schema, YAML I/O and worked example"`

---

### Task 2: Integrity checks

**Files:**
- Create: `src/model/integrity.ts`
- Test: `tests/model/integrity.test.ts`

**Interfaces:**
- Consumes: `Model` and `Issue` from Task 1.
- Produces: `checkIntegrity(model: Model): Issue[]`, with these rules and codes:
  - `duplicate-id` (error): an id is used twice across **all** collections. Ids are globally unique so that threat and comment targets can name any entity.
  - `unknown-ref` (error): one of these doesn't resolve:
    - `element.boundary`, `element.parent` (element), `element.principal` (principal);
    - `boundary.parent` (boundary);
    - `flow.from`/`flow.to` (elements);
    - `threat.targets` (element | flow | boundary | principal);
    - `mitigation.threats` (threats);
    - `mitigation.targets` (any entity);
    - `scope.focus` (elements).
  - `cycle` (error): a cycle in the boundary parent chain or the element parent chain.
  - `missing-rationale` (error): a threat with status `accepted` or `not-applicable` and no non-empty `rationale`.
  - `self-flow` (warning): `from === to`.
  - `mitigation-status` (warning): a mitigation references a threat whose status isn't `mitigate`.
  - `unmitigated` (warning): a threat with status `mitigate` that no mitigation references.

- [ ] **Step 1: Write failing tests.** Start from the example, mutate one thing, and assert the `{code, level, path}` triple. Required cases:
  - the example → `[]` (no issues);
  - flow `f4.to = 'nope'` → `unknown-ref` at `flows.f4.to`;
  - an element and a flow both with id `x` → `duplicate-id`;
  - `vpc.parent = 'vpc'` → `cycle`;
  - `T1.status = 'accepted'` without `rationale` → `missing-rationale`;
  - deleting `M1` → `unmitigated` warning on `T3`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run tests/model/integrity.test.ts`.
- [ ] **Step 3: Implement `checkIntegrity`.** Issue paths use `<collection>.<id>.<field>`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: model integrity checks`

---

### Task 3: File refs and permalinks

**Files:**
- Create: `src/model/fileref.ts`, `src/model/permalink.ts`
- Test: `tests/model/fileref.test.ts`, `tests/model/permalink.test.ts`

**Interfaces:**
- Produces:
  - `parseFileRef(ref: string): { repo: string; path: string; start: number; end: number } | null`. The repo is the first two `/` segments, and the line suffix is required. Returns `null` on malformed input.
  - `permalink(remote: string | undefined, sha: string, path: string, start: number, end: number): string | null`.

- [ ] **Step 1: Write failing tests**

```ts
expect(parseFileRef('acme/orders-api/infra/api.ts:48')).toEqual({ repo: 'acme/orders-api', path: 'infra/api.ts', start: 48, end: 48 })
expect(parseFileRef('acme/orders-api/infra/api.ts:42-58')?.end).toBe(58)
expect(parseFileRef('infra/api.ts:48')).toBeNull()          // no org/repo
expect(parseFileRef('acme/orders-api/infra/api.ts')).toBeNull() // no line
expect(parseFileRef('acme/orders-api/a.ts:9-3')).toBeNull()  // end < start
expect(permalink('git@github.com:acme/orders-api.git', 'abc1234', 'infra/api.ts', 42, 58))
  .toBe('https://github.com/acme/orders-api/blob/abc1234/infra/api.ts#L42-L58')
expect(permalink('https://gitlab.com/acme/orders-api', 'abc1234', 'a.ts', 3, 3))
  .toBe('https://gitlab.com/acme/orders-api/-/blob/abc1234/a.ts#L3')
expect(permalink('ssh://git@github.example.com/acme/x.git', 'abc1234', 'a.ts', 1, 1))
  .toBe('https://github.example.com/acme/x/blob/abc1234/a.ts#L1')
expect(permalink('https://bitbucket.org/acme/x.git', 'abc1234', 'a.ts', 1, 1)).toBeNull()
expect(permalink(undefined, 'abc1234', 'a.ts', 1, 1)).toBeNull()
```

  Host rule: a host containing `gitlab` uses the `/-/blob/` form and `#L3` / `#L3-5`. A host containing `github` uses `/blob/` and `#L42-L58`. Anything else returns `null`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: file refs and forge permalinks`

---

### Task 4: Config, git helpers and evidence checks

**Files:**
- Create: `src/config/config.ts`, `src/model/git.ts`, `src/model/evidence.ts`
- Test: `tests/config/config.test.ts`, `tests/model/evidence.test.ts` (both build real temp git repos with `git init`)

**Interfaces:**
- Consumes: `parseFileRef` (Task 3), `Model` and `Issue` (Task 1).
- Produces (`config.ts`):
  - `type Config = { modelsDir: string; repos: { name: string; path?: string; remote?: string }[]; cloud: { environment: string; provider: string; account: string; region?: string; profile?: string }[] }`
  - `findModelsRoot(start: string): Promise<string>`: the nearest ancestor containing `threatify.yaml`, else the nearest containing `.git`, else `start`.
  - `loadConfig(root: string): Promise<Config>`: defaults merged with `threatify.yaml`, then `threatify.local.yaml` merged by repo `name` / cloud `environment`.
  - `resolveRepoPath(name: string, root: string, config: Config, snapshot?: RepoSnapshot): string | undefined`: precedence is the config path, then `snapshot.path`. Relative paths resolve against `root`.
- Produces (`git.ts`), all via `execFile('git', [...])`:
  - `hasCommit(repoPath, sha): Promise<boolean>`
  - `showFile(repoPath, sha, file): Promise<string | null>`
  - `repoInfo(repoPath): Promise<{ commit: string; remote?: string; dirty: string[] }>`
- Produces (`evidence.ts`): `checkEvidence(model: Model, folder: string, root: string, config: Config): Promise<Issue[]>`, with these codes:
  - `bad-file-ref` (error)
  - `repo-not-in-scope` (error)
  - `unverifiable` (warning): the repo path can't be resolved, isn't a git repo, or `hasCommit` is false.
  - `file-not-found` (error)
  - `line-out-of-range` (error)
  - `dirty-evidence` (warning): the file is in the snapshot's `dirty` list. That file is checked against the working tree.
  - `attachment-missing` (error): a `verified.attachment` doesn't exist. Also raised when the attachment doesn't start with `attachments/` or resolves outside the folder.
  - `possible-secret` (warning): `verified.output` matches one of the patterns below and isn't just the marker.

  `possible-secret` patterns:
  - `AKIA[0-9A-Z]{16}`
  - `-----BEGIN [A-Z ]*PRIVATE KEY-----`
  - `(password|secret|token|api[_-]?key)\s*[:=]\s*(?!«redacted»)\S{8,}` (case-insensitive)
  - `AccountKey=`
  - `xox[bp]-`
  - `gh[po]_[A-Za-z0-9]{36}`

- [ ] **Step 1: Write failing tests.** The fixture is a temp repo `acme/orders-api` with a 60-line `infra/api.ts`, one commit, and the model's scope set to that SHA. Cases:
  - a valid ref at line 48 → no issues;
  - `:61` → `line-out-of-range`;
  - `infra/nope.ts:1` → `file-not-found`;
  - a ref to `other/repo/...` → `repo-not-in-scope`;
  - **Review Focus #5:**
    - the snapshot commit set to a SHA absent from the repo (simulates a force-push or shallow clone) → `unverifiable` warning only;
    - no local path → `unverifiable`;
  - a file edited after the commit and listed in `dirty` → checked against the working tree, plus `dirty-evidence`;
  - `attachment: '../secrets.txt'` → `attachment-missing`;
  - output `"token": "abcd1234efgh"` → `possible-secret`; output `"token": "«redacted»"` → none.
  - Config tests:
    - local override path wins over `threatify.yaml`;
    - `findModelsRoot` from a nested dir finds `threatify.yaml`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: config and git-backed evidence checks`

---

### Task 5: Proposals and applying decisions

**Files:**
- Create: `src/proposal/schema.ts`, `src/proposal/apply.ts`
- Test: `tests/proposal/apply.test.ts`

**Interfaces:**
- Consumes: `ENTITY_COLLECTION`, `ENTITY_SCHEMA`, `ScopeSchema` and `Evidence` (Task 1); `checkIntegrity` (Task 2).
- Produces (`schema.ts`):
  - `Op`:
    - `{ op: 'add'; entity: EntityKind; value: unknown }`
    - `{ op: 'update'; entity: EntityKind; id: string; set: Record<string, unknown> }`
    - `{ op: 'update'; entity: 'scope'; set: Record<string, unknown> }`
    - `{ op: 'remove'; entity: EntityKind; id: string }`
  - `ProposalItem = { id: string; kind: 'change' | 'pushback'; reason: string; comment?: string; ops: Op[]; message?: string; evidence?: Evidence[] }`. A pushback requires `message` and at least one `evidence`; its `ops` are what the user's comment asked for.
  - `Proposal = { round: number; message?: string; items: ProposalItem[] }` (`ProposalSchema`).
  - `Decision = { item: string; decision: 'accept' | 'reject' | 'override'; reason?: string }`
  - `Decisions = { round: number; decidedAt: string; decisions: Decision[] }` (`DecisionsSchema`).
- Produces (`apply.ts`): `applyDecisions(model: Model, proposal: Proposal, decisions: Decision[], decidedAt: string): { ok: true; model: Model } | { ok: false; issues: Issue[] }`. It is pure and never mutates its input. Semantics:
  - Every item needs exactly one decision, otherwise `undecided-item`. `override` is only valid on a pushback and needs a non-empty `reason`, otherwise `bad-decision`.
  - A `change` with `accept` applies its ops. A `pushback` with `accept` means the user accepts the pushback, so nothing is applied. `reject` does nothing.
  - On a pushback, `override` applies its ops. Every entity those ops add or update then gets `{kind: 'asserted', reason, by: 'user', at: decidedAt}` appended to its `evidence`.
  - The ops themselves:
    - `add`: parse with the entity schema, and fail with `id-exists` if the id is present.
    - `update`: shallow-merge `set` and re-parse, failing with `id-missing` if the id is absent.
    - `remove`: deletes the entity.
  - After applying, run `checkIntegrity`. Any error makes the whole result `ok: false`, with the issues prefixed by the item id.

- [ ] **Step 1: Write failing tests**
  - Accepting `{op: update, entity: element, id: orders-fn, set: {boundary: 'vpc'}}` moves `orders-fn`.
  - Rejecting it leaves the model deep-equal to the input.
  - An override of a pushback that adds a flow `f6` authorizer-fn→orders-db results in `f6` with its evidence ending in `asserted` and carrying the given reason.
  - Override without a reason → `bad-decision`. Override on a change item → `bad-decision`.
  - A decision missing for one item → `undecided-item`.
  - **Review Focus #3:** accepting `{op: remove, entity: element, id: orders-db}` (still referenced by `f4`) → `ok: false`, with an issue code `unknown-ref`, and the input model unchanged (`structuredClone` before, deep-equal after).
  - `ProposalSchema.safeParse` rejects a pushback without evidence.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: proposals and decision application`

---

### Task 6: Review-round store

**Files:**
- Create: `src/review/store.ts`
- Test: `tests/review/store.test.ts`

**Interfaces:**
- Consumes: `loadModel`/`saveModel` (Task 1), `ProposalSchema`/`DecisionsSchema`/`applyDecisions` (Task 5), `checkIntegrity` (Task 2).
- Produces:
  - `Stage = 'model' | 'threats' | 'mitigations' | 'done'`
  - `CommentTarget = { type: 'element' | 'flow' | 'boundary' | 'threat' | 'mitigation' | 'canvas'; id?: string; x?: number; y?: number }`
  - `Comment = { id: string; target: CommentTarget; text: string }`
  - `Triage = { threat: string; status: 'open' | 'mitigate' | 'accepted' | 'not-applicable'; rationale?: string }`
  - `Submission = { round: number; stage: Stage; type: 'comments' | 'stage-change'; toStage?: Stage; submittedAt: string; comments: Comment[]; triage: Triage[] }`
  - `RoundInfo = { round: number; dir: string; submission: Submission; proposal?: Proposal; proposalIssues?: Issue[]; decisions?: Decisions }`
  - `Status = 'drafting' | 'agent-working' | 'awaiting-decisions' | 'awaiting-user'`
  - `listRounds(folder): Promise<RoundInfo[]>`: reads `review/round-*` sorted numerically. A malformed `proposal.yaml` gives `proposalIssues`; it never throws.
  - `deriveStatus(modelExists: boolean, rounds: RoundInfo[]): { stage: Stage; status: Status; round: number }`:
    - `stage` is the `toStage` of the last stage-change submission, or `'model'`.
    - `status` is `drafting` when there's no model; `agent-working` when the latest round has no proposal; `awaiting-decisions` when the proposal has no decisions; otherwise `awaiting-user`.
    - `round` is the latest round number, or 0.
  - `class ConflictError extends Error {}`
  - `submit(folder, input: { type: Submission['type']; toStage?: Stage; comments: Comment[]; triage: Triage[] }, now = new Date()): Promise<{ ok: true; submission: Submission } | { ok: false; issues: Issue[] }>`:
    - Throws `ConflictError` unless the status is `awaiting-user`.
    - Applies triage to `model.yaml` (status + rationale) and runs `checkIntegrity`; any error returns `ok: false` and writes nothing.
    - Then writes `review/round-NN/comments.json`, with NN zero-padded to 2 digits.
  - `decide(folder, round: number, decisions: Decision[], now = new Date()): Promise<{ ok: true } | { ok: false; issues: Issue[] }>`:
    - Throws `ConflictError` unless the status is `awaiting-decisions` for that round.
    - On success, writes `model.yaml` and then `decisions.json`. On failure, writes neither.
  - `findPending(folder): Promise<RoundInfo | undefined>`: the latest round with a submission and no `proposal.yaml`.

- [ ] **Step 1: Write failing tests**
  - No model → `drafting`. Model, no rounds → `awaiting-user`, stage `model`.
  - `submit` creates `review/round-01/comments.json`. Status is then `agent-working`, and `findPending` returns round 1.
  - **Review Focus #4:**
    - a second `submit` before the proposal exists throws `ConflictError`;
    - two `findPending` calls return the same round.
  - After writing a valid `proposal.yaml` → `awaiting-decisions`. `decide` with accept-all → `model.yaml` updated, `decisions.json` written, `awaiting-user`.
  - **Review Focus #3:** a `proposal.yaml` with invalid YAML → `listRounds` returns `proposalIssues`, and `decide` returns `ok: false` with `model.yaml` bytes unchanged.
  - Triage `{threat: 'T1', status: 'accepted'}` without a rationale → `ok: false` with `missing-rationale`, and no round dir created.
  - A stage-change submission with `toStage: 'threats'` → `deriveStatus(...).stage === 'threats'`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: review round store`

---

### Task 7: Visible graph — boundary tree, C4 collapse, crossings

**Files:**
- Create: `src/render/layoutState.ts`, `src/render/graph.ts`
- Test: `tests/render/graph.test.ts`

**Interfaces:**
- Consumes: `Model` (Task 1).
- Produces (`layoutState.ts`):
  - `LayoutState = { expanded: string[]; nudges: Record<string, { dx: number; dy: number }> }`
  - `defaultLayoutState(model)`: a group, meaning any element that is some element's `parent`, is expanded iff `rank(group.c4) < rank(scope.level)`, with `system=0, container=1, component=2`.
  - `loadLayout(folder, model): Promise<LayoutState>`: reads `layout.yaml`, or returns the default.
  - `saveLayout(folder, state): Promise<void>`
- Produces (`graph.ts`):
  - `VisibleNode = { id: string; label: string; sublabel?: string; kind: 'external' | 'process' | 'store'; authCheckpoint: boolean; boundary: string; collapsed: boolean; memberIds: string[]; groupTag?: string; deemphasised: boolean }`
    - `sublabel` is the principal id, else `tech`.
    - `memberIds` holds every model element the node stands for.
  - `VisibleEdge = { id: string; from: string; to: string; label: string; flowIds: string[]; crosses: string[] }`
  - `VisibleGraph = { boundaries: { id: string; name: string; kind: string; parent?: string }[]; nodes: VisibleNode[]; edges: VisibleEdge[] }`
  - `buildVisibleGraph(model, state): VisibleGraph`. Rules:
    - An element whose ancestor group is collapsed is represented by the **topmost** collapsed ancestor.
    - A collapsed group sits in `lowestCommonBoundary` of all its descendants' boundaries.
    - An expanded group gets no node of its own; its members carry `groupTag = group.name`.
    - Flows map to visible endpoints. A flow whose two ends map to the same node is dropped. Flows with the same visible `(from, to)` merge into one edge, with `label` = labels joined by `', '`, `id` = the first flow id, and `flowIds` = all of them.
    - `deemphasised` = `scope.focus` is non-empty and none of the node's `memberIds` are in focus.
  - `boundaryChain(model, boundaryId): string[]` (innermost first)
  - `boundariesCrossed(model, fromBoundary, toBoundary): string[]`: the symmetric difference of the two chains.
  - `lowestCommonBoundary(model, ids: string[]): string | undefined`
  - `visibleIdFor(graph: VisibleGraph, entityId: string): string | undefined`: maps an element, flow or boundary id to the node, edge or boundary id it is drawn as.

- [ ] **Step 1: Write failing tests** (example model)
  - The default state for the example (level container) has `expanded: ['orders-system']`.
  - With the default state: 6 nodes (no `orders-system` node), `api-gw.groupTag === 'Orders system'`, and 5 edges.
  - Edge `f1` crosses `['internet', 'aws-prod']` (order-insensitive). `f4` crosses `['vpc']`.
  - With `expanded: []`, there is one collapsed node `orders-system` with `memberIds` of all 5 members and boundary `aws-prod`. `f2`, `f3`, `f4` and `f5` disappear as internal, `f1` maps to `mobile-app → orders-system`, and `visibleIdFor(g, 'authorizer-fn') === 'orders-system'`.
  - With focus `[api-gw, authorizer-fn, orders-fn]`, `orders-db.deemphasised === true` and `api-gw.deemphasised === false`.
  - Two flows `orders-fn→orders-db` merge into one edge with both `flowIds`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: visible graph with boundary nesting and C4 collapse`

---

### Task 8: ELK layout and SVG rendering

**Files:**
- Create: `src/render/layout.ts`, `src/render/svg.ts`
- Test: `tests/render/layout.test.ts`, `tests/render/svg.test.ts`

**Interfaces:**
- Consumes: `VisibleGraph`, `LayoutState` and `buildVisibleGraph` (Task 7).
- Produces (`layout.ts`):
  - `Point = { x: number; y: number }`, `Rect = { x: number; y: number; width: number; height: number }`
  - `PositionedDiagram`:
    - `width: number; height: number`
    - `boundaries: (Rect & { id; name; kind; depth: number })[]`
    - `nodes: (Rect & VisibleNode)[]`
    - `edges: (VisibleEdge & { points: Point[]; labelPos: Point; crossings: (Point & { boundary: string })[] })[]`
  - `layoutDiagram(graph: VisibleGraph, state: LayoutState): Promise<PositionedDiagram>`:
    - Use `import ELK from 'elkjs/lib/elk.bundled.js'`, which works in Node and the browser.
    - Options: `elk.algorithm=layered`, `elk.direction=RIGHT`, `elk.hierarchyHandling=INCLUDE_CHILDREN`, `elk.edgeRouting=ORTHOGONAL`, boundary padding `[top=32,left=16,bottom=16,right=16]`.
    - Nodes are 150×56. Coordinates are absolute.
  - After layout, apply nudges:
    - Clamp each nudged node to stay inside its boundary rect.
    - Edges touching a nudged node become a straight segment between the two node borders (centre-to-centre, clipped to each rect).
  - `crossings`: for each boundary in `edge.crosses`, the first intersection of the edge polyline with that boundary's rectangle border.
- Produces (`svg.ts`):
  - `Badge = { target: string; text: string; severity: 'high' | 'med' | 'low' | 'ok' }`
  - `threatBadges(model: Model, graph: VisibleGraph): Badge[]`:
    - Each threat target maps through `visibleIdFor`.
    - Severity is `'ok'` for `mitigated` / `not-applicable`, otherwise the threat's `impact`.
    - Several threats on one visible target collapse into one badge: `text` = the count, and `severity` = the worst.
  - `renderSvg(d: PositionedDiagram, opts?: { badges?: Badge[]; highlight?: { added: string[]; changed: string[]; removed: string[] }; selected?: string }): string`:
    - A self-contained SVG with an inline `<style>`. All classes are prefixed `tf-`. Light colours by default, with an `@media (prefers-color-scheme: dark)` block.
    - Shapes:
      - Boundaries are dashed rects, with `tf-boundary-network` on `network` and `subnet`.
      - An `external` node is a rect, a `process` node a rounded rect (`rx=22`), and a `store` node two horizontal lines plus its label.
      - Auth checkpoints get `tf-auth`, and de-emphasised nodes get `opacity: 0.45`.
      - Crossings are red circles (`tf-crossing`, r=4).
    - Every interactive group carries `data-tf-kind` (`boundary | element | flow | badge`) and `data-tf-id`.
    - Highlights add the classes `tf-added`, `tf-changed` and `tf-removed`.
    - Text is XML-escaped.

- [ ] **Step 1: Write failing tests**
  - Layout of the example:
    - every node rect lies inside its boundary rect;
    - `vpc`'s rect lies inside `aws-prod`'s;
    - `f1` has 2 crossings, and `f4` has 1.
  - A nudge `{orders-fn: {dx: 5000, dy: 0}}` is clamped, so the node stays inside `aws-prod`.
  - SVG:
    - it parses as XML (`new DOMParser()` under `// @vitest-environment jsdom`);
    - it contains `data-tf-id="authorizer-fn"` and three `tf-crossing` circles;
    - it includes `@media (prefers-color-scheme: dark)`;
    - an element named `<script>` is rendered escaped.
  - `threatBadges` on the example:
    - `{target: 'authorizer-fn', text: 'T1', severity: 'high'}`;
    - `receipts-bucket` has severity `ok`;
    - with `expanded: []`, one badge on `orders-system` with text `'2'`, coming from T1 and T2 (T3 targets `f1`, which maps to the merged edge).
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: ELK layout and SVG renderer`

---

### Task 9: README rendering

**Files:**
- Create: `src/render/readme.ts`
- Test: `tests/render/readme.test.ts`

**Interfaces:**
- Consumes: `Model` (Task 1), `parseFileRef` and `permalink` (Task 3), `RoundInfo` (Task 6).
- Produces: `renderReadme(model: Model, rounds: RoundInfo[], opts: { diagramFile: string }): string`. It is deterministic and has these sections, in order:
  1. **Front matter** (`---` YAML): `title`, `date`, `environment`, `repos` (each `name@<first 12 chars of commit>`), `request`, and `threats` (counts by status).
  2. `# <title>`, then the scope `interpretation`, then `![diagram](diagram.svg)`.
  3. **Elements**, **Flows** and **Boundaries** tables. Flows include protocol, authn, classification, and the crossed boundaries (from `boundariesCrossed`).
  4. **Principals**: trust and permissions. Grants with `broad: true` are prefixed `⚠`.
  5. **Threats**, grouped under `### Open`, `### Mitigate`, `### Accepted`, `### Not applicable` and `### Mitigated`, in that order, with empty groups omitted.
     - Each threat is `#### T1 · title`, followed by the narrative, `STRIDE: …`, likelihood/impact, existing controls, and evidence.
  6. **Mitigations** as a to-do list: `- [ ] **M1 · title** (priority) — addresses T3 — targets … — description`, followed by a fenced `change` block.
  7. **Corrections made during review**: one line per accepted change item (`Round N: reason`), per overridden pushback (`Round N (override): reason — user: <decision reason>`) and per accepted pushback (`Round N (agent pushback upheld): message`).

  Evidence formatting, one line per entry:
  - `` `code` `` → `[org/repo/path:42](permalink)`, or plain `org/repo/path:42` when `permalink` is null. Add ` (uncommitted)` when the file is in the repo's `dirty` list.
  - `` `resource` `` → `` `id` ``
  - `` `verified` `` → `<method>: <description>`, plus the `command` in backticks when present.
  - `` `asserted` `` → `<reason>`

- [ ] **Step 1: Write failing tests**
  - The front matter of the example parses with `yaml` and has `threats.open === 1`.
  - The section order matches the list above.
  - The T1 evidence line contains `` `code` `` and the plain ref, because the example has no remote.
  - With a remote set → a GitHub permalink.
  - Rendering the same input twice gives identical output.
  - A round with an override shows `(override)` and the user's reason.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: README renderer`

---

### Task 10: CLI — new, init, validate, render, await-review

**Files:**
- Create: `src/folder/create.ts`, `src/model/validate.ts`, `src/cli/index.ts`, `src/cli/commands/{new,init,validate,render,awaitReview}.ts`
- Test: `tests/folder/create.test.ts`, `tests/cli/cli.test.ts` (runs `npx tsx src/cli/index.ts …` with `execFile` in temp dirs)

**Interfaces:**
- Consumes: Tasks 1–9.
- Produces:
  - `createModelFolder(modelsDir: string, slug: string, date: string): Promise<string>`:
    - Slugifies (lowercase, `[a-z0-9-]`, collapses repeats) and creates `<date>-<slug>`, adding `-2`, `-3`, … on collision.
    - Creates `review/` and `attachments/` with `.gitkeep` files.
  - `validateFolder(folder: string): Promise<Issue[]>`:
    - `loadModel`, then `checkIntegrity` and `checkEvidence` (root from `findModelsRoot(folder)`).
    - If `findPending` is undefined but the latest round has a proposal without decisions, it also checks that proposal: its schema, and a dry-run `applyDecisions` that accepts every change item. Issues are prefixed `proposal.`.
  - CLI commands, each printing JSON when `--json` is passed and human-readable lines otherwise:
    - `threatify new <slug> [--date YYYY-MM-DD]` prints the folder path.
    - `threatify init [--models-dir dir]`:
      - writes `threatify.yaml` (`modelsDir`, `repos: []`, `cloud: []`) and refuses if it already exists (exit 1);
      - appends `threatify.local.yaml` to `.gitignore` if it isn't there yet.
    - `threatify validate <folder>`: exit 1 if there is any error; warnings alone exit 0.
    - `threatify render <folder>`:
      - refuses with exit 1 when validation has errors;
      - otherwise writes `diagram.svg` (`buildVisibleGraph` → `layoutDiagram` → `renderSvg` with `threatBadges`) and `README.md`.
    - `threatify await-review <folder> [--timeout 540]`:
      - polls `findPending` every 500 ms;
      - on success prints `{"status":"submitted", round, stage, type, toStage?, comments, triage, previousDecisions?}` and exits 0, where `previousDecisions` is the `decisions` of round − 1;
      - on timeout prints `{"status":"timeout"}` and exits 2.

- [ ] **Step 1: Write failing tests**
  - `new orders-api --date 2026-11-29`, run twice → `2026-11-29-orders-api` and `2026-11-29-orders-api-2`. `new "Orders API!!"` → slug `orders-api`.
  - `init` twice → the second exits 1. `.gitignore` contains `threatify.local.yaml` exactly once.
  - `validate` on the example copied to a temp folder → exit 0, with `unverifiable` warnings. After breaking `f4.to` → exit 1.
  - `render` → `README.md` and `diagram.svg` exist, and the SVG contains `data-tf-id="api-gw"`.
  - `await-review --timeout 1` with nothing pending → exit 2, stdout `{"status":"timeout"}`.
  - **Review Focus #4:**
    - after `submit` (via the store), `await-review` prints round 1;
    - running it again prints round 1 again.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: CLI new/init/validate/render/await-review`

---

### Task 11: Server — serve and stop

**Files:**
- Create: `src/server/runtime.ts`, `src/server/server.ts`, `src/cli/commands/{serve,stop}.ts`
- Modify: `src/cli/index.ts` (register `serve` and `stop`)
- Test: `tests/server/server.test.ts`

**Interfaces:**
- Consumes: the store (Task 6), `validateFolder` (Task 10), `loadLayout`/`saveLayout` (Task 7).
- Produces (`runtime.ts`):
  - `runtimePath(folder): string` = `os.tmpdir()/threatify/<sha1(absolute folder)>.json`
  - `readRuntime(folder): Promise<{ pid: number; port: number; url: string } | null>`: returns null if the file is missing or the pid isn't alive.
  - `writeRuntime(folder, info)`, `clearRuntime(folder)`
- Produces (`server.ts`): `startServer(opts: { folder: string; port?: number; webRoot?: string; idleMinutes?: number }): Promise<{ url: string; port: number; key: string; close(): Promise<void> }>`:
  - Binds `127.0.0.1`. `webRoot` defaults to `dist/web` next to the compiled server. `idleMinutes` defaults to 240; with no HTTP or WebSocket activity for that long, it closes and clears the runtime file.
  - **Auth.** A request with `?key=<key>` gets the cookie `tf_key` and a 302 to the same path without the query. `/api/*` and `/ws` require that cookie (otherwise 403). Static files are served only with the cookie or the key.
  - **Host/Origin.** Every request needs `Host` ∈ {`127.0.0.1:<port>`, `localhost:<port>`}. A non-GET or WebSocket request with an `Origin` header needs it to be `http://127.0.0.1:<port>` or `http://localhost:<port>`. Anything else gets 403.
  - Routes (JSON):
    - `GET /api/state` → `{ model: Model | null, issues: Issue[], layout: LayoutState, rounds: RoundInfo[], current: { stage, status, round } }`. `issues` comes from `validateFolder`. A broken `model.yaml` gives `model: null` plus issues and never a 500.
    - `POST /api/submit` with body `{ type, toStage?, comments, triage }` → 200 `{submission}`, 409 on `ConflictError`, or 422 `{issues}`.
    - `POST /api/decide` with body `{ round, decisions }` → 200, 409 or 422 `{issues}`.
    - `PUT /api/layout` with a `LayoutState` body → 204.
  - **WebSocket** `/ws`: the server sends `{"type":"changed"}` whenever anything under the folder changes, using `fs.watch` recursive, debounced 150 ms.
  - **CLI:**
    - `threatify serve <folder> [--port n] [--foreground]`:
      - without `--foreground`, it spawns itself detached with `--foreground`, waits up to 10 s for the runtime file, and prints `{"url", "port", "pid"}`;
      - if a live runtime already exists, it prints that instead;
      - with `--foreground`, it calls `startServer`, writes the runtime file, and prints the same JSON.
    - `threatify stop <folder>`: kills the pid with SIGTERM, clears the runtime file, and prints `{"status":"stopped"}`. It is idempotent.

- [ ] **Step 1: Write failing tests** (`startServer` in-process on the example copied to a temp folder, using `fetch`)
  - Without a cookie, `GET /api/state` → 403. `GET /?key=<key>` → 302 with a `set-cookie: tf_key=…; HttpOnly; SameSite=Strict`.
  - With the cookie → 200, `current.status === 'awaiting-user'`.
  - **Review Focus #2:**
    - the cookie with `Host: evil.example:PORT` → 403;
    - a POST with `Origin: http://evil.example` → 403.
  - `POST /api/submit` → 200, and a second one → 409.
  - **Review Focus #1:** overwriting `model.yaml` with `elements: [` → `GET /api/state` returns 200 with `model: null` and a `yaml-syntax` issue. Restoring the file gives `model` back.
  - The WebSocket gets `changed` within 1 s of writing a file in the folder.
  - CLI: `serve` (detached) prints a URL, a second `serve` prints the same pid, and `stop` makes `readRuntime` return null.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: localhost server with session key, API and live updates`

---

### Task 12: Web shell — workspace state, diagram, inspector

**Files:**
- Create: `web/index.html`, `web/vite.config.ts`, `web/src/{main.tsx,App.tsx,api.ts,useWorkspace.ts,styles.css}`, `web/src/components/{Diagram,Inspector,StageBar}.tsx`
- Test: `tests/web/diagram.test.tsx`, `tests/web/inspector.test.tsx` (jsdom)

**Interfaces:**
- Consumes: `/api/*` and `/ws` (Task 11); `buildVisibleGraph`, `layoutDiagram`, `renderSvg`, `threatBadges` (Tasks 7–8), imported through the Vite alias `@core` → `../src`.
- Produces:
  - `api.ts`: `getState()`, `submit(body)`, `decide(body)`, `putLayout(state)`, plus `connectChanges(onChange: () => void): () => void` (reconnects with 1 s backoff).
  - `useWorkspace()`: returns `{ state, refresh, error }`, refetching on every `changed` event.
  - `type Selection = { kind: 'element' | 'flow' | 'boundary' | 'threat' | 'mitigation'; id: string } | null`
  - `<Diagram model layout badges? highlight? selected? pins? onSelect(sel: Selection) onCanvasClick(pt: Point) onNudge(id, dx, dy) onToggleGroup(id) />`:
    - Injects `renderSvg` output and draws an overlay `<svg>` with the same viewBox for pins and selection.
    - Uses click delegation on `[data-tf-kind]`. A double-click on a collapsed group or a grouped member toggles expansion. Pointer-drag on an element fires `onNudge`.
  - `<Inspector model selection />` shows, for an element: kind, tech, boundary chain, principal (trust and permissions, with broad ones marked ⚠), the `notable` key/values, and evidence. Evidence is one line per entry, labelled `code` / `resource` / `verified` / `asserted`. For a flow it also shows protocol, authn, classification and crossed boundaries.
  - `<StageBar stage status />`:
    - shows `Model › Threats › Mitigations` with the current stage bold;
    - shows a status line: `Agent is drafting the model…` / `Agent is working on your comments…` / `Proposal ready — review it` / `Waiting for you`;
    - when `issues` contain errors, shows a red banner listing them.
  - The look follows `docs/superpowers/specs/mockups/workspace-options.html` (option B with A's inspector).

- [ ] **Step 1: Write failing tests**
  - Render `<Diagram>` with the example and click the element `g[data-tf-id="orders-fn"]` → `onSelect` is called with `{kind: 'element', id: 'orders-fn'}`.
  - `<Inspector>` for `orders-fn` shows `orders-rw`, and an evidence line labelled `code`.
  - `<Inspector>` for `f1` lists `internet` and `aws-prod` as crossed.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Verify the build** — `npm run build` → `dist/web/index.html` exists.
- [ ] **Step 6: Commit** — `feat: web workspace shell with diagram and inspector`

---

### Task 13: Web — comments, proposals and decisions

**Files:**
- Create: `web/src/components/{CommentPanel,ProposalView}.tsx`
- Modify: `web/src/App.tsx` (wire up pins, preview, layout persistence)
- Test: `tests/web/comments.test.tsx`, `tests/web/proposal.test.tsx`

**Interfaces:**
- Consumes: `Comment`, `CommentTarget`, `Decision`, `Proposal` (Tasks 5–6); `applyDecisions` (Task 5) for the preview; `api.*` (Task 12).
- Produces:
  - `<CommentPanel pending: Comment[] onRemove(id) onSend() disabled />`. The App owns the pending list:
    - Clicking a diagram item or empty canvas opens an inline text box. Saving adds a `Comment` (id `c<n>`, target from the selection or canvas point) and drops a numbered pin.
    - **Send to agent** calls `submit({ type: 'comments', comments, triage: [] })`. It is disabled unless the status is `awaiting-user` and there is at least one comment.
  - `<ProposalView proposal: Proposal issues?: Issue[] onSubmit(decisions: Decision[]) />`:
    - Each item shows its reason, the linked comment number, and its ops as readable lines: `+ add flow f6 authorizer-fn → orders-db`, `~ update orders-fn: boundary aws-prod → vpc`, `− remove …`.
    - A pushback shows its message and evidence, with **Agree** (= accept) and **Override** buttons. Override needs a reason text before it can be chosen.
    - A change item has **Accept** / **Reject**, and there is an **Accept all changes** button.
    - **Submit decisions** is enabled only when every item is decided.
    - When `issues` is non-empty, it shows them and has no submit button.
  - **Preview.** While a proposal is open, the App renders the Diagram from `applyDecisions(model, proposal, <current tentative decisions>)` with `highlight` computed from the ops. If the preview fails, it falls back to the current model and shows a warning.
  - **Layout persistence.** `onNudge` / `onToggleGroup` → `putLayout`.

- [ ] **Step 1: Write failing tests**
  - `CommentPanel`: with two pending comments and status `awaiting-user`, clicking Send calls `onSend`. With status `agent-working`, the button is disabled.
  - `ProposalView`:
    - Accept all, then Submit → `onSubmit` receives an accept for every change item.
    - Choosing Override on a pushback without a reason keeps Submit disabled. With reason `"prod differs"` → `{decision: 'override', reason: 'prod differs'}`.
    - With `issues` → the issues text is shown and there is no Submit button.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: comment pins, proposal review and decisions`

---

### Task 14: Web — threats, mitigations and stage changes

**Files:**
- Create: `web/src/components/{ThreatsTab,MitigationsTab}.tsx`
- Modify: `web/src/App.tsx`, `web/src/components/StageBar.tsx`
- Test: `tests/web/threats.test.tsx`

**Interfaces:**
- Consumes: `Triage`, `Stage` (Task 6); `threatBadges` (Task 8).
- Produces:
  - `<ThreatsTab model pendingTriage: Triage[] onTriage(t: Triage) onComment(target) />`:
    - Header counts: high/med/low open, mitigated, and accepted.
    - Threats are listed by status group, in the README order. Each card shows the narrative, evidence lines, STRIDE tags, `checklistRef`, existing controls, and the buttons **Mitigate** / **Accept risk** / **Not applicable** / **Comment**.
    - Accept and Not-applicable open a required rationale box.
    - Pending triage is shown on the card, and is sent with the next Send.
  - `<MitigationsTab model onComment(target) />`: each mitigation card shows title, priority, the linked threat ids (clicking one selects it), targets, description and the `change` block.
  - In the Threats and Mitigations stages, the diagram shows `threatBadges`.
  - `StageBar` action buttons, each calling `submit({ type: 'stage-change', toStage, comments, triage })` and enabled only when the status is `awaiting-user`:
    - stage `model`: **Model looks right → Threats**;
    - stage `threats`: **Threats triaged → Mitigations**;
    - stage `mitigations`: **Finish**, with `toStage: 'done'`.
  - **Revisiting a stage.** Clicking an earlier stage's tab while the status is `awaiting-user` shows a **Return to <stage>** button, which submits `{type: 'stage-change', toStage: <that stage>}`. Tabs for later stages are disabled.
  - The look follows `docs/superpowers/specs/mockups/threats-stage.html`.

- [ ] **Step 1: Write failing tests**
  - `ThreatsTab` with the example shows the group headings `Open`, `Mitigate` and `Mitigated`.
  - Clicking **Accept risk** on T1 without a rationale does not call `onTriage`. With rationale `"low value data"` → `onTriage({threat: 'T1', status: 'accepted', rationale: 'low value data'})`.
  - The `StageBar` in stage `model` with status `awaiting-user` → clicking the button calls submit with `{type: 'stage-change', toStage: 'threats'}`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat: threats and mitigations stages`

---

### Task 15: End-to-end review loop

**Files:**
- Create: `playwright.config.ts`, `tests/e2e/loop.spec.ts`

**Interfaces:**
- Consumes: the built package (`npm run build`), the CLI (`dist/cli/index.js`), and `startServer`.

- [ ] **Step 1: Write the e2e test.** It copies the example to a temp folder, starts `node dist/cli/index.js serve <folder> --foreground` on a free port, and opens the printed URL. Then:
  1. Click `orders-fn`, type the comment "Orders λ is outside the VPC", save, and click **Send to agent**.
  2. Run `node dist/cli/index.js await-review <folder> --timeout 10`. Expect exit 0 and JSON with `round: 1` and that comment targeting `{type: 'element', id: 'orders-fn'}`.
  3. Write `review/round-01/proposal.yaml` with one change item updating `orders-fn.notable`, and one pushback carrying a `verified` evidence entry.
  4. The page shows **Proposal ready**. Click **Accept all changes**, then **Agree** on the pushback, then **Submit decisions**.
  5. Expect `model.yaml` to contain the updated `notable`, `review/round-01/decisions.json` to exist, and the status to read `Waiting for you`.
  6. Click **Model looks right → Threats**. `await-review` returns `type: 'stage-change', toStage: 'threats'`.
- [ ] **Step 2: Run** — `npx playwright install chromium && npm run build && npm run e2e` → PASS.
- [ ] **Step 3: Commit** — `test: end-to-end review loop`

---

### Task 16: Skill, references and plugin packaging

**Files:**
- Create:
  - `skills/threat-model/SKILL.md`, `skills/threat-model/references/{schema.md,discovery.md,cloud-readonly.md}`
  - `bin/threatify`
  - `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - `README.md` (repo)
- Test: `tests/skill/skill.test.ts`

**Interfaces:**
- Consumes: every CLI command; the checklists in `skills/threat-model/references/checklists/`.
- Produces:
  - **`bin/threatify`** (bash, `chmod +x`):
    - resolves its own directory;
    - if `dist/cli/index.js` is missing or older than `package.json`, runs `npm ci --silent && npm run build --silent` in the repo root, with progress on stderr only;
    - then runs `exec node dist/cli/index.js "$@"`.
  - **`SKILL.md`**:
    - Front matter:
      - `name: threat-model`
      - description: "Use when the user asks to threat model something (a flow, component, function, service or whole system), or asks what could go wrong security-wise in a cloud design. Drafts an evidence-backed model, opens a local review workspace, and walks through threats and mitigations with the user."
    - The body encodes the spec's workflow steps 1–8 as an ordered checklist, calling the CLI as `<skill dir>/../../bin/threatify`. It spells out these rules:
      - Evidence on everything, using the four kinds and the formats from `references/schema.md`.
      - Run `threatify validate` after every write, and fix errors before continuing.
      - After the first draft, never edit `model.yaml` directly; write `review/round-NN/proposal.yaml` for the pending round, then run `validate`.
      - Push back with evidence when a comment contradicts it.
      - Before raising a threat, look for existing controls; if they cover it, record it as `mitigated` with evidence.
      - Write threats in attack terms about this system, and set `checklistRef` when a checklist item prompted it.
      - Read `checklists/core.md`, plus the checklist for each provider that appears in the model.
      - Cloud access is read-only, per `references/cloud-readonly.md`. Say which profile/account will be queried before the first call, and redact output to `«redacted»`.
      - One environment per model. Default to `prod`, and ask if it can't be inferred. Resolve per-environment IaC config for that environment.
      - Drift: when IaC (`file`) and the deployed state (`verified`) disagree, record both, model the deployed value, and raise the drift as a threat.
      - Sources may be one repo, several repos, or manual setup. Ask at scoping, record each repo's commit with `git rev-parse HEAD`, its remote, and `git status --porcelain` for dirty files, and offer to save repos and cloud targets to `threatify.yaml`.
      - Run `await-review` with `--timeout 540`. On exit code 2, run it again. If the harness supports background commands that notify on exit, it may be run in the background instead.
      - Finish with `threatify render` and `threatify stop`, then summarise counts by status and the top open items.
  - **`references/schema.md`**: every model field with its type and allowed values; the four evidence kinds with one example each; and the proposal and decision formats with one change and one pushback example. Field names match Task 1 and Task 5 exactly.
  - **`references/discovery.md`**: where components, boundaries and principals live in CDK, Terraform/OpenTofu, Pulumi, SAM, CloudFormation, Serverless, Bicep/ARM, and GCP Deployment Manager / Config Connector; how to resolve per-environment config; and cross-repo reference signals (imported ARNs, shared event buses, shared authorizer packages).
  - **`references/cloud-readonly.md`**: allowed verb patterns per CLI (AWS `describe-*`/`get-*`/`list-*`/`simulate-principal-policy`; `az … show|list`, `az rest --method get`; `gcloud … describe|list|get-iam-policy`, `gcloud asset search-all-iam-policies`; GET-only `curl` to provider APIs), a list of forbidden verbs, and the redaction rules from the spec.
  - **`plugin.json`**: `{ "name": "threatify", "version": "0.1.0", "description": "AI-assisted, cloud-aware threat modelling with a local review workspace" }`. **`marketplace.json`** lists that plugin with source `./`.
  - The repo **`README.md`** covers what the tool is, installing it as a plugin (`/plugin marketplace add Pelto/threatify` then `/plugin install threatify@threatify`), the CLI commands, and the model folder layout.

- [ ] **Step 1: Write failing tests**
  - `SKILL.md` front matter parses, with `name === 'threat-model'`.
  - Every `references/...` path mentioned in `SKILL.md` exists.
  - Every field name listed in `schema.md`'s element, flow and threat tables is a key of the corresponding zod schema shape, and vice versa.
  - `bin/threatify validate skills/threat-model/references/example` exits 0.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Write the files.** **Step 4: Run, expect PASS.**
- [ ] **Step 5: Verify the whole suite** — `npm run typecheck && npm test && npm run e2e` → all pass.
- [ ] **Step 6: Commit and push** — `git commit -m "feat: threat-model skill and plugin packaging" && git push`
