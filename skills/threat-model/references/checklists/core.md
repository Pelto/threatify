# Core threat checklist (cloud-neutral)

> How to sweep a model systematically, plus design-level threats commonly missed in any cloud system.
> Provider-specific items live in aws.md, azure.md, gcp.md. Last reviewed: 2026-11-29.

## How to sweep

**1. STRIDE per element.** Visit every element and flow in the model once and ask only the categories that apply to its kind.

| Model kind | S | T | R | I | D | E |
|---|---|---|---|---|---|---|
| `external` entity | ✓ | | ✓ | | | |
| `process` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `store` | | ✓ | ✓ if it holds logs or audit data | ✓ | ✓ | |
| flow | | ✓ | | ✓ | ✓ | |

S = spoofing, T = tampering, R = repudiation, I = information disclosure, D = denial of service, E = elevation of privilege.
Method: [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html) · categories: [Microsoft STRIDE model](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-threats).

**2. Slow down at boundary crossings.** For every flow that crosses a trust boundary, answer all of these before moving on:
- Who does the receiver believe the caller is, and what proves it (`authn`)? Could a caller on the less-trusted side present that proof?
- Which fields in the payload does the receiver act on without re-validating?
- What moves back across the boundary in responses and errors?
- Is there a second path to the same receiver that skips this crossing?

**3. Interrogate every auth checkpoint** (`authCheckpoint: true`). Read the code and config for each case:
- it **fails** (invalid credential): is the request rejected everywhere, or only on some routes and methods?
- it **errors** (exception, dependency down): deny or allow?
- it **times out**: deny or allow? What does the caller in front of it do?
- its **cache is stale**: how long does a revoked user, role or key keep working, and what is the cache keyed on?
- it is **bypassed**: can anything reach the element behind it without passing through it?

**4. Check existing controls before raising a threat.** Look for the control in code, IaC and deployed config first. If it covers the threat, record the threat as `mitigated`, with the control in `existingControls` and evidence on it. If it covers part of the threat, raise only the remainder and say what is already covered. Don't raise a threat as `open` because you didn't look.

**5. Write the attack against this system.** Name the element, the actor, the step and the consequence. A threat that would read the same in any other model is filler.
- Bad: "An attacker could spoof the Orders API."
- Good: "Orders λ reads the tenant from the `x-tenant-id` header (`handler.ts:31`). API Gateway forwards client headers unchanged, so any signed-in user can send another tenant's id and read that tenant's orders."

**6. Then run the items below** and the checklist for each provider in the model. Skip an item when nothing in the model matches its "Applies to". Set `checklistRef` on any threat an item prompted.

## Authentication & auth checkpoints

### CORE-AUTHN-01 · Auth checkpoint fails open
- **Applies to:** every `authCheckpoint` element, and each process that calls one (authorizer, policy engine, token introspection, session store).
- **Threat:** The attacker makes the check error or time out (malformed token, oversized header, flooding the identity provider) and the request is let through as if it had passed. · STRIDE: S, E
- **Check:** Read the checkpoint's catch/timeout paths and the caller's handling of a non-answer. Look for `catch` blocks that return allow, default-allow policy results, and gateway settings that pass traffic when the authorizer is unreachable.
- **Mitigated when:** Every error, timeout and unparseable response path denies, and a test or config line shows it.
- **Ref:** [OWASP Top 10:2025 A10 Mishandling of Exceptional Conditions](https://top10.owasp.org/2025/A10_2025-Mishandling_of_Exceptional_Conditions/)

### CORE-AUTHN-02 · Client-supplied identity headers trusted
- **Applies to:** processes behind a gateway, proxy or mesh that read identity or context from headers (`x-user-id`, `x-tenant-id`, `x-forwarded-for`, `x-authenticated-*`).
- **Threat:** The attacker sends the header themselves. The edge doesn't strip it, or the service is reachable without the edge, so the service acts on an identity the attacker chose. · STRIDE: S, E
- **Check:** Find where each such header is set and where it is read. Confirm the edge overwrites or removes the client's copy on every route, and that the service cannot be reached another way (see CORE-NET-02).
- **Mitigated when:** The edge strips and re-sets the headers, and the service authenticates the edge (mTLS, signed assertion, network-enforced single path) or validates the original token itself.
- **Ref:** [OWASP Identity Propagation Patterns Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Identity_Propagation_Patterns_Cheat_Sheet.html)

### CORE-AUTHN-03 · Token accepted from the wrong issuer, audience or environment
- **Applies to:** every process that validates JWTs or other bearer tokens; flows with `authn: jwt`.
- **Threat:** The attacker presents a validly signed token minted for a different app, a different environment (staging) or a different token type (ID token used as access token), and the service accepts it. · STRIDE: S, E
- **Check:** Read the validation code: are `iss`, `aud`, `exp`, token type and allowed algorithms pinned to this service and environment? Is the key set fetched from a fixed URL, not one taken from the token? Do staging and prod share an identity provider tenant or signing keys?
- **Mitigated when:** Issuer, audience and algorithm are checked against fixed per-environment values, and each environment has its own issuer or audience.
- **Ref:** [RFC 8725 JSON Web Token Best Current Practices](https://datatracker.ietf.org/doc/html/rfc8725)

### CORE-AUTHN-04 · Cached auth decision outlives or over-covers its grant
- **Applies to:** `authCheckpoint` elements with a decision, token or permission cache (`notable` cache TTL); CDN or API caches in front of authenticated routes.
- **Threat:** A revoked user, rotated key or downgraded role keeps working until the cache expires. Or the cache key is too coarse (token only, not route or tenant), so a decision made for one resource is reused for another. · STRIDE: E, I
- **Check:** Find the TTL and the cache key. Ask what the allow decision covered when it was cached and what it is reused for. Check whether authenticated responses can be cached and served to other users.
- **Mitigated when:** The cache key includes everything the decision depends on, the TTL matches the stated revocation tolerance, and authenticated responses are marked uncacheable or keyed per user.
- **Ref:** [OWASP Authorization Policy and Data Distribution Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Policy_And_Data_Distribution_Cheat_Sheet.html)

### CORE-AUTHN-05 · Second entry path skips the checkpoint
- **Applies to:** any process with more than one inbound flow: old API versions, WebSocket or GraphQL endpoints, health/debug/metrics routes, direct function URLs, internal ports, queue triggers.
- **Threat:** The attacker uses the entry point that the checkpoint was never attached to and reaches the same handler unauthenticated. · STRIDE: S, E
- **Check:** List every route, trigger and listener of each process from IaC and code. Compare against the routes the checkpoint actually guards. Look for per-route auth overrides and "public" exceptions.
- **Mitigated when:** Auth is the default for all routes, exceptions are an explicit short list, and unused entry points are removed.
- **Ref:** [OWASP API9:2023 Improper Inventory Management](https://api-security.owasp.org/editions/2023/en/0xa9-improper-inventory-management/)

## Authorization

### CORE-AUTHZ-01 · Object-level authorization missing in the service (BOLA/IDOR)
- **Applies to:** processes that load a record by an id taken from the path, query, body or message; the stores they read.
- **Threat:** The edge confirms the caller is signed in, and the service fetches whatever id it is given. The attacker changes the id and reads or modifies another user's or tenant's object. · STRIDE: I, T, E
- **Check:** For each handler that takes an id, find the line that ties the object to the caller (owner or tenant in the query predicate, or a check after load). Include list, export, bulk and nested-resource endpoints.
- **Mitigated when:** Every data access is scoped by the authenticated caller's identity in the query itself, or a shared access layer enforces it.
- **Ref:** [OWASP API1:2023 Broken Object Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/)

### CORE-AUTHZ-02 · Privileged functions guarded only by the UI or the route name
- **Applies to:** admin, support and internal endpoints served by the same process or gateway as user endpoints.
- **Threat:** An ordinary user calls an admin operation directly (another method on the same path, `/admin/*`, a hidden GraphQL mutation), and the service checks only that the caller is authenticated. · STRIDE: E
- **Check:** For each privileged operation, find the role or permission check in the service, not in the frontend. Check that the role claim comes from a validated token and that the user can't set it (profile update, sign-up attributes).
- **Mitigated when:** Deny-by-default role checks sit in the service on every privileged operation, and role attributes are writable only by an admin path.
- **Ref:** [OWASP API5:2023 Broken Function Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa5-broken-function-level-authorization/)

### CORE-AUTHZ-03 · Service acts as a confused deputy
- **Applies to:** processes whose `principal` has broader permissions than any single caller should have, and that take a resource name, key, URL or query from the request.
- **Threat:** The attacker has the service use its own permissions on a resource the attacker names: another tenant's object key, an arbitrary table, an internal API. The store sees a legitimate call from the service. · STRIDE: E, I, T
- **Check:** Compare the principal's `permissions` with what one request needs. Trace caller-controlled values into resource identifiers (bucket/key, table, queue, role, path).
- **Mitigated when:** Resource names are derived server-side from the caller's identity, or the service uses per-caller scoped credentials (token exchange, session-scoped policy).
- **Ref:** [CWE-441 Unintended Proxy or Intermediary ('Confused Deputy')](https://cwe.mitre.org/data/definitions/441.html)

### CORE-AUTHZ-04 · Internal callers trusted because they are internal
- **Applies to:** flows between processes inside the same `network`, `cluster` or `account` boundary with `authn: none`, or with one shared credential for all callers.
- **Threat:** After compromising one internal workload (or via SSRF), the attacker calls other internal services directly. They accept any caller on the network and perform user-level actions without a user context. · STRIDE: S, E
- **Check:** For each internal flow, find what the receiver verifies about the calling service and about the end user it acts for. Look for internal APIs that take a user id as a plain parameter.
- **Mitigated when:** Services authenticate each other per workload identity, the receiver authorizes per caller, and end-user context travels in a verifiable form.
- **Ref:** [OWASP Microservices Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Microservices_Security_Cheat_Sheet.html)

## Tenant isolation

### CORE-TENANT-01 · Tenant taken from the request, not from the credential
- **Applies to:** multi-tenant processes and the shared `store` elements behind them.
- **Threat:** The tenant id is read from a path segment, header, body field or subdomain that the caller controls. The attacker supplies another tenant's id and the queries run in that tenant's scope. · STRIDE: I, T, E
- **Check:** Trace where the tenant id used in queries comes from. Check every query, including joins, aggregates and admin reports, for a tenant predicate. Look for store-level enforcement (row-level security, per-tenant keys or schemas).
- **Mitigated when:** Tenant is derived only from the validated credential and enforced below the handler (data layer or the store itself), with a test that crosses tenants.
- **Ref:** [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)

### CORE-TENANT-02 · Tenant context lost in shared side channels
- **Applies to:** shared caches, search indexes, object storage prefixes, queues, background jobs, exports and logs in a multi-tenant system.
- **Threat:** The main database is scoped per tenant, and the side path is not. A cache key without the tenant, a shared search index or a job that runs without tenant context returns or writes another tenant's data. · STRIDE: I, T
- **Check:** For each shared store and async flow, find how the tenant is carried and enforced: cache key format, index filter, object key prefix plus policy, tenant field in the message and its validation in the consumer.
- **Mitigated when:** Every key, index query and message carries the tenant, and the consumer or store enforces it instead of trusting the producer.
- **Ref:** [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)

## Events, queues & webhooks

### CORE-EVENT-01 · Consumer trusts message content and producer
- **Applies to:** flows through queues, topics, event buses and streams; the consuming processes.
- **Threat:** Anyone who can publish (another service, another account, a compromised producer, a user whose input is copied into the event) injects a message. The consumer acts on its `userId`, `tenantId`, `role` or `amount` fields as already authorized. · STRIDE: S, T, E
- **Check:** Find who is allowed to publish to each channel (resource policy, topic ACL). In the consumer, find which fields drive privileged actions and whether they are re-validated or re-authorized against a source of truth.
- **Mitigated when:** Publish rights are limited to named producers, and the consumer validates schema and re-checks authorization for the action instead of trusting fields.
- **Ref:** [OWASP API10:2023 Unsafe Consumption of APIs](https://api-security.owasp.org/editions/2023/en/0xaa-unsafe-consumption-of-apis/)

### CORE-EVENT-02 · Inbound webhook not authenticated
- **Applies to:** public endpoints that receive callbacks from an `external` SaaS (payments, identity, source control, messaging).
- **Threat:** The attacker posts a forged event ("payment succeeded", "user verified") straight to the webhook URL, and the system updates state from it. · STRIDE: S, T
- **Check:** Find the signature verification: is it computed over the raw body, compared in constant time, done before any processing, and enforced on every route? Check where the signing secret lives and whether an unsigned request is rejected or merely logged.
- **Mitigated when:** Signature verification with a per-integration secret is mandatory, or the handler treats the event only as a hint and fetches the real state from the provider's API.
- **Ref:** [OWASP Webhook Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html)

### CORE-EVENT-03 · Replay and duplicate delivery change state twice
- **Applies to:** webhook receivers, queue consumers and any non-idempotent API that retries can hit.
- **Threat:** The attacker captures a valid signed event or request and sends it again (or simply triggers at-least-once redelivery), and the credit, refund, shipment or grant happens again. · STRIDE: T, R
- **Check:** Look for a timestamp tolerance on signed events, a stored event or idempotency key checked before the side effect, and whether the check and the side effect are atomic. Check handling of out-of-order events.
- **Mitigated when:** Signed timestamps are enforced with a short window, and a unique event id is recorded atomically with the state change.
- **Ref:** [Standard Webhooks](https://www.standardwebhooks.com/)

## Network & egress

### CORE-NET-01 · SSRF to the metadata endpoint or internal services
- **Applies to:** processes that fetch a URL or host that users influence: webhooks to customer URLs, importers, image/PDF renderers, link previews, SSO metadata fetchers.
- **Threat:** The attacker supplies a URL that resolves to the instance metadata service or an internal API. The service fetches it from inside the boundary and returns or leaks the response, including the workload's cloud credentials. · STRIDE: I, E
- **Check:** Find every outbound request whose target is derived from input. Check for an allowlist, resolution-time IP checks (private, link-local, loopback), redirect handling, DNS rebinding protection, and whether the metadata endpoint is reachable from that workload.
- **Mitigated when:** Destinations are allowlisted or fetched through an egress proxy that blocks internal ranges, redirects are re-validated, and the metadata service requires a session token or is blocked.
- **Ref:** [OWASP Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

### CORE-NET-02 · Origin reachable without passing the edge
- **Applies to:** processes that rely on a CDN, WAF, API gateway or proxy in front of them for auth, rate limiting or filtering.
- **Threat:** The attacker finds the origin's own address (load balancer hostname, function URL, public IP, default service domain) and calls it directly. WAF, rate limits and edge auth never run. · STRIDE: S, E, D
- **Check:** For each protected process, list every address it answers on and who can reach each one. Check network rules and whether the origin verifies that requests came from the edge.
- **Mitigated when:** The origin accepts traffic only from the edge (private networking, source restriction, or a verified edge-to-origin credential), and default public endpoints are disabled.
- **Ref:** [OWASP Secure Cloud Architecture Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secure_Cloud_Architecture_Cheat_Sheet.html)

### CORE-NET-03 · Unrestricted egress gives an exfiltration and C2 path
- **Applies to:** processes that handle `pii`, `secret` or `payment` data; build runners; anything that executes third-party code.
- **Threat:** After code execution (a malicious dependency, injection, SSRF), the attacker sends data or stolen credentials to a host they control, or to their own account at the same cloud or SaaS provider, over an allowed outbound path. · STRIDE: I
- **Check:** For each sensitive process, find what it can reach outbound: routes, NAT, firewall or security rules, DNS, proxy allowlists. Check whether private endpoints to provider services restrict *which* account or tenant can be reached.
- **Mitigated when:** Egress is denied by default with a destination allowlist, and provider-service access is limited to the organization's own resources.
- **Ref:** [MITRE ATT&CK TA0010 Exfiltration](https://attack.mitre.org/tactics/TA0010/)

## Data stores & data handling

### CORE-DATA-01 · Signed URLs and share links act as bearer credentials
- **Applies to:** flows where a process hands a client a pre-signed or tokenised URL for upload, download or sharing; the object `store` behind it.
- **Threat:** The link leaks (logs, referrer, chat, browser history) or is issued for an object the caller doesn't own, and anyone holding it reads or overwrites the object until it expires. Upload links let the attacker choose key, size or content type. · STRIDE: I, T
- **Check:** Find where links are generated: is ownership checked first, what are the expiry, the method, and the constraints on key, size and content type? Check whether the links end up in logs or analytics.
- **Mitigated when:** Links are issued only after an object-level authorization check, expire in minutes, pin the exact key and method, and uploads land in a quarantined location.
- **Ref:** [OWASP Secure Cloud Architecture Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secure_Cloud_Architecture_Cheat_Sheet.html)

### CORE-DATA-02 · Copies of the data are less protected than the primary
- **Applies to:** backups, snapshots, replicas, exports, analytics/warehouse copies, search indexes, dead-letter queues and test fixtures derived from a `store` with sensitive data.
- **Threat:** The attacker skips the hardened primary and reads the same data from a copy with wider access: a snapshot shared across accounts, an export bucket, a warehouse open to all staff, a dead-letter queue holding full payloads. · STRIDE: I
- **Check:** For each sensitive store, list where its data is copied to. Add missing copies to the model. Compare access, encryption and retention on each copy with the primary.
- **Mitigated when:** Every copy is in the model with access at least as tight as the primary, or the sensitive fields are removed or tokenised before copying.
- **Ref:** [OWASP Database Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Database_Security_Cheat_Sheet.html)

## Secrets & keys

### CORE-SECRETS-01 · Secrets leak through logs, environment, state and build artifacts
- **Applies to:** every process holding a credential; CI/CD; log stores; IaC state; container images and deployment packages.
- **Threat:** The attacker gains a low-privilege read somewhere unguarded (log viewer, function configuration, IaC state file, image layer, CI job output, crash dump) and finds a live secret that opens a better-guarded system. · STRIDE: I, E
- **Check:** Trace each secret from where it is created to where it is used. Look for plaintext in environment variables, IaC variables and state, build args, request/response logging, and error reports. Check who can read each of those places.
- **Mitigated when:** Secrets are fetched at runtime from a secret manager by the workload identity, never written to state or logs (redaction in place), and can be rotated without a deploy.
- **Ref:** [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)

### CORE-SECRETS-02 · Encryption that the attacker's path decrypts anyway
- **Applies to:** `store` elements marked encrypted, and the `principal`s that can use their keys.
- **Threat:** The data is encrypted at rest, and the same role that can read the store can also use the key (or decryption is transparent). An attacker with that role, or with a stolen app credential, reads plaintext. Encryption is listed as a control and stops nothing on this path. · STRIDE: I
- **Check:** For each encrypted store, compare who can read the data with who can use the key. Check whether key use is scoped (per tenant, per context) and logged. Ask which specific attacker the encryption stops.
- **Mitigated when:** Key use is granted separately and more narrowly than data access, or sensitive fields are encrypted in the application with keys the data-plane role cannot use.
- **Ref:** [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)

## Logging & audit

### CORE-LOG-01 · No audit trail for security-relevant actions
- **Applies to:** processes that change permissions, credentials, configuration, money or ownership; admin and support tools; `external` actors whose actions may be disputed.
- **Threat:** A user or insider performs a sensitive action (role grant, data export, refund, key creation) and later denies it, or an attacker does it and nobody can tell who, when or from where. · STRIDE: R
- **Check:** For each sensitive action, find the log line: does it record the authenticated actor (not a shared service identity), the target, the result and the source? Check control-plane and data-access logging for the stores involved, and that denied attempts are logged too.
- **Mitigated when:** Each such action writes an attributable event to a central log, and someone is alerted on the high-risk ones.
- **Ref:** [OWASP Top 10:2025 A09 Security Logging and Alerting Failures](https://top10.owasp.org/2025/A09_2025-Security_Logging_and_Alerting_Failures/)

### CORE-LOG-02 · The audited principal can alter or silence its own logs
- **Applies to:** log and audit `store` elements; the `principal`s that write to them and the admins who manage them.
- **Threat:** After compromising a workload or admin role, the attacker deletes log streams, shortens retention, disables the trail or floods it, and the intrusion leaves no usable record. · STRIDE: R, T
- **Check:** Compare each principal's `permissions` on the log store: append only, or also delete, update and configure? Check whether logs are copied out of the account or boundary they describe, and whether disabling logging raises an alert.
- **Mitigated when:** Writers can only append, logs are shipped to a separate boundary with immutability or retention lock, and changes to logging configuration alert.
- **Ref:** [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)

## CI/CD & deploy path

### CORE-CICD-01 · Pipeline definition can be changed by those who shouldn't deploy
- **Applies to:** the source repo → CI → cloud deploy flow. Add it to the model if it's missing, as a path into the prod boundary.
- **Threat:** The attacker (any contributor, a compromised developer account, a fork pull request) edits the workflow file, a build script or a file the pipeline executes. The pipeline runs it with deploy credentials. · STRIDE: T, E
- **Check:** Find who can push to branches that trigger deploys, and whether required review, branch protection and code owners cover pipeline files and build scripts. Check which triggers expose secrets to unreviewed code.
- **Mitigated when:** Protected branches with required review cover pipeline definitions, deploy jobs run only from protected refs or gated environments, and unreviewed code gets no secrets.
- **Ref:** [OWASP CICD-SEC-4 Poisoned Pipeline Execution](https://owasp.github.io/www-project-top-10-ci-cd-security-risks/CICD-SEC-04-Poisoned-Pipeline-Execution)

### CORE-CICD-02 · Federated deploy trust scoped too widely
- **Applies to:** the deploy `principal` and its `trust` (OIDC or workload identity federation from the CI provider).
- **Threat:** The trust condition matches more than the intended pipeline (any repo in the org, any branch, a wildcard subject, a missing audience check). The attacker runs a workflow in a repo or branch they control and assumes the prod deploy role. · STRIDE: S, E
- **Check:** Read the trust policy's conditions on issuer, audience and subject. Work out exactly which repos, branches, environments and workflows satisfy them. Check who can create a matching branch, tag or environment.
- **Mitigated when:** The subject is pinned to one repo and a protected branch or environment, the audience is checked, and prod and non-prod use different roles.
- **Ref:** [OWASP Workload Identity Federation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Workload_Identity_Federation_Cheat_Sheet.html)

### CORE-CICD-03 · Long-lived, over-privileged deploy credentials
- **Applies to:** static cloud keys, service account keys and tokens stored as CI secrets; the deploy `principal`'s `permissions`.
- **Threat:** The attacker steals a static deploy key from CI secrets, a runner, a log or a developer laptop and uses it from anywhere, for as long as it lives, with whatever the deploy role can do. That is often admin, including creating new identities. · STRIDE: E, S
- **Check:** List the credentials CI holds and their age. Summarise the deploy principal's permissions: can it change IAM, read data stores, or deploy outside this system? Check whether one credential serves all environments.
- **Mitigated when:** CI uses short-lived federated credentials, and the deploy role is scoped to this system's resources with a limit on what identities it can create or change.
- **Ref:** [OWASP CICD-SEC-6 Insufficient Credential Hygiene](https://owasp.github.io/www-project-top-10-ci-cd-security-risks/CICD-SEC-06-Insufficient-Credential-Hygiene)

### CORE-CICD-04 · What runs in prod is not provably what was reviewed and built
- **Applies to:** artifact stores (container registry, package bucket, function code storage) between build and deploy; the deploy flow.
- **Threat:** The attacker with write access to the registry or artifact bucket replaces an image or package, or moves a mutable tag (`latest`, `prod`). The next deploy or scale-out runs the attacker's code without any change in the source repo. · STRIDE: T, E
- **Check:** Find who can write to the artifact store, whether tags are immutable, and whether deploys reference a digest. Look for signature or provenance verification at deploy or admission.
- **Mitigated when:** Only the pipeline can write artifacts, tags are immutable or deploys pin digests, and signatures or provenance are verified before running.
- **Ref:** [SLSA Threats & mitigations](https://slsa.dev/spec/v1.2/threats)

## Supply chain & third parties

### CORE-SUPPLY-01 · Dependency executes attacker code at build or run time
- **Applies to:** every process (its package manifests) and the build runners that install them.
- **Threat:** The attacker publishes a malicious version of a direct or transitive dependency, or a public package with the name of an internal one. It runs install scripts in CI with deploy secrets, or runs in prod with the workload's `principal`. · STRIDE: T, E, I
- **Check:** Look for committed lockfiles with integrity hashes, install commands that honor them, registry scoping for internal package names, install-script policy, and what secrets and network the install step can reach.
- **Mitigated when:** Installs are lockfile-exact from scoped registries, new versions are delayed or reviewed, and the install step runs without deploy credentials.
- **Ref:** [OWASP Top 10:2025 A03 Software Supply Chain Failures](https://top10.owasp.org/2025/A03_2025-Software_Supply_Chain_Failures/)

### CORE-SUPPLY-02 · Unpinned base images, CI actions and build plugins
- **Applies to:** Dockerfiles, CI workflow files, IaC modules and providers pulled by tag or branch.
- **Threat:** The attacker takes over an upstream action, image or module and moves the tag the pipeline uses. The next build runs it inside CI with the pipeline's secrets, or ships it in the image. · STRIDE: T, E
- **Check:** Find every `uses:`, `FROM`, module `source` and plugin reference. Flag tags and branches (`@v3`, `:latest`, `ref=main`) and third-party publishers. Check the token permissions those steps receive.
- **Mitigated when:** External actions, images and modules are pinned by commit SHA or digest (or mirrored internally), and job tokens are least-privilege.
- **Ref:** [GitHub Actions secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)

### CORE-SUPPLY-03 · Third-party SaaS integration holds a broad standing token
- **Applies to:** `external` SaaS elements (monitoring, CI, support desk, analytics, chat-ops, AI assistants) with credentials into the system; `saas` boundaries.
- **Threat:** The vendor is breached, or a vendor-side user abuses the integration, and its stored token or cross-account role is used to read data or change resources. The integration was granted far more than it uses. · STRIDE: E, I
- **Check:** List every integration and what it holds: OAuth scopes, API keys, roles it can assume, webhooks it receives. Compare granted access with what it needs. Check expiry, rotation, and whether its activity is logged and attributable.
- **Mitigated when:** Each integration has a dedicated, minimally scoped, revocable credential, any cross-account trust is bound to the vendor's specific tenant, and its use is logged.
- **Ref:** [OWASP CICD-SEC-8 Ungoverned Usage of 3rd Party Services](https://owasp.github.io/www-project-top-10-ci-cd-security-risks/CICD-SEC-08-Ungoverned-Usage-of-3rd-Party-Services)

## Operations & environments

### CORE-OPS-01 · Admin, backoffice and support paths are the soft way in
- **Applies to:** admin panels, support tools, "log in as user" features, internal dashboards, database consoles, bastions and break-glass roles. Add them to the model if they're missing.
- **Threat:** The attacker phishes a support agent or finds the admin tool on a guessable hostname. It has weaker auth than the product, sits outside the main checkpoint, and can read or change any customer's data, often with no per-action record. · STRIDE: E, I, R
- **Check:** Ask how staff reach production data and trace each path: its auth (SSO, MFA), network exposure, what its principal can do, and whether impersonation is scoped, time-limited and logged as the staff member.
- **Mitigated when:** Admin paths require SSO with phishing-resistant MFA, are not internet-exposed without it, use least-privilege roles, and log every action under the human's identity.
- **Ref:** [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)

### CORE-OPS-02 · Dev or staging shares identity, data or network with prod
- **Applies to:** `account`, `network` and identity-provider boundaries; principals trusted across environments; non-prod copies of prod stores.
- **Threat:** The attacker compromises the weakly protected staging environment and pivots: a role prod trusts, the same identity provider tenant or signing keys, a shared secret, a network peering, or a staging database restored from prod. · STRIDE: E, I
- **Check:** Look for anything that spans environments: principal `trust` entries, shared identity tenants and client ids, reused secrets, peering and shared pipelines or runners, and prod data in non-prod stores.
- **Mitigated when:** Environments sit in separate accounts with no trust from prod toward non-prod, separate issuers or audiences and secrets, and non-prod data is synthetic or masked.
- **Ref:** [OWASP API9:2023 Improper Inventory Management](https://api-security.owasp.org/editions/2023/en/0xa9-improper-inventory-management/)

## Availability & cost

### CORE-DOS-01 · Denial of wallet on pay-per-use resources
- **Applies to:** public or low-trust flows into auto-scaling or metered resources: functions, managed APIs, queues, storage, egress, LLM calls, SMS/email senders.
- **Threat:** The attacker doesn't take the service down. They drive cheap requests that scale up billed resources (invocations, large uploads, expensive queries, paid third-party calls, SMS to premium numbers) until the bill or a quota hurts. · STRIDE: D
- **Check:** For each public flow, find what one request can cost and what bounds it: auth before work, rate and quota limits per caller, payload and page-size caps, concurrency ceilings, budget alarms. Check for recursive triggers (a function writing to its own event source).
- **Mitigated when:** Per-caller limits and size caps are enforced before the expensive step, scaling has a ceiling, and a budget alert reaches someone who can act.
- **Ref:** [OWASP API4:2023 Unrestricted Resource Consumption](https://api-security.owasp.org/editions/2023/en/0xa4-unrestricted-resource-consumption/)

### CORE-DOS-02 · One caller exhausts a shared limit for everyone
- **Applies to:** resources with a shared ceiling: account-wide concurrency, database connection pools, queue consumers, third-party API quotas, the auth checkpoint's own dependencies.
- **Threat:** One tenant, or an unauthenticated endpoint, consumes the shared pool or quota and starves every other tenant and function. Poison messages that retry forever do the same to a queue. · STRIDE: D
- **Check:** Identify each shared limit and which flows draw on it. Look for per-tenant or per-route reservations, timeouts, retry caps with backoff, and dead-letter handling. Check what happens to auth when the limit is hit (see CORE-AUTHN-01).
- **Mitigated when:** Critical paths have reserved capacity, limits are applied per tenant, and retries are bounded with a dead-letter path.
- **Ref:** [OWASP Denial of Service Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html)

## AI components

### CORE-AI-01 · LLM or agent acts on untrusted content with real permissions
- **Applies to:** processes that pass user input, documents, web pages, tickets or emails to a model that can call tools, query stores or produce output other components act on.
- **Threat:** The attacker plants instructions in content the model reads. The model uses its tools and the process's `principal` to read other users' data, call internal APIs or send data out, and no code path was "exploited". · STRIDE: E, I, T
- **Check:** Treat the model as a process whose output the attacker controls. List the tools and credentials it has, whose authority tool calls run under, where its output flows unvalidated, and what outbound channels it has.
- **Mitigated when:** Tool calls run with the end user's permissions and are authorized outside the model, sensitive actions need confirmation, and untrusted content cannot reach both private data and an outbound channel in one context.
- **Ref:** [OWASP LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
