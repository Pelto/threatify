# GCP threat checklist

> Short and curated: design-level threats commonly missed in Google Cloud systems. Not a compliance benchmark.
> Use with core.md. Last reviewed: 2026-11-29.

## Identity & IAM

### GCP-IAM-01 · Service-account impersonation chain
- **Applies to:** Every service-account principal; fill its `trust` with who can mint tokens for it or run as it.
- **Threat:** A low-privileged principal holding `roles/iam.serviceAccountTokenCreator` or `serviceAccountUser` on a stronger SA (or on the project, which covers every SA in it) hops SA to SA until it reaches data or admin rights. · STRIDE: E, S
- **Check:** `google_service_account_iam_*` and project/folder-level `google_project_iam_*` bindings for `serviceAccountTokenCreator`, `serviceAccountUser`, `workloadIdentityUser`, `serviceAccountOpenIdTokenCreator`. Follow chains more than one hop. · Verify (read-only): `gcloud iam service-accounts get-iam-policy SA_EMAIL` and `gcloud asset search-all-iam-policies --scope=projects/PROJECT_ID --query='policy:(roles/iam.serviceAccountTokenCreator OR roles/iam.serviceAccountUser)'`
- **Mitigated when:** These roles are bound on individual SAs only, never on a project/folder/org, and each binding names the specific caller that needs it.
- **Ref:** [Service account impersonation](https://docs.cloud.google.com/iam/docs/service-account-impersonation)

### GCP-IAM-02 · `actAs` through a deploy permission
- **Applies to:** Principals that can deploy or update compute: Cloud Run services/jobs/functions, Cloud Build builds, Scheduler/Tasks/Workflows/Eventarc, Compute Engine, Dataflow, Composer.
- **Threat:** A developer or pipeline with `run.services.update` (or equivalent) plus `iam.serviceAccounts.actAs` on a privileged SA deploys its own code as that SA and takes its permissions without ever calling the impersonation API. · STRIDE: E
- **Check:** Who has `roles/run.admin`/`run.developer`, `cloudfunctions.developer`, `cloudbuild.builds.editor`, `cloudscheduler.admin` together with `serviceAccountUser`; whether that SA User grant is on the project. · Verify (read-only): `gcloud asset analyze-iam-policy --organization=ORG_ID --full-resource-name=//iam.googleapis.com/projects/PROJECT_ID/serviceAccounts/SA_EMAIL --permissions=iam.serviceAccounts.actAs`
- **Mitigated when:** `actAs` on each runtime SA is held only by the deploy pipeline's identity, and humans deploy only through that pipeline.
- **Ref:** [Roles for service account authentication](https://docs.cloud.google.com/iam/docs/service-account-permissions)

### GCP-IAM-03 · Default compute service account as shared identity
- **Applies to:** Cloud Run services/functions, Cloud Build, Compute Engine and GKE nodes with no explicit SA; their `principal`.
- **Threat:** Unrelated workloads all run as `PROJECT_NUMBER-compute@developer.gserviceaccount.com`. Compromise of any one gives the attacker every permission the others needed, and project Editor in organizations created before May 2024 or with the baseline constraint relaxed. · STRIDE: E, I
- **Check:** Missing `service_account` on `google_cloud_run_v2_service`, `google_cloudfunctions2_function`, `google_compute_instance`, node pools, build triggers; roles bound to the default SA. · Verify (read-only): `gcloud run services describe SERVICE --region=REGION --format='value(spec.template.spec.serviceAccountName)'` and `gcloud projects get-iam-policy PROJECT_ID --flatten='bindings[].members' --filter='bindings.members:compute@developer.gserviceaccount.com' --format='value(bindings.role)'`
- **Mitigated when:** Each workload has its own SA with only the roles it uses, and the default SA holds no roles or is disabled.
- **Ref:** [Service identity for Cloud Run](https://docs.cloud.google.com/run/docs/securing/service-identity)

### GCP-IAM-04 · User-managed service-account keys
- **Applies to:** Flows authenticated with an SA key from outside Google Cloud (CI, on-prem, SaaS, developer laptops); the store or secret that holds the key.
- **Threat:** The key is a non-expiring bearer credential copied into CI variables, repos or laptops. Whoever reads one copy acts as the SA from anywhere, and usage can't be tied to a person. · STRIDE: S, R, E
- **Check:** `google_service_account_key` resources (the private key also lands in Terraform state), `GOOGLE_APPLICATION_CREDENTIALS` pointing at JSON files, key JSON in Secret Manager or CI variables. · Verify (read-only): `gcloud iam service-accounts keys list --iam-account=SA_EMAIL --managed-by=user`
- **Mitigated when:** Callers use attached identities or workload identity federation, and `constraints/iam.managed.disableServiceAccountKeyCreation` is enforced, with any exception scoped to a named project.
- **Ref:** [Best practices for managing service account keys](https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys)

### GCP-IAM-05 · Workload identity federation without a tight condition
- **Applies to:** Workload identity pools and providers (GitHub Actions, GitLab, other OIDC), the flow from CI into the project, and the SAs they reach.
- **Threat:** GitHub issues tokens for every organization from one issuer. A provider with no or a loose attribute condition, or a `principalSet://…/*` or `attribute.repository_owner` binding, lets any repo, fork PR workflow or branch obtain the deploy SA. · STRIDE: S, E
- **Check:** `attribute_condition` on `google_iam_workload_identity_pool_provider` (owner and repository, ideally numeric `repository_owner_id`/`repository_id`, plus `ref` or environment); the member string in each `workloadIdentityUser` or direct resource binding. · Verify (read-only): `gcloud iam workload-identity-pools providers describe PROVIDER --workload-identity-pool=POOL --location=global --format='yaml(attributeCondition,attributeMapping)'`
- **Mitigated when:** The condition pins organization and repository by id, and the binding is per repository and branch/environment, not pool-wide.
- **Ref:** [Configure Workload Identity Federation with deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)

### GCP-IAM-06 · Roles that quietly allow self-escalation
- **Applies to:** Principals with custom roles or "non-admin" predefined roles, especially CI and automation SAs.
- **Threat:** A principal with any `*.setIamPolicy`, `iam.roles.update`, `iam.serviceAccountKeys.create`, `cloudbuild.builds.create`, `deploymentmanager.deployments.create` or `cloudfunctions.functions.update`-style permission grants itself more, or runs code as a stronger SA. Roles such as `iam.securityAdmin` and `resourcemanager.projectIamAdmin` are Owner in practice. · STRIDE: E
- **Check:** Permission lists of `google_project_iam_custom_role`; bindings of IAM-admin roles without an IAM condition limiting which roles can be granted. · Verify (read-only): `gcloud iam roles describe ROLE_ID --project=PROJECT_ID` and `gcloud asset analyze-iam-policy --organization=ORG_ID --full-resource-name=//cloudresourcemanager.googleapis.com/projects/PROJECT_ID --permissions=resourcemanager.projects.setIamPolicy`
- **Mitigated when:** Policy-changing permissions are held only by the IaC pipeline and break-glass admins, and delegated grants carry a condition restricting the grantable roles.
- **Ref:** [Privilege escalation in Google Cloud, part 1 (Rhino Security Labs)](https://rhinosecuritylabs.com/gcp/privilege-escalation-google-cloud-platform-part-1/)

### GCP-IAM-07 · Google APIs service agent with Editor
- **Applies to:** Projects created before April 2026 or using Deployment Manager / managed instance groups; principals that can create deployments.
- **Threat:** `PROJECT_NUMBER@cloudservices.gserviceaccount.com` holds project Editor. Anyone who can create a Deployment Manager deployment makes that agent create or change resources on their behalf, bypassing their own narrower roles. · STRIDE: E
- **Check:** `google_deployment_manager_deployment` use; who holds `roles/deploymentmanager.editor`; whether the agent's Editor binding is still present. · Verify (read-only): `gcloud projects get-iam-policy PROJECT_ID --flatten='bindings[].members' --filter='bindings.members:cloudservices.gserviceaccount.com' --format='value(bindings.role)'`
- **Mitigated when:** The agent's Editor grant is replaced with what it uses, or Deployment Manager is disabled and nobody outside the pipeline can create deployments.
- **Ref:** [Types of service accounts](https://docs.cloud.google.com/iam/docs/service-account-types)

### GCP-IAM-08 · Domain-wide delegation turns an SA into every Workspace user
- **Applies to:** SAs used to call Workspace APIs (Gmail, Drive, Calendar, Directory) and everything that can impersonate them or holds their key.
- **Threat:** An SA with domain-wide delegation can act as any user in the Workspace domain for its granted scopes. A GCP-side compromise of that SA (GCP-IAM-01, GCP-IAM-04) becomes mailbox and Drive access for the whole company. · STRIDE: S, I, E
- **Check:** Code that sets a `subject`/`sub` when building credentials; the SA's OAuth client id; who can impersonate it. The delegation itself lives in the Workspace Admin console, not in IaC, so ask the owner. · Verify (read-only): `gcloud iam service-accounts describe SA_EMAIL --format='value(oauth2ClientId)'` and `gcloud iam service-accounts get-iam-policy SA_EMAIL`
- **Mitigated when:** The delegated SA sits in its own project, has no keys, narrow read-only scopes, and a single named workload can use it.
- **Ref:** [Control API access with domain-wide delegation](https://support.google.com/a/answer/162106)

## Edge & API authentication

### GCP-EDGE-01 · Cloud Run reachable around the load balancer
- **Applies to:** Cloud Run services/functions fronted by an external Application Load Balancer, Cloud Armor, IAP or API Gateway; the internet → service flow.
- **Threat:** With ingress `all`, an attacker calls the `*.run.app` URL directly and skips WAF rules, rate limits, IAP and gateway JWT checks that only exist on the front door. · STRIDE: S, T, D
- **Check:** `ingress` on `google_cloud_run_v2_service` (`INGRESS_TRAFFIC_ALL`), `default_uri_disabled`, and who has `run.invoker`. Note that Pub/Sub, Eventarc, Scheduler, Tasks and Workflows need the default URL. · Verify (read-only): `gcloud run services describe SERVICE --region=REGION --format='yaml(metadata.annotations)'` (look at `run.googleapis.com/ingress` and `run.googleapis.com/default-url-disabled`)
- **Mitigated when:** Ingress is `internal-and-cloud-load-balancing` (or the default URL is disabled), or the service itself authenticates every request.
- **Ref:** [Restrict network ingress for Cloud Run](https://docs.cloud.google.com/run/docs/securing/ingress)

### GCP-EDGE-02 · Public invocation that the IAM policy doesn't show
- **Applies to:** Cloud Run services and functions; their `authn` on inbound flows.
- **Threat:** A service is public through `allUsers`, through `allAuthenticatedUsers` (any Google account on earth, not the organization), or through a disabled Invoker IAM check, which leaves the IAM policy looking private. The app is then the only authentication. · STRIDE: S, I
- **Check:** `invoker_iam_disabled = true`; `google_cloud_run_v2_service_iam_*` and `google_cloudfunctions*_iam_*` members; `--allow-unauthenticated` in deploy scripts. For 2nd gen functions check the underlying Run service too. · Verify (read-only): `gcloud run services get-iam-policy SERVICE --region=REGION` and `gcloud run services describe SERVICE --region=REGION --format=export` (look for `run.googleapis.com/invoker-iam-disabled`)
- **Mitigated when:** Public access is intended and recorded, and the app or a front door authenticates users; otherwise invoker is bound to named callers and `constraints/run.managed.requireInvokerIam` is enforced.
- **Ref:** [Allowing public (unauthenticated) access](https://docs.cloud.google.com/run/docs/authenticating/public)

### GCP-EDGE-03 · IAP identity trusted without verifying the signed header
- **Applies to:** Apps behind IAP (on the load balancer or directly on Cloud Run) that read the user from request headers.
- **Threat:** The app trusts `X-Goog-Authenticated-User-Email`. A caller that reaches it without IAP (GCP-EDGE-01, another workload in the VPC, IAP switched off) forges the header and becomes any user. · STRIDE: S, E
- **Check:** App code for verification of `x-goog-iap-jwt-assertion` (ES256, `iss` `https://cloud.google.com/iap`, `aud` matching this backend service or Run service); `google_iap_*` settings; whether IAP is on the LB while the backend allows other ingress. · Verify (read-only): `gcloud compute backend-services describe BACKEND --global --format='yaml(iap)'` and `gcloud iap web get-iam-policy --resource-type=backend-services --service=BACKEND`
- **Mitigated when:** The app validates the signed JWT including audience on every request, and `iap.httpsResourceAccessor` is bound to specific groups.
- **Ref:** [Securing your app with signed headers](https://docs.cloud.google.com/iap/docs/signed-headers-howto)

### GCP-EDGE-04 · Gateway backend accepts callers other than the gateway
- **Applies to:** API Gateway / ESPv2 / Apigee → Cloud Run or function backend flows.
- **Threat:** The backend trusts `X-Apigateway-Api-Userinfo` or assumes the JWT was checked. Any principal with `run.invoker` (often project-wide, or `allUsers`) calls the backend directly with a forged user-info header. · STRIDE: S, E
- **Check:** Backend invoker bindings list only the gateway's SA; backend ingress; whether the backend re-validates the end-user token or checks the caller's ID token identity; `x-google-backend` `disable_auth`. · Verify (read-only): `gcloud api-gateway gateways describe GATEWAY --location=REGION`, `gcloud api-gateway api-configs describe CONFIG --api=API --format='value(gatewayServiceAccount)'` and `gcloud run services get-iam-policy BACKEND --region=REGION`
- **Mitigated when:** Only the gateway SA can invoke the backend, and that SA is dedicated to the gateway.
- **Ref:** [Securing backend services](https://docs.cloud.google.com/api-gateway/docs/securing-backend-services)

### GCP-EDGE-05 · Gateway JWT config gaps
- **Applies to:** OpenAPI specs for API Gateway, Cloud Endpoints/ESPv2; the auth checkpoint element.
- **Threat:** A path without a `security` entry is open. A definition with a shared issuer (`https://accounts.google.com`, or a Firebase project used by other apps) and no explicit audiences accepts tokens minted for someone else's client. · STRIDE: S, E
- **Check:** Top-level `security` versus per-operation overrides (an empty `security: []` disables auth); `x-google-issuer`, `x-google-jwks_uri`, `x-google-audiences` on every definition; paths added after the first review. · Verify (read-only): `gcloud api-gateway api-configs describe CONFIG --api=API --view=FULL --format='value(openapiDocuments[0].document.contents)'` (base64-encoded spec)
- **Mitigated when:** A top-level `security` requirement covers all paths, exceptions are listed deliberately, and every definition pins issuer and audiences.
- **Ref:** [Using JWT to authenticate users](https://docs.cloud.google.com/api-gateway/docs/authenticating-users-jwt)

### GCP-EDGE-06 · API key used as authentication
- **Applies to:** Flows whose `authn` is `api-key` on API Gateway, Endpoints, Maps/Firebase-style keys shipped to clients.
- **Threat:** A Google API key identifies a calling project for quota, not a user. It ships in the client or a URL, is extracted, and is replayed as the only credential on endpoints that return per-user or sensitive data. · STRIDE: S, I
- **Check:** OpenAPI operations with only `api_key` security; keys without API and application restrictions; keys embedded in web/mobile bundles. · Verify (read-only): `gcloud services api-keys list --format='table(displayName,uid,restrictions)'`
- **Mitigated when:** Keys are used for quota/identification only, restricted to the needed APIs and apps, and user or service identity comes from a JWT or IAM.
- **Ref:** [Why and when to use API keys](https://docs.cloud.google.com/endpoints/docs/openapi/when-why-api-key)

### GCP-EDGE-07 · Serverless NEG URL mask exposes more services than intended
- **Applies to:** External load balancers with a serverless NEG that uses a URL mask; every Run service in that project and region.
- **Threat:** A mask such as `<service>.example.com` or `/<service>` routes to any service whose name the attacker supplies. Admin and internal services with `internal-and-cloud-load-balancing` ingress become reachable from the internet. · STRIDE: I, E
- **Check:** `cloud_run { url_mask }` on `google_compute_region_network_endpoint_group`; which services in the region rely on LB-only ingress as their protection. · Verify (read-only): `gcloud compute network-endpoint-groups describe NEG --region=REGION --format='yaml(cloudRun)'` and `gcloud run services list --region=REGION`
- **Mitigated when:** NEGs name one service each, or internal-only services use `internal` ingress and require invoker IAM.
- **Ref:** [Serverless network endpoint groups overview](https://docs.cloud.google.com/load-balancing/docs/negs/serverless-neg-concepts)

## Cloud Run & functions runtime

### GCP-RUN-01 · "Internal" ingress treated as authentication
- **Applies to:** Run services/functions with ingress `internal` and public invoker; service-to-service flows.
- **Threat:** `internal` admits every VPC in the project, the Shared VPC, and Pub/Sub, Scheduler, Tasks, Eventarc and Workflows in the project or perimeter. Any compromised workload or anyone able to create a task there reaches the service unauthenticated. · STRIDE: S, E
- **Check:** `INGRESS_TRAFFIC_INTERNAL_ONLY` combined with `allUsers` invoker or disabled invoker check; what else shares the VPC or host project. · Verify (read-only): `gcloud run services describe SERVICE --region=REGION --format='yaml(metadata.annotations)'` and `gcloud run services get-iam-policy SERVICE --region=REGION`
- **Mitigated when:** Internal services also require invoker IAM, with one calling SA per client.
- **Ref:** [Restrict network ingress for Cloud Run](https://docs.cloud.google.com/run/docs/securing/ingress)

### GCP-RUN-02 · Invoker granted project-wide
- **Applies to:** Service-to-service and gateway → backend flows authenticated with Google ID tokens.
- **Threat:** `roles/run.invoker` bound on the project lets one compromised caller invoke every service in it, including admin and job-trigger endpoints that assumed "only service X calls me". · STRIDE: E, S
- **Check:** `google_project_iam_*` with `roles/run.invoker` or `roles/cloudfunctions.invoker`; services that authorize by "has a valid Google token" in code without checking the caller email. · Verify (read-only): `gcloud asset search-all-iam-policies --scope=projects/PROJECT_ID --query='policy:(roles/run.invoker OR roles/cloudfunctions.invoker)'`
- **Mitigated when:** Invoker is bound per service to the specific calling SAs.
- **Ref:** [Authenticating service-to-service](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)

### GCP-RUN-03 · SSRF to the metadata server
- **Applies to:** Run services, functions, GCE/GKE workloads that fetch user-influenced URLs (webhooks, importers, image/PDF renderers).
- **Threat:** The attacker makes the service request `metadata.google.internal` and returns the runtime SA's access token, or an ID token for any audience, then uses it from outside. The only guard is the `Metadata-Flavor: Google` header. · STRIDE: I, E
- **Check:** Outbound-fetch code paths and whether the attacker controls headers or redirects; the runtime SA's roles (GCP-IAM-03 sets the blast radius). · Verify (read-only): `gcloud projects get-iam-policy PROJECT_ID --flatten='bindings[].members' --filter='bindings.members:serviceAccount:RUNTIME_SA' --format='value(bindings.role)'`
- **Mitigated when:** Fetches go through an allow-list that blocks link-local and metadata hosts after DNS resolution and redirects, and the runtime SA is minimal.
- **Ref:** [Cloud Run container runtime contract](https://docs.cloud.google.com/run/docs/container-contract)

### GCP-RUN-04 · Secrets in plain environment variables
- **Applies to:** Run services/jobs/functions; flows that carry `secret` data into them at deploy time.
- **Threat:** Secrets set as literal env vars are stored in the revision and readable by anyone with `run.services.get` (`roles/viewer`, `run.viewer`), and they end up in Terraform state and deploy logs. · STRIDE: I
- **Check:** `env { value = … }` holding credentials or connection strings instead of `value_source.secret_key_ref`; secret references pinned to a version versus `latest`. · Verify (read-only): `gcloud run services describe SERVICE --region=REGION --format='yaml(spec.template.spec.containers[].env[].name,spec.template.spec.containers[].env[].valueFrom)'` (names and references only; never store values)
- **Mitigated when:** All credentials are Secret Manager references and the runtime SA has accessor on exactly those secrets.
- **Ref:** [Configure secrets for Cloud Run services](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

## End-user identity (Identity Platform / Firebase Auth)

### GCP-AUTH-01 · Open self sign-up makes "authenticated" mean "anyone"
- **Applies to:** Systems using Identity Platform / Firebase Auth where backends, rules or gateways authorize on "has a valid token".
- **Threat:** Email/password and anonymous sign-up are callable straight from the public API with the client API key, even if the UI has no sign-up page. An attacker creates an account and passes every `request.auth != null` or valid-JWT check. · STRIDE: S, E
- **Check:** Enabled providers and sign-up settings in `google_identity_platform_config` (`sign_in.email`, `sign_in.anonymous`, `client.permissions.disabled_user_signup`); blocking functions; whether authorization needs a claim or membership record beyond a valid token; `email_verified` checks. · Verify (read-only): `curl -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: PROJECT_ID" https://identitytoolkit.googleapis.com/admin/v2/projects/PROJECT_ID/config` (GET only)
- **Mitigated when:** Sign-up is disabled or gated by a `beforeCreate` blocking function, and authorization rests on server-set claims or records.
- **Ref:** [Customizing the authentication flow using blocking functions](https://docs.cloud.google.com/identity-platform/docs/blocking-functions)

### GCP-AUTH-02 · Tenant claim not enforced in a multi-tenant project
- **Applies to:** Identity Platform multi-tenancy; backends and gateways that verify ID tokens for several customers.
- **Threat:** All tenants in a project share issuer and audience. A backend that verifies the token but not `firebase.tenant` accepts a user from tenant A on tenant B's data, including a user who signed up in a tenant with weaker providers. · STRIDE: S, E, I
- **Check:** Token verification code compares the `firebase.tenant` claim with the tenant of the requested resource; gateway JWT config can't do this, so it must be in the backend; per-tenant provider settings. · Verify (read-only): `curl -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: PROJECT_ID" https://identitytoolkit.googleapis.com/v2/projects/PROJECT_ID/tenants` (GET only)
- **Mitigated when:** Every data access is keyed on the verified tenant claim, not on a tenant id from the path, header or body.
- **Ref:** [Authenticating with multi-tenancy](https://docs.cloud.google.com/identity-platform/docs/multi-tenancy-authentication)

### GCP-AUTH-03 · Custom claims and revocation lag
- **Applies to:** Authorization built on Firebase/Identity Platform custom claims (roles, tenant, plan).
- **Threat:** Claims are baked into the ID token for up to an hour, and `verifyIdToken` doesn't check revocation unless asked. A removed admin or disabled user keeps access until expiry; code that lets users influence their own claims is a direct escalation. · STRIDE: E
- **Check:** Every caller of `setCustomUserClaims` and what input reaches it; use of `checkRevoked`; the SAs holding `roles/firebaseauth.admin` or `identityplatform.admin`. · Verify (read-only): `gcloud asset search-all-iam-policies --scope=projects/PROJECT_ID --query='policy:(roles/firebaseauth.admin OR roles/identityplatform.admin OR roles/firebase.admin)'`
- **Mitigated when:** Claims are set only by a narrow admin path, and sensitive operations check revocation or re-read the role from the database.
- **Ref:** [Configuring custom claims on users](https://docs.cloud.google.com/identity-platform/docs/how-to-configure-custom-claims)

## Data stores & secrets

### GCP-DATA-01 · Security Rules are the whole authorization layer for client access
- **Applies to:** Firestore, Realtime Database and Cloud Storage for Firebase reached directly from web/mobile clients; the client → store flow.
- **Threat:** The attacker skips the app and calls the database API with their own token. Rules that check only `request.auth != null`, miss a subcollection or collection-group query, or trust client-written role fields give them other users' documents. · STRIDE: I, T, E
- **Check:** `firestore.rules`/`storage.rules` in the repo and `google_firebaserules_release`: per-document ownership or tenant checks, default deny, validation of writable fields. App Check and the Firebase API key are not authentication. · Verify (read-only): `curl -H "Authorization: Bearer $(gcloud auth print-access-token)" https://firebaserules.googleapis.com/v1/projects/PROJECT_ID/releases` (GET only) and compare with the repo for drift
- **Mitigated when:** Rules deny by default, each match ties access to `request.auth.uid` or a server-set claim, and rules are tested and deployed from the repo.
- **Ref:** [Fix insecure rules](https://firebase.google.com/docs/rules/insecure-rules)

### GCP-DATA-02 · Server access to Firestore bypasses rules; tenant isolation is only code
- **Applies to:** Backends using server client libraries / Admin SDK against Firestore or Datastore holding multi-tenant or per-user data.
- **Threat:** Server libraries are governed by IAM, not Security Rules, and `roles/datastore.user` covers the whole database. One missing tenant filter, or a compromised service that never needed that data, reads every tenant. · STRIDE: I, E
- **Check:** Which SAs hold `datastore.*` roles and at what level; whether sensitive tenants or domains use separate named databases with IAM conditions; where the tenant filter is applied in code. · Verify (read-only): `gcloud firestore databases list` and `gcloud asset search-all-iam-policies --scope=projects/PROJECT_ID --query='policy:roles/datastore'`
- **Mitigated when:** Only the services that own the data hold Firestore roles, scoped per database where it matters, and tenant scoping is enforced in one shared data-access layer.
- **Ref:** [Firestore security overview](https://firebase.google.com/docs/firestore/security/overview)

### GCP-DATA-03 · Signed URLs as unrevocable bearer links
- **Applies to:** Cloud Storage upload/download flows using signed URLs; the service that signs them.
- **Threat:** A signed URL works for anyone who gets it (logs, referrers, chat) until it expires, up to 7 days, and can't be revoked without disabling the signing SA or key. Upload URLs without constraints let the holder overwrite objects or upload arbitrary type and size. · STRIDE: I, T
- **Check:** Expiry and method in signing code; object name chosen by server versus client; content-type/size bound through signed headers or a policy document; whether signing uses `signBlob` (the signer then needs TokenCreator on itself, see GCP-IAM-01) or an exported key. · Verify (read-only): `gcloud storage buckets describe gs://BUCKET --format='yaml(iamConfiguration,cors,versioning,softDeletePolicy)'`
- **Mitigated when:** URLs are minutes-long, bound to one server-chosen object and method, uploads land in a quarantine prefix or bucket, and the signer can only touch that bucket.
- **Ref:** [Signed URLs](https://docs.cloud.google.com/storage/docs/access-control/signed-urls)

### GCP-DATA-04 · Cloud SQL: IAM gets you to the door, a shared password opens it
- **Applies to:** Cloud SQL instances and the service → database flows through the Auth Proxy or connectors.
- **Threat:** `roles/cloudsql.client` is normally project-wide, so any workload SA can connect to every instance. Access then depends on a shared built-in user password that many services hold, often the `postgres`/`root` superuser. · STRIDE: E, I, R
- **Check:** Project-level `cloudsql.client`/`cloudsql.instanceUser` bindings; `google_sql_user` types (`BUILT_IN` versus `CLOUD_IAM_SERVICE_ACCOUNT`); the `cloudsql.iam_authentication` flag; public IP with `authorized_networks`. · Verify (read-only): `gcloud sql users list --instance=INSTANCE` and `gcloud sql instances describe INSTANCE --format='yaml(settings.ipConfiguration,settings.databaseFlags)'`
- **Mitigated when:** Each service connects with IAM database authentication as its own SA with per-schema grants, and built-in superuser passwords aren't used by applications.
- **Ref:** [IAM authentication for Cloud SQL](https://docs.cloud.google.com/sql/docs/postgres/iam-authentication)

### GCP-DATA-05 · Secret access granted on the project
- **Applies to:** Secret Manager secrets and every principal that reads them.
- **Threat:** `roles/secretmanager.secretAccessor` bound on the project (or held through Owner, which includes it) lets any one compromised service read every secret in the project, including other services' database and third-party credentials. · STRIDE: I, E
- **Check:** `google_project_iam_*` versus `google_secret_manager_secret_iam_*`; basic roles on runtime SAs; who holds `secretmanager.admin` or `secretVersionAdder` and so can swap a secret's value. · Verify (read-only): `gcloud secrets get-iam-policy SECRET` and `gcloud asset search-all-iam-policies --scope=projects/PROJECT_ID --query='policy:roles/secretmanager'` (never run `versions access`)
- **Mitigated when:** Accessor is bound per secret to the one SA that uses it, and no runtime SA has basic roles.
- **Ref:** [Access control with IAM (Secret Manager)](https://docs.cloud.google.com/secret-manager/docs/access-control)

### GCP-DATA-06 · CMEK that the data's own admins control
- **Applies to:** Stores marked as protected by customer-managed keys; the KMS key and its project.
- **Threat:** The key lives in the same project as the data, so a project Owner or compromised admin SA grants themselves decrypt, or anyone who can read through the service gets plaintext anyway. The control is claimed in the model but stops no modelled attacker. · STRIDE: I, E
- **Check:** Key project versus data project; who holds `cloudkms.admin` and `cryptoKeyEncrypterDecrypter` (should be service agents only); whether any principal has both admin and decrypt. · Verify (read-only): `gcloud kms keys get-iam-policy KEY --keyring=KEYRING --location=LOCATION --project=KMS_PROJECT`
- **Mitigated when:** Keys sit in a separate project with different administrators, and only the service agents of the consuming services can use them.
- **Ref:** [Separation of duties (Cloud KMS)](https://docs.cloud.google.com/kms/docs/separation-of-duties)

## Messaging & events

### GCP-MSG-01 · Push endpoint doesn't prove the caller is Pub/Sub
- **Applies to:** Pub/Sub push subscriptions and Eventarc triggers delivering to Run services, functions or external HTTPS endpoints.
- **Threat:** The handler is a public URL that trusts the message body. An attacker posts forged events (fake "payment succeeded", fake object-finalised) straight to it. · STRIDE: S, T
- **Check:** `push_config.oidc_token` with a dedicated SA and audience on `google_pubsub_subscription`; the target requires invoker IAM for that SA, or the code verifies signature, `aud` and `email`; event-triggered functions that also carry `allUsers` invoker. · Verify (read-only): `gcloud pubsub subscriptions describe SUBSCRIPTION --format='yaml(pushConfig)'` and `gcloud run services get-iam-policy SERVICE --region=REGION`
- **Mitigated when:** The target is invocable only by the subscription's or trigger's dedicated SA.
- **Ref:** [Authentication for push subscriptions](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions)

### GCP-MSG-02 · Topic publish and subscribe rights wider than the design
- **Applies to:** Pub/Sub topics and subscriptions; flows through them carrying commands or sensitive data.
- **Threat:** Subscribers treat messages as trusted commands, but `roles/pubsub.publisher` on the project lets any workload inject them. `pubsub.topics.attachSubscription` (in `pubsub.editor` and `pubsub.subscriber` on a topic) lets a principal attach its own subscription, even from another project, and silently copy the stream. · STRIDE: S, T, I
- **Check:** Project-level versus per-topic `google_pubsub_topic_iam_*`; cross-project members; subscriptions on sensitive topics that the model doesn't know about. · Verify (read-only): `gcloud pubsub topics get-iam-policy TOPIC` and `gcloud pubsub topics list-subscriptions TOPIC`
- **Mitigated when:** Publisher and subscriber roles are bound per topic/subscription to the named producer and consumer SAs, and the subscription list matches the model.
- **Ref:** [Access control with IAM (Pub/Sub)](https://docs.cloud.google.com/pubsub/docs/access-control)

### GCP-MSG-03 · Task or job creation as a confused deputy
- **Applies to:** Cloud Tasks queues, Cloud Scheduler jobs and Workflows that call HTTP targets with an OIDC/OAuth token.
- **Threat:** A principal with `cloudtasks.tasks.create` plus `actAs` on the queue's SA creates a task to any URL and payload, and Google attaches that SA's token. The handler sees a valid token from the "trusted queue" and executes the attacker's request. · STRIDE: E, S, T
- **Check:** Who holds `cloudtasks.enqueuer`, `cloudscheduler.admin`, `workflows.invoker`; the SA in `oidc_token`; whether handlers check audience and SA email and treat the payload as untrusted. · Verify (read-only): `gcloud tasks queues get-iam-policy QUEUE --location=REGION` and `gcloud scheduler jobs describe JOB --location=REGION --format='yaml(httpTarget.uri,httpTarget.oidcToken)'`
- **Mitigated when:** Enqueue rights are per queue for the producing service only, the token SA can invoke only the intended handler, and the handler validates the payload.
- **Ref:** [Create HTTP target tasks](https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks)

### GCP-MSG-04 · Eventarc trigger fired by someone else's action
- **Applies to:** Eventarc triggers on Cloud Storage, Audit Logs or Firestore events; the handler and its SA.
- **Threat:** Whoever can cause the source event (upload to the bucket, write the document) chooses the handler's input. A handler with broad permissions that acts on the object name or contents becomes the attacker's tool; handlers writing back to their own source loop until they exhaust quota or budget. · STRIDE: T, E, D
- **Check:** Event filters on `google_eventarc_trigger` (bucket, path pattern, method); who can write to the source; the trigger SA's roles beyond `run.invoker` and `eventarc.eventReceiver`; the handler's own SA. · Verify (read-only): `gcloud eventarc triggers describe TRIGGER --location=REGION` and `gcloud storage buckets get-iam-policy gs://SOURCE_BUCKET`
- **Mitigated when:** Source write access is as tight as the handler's privileges require, filters are narrow, and outputs go to a different resource than the source.
- **Ref:** [Access control with IAM (Eventarc)](https://docs.cloud.google.com/eventarc/standard/docs/access-control)

## Network & perimeter

### GCP-NET-01 · Serverless egress is open by default
- **Applies to:** Run services/functions, with or without Direct VPC egress or a Serverless VPC Access connector; their outbound flows.
- **Threat:** With no VPC egress, or `private-ranges-only`, compromised code or a poisoned dependency sends data and tokens to any internet host; VPC firewall rules and Cloud NAT logs never see it. · STRIDE: I
- **Check:** `vpc_access { egress = "ALL_TRAFFIC" }` versus `PRIVATE_RANGES_ONLY` or absent; egress firewall rules/secure web proxy for the subnet; `constraints/run.allowedVPCEgress`. · Verify (read-only): `gcloud run services describe SERVICE --region=REGION --format='yaml(spec.template.metadata.annotations)'` (look at `run.googleapis.com/vpc-access-egress`)
- **Mitigated when:** Sensitive services route all egress through the VPC with deny-by-default egress rules and an allow-list, or the exposure is accepted with a rationale.
- **Ref:** [Direct VPC egress with a VPC network](https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc)

### GCP-NET-02 · Firewall rules keyed on mutable network tags
- **Applies to:** VPC firewall rules that select sources or targets by network tag; GCE instances, GKE nodes, Direct VPC egress revisions.
- **Threat:** Network tags are plain instance metadata with no IAM of their own. Anyone who can edit an instance or deploy a Run revision adds the `db-client` tag and gains the network path the rule was guarding. · STRIDE: E, T
- **Check:** `source_tags`/`target_tags` on `google_compute_firewall` protecting databases or admin ports; who has `compute.instances.setTags` or can set `network_tags` on Run. · Verify (read-only): `gcloud compute firewall-rules list --format='table(name,direction,sourceTags.list(),targetTags.list(),sourceServiceAccounts.list(),allowed[].map().firewall_rule().list())'`
- **Mitigated when:** Sensitive rules use IAM-governed secure tags or service accounts as selectors.
- **Ref:** [Secure tags for firewalls](https://docs.cloud.google.com/firewall/docs/tags-firewalls-overview)

### GCP-NET-03 · VPC Service Controls perimeter with holes
- **Applies to:** `perimeter` boundaries and the flows the model claims they block.
- **Threat:** Stolen credentials are used from outside, or data is copied to an attacker's project, because the perimeter is dry-run only, the service isn't restricted, or an ingress/egress rule allows `ANY_IDENTITY` or `*` resources. · STRIDE: I
- **Check:** `google_access_context_manager_service_perimeter` `status` versus `spec` (`use_explicit_dry_run_spec`), `restricted_services`, ingress/egress `identity_type` and `resources`, access levels based on wide IP ranges; projects left outside. · Verify (read-only): `gcloud access-context-manager perimeters describe PERIMETER --policy=POLICY_ID`
- **Mitigated when:** The perimeter is enforced, restricts the services that hold the data, and each ingress/egress rule names identities, projects and methods.
- **Ref:** [Ingress and egress rules](https://docs.cloud.google.com/vpc-service-controls/docs/ingress-egress-rules)

## Organization & resource hierarchy

### GCP-ORG-01 · Access inherited from folder or organization
- **Applies to:** Every `account` (project) boundary and its parents; principals whose permissions aren't in the project's IaC.
- **Threat:** The project's own policy looks tight, but groups and SAs bound at the folder or organization (platform automation, legacy admin groups, another team's CI) hold Owner/Editor here. Compromise of any of them is compromise of this system, and allow policies can't be subtracted lower down. · STRIDE: E, I
- **Check:** Folder/org IaC, usually in another repo; add inherited principals to the model with their source. · Verify (read-only): `gcloud projects get-ancestors-iam-policy PROJECT_ID` and `gcloud asset analyze-iam-policy --organization=ORG_ID --full-resource-name=//cloudresourcemanager.googleapis.com/projects/PROJECT_ID --roles=roles/owner,roles/editor`
- **Mitigated when:** Inherited bindings are known, limited to groups with a reason to be there, and deny policies or separate folders fence off production.
- **Ref:** [Using resource hierarchy for access control](https://docs.cloud.google.com/iam/docs/resource-hierarchy-access-control)

### GCP-ORG-02 · Assuming secure-by-default constraints that this organization doesn't have
- **Applies to:** The `org` boundary; any threat marked mitigated "by org policy".
- **Threat:** Baseline constraints (no default-SA Editor grant, no SA key creation, domain-restricted sharing, uniform bucket access) apply automatically only to organizations created on or after 3 May 2024, and can be overridden per folder or project. The design relies on a guardrail that isn't in force for this project. · STRIDE: E, I
- **Check:** `google_org_policy_policy` / `google_*_organization_policy` at org, folder and project, including overrides with `inherit_from_parent = false` or `enforce = false`. · Verify (read-only): `gcloud org-policies list --project=PROJECT_ID` and `gcloud org-policies describe CONSTRAINT --project=PROJECT_ID --effective`
- **Mitigated when:** The effective policy on the project is recorded as `verified` evidence for each constraint the model relies on.
- **Ref:** [Manage baseline constraints](https://docs.cloud.google.com/resource-manager/docs/manage-baseline-constraints)

### GCP-ORG-03 · One project shared by workloads that shouldn't trust each other
- **Applies to:** Projects holding several services, environments or tenants; the `account` boundary drawn around them.
- **Threat:** Most roles are bound at project level (invoker, secret accessor, SQL client, storage, Pub/Sub, `actAs`). A foothold in the least important service or a non-prod workload in the same project spreads sideways to everything else. · STRIDE: E, I
- **Check:** Count of project-level bindings versus resource-level ones; prod and non-prod, or internet-facing and back-office, in one project. · Verify (read-only): `gcloud projects get-iam-policy PROJECT_ID --format='table(bindings.role,bindings.members.list())'`
- **Mitigated when:** Environments and trust zones are separate projects, or all data-plane roles are bound on individual resources.
- **Ref:** [Security pillar (Well-Architected Framework)](https://docs.cloud.google.com/architecture/framework/security)

## Logging & audit

### GCP-LOG-01 · No record of who read the data
- **Applies to:** Stores holding `pii`, `secret` or `payment` data (Cloud Storage, Firestore, Secret Manager, Cloud SQL, KMS) and IAM/STS.
- **Threat:** Data Access audit logs are off by default for almost every service. After a credential leak, nobody can say which objects, secrets or documents the attacker read. · STRIDE: R
- **Check:** `google_project_iam_audit_config` (`DATA_READ`, `DATA_WRITE`) for the services that matter, and `exempted_members`; a design decision on cost versus coverage, not all-or-nothing. · Verify (read-only): `gcloud projects get-iam-policy PROJECT_ID --format='yaml(auditConfigs)'`
- **Mitigated when:** DATA_READ/DATA_WRITE are enabled for the sensitive stores, Secret Manager, KMS and IAM, with no exempted runtime identities.
- **Ref:** [Enable Data Access audit logs](https://docs.cloud.google.com/logging/docs/audit/configure-data-access)

### GCP-LOG-02 · Actions can't be traced back to a person
- **Applies to:** Shared SAs, impersonation chains, SA keys and federated CI identities acting on production.
- **Threat:** The audit entry names only the service account. With a shared SA or a key, an insider or attacker changes production and nothing links the act to them; token minting itself is a Data Access event and is often not logged. · STRIDE: R
- **Check:** IAM and STS Data Access logs enabled (GCP-LOG-01); one SA per workload and per pipeline; federated subject mapped to something meaningful (`google.subject`, repository, ref). · Verify (read-only): `gcloud logging read 'protoPayload.authenticationInfo.serviceAccountDelegationInfo:*' --project=PROJECT_ID --limit=5 --format='yaml(protoPayload.authenticationInfo)'`
- **Mitigated when:** Humans reach production SAs only by impersonation with delegation info logged, and no shared keys exist.
- **Ref:** [Examples of logs for service accounts](https://docs.cloud.google.com/iam/docs/audit-logging/examples-service-accounts)

### GCP-LOG-03 · The attacker's project also holds the logs
- **Applies to:** Log buckets and sinks for the in-scope projects; the flow of audit logs out of the project.
- **Threat:** An attacker with project Owner/Editor or `logging.admin` adds an exclusion filter, deletes the sink or shortens retention, erasing the trail. Data Access logs in `_Default` are also deletable with the project. · STRIDE: R, T
- **Check:** An aggregated sink at folder/org level to a separate logging project; exclusion filters on `_Default` and sinks; bucket retention lock; who has `logging.*` admin in the destination. · Verify (read-only): `gcloud logging sinks list --organization=ORG_ID` and `gcloud logging sinks describe _Default --project=PROJECT_ID --format='yaml(exclusions,filter)'`
- **Mitigated when:** Audit logs are routed by an org or folder sink the project's admins can't change, to a locked bucket in another project.
- **Ref:** [Collate and route organization- and folder-level logs](https://docs.cloud.google.com/logging/docs/export/aggregated_sinks)

## CI/CD & supply chain

### GCP-CICD-01 · Build service account is the most powerful identity in the project
- **Applies to:** Cloud Build triggers and builds, including the hidden builds behind `gcloud run deploy --source` and function deploys.
- **Threat:** Builds run as the legacy Cloud Build SA (broad) or the Compute default SA (possibly Editor). Anyone with `cloudbuild.builds.create`, or anyone who can change `cloudbuild.yaml` or a build step image, runs arbitrary commands as it. · STRIDE: E, T
- **Check:** `service_account` on `google_cloudbuild_trigger`; roles of the build SA; who holds `cloudbuild.builds.editor`; projects created before mid-2024 keep the legacy default. · Verify (read-only): `gcloud builds triggers describe TRIGGER --region=REGION --format='yaml(serviceAccount,filename,github,approvalConfig)'` and `gcloud builds get-default-service-account`
- **Mitigated when:** Each trigger has a dedicated SA limited to its deploy targets, and build creation is limited to the pipeline.
- **Ref:** [Cloud Build default service account change](https://docs.cloud.google.com/build/docs/cloud-build-service-account-updates)

### GCP-CICD-02 · Untrusted pull requests run with deploy credentials
- **Applies to:** Cloud Build GitHub/GitLab triggers on pull requests; GitHub Actions workflows that federate into GCP (with GCP-IAM-05).
- **Threat:** A fork or feature-branch PR edits the build config or a script it calls. The trigger runs it with the build SA and substitution secrets, before any review. · STRIDE: E, T, I
- **Check:** PR triggers' `comment_control`, included branches, `approval_config`; whether PR builds and deploy builds share an SA; `pull_request_target` workflows holding `id-token: write`. · Verify (read-only): `gcloud builds triggers list --region=REGION --format='table(name,github.pullRequest.commentControl,github.pullRequest.branch,serviceAccount,approvalConfig.approvalRequired)'`
- **Mitigated when:** PR builds use a no-privilege SA and require a maintainer comment for outside contributors; deploy triggers fire only on protected branches or with approval.
- **Ref:** [Build repositories from GitHub](https://docs.cloud.google.com/build/docs/automating-builds/github/build-repos-from-github)

### GCP-CICD-03 · Deploy-path buckets writable or readable too widely
- **Applies to:** Terraform state buckets, `run-sources-*`/`gcf-*` source buckets, `*_cloudbuild` buckets, release artefact buckets.
- **Threat:** State contains secrets in plaintext (SA keys, DB passwords) for anyone with object read. A principal with object write swaps the source archive or state between upload and build, and their code is deployed with the pipeline's privileges. · STRIDE: T, I, E
- **Check:** Project-level `storage.objectAdmin`/`objectViewer` (covers these buckets implicitly); `backend "gcs"` bucket IAM, versioning and location; sensitive resources in state. · Verify (read-only): `gcloud storage buckets get-iam-policy gs://BUCKET` and `gcloud storage buckets describe gs://BUCKET --format='yaml(versioning,iamConfiguration)'`
- **Mitigated when:** These buckets live in a pipeline-only project or are bound to the pipeline SA alone, with versioning on.
- **Ref:** [Store Terraform state in a Cloud Storage bucket](https://docs.cloud.google.com/docs/terraform/resource-management/store-state)

### GCP-CICD-04 · Deployed image isn't the one that was built and reviewed
- **Applies to:** Artifact Registry repositories and the registry → Cloud Run/GKE deploy flow.
- **Threat:** A principal with `artifactregistry.writer` (often project-wide, shared by all pipelines) pushes over a mutable tag such as `latest` or `prod`. The next deploy or new revision runs the attacker's image as the runtime SA. · STRIDE: T, E
- **Check:** Images referenced by tag versus digest in IaC; `docker_config { immutable_tags }`; repository-level writer bindings; Binary Authorization policy on Run/GKE. · Verify (read-only): `gcloud artifacts repositories get-iam-policy REPO --location=REGION` and `gcloud run services describe SERVICE --region=REGION --format='yaml(spec.template.spec.containers[].image,spec.template.metadata.annotations)'`
- **Mitigated when:** Deploys pin digests, tags are immutable, only the build SA can write to the repository, or Binary Authorization requires an attestation from the build.
- **Ref:** [Binary Authorization for Cloud Run](https://docs.cloud.google.com/run/docs/securing/binary-authorization)

## GKE (brief)

### GCP-CONT-01 · Workload identity is shared across clusters in a project
- **Applies to:** GKE workloads using Workload Identity Federation; projects with more than one cluster.
- **Threat:** IAM identifies a pod by `ns/NAMESPACE/sa/NAME` in the project-wide pool, not by cluster. Whoever controls a dev cluster in the same project creates the same namespace and service account and receives the production workload's access. · STRIDE: S, E
- **Check:** Clusters per project; `principal://…/subject/ns/…/sa/…` and `serviceAccount:PROJECT.svc.id.goog[ns/sa]` members; namespace-wide `principalSet` grants. · Verify (read-only): `gcloud container clusters list --format='table(name,location,workloadIdentityConfig.workloadPool)'`
- **Mitigated when:** Clusters of different trust levels are in different projects, or grants are conditioned on the cluster.
- **Ref:** [About Workload Identity Federation for GKE](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/workload-identity)

### GCP-CONT-02 · Pods fall back to the node's service account
- **Applies to:** Node pools and pods without Workload Identity, and `hostNetwork` pods.
- **Threat:** A compromised pod asks the Compute metadata server for the node SA's token. If that is the default compute SA or carries data roles, that single request gives project-level access, with no container escape needed. · STRIDE: E, I
- **Check:** `workload_metadata_config { mode = "GKE_METADATA" }` on every node pool; `service_account` on node pools; `hostNetwork: true` in manifests. · Verify (read-only): `gcloud container node-pools describe POOL --cluster=CLUSTER --location=LOCATION --format='yaml(config.serviceAccount,config.workloadMetadataConfig,config.oauthScopes)'`
- **Mitigated when:** All pools use the GKE metadata server and a minimal node SA (logging, monitoring, image pull only).
- **Ref:** [Harden your cluster's security](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/hardening-your-cluster)

### GCP-CONT-03 · RBAC bound to `system:authenticated`
- **Applies to:** GKE clusters with a reachable control plane; ClusterRoleBindings and RoleBindings.
- **Threat:** On GKE `system:authenticated` includes anyone with a Google account. A binding to it (or to `system:anonymous`/`system:unauthenticated`) lets any internet user with a Gmail token read secrets or create pods. · STRIDE: S, E, I
- **Check:** Manifests and Helm charts for bindings whose subject is one of those groups; control-plane endpoint exposure and authorized networks. · Verify (read-only): `kubectl get clusterrolebindings,rolebindings -A -o wide` (after `gcloud container clusters get-credentials`, which only writes local kubeconfig) and `gcloud container clusters describe CLUSTER --location=LOCATION --format='yaml(controlPlaneEndpointsConfig,masterAuthorizedNetworksConfig)'`
- **Mitigated when:** No custom bindings reference the system groups, and the control plane isn't reachable from arbitrary networks.
- **Ref:** [Best practices for GKE RBAC](https://docs.cloud.google.com/kubernetes-engine/docs/best-practices/rbac)

### GCP-CONT-04 · Project IAM overrides namespace isolation
- **Applies to:** Multi-team or multi-tenant clusters that rely on namespaces and RBAC as the boundary.
- **Threat:** IAM and RBAC are additive. A principal with `roles/container.developer` or `container.admin` on the project (or Editor) can read secrets and exec into pods in every namespace of every cluster, whatever RBAC says. · STRIDE: E, I
- **Check:** Project-level `container.*` and basic-role bindings for humans, CI SAs and other workloads' SAs; whether CI deploys with `container.developer` instead of a namespace-scoped RBAC role plus `container.clusterViewer`. · Verify (read-only): `gcloud projects get-iam-policy PROJECT_ID --flatten='bindings[].members' --filter='bindings.role:roles/container. OR bindings.role:roles/editor OR bindings.role:roles/owner' --format='table(bindings.role,bindings.members)'`
- **Mitigated when:** Identities get only `container.clusterViewer` in IAM and their real permissions through namespace-scoped RBAC.
- **Ref:** [Access control in GKE](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/access-control)
