# Prompt — skill fiapx-api

Salvar em: `skills/fiapx-api/SKILL.md`

---

Você vai criar uma skill para o Claude Code chamada `fiapx-api`.
Essa skill cobre os padrões específicos de APIs REST no projeto TC5 (Hackathon FIAP X / FIAP POS-Tech Turma 13).
Ela complementa `fiapx-microservice` e deve ser **auto-contida** — não depende de nenhum arquivo externo, `CLAUDE.md` ou contexto adicional para funcionar.

## O que a skill deve cobrir

1. Estrutura do `Program.cs` com ASP.NET Core: registro de middlewares, autenticação, Swagger, rota base por serviço
2. Estrutura de controllers: padrão de rotas, uso de `[Authorize]`, leitura do `userId` a partir do claim `sub` do JWT. Controllers são enxutas — apenas injetam o AppService concreto e delegam. Sem lógica de negócio. Documente o padrão de XmlDoc (`<summary>`, `<returns>`, `<response code>`) em controllers e requests para geração automática do Swagger.
3. Estrutura da camada Application por domínio: pasta `[Dominio]/` contendo subpastas `Requests/`, `Responses/`, `Services/` e `Validators/`. AppServices implementam interface registrada automaticamente no IoC. Validators estendem `AbstractValidator<TRequest>` e são aplicados via filtro de requisição. DTOs de request e response são sempre separados.
4. Padrão de request/response: DTOs, validação com FluentValidation, respostas padronizadas (`CreateItemResponse`, `PagedList`)
5. Middlewares: tratamento global de exceções; quais middlewares são obrigatórios e em que ordem
6. Autenticação: a API configura autenticação via `AddJwtAuthentication` (implementação detalhada em `docs/auth.md`); a validação do token JWT é feita pelo API Gateway — o serviço extrai o `sub` do token sem revalidar assinatura. Documente apenas o registro do middleware e como acessar o `userId` no controller, sem detalhar a implementação de auth
7. Upload para S3: padrão de recebimento de arquivo (`IFormFile`), upload para S3 e retorno da chave gerada
8. Docker Compose: dependências típicas de uma API (localstack, mailpit se aplicável, dynamodb-admin opcional para desenvolvimento)
9. LocalStack: script cria filas SQS e tabelas DynamoDB que a API usa diretamente
10. Secrets no Helm Chart: quais ExternalSecrets uma API tipicamente declara (AWS credentials via Reflector, secrets de serviços consumidos)
11. Testes: documente apenas a estrutura de infraestrutura de testes de integração (`WebApplicationFactory`, `TestAwsClientContainer`, `TestTokenGenerator`). Não documente padrões de asserção, cobertura ou testes unitários de controllers — isso é responsabilidade da skill de testes. Controllers são testadas via testes de integração chamando a URL diretamente; a camada de Application é testada em testes unitários dos AppServices.

## Fontes de referência

Examine os seguintes repositórios antes de escrever a skill:

- `~\projects\mechanics-billing` — referência principal de estrutura de API, controllers, middlewares, request/response, testes; ler `Controllers/`, `Application/`, `Middlewares/`, `Extensions/`
- `~\projects\mechanics-example` — referência adicional de controllers e estrutura; ignorar `Infra.Data` (MSSQL, não aplicável ao TC5)
- `~\projects\fiapx-api` — referência do TC5; usar o que estiver implementado, complementar com padrões do Billing onde ainda não houver código suficiente

Existe uma versão prévia desta skill gerada anteriormente em `skills/fiapx-api/SKILL.md`. Use-a como ponto de partida, mas revise com base nas fontes acima e nas instruções deste prompt — especialmente as seções de controllers, Application e testes.

Leia os arquivos relevantes: `Program.cs`, `Controllers/`, `Extensions/`, `Middlewares/`, `Application/`, `k8s/templates/`, `scripts/localstack/`, `docker-compose.yml`, projetos de teste.

Não documente padrões de observabilidade (Datadog/OpenTelemetry) nesta skill — isso é responsabilidade da skill `fiapx-observability`, que complementa esta.

## Formato esperado

A skill deve ser um `SKILL.md` em inglês com:

- Descrição de quando usar a skill (1 parágrafo)
- Seções numeradas (`## 1. Project structure`, `## 2. Program.cs`, etc.)
- Exemplos de código inline onde ajudam (trechos de `Program.cs`, controller, Application)
- Seção de anti-patterns com `**Do not ...**` — derivada de decisões já tomadas no projeto

## Contexto do projeto (resumido)

- .NET 8, ASP.NET Core
- Dockerfile: `mcr.microsoft.com/dotnet/aspnet:8.0`
- Auth0 como Identity Provider; API Gateway valida o JWT — o serviço apenas extrai o `sub` como `userId`
- Controllers enxutas: injetam AppService concreto e delegam; lógica fica na camada Application
- Camada Application organizada por domínio: Requests, Responses, Services, Validators
- Testes unitários testam AppServices, não controllers; controllers são testadas via integração
- Observabilidade (Datadog/OpenTelemetry) é coberta pela skill `fiapx-observability`, não por esta
- ESO com ClusterSecretStore (criado pela infra); ExternalSecrets por namespace
- Reflector replica AWS credentials entre namespaces
- Mailpit como SMTP — apenas se o serviço enviar e-mail
- Logs e variáveis em inglês; comentários minimalistas em inglês
- Primary constructors em toda classe que tiver exatamente um construtor com parâmetros; sem construtores explícitos nesses casos; sem primary constructor quando não há parâmetros
- Sem emojis em código ou documentação
