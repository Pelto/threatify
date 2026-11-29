# AWS threat checklist

> Short and curated: design-level threats commonly missed in AWS systems. Not a compliance benchmark.
> Use with core.md. Last reviewed: 2026-11-29.

## Identity & IAM

### AWS-IAM-01 · PassRole plus create-compute escalation
- **Applies to:** Principals (deploy roles, developer roles, automation) that hold `iam:PassRole` and can create or configure compute: Lambda, ECS tasks, EC2, Glue, CodeBuild, CloudFormation, Step Functions, EventBridge Scheduler.
- **Threat:** The principal creates a function, task or stack, passes it a more privileged role, and runs its own code as that role. Its own policy never needed the target permissions. · STRIDE: E
- **Check:** `iam:PassRole` with `Resource: "*"` or a broad role-name prefix, and no `iam:PassedToService` condition, next to `lambda:CreateFunction`, `ecs:RunTask`, `cloudformation:CreateStack` and similar. · Verify (read-only): `aws iam simulate-principal-policy --policy-source-arn <principal-arn> --action-names iam:PassRole --resource-arns <privileged-role-arn>`
- **Mitigated when:** `iam:PassRole` names specific role ARNs, carries `iam:PassedToService`, and none of the passable roles is more privileged than the principal is meant to be.
- **Ref:** [Grant a user permissions to pass a role to an AWS service](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html)

### AWS-IAM-02 · Taking over a role through compute that already holds it
- **Applies to:** Principals that can change existing compute: `lambda:UpdateFunctionCode`, `lambda:UpdateFunctionConfiguration` (layers, env), `ecs:ExecuteCommand`, `ecs:RunTask` with overrides, `ssm:SendCommand`/`StartSession`, `codebuild:StartBuild` with buildspec override.
- **Threat:** No `iam:PassRole` is needed. The attacker replaces the code or opens a shell on a workload that already runs as a privileged role, and reads its credentials. · STRIDE: E, T
- **Check:** Which principals other than the deploy role have these actions on the in-scope functions, tasks and instances; wildcards on `lambda:*`, `ecs:*`, `ssm:*`. · Verify (read-only): `aws iam simulate-principal-policy --policy-source-arn <principal-arn> --action-names lambda:UpdateFunctionCode ecs:ExecuteCommand ssm:SendCommand --resource-arns <resource-arn>`
- **Mitigated when:** Only the deploy path can modify code and configuration of each workload, ECS Exec and SSM access are off or scoped by resource and tag, and code signing or image digests pin what runs.
- **Ref:** [AWS IAM Privilege Escalation – Methods and Mitigation (Rhino Security Labs)](https://rhinosecuritylabs.com/aws/aws-privilege-escalation-methods-mitigation/)

### AWS-IAM-03 · IAM-write permissions without a permissions boundary
- **Applies to:** Deploy roles and platform roles that create or edit roles and policies for the application (`iam:CreateRole`, `AttachRolePolicy`, `PutRolePolicy`, `CreatePolicyVersion`, `UpdateAssumeRolePolicy`).
- **Threat:** Anyone who controls the role (a pipeline, a compromised build, a developer) grants themselves or a new role administrator access, or rewrites a trust policy to let an outside principal in. · STRIDE: E
- **Check:** IAM write actions on `Resource: "*"` with no `iam:PermissionsBoundary` condition; roles created by IaC with no boundary attached. · Verify (read-only): `aws iam get-role --role-name <role> --query 'Role.PermissionsBoundary'`
- **Mitigated when:** IAM write actions are conditioned on `iam:PermissionsBoundary`, the boundary itself can't be edited or detached by that role, and role paths or names are restricted.
- **Ref:** [Permissions boundaries for IAM entities](https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_boundaries.html)

### AWS-IAM-04 · Cross-account role for a third party without ExternalId
- **Applies to:** Roles whose trust policy names another organization's account (SaaS monitoring, CI, security tooling, a partner).
- **Threat:** Another customer of the same vendor gives the vendor this role's ARN. The vendor, acting as a confused deputy, assumes the role on the attacker's behalf. · STRIDE: S, E
- **Check:** Trust policies with an external account principal and no `sts:ExternalId` condition, or an ExternalId that the customer chose instead of the vendor generating it per tenant. · Verify (read-only): `aws iam get-role --role-name <role> --query 'Role.AssumeRolePolicyDocument'`
- **Mitigated when:** The trust policy requires a vendor-generated, per-customer `sts:ExternalId` and names the vendor's specific role, not its account root.
- **Ref:** [The confused deputy problem](https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html)

### AWS-IAM-05 · Service principal allowed without SourceArn or SourceAccount
- **Applies to:** Resource policies and role trust policies that allow an AWS service principal: Lambda permissions, SNS/SQS policies, KMS key policies, S3 bucket policies for log delivery, roles assumed by services.
- **Threat:** An attacker configures the same AWS service in their own account to act on this resource. Example: their S3 bucket or SNS topic invokes this Lambda, or their CloudTrail writes into this bucket. · STRIDE: S, T
- **Check:** Statements with `Principal: {Service: ...}` and no `aws:SourceArn`, `aws:SourceAccount` or `aws:SourceOrgID` condition. · Verify (read-only): `aws lambda get-policy --function-name <fn>`
- **Mitigated when:** Every service-principal statement is pinned with `aws:SourceArn` (preferred) or `aws:SourceAccount`.
- **Ref:** [The confused deputy problem](https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html)

### AWS-IAM-06 · Trust policy that trusts a whole account or a wildcard
- **Applies to:** Roles whose trust policy principal is `arn:aws:iam::<account>:root`, `"*"`, or a wildcard held back only by a condition.
- **Threat:** Trusting an account root delegates the decision to that account: any principal there with `sts:AssumeRole` on `*` can assume the role, including a compromised low-value workload. · STRIDE: E, S
- **Check:** Trust principals that are account roots, especially for deploy, admin and data-access roles; conditions that can be satisfied by the attacker (`aws:PrincipalTag` they can set, `StringLike` wildcards). · Verify (read-only): `aws iam get-role --role-name <role> --query 'Role.AssumeRolePolicyDocument'`
- **Mitigated when:** The trust policy names specific role ARNs (or uses `aws:PrincipalArn` with exact values), and the trusted account limits who holds `sts:AssumeRole` on this role.
- **Ref:** [AWS JSON policy elements: Principal](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_principal.html)

### AWS-IAM-07 · Resource policy grants access the identity side never intended
- **Applies to:** Stores and services with resource policies (S3, KMS, SQS, SNS, Secrets Manager, Lambda, DynamoDB) and the principals named in them.
- **Threat:** Within one account, an Allow in a resource policy is enough by itself. A principal with no identity policy for the resource still gets in, and a grant to a role-session or user ARN is not limited by a permissions boundary. · STRIDE: E, I
- **Check:** Resource policies with `Principal: "*"` plus a weak condition, account-root principals, or broad `aws:PrincipalOrgID` grants; compare against the list of principals the model says should reach the store. · Verify (read-only): `aws accessanalyzer list-findings --analyzer-arn <analyzer-arn>`
- **Mitigated when:** Each resource policy names the specific roles that need access, and sensitive resources carry an explicit Deny for everything except those roles (`aws:PrincipalArn` with `StringNotLike`/`ArnNotLike`).
- **Ref:** [Policy evaluation logic](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html)

## Cognito

### AWS-COG-01 · Open self-sign-up makes "authenticated" mean "anyone"
- **Applies to:** Cognito user pools used as the authn source for an API or identity pool, especially internal or B2B apps.
- **Threat:** An attacker calls the `SignUp` API directly with the public app client id, even when the UI has no sign-up page, and gets valid tokens that the API accepts as an authenticated user. · STRIDE: S, E
- **Check:** `AdminCreateUserConfig.AllowAdminCreateUserOnly` is false or unset; no pre sign-up trigger restricting domains; authorizers and backends that check only "token is valid". · Verify (read-only): `aws cognito-idp describe-user-pool --user-pool-id <pool-id> --query 'UserPool.AdminCreateUserConfig'`
- **Mitigated when:** Self-sign-up is disabled, or the backend authorizes on group membership or a server-set attribute, not on token validity alone.
- **Ref:** [Signing up and confirming user accounts](https://docs.aws.amazon.com/cognito/latest/developerguide/signing-up-users-in-your-app.html)

### AWS-COG-02 · Authorization on attributes the user can write
- **Applies to:** Backends, authorizers and identity-pool role mappings that read `custom:tenant_id`, `custom:role`, `email` or similar claims from Cognito tokens.
- **Threat:** By default an app client can write every standard and custom attribute. A user calls `UpdateUserAttributes` with their own access token, sets the tenant or role, and the next token carries it. An unverified `email` change enables account takeover where email is the identity key. · STRIDE: E, S, T
- **Check:** App clients with no `WriteAttributes` set; authz attributes declared mutable; code that keys users on `email` instead of `sub` or ignores `email_verified`. · Verify (read-only): `aws cognito-idp describe-user-pool-client --user-pool-id <pool-id> --client-id <client-id> --query 'UserPoolClient.WriteAttributes'`
- **Mitigated when:** Authz attributes are excluded from `WriteAttributes` on every app client in the pool (attributes are shared across clients), or authz data lives in groups or a server-side store keyed on `sub`.
- **Ref:** [Working with user attributes](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html)

### AWS-COG-03 · Token-type and app-client confusion on a shared pool
- **Applies to:** APIs fronted by a Cognito or JWT authorizer where the user pool has more than one app client (web, mobile, machine-to-machine, another product).
- **Threat:** A token issued to a different app client, or an ID token where an access token is expected, passes validation because only the issuer and signature are checked. A client-credentials token from an M2M client is accepted as a user. · STRIDE: S, E
- **Check:** REST Cognito authorizers with no scopes on the method (these accept ID tokens from any client in the pool); JWT authorizers whose `Audience` lists every client; custom verifiers that skip `token_use`, `aud`/`client_id`. · Verify (read-only): `aws apigatewayv2 get-authorizers --api-id <api-id>`
- **Mitigated when:** The authorizer pins the expected client ids, requires scopes per route, and custom code checks `token_use` and `client_id`.
- **Ref:** [Verifying JSON web tokens](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html)

### AWS-COG-04 · Identity pool hands AWS credentials to guests or the wrong role
- **Applies to:** Cognito identity pools and the IAM roles they vend to browsers and mobile apps.
- **Threat:** Anyone on the internet obtains credentials for the unauthenticated role, or an authenticated user is mapped to a privileged role through a claim they control or an ambiguous rule that falls back to a broad default. · STRIDE: E, I
- **Check:** `AllowUnauthenticatedIdentities: true`; the permissions of the unauth and default auth roles; role-mapping rules on writable claims; role trust policies missing the `cognito-identity.amazonaws.com:aud` and `amr` conditions. · Verify (read-only): `aws cognito-identity get-identity-pool-roles --identity-pool-id <pool-id>`
- **Mitigated when:** Guest access is off or its role is close to empty, role mapping uses groups or server-set claims with `AmbiguousRoleResolution: Deny`, and policies scope data per identity with `${cognito-identity.amazonaws.com:sub}`.
- **Ref:** [Using role-based access control](https://docs.aws.amazon.com/cognito/latest/developerguide/role-based-access-control.html)

## API Gateway

### AWS-APIGW-01 · Lambda authorizer cache reuses a policy across routes and callers
- **Applies to:** REST and HTTP APIs with a Lambda authorizer and `authorizerResultTtlInSeconds` > 0 (REST default is 300).
- **Threat:** The cache key is the identity source only. A policy built for the first route a token hit is replayed for other routes, so a caller reaches routes it shouldn't, or the authorizer keys on a header while deciding on path, tenant or method. Revoked tokens stay valid for the TTL. · STRIDE: E, S
- **Check:** Authorizer TTL; identity sources versus the inputs the authorizer code actually uses; whether the returned policy covers the whole API or only `event.methodArn`. · Verify (read-only): `aws apigateway get-authorizers --rest-api-id <api-id>`
- **Mitigated when:** The authorizer returns a policy valid for every route the caller may use, every decision input is in the identity sources, and the TTL is no longer than the acceptable revocation lag (or 0).
- **Ref:** [Configure an API Gateway Lambda authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/configure-api-gateway-lambda-authorization.html)

### AWS-APIGW-02 · Routes that silently have no authorizer
- **Applies to:** Every route or method of an in-scope API, including `$default`, `{proxy+}`, `ANY`, `OPTIONS` and routes added after the first design.
- **Threat:** Authorization is per route and defaults to `NONE`. A new or catch-all route is published without the authorizer and exposes the integration to unauthenticated callers. · STRIDE: S, E
- **Check:** Routes with `AuthorizationType: NONE`; whether IaC sets a default authorizer; greedy routes that shadow protected ones. · Verify (read-only): `aws apigatewayv2 get-routes --api-id <api-id> --query 'Items[].[RouteKey,AuthorizationType,AuthorizerId]'` (REST: `aws apigateway get-resources --rest-api-id <api-id> --embed methods`)
- **Mitigated when:** A default authorizer is set in IaC, every `NONE` route is listed and intentionally public, and the integration doesn't trust authorizer context on those routes.
- **Ref:** [Control and manage access to HTTP APIs in API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-access-control.html)

### AWS-APIGW-03 · JWT validation is offline, so sign-out and disable don't take effect
- **Applies to:** Flows authenticated by an HTTP API JWT authorizer, a REST Cognito authorizer, or a Lambda authorizer that verifies signatures locally.
- **Threat:** A stolen access token, or one belonging to a disabled or signed-out user, is accepted until `exp`. API Gateway checks signature, `iss`, `aud`/`client_id`, time and scopes, and never asks the issuer about revocation. · STRIDE: S, E
- **Check:** Access-token lifetime on the app client; whether any component checks revocation; whether sensitive operations rely on the token alone. · Verify (read-only): `aws cognito-idp describe-user-pool-client --user-pool-id <pool-id> --client-id <client-id> --query 'UserPoolClient.[AccessTokenValidity,TokenValidityUnits,EnableTokenRevocation]'`
- **Mitigated when:** Access tokens are short-lived (minutes), and high-risk operations re-check user state server-side or use an authorizer that consults a deny list.
- **Ref:** [Ending user sessions with token revocation](https://docs.aws.amazon.com/cognito/latest/developerguide/token-revocation.html)

### AWS-APIGW-04 · Default execute-api endpoint bypasses the intended front door
- **Applies to:** APIs meant to be reached only through a custom domain, CloudFront, WAF or mTLS.
- **Threat:** The attacker calls `https://<api-id>.execute-api.<region>.amazonaws.com` directly and skips the WAF rules, mTLS, geo restrictions or edge auth attached to the custom domain or distribution. · STRIDE: S, T, D
- **Check:** `disableExecuteApiEndpoint` is false or unset; WAF associated with CloudFront only and not with the API stage. · Verify (read-only): `aws apigateway get-rest-api --rest-api-id <api-id> --query disableExecuteApiEndpoint` (HTTP: `aws apigatewayv2 get-api --api-id <api-id> --query DisableExecuteApiEndpoint`)
- **Mitigated when:** The default endpoint is disabled, or the API itself enforces the same controls (WAF on the stage, authorizer, resource policy).
- **Ref:** [Disable the default endpoint for REST APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-disable-default-endpoint.html)

### AWS-APIGW-05 · Private API or IAM-auth API open to more callers than intended
- **Applies to:** Private REST APIs, and APIs using `AWS_IAM` authorization with a resource policy.
- **Threat:** A private API is reachable from any `execute-api` VPC endpoint the resource policy admits, including endpoints in other accounts. With `AWS_IAM`, a same-account caller needs an Allow in the identity policy or the resource policy, not both, so a broad resource policy lets in principals nobody granted. · STRIDE: S, E
- **Check:** Resource policies with `Principal: "*"` and no `aws:SourceVpce`/`aws:SourceVpc` condition; "private" treated as the only auth on the flow. · Verify (read-only): `aws apigateway get-rest-api --rest-api-id <api-id> --query policy`
- **Mitigated when:** The resource policy pins specific VPC endpoint ids (and principals where IAM auth is used), and the API still authenticates callers.
- **Ref:** [How API Gateway resource policies affect authorization workflow](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-authorization-flow.html)

## Lambda

### AWS-LAMBDA-01 · Backend function is invocable around the API's auth
- **Applies to:** Lambda integrations that trust `requestContext.authorizer` or assume "the gateway already authenticated this".
- **Threat:** The attacker reaches the function by another path: a function URL with `AuthType: NONE`, a second API or stage, an over-broad resource policy, or another role with `lambda:InvokeFunction`. The caller forges the event, including the authorizer context. · STRIDE: S, E
- **Check:** Function URLs; resource-policy statements without `aws:SourceArn` scoped to the API, stage and route; roles with `lambda:InvokeFunction` on `*`. · Verify (read-only): `aws lambda get-policy --function-name <fn>` and `aws lambda get-function-url-config --function-name <fn>`
- **Mitigated when:** The function's resource policy allows only the specific API ARN, no public function URL exists (or it sits behind CloudFront OAC with `AWS_IAM`), and no unrelated role can invoke it.
- **Ref:** [Control access to Lambda function URLs](https://docs.aws.amazon.com/lambda/latest/dg/urls-auth.html)

### AWS-LAMBDA-02 · One execution role shared by many functions
- **Applies to:** Lambda functions and their principals, especially Serverless Framework services (one role per service by default) and CDK code that reuses a role.
- **Threat:** A bug in the least-trusted function (a public webhook, an image resizer) gives the attacker the union of every function's permissions: all tables, all secrets, all queues. · STRIDE: E, I
- **Check:** Several functions resolving to the same role ARN; policies with service-level wildcards or `Resource: "*"`. · Verify (read-only): `aws lambda list-functions --query 'Functions[].[FunctionName,Role]'`
- **Mitigated when:** Each function has its own role scoped to the resources it uses, and internet-facing functions hold no permissions beyond their own data path.
- **Ref:** [Defining Lambda function permissions with an execution role](https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html)

### AWS-LAMBDA-03 · Warm execution environments leak state between tenants
- **Applies to:** Multi-tenant functions, and functions that run tenant-supplied code or cache per-request data.
- **Threat:** Module-level variables, `/tmp` files, cached credentials or DB sessions from one tenant's invocation are still present when the next tenant's request lands in the same environment. · STRIDE: I, T
- **Check:** Globals and `/tmp` writes holding tenant data; per-tenant credentials or connections cached outside the handler; `TenancyConfig` absent on functions that need hard isolation. · Verify (read-only): `aws lambda get-function-configuration --function-name <fn> --query TenancyConfig` (never store the `Environment` block)
- **Mitigated when:** Nothing tenant-specific outlives the invocation, or the function uses tenant isolation mode so environments are never reused across tenant ids. Note the execution role is still shared by all tenants.
- **Ref:** [Tenant isolation](https://docs.aws.amazon.com/lambda/latest/dg/tenant-isolation.html)

### AWS-LAMBDA-04 · Public endpoint drains the account's shared concurrency
- **Applies to:** Internet-facing functions and every other function in the same account and region.
- **Threat:** Unreserved functions share one regional concurrency pool. A flood on a public route consumes it, throttling unrelated and more critical functions (authorizers, queue consumers), and runs up cost. · STRIDE: D
- **Check:** No reserved concurrency on public functions or on critical ones; no stage or route throttling, usage plan or WAF rate rule in front. · Verify (read-only): `aws lambda get-account-settings --query AccountLimit` and `aws lambda get-function-concurrency --function-name <fn>`
- **Mitigated when:** Public functions have a reserved-concurrency ceiling, critical functions have reserved capacity, and the API has throttling or a WAF rate-based rule.
- **Ref:** [Configuring reserved concurrency for a function](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)

## Step Functions

### AWS-SFN-01 · Execution input steers the state machine's role
- **Applies to:** State machines whose role is broad (SDK integrations, `lambda:InvokeFunction` on many functions) and the principals that hold `states:StartExecution`.
- **Threat:** A caller who may only start executions supplies input that the definition passes into resource parameters (bucket, key, table, function name, HTTP endpoint), and the state machine performs the action with its own role. · STRIDE: E, T
- **Check:** Definitions that take ARNs, names or URLs from `$` input into task parameters; who can call `StartExecution` (including API Gateway and EventBridge integrations fed by untrusted data). · Verify (read-only): `aws stepfunctions describe-state-machine --state-machine-arn <arn> --query '[roleArn,definition]'`
- **Mitigated when:** Target resources are fixed in the definition, input is validated in the first state, and the role is scoped to exactly those targets.
- **Ref:** [Creating an IAM role for your state machine](https://docs.aws.amazon.com/step-functions/latest/dg/procedure-create-iam-role.html)

### AWS-SFN-02 · Execution history is a readable copy of every payload
- **Applies to:** Standard workflows that carry PII, secrets or tokens in state input and output.
- **Threat:** Anyone with `states:GetExecutionHistory` or access to the workflow's log group reads the full input and output of every step for up to 90 days, bypassing the access controls on the source store. · STRIDE: I
- **Check:** Sensitive values passed through state instead of by reference; `includeExecutionData: true` in logging; roles with `states:Get*`/`ReadOnlyAccess`. · Verify (read-only): `aws stepfunctions describe-state-machine --state-machine-arn <arn> --query '[loggingConfiguration,encryptionConfiguration]'`
- **Mitigated when:** State carries references, not sensitive data; or the state machine uses a customer managed KMS key that history readers can't use, with execution data excluded from logs.
- **Ref:** [Data at rest encryption in Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/encryption-at-rest.html)

## Data stores, KMS & secrets

### AWS-DATA-01 · Presigned URLs carry the signer's authority
- **Applies to:** Flows where a backend issues S3 presigned GET/PUT URLs or presigned POST forms to clients.
- **Threat:** The object key comes from user input, so a caller gets a URL for another tenant's object or overwrites one. A presigned PUT has no size or content-type limit. The URL is a bearer token that can't be revoked on its own and leaks through logs and referrers. · STRIDE: I, T, E
- **Check:** How the key is built (server-chosen prefix per user or tenant?); expiry; PUT versus POST with policy conditions (`content-length-range`, key `starts-with`); the signing role's S3 scope. · Verify (read-only): `aws iam simulate-principal-policy --policy-source-arn <signer-role-arn> --action-names s3:GetObject s3:PutObject --resource-arns arn:aws:s3:::<bucket>/<other-tenant-prefix>/x`
- **Mitigated when:** Keys are derived server-side from the authenticated identity, expiry is minutes, uploads use POST policies or are validated after upload, and the signer role is limited to the needed prefix.
- **Ref:** [Download and upload objects with presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

### AWS-DATA-02 · Bucket name squatting and dangling bucket references
- **Applies to:** Anything that refers to an S3 bucket by a predictable or stale name: CDK bootstrap buckets, per-region or per-account naming patterns, CloudFront origins, IaC templates, log destinations, code that writes to a bucket in "the same account".
- **Threat:** The attacker creates the predictable name first, or re-registers a deleted bucket that is still referenced. The system then reads attacker content (templates, code, static assets) or writes its data into the attacker's bucket. · STRIDE: S, T, I
- **Check:** Bucket names built from account id, region or stage; references to buckets not defined in IaC; S3 calls and policies without an owner check. · Verify (read-only): `aws s3api get-bucket-location --bucket <name> --expected-bucket-owner <account-id>`
- **Mitigated when:** Calls pass `ExpectedBucketOwner`, IAM policies use `s3:ResourceAccount`, new buckets use the account regional namespace, and the CDK bootstrap template is version 21 or later.
- **Ref:** [Verifying bucket ownership with bucket owner condition](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-owner-condition.html)

### AWS-DATA-03 · Write access is enough to destroy or ransom S3 data
- **Applies to:** Buckets holding primary data or backups, and every principal with `s3:PutObject`, `s3:DeleteObject` or `s3:PutLifecycleConfiguration` on them.
- **Threat:** With stolen workload credentials the attacker overwrites objects, re-encrypts them with a key only they hold (SSE-C, or an external KMS key), or sets a lifecycle rule that expires everything. No read or admin permission is required. · STRIDE: T, D
- **Check:** Versioning and Object Lock on data buckets; who can delete versions or change lifecycle; whether SSE-C is still enabled (disabled by default for new buckets since April 2026, older buckets with SSE-C objects were left as they were). · Verify (read-only): `aws s3api get-bucket-versioning --bucket <bucket>` and `aws s3api get-bucket-encryption --bucket <bucket>`
- **Mitigated when:** Versioning is on, workloads can't delete versions or edit lifecycle, SSE-C is blocked, and backups sit in another account or under Object Lock.
- **Ref:** [Preventing unintended encryption of Amazon S3 objects](https://aws.amazon.com/blogs/security/preventing-unintended-encryption-of-amazon-s3-objects/)

### AWS-DATA-04 · Pooled DynamoDB table with tenant isolation only in code
- **Applies to:** Multi-tenant tables where the tenant id is part of the key and the function role can read the whole table.
- **Threat:** One missing or attacker-influenced key condition (a `Scan`, a filter built from request input, a GSI query, PartiQL) returns other tenants' items. IAM does nothing to stop it. · STRIDE: I, T
- **Check:** Role policies with table-wide `dynamodb:*`/`Query`/`Scan` and no `dynamodb:LeadingKeys` condition; GSIs whose partition key isn't the tenant; code paths where the tenant id comes from the request body instead of the token. · Verify (read-only): `aws iam simulate-principal-policy --policy-source-arn <role-arn> --action-names dynamodb:Scan dynamodb:Query --resource-arns <table-arn>`
- **Mitigated when:** Data access uses per-request credentials scoped with `dynamodb:LeadingKeys` (session tags or session policy), or tenants have separate tables, and `Scan` is denied to the request path.
- **Ref:** [Using IAM policy conditions for fine-grained access control](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html)

### AWS-DATA-05 · Side doors to the data: streams, exports, snapshots, restores
- **Applies to:** DynamoDB tables (streams, export to S3, PITR restore), RDS/Aurora (snapshots, snapshot sharing, export, clones), and the principals with those control-plane actions.
- **Threat:** The attacker never queries the protected store. They read its stream, export it to a bucket, share a snapshot with their account, or restore a copy with settings they control. · STRIDE: I
- **Check:** Who holds `dynamodb:GetRecords`, `ExportTableToPointInTime`, `RestoreTable*`, `rds:ModifyDBSnapshotAttribute`, `rds:RestoreDB*`, `rds:StartExportTask`; stream consumers that receive full item images; KMS keys shared across accounts. · Verify (read-only): `aws rds describe-db-snapshot-attributes --db-snapshot-identifier <snapshot>`
- **Mitigated when:** These actions are limited to backup and platform roles, snapshots use a customer managed key that outside accounts can't use, and stream view types and consumers are deliberate.
- **Ref:** [Sharing a DB snapshot for Amazon RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ShareSnapshot.html)

### AWS-DATA-06 · IAM paths around the database's own login and network boundary
- **Applies to:** RDS and Aurora instances that the model shows as reachable only from a VPC, with DB-level credentials.
- **Threat:** `rds:ModifyDBInstance`/`ModifyDBCluster` resets the master password. `rds-db:connect` on `dbuser:*/*` logs in as any IAM-enabled DB user. With the Data API enabled, `rds-data:ExecuteStatement` runs SQL from the internet using only IAM and a secret ARN, skipping the VPC. · STRIDE: E, I, T
- **Check:** Roles with `rds:Modify*`, wildcard `rds-db:connect`, or `rds-data:*`; `EnableHttpEndpoint` on clusters. · Verify (read-only): `aws rds describe-db-clusters --db-cluster-identifier <cluster> --query 'DBClusters[].[HttpEndpointEnabled,IAMDatabaseAuthenticationEnabled]'`
- **Mitigated when:** `rds:Modify*` is confined to the deploy role, `rds-db:connect` names specific DB users, and the Data API is off or its callers and the secret are tightly scoped.
- **Ref:** [Creating and using an IAM policy for IAM database access](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.IAMDBAuth.IAMPolicy.html)

### AWS-DATA-07 · Encryption that adds no access boundary
- **Applies to:** Stores marked "encrypted with KMS" in the model, their keys, and principals with `kms:Decrypt` or `kms:CreateGrant`.
- **Threat:** With an AWS managed key, or a key policy that only delegates to IAM, anyone with access to the service decrypts transparently, so encryption stops nobody who already has data-plane access. `kms:CreateGrant` lets a principal hand decrypt rights to another identity. · STRIDE: I, E
- **Check:** `aws/<service>` keys on sensitive stores; key policies with only the account-root statement; roles with `kms:*` or `kms:Decrypt` on `*`; `kms:CreateGrant` without `kms:GrantIsForAWSResource`; missing `kms:ViaService`/encryption-context conditions. · Verify (read-only): `aws kms get-key-policy --key-id <key-id> --policy-name default` and `aws kms list-grants --key-id <key-id>`
- **Mitigated when:** Sensitive stores use customer managed keys whose policy or IAM grants name the specific roles that may decrypt, so data access needs both the store permission and the key permission.
- **Ref:** [Default key policy](https://docs.aws.amazon.com/kms/latest/developerguide/key-policy-default.html)

### AWS-DATA-08 · One workload role can read every secret
- **Applies to:** Roles that read Secrets Manager or SSM Parameter Store, and Lambda/ECS configuration that carries secrets in environment variables.
- **Threat:** A compromised function reads all secrets in the account through `secretsmanager:GetSecretValue` on `*` or `ssm:GetParametersByPath` on a shared prefix. Secrets in environment variables are visible to any role with `lambda:GetFunctionConfiguration` or `ecs:DescribeTaskDefinition`, including read-only and audit roles. · STRIDE: I, E
- **Check:** Wildcard secret and parameter resources; SecureString parameters under `aws/ssm` (no separate key boundary); plaintext secrets in function or task-definition environment. · Verify (read-only): `aws iam simulate-principal-policy --policy-source-arn <role-arn> --action-names secretsmanager:GetSecretValue --resource-arns <unrelated-secret-arn>` (never record secret or environment values)
- **Mitigated when:** Each role is scoped to its own secret ARNs or parameter path, secrets are fetched at runtime instead of set as environment variables, and high-value secrets have a resource policy or dedicated KMS key.
- **Ref:** [Authentication and access control for AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/latest/userguide/auth-and-access.html)

## Messaging & events

### AWS-MSG-01 · Consumer trusts messages from a queue or topic others can write to
- **Applies to:** SQS queues, SNS topics and their consumers, where the consumer treats the message as coming from a known internal producer.
- **Threat:** The queue or topic policy admits more senders than the model shows (any SNS topic, any account in the org, `Principal: "*"`). The attacker injects crafted messages, and the consumer acts on them with its own privileges. · STRIDE: S, T, E
- **Check:** Queue and topic policies; SNS-to-SQS subscriptions whose queue policy lacks `aws:SourceArn` for the exact topic; consumers that skip validation because "it's internal". · Verify (read-only): `aws sqs get-queue-attributes --queue-url <url> --attribute-names Policy`
- **Mitigated when:** Policies name the exact producer roles or source ARNs, and consumers validate the payload and re-check authorization for the action it requests.
- **Ref:** [Example cases for Amazon SNS access control](https://docs.aws.amazon.com/sns/latest/dg/sns-access-policy-use-cases.html)

### AWS-MSG-02 · Spoofed events on an EventBridge bus
- **Applies to:** Custom and default event buses, rules that match on `source`/`detail-type`, and their targets.
- **Threat:** `source` and `detail-type` are set by the caller of `PutEvents` (only the `aws.` prefix is reserved). Any principal allowed on the bus, including other accounts admitted by the bus policy, emits an event that looks like `orders.service` and triggers privileged targets. · STRIDE: S, T, E
- **Check:** Bus resource policy (org-wide or cross-account `events:PutEvents`); workload roles with `events:PutEvents` on `*`; rules that don't match on `account`; targets that act without verifying the event. · Verify (read-only): `aws events describe-event-bus --name <bus>`
- **Mitigated when:** The bus policy restricts senders and uses `events:source`/`events:detail-type` conditions, each producer role may emit only its own source, and rules match on `account` as well.
- **Ref:** [Permissions for event buses in Amazon EventBridge](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-event-bus-perms.html)

### AWS-MSG-03 · SNS as an exfiltration or forgery channel
- **Applies to:** SNS topics carrying sensitive payloads, and HTTP(S) endpoints that receive SNS notifications.
- **Threat:** A principal allowed `sns:Subscribe` adds its own HTTPS, email or cross-account SQS subscription and receives every message. In the other direction, an HTTP endpoint that doesn't verify the SNS signature accepts forged notifications from anyone who finds the URL. · STRIDE: I, S
- **Check:** Topic policies allowing `sns:Subscribe` broadly or without `sns:Protocol`/`sns:Endpoint` conditions; unexpected subscriptions; webhook handlers that skip signature, `TopicArn` and `SigningCertURL` checks. · Verify (read-only): `aws sns list-subscriptions-by-topic --topic-arn <arn>`
- **Mitigated when:** Subscribe rights are limited to known principals and protocols, subscriptions are defined in IaC, and HTTP subscribers verify the signature and the expected topic ARN.
- **Ref:** [Verifying the signatures of Amazon SNS messages](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html)

## Network & edge

### AWS-NET-01 · Origin reachable without passing through CloudFront
- **Applies to:** ALBs, API Gateway stages, Lambda function URLs and S3 buckets that sit behind CloudFront, where WAF or auth is applied at the edge.
- **Threat:** The attacker finds the origin's own hostname and calls it directly, skipping WAF, edge auth, signed-URL checks and rate limits. · STRIDE: S, T, D
- **Check:** Public ALB security groups open to `0.0.0.0/0`; no origin access control on S3 or function-URL origins; no shared secret header or CloudFront prefix list on the ALB; WAF only on the distribution. · Verify (read-only): `aws cloudfront get-distribution-config --id <dist-id> --query 'DistributionConfig.Origins.Items'`
- **Mitigated when:** S3 and function-URL origins use OAC, ALBs accept only the CloudFront managed prefix list plus a secret header (or use VPC origins), and API origins follow AWS-APIGW-04.
- **Ref:** [Restrict access to Application Load Balancers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html)

### AWS-NET-02 · WAF inspects only the first part of the request body
- **Applies to:** Flows where AWS WAF is listed as a control against injection or malicious payloads.
- **Threat:** The attacker pads the body so the payload starts past the inspection limit (8 KB by default on ALB and AppSync, 16 KB on CloudFront, API Gateway and Cognito). With the default oversize handling of `Continue`, the rest passes uninspected to the backend. · STRIDE: T, E
- **Check:** Rules inspecting `Body`/`JsonBody` with `OversizeHandling: CONTINUE`; no size-constraint rule ahead of managed rule groups; `AssociationConfig` body limit. · Verify (read-only): `aws wafv2 get-web-acl --name <name> --scope REGIONAL --id <id>`
- **Mitigated when:** A rule blocks bodies above the inspection limit (or oversize handling is `MATCH` on blocking rules), and the backend doesn't rely on WAF as its only input validation.
- **Ref:** [Oversize web request components in AWS WAF](https://docs.aws.amazon.com/waf/latest/developerguide/waf-oversize-request-components.html)

### AWS-NET-03 · Private network with an open path out to any AWS account
- **Applies to:** VPCs presented as isolated, their gateway and interface endpoints, NAT egress, and Lambda functions not attached to a VPC.
- **Threat:** From a compromised workload the attacker uses their own AWS credentials through the VPC's S3 or other endpoint to copy data into their account. Endpoint policies default to full access. Stolen role credentials also work from outside the VPC. Functions outside a VPC have unrestricted internet egress. · STRIDE: I
- **Check:** VPC endpoints with the default policy; no `aws:PrincipalOrgID`/`aws:ResourceOrgID` conditions; no `aws:SourceVpc`/`aws:SourceVpce` conditions on sensitive resources or roles; bucket policies using `aws:SourceIp` for traffic that arrives through an endpoint (it doesn't match there). · Verify (read-only): `aws ec2 describe-vpc-endpoints --query 'VpcEndpoints[].[VpcEndpointId,ServiceName,PolicyDocument]'`
- **Mitigated when:** Endpoint policies restrict both principals and resources to the organization, sensitive resources require the expected VPC or endpoint, and egress is limited by network firewall, DNS Firewall or absence of a NAT route.
- **Ref:** [Control access to VPC endpoints using endpoint policies](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-access.html)

## Organizations & multi-account

### AWS-ORG-01 · Guardrails assumed to cover what SCPs don't
- **Applies to:** Models that list an SCP (region deny, "no public S3", "deny leaving the org") as an existing control.
- **Threat:** SCPs don't apply to the management account or to service-linked roles, and they don't limit outside principals who get in through a resource policy. The attacker uses exactly the path the guardrail doesn't see. · STRIDE: E, I
- **Check:** Which account the workload runs in; whether the control cited is an SCP being used against external access; whether resource control policies exist for the services they support. · Verify (read-only): `aws organizations list-policies --filter RESOURCE_CONTROL_POLICY` and `aws organizations list-policies-for-target --target-id <account-id> --filter SERVICE_CONTROL_POLICY`
- **Mitigated when:** The SCP actually applies to the account and principal in question, and resource-side exposure is covered by RCPs or per-resource policies.
- **Ref:** [Service control policies (SCPs)](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html)

### AWS-ORG-02 · Management or delegated-admin account as a single point of takeover
- **Applies to:** The organization management account, delegated administrator accounts, and cross-account admin roles (`OrganizationAccountAccessRole`, StackSets and Control Tower execution roles).
- **Threat:** Compromise of a workload, user or pipeline in the management account gives admin in every member account through the default access role or StackSets, with no SCP to restrain it. · STRIDE: E
- **Check:** Workloads, CI roles or long-lived users in the management account; which accounts are delegated admins and what runs there; whether member accounts still have the default access role. · Verify (read-only): `aws organizations list-delegated-administrators` and `aws iam get-role --role-name OrganizationAccountAccessRole --query 'Role.AssumeRolePolicyDocument'`
- **Mitigated when:** The management account runs no workloads and has few, MFA-protected humans, delegated admin lives in dedicated security or tooling accounts, and cross-account admin roles are restricted or removed.
- **Ref:** [Best practices for the management account](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_best-practices_mgmt-acct.html)

### AWS-ORG-03 · Environments or tenants share an account, or trust the whole org
- **Applies to:** Account boundaries in the model: prod and non-prod (or several products) in one account, and resource policies conditioned only on `aws:PrincipalOrgID`.
- **Threat:** IAM wildcards, account-root trust and same-account resource policies don't see environment names. A weaker dev workload or a sandbox account elsewhere in the org reaches production data. · STRIDE: E, I
- **Check:** Whether the "prod" boundary is an account or only a naming convention or tag; `Resource: "*"` on roles in a mixed account; `aws:PrincipalOrgID` grants on sensitive resources where sandbox accounts are in the same org. · Verify (read-only): `aws organizations list-parents --child-id <account-id>`
- **Mitigated when:** Production has its own account, and cross-account grants use `aws:PrincipalOrgPaths` or explicit account and role ARNs instead of the whole organization.
- **Ref:** [Benefits of using multiple AWS accounts](https://docs.aws.amazon.com/whitepapers/latest/organizing-your-aws-environment/benefits-of-using-multiple-aws-accounts.html)

## Logging & detection

### AWS-LOG-01 · Data-plane access to the crown jewels leaves no trail
- **Applies to:** Stores and services whose sensitive operations are data events: S3 objects, DynamoDB items, Lambda invocations, SQS/SNS messages.
- **Threat:** CloudTrail logs management events only by default. The attacker reads or changes objects and items with valid credentials, and there is nothing to detect it with or reconstruct it from. · STRIDE: R, I
- **Check:** Trails or event data stores with data-event selectors for the in-scope buckets, tables and functions; where those logs go and who can delete them. · Verify (read-only): `aws cloudtrail get-event-selectors --trail-name <trail>`
- **Mitigated when:** Data events are enabled for the sensitive resources and delivered to an account the workload account can't modify.
- **Ref:** [Logging data events](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html)

### AWS-LOG-02 · Actions can't be attributed past a shared role
- **Applies to:** Flows where many users or services act through one role: a Lambda role, an assumed admin role, role chaining across accounts.
- **Threat:** CloudTrail records the role session, not the person or tenant behind it. A malicious insider or a compromised caller acts through the shared role and the action can't be tied to them. · STRIDE: R
- **Check:** Role session names that are constant; no `sts:SourceIdentity` on human or pipeline role assumption; no application audit log linking end user to data operation. · Verify (read-only): `aws iam get-role --role-name <role> --query 'Role.AssumeRolePolicyDocument'` (look for `sts:SetSourceIdentity` and `sts:RoleSessionName` conditions)
- **Mitigated when:** Human and pipeline assumptions require a source identity or a constrained session name, and the application logs end-user identity for sensitive operations.
- **Ref:** [Monitor and control actions taken with assumed roles](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_temp_control-access_monitor.html)

## CI/CD & deployment

### AWS-CICD-01 · OIDC deploy-role trust that matches too many workflows
- **Applies to:** Deploy roles federated from GitHub Actions, GitLab, Bitbucket or other OIDC providers.
- **Threat:** With no `sub` condition, any repository on the provider can assume the role. With `repo:org/*` or `repo:org/repo:*`, any repo in the org, any branch or a pull-request workflow can deploy to production. Name-based subjects also survive a repo or org rename and re-registration. · STRIDE: S, E
- **Check:** Trust policy `sub` conditions and wildcards; whether prod roles pin an environment or protected branch; whether `aud` is checked; whether the subject uses the immutable id format (default for GitHub repos created after 15 July 2026). · Verify (read-only): `aws iam get-role --role-name <deploy-role> --query 'Role.AssumeRolePolicyDocument'`
- **Mitigated when:** The trust policy uses `StringEquals` on `aud` and on a `sub` that pins repo plus environment or protected branch, and the environment has required reviewers.
- **Ref:** [Configuring OpenID Connect in Amazon Web Services (GitHub Docs)](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws)

### AWS-CICD-02 · CDK bootstrap and CloudFormation roles are admin by proxy
- **Applies to:** Accounts bootstrapped for CDK, CloudFormation service roles, and any principal that can assume or pass them.
- **Threat:** The default CloudFormation execution role has `AdministratorAccess`, and the deploy role's trust is the account (plus any `--trust` accounts). Any principal that can assume the deploy role, or create a stack with the execution role, becomes admin by deploying a template. · STRIDE: E
- **Check:** `cdk bootstrap` flags (`--cloudformation-execution-policies`, `--trust`, custom template); who has `sts:AssumeRole` on `cdk-*` roles; bootstrap template version. · Verify (read-only): `aws cloudformation describe-stacks --stack-name CDKToolkit --query 'Stacks[0].[Parameters,Outputs]'`
- **Mitigated when:** The execution role has a scoped policy or permissions boundary, trust is limited to the pipeline role, and developers can't assume the bootstrap roles in production.
- **Ref:** [Customize AWS CDK bootstrapping](https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-customizing.html)

### AWS-CICD-03 · Untrusted pull requests run with the build role
- **Applies to:** CodeBuild projects and other runners triggered by pull-request webhooks, with a service role or stored source credentials.
- **Threat:** A contributor opens a pull request that changes the buildspec or build scripts. The build runs their code with the project's IAM role and its GitHub token. Loose webhook filters (an unanchored actor-id regex) let outsiders trigger it. · STRIDE: E, T
- **Check:** Webhook filter groups (event types, `ACTOR_ACCOUNT_ID` patterns anchored with `^…$`); buildspec taken from the repo; build role permissions; one privileged token shared across projects. · Verify (read-only): `aws codebuild batch-get-projects --names <project> --query 'projects[].[webhook.filterGroups,serviceRole]'` (don't store environment variable values)
- **Mitigated when:** PR builds use a separate project with a minimal role and no deploy credentials, filters are anchored, and privileged builds run only from protected branches.
- **Ref:** [GitHub webhook events](https://docs.aws.amazon.com/codebuild/latest/userguide/github-webhook.html)

### AWS-CICD-04 · State and artifact stores are a code-execution path
- **Applies to:** Terraform state buckets, CDK asset buckets, Lambda deployment buckets, pipeline artifact buckets and ECR repositories.
- **Threat:** Read access to Terraform state yields the secrets stored in it in plaintext. Write access to state or to an artifact (zip, template, mutable image tag) changes what the next deploy runs, with the deploy role's privileges. · STRIDE: T, E, I
- **Check:** Bucket and repository policies versus "who may deploy"; mutable image tags; functions deployed from `S3Key` without version or hash pinning; state bucket shared across environments. · Verify (read-only): `aws s3api get-bucket-policy --bucket <state-or-artifact-bucket>` and `aws ecr describe-repositories --query 'repositories[].[repositoryName,imageTagMutability]'`
- **Mitigated when:** Only the pipeline role can write these stores, state is per environment with read limited to that role, and deploys reference immutable digests or object versions.
- **Ref:** [Terraform S3 backend](https://developer.hashicorp.com/terraform/language/backend/s3)

## Containers (ECS / EKS)

### AWS-CONT-01 · ECS task reaches the host's or execution role's credentials
- **Applies to:** ECS services, particularly on EC2 capacity, and their task role, task execution role and container-instance role.
- **Threat:** A compromised container on EC2 capacity queries instance metadata and gets the container-instance role, or reaches other tasks' credentials on the same host. Separately, application permissions placed on the execution role, or secrets pulled by it, widen what a task compromise yields. · STRIDE: E, I
- **Check:** Launch type and network mode; `ECS_AWSVPC_BLOCK_IMDS` or IMDS hop limit on instances; permissions on the instance role; task role versus execution role contents; privileged containers. · Verify (read-only): `aws ecs describe-task-definition --task-definition <family> --query 'taskDefinition.[taskRoleArn,executionRoleArn,networkMode]'` (don't store container environment values)
- **Mitigated when:** Tasks run on Fargate, or on EC2 with `awsvpc` mode and IMDS blocked; the instance role is minimal; each service has its own task role.
- **Ref:** [Best practices for IAM roles in Amazon ECS](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security-iam-roles.html)

### AWS-CONT-02 · EKS pod inherits the node's IAM role
- **Applies to:** EKS workloads and the node instance role, including pods that already use IRSA or Pod Identity.
- **Threat:** Any pod, even one given its own role, can still reach instance metadata and use the node role (ECR pull, CNI network permissions, anything added later) unless IMDS is blocked for pods. · STRIDE: E
- **Check:** Launch template metadata options (`HttpTokens: required`, hop limit 1); extra policies attached to the node role; `hostNetwork` pods. · Verify (read-only): `aws ec2 describe-instances --filters Name=tag-key,Values=eks:cluster-name --query 'Reservations[].Instances[].[InstanceId,MetadataOptions.HttpTokens,MetadataOptions.HttpPutResponseHopLimit]'`
- **Mitigated when:** Nodes require IMDSv2 with hop limit 1 (or a network policy blocks 169.254.169.254), and the node role carries only what the kubelet and CNI need.
- **Ref:** [EKS best practices: Identity and Access Management](https://docs.aws.amazon.com/eks/latest/best-practices/identity-and-access-management.html)

### AWS-CONT-03 · Pod role trust that any service account can satisfy
- **Applies to:** IAM roles assumed by pods through IRSA (cluster OIDC provider) or EKS Pod Identity, and who can create pods or service accounts.
- **Threat:** An IRSA trust policy without a `sub` condition, or with `system:serviceaccount:*`, lets any pod in the cluster assume the role. Anyone who can create a pod using a privileged service account, in a namespace they control, gets its role. · STRIDE: E, S
- **Check:** `sub` and `aud` conditions (`StringEquals`, exact namespace and service account); one role reused across clusters; namespaces where untrusted teams can create pods; Pod Identity associations. · Verify (read-only): `aws iam get-role --role-name <pod-role> --query 'Role.AssumeRolePolicyDocument'` and `aws eks list-pod-identity-associations --cluster-name <cluster>`
- **Mitigated when:** Trust pins one namespace and service account per role, and Kubernetes RBAC limits who can create pods or bind that service account.
- **Ref:** [IAM roles for service accounts](https://docs.aws.amazon.com/eks/latest/userguide/iam-roles-for-service-accounts.html)
