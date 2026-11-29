# model.yaml schema reference

Every entity below is strict: unknown keys are errors. Required fields are marked **yes**. `validate` is the authority. When in doubt, run it. A complete worked example is in `references/example/model.yaml`.

Keys are written in the order shown. Ids are stable and immutable: choose readable kebab-case ids for boundaries, elements, flows and principals (`api-gw`, `orders-fn`), and `T1`, `T2`, ... / `M1`, `M2`, ... for threats and mitigations.

## Model

Top-level keys of `model.yaml`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `version` | `1` | yes | literal `1` |
| `title` | string | yes | |
| `scope` | Scope | yes | see Scope |
| `boundaries` | Boundary[] | yes | |
| `elements` | Element[] | yes | |
| `flows` | Flow[] | yes | |
| `principals` | Principal[] | no | default `[]` |
| `threats` | Threat[] | no | default `[]` |
| `mitigations` | Mitigation[] | no | default `[]` |

## Scope

| Field | Type | Required | Notes |
|---|---|---|---|
| `request` | string | yes | the user's request in their words |
| `interpretation` | string | yes | what you decided it means: which elements are in focus, which level |
| `focus` | string[] | no | element ids in focus |
| `level` | `system` \| `container` \| `component` | yes | the C4 level |
| `environment` | string | no | default `prod`. One environment per model |
| `date` | `YYYY-MM-DD` | yes | |
| `repos` | RepoSnapshot[] | no | one per repo consulted. May be empty for a manual-setup model |
| `cloud` | CloudTarget[] | no | accounts, regions and profiles queried |

RepoSnapshot:

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | `org/repo` | yes | exactly one slash, no spaces |
| `path` | string | no | local checkout path |
| `remote` | string | no | remote URL, used to build permalinks |
| `commit` | 7-40 hex chars | yes | `git rev-parse HEAD` |
| `dirty` | string[] | no | files from `git status --porcelain`, default `[]` |

CloudTarget:

| Field | Type | Required | Notes |
|---|---|---|---|
| `provider` | string | yes | `aws`, `azure`, `gcp`, ... |
| `account` | string | yes | account id, subscription id or project id |
| `region` | string | no | |
| `profile` | string | no | CLI profile used |

## Boundary

Boundaries nest through `parent`. Drawn containment follows the boundary tree.

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | |
| `name` | string | yes | |
| `kind` | enum | yes | `internet`, `org`, `org-unit`, `account`, `resource-group`, `region`, `network`, `subnet`, `perimeter`, `cluster`, `namespace`, `saas`, `other` |
| `provider` | string | no | `aws`, `azure`, `gcp`, ... |
| `native` | string | no | the provider's own label, e.g. `VPC vpc-0abc`, `subscription prod` |
| `parent` | boundary id | no | |
| `evidence` | Evidence[] | yes | at least one |

Kind mapping: `account` is an AWS account, Azure subscription or GCP project. `org-unit` is an OU, management group or folder. `network` is a VPC or VNet. `perimeter` is a GCP VPC Service Controls perimeter. `resource-group` is Azure only.

## Element

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | |
| `name` | string | yes | |
| `kind` | `external` \| `process` \| `store` | yes | DFD kind |
| `tech` | string | no | `aws:lambda`, `aws:apigateway:rest`, `aws:dynamodb`, `aws:s3`, `postgres` |
| `c4` | `system` \| `container` \| `component` | yes | |
| `parent` | element id | no | C4 nesting: a container inside a system |
| `boundary` | boundary id | yes | the innermost boundary it sits in |
| `principal` | principal id | no | the IAM role or identity it runs as |
| `authCheckpoint` | boolean | no | true when it authenticates or authorizes traffic (API gateway, authorizer, IdP) |
| `notable` | map string to string | no | security-relevant config: `waf: "off"`, `cacheTtl: "300s"`, `publicAccess: "false"`. Quote values |
| `evidence` | Evidence[] | yes | at least one |

C4 groups: an element with children (via `parent`) is a group. A collapsed group is drawn as one node, an expanded group is not drawn as a box.

## Flow

Flows connect concrete elements, not C4 group elements. A flow whose endpoint is an expanded group is not drawn, so point flows at the leaf elements. The renderer works out boundary crossings itself, so do not store them.

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | |
| `from` | element id | yes | |
| `to` | element id | yes | |
| `label` | string | yes | what happens, e.g. `POST /orders` |
| `protocol` | string | no | `https`, `grpc`, `sqs`, `tcp/5432` |
| `data` | `{ description, classification }` | no | both strings. Classification such as `public`, `internal`, `pii`, `secret`, `payment` |
| `authn` | string | no | how the caller is authenticated: `jwt`, `iam-sigv4`, `api-key`, `mtls`, `none` |
| `encrypted` | boolean | no | in transit |
| `evidence` | Evidence[] | yes | at least one |

## Principal

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | |
| `name` | string | no | |
| `provider` | string | no | |
| `kind` | string | yes | `iam-role`, `iam-user`, `managed-identity`, `service-principal`, `service-account`, `workload-identity` |
| `trust` | string[] | yes | who can assume, impersonate or federate into it. May be `[]` |
| `permissions` | Permission[] | yes | may be `[]` |
| `evidence` | Evidence[] | yes | at least one |

Permission: `actions` (string[], required), `resources` (string[], required), `broad` (boolean, optional, true for wildcards, broad built-in roles or inherited grants) and `note` (string, optional).

## Threat

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | `T<number>` | yes | `T1`, `T2`, ... |
| `title` | string | yes | |
| `targets` | string[] | yes | at least one element, flow or boundary id |
| `stride` | (`S`\|`T`\|`R`\|`I`\|`D`\|`E`)[] | yes | at least one. Tags only |
| `checklistRef` | string[] | no | checklist item ids that prompted it, e.g. `AWS-APIGW-01` |
| `narrative` | string | yes | the concrete attack against this system |
| `evidence` | Evidence[] | yes | at least one |
| `existingControls` | ExistingControl[] | no | default `[]`. Look for these before raising the threat |
| `likelihood` | `low` \| `med` \| `high` | yes | |
| `impact` | `low` \| `med` \| `high` | yes | |
| `status` | enum | yes | `open`, `mitigated`, `mitigate`, `accepted`, `not-applicable` |
| `rationale` | string | no | required (by `validate`) when status is `accepted` or `not-applicable` |

Status meaning: `open` is not yet triaged. `mitigated` means existing controls cover it (list them in `existingControls`, with evidence). `mitigate` means the user decided to fix it, so it needs a mitigation. `accepted` and `not-applicable` need a `rationale`.

## Existing control

An item of a threat's `existingControls`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `description` | string | yes | what the control is and why it covers the threat |
| `evidence` | Evidence[] | yes | at least one |

## Mitigation

Mitigations have no `evidence` field.

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | `M<number>` | yes | `M1`, `M2`, ... |
| `title` | string | yes | |
| `threats` | string[] | yes | at least one threat id, normally with status `mitigate` |
| `targets` | string[] | no | affected element, flow or boundary ids. Default `[]` |
| `description` | string | yes | |
| `change` | string | yes | a concrete sketch of the code or IaC change, naming files |
| `priority` | `low` \| `med` \| `high` | yes | |
| `owner` | string | no | |

## Evidence

Every boundary, element, flow, principal, threat and existing control needs at least one entry. Each entry has a `kind`. Never invent evidence: if you cannot back a claim, ask the user and record an `asserted` entry with their reason.

**file**: a line or line range in a repo listed in `scope.repos`. Checked at that repo's snapshot commit.

```yaml
- kind: file
  ref: acme/orders-api/infra/api.ts:48-52     # org/repo/path:line or :start-end
  note: authorizer TTL is set here            # optional
```

**resource**: a real cloud resource identifier in the provider's native form (ARN, Azure resource ID, GCP resource name, any stable id). Not checked beyond being non-empty.

```yaml
- kind: resource
  id: arn:aws:lambda:eu-west-1:123456789012:function:orders
  provider: aws        # optional
  note: deployed function   # optional
```

**verified**: how you confirmed something against the live system. `method`, `description` and `at` (ISO 8601 with offset or `Z`) are required. Other fields are optional: `command`, `account`, `region`, `profile`, `output` (a short redacted excerpt), `attachment` (an existing file under `attachments/`), `resource`.

```yaml
- kind: verified
  method: command
  description: Authorizer result TTL is 300 seconds in the deployed stage
  at: 2026-11-29T10:15:00Z
  command: aws apigateway get-authorizers --rest-api-id abc123
  account: "123456789012"
  region: eu-west-1
  profile: prod-readonly
  output: '"authorizerResultTtlInSeconds": 300'
```

**asserted**: the user said so. `reason` is required. `by` and `at` are optional.

```yaml
- kind: asserted
  reason: Mobile app is built by another team and is out of scope
  by: user
```

## Proposals

After the first draft, change the model only by writing `review/round-NN/proposal.yaml` for the pending round. `NN` is the round number from `await-review`, zero padded (`round-01`). The user accepts or rejects each item on the page and the server applies accepted ones.

```yaml
round: 2
message: Short summary for the user    # optional
items:
  - id: c1                  # unique within the proposal
    kind: change
    reason: Orders function is in the VPC per infra/network.ts:40
    comment: cm-3           # optional: the comment id it answers
    ops:
      - op: add             # add | update | remove
        entity: element     # boundary | element | flow | principal | threat | mitigation
        value:              # the full entity
          id: queue
          name: Orders queue
          kind: store
          c4: container
          boundary: aws-prod
          evidence:
            - kind: file
              ref: acme/orders-api/infra/queue.ts:3-9
      - op: update
        entity: element
        id: orders-fn       # update merges `set` into the entity. `id` itself cannot be changed
        set:
          principal: orders-role
      - op: update
        entity: scope       # scope updates have no id
        set:
          environment: staging
      - op: remove
        entity: flow
        id: f9
  - id: p1
    kind: pushback          # no ops needed (use `ops: []`)
    reason: The IaC contradicts the comment
    comment: cm-4
    ops: []
    message: Orders function is in the VPC. infra/orders.ts:21 sets vpc and subnets, and the deployed config agrees.
    evidence:               # required, at least one
      - kind: file
        ref: acme/orders-api/infra/orders.ts:21
```

Rules:
- Item `id` is required and unique. `kind` is `change` or `pushback`. `reason` is required.
- A `pushback` requires `message` and at least one `evidence` entry. It may carry `ops`: they are applied only if the user overrides the pushback.
- Add ops carry the whole entity and must satisfy the schema above, including evidence. Remove ops are shown as ghosts in the page preview.
- A removed entity must not leave dangling references. Remove or update referrers in the same item.
- `update` merges `set` into the existing entity (replacing the keys it names). Include the whole list when you change a list.
- Ids are immutable: `update` cannot change `id`.
- `scope` supports `update` only.

### Decisions

The server writes `review/round-NN/decisions.json` when the user decides. You read it as `previousDecisions` from `await-review`:

```json
{ "round": 2, "decidedAt": "2026-11-29T12:00:00.000Z",
  "decisions": [ { "item": "c1", "decision": "accept" },
                 { "item": "p1", "decision": "override", "reason": "Deployed with a different config last week" } ] }
```

- `decision` is `accept`, `reject` or `override`. `override` is valid only on a pushback and always carries a reason.
- An accepted change applies its ops. A rejected change applies nothing.
- A pushback is never applied unless overridden. An override applies the pushback's `ops` and appends an `asserted` evidence entry carrying the user's reason to each added or updated entity. Mitigations have no `evidence` field, so an override that touches a mitigation adds no asserted evidence.
