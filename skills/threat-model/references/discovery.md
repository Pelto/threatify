# Discovery hints

Read the IaC first, then the application code, then confirm what matters against the cloud (`references/cloud-readonly.md`). For each source you open, note repo, commit and path so evidence refs are exact. Line numbers in `file` evidence must match the snapshot commit: read the file at the line before you cite it.

## What to extract

- **Boundaries:** accounts/subscriptions/projects, regions, networks (VPC, VNet), subnets (public, private, isolated), perimeters (VPC-SC), clusters and namespaces, SaaS tenants, the internet.
- **Elements:** entry points (gateways, load balancers, CDNs, public buckets, function URLs), compute, stores, queues and topics, external services, and every auth checkpoint (authorizers, IdPs, middleware).
- **Flows:** triggers and calls between elements, with protocol, authn and data classification.
- **Principals:** execution roles and service accounts, their trust policies and permissions, and who can assume or impersonate them.
- **Notable config:** TTLs, WAF, public access, encryption, logging, retention, timeouts.

## Where things live

| Stack | Look in |
|---|---|
| AWS CDK | `bin/*.ts` (stacks and env), `lib/**/*.ts` (constructs), `cdk.json` (context), `cdk.context.json`. `RestApi`, `HttpApi`, `Function`, `Table`, `Bucket`, `Vpc`, `Role`, `grant*()` calls (implicit IAM), `addToRolePolicy`, `TokenAuthorizer`/`RequestAuthorizer`, `CfnXxx` escape hatches, aspects. Monorepo: each app/package has its own `cdk.json`. Check pipeline stacks (CDK Pipelines) for the deploy path |
| Terraform / OpenTofu | `*.tf`, `*.tfvars`, `terraform.tfvars`, `envs/*`, `backend` blocks, `module` sources (local and remote), `locals`. `aws_iam_role`, `aws_iam_policy_document`, `aws_security_group`, `aws_lb`, `google_*_iam_*`, `azurerm_role_assignment` |
| Pulumi | `Pulumi.yaml`, `Pulumi.<stack>.yaml` (per-environment config), program source in `index.ts`/`__main__.py`, `pulumi.Config()` reads |
| AWS SAM | `template.yaml`/`template.yml`, `samconfig.toml` (per-environment parameters), `Globals`, `Events`, `Policies` (SAM policy templates are implicit IAM), `AWS::Serverless::*` |
| CloudFormation | `*.template.(json\|yaml)`, `cdk.out/` (synthesised), nested stacks, `Parameters` and `Mappings`, `Fn::ImportValue`, `AWS::IAM::*`, `AWS::EC2::SecurityGroup*` |
| Serverless Framework | `serverless.yml/ts`, `provider.iam`, `functions.*.events`, `custom` and `stages`, resources under `resources.Resources` (raw CloudFormation), plugins |
| Bicep / ARM | `*.bicep`, `*.bicepparam`, `azuredeploy*.json`, `*.parameters.json`. `Microsoft.Authorization/roleAssignments`, `identity` blocks, `networkAcls`, `publicNetworkAccess`, `Microsoft.Network/*` |
| GCP Deployment Manager | `*.jinja`, `*.py` templates, config YAML with `resources:` and `imports:`. Check IAM bindings and `serviceAccounts` |
| GCP Config Connector | Kubernetes manifests of kind `IAMPolicyMember`, `IAMServiceAccount`, `ComputeNetwork`, `StorageBucket`, `PubSubTopic` and similar under `cnrm.cloud.google.com` |

For all stacks also read: CI/CD definitions (`.github/workflows`, `.gitlab-ci.yml`, pipelines) for the deploy path and its credentials, API definitions (`openapi.yaml`, GraphQL schemas), Dockerfiles, and the application handlers behind each entry point (auth checks, input validation, what they log).

## One environment

The model describes one environment, `prod` by default. If the request does not say, infer it from the repo (stage names, account ids) or ask. Then resolve that environment's real values instead of defaults:

- CDK: `cdk.json` `context`, `-c` flags in scripts and pipelines, environment maps in `bin/*.ts`, `process.env` reads, `cdk.context.json`.
- Terraform/OpenTofu: `-var-file` for the environment, `terraform.tfvars`, `*.auto.tfvars`, workspaces, `TF_VAR_*` in CI.
- Pulumi: `Pulumi.<stack>.yaml`.
- SAM: `samconfig.toml` `[<env>.deploy.parameters]` `parameter_overrides`.
- Serverless: `--stage`, `stages:` blocks, `${opt:stage}` and `${self:custom...}`.
- Bicep/ARM: the `.bicepparam` or parameters file for that environment.
- Anything else: confirm with a read-only cloud query.

Record which file the environment values came from in evidence notes. When IaC and the deployed state disagree, model the deployed value, record both entries, and raise the drift as a threat.

## Cross-repo signals

Systems are often split across repos. Treat these as signs that another repo is in play, then check `threatify.yaml` for it, or ask the user for its local path:

- imported ARNs, `Fn::ImportValue`, `Fn.importValue`, SSM parameter lookups (`valueFromLookup`, `StringParameter.valueForStringParameter`), `Function.fromFunctionArn`, `Bucket.fromBucketName`, remote state (`terraform_remote_state`), `StackReference`;
- an event bus, topic or queue name that this repo publishes to or consumes but does not create;
- a shared authorizer, middleware or library package (an internal npm or pip package, a git submodule, a Lambda layer);
- a shared network, DNS zone or account vended by a platform or landing-zone repo;
- a CI template or reusable workflow from another repo.

Each additional repo you cite needs a `scope.repos` entry (name, remote, commit, dirty files) before any `file` evidence refers to it.

## Sizing the first draft

Cover the scope, plus the elements outside it that touch it (they are drawn de-emphasised, so boundary crossings at the edge stay visible). Prefer a correct, smaller model over a broad guess: the review loop is where the user adds what you missed. Aim for one element per deployable or data store, one flow per meaningful call path, and one principal per distinct role.
