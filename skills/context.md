# Project Context — TC5 / Hackathon FIAP X

Contexto técnico do projeto para uso nos prompts de geração de skills.
Veja `prompts/README.md` para instruções de como usar este arquivo.

## Visão geral

Plataforma de processamento de vídeos em nuvem. O usuário envia um vídeo e faz download de um `.zip` com os frames extraídos.

## Serviços

| Serviço            | Tipo           | Responsabilidade                                      |
|--------------------|----------------|-------------------------------------------------------|
| `fiapx-api`        | API REST       | Upload, listagem de status, download de resultado     |
| `fiapx-processor`  | KEDA ScaledJob | Processa vídeo (extrai frames, gera zip, salva no S3) |
| `fiapx-notifier`   | KEDA ScaledJob | Envia e-mail ao usuário após processamento            |
| `fiapx-web`        | Frontend S3    | Interface web (SPA estática)                          |
| `fiapx-infra`      | Terraform      | Infraestrutura AWS (layers independentes)             |

## Filas SQS

- `fiapx-{env}-video-processing-requested` — API publica; processor consome
- `fiapx-{env}-video-processing-completed` — processor publica; notifier consome

Todas as filas possuem DLQ (`{nome}-dlq`) com `maxReceiveCount = 3`.

## Stack

### Aplicação

- .NET 8, C#
- API REST: ASP.NET Core
- Workers: .NET 8 Generic Host + `IHostedService` run-once
- Testes: MSTest + Moq + Testcontainers
- LocalStack para testes de integração (`localstack/localstack:3`, porta 4566)
- Mailpit como servidor SMTP em todos os ambientes (local, dev, stg, prod) — nunca SES

### Infraestrutura

- EKS (non-auto mode)
- KEDA ScaledJob (1 mensagem = 1 Job)
- Nginx Ingress Controller + NLB (criado via Terraform, sem AWS Load Balancer Controller)
- ESO (External Secrets Operator) com `ClusterSecretStore` criado pela infra (compartilhado no cluster); cada serviço declara seus próprios `ExternalSecret` no seu namespace, resultando em secrets isoladas por namespace
- Reflector (Emberstack) para replicar AWS credentials entre namespaces
- Terraform em layers independentes: `shared`, `database`, `cr`, `storage`, `messaging`, `k8s`, `notifications`, `gateway`
- Helm Chart por serviço (inclui ScaledJob ou Deployment, TriggerAuthentication, ConfigMap, ExternalSecrets)

### AWS (Academy — credenciais temporárias)

- EKS, SQS, DynamoDB, S3, ECR, API Gateway, Secrets Manager
- Sem Cognito, sem CloudFront, sem SES, sem RDS

### Auth

- Auth0 (externo ao AWS): JWT via JWKS, `sub` = userId
- Tenant: `dev-oq5eot5o33s27xpo.us.auth0.com`
- API Gateway usa JWT Authorizer nativo (não Lambda)
- Authority no .NET deve incluir trailing slash

## DynamoDB

Convenção de nomes de tabelas: `fiapx-{env}-{table_name}-db`

### Tabela de vídeos (`fiapx-{env}-videos-db`)

| Atributo                | Tipo   | Observação                                                      |
|-------------------------|--------|-----------------------------------------------------------------|
| `id`                    | String | PK — GUID (processingJobId)                                     |
| `userId`                | String | GSI `userId-index` — subject do JWT                             |
| `status`                | String | `upload_pending` / `queued` / `processing` / `succeeded` / `failed` |
| `originalFileName`      | String |                                                                 |
| `contentType`           | String |                                                                 |
| `sizeBytes`             | Number |                                                                 |
| `checksum`              | String | Opcional; informado pelo cliente                                |
| `inputFile`             | Map    | S3ObjectReference: `bucket`, `key`, `region`                   |
| `outputPrefix`          | String | Prefixo S3 onde frames e ZIP são gravados                       |
| `resultFile`            | Map    | S3ObjectReference do ZIP final; preenchido em `succeeded`       |
| `resultSizeBytes`       | Number | Opcional                                                        |
| `resultChecksum`        | String | Opcional                                                        |
| `description`           | String | Opcional                                                        |
| `author`                | String | Opcional                                                        |
| `clientReference`       | String | Opcional — identificador de negócio do cliente                  |
| `progressPercentage`    | Number | 0–100                                                           |
| `estimatedCompletionTime` | String | ISO 8601; opcional                                            |
| `messages`              | List   | Array de `{code, message, severity}`                            |
| `createdAt`             | String | ISO 8601                                                        |
| `updatedAt`             | String | ISO 8601                                                        |
| `expireAt`              | Number | Unix timestamp — TTL do DynamoDB                                |

## SonarQube

- Instância em EC2 numa conta AWS externa ao Academy: `http://34.231.107.126`
- Projetos seguem o nome do repositório: `fiapx-{SERVICE_NAME}`
- Análise condicional na pipeline: só roda em PR para `main` ou `workflow_dispatch` em `main`
- Secrets necessárias por repositório: `SONAR_HOST_URL` e `SONAR_TOKEN`

## Pipeline CI/CD

Reusable workflows em `13soat-fiapx/fiapx-infra`. Fluxo padrão por serviço:

1. `tests` — build + testes + SonarQube (condicional)
2. `resolve-environment` — determina o ambiente a partir da branch
3. `resolve-queue-url` (quando aplicável) — `aws sqs get-queue-url` via action customizada
4. `deploy` — `helm upgrade --install` com `--set` para valores dinâmicos

Actions customizadas disponíveis em `fiapx-infra/.github/actions/`:

- `apply-terraform-module`
- `ecr-tag-exists`
- `get-sqs-queue-url`
- `job-summary`
- `resolve-environment`
- `validate-terraform-module`

### Variáveis e secrets por repositório

| Nome                    | Tipo     | Descrição                                         |
|-------------------------|----------|---------------------------------------------------|
| `AWS_ACCESS_KEY_ID`     | Secret   | Credenciais da AWS Academy                        |
| `AWS_SECRET_ACCESS_KEY` | Secret   | Credenciais da AWS Academy                        |
| `AWS_SESSION_TOKEN`     | Secret   | Credenciais da AWS Academy                        |
| `AWS_REGION`            | Variable | `us-east-1`                                       |
| `SERVICE_NAME`          | Variable | Nome do serviço sem o prefixo `fiapx-`            |
| `SONAR_HOST_URL`        | Secret   | `http://34.231.107.126`                           |
| `SONAR_TOKEN`           | Secret   | Token gerado no projeto do SonarQube              |

## Estrutura de camadas (.NET)

```plain
src/
  FiapX.Worker/               # Ponto de entrada — ASP.NET Core (API) ou Generic Host (worker)
  FiapX.Application/          # Use cases, consumers, services, options
  FiapX.Domain/               # Entidades, eventos, interfaces de repositório
  FiapX.Infra.*/              # Implementações: Data, Messaging, EmailSender, CrossCutting.IoC
tests/
  FiapX.Tests.Unit/
  FiapX.Tests.Integration/
```

Para ScaledJobs: `FiapX.Worker` usa Generic Host sem ASP.NET Core; `IHostedService` run-once com heartbeat thread (`ChangeMessageVisibilityAsync` a cada 30s).
Para APIs: `FiapX.Worker` usa ASP.NET Core; Dockerfile usa `mcr.microsoft.com/dotnet/aspnet:8.0`.

## Convenções

### Nomenclatura

- Prefixo dos serviços: `fiapx-`
- Namespaces .NET: `FiapX.{Layer}` (ex: `FiapX.Application`, `FiapX.Domain`)
- Filas SQS: `fiapx-{env}-{nome}`
- Tabelas DynamoDB: `fiapx-{env}-{table_name}-db`

### Testes

- Framework: MSTest + Moq
- Nomes completos em arrow functions de mock: `repository => repository.Upsert(...)`, nunca `r => r.Upsert(...)`
- Testcontainers para integração (LocalStack)

### Código e documentação

- Logs e variáveis em inglês
- Comentários minimalistas, em inglês
- Sem emojis em código ou documentação
- Documentação em português com acentos corretos; termos técnicos em inglês como estão

## Repositórios de referência

| Repositório          | Referência para                                              |
|----------------------|--------------------------------------------------------------|
| `fiapx-notifier`     | Padrão canônico de ScaledJob no TC5                          |
| `mechanics-billing`  | Estrutura de camadas, DynamoDB, SQS consumer/publisher (TC4) |
| `mechanics-example`  | Estrutura de API e controllers (TC4; ignorar Infra.Data)     |
