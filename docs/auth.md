# Autenticação e autorização

O sistema utiliza **Auth0** como Identity Provider. Nenhum serviço gerencia senhas ou emite tokens diretamente.

O fluxo de autenticação é:

1. O usuário autentica no Auth0 e recebe um access token JWT
2. O token é enviado no header `Authorization: Bearer <token>` em cada requisição
3. O API Gateway valida a assinatura do token via JWKS antes de encaminhar a requisição ao serviço
4. O serviço extrai o `sub` do token para identificar o usuário

## Tenant

O projeto utiliza um único tenant para todos os ambientes. Contas gratuitas do Auth0 permitem apenas um tenant e, dado o escopo acadêmico do projeto e a ausência de roles, isso não representa problema.

```plain
dev-oq5eot5o33s27xpo.us.auth0.com
```

Todos os membros do grupo têm acesso ao Dashboard. Novos membros devem ser convidados em Dashboard > Settings > Tenant Members.

## Configuração do Auth0

### Registrar uma API

Execute os passos abaixo uma vez para o projeto. A mesma API será utilizada em todos os ambientes.

1. Acesse Dashboard > Applications > APIs > **+ Create API**
2. Preencha os campos:
   - Name: `fiapx-api`
   - Identifier: URL da API (usado como `Audience` no .NET)
   - Signing Algorithm: RS256
3. Salve

### Registrar uma aplicação

Para o frontend (`fiapx-web`) ou clientes de teste:

1. Acesse Dashboard > Applications > Applications > **+ Create Application**
2. Escolha o tipo:
   - **Single Page Web Applications**: para o frontend
   - **Machine to Machine**: para testes automatizados
3. Em Settings, configure Allowed Callback URLs, Allowed Logout URLs e Allowed Web Origins
4. Em APIs, autorize a API registrada acima

## Configuração no .NET

A autenticação é encapsulada na class library `FiapX.Infra.Security`, seguindo o mesmo padrão de outros pacotes de infraestrutura do projeto.

### Auth0Options

```csharp
namespace FiapX.Infra.Security.Options;

public class Auth0Options
{
    public required string Domain { get; init; }
    public required string Audience { get; init; }
}
```

### appsettings.json

```json
{
  "Auth0": {
    "Domain": "https://dev-oq5eot5o33s27xpo.us.auth0.com/",
    "Audience": "<api-identifier-registrado-no-auth0>"
  }
}
```

**O valor de `Domain` deve incluir a barra final.** O Auth0 emite tokens com issuer `https://{domain}/`; omitir a barra causa falha de validação.

### Registro no IoC

```csharp
services.Configure<Auth0Options>(configuration.GetSection("Auth0"));
services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        var auth0 = configuration.GetSection("Auth0").Get<Auth0Options>()!;
        options.Authority = auth0.Domain;
        options.Audience = auth0.Audience;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuerSigningKey = false,
            SignatureValidator = (token, _) => new JsonWebToken(token),
        };
    });

services.AddHttpContextAccessor();
services.AddScoped<ClaimsPrincipal>(provider =>
    provider.GetRequiredService<IHttpContextAccessor>().HttpContext!.User);
services.AddScoped<ICurrentUserService, CurrentUserService>();
```

O API Gateway valida a assinatura do token antes de encaminhar a requisição. O serviço apenas extrai as claims do token sem revalidar assinatura, issuer signing key ou lifetime.

### Registro no Program.cs

```csharp
builder.Services.AddJwtAuthentication(builder.Configuration);
```

## ICurrentUserService

Interface para acesso aos dados do usuário autenticado nos controllers e handlers.

```csharp
public interface ICurrentUserService
{
    string GetUserId();
    Task<UserInfo> GetUserInfoAsync(string accessToken);
}
```

### GetUserId

Extrai o `sub` diretamente das claims do token, sem chamada de rede.

O `sub` no Auth0 tem o formato `auth0|<id>`. O valor é armazenado e comparado como string pura em todos os serviços.

```csharp
public string GetUserId() =>
    _user.FindFirstValue(ClaimTypes.NameIdentifier)!;
```

### GetUserInfoAsync

Busca nome e e-mail do usuário via endpoint `/userinfo` do Auth0, usando o access token da requisição atual. Chamado pela API ao publicar mensagens SQS, para que os ScaledJobs recebam os dados do usuário na própria mensagem e não precisem implementar essa lógica.

```csharp
public async Task<UserInfo> GetUserInfoAsync(string accessToken)
{
    using var client = _httpClientFactory.CreateClient();
    client.DefaultRequestHeaders.Authorization =
        new AuthenticationHeaderValue("Bearer", accessToken);

    var response = await client.GetAsync($"{_auth0Options.Value.Domain}userinfo");
    response.EnsureSuccessStatusCode();

    return await response.Content.ReadFromJsonAsync<UserInfo>()
        ?? throw new InvalidOperationException("Failed to retrieve user info.");
}
```

O endpoint retorna `sub`, `name`, `email` e outros claims OIDC quando o token é emitido com os scopes `openid profile email`. Certifique-se de que o cliente Auth0 solicita esses scopes ao autenticar.

Para obter o access token no controller:

```csharp
var accessToken = HttpContext.Request.Headers.Authorization
    .ToString()
    .Replace("Bearer ", string.Empty);
```

## Criação de usuários

Qualquer pessoa cria uma conta diretamente pelo frontend. Não há seed de usuários nem roles no TC5. O `sub` gerado pelo Auth0 é o identificador único do usuário em todos os serviços.

## Links úteis

- [ASP.NET Core Quickstart](https://auth0.com/docs/quickstart/backend/aspnet-core-webapi)
- [Create Applications](https://auth0.com/docs/get-started/auth0-overview/create-applications)
- [Get User Info](https://auth0.com/docs/api/authentication/user-profile/get-user-info)
- [Register APIs](https://auth0.com/docs/get-started/auth0-overview/set-up-apis)
- [Validate JWTs](https://auth0.com/docs/secure/tokens/json-web-tokens/validate-json-web-tokens)
