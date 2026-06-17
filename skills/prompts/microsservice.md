# Prompt — skill fiapx-microservice

Salvar em: `skills/fiapx-microservice/SKILL.md`

---

Você vai criar uma skill para o Claude Code chamada `fiapx-microservice`.
Essa skill é a base para criação de novos microsserviços no projeto TC5 (Hackathon FIAP X / FIAP POS-Tech Turma 13).
Ela deve ser **auto-contida** — não depende de nenhum arquivo externo, `CLAUDE.md` ou contexto adicional para funcionar.

## O que a skill deve cobrir

A skill descreve os padrões obrigatórios para qualquer novo microsserviço do TC5:

1. Estrutura de pastas e projetos .NET (camadas: Worker, Application, Domain, Infra.*)
2. Convenções de nomenclatura (namespaces, prefixos, DynamoDB, SQS)
3. Estrutura do Helm Chart (o que cada serviço deve ter no `k8s/templates/`)
4. Estrutura mínima da pipeline CI/CD (jobs: tests, resolve-environment, deploy)
5. Configuração de variáveis e secrets no GitHub Actions (incluindo SonarQube)
6. Docker Compose e LocalStack: documente que cada serviço tem um `docker-compose.yml` e um script de inicialização do LocalStack adequados ao que ele usa. As dependências variam por tipo de serviço — API, ScaledJob com SQS, ScaledJob com SQS + DynamoDB — e são detalhadas nas skills específicas. A skill base deve apenas estabelecer que esses arquivos existem e onde ficam (`scripts/localstack/`).
7. Helm Chart e secrets: documente que os ExternalSecrets declarados no chart dependem do que o serviço consome. Um serviço sem e-mail não declara a secret de Mailpit. As skills específicas detalham quais secrets cada tipo de serviço precisa.
8. Criação de tabelas DynamoDB para desenvolvimento local — apenas para serviços que usam DynamoDB (veja instruções em "Fontes de referência")
9. Checklist de criação de um novo serviço

A skill **não** cobre detalhes específicos de API REST ou ScaledJob — esses têm skills próprias.

## Fontes de referência

Examine os seguintes repositórios locais antes de escrever a skill:

- `~\projects\fiapx-notifier` — referência canônica de estrutura TC5
- `~\projects\fiapx-infra` — para entender as actions customizadas disponíveis
- `~\projects\mechanics-billing` — referência de estrutura de camadas TC4

Para a seção de DynamoDB local, compare duas fontes e documente o padrão resultante para o TC5:

- `~\projects\mechanics-billing\scripts\localstack\0.budgets.sh` — como a tabela era criada no LocalStack no TC4
- `~\projects\fiapx-infra\database\table-videos.tf` — definição atual da tabela no TC5

Leia os arquivos de configuração relevantes (`.csproj`, `Program.cs`, `k8s/templates/`, workflows) para extrair os padrões reais, não inventar.

## Formato esperado

A skill deve ser um `SKILL.md` em Markdown com:

- Descrição de quando usar a skill (1 parágrafo)
- Seções claras por tema (estrutura, nomenclatura, Helm, pipeline, checklist)
- Exemplos de código inline onde ajudam a ilustrar (estrutura de pastas, trecho de `Program.cs`, exemplo de job no workflow)
- Seção de anti-patterns (o que NÃO fazer) — derivada de decisões já tomadas no projeto

## Contexto do projeto (resumido)

- .NET 8, C#, MSTest + Moq
- AWS: EKS, SQS, DynamoDB, S3, ECR, Secrets Manager (sem RDS, sem Cognito, sem SES)
- Auth0 para autenticação (JWT via JWKS)
- Mailpit como SMTP em todos os ambientes, sem exceção — mas apenas para serviços que enviam e-mail
- KEDA ScaledJob para workers (1 mensagem = 1 Job)
- ESO com ClusterSecretStore (criado pela infra, compartilhado no cluster); cada serviço declara ExternalSecrets próprios no seu namespace — secrets são isoladas por namespace, não o SecretStore
- Reflector para replicar AWS credentials entre namespaces
- SonarQube em `http://34.231.107.126`, projeto `fiapx-{SERVICE_NAME}`
- Pipeline: reusable workflows em `13soat-fiapx/fiapx-infra`
- Sonar só roda em PR para `main` ou `workflow_dispatch` em `main`
- Nomes de tabelas DynamoDB: `fiapx-{env}-{table_name}-db`
- Nomes de filas SQS: `fiapx-{env}-{nome}`
- Logs e variáveis em inglês; comentários minimalistas em inglês
- Sem emojis em código ou documentação
