# Prompt — skill fiapx-tests

Salvar em: `skills/fiapx-tests/SKILL.md`

---

Você vai criar uma skill para o Claude Code chamada `fiapx-tests`.
Essa skill cobre os padrões de teste adotados no projeto TC5 (Hackathon FIAP X / FIAP POS-Tech Turma 13) para dois tipos de serviço: APIs REST e ScaledJobs (workers SQS).
Ela complementa `fiapx-microservice`, `fiapx-api` e `fiapx-scaledjob` e deve ser **auto-contida** — não depende de nenhum arquivo externo, `CLAUDE.md` ou contexto adicional para funcionar.

## O que a skill deve cobrir

1. **Estrutura de pastas**: um subdiretório de testes por tipo de serviço (API vs. ScaledJob); `Tests/` espelha os namespaces do projeto principal; `Helpers/` contém infraestrutura; `Mocks/` contém dados e fakes
2. **Nomenclatura**: projetos (`{Project}.Tests.Unit`, `{Project}.Tests.Integration`), classes e métodos de teste (`It_Should{Resultado}_{Condicao}`), builders de dados (`Build*` para requests, `Create*` para entidades/mensagens), containers (`Test{ServiceName}Container`)
3. **Testes unitários**: instanciação direta do serviço sem container de DI, Moq para dependências, `Mock.Of<T>()` vs `new Mock<T>()`, spy customizado para serviços com múltiplos métodos a verificar
4. **Testes de integração — API**: `ApplicationFactory` (herda de `WebApplicationFactory<Program>`), `TestTokenGenerator` com **chave simétrica** (veja seção JWT abaixo), substituição de serviços externos via `ConfigureWebHost`
5. **Testes de integração — ScaledJob**: `WorkerHost` estático com `Host.CreateDefaultBuilder()` + configuração em memória apontando para os endpoints dos containers de teste; padrão de enviar mensagem à fila e executar o host
6. **Containers Testcontainers**: `TestSqsContainer` (LocalStack **v3** — veja nota abaixo), `TestSmtpServerContainer` (Mailpit, quando o serviço envia e-mail); iniciados em paralelo no `AssemblyInitialize`; descartados no `AssemblyCleanup`
7. **`TestProperties`**: `[AssemblyInitialize]` / `[AssemblyCleanup]` com containers em paralelo, propriedades estáticas expostas para os testes
8. **Builders de dados de teste**: classe `{Domain}Mocks` estática com convenções `Build*` (requests) e `Create*` (entidades e mensagens SQS)
9. **Asserções**: `using static Microsoft.VisualStudio.TestTools.UnitTesting.Assert`; exemplos de HTTP, filas SQS, e-mails via API Mailpit
10. **Scripts LocalStack**: localização, convenção de nomes, como o `TestSqsContainer` os carrega via resource mapping; os mesmos scripts servem para dev local e para testes
11. **Testes de comportamento (BDD)**: camada opcional com Reqnroll; estrutura de `Features/`, `Steps/`, `Drivers/` e `Hooks/`; feature files em Gherkin (português); padrão de `ApiHook` com `[BeforeTestRun]`/`[AfterTestRun]`; `Driver` encapsulando chamadas HTTP; `ScenarioContext` para passar estado entre steps. Documente a camada completa — cada equipe decide se a adota.
12. **Dependências NuGet**: lista por camada de teste (Unit, Integration, Behavior)
13. **Anti-patterns e checklist**: erros comuns e lista de verificação ao criar uma nova suite

## Sobre JWT em testes de integração de APIs

O TC5 configura o middleware de JWT com `ValidateIssuerSigningKey = false` e um `SignatureValidator` que aceita qualquer token sem verificar assinatura (o API Gateway é responsável por essa validação). Isso tem implicações diretas nos testes:

- O `TestTokenGenerator` **não precisa de RSA**. Use chave simétrica (`SymmetricSecurityKey` + `SecurityAlgorithms.HmacSha256`) — mais simples e suficiente.
- A `ApplicationFactory` **não exporta chave pública**. Em vez disso, substitui as opções Auth0 (Domain e Audience) via `Environment.SetEnvironmentVariable` ou `ConfigureWebHost` para valores de teste, de modo que o middleware não tente alcançar a rede.
- Garanta que o token gerado pelo `TestTokenGenerator` carregue as claims necessárias: `sub` (identificador do usuário) e quaisquer outras que os controllers extraiam.

Leia `~\projects\fiapx-docs\docs\auth.md` para entender o registro exato do middleware JWT no TC5 e derivar a configuração correta da `ApplicationFactory`.

## Sobre a versão do LocalStack

Use sempre a imagem `localstack/localstack:3` (LocalStack v3). A partir da v4, o LocalStack exige autenticação com conta na plataforma LocalStack Cloud, o que inviabiliza o uso anônimo em CI/CD e ambientes de desenvolvimento. Todos os containers Testcontainers e volumes Docker Compose do projeto devem referenciar explicitamente a tag `:3`, nunca `:latest` (que avançaria para v4 automaticamente).

## Fontes de referência

Examine os seguintes repositórios antes de escrever a skill:

- `~\projects\fiapx-notifier` — referência canônica TC5 de ScaledJob com testes; leia: `TestProperties.cs`, `Helpers/TestSqsContainer.cs`, `Helpers/TestSmtpServerContainer.cs`, `Helpers/WorkerHost.cs`, `Tests/Consumers/`, `Tests/Email/`, `Mocks/`, projetos `.csproj`, `scripts/localstack/`
- `~\projects\mechanics-example` — referência de API com testes de integração e BDD; leia: `Helpers/ApplicationFactory.cs`, `Helpers/TestTokenGenerator.cs`, `Helpers/TestProperties.cs`, `Helpers/TestAwsClientContainer.cs`, `Helpers/TestSmtpServerContainer.cs`, `Mocks/`, `Helpers/DbContextTestBuilder.cs`, `Tests/Customers/`, `Hooks/ApiHook.cs`, `Drivers/`, `Steps/`, `Features/`, projetos `.csproj` — **adaptar**: remover RSA (usar simétrico), remover MSSQL (TC5 usa DynamoDB via LocalStack)
- `~\projects\fiapx-docs\docs\auth.md` — entender a configuração JWT do TC5

## Formato esperado

A skill deve ser um `SKILL.md` em Markdown com:

- Descrição de quando usar a skill (1 parágrafo)
- Seções claras por tema
- Exemplos de código inline onde ajudam (trechos de `TestTokenGenerator`, `ApplicationFactory`, `WorkerHost`, `TestSqsContainer`, método de teste)
- Seção de anti-patterns — derivada de decisões já tomadas no projeto

## Contexto do projeto (resumido)

- .NET 8, MSTest + Moq, Testcontainers v4.x
- Dois tipos de serviço: API REST (ASP.NET Core) e ScaledJob (Generic Host, sem ASP.NET Core)
- Auth0 como Identity Provider; **API Gateway valida a assinatura JWT** — o serviço não revalida; testes usam chave simétrica
- AWS: SQS (mensageria), DynamoDB (persistência em alguns serviços), S3 (upload); **sem SQL Server**
- LocalStack v3 (`localstack/localstack:3`) para emular AWS em dev e testes — v4 exige autenticação, nunca usar `:latest`
- Mailpit como SMTP — apenas para serviços que enviam e-mail
- Observabilidade (Datadog/OpenTelemetry) é coberta pela skill `fiapx-observability`, não por esta
- Logs e variáveis em inglês; comentários minimalistas em inglês
- Sem emojis em código ou documentação
