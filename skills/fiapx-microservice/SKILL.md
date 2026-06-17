# Skill: fiapx-microservice

Use this skill when creating a new microservice for the TC5 project (Hackathon FIAP X / FIAP POS-Tech Turma 13). It covers the mandatory structure, naming conventions, local dev setup (Docker Compose and LocalStack), Helm chart layout, CI/CD pipeline shape, and a creation checklist. This skill does **not** cover REST API specifics, ScaledJob trigger tuning, DynamoDB table schema design, or SQS message contracts — those have separate skills.

---

## 1. Project structure

```
FiapX.{ServiceName}.sln
global.json
Dockerfile
docker-compose.yml
src/
  FiapX.Worker/                   # Entry point — Microsoft.NET.Sdk.Worker
  FiapX.Application/              # App services, consumers, options
  FiapX.Domain/                   # Domain events, value objects
  FiapX.Infra.CrossCutting/       # DI registration (extension methods only)
  FiapX.Infra.Messaging/          # SQS consumer/publisher abstractions
  FiapX.Infra.{Purpose}/          # Additional infra layers as needed (e.g. EmailSender)
tests/
  FiapX.Tests.Unit/               # MSTest + Moq
  FiapX.Tests.Integration/        # MSTest + Testcontainers
k8s/
  Chart.yaml
  values.yaml
  templates/
    scaled-job.yaml
    config-map.yaml
    keda-auth.yaml
    aws-secret.yaml
    {purpose}-secret.yaml         # One ExternalSecret per external secret (conditional)
.github/
  workflows/
    ci-cd.yml
scripts/
  localstack/
    0-{resource}.sh               # One init script per resource type (queues, tables, etc.)
```

### global.json

```json
{
  "sdk": {
    "rollForward": "latestPatch",
    "version": "8.0.400"
  }
}
```

### Worker.csproj (entry point)

```xml
<Project Sdk="Microsoft.NET.Sdk.Worker">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.Extensions.Hosting" Version="8.0.1" />
  </ItemGroup>
  <ItemGroup>
    <ProjectReference Include="..\FiapX.Application\FiapX.Application.csproj" />
    <ProjectReference Include="..\FiapX.Infra.CrossCutting\FiapX.Infra.CrossCutting.csproj" />
  </ItemGroup>
</Project>
```

`RestorePackagesWithLockFile` goes only in Worker.csproj (the restore entry point), not in all projects. Test projects that run `dotnet restore` independently also need it.

### Program.cs

```csharp
using FiapX.Infra.CrossCutting;

var builder = Host.CreateApplicationBuilder(args);

builder.Services
    .AddAppServices(builder.Configuration)
    .AddMessageConsumer(builder.Configuration)
    // add other infrastructure registrations here
    .AddLogging();

var host = builder.Build();
await host.RunAsync();
```

All service registrations live in `FiapX.Infra.CrossCutting` extension methods. `Program.cs` only wires them.

### Dockerfile

```dockerfile
# syntax=docker/dockerfile:1.20

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build

COPY --parents src/**/*.csproj .
RUN dotnet restore src/FiapX.Worker/FiapX.Worker.csproj --locked-mode

COPY src src
RUN dotnet publish src/FiapX.Worker/FiapX.Worker.csproj --no-restore -c Release -o /dist

FROM mcr.microsoft.com/dotnet/aspnet:8.0-noble-chiseled AS final

ENV LANG=pt_BR.UTF-8 LANGUAGE=pt_BR:pt LC_ALL=pt_BR.UTF-8
ENV TZ=America/Sao_Paulo

WORKDIR /app
COPY --from=build /dist .

ENTRYPOINT ["dotnet", "FiapX.Worker.dll"]
```

---

## 2. Naming conventions

| Artifact | Pattern | Example |
|---|---|---|
| Solution file | `FiapX.{ServiceName}.sln` | `FiapX.Notifier.sln` |
| Assembly prefix | `FiapX.` (no ServiceName) | `FiapX.Application` |
| K8s namespace | `{service-name}` | `notifier` |
| Helm release | `{service-name}` | `notifier` |
| ECR repository | `fiapx-{env}/{service-name}-cr` | `fiapx-prod/notifier-cr` |
| EKS cluster | `fiapx-{env}-cluster` | `fiapx-prod-cluster` |
| DynamoDB table | `fiapx-{env}-{table_name}-db` | `fiapx-prod-videos-db` |
| SQS queue | `fiapx-{env}-{queue-name}` | `fiapx-prod-video-processing-completed` |
| ConfigMap | `{service-name}-configs` | `notifier-configs` |
| K8s secret | `{service-name}-{purpose}` | `notifier-aws`, `notifier-email` |
| ClusterSecretStore | `fiapx-aws-secrets` (shared, never recreate) | — |
| SonarQube project | `fiapx-{service-name}` | `fiapx-notifier` |
| GitHub var | `SERVICE_NAME` | `notifier` |

Assembly namespaces use `FiapX.` prefix only — the service name appears in the solution file but **not** in project/namespace names.

---

## 3. Docker Compose and LocalStack

Every service ships a `docker-compose.yml` at the repo root and shell scripts under `scripts/localstack/`. LocalStack init scripts are mounted as `ready.d` hooks and run automatically on container startup.

The exact services declared in `docker-compose.yml` and the number of LocalStack scripts depend on what the service uses. The specific service-type skills (ScaledJob SQS, ScaledJob SQS+DynamoDB, API) detail what goes in each file. The base rule is:

- `SERVICES=sqs` — always present for SQS workers
- `SERVICES=sqs,dynamodb` — add `dynamodb` when the service reads/writes DynamoDB
- `mailpit` service — only for services that send email

Example for a SQS + email worker (like fiapx-notifier):

```yaml
name: fiapx-{service-name}

services:
  localstack:
    image: localstack/localstack:3
    environment:
      - SERVICES=sqs
    ports:
      - "4566:4566"
    volumes:
      - ./scripts/localstack:/etc/localstack/init/ready.d:ro

  mailpit:
    image: axllent/mailpit:v1.28
    environment:
      - MP_DATABASE=/data/mailpit.db
      - MP_MAX_AGE=7d
      - TZ=America/Sao_Paulo
      - MP_SMTP_AUTH=postmaster@fiapx.io:xFCsMj6a4NWbZgr5
      - MP_SMTP_AUTH_ALLOW_INSECURE=true
    ports:
      - "1025:1025"
      - "8025:8025"
    volumes:
      - mailpit:/data
    healthcheck:
      test: 'wget --spider -q http://localhost:8025/api/v1/info'
      interval: 2s
      timeout: 5s
      retries: 10

volumes:
  mailpit:
    name: fiapx-{service-name}-mailpit
```

LocalStack queue init script (`scripts/localstack/0-queues.sh`):

```bash
#!/bin/bash

QUEUES=(
  'fiapx-dev-{queue-name}'
)

for QUEUE in "${QUEUES[@]}"; do
  awslocal sqs create-queue --queue-name "$QUEUE" > /dev/null
  echo "Queue '$QUEUE' created."
done
```

---

## 4. DynamoDB local table setup

Only for services that use DynamoDB. Skip this section for pure SQS workers without persistence.

Scripts live in `scripts/localstack/` alongside queue scripts. Numbering follows execution order (e.g., `0-tables.sh` runs before `1-queues.sh` if both exist, or use a single numbered prefix if only one type).

### Table naming in scripts

Use the TC5 convention: `fiapx-dev-{table_name}-db`. The `-db` suffix is mandatory (part of the standard naming — do not omit it as TC4 did).

### Script pattern

Derived from TC4 (`mechanics-billing`) with TC5 naming applied:

```bash
#!/bin/bash

TABLE="fiapx-dev-{table_name}-db"
awslocal dynamodb create-table \
  --table-name "$TABLE" \
  --attribute-definitions \
    AttributeName=id,AttributeType=S \
  --key-schema AttributeName=id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST > /dev/null
echo "Table '$TABLE' created."
```

When the table has Global Secondary Indexes, declare their key attributes in `--attribute-definitions` and add `--global-secondary-indexes`:

```bash
#!/bin/bash

TABLE="fiapx-dev-{table_name}-db"
awslocal dynamodb create-table \
  --table-name "$TABLE" \
  --attribute-definitions \
    AttributeName=id,AttributeType=S \
    AttributeName={gsiKey},AttributeType=S \
  --key-schema AttributeName=id,KeyType=HASH \
  --global-secondary-indexes '[
    {
      "IndexName": "{gsiKey}-index",
      "KeySchema": [
        {"AttributeName": "{gsiKey}", "KeyType": "HASH"}
      ],
      "Projection": {"ProjectionType": "ALL"}
    }
  ]' \
  --billing-mode PAY_PER_REQUEST > /dev/null
echo "Table '$TABLE' created."
```

### What the Terraform module defines (production)

The Terraform module (`fiapx-infra/database/table_module`) always creates tables with:
- Hash key: `id` (type `S`)
- Billing mode: `PAY_PER_REQUEST`
- TTL on `expireAt` attribute
- Point-in-time recovery (prod only)
- Server-side encryption

TTL, PITR, and encryption are not reproduced in LocalStack scripts — LocalStack community edition ignores them.

---

## 5. Helm chart

### Chart.yaml

```yaml
apiVersion: v2
name: fiapx-keda
type: application
version: 0.1.0
appVersion: "1.0.0"
```

### values.yaml (minimum required sections)

```yaml
app:
  project: fiapx
  name: {service-name}
  version: 1.0.0
  env: dev

image:
  repository: ""
  tag: latest

aws:
  useLocalstack: false
  region: us-east-1

queue:
  event: {EventName}
  name: "{queue-short-name}"
  url: ""

secrets:
  clusterSecretStore: fiapx-aws-secrets
```

### Required templates (all services)

**aws-secret.yaml** — empty Secret replicated by Reflector from `external-secrets/aws-credentials`:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: {{ .Values.app.name }}-aws
  annotations:
    "helm.sh/hook": pre-install
    "helm.sh/hook-weight": "-15"
    "reflector.v1.k8s.emberstack.com/reflects": "external-secrets/aws-credentials"
```

**keda-auth.yaml** — TriggerAuthentication for SQS:

```yaml
apiVersion: keda.sh/v1alpha1
kind: TriggerAuthentication
metadata:
  name: {{ .Values.app.name }}-keda-auth
spec:
  secretTargetRef:
    - parameter: awsAccessKeyID
      name: {{ .Values.app.name }}-aws
      key: access-key-id
    - parameter: awsSecretAccessKey
      name: {{ .Values.app.name }}-aws
      key: secret-access-key
    - parameter: awsSessionToken
      name: {{ .Values.app.name }}-aws
      key: session-token
```

**config-map.yaml** — maps env short codes and queue names:

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Values.app.name }}-configs
data:
  {{- $envMap := dict "dev" "Development" "stg" "Staging" "prod" "Production" }}
  {{- $envName := index $envMap .Values.app.env | default "Development" }}
  ASPNETCORE_ENVIRONMENT: {{ $envName | quote }}
  AppInfo__Name: {{ .Values.app.name | quote }}
  AppInfo__Version: {{ .Values.app.version | quote }}
  AwsCredentials__UseLocalstack: "false"
  MessagingOptions__QueueNames__{{ $.Values.queue.event }}: "{{ $.Values.app.project }}-{{ $.Values.app.env }}-{{ $.Values.queue.name }}"
  # add other service-specific env vars here
```

**scaled-job.yaml** — KEDA ScaledJob (1 message = 1 Job):

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledJob
metadata:
  name: {{ .Values.app.name }}
spec:
  jobTargetRef:
    template:
      spec:
        containers:
          - name: {{ .Values.app.name }}
            image: {{ .Values.image.repository | required "Parameter image.repository is required." }}:{{ .Values.image.tag }}
            imagePullPolicy: Always
            envFrom:
              - configMapRef:
                  name: {{ .Values.app.name }}-configs
            env:
              - name: AwsCredentials__AccessKey
                valueFrom:
                  secretKeyRef:
                    name: {{ .Values.app.name }}-aws
                    key: access-key-id
              - name: AwsCredentials__SecretAccessKey
                valueFrom:
                  secretKeyRef:
                    name: {{ .Values.app.name }}-aws
                    key: secret-access-key
              - name: AwsCredentials__SessionToken
                valueFrom:
                  secretKeyRef:
                    name: {{ .Values.app.name }}-aws
                    key: session-token
              # add other secret-sourced env vars here
        restartPolicy: Never
  triggers:
    - type: aws-sqs-queue
      metadata:
        queueURL: {{ .Values.queue.url | required "Parameter queue.url is required." | quote }}
        queueLength: "1"
        awsRegion: {{ .Values.aws.region | quote }}
      authenticationRef:
        name: {{ .Values.app.name }}-keda-auth
```

### Conditional ExternalSecrets

Add one `{purpose}-secret.yaml` file per external secret the service needs. Do not declare secrets for services that do not use them.

```yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: {{ .Values.app.name }}-{purpose}
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: {{ .Values.secrets.clusterSecretStore }}
    kind: ClusterSecretStore
  target:
    name: {{ .Values.app.name }}-{purpose}
  data:
    - secretKey: {key}
      remoteRef:
        key: "{{ .Values.app.project }}-{{ .Values.app.env }}-{aws-secret-name}"
        property: {property}
```

Examples: a service that sends email adds `email-secret.yaml`; a service without email omits it entirely. Specific service-type skills list which ExternalSecrets each type requires.

---

## 6. Pipeline CI/CD

### ci-cd.yml structure

```yaml
name: CI/CD Pipeline

on:
  workflow_dispatch:
  push:
    branches: [main, release, develop]
  pull_request:
    branches: [main, release, develop]

permissions:
  contents: read
  actions: read
  checks: write

jobs:
  tests:
    name: Run tests
    uses: 13soat-fiapx/fiapx-infra/.github/workflows/dotnet-tests.yml@main
    with:
      enable_sonar: ${{ (github.event_name == 'pull_request' && github.base_ref == 'main') || (github.event_name == 'workflow_dispatch' && github.ref_name == 'main') }}
      sonar_project_key: "fiapx-${{ vars.SERVICE_NAME }}"
    secrets: inherit

  resolve-environment:
    name: Resolve environment name
    if: github.event_name == 'push' || github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    outputs:
      environment: ${{ steps.resolve.outputs.environment }}
    steps:
      - uses: actions/checkout@v5
      - id: resolve
        uses: 13soat-fiapx/fiapx-infra/.github/actions/resolve-environment@main

  deploy:
    name: Deploy Helm
    needs: [tests, resolve-environment]
    uses: 13soat-fiapx/fiapx-infra/.github/workflows/deploy-helm.yml@main
    with:
      environment: ${{ needs.resolve-environment.outputs.environment }}
      service-name: ${{ vars.SERVICE_NAME }}
    secrets: inherit
```

When the service needs a queue URL at deploy time, add a `resolve-queue-url` job between `resolve-environment` and `deploy`:

```yaml
  resolve-queue-url:
    name: Resolve queue URL
    needs: [resolve-environment]
    runs-on: ubuntu-latest
    outputs:
      queue-url: ${{ steps.get-queue-url.outputs.queue-url }}
    steps:
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-session-token: ${{ secrets.AWS_SESSION_TOKEN }}
          aws-region: ${{ vars.AWS_REGION }}
      - id: get-queue-url
        uses: 13soat-fiapx/fiapx-infra/.github/actions/get-sqs-queue-url@main
        with:
          queue-name: {queue-short-name}
          environment: ${{ needs.resolve-environment.outputs.environment }}
```

Then pass `--set queue.url=${{ needs.resolve-queue-url.outputs.queue-url }}` via `additional-args` in the deploy job.

### Branch → environment mapping

| Branch | Environment |
|---|---|
| `develop` | `dev` |
| `release` | `stg` |
| `main` | `prod` |

Any other branch defaults to `dev` (with a warning).

### Variables and secrets

Configure at the GitHub repository/environment level:

| Type | Name | Notes |
|---|---|---|
| Variable | `SERVICE_NAME` | Lowercase service name, e.g. `notifier` |
| Variable | `AWS_REGION` | e.g. `us-east-1` |
| Secret | `AWS_ACCESS_KEY_ID` | |
| Secret | `AWS_SECRET_ACCESS_KEY` | |
| Secret | `AWS_SESSION_TOKEN` | |
| Secret | `SONAR_HOST_URL` | `http://34.231.107.126` |
| Secret | `SONAR_TOKEN` | |

All secrets are inherited via `secrets: inherit` — do not redeclare them in the workflow.

---

## 7. Checklist — creating a new service

- [ ] Create solution: `dotnet new sln -n FiapX.{ServiceName}`
- [ ] Add `global.json` (SDK 8.0.400, latestPatch)
- [ ] Create projects in `src/` with the `FiapX.` prefix (no ServiceName in project name)
- [ ] Set `RestorePackagesWithLockFile=true` in Worker.csproj and test projects
- [ ] Write `Program.cs` wiring only; all DI in `FiapX.Infra.CrossCutting`
- [ ] Copy and adapt `Dockerfile` (use `aspnet:8.0-noble-chiseled`)
- [ ] Create `docker-compose.yml` with LocalStack and the services this worker depends on
- [ ] Add `scripts/localstack/0-queues.sh` with the service's SQS queues
- [ ] Add `scripts/localstack/0-{table_name}.sh` for each DynamoDB table (if applicable)
- [ ] Create `k8s/` with the 4 required templates (scaled-job, config-map, keda-auth, aws-secret)
- [ ] Add conditional ExternalSecret templates for secrets the service actually uses
- [ ] Set `secrets.clusterSecretStore: fiapx-aws-secrets` in `values.yaml`
- [ ] Create SonarQube project at `http://34.231.107.126` named `fiapx-{service-name}`
- [ ] Set `SERVICE_NAME` variable in GitHub repo settings
- [ ] Set AWS credentials and Sonar secrets in GitHub (or environments)
- [ ] Add `ci-cd.yml` with 3 core jobs (tests, resolve-environment, deploy)
- [ ] Add `resolve-queue-url` job if service consumes SQS at startup
- [ ] Add `tests/FiapX.Tests.Unit/` and `tests/FiapX.Tests.Integration/` with MSTest

---

## 8. Anti-patterns

**Do not include the service name in project namespaces.**
Use `FiapX.Application`, not `FiapX.Notifier.Application`. Only the solution file and UserSecretsId carry the service name.

**Do not add the `IoC` suffix to CrossCutting.**
The project is `FiapX.Infra.CrossCutting`, not `FiapX.Infra.CrossCutting.IoC` (TC4 naming — not used in TC5).

**Do not use Deployment + HPA for worker services.**
All workers use KEDA `ScaledJob` (1 message = 1 Job). Never use `Deployment` or `HorizontalPodAutoscaler` for consumers.

**Do not create a ClusterSecretStore.**
The `fiapx-aws-secrets` ClusterSecretStore is created by the infra layer and shared across the entire cluster. Each service creates its own `ExternalSecret` objects in its own namespace, but never the store itself.

**Do not place ExternalSecrets in the `external-secrets` namespace.**
ExternalSecrets belong in the service's own namespace (via the Helm chart). The ClusterSecretStore is in `external-secrets` — that is infra territory.

**Do not declare secrets in the Helm chart that the service does not use.**
A service that does not send email must not include `email-secret.yaml`. Declare only what the service actually consumes.

**Do not use any SMTP provider other than Mailpit for email-sending services.**
Services that send email use `mailpit-smtp` on port 25 in all environments (dev, stg, prod). There is no AWS SES in this project.

**Do not run SonarQube analysis on every push.**
Sonar only runs on PRs targeting `main` or `workflow_dispatch` on `main`. Never enable it unconditionally.

**Do not hardcode queue URLs.**
Queue URLs change per environment. Always resolve them at deploy time using the `get-sqs-queue-url` action and pass via `additional-args`.

**Do not use RDS, Cognito, or SES.**
The AWS stack is EKS + SQS + DynamoDB + S3 + ECR + Secrets Manager only. Auth goes through Auth0 (JWT/JWKS).

**Do not omit the `-db` suffix in DynamoDB table names.**
TC5 convention is `fiapx-{env}-{table_name}-db`. TC4 used `{project}-{env}-{table_name}` without the suffix — do not carry that pattern forward.
