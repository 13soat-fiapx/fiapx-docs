# Prompt — skill fiapx-api

Salvar em: `skills/fiapx-api/SKILL.md`

---

Você vai criar uma skill para o Claude Code chamada `fiapx-api`.
Essa skill cobre os padrões específicos de APIs REST no projeto TC5 (Hackathon FIAP X / FIAP POS-Tech Turma 13).
Ela complementa `fiapx-microservice` e deve ser **auto-contida** — não depende de nenhum arquivo externo, `CLAUDE.md` ou contexto adicional para funcionar.

## O que a skill deve cobrir

1. Estrutura do `Program.cs` com ASP.NET Core: registro de middlewares, autenticação, Swagger, rota base por serviço
2. Estrutura de controllers: padrão de rotas, uso de `[Authorize]`, leitura do `userId` a partir do claim `sub` do JWT. Controllers são enxutas — apenas injetam o AppService concreto e delegam. Sem lógica de negócio.
3. Padrão de request/response: DTOs, validação com FluentValidation, respostas padronizadas
4. Middlewares: tratamento global de exceções; quais middlewares são obrigatórios e em que ordem
5. Autenticação: a API configura autenticação via `AddJwtAuthentication` (implementação detalhada em `docs/auth.md`); a validação do token JWT é feita pelo API Gateway — o serviço extrai o `sub` do token sem revalidar assinatura. Documente apenas o registro do middleware e como acessar o `userId` no controller, sem detalhar a implementação de auth
6. Upload para S3: padrão de recebimento de arquivo (`IFormFile`), upload para S3 e retorno da chave gerada
7. Docker Compose: dependências típicas de uma API (localstack, mailpit se aplicável, dynamodb-admin opcional para desenvolvimento)
8. LocalStack: script cria filas SQS e tabelas DynamoDB que a API usa diretamente
9. Secrets no Helm Chart: quais ExternalSecrets uma API tipicamente declara (AWS credentials via Reflector, secrets de serviços consumidos)
10. Testes: documente apenas a estrutura de infraestrutura de testes de integração (`WebApplicationFactory`, `TestAwsClientContainer`, `TestTokenGenerator`). Não documente padrões de asserção, cobertura ou testes unitários de controllers — isso é responsabilidade da skill de testes. Controllers são testadas via testes de integração chamando a URL diretamente; a camada de Application é testada em testes unitários dos AppServices.

## Fontes de referência

Examine os seguintes repositórios antes de escrever a skill:

- `~\projects\mechanics-billing` — referência principal de estrutura de API, controllers, middlewares, request/response, testes
- `~\projects\mechanics-example` — referência adicional de controllers e estrutura; ignorar `Infra.Data` (MSSQL, não aplicável ao TC5)
- `~\projects\fiapx-api` — referência do TC5; usar o que estiver implementado, complementar com padrões do Billing onde ainda não houver código suficiente

Leia os arquivos relevantes: `Program.cs`, `Controllers/`, `Extensions/`, `Middlewares/`, `k8s/templates/`, `scripts/localstack/`, `docker-compose.yml`, projetos de teste.

Não documente padrões de Datadog ou observabilidade — não está nos planos para o TC5.

## Formato esperado

A skill deve ser um `SKILL.md` em Markdown com:

- Descrição de quando usar a skill (1 parágrafo)
- Seções claras por tema
- Exemplos de código inline onde ajudam (trechos de `Program.cs`, controller, pipeline)
- Seção de anti-patterns — derivada de decisões já tomadas no projeto

## Contexto do projeto (resumido)

- .NET 8, ASP.NET Core
- Dockerfile: `mcr.microsoft.com/dotnet/aspnet:8.0`
- Auth0 como Identity Provider; API Gateway valida o JWT — o serviço apenas extrai o `sub` como `userId`
- Controllers enxutas: injetam AppService concreto e delegam; lógica fica na camada Application
- Testes unitários testam AppServices, não controllers; controllers são testadas via integração
- Sem Datadog, sem observabilidade por enquanto
- ESO com ClusterSecretStore (criado pela infra); ExternalSecrets por namespace
- Reflector replica AWS credentials entre namespaces
- Mailpit como SMTP — apenas se o serviço enviar e-mail
- Logs e variáveis em inglês; comentários minimalistas em inglês
- Sem emojis em código ou documentação
