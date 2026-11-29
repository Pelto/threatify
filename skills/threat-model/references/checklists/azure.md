# Azure threat checklist

> Short and curated: design-level threats commonly missed in Azure systems. Not a compliance benchmark.
> Use with core.md. Last reviewed: 2026-11-29.

Verify commands are read-only. Placeholders are in `<angle brackets>`. Redact keys, tokens, connection strings and policy secrets from any output you store.

## Identity & access

### AZ-ID-01 · Workload identity inherits broad roles from a parent scope
- **Applies to:** Principals (managed identities, service principals) and the `account`/`org-unit`/`resource-group` boundaries above the resources they use.
- **Threat:** A compromised function or app holds Contributor/Owner or a data role assigned at subscription or management-group scope, so one code-execution bug reaches every resource below that scope, not just its own. · STRIDE: E, I, T
- **Check:** `Microsoft.Authorization/roleAssignments` / `azurerm_role_assignment` whose `scope` is a subscription, management group or whole resource group; assignments made outside the app's IaC. · Verify (read-only): `az role assignment list --assignee <principalId> --scope <resourceId> --include-inherited -o table`
- **Mitigated when:** Each workload identity has only narrow data-plane roles scoped to the individual resources (or sub-resources) it uses, and nothing is inherited from above.
- **Ref:** [Understand scope for Azure RBAC](https://learn.microsoft.com/en-us/azure/role-based-access-control/scope-overview)

### AZ-ID-02 · Control of the compute equals control of its managed identity
- **Applies to:** Principals attached to Functions, App Service, Container Apps, Logic Apps, Automation, VMs; user-assigned identities shared by several elements.
- **Threat:** Anyone who can deploy code to, or attach a user-assigned identity to, a compute resource can mint tokens as that identity. The tokens are bearer tokens, work from anywhere, and stay valid for up to about 24 hours with no way to revoke them. · STRIDE: E, S
- **Check:** Who has write on each compute resource and `Microsoft.ManagedIdentity/userAssignedIdentities/*/assign/action` (Contributor, Managed Identity Operator); one user-assigned identity referenced by workloads with different trust levels. · Verify (read-only): `az role assignment list --scope <identityOrComputeResourceId> --include-inherited -o table`
- **Mitigated when:** The set of principals that can modify the compute is no wider than the set meant to hold the identity's permissions, and identities are not shared across trust levels.
- **Ref:** [Managed identity best practice recommendations](https://learn.microsoft.com/en-us/entra/identity/managed-identities-azure-resources/managed-identity-best-practice-recommendations)

### AZ-ID-03 · Control-plane roles that silently grant data-plane access
- **Applies to:** Principals with Contributor, Storage Account Contributor, Website Contributor or similar on stores, messaging namespaces and apps.
- **Threat:** A principal with "management only" rights calls `listKeys`, reads app settings or lists function keys, and uses the returned secret to read or alter all data, bypassing every data-plane role assignment. · STRIDE: E, I
- **Check:** Role assignments containing `*/listKeys/action`, `Microsoft.Web/sites/config/list/action`, `Microsoft.Web/sites/host/listkeys/action` on resources whose local/key auth is still enabled. · Verify (read-only): `az role definition list --name "<roleName>" --query "[].permissions[].actions"`
- **Mitigated when:** Key/local authentication is disabled on the resource (see AZ-DATA-01, AZ-DATA-04, AZ-MSG-01), or key-listing roles are limited to the same people who are allowed the data.
- **Ref:** [Control plane and data plane operations](https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/control-plane-and-data-plane)

### AZ-ID-04 · Multi-tenant app registration without issuer and identity-claim validation
- **Applies to:** Auth checkpoints and APIs backed by an Entra app registration; flows with `authn: jwt`.
- **Threat:** The app accepts tokens from any Entra tenant or personal account and maps users by a mutable claim (`email`, `preferred_username`), so an attacker signs in from their own tenant and is treated as an existing user. · STRIDE: S, E
- **Check:** `signInAudience` other than `AzureADMyOrg`; authority `/common` or `/organizations`; code or policy that does not pin `iss`/`tid` and keys users on `tid`+`oid` (or `sub`). · Verify (read-only): `az ad app show --id <appId> --query "{audience:signInAudience, uris:identifierUris}"`
- **Mitigated when:** The app is single-tenant, or it validates the issuer against an allow-list of tenants and identifies users only by immutable claims.
- **Ref:** [Secure applications and APIs by validating claims](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation)

### AZ-ID-05 · Any user or app in the tenant can get a valid token for the API
- **Applies to:** APIs, Easy Auth sites and APIM policies that check only signature, issuer and audience.
- **Threat:** By default every user (guests included) and every app in the tenant can obtain a token with this API as audience. A client-credentials token simply has no `roles` claim. An API that treats "valid token" as authorized lets any tenant identity in. · STRIDE: E, S
- **Check:** Service principal `appRoleAssignmentRequired: false`; no `roles`/`scp`/`azp` check in code, in `validate-jwt` `required-claims`, or in Easy Auth `defaultAuthorizationPolicy`. · Verify (read-only): `az ad sp show --id <appId> --query "{assignmentRequired:appRoleAssignmentRequired, appRoles:appRoles[].value}"`
- **Mitigated when:** Assignment is required on the enterprise application, and the API enforces specific app roles or scopes (and allowed client ids where relevant) on every operation.
- **Ref:** [Restrict a Microsoft Entra app to a set of users](https://learn.microsoft.com/en-us/entra/identity-platform/howto-restrict-your-app-to-a-set-of-users)

### AZ-ID-06 · Workload identity with tenant-wide Graph permissions, or loosely controlled credentials
- **Applies to:** Principals of kind service principal / app registration; CI/CD and automation identities.
- **Threat:** An app holding application permissions such as `RoleManagement.ReadWrite.Directory`, `AppRoleAssignment.ReadWrite.All` or `Application.ReadWrite.All` can make itself Global Administrator. Any app owner or Application Administrator can add a secret to it and inherit that power. · STRIDE: E
- **Check:** `requiredResourceAccess` and granted app role assignments on the service principal; app owners; long-lived `passwordCredentials`. · Verify (read-only): `az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/<spObjectId>/appRoleAssignments"`; `az ad app owner list --id <appId>`
- **Mitigated when:** Graph permissions are the least needed (delegated or resource-scoped where possible), privileged apps have no individual owners, and credentials are federated or certificates rather than long-lived secrets.
- **Ref:** [Increase application security with the principle of least privilege](https://learn.microsoft.com/en-us/entra/identity-platform/secure-least-privileged-access)

### AZ-ID-07 · Principal that can write role assignments escalates itself
- **Applies to:** Principals with Owner, User Access Administrator, Role Based Access Control Administrator or a custom role containing `Microsoft.Authorization/roleAssignments/write`.
- **Threat:** A deploy pipeline or app that needs to "assign one role to one identity" can grant itself or an attacker Owner over the whole scope, and can grant data roles on any store. · STRIDE: E
- **Check:** These roles assigned to non-human identities without a `condition`; custom role definitions with `Microsoft.Authorization/*`. · Verify (read-only): `az role assignment list --scope <scope> --include-inherited --query "[?roleDefinitionName=='Owner' || roleDefinitionName=='User Access Administrator' || roleDefinitionName=='Role Based Access Control Administrator'].{who:principalName, type:principalType, cond:condition}"`
- **Mitigated when:** The assignment carries an ABAC condition limiting which roles and principal types can be assigned, or role assignments are made by a separate, more tightly held identity.
- **Ref:** [Delegate Azure access management to others](https://learn.microsoft.com/en-us/azure/role-based-access-control/delegate-role-assignments-overview)

### AZ-ID-08 · Customer identity tenant: open sign-up and tokens from any user flow accepted
- **Applies to:** Auth checkpoints using Microsoft Entra External ID (external tenant) or legacy Azure AD B2C (closed to new customers since May 2025).
- **Threat:** Anyone on the internet self-registers and receives a valid token. The API accepts tokens from every user flow or policy in the tenant (including weaker ones, e.g. without MFA or with ROPC), or trusts self-asserted attributes as authorization. · STRIDE: S, E
- **Check:** Self-service sign-up enabled on user flows; API validation that does not pin the policy (`tfp`/`acr` claim in B2C) or app id; authorization decisions based on user-editable attributes. · Verify (read-only): `az rest --method get --url "https://graph.microsoft.com/v1.0/identity/authenticationEventsFlows"` (External ID; run against the external tenant)
- **Mitigated when:** The API pins the issuer, audience and expected policy, and takes roles or tenant membership from server-side data that the user cannot edit.
- **Ref:** [Overview of tokens in Azure AD B2C](https://learn.microsoft.com/en-us/azure/active-directory-b2c/tokens-overview)

## API Management

### AZ-APIM-01 · Backend reachable directly, bypassing API Management
- **Applies to:** Flows from `internet` to Functions, App Service, Container Apps or AKS that sit behind an APIM element marked `authCheckpoint`.
- **Threat:** The attacker calls the backend's own hostname (`*.azurewebsites.net`, `*.azurecontainerapps.io`) and skips JWT validation, rate limits and transformations that exist only in APIM policy. · STRIDE: S, E, I
- **Check:** Backend has public network access and no access restriction to APIM's subnet/private endpoint; backend does not itself authenticate the caller (APIM managed identity token, mTLS). A shared function key in a named value is weak evidence. · Verify (read-only): `az webapp config access-restriction show -g <rg> -n <app>`
- **Mitigated when:** The backend accepts traffic only from APIM at the network level, or validates a credential that only APIM can present, and this is verified on the deployed resource.
- **Ref:** [Authentication and authorization to APIs in API Management](https://learn.microsoft.com/en-us/azure/api-management/authentication-authorization-overview)

### AZ-APIM-02 · JWT validation applied inconsistently across policy scopes
- **Applies to:** APIM elements; every API and operation they expose.
- **Threat:** `validate-jwt` or `validate-azure-ad-token` sits on one API or operation only, or a child policy omits `<base />` and drops the inherited check, so a newer or less obvious operation is callable without a token or without audience/claim checks. · STRIDE: S, E
- **Check:** Policy XML at global, workspace, product, API and operation scope; each must reach a validation with `audiences` and `required-claims`; look for `<inbound>` sections without `<base />`. · Verify (read-only): `az rest --method get --url "https://management.azure.com/<apiResourceId>/policies/policy?api-version=2024-05-01&format=rawxml"`
- **Mitigated when:** Token validation is enforced at global or all-APIs scope (or provably at every API), with audience and required claims, and no operation policy removes it.
- **Ref:** [Policies in Azure API Management](https://learn.microsoft.com/en-us/azure/api-management/api-management-howto-policies)

### AZ-APIM-03 · Subscription key treated as authentication
- **Applies to:** APIM APIs and products; flows with `authn: api-key`.
- **Threat:** The key identifies a subscription, not a user. It is shared, long-lived, often sent in the query string, and may be self-issued through an open product or the developer portal. APIs with `subscriptionRequired: false` and no token check are anonymous. · STRIDE: S, R
- **Check:** `subscriptionRequired` per API; products with `approvalRequired: false` and open sign-up; use of the built-in all-access subscription by applications. · Verify (read-only): `az apim api list -g <rg> -n <apim> --query "[].{api:name, subRequired:subscriptionRequired, path:path}"`
- **Mitigated when:** Every API also validates an OAuth token or client certificate, and subscription keys are used only for metering and coarse client identification.
- **Ref:** [Subscriptions in Azure API Management](https://learn.microsoft.com/en-us/azure/api-management/api-management-subscriptions)

### AZ-APIM-04 · API Management as confused deputy toward backends
- **Applies to:** Flows from APIM to backends authenticated with APIM's managed identity, a named-value secret or a function host key.
- **Threat:** APIM replaces the caller's credential with its own, so the backend sees one trusted identity for every caller of every API. Any caller that gets past the weakest API policy receives APIM's full backend rights, and the backend cannot enforce per-user access. · STRIDE: E, R
- **Check:** `authentication-managed-identity`, `set-header Authorization` or backend `credentials` in policy; roles granted to the APIM identity; whether user identity is forwarded and re-checked. · Verify (read-only): `az role assignment list --assignee <apimPrincipalId> --all -o table`
- **Mitigated when:** The backend receives and authorizes the end-user identity itself, or the APIM identity's rights are narrow and each API using it enforces equivalent authorization.
- **Ref:** [authentication-managed-identity policy](https://learn.microsoft.com/en-us/azure/api-management/authentication-managed-identity-policy)

### AZ-APIM-05 · Policy editors can read secrets and intercept traffic
- **Applies to:** Principals with API Management Service Contributor, workspace contributor roles or pipelines deploying APIM policy.
- **Threat:** Whoever can edit a policy can reference any named value, copy caller tokens or backend credentials to an external URL with `send-request`, or remove validation, all without touching the backend code. · STRIDE: I, T, E
- **Check:** Role assignments on the APIM instance and its workspaces; named values stored as plain secrets rather than Key Vault references; no review gate on policy changes. · Verify (read-only): `az role assignment list --scope <apimResourceId> --include-inherited -o table`
- **Mitigated when:** Policy changes go only through a reviewed pipeline, human write access is just-in-time, and secrets are Key Vault-backed named values.
- **Ref:** [Role-based access control in Azure API Management](https://learn.microsoft.com/en-us/azure/api-management/api-management-role-based-access-control)

## Functions, App Service & Easy Auth

### AZ-FUNC-01 · Function keys as the only caller authentication
- **Applies to:** HTTP-triggered Functions; flows with `authn: api-key` or `none`.
- **Threat:** `authLevel: function` relies on a shared static key with no user identity, no expiry, often in the URL (`?code=`) and so in logs. The host and master keys unlock every function, and the master key also the admin API. `anonymous` has no check at all. · STRIDE: S, R, E
- **Check:** `authLevel` in `function.json` / decorators / attributes; whether Easy Auth, APIM-only network access or in-code token validation also applies. Do not list the keys themselves. · Verify (read-only): `az functionapp function list -g <rg> -n <app> --query "[].{fn:name, bindings:config.bindings[?type=='httpTrigger'].authLevel}"`
- **Mitigated when:** Internet-reachable functions validate an Entra token (Easy Auth or code), and keys, if still used, are only an extra factor behind a private network path.
- **Ref:** [Securing Azure Functions](https://learn.microsoft.com/en-us/azure/azure-functions/security-concepts)

### AZ-FUNC-02 · Host storage account is a code-execution path
- **Applies to:** The `AzureWebJobsStorage` / content-share storage account of each Function App, and every principal or key holder that can write to it.
- **Threat:** The account holds the deployment package, host keys and trigger state. Anyone with its account key, a SAS or a blob/file data role replaces the code or reads the keys, and then runs as the function's managed identity. · STRIDE: T, E, I
- **Check:** Host storage shared with application data or other apps; connection string with account key instead of identity-based `AzureWebJobsStorage__accountName`; who holds data roles or `listKeys` on it; `WEBSITE_RUN_FROM_PACKAGE` URL with a SAS. · Verify (read-only): `az role assignment list --scope <hostStorageAccountId> --include-inherited -o table`
- **Mitigated when:** Each app has a dedicated host storage account, reached with managed identity, with shared key access disabled where the plan allows and no other writers.
- **Ref:** [Storage considerations for Azure Functions](https://learn.microsoft.com/en-us/azure/azure-functions/storage-considerations)

### AZ-FUNC-03 · Easy Auth authenticates but does not authorize, and has gaps
- **Applies to:** App Service, Functions and Container Apps using built-in authentication; code reading `X-MS-CLIENT-PRINCIPAL*` headers.
- **Threat:** With "Allow unauthenticated requests", excluded paths, or the default "any identity in the tenant", requests reach code that assumes the platform already decided access. Deployment slots and other ingress paths have their own auth settings and may have none. · STRIDE: S, E
- **Check:** `authsettingsV2`: `globalValidation.requireAuthentication`, `unauthenticatedClientAction`, `excludedPaths`, `defaultAuthorizationPolicy.allowedApplications`/`allowedPrincipals`, `allowedAudiences`; same settings on every slot. · Verify (read-only): `az webapp auth show -g <rg> -n <app>` (add `--slot <slot>` per slot)
- **Mitigated when:** Authentication is required on all paths and slots, allowed clients/audiences are explicit, and the code enforces roles or ownership from the principal claims.
- **Ref:** [Configure Microsoft Entra authentication for App Service](https://learn.microsoft.com/en-us/azure/app-service/configure-authentication-provider-aad)

### AZ-FUNC-04 · SCM/Kudu and publishing credentials as a side door
- **Applies to:** App Service and Function Apps; their `*.scm.azurewebsites.net` endpoint and deployment credentials.
- **Threat:** A leaked publish profile (basic auth) or an unrestricted SCM site lets the attacker deploy code, read environment variables and settings, and request managed identity tokens, even when the main site is locked down by access restrictions or a private front end. · STRIDE: E, T, I
- **Check:** `basicPublishingCredentialsPolicies` for `scm` and `ftp`; `scmIpSecurityRestrictionsUseMain` and SCM restrictions; publish profiles stored as CI secrets. · Verify (read-only): `az resource show --ids <siteResourceId>/basicPublishingCredentialsPolicies/scm --query properties.allow`
- **Mitigated when:** Basic publishing credentials are disabled, deployment uses Entra identities, and the SCM site has the same or stricter network restrictions as the main site.
- **Ref:** [Disable basic authentication in App Service deployments](https://learn.microsoft.com/en-us/azure/app-service/configure-basic-auth-disable)

## Data & secrets

### AZ-DATA-01 · Storage account keys bypass Entra RBAC
- **Applies to:** Storage account stores; principals and elements that hold a connection string or can list keys.
- **Threat:** The account key gives full read/write/delete on every blob, queue, table and file in the account, ignores role assignments and conditions, and is not tied to an identity in logs. Shared key access is still allowed unless explicitly turned off. · STRIDE: I, T, R, E
- **Check:** `allowSharedKeyAccess` not `false` (null means allowed); connection strings with `AccountKey=` in app settings or Key Vault; principals with `listKeys`. · Verify (read-only): `az storage account show -g <rg> -n <account> --query "{sharedKey:allowSharedKeyAccess, defaultToOAuth:defaultToOAuthAuthentication}"`
- **Mitigated when:** `allowSharedKeyAccess` is `false` and all clients use Entra identities with scoped data roles.
- **Ref:** [Prevent Shared Key authorization for a storage account](https://learn.microsoft.com/en-us/azure/storage/common/shared-key-authorization-prevent)

### AZ-DATA-02 · Long-lived or over-scoped SAS tokens
- **Applies to:** Flows where the system issues or consumes SAS URLs (uploads, downloads, partner integrations, `WEBSITE_RUN_FROM_PACKAGE`).
- **Threat:** An account or service SAS is a bearer secret signed with the account key. Once it leaks from a URL, log or client, it works until expiry and can only be revoked by rotating the key. It often covers a whole container or account with write/list rights. · STRIDE: I, T, R
- **Check:** Code generating SAS: type (account/service vs user delegation), expiry, permissions, resource scope, whether the path is user-influenced; missing SAS expiration policy. · Verify (read-only): `az storage account show -g <rg> -n <account> --query "{sasPolicy:sasPolicy, keyPolicy:keyPolicy}"`
- **Mitigated when:** Only short-lived user delegation SAS scoped to a single blob and minimal permissions are issued, by a narrowly scoped identity, and shared key access is disabled.
- **Ref:** [Grant limited access with shared access signatures](https://learn.microsoft.com/en-us/azure/storage/common/storage-sas-overview)

### AZ-DATA-03 · Cosmos DB account keys alongside data-plane RBAC
- **Applies to:** Cosmos DB stores and the elements connecting to them.
- **Threat:** Primary keys give full account-wide data access with no identity, and any principal with `listKeys` or `listConnectionStrings` on the control plane can obtain them. Data-plane role assignments at account scope are just as broad for a compromised app. · STRIDE: I, T, E
- **Check:** `disableLocalAuth` not `true`; connection strings with `AccountKey=`; `sqlRoleAssignments` scoped to `/` with the built-in Data Contributor role instead of a database or container. · Verify (read-only): `az cosmosdb show -g <rg> -n <account> --query "{localAuthDisabled:disableLocalAuth, publicAccess:publicNetworkAccess}"`; `az cosmosdb sql role assignment list -g <rg> -a <account>`
- **Mitigated when:** Local auth is disabled and each workload identity has a data-plane role scoped to the containers it needs.
- **Ref:** [Connect to Azure Cosmos DB using RBAC and Microsoft Entra ID](https://learn.microsoft.com/en-us/azure/cosmos-db/how-to-connect-role-based-access-control)

### AZ-DATA-04 · Azure SQL: "Allow Azure services" and over-privileged app logins
- **Applies to:** Azure SQL / PostgreSQL / MySQL stores and flows into them.
- **Threat:** The `0.0.0.0` firewall rule admits connections from every Azure customer's resources, leaving only the credential. The app often connects as server admin, `db_owner` or a SQL login with a password, so one injection or leaked string gives the whole database. · STRIDE: I, T, E
- **Check:** Firewall rule with start and end `0.0.0.0` (`AllowAllWindowsAzureIps`); `azureADOnlyAuthentication` false; app identity mapped to `db_owner` or the Entra admin. · Verify (read-only): `az sql server firewall-rule list -g <rg> -s <server> -o table`; `az sql server ad-only-auth get -g <rg> -n <server>`
- **Mitigated when:** Access is via private endpoint or specific VNet rules, Entra-only authentication is on, and the app's managed identity is a contained user with least-privilege database roles.
- **Ref:** [Azure SQL Database and Azure Synapse IP firewall rules](https://learn.microsoft.com/en-us/azure/azure-sql/database/firewall-configure?view=azuresql)

### AZ-DATA-05 · Key Vault: access-policy escalation and one vault for everything
- **Applies to:** Key Vault stores; principals with Contributor or `Microsoft.KeyVault/vaults/write`; vaults shared across apps or environments.
- **Threat:** In the legacy access-policy model, any Contributor on the vault can add an access policy for itself and read all secrets. In either model, a role or policy at vault scope lets one compromised app read every other app's secrets in a shared vault. · STRIDE: E, I
- **Check:** `enableRbacAuthorization` false (RBAC is the default only from API version 2026-02-01; older templates and existing vaults keep access policies); `accessPolicies` entries; Key Vault Secrets User assigned at vault scope on a shared vault. · Verify (read-only): `az keyvault show -n <vault> --query "{rbac:properties.enableRbacAuthorization, policies:properties.accessPolicies[].objectId, publicAccess:properties.publicNetworkAccess}"`
- **Mitigated when:** The vault uses Azure RBAC, there is one vault per app per environment (or roles are scoped to individual secrets), and vault-level write is limited to a deploy identity.
- **Ref:** [Azure RBAC vs. access policies in Key Vault](https://learn.microsoft.com/en-us/azure/key-vault/general/rbac-access-policy)

## Messaging & integration

### AZ-MSG-01 · Namespace-wide SAS keys or roles on Service Bus / Event Hubs
- **Applies to:** Service Bus and Event Hubs elements; flows where producers and consumers authenticate to them.
- **Threat:** An app using `RootManageSharedAccessKey` or a namespace-scoped Data Owner/Sender role can send forged messages to, and read from, every queue and topic in the namespace, so one compromised service can drive all the others. · STRIDE: S, T, I, E
- **Check:** `disableLocalAuth` not `true`; connection strings with `SharedAccessKeyName=RootManageSharedAccessKey`; data role assignments at namespace scope rather than a queue, topic or subscription. · Verify (read-only): `az servicebus namespace show -g <rg> -n <ns> --query disableLocalAuth`; `az servicebus namespace authorization-rule list -g <rg> --namespace-name <ns> --query "[].{name:name, rights:rights}"`
- **Mitigated when:** Local auth is disabled, and each identity has Sender or Receiver only on the specific entities it uses.
- **Ref:** [Disable local authentication with Azure Service Bus](https://learn.microsoft.com/en-us/azure/service-bus-messaging/disable-local-authentication)

### AZ-MSG-02 · Write access to a trigger source is permission to invoke
- **Applies to:** Functions, Logic Apps and Container Apps jobs triggered by Storage queues/blobs, Service Bus, Event Hubs or Cosmos change feed.
- **Threat:** These handlers have no edge auth. Anyone who can write to the source (account key, SAS upload URL, broad data role, another tenant-facing upload feature) makes the handler run with its managed identity on attacker-chosen input. · STRIDE: S, T, E
- **Check:** For each non-HTTP trigger, list every writer to the source, including SAS issued to clients and identities from AZ-DATA-01 and AZ-MSG-01; handler treats message fields (tenant id, user id, URLs, blob names) as trusted. · Verify (read-only): `az role assignment list --scope <triggerSourceResourceId> --include-inherited -o table`
- **Mitigated when:** Only the intended producer identity can write to the source, and the handler validates messages as untrusted input or verifies a producer signature.
- **Ref:** [Securing Azure Functions](https://learn.microsoft.com/en-us/azure/azure-functions/security-concepts)

### AZ-MSG-03 · Event Grid webhook handler accepts events from anyone
- **Applies to:** Flows from Event Grid to HTTP endpoints (Functions HTTP trigger, App Service, external webhooks).
- **Threat:** The subscription validation handshake proves only that the endpoint agreed to receive events, not who sends them. An attacker posts forged events (e.g. "blob created", "payment completed") straight to the public endpoint. · STRIDE: S, T
- **Check:** Webhook destinations without `azureActiveDirectoryTenantId`/`azureActiveDirectoryApplicationIdOrUri`; endpoints that are anonymous or protected only by a query-string secret; handler does not validate the bearer token. · Verify (read-only): `az eventgrid event-subscription list --source-resource-id <sourceResourceId> --query "[].{name:name, type:destination.endpointType, aadApp:destination.azureActiveDirectoryApplicationIdOrUri}"`
- **Mitigated when:** Delivery uses Entra-protected webhooks validated by the handler, or a non-HTTP destination (Function via Event Grid trigger, Service Bus, Storage queue) with managed identity delivery.
- **Ref:** [Secure webhook delivery with Microsoft Entra ID in Event Grid](https://learn.microsoft.com/en-us/azure/event-grid/secure-webhook-delivery)

### AZ-MSG-04 · Event subscriptions as a quiet exfiltration channel
- **Applies to:** Event sources (Storage accounts, Key Vault, resource groups, custom topics) and principals with `Microsoft.EventGrid/eventSubscriptions/write` on them.
- **Threat:** An attacker with write on the source adds a subscription that streams event data (blob names and URLs, custom payloads) to an endpoint they control, and it keeps running after their access is removed. · STRIDE: I
- **Check:** Subscriptions not defined in IaC; webhook destinations outside the organization; who holds EventGrid EventSubscription Contributor or Contributor on the source. · Verify (read-only): `az eventgrid event-subscription list --source-resource-id <sourceResourceId> -o table`
- **Mitigated when:** Event subscriptions are created only by the deploy identity, existing ones match IaC, and Azure Policy restricts allowed destination types or domains.
- **Ref:** [Authorizing access to Event Grid resources](https://learn.microsoft.com/en-us/azure/event-grid/security-authorization)

### AZ-MSG-05 · Logic Apps request trigger protected only by the SAS in its URL
- **Applies to:** Logic App workflows with an HTTP request trigger; flows into them.
- **Threat:** The callback URL carries a signature (`sig=`) that never expires by default. It ends up in configs, logs and tickets, and whoever has it can start the workflow and its connectors (mail, SQL, Graph) with chosen input. · STRIDE: S, E, R
- **Check:** `triggers.*.type: Request` with no `accessControl.triggers` IP rules or Entra authorization policies; callback URLs stored in other apps' settings; run history exposing inputs and outputs. · Verify (read-only): `az resource show --ids <workflowResourceId> --query "properties.accessControl"`
- **Mitigated when:** The trigger requires an Entra OAuth token (authorization policy or Easy Auth on Standard) with SAS disabled, or is reachable only via APIM/private endpoint, and secure inputs/outputs are set.
- **Ref:** [Secure access and data in Azure Logic Apps](https://learn.microsoft.com/en-us/azure/logic-apps/set-up-security-permissions)

## Network

### AZ-NET-01 · Private endpoint added, public endpoint still open
- **Applies to:** PaaS stores and apps (Storage, Key Vault, SQL, Cosmos DB, Service Bus, App Service, ACR) drawn inside a `network` boundary.
- **Threat:** A private endpoint does not close the public endpoint. The resource is still reachable from the internet with any valid key, SAS or token, so the VNet boundary in the diagram is not real. Private endpoint connections approved from other subscriptions add a further inbound path. · STRIDE: I, S
- **Check:** `publicNetworkAccess` not `Disabled` and `networkAcls.defaultAction: Allow`; private endpoint connections not created by this IaC. · Verify (read-only): `az resource show --ids <resourceId> --query "{public:properties.publicNetworkAccess, defaultAction:properties.networkAcls.defaultAction}"`; `az network private-endpoint-connection list --id <resourceId> -o table`
- **Mitigated when:** Public network access is disabled (or default-deny with a short explicit allow-list), verified on the deployed resource, and only expected private endpoint connections are approved.
- **Ref:** [What is a private endpoint?](https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-overview)

### AZ-NET-02 · "Azure" is treated as a trusted network
- **Applies to:** NSG, firewall and PaaS access rules using service tags (`AzureCloud`, `AppService`, `ApiManagement`, `AzureFrontDoor.Backend`), "Allow Azure services", or allow-listed shared outbound IPs of App Service/Functions.
- **Threat:** These ranges include every other Azure customer. An attacker runs their own VM, Function or APIM instance in the same range and passes the network control. · STRIDE: S, E
- **Check:** Inbound rules whose source is a broad service tag or a multi-tenant platform's IPs without an additional identity check; partner allow-lists containing non-dedicated outbound IPs. · Verify (read-only): `az network nsg rule list -g <rg> --nsg-name <nsg> --query "[?direction=='Inbound' && access=='Allow'].{name:name, src:sourceAddressPrefix, ports:destinationPortRange}"`
- **Mitigated when:** Network rules use private endpoints, specific subnets or dedicated IPs (NAT gateway), and service-tag rules are always paired with authentication of the caller.
- **Ref:** [Azure service tags overview](https://learn.microsoft.com/en-us/azure/virtual-network/service-tags-overview)

### AZ-NET-03 · Origin behind Front Door or Application Gateway not locked to it
- **Applies to:** Flows from Front Door / Application Gateway (WAF) to App Service, Functions, Container Apps, APIM or Storage origins.
- **Threat:** The attacker finds the origin hostname and calls it directly, or routes through their own Front Door profile (same service tag), bypassing WAF rules, geo-filtering and any auth done at the edge. · STRIDE: S, T, E
- **Check:** Origin access restrictions limited to `AzureFrontDoor.Backend` and the `X-Azure-FDID` header matching this profile's id, or Private Link origin; origin still public otherwise. · Verify (read-only): `az webapp config access-restriction show -g <rg> -n <app> --query "ipSecurityRestrictions[].{name:name, tag:ipAddress, headers:headers}"`
- **Mitigated when:** The origin is reachable only by Private Link from the edge, or restricts by service tag and this profile's Front Door ID, and the origin does not rely on the edge for authentication.
- **Ref:** [Secure traffic to Azure Front Door origins](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security)

### AZ-NET-04 · No tenant-aware egress control: exfiltration to the attacker's own Azure resources
- **Applies to:** Outbound flows from compute in a `network` boundary to Storage, Key Vault, Service Bus and similar; Functions/App Service without VNet integration.
- **Threat:** Compromised code copies data to a storage account or event hub in the attacker's tenant. Service endpoints, FQDN allow-lists such as `*.blob.core.windows.net` and service-tag egress rules permit this because they do not distinguish whose account it is. · STRIDE: I
- **Check:** Egress allowed to whole service tags or wildcard service FQDNs; service endpoints without service endpoint policies; no network security perimeter; apps with unrestricted outbound (no `vnetRouteAllEnabled`). · Verify (read-only): `az network vnet subnet show -g <rg> --vnet-name <vnet> -n <subnet> --query "{endpoints:serviceEndpoints[].service, policies:serviceEndpointPolicies[].id, nat:natGateway.id}"`
- **Mitigated when:** Egress to Azure services goes only through private endpoints to named resources, or through service endpoint policies / a network security perimeter that names the allowed accounts.
- **Ref:** [Virtual network service endpoint policies](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-service-endpoint-policies-overview)

### AZ-NET-05 · Dangling DNS and subdomain takeover
- **Applies to:** Custom domains pointing (CNAME) at App Service, Front Door, Traffic Manager, Storage static sites, APIM or Container Apps; environments that are created and deleted often.
- **Threat:** After the Azure resource is deleted the DNS record remains. The attacker registers the freed name, serves content on your domain, and collects cookies, OAuth redirects and CORS-trusted requests. · STRIDE: S, I
- **Check:** DNS records managed separately from the resources they target; redirect URIs and CORS origins that list hostnames with no live resource; no domain verification id on custom domain bindings. · Verify (read-only): `az network dns record-set cname list -g <rg> -z <zone> --query "[].{name:name, target:CNAMERecord.cname}"`
- **Mitigated when:** DNS records are created and removed in the same deployment as the resource (or use alias records), and stale redirect URIs and CORS origins are removed with them.
- **Ref:** [Prevent dangling DNS entries and avoid subdomain takeover](https://learn.microsoft.com/en-us/azure/security/fundamentals/subdomain-takeover)

## Governance & tenancy

### AZ-GOV-01 · Access inherited from management groups and tenant root
- **Applies to:** `org` and `org-unit` boundaries above the subscription in scope; principals not visible in the workload's IaC.
- **Threat:** Role assignments at a management group or root (`/`) flow down into the production subscription. A platform pipeline, a forgotten service principal, or a Global Administrator using "elevate access" has Owner-equivalent rights that the model does not show. · STRIDE: E
- **Check:** Assignments above subscription scope, especially Owner, Contributor and User Access Administrator to service principals or large groups; standing rather than PIM-eligible assignments. · Verify (read-only): `az role assignment list --scope /subscriptions/<subId> --include-inherited --query "[?scope!='/subscriptions/<subId>'].{who:principalName, type:principalType, role:roleDefinitionName, scope:scope}"`
- **Mitigated when:** Inherited privileged assignments are few, PIM-eligible, held by known identities, and recorded as principals in the model.
- **Ref:** [Elevate access to manage all Azure subscriptions and management groups](https://learn.microsoft.com/en-us/azure/role-based-access-control/elevate-access-global-admin)

### AZ-GOV-02 · Azure Policy assumed to be a guardrail when it is not enforcing
- **Applies to:** Any threat whose stated existing control is "policy prevents this"; `account` and `org-unit` boundaries.
- **Threat:** The policy is in audit effect, `DoNotEnforce` mode, excludes the scope, or has an exemption, so the insecure configuration it is supposed to block can be deployed. Identities with Resource Policy Contributor or Owner can add an exemption themselves. · STRIDE: T, E
- **Check:** Assignment `enforcementMode`, effect parameter, `notScopes`; `Microsoft.Authorization/policyExemptions`; who can write assignments and exemptions. · Verify (read-only): `az policy assignment list --scope <scope> --disable-scope-strict-match --query "[].{name:displayName, mode:enforcementMode, notScopes:notScopes}"`; `az policy exemption list --scope <scope>`
- **Mitigated when:** The relevant policy has a deny (or enforced modify/deployIfNotExists) effect on this scope, with no exemption covering the resource, confirmed on the live assignment.
- **Ref:** [Azure Policy exemption structure](https://learn.microsoft.com/en-us/azure/governance/policy/concepts/exemption-structure)

### AZ-GOV-03 · External parties with standing access: Lighthouse, partners and guests
- **Applies to:** `account` boundary; principals from other tenants (managed service providers, CSP partners, B2B guests).
- **Threat:** A compromise of the provider's tenant gives the attacker the delegated roles in your subscription. These assignments live outside your IaC, are not subject to your Conditional Access in the same way, and are easy to forget. · STRIDE: E, S
- **Check:** Azure Lighthouse registration assignments and their roles; role assignments to guest users or foreign service principals; partner admin relationships. · Verify (read-only): `az managedservices assignment list --include-definition true`; `az role assignment list --all --query "[?principalType=='ForeignGroup' || contains(principalName || '', '#EXT#')]"`
- **Mitigated when:** External access is limited to least-privilege roles at narrow scope, eligible (just-in-time) rather than permanent, and each external principal is listed in the model.
- **Ref:** [Tenants, users, and roles in Azure Lighthouse scenarios](https://learn.microsoft.com/en-us/azure/lighthouse/concepts/tenants-users-roles)

## Logging & detection

### AZ-LOG-01 · Data-plane access is not logged unless diagnostic settings exist
- **Applies to:** Stores and messaging elements holding `pii`, `secret` or `payment` data (Storage, Key Vault, Cosmos DB, SQL, Service Bus).
- **Threat:** The Activity Log records only control-plane operations. Reads of blobs, secrets and documents with a stolen key, SAS or token leave no record, so the breach cannot be detected or scoped. A Contributor can also delete the diagnostic setting. · STRIDE: R, I
- **Check:** `Microsoft.Insights/diagnosticSettings` per resource (and per storage sub-service: blob, queue, table, file) with read/audit categories, sent to a workspace the workload identities cannot modify. · Verify (read-only): `az monitor diagnostic-settings list --resource <resourceId> --query "[].{name:name, logs:logs[?enabled].category, ws:workspaceId}"`
- **Mitigated when:** Read and write data-plane logs for sensitive stores go to a central workspace in a separate subscription, and removal of diagnostic settings is denied or alerted.
- **Ref:** [Diagnostic settings in Azure Monitor](https://learn.microsoft.com/en-us/azure/azure-monitor/data-collection/diagnostic-settings)

### AZ-LOG-02 · Workload identity sign-ins and Graph activity are not collected
- **Applies to:** Principals (managed identities, service principals, federated CI identities) and the `org` (tenant) boundary.
- **Threat:** A stolen managed identity token or a federated credential abused from an unexpected repository appears only in service principal / managed identity sign-in logs, which are not exported or retained by default, so the misuse goes unseen. · STRIDE: R, S
- **Check:** Entra diagnostic settings exporting `ServicePrincipalSignInLogs`, `ManagedIdentitySignInLogs`, `AuditLogs` and `MicrosoftGraphActivityLogs`; alerts on new credentials or federated credentials on apps. · Verify (read-only): `az rest --method get --url "https://management.azure.com/providers/microsoft.aadiam/diagnosticSettings?api-version=2017-04-01-preview"`
- **Mitigated when:** Those categories are exported to the SIEM/workspace with retention, and there is detection on credential additions and anomalous workload sign-ins.
- **Ref:** [Configure Microsoft Entra diagnostic settings](https://learn.microsoft.com/en-us/entra/identity/monitoring-health/howto-configure-diagnostic-settings)

### AZ-LOG-03 · Secrets and personal data flow into telemetry, and telemetry can be forged
- **Applies to:** Application Insights / Log Analytics elements; APIM diagnostics; flows carrying tokens, SAS URLs or `pii`.
- **Threat:** APIM and app diagnostics capture headers, query strings (`?code=`, `sig=`) and bodies, so workspace readers obtain live credentials and personal data. The Application Insights connection string is not a secret, so anyone can inject false telemetry unless local auth is off. · STRIDE: I, R, T
- **Check:** APIM diagnostic `headers`/`body.bytes` settings; request and dependency logging of URLs; broad Log Analytics Reader at workspace scope; Application Insights `DisableLocalAuth` false. · Verify (read-only): `az resource show --ids <appInsightsResourceId> --query "properties.{localAuthDisabled:DisableLocalAuth, workspace:WorkspaceResourceId}"`
- **Mitigated when:** Sensitive headers, query parameters and bodies are excluded or masked, workspace access is table- or resource-scoped, and ingestion requires Entra authentication.
- **Ref:** [Microsoft Entra authentication for Application Insights](https://learn.microsoft.com/en-us/azure/azure-monitor/app/azure-ad-authentication)

## CI/CD & deployment

### AZ-CICD-01 · Federated credential with loose subject matching
- **Applies to:** Principals whose `trust` is a federated identity credential for GitHub Actions, GitLab, Terraform Cloud or Azure DevOps.
- **Threat:** The subject matches any branch, pull requests, or a wildcard (flexible credentials with `claimsMatchingExpression`), so anyone who can push a branch or open a PR runs a workflow that logs in as the production deploy identity. The same identity is often used for both PR "plan" and main "apply". · STRIDE: S, E
- **Check:** `subject` values such as `repo:<org>/<repo>:pull_request` or `ref:refs/heads/*`; expressions using `matches` with `*`; `environment:` subjects whose GitHub environment has no protection rules; name-based subjects that survive a repo rename or transfer. · Verify (read-only): `az identity federated-credential list -g <rg> --identity-name <identity>`; for app registrations (the CLI cannot read flexible credentials): `az rest --method get --url "https://graph.microsoft.com/beta/applications/<appObjectId>/federatedIdentityCredentials"`
- **Mitigated when:** Privileged identities trust only a protected environment or protected branch subject (plus immutable repository id for flexible credentials), and PR/plan jobs use a separate read-only identity.
- **Ref:** [Flexible federated identity credentials](https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-flexible-federated-identity-credentials)

### AZ-CICD-02 · Azure DevOps service connection usable by any pipeline
- **Applies to:** Azure DevOps service connections (principals) that deploy to the environment in scope.
- **Threat:** A connection with "grant access to all pipelines", or shared across projects, lets anyone who can edit or add a pipeline YAML (including on a feature branch) run arbitrary commands as the production deploy identity. · STRIDE: E, T
- **Check:** Connection scope (subscription or management group vs resource group), pipeline permissions, approvals and branch-control checks, project sharing; secret-based connections instead of workload identity federation. · Verify (read-only): `az devops service-endpoint list --org <orgUrl> -p <project> --query "[].{name:name, shared:isShared, scheme:authorization.scheme, scope:data.scopeLevel}"`
- **Mitigated when:** The connection is restricted to named pipelines, protected by approval and branch-control checks, uses workload identity federation, and its identity is scoped to the target resource group.
- **Ref:** [Secure access to pipeline resources in Azure Pipelines](https://learn.microsoft.com/en-us/azure/devops/pipelines/security/resources?view=azure-devops)

### AZ-CICD-03 · Secrets exposed through deployment history and state
- **Applies to:** ARM/Bicep deployments, Terraform state stores, and principals with Reader on the resource group or subscription.
- **Threat:** Parameters not marked secure, and all outputs, are kept in deployment history and readable with plain Reader. Terraform state in a storage account holds keys and connection strings in clear text for anyone with blob read. · STRIDE: I
- **Check:** Bicep/ARM params without `@secure()` / `securestring`; outputs returning `listKeys()` or connection strings; state backend access (see AZ-DATA-01) and who has Reader. · Verify (read-only): `az deployment group list -g <rg> --query "[].{name:name, time:properties.timestamp, outputs:properties.outputs && keys(properties.outputs)}"` (list output names only; do not store values)
- **Mitigated when:** Secrets are passed as secure parameters or Key Vault references and never output, and the state store is a dedicated account with identity-only access for the deploy identity.
- **Ref:** [Manage secrets by using Bicep](https://learn.microsoft.com/en-us/azure/azure-resource-manager/bicep/scenarios-secrets)

### AZ-CICD-04 · Container registry as an unguarded path to production code
- **Applies to:** Azure Container Registry elements and the Container Apps, App Service, Functions and AKS workloads that pull from them.
- **Threat:** Anyone with AcrPush, the admin user password or a broad token overwrites a mutable tag (`:latest`, `:prod`). The workload pulls it on next restart or scale-out and runs the attacker's image with the workload's managed identity. · STRIDE: T, E
- **Check:** Workloads referencing tags rather than digests; `adminUserEnabled: true`; push rights for dev identities or PR pipelines on the registry used by prod; one registry shared across environments with no repository-scoped permissions. · Verify (read-only): `az acr show -n <registry> --query "{admin:adminUserEnabled, publicAccess:publicNetworkAccess, anonymousPull:anonymousPullEnabled}"`; `az role assignment list --scope <registryResourceId> --include-inherited -o table`
- **Mitigated when:** Production deploys by digest (or locked, immutable tags), only the release pipeline identity can push to production repositories, and the admin user is disabled.
- **Ref:** [Lock a container image in an Azure container registry](https://learn.microsoft.com/en-us/azure/container-registry/container-registry-image-lock)

## Containers

### AZ-CONT-01 · AKS pods reach identities that were not meant for them
- **Applies to:** `cluster` and `namespace` boundaries; principals federated to Kubernetes service accounts; the node (kubelet) identity.
- **Threat:** A workload identity credential trusts `system:serviceaccount:<ns>:<sa>`, so anyone who can create a pod in that namespace with that service account gets the Azure identity. Any pod that can reach IMDS (169.254.169.254) can get tokens for the node's kubelet identity and other identities attached to the scale set. · STRIDE: E, S
- **Check:** Federated credential subjects versus who has pod-create rights in that namespace; roles on the kubelet identity beyond AcrPull; identities attached to node pools; no network policy or IMDS restriction blocking pod access to IMDS. · Verify (read-only): `az aks show -g <rg> -n <cluster> --query "{kubelet:identityProfile.kubeletidentity.objectId, workloadIdentity:securityProfile.workloadIdentity.enabled, networkPolicy:networkProfile.networkPolicy}"`
- **Mitigated when:** Each workload has its own service account and identity, namespace RBAC limits who can use it, node identities carry only AcrPull, and pod egress to IMDS is blocked.
- **Ref:** [Use Microsoft Entra Workload ID with AKS](https://learn.microsoft.com/en-us/azure/aks/workload-identity-overview)

### AZ-CONT-02 · AKS local admin credentials bypass Entra and Kubernetes RBAC
- **Applies to:** AKS clusters; principals with Contributor or Azure Kubernetes Service Cluster Admin Role on the cluster resource.
- **Threat:** Local accounts are enabled by default. Anyone allowed `listClusterAdminCredential` downloads a static cluster-admin certificate that ignores Entra Conditional Access and group-based RBAC, and its use is not attributable to a person. · STRIDE: E, R
- **Check:** `disableLocalAccounts` not `true`; role assignments including `Microsoft.ContainerService/managedClusters/listClusterAdminCredential/action`; public API server without authorized IP ranges. · Verify (read-only): `az aks show -g <rg> -n <cluster> --query "{localDisabled:disableLocalAccounts, azureRbac:aadProfile.enableAzureRbac, privateApi:apiServerAccessProfile.enablePrivateCluster, ipRanges:apiServerAccessProfile.authorizedIpRanges}"`
- **Mitigated when:** Local accounts are disabled, cluster access goes through Entra with Azure RBAC or group-bound Kubernetes RBAC, and the API server is private or IP-restricted.
- **Ref:** [Manage local accounts with AKS-managed Microsoft Entra integration](https://learn.microsoft.com/en-us/azure/aks/local-accounts)

### AZ-CONT-03 · Container Apps: "internal" ingress is not authentication
- **Applies to:** Container Apps and their environment (model the environment as a boundary); app-to-app flows inside it.
- **Threat:** Internal ingress limits reachability to the environment (and its VNet), not to a specific caller. Every other app in the environment, including a compromised or lower-trust one, can call the service, and services often skip auth because they are "internal". An app left on external ingress is on the internet. · STRIDE: S, E
- **Check:** `ingress.external` per app; apps of different trust levels or tenants in one environment; no Easy Auth, mTLS or token validation on internal apps; environment `vnetConfiguration.internal`. · Verify (read-only): `az containerapp show -g <rg> -n <app> --query "properties.configuration.ingress.{external:external, clientCert:clientCertificateMode, ipRules:ipSecurityRestrictions}"`
- **Mitigated when:** Internal services authenticate callers (managed identity tokens or mTLS), and workloads with different trust levels run in separate environments.
- **Ref:** [Ingress in Azure Container Apps](https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview)
