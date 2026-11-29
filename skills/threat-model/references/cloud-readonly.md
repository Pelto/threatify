# Read-only cloud verification

Use cloud access to confirm what IaC cannot show: things set up by hand, drift, and security-relevant values worth confirming. The `threatify` CLI never calls the cloud. You do, with the user's existing CLI profile, and only read-only.

## Before the first call

Tell the user, in the terminal, which provider, profile and account (and region) you are about to query, and wait for a go-ahead if they haven't already named them. Check the identity first (`aws sts get-caller-identity --profile <p>`, `az account show`, `gcloud config list`). If the account is not the one the model covers, stop and ask.

## Allowed

Only calls that cannot change state.

| CLI | Allowed patterns |
|---|---|
| AWS | `aws <service> describe-*`, `get-*`, `list-*`; `aws iam simulate-principal-policy`, `aws iam simulate-custom-policy`; `aws sts get-caller-identity`; `aws iam get-account-authorization-details` only if the user agrees (large, sensitive) |
| Azure | `az <group> <sub> show`, `az <group> <sub> list`; `az rest --method get --url ...`; `az role assignment list`, `az account show` |
| GCP | `gcloud <group> describe`, `gcloud <group> list`; `gcloud <resource> get-iam-policy`; `gcloud asset search-all-iam-policies`; `gcloud config list` |
| Provider APIs | `curl -X GET` (or plain `curl`) against the provider's API with a read-only token the user already has. Never `-X POST/PUT/PATCH/DELETE`, never `-d` |

Always pass the profile explicitly (`--profile`, `--subscription`, `--project`) so the call hits the account you named.

## Forbidden

Never run anything that creates, changes, deletes, invokes, assumes or exposes secrets, including:

- verbs `create-*`, `update-*`, `put-*`, `delete-*`, `remove-*`, `attach-*`, `detach-*`, `add-*`, `set-*`, `start-*`, `stop-*`, `terminate-*`, `modify-*`, `tag-*`, `untag-*`, `enable-*`, `disable-*`, `invoke`, `publish`, `send-message`, `deploy`, `apply`, `import`, `restore`, `rotate-*`;
- `aws sts assume-role` and any role switching or credential minting, `aws secretsmanager get-secret-value`, `aws ssm get-parameter --with-decryption`, `aws kms decrypt`, `aws s3 cp/sync/mv/rm` of object contents, `aws lambda invoke`;
- `az ... set|create|update|delete|add|remove`, `az keyvault secret show`, `az rest` with any method other than `get`;
- `gcloud ... create|update|delete|add-iam-policy-binding|set-iam-policy|deploy`, `gcloud secrets versions access`;
- Terraform/OpenTofu/Pulumi/CDK `apply`, `up`, `deploy`, `destroy`, and `cdk synth` or `terraform plan` against the live account when they need write-capable credentials. Reading IaC source is enough.

If a read-only command is denied, record that and ask the user. Do not work around it, and never ask the user to widen the role.

## Keep output small

- Prefer `--query` or `jq` to project only the fields that support the claim.
- Store only that excerpt in `output`. Never store full command output.
- Save a console screenshot the user gives you under `attachments/` and point `attachment` at it. Check it first for secrets.

## Redaction

Replace with the literal `«redacted»` before anything goes in the model (`output`, `command`, `description`, notes):

- environment variable values (Lambda configuration, ECS task definitions, App Service settings, Cloud Run env);
- secrets, passwords, tokens, API keys, access keys, session tokens, private keys, certificates' private parts;
- connection strings and URLs with embedded credentials;
- anything from a secrets manager or parameter store value.

Keep the variable names (`DB_PASSWORD: «redacted»`). Account ids, ARNs and resource ids are identifiers, not secrets, and may stay. Never write credentials to the model, the attachments or the terminal summary. `validate` warns with `possible-secret` when `output` looks like a secret: treat that warning as an error and fix it.

## Recording a check

Record each useful check as a `verified` evidence entry right away: `method: command`, the command (redacted), `at`, `account`, `region`, `profile`, the redacted excerpt in `output`, and `resource` when there is an identifier. See `references/schema.md`. If the check contradicts the IaC, that is drift: record both entries, model the deployed value, and raise the drift as a threat.
