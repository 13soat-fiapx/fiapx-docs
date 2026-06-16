# Prompt — skill fiapx-scaledjob

Salvar em: `skills/fiapx-scaledjob/SKILL.md`

---

Você vai criar uma skill para o Claude Code chamada `fiapx-scaledjob`.
Essa skill cobre os padrões específicos de ScaledJobs KEDA no projeto TC5 (Hackathon FIAP X / FIAP POS-Tech Turma 13).
Ela complementa `fiapx-microservice` e deve ser **auto-contida** — não depende de nenhum arquivo externo, `CLAUDE.md` ou contexto adicional para funcionar.

## O que a skill deve cobrir

1. Estrutura do `Program.cs` com Generic Host (sem ASP.NET Core) e `IHostedService` run-once: `StartAsync` executa o handler e chama `StopApplication()` ao terminar
2. Heartbeat thread: `ChangeMessageVisibilityAsync` a cada 30s para manter a visibilidade da mensagem durante jobs longos
3. Dockerfile: usa `mcr.microsoft.com/dotnet/aspnet:8.0` (não `runtime`); tag `latest` com `imagePullPolicy: Always`
4. Helm Chart do ScaledJob:
   - `ScaledJob`, `TriggerAuthentication`, `ConfigMap`, `ExternalSecrets`
   - URL da fila declarada no `values.yaml` e passada via `--set queue.url=` no deploy
   - Padrão de nomes de filas no ConfigMap, suportando fila única e múltiplas filas:
     ```yaml
     MessagingOptions__QueueNames__{{ $.Values.queue.event }}: "{{ $.Values.app.project }}-{{ $.Values.app.env }}-{{ $.Values.queue.name }}"
     {{- range $key, $value := .Values.queueNames }}
     MessagingOptions__QueueNames__{{ $key }}: "{{ $.Values.app.project }}-{{ $.Values.app.env }}-{{ $value }}"
     {{- end }}
     ```
   - Ambas as abordagens podem coexistir no mesmo chart; se o serviço não usar uma delas, basta não declarar os valores correspondentes no `values.yaml`
5. Resolução da URL da fila em deploy time via action customizada `get-sqs-queue-url` do `fiapx-infra`, passada como `--set queue.url=` ao `helm upgrade --install` — o KEDA não suporta substituição dinâmica de env vars em `metadata.queueURL`
6. Pipeline CI/CD: job `resolve-queue-url` entre `resolve-environment` e `deploy`
7. Docker Compose e LocalStack:
   - ScaledJobs não sobem via Compose da mesma forma que uma API — documentar como testar localmente (ex: rodar o worker diretamente apontando para LocalStack)
   - Extraia o padrão do script de LocalStack do Notifier
   - **Caso base (só SQS):** script LocalStack cria apenas a fila; sem DynamoDB
   - **Caso DynamoDB:** quando o ScaledJob consome DynamoDB, adicionar ao `docker-compose.yml`:
     - `localstack` com `SERVICES=dynamodb`, `DYNAMODB_IN_MEMORY=1`, porta 4566; volumes `./scripts/localstack:/etc/localstack/init/ready.d:ro` e `./seeds:/seeds:ro`
     - `dynamodb-admin` (`aaronshaf/dynamodb-admin`, porta 8001), com `DYNAMO_ENDPOINT: http://localstack:4566`
     - Script de init (`scripts/localstack/N_tabela.sh`): `aws dynamodb create-table` com billing `PAY_PER_REQUEST`, GSI se necessário, depois `aws dynamodb batch-write-item` lendo de `/seeds/`.
     - DI: `AwsCredentialsOptions` com `UseLocalstack` (bool) e `LocalstackUrl` (string); ao registrar `IAmazonDynamoDB`, usar `BasicAWSCredentials("local", "empty-key")` + `AmazonDynamoDBConfig { ServiceURL = options.LocalstackUrl }` — extraia o padrão exato de `DataExtension.cs` no `mechanics-auth`
     - Testes de integração com DynamoDB: Testcontainers sobe `localstack/localstack:3`, monta `scripts/localstack` e `seeds`, aguarda "Ready." nos logs, expõe porta dinâmica — extraia o padrão de `TestAwsClientContainer.cs` no `mechanics-auth`
8. Secrets no Helm Chart: apenas as secrets que o serviço de fato usa. Um ScaledJob que não envia e-mail não declara secret de Mailpit. Documente os dois casos com exemplos (Notifier com e-mail, Processor sem e-mail)
9. Testes unitários e de integração: padrões específicos para ScaledJobs (mock de SQS, mock de handlers, uso de LocalStack nos testes de integração)

## Fontes de referência

Examine os seguintes repositórios antes de escrever a skill:

- `~\projects\fiapx-notifier` — referência canônica de ScaledJob no TC5; contém testes unitários e de integração, Helm Chart completo, pipeline com `resolve-queue-url`
- `~\projects\fiapx-infra\.github\actions\get-sqs-queue-url` — action para resolver URL da fila
- `~\projects\mechanics-auth` — extrair padrões de DynamoDB local (ignorar Lambda, auth e TC4):
  - `docker-compose.yml` — configuração de `localstack` e `dynamodb-admin`
  - `scripts/localstack/1_users_table.sh` — padrão de criação de tabela e seed via JSON
  - `seeds/` — estrutura de arquivos de seed separados (produção vs. testes)
  - `src/.../DataExtension.cs` — DI condicional `IAmazonDynamoDB` com endpoint override
  - `tests/.../TestAwsClientContainer.cs` — Testcontainers com LocalStack e porta dinâmica

Leia os arquivos relevantes: `Program.cs`, `k8s/templates/`, `scripts/localstack/`, workflows, `docker-compose.yml`, projetos de teste.

## Formato esperado

A skill deve ser um `SKILL.md` em Markdown com:

- Descrição de quando usar a skill (1 parágrafo)
- Seções claras por tema
- Exemplos de código inline onde ajudam (trechos de `Program.cs`, ConfigMap, `values.yaml`, pipeline)
- Seção de anti-patterns — derivada de decisões já tomadas no projeto

## Contexto do projeto (resumido)

- .NET 8 Generic Host, sem ASP.NET Core
- KEDA ScaledJob: 1 mensagem SQS = 1 Job; scaler `aws-sqs-queue`
- ESO com ClusterSecretStore (criado pela infra); ExternalSecrets por namespace
- Reflector replica AWS credentials entre namespaces
- URL da fila não pode ser resolvida dinamicamente pelo KEDA — deve ser injetada em deploy time
- Mailpit como SMTP, mas apenas para serviços que enviam e-mail
- Logs e variáveis em inglês; comentários minimalistas em inglês
- Sem emojis em código ou documentação
