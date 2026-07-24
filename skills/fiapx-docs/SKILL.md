# fiapx-docs

Use this skill when writing, creating, or updating any documentation in the TC5 project (FIAP X / FIAP POS-Tech Turma 13). This includes READMEs, setup guides, architecture docs, API contracts, ADRs, changelogs, and any other Markdown file. The skill defines tone, structure, formatting rules, and code block conventions that must be consistent across all repositories.

---

## 1. General principles

- **No emojis.** Never use emojis anywhere in documentation.
- **No decorative `---` between sections.** Heading hierarchy (`##`, `###`) provides visual separation. Horizontal rules are only acceptable when there is an explicit semantic reason.
- **No typographic dashes (em dash).** Use a hyphen when needed, or rewrite the sentence to avoid the construction.
- **No typographic arrows** (→, ⇒, ←). For sequences, use a numbered list. Never use Unicode arrow characters.
- **Objective and technical tone.** Direct and concise. No filler phrases like "simply", "easily", or "just".
- **Portuguese for prose** (READMEs, guides, descriptions). Technical terms stay in English as-is.
- **English for code** (variable names, log messages, comments, code block content).
- **Alphabetical order** for lists where order is not semantically relevant (links, service lists, table rows without dependency).
- Use **internal anchors/links** for navigation in long documents.

---

## 2. README structure

Every service repository follows this base structure. Adapt sections to the service type (API, ScaledJob, infra).

```markdown
# Service Name

[CI/CD badge — optional]

Short, objective description of what this repository contains.

## Environment

## Messaging (if applicable)

## Observability (if applicable)

## Running locally

## CI/CD pipeline

## Useful links
```

### API service sections

- **Environment**: SDK version, dependencies (DynamoDB, Mailpit if applicable)
- **Observability**: only if the service adopted `fiapx-observability` — use the short template from that skill's `references/deployment.md`
- **Running locally**: `docker compose up` dependencies, `dotnet run` command, how to get a token, Swagger URL
- **CI/CD pipeline**: branch-to-environment table, SonarQube setup, required secrets/variables

### ScaledJob sections

- **Environment**: SDK version, dependencies (SQS, DynamoDB if applicable)
- **Observability**: only if the service adopted `fiapx-observability` — same template as the API sections
- **Running locally**: how to test without Compose (run process directly against LocalStack)
- **CI/CD pipeline**: same as API plus note about `resolve-queue-url` job

---

## 3. Code blocks

Use the correct language tag for every code block.

| Context | Tag |
|---|---|
| Local scripts (Windows) | `powershell` |
| Docker / CI / Dockerfile | `bash` |
| JSON config files | `json` |
| C# snippets | `csharp` |
| YAML (Helm, workflows) | `yaml` |
| Shell scripts in `scripts/localstack/` | `bash` |

**Local commands are PowerShell**, not bash. Use explicit cmdlets, not aliases.

```powershell
# Correct
dotnet run --project .\src\FiapX.Api\FiapX.Api.csproj

# Correct — start dependencies
docker compose up localstack mailpit -d
```

Docker and CI commands use `bash`:

```bash
dotnet publish -c Release -o /app/publish
```

---

## 4. Tables

Use tables for queues, secrets/variables, pipeline branches, endpoints, and any structured comparison.

```markdown
| Queue | Description |
|---|---|
| `fiapx-{env}-video-processing-requested` | Published by the API; consumed by the processor. |
| `fiapx-{env}-video-processing-completed` | Published by the processor; consumed by the notifier. |
```

Values that should be copied literally go in backticks. Column headers in sentence case.

---

## 5. Messaging section

When the service publishes or consumes SQS queues, document them in separate **Consumers** and **Publishers** subsections. Queue names use the `fiapx-{env}-{name}` pattern. Queues are provisioned by the `messaging` layer in `fiapx-infra` — never document Terraform commands in service repos.

```markdown
## Messaging

Queues are provisioned by the `messaging` layer of [fiapx-infra](https://github.com/13soat-fiapx/fiapx-infra).

### Consumers

| Queue | Description |
|---|---|
| `fiapx-{env}-video-processing-requested` | Triggers video frame extraction. |

### Publishers

| Queue | Description |
|---|---|
| `fiapx-{env}-video-processing-completed` | Signals that processing finished; consumed by the notifier. |
```

---

## 6. CI/CD pipeline section

Always include the branch-to-environment table and the SonarQube setup. The analysis only runs on PRs targeting `main` and on `workflow_dispatch` from `main`.

```markdown
## CI/CD pipeline

Opening a PR triggers the test suite. Merging deploys to the corresponding environment.

| Branch | Environment |
|---|---|
| `main` | Production |
| `release` | Staging |
| `develop` | Development |

### Required secrets and variables

Configure in Settings > Secrets and variables > Actions:

| Name | Type | Value |
|---|---|---|
| `AWS_ACCESS_KEY_ID` | Secret | AWS Academy credentials |
| `AWS_SECRET_ACCESS_KEY` | Secret | AWS Academy credentials |
| `AWS_SESSION_TOKEN` | Secret | AWS Academy credentials |
| `AWS_REGION` | Variable | `us-east-1` |
| `SERVICE_NAME` | Variable | Service name without the `fiapx-` prefix |
| `SONAR_HOST_URL` | Secret | `http://34.231.107.126` |
| `SONAR_TOKEN` | Secret | Token generated in the SonarQube project |

SonarQube analysis runs on `pull_request` targeting `main` and on `workflow_dispatch` from `main`.
```

---

## 7. Running locally section

Structure: start dependencies, run the service, verify it works. For APIs, include the Swagger URL and how to get a token. For ScaledJobs, explain how to run the worker process directly.

```markdown
## Running locally

Start the dependencies:

```powershell
docker compose up localstack mailpit -d
```

Run the service:

```powershell
dotnet run --project .\src\FiapX.Api\FiapX.Api.csproj
```

Swagger is available at `http://localhost:5000/{routePrefix}/swagger`.

To generate a token for testing:

```powershell
.\scripts\New-Token.ps1
```

---

## 8. Useful links

Always the last section. Maintain alphabetical order.

```markdown
## Useful links

- [Architecture](./docs/architecture.md)
- [Authentication](https://github.com/13soat-fiapx/fiapx-docs/blob/main/docs/auth.md)
- [fiapx-infra](https://github.com/13soat-fiapx/fiapx-infra)
```

---

## 9. Separation between infra and services

Documentation in service repositories never mentions Terraform commands, module names, or provisioning steps. When infrastructure is a prerequisite, link to `fiapx-infra` and name the layer, without reproducing the steps.

```markdown
<!-- Correct -->
Queues are provisioned by the `messaging` layer of [fiapx-infra](https://github.com/13soat-fiapx/fiapx-infra).

<!-- Incorrect -->
Run `terraform apply` in the `messaging` layer of fiapx-infra.
```

---

## Anti-patterns

**Do not use `---` as a decorative separator between sections.** Heading hierarchy is sufficient. Horizontal rules are reserved for semantically meaningful breaks.

**Do not use em dashes.** They are a common AI-generated text marker and feel unnatural in technical writing. Rewrite the sentence or use a hyphen.

**Do not use typographic arrows** (→, ⇒). Use numbered lists for sequences.

**Do not write local commands in `bash`.** Windows developers use PowerShell. Use `bash` only for Docker, CI, and Dockerfile contexts.

**Do not mention Terraform in service READMEs.** Link to `fiapx-infra` and name the layer. Never reproduce provisioning commands in service repositories.

**Do not skip the SonarQube setup in the CI/CD section.** Every service repository requires `SONAR_HOST_URL` and `SONAR_TOKEN` — document them in the secrets table.

**Do not document observability in services that have not adopted `fiapx-observability`.** Only add the "Observability" README section once the service actually integrates OpenTelemetry/Datadog per that skill; do not add it speculatively.

**Do not add AWS Academy credential warnings to every document.** Cover it once in the CI/CD section (secrets table). Do not repeat it in other sections.
