# Autenticação e autorização

O sistema utiliza **Auth0** como Identity Provider. Nenhum serviço gerencia senhas ou emite tokens diretamente.

O fluxo de autenticação é:

1. O usuário autentica no Auth0 e recebe um access token JWT
2. O token é enviado no header `Authorization: Bearer <token>` em cada requisição
3. O API Gateway valida a assinatura do token via JWKS antes de encaminhar a requisição ao serviço
4. O serviço extrai o `sub` do token para identificar o usuário

## Endpoints do Auth0 consumidos

O `fiapx-web` fala diretamente com o Auth0 para autenticar e cadastrar usuários.
Os endpoints abaixo são os que o sistema realmente usa, com a referência oficial de cada um.

| Endpoint | Uso no projeto | Documentação oficial |
|---|---|---|
| `POST /oauth/token` (`grant_type=password`) | Login. O `fiapx-web` envia e-mail, senha, `audience`, `client_id` e os scopes `openid profile email offline_access`, e recebe `access_token` e `refresh_token`. | [Resource Owner Password Flow](https://auth0.com/docs/get-started/authentication-and-authorization-flow/resource-owner-password-flow) |
| `POST /oauth/token` (`grant_type=refresh_token`) | Renovação do access token expirado, sem novo login. Disparado quando a API responde `401`. | [Refresh Access Token](https://auth0.com/docs/api/authentication/refresh-token/refresh-token) |
| `POST /dbconnections/signup` | Criação de conta pelo frontend, na connection `Username-Password-Authentication`. O nome vai em `user_metadata`. | [Create a new user](https://auth0.com/docs/api/authentication/signup/create-a-new-user) |
| `GET /userinfo` | Chamado pela API para obter `name` e `email` ao publicar mensagens SQS e ao responder `GET /v1/me`. | [Get User Info](https://auth0.com/docs/api/authentication/user-profile/get-user-info) |
| `GET /.well-known/jwks.json` | Consumido pelo API Gateway para validar a assinatura do JWT. | [Validate JWTs](https://auth0.com/docs/secure/tokens/json-web-tokens/validate-json-web-tokens) |

O Resource Owner Password Grant não é recomendado por ser considerado inseguro, mas optamos por utilizar pela simplicidade e por se tratar de um projeto acadêmico. Ele exige
que a connection esteja habilitada como *Password* nos Grant Types da aplicação e que a aplicação seja do tipo
Single Page Application ou Native. Para uso em produção, o fluxo recomendado pelo Auth0 é o
[Authorization Code com PKCE](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow-with-pkce).

O scope `offline_access` é o que faz o Auth0 emitir o refresh token. Sem ele a sessão expira sem possibilidade
de renovação.

## Endpoint de usuário na API

Além dos endpoints do Auth0, a própria API expõe:

| Endpoint | Retorno | Uso |
|---|---|---|
| `GET /v1/me` | `{ id, name, email }` | Dados do usuário autenticado. A API resolve o `sub` a partir do JWT e complementa nome e e-mail via `/userinfo`, para que o cliente não precise chamar o Auth0 nem decodificar o token. |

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

A autenticação é encapsulada na class library `FiapX.Infra.CrossCutting`.

### Auth0Options

O API Gateway já validou a assinatura antes de encaminhar a requisição, então o serviço não precisa de
`Domain` nem `Audience` para validar tokens. A única configuração necessária é o endpoint de `/userinfo`.

```csharp
namespace FiapX.Infra.CrossCutting.Options;

public sealed class Auth0Options
{
    public const string SectionName = "Auth0";

    public string UserInfoEndpoint { get; init; } = string.Empty;
}
```

### appsettings.json

```json
{
  "Authentication": { "Enabled": true },
  "Auth0": {
    "UserInfoEndpoint": "https://dev-oq5eot5o33s27xpo.us.auth0.com/userinfo"
  },
  "LocalUser": {
    "Id": "auth0|local-user",
    "Name": "Local User",
    "Email": "local.user@example.com"
  }
}
```

`Authentication:Enabled` deve ser `true` em ambientes com gateway. Com `false`, a API aceita requisições sem
token e resolve o usuário pelos headers `X-User-Id`, `X-User-Name` e `X-User-Email`, caindo na seção
`LocalUser` quando ausentes — mecanismo exclusivo para execução local, nunca habilitado em ambiente publicado.

### Registro no IoC

```csharp
services.AddHttpContextAccessor();
services.Configure<Auth0Options>(configuration.GetSection(Auth0Options.SectionName));
services.AddScoped<ICurrentUserService, CurrentUserService>();
services.AddHttpClient<IUserProfileService, Auth0UserProfileService>();
services.AddAuthenticationWithoutValidation();
services.AddAuthorization();
```

O `AddAuthenticationWithoutValidation` registra o JwtBearer com **toda** a validação desligada
(`ValidateIssuer`, `ValidateAudience`, `ValidateLifetime`, `ValidateIssuerSigningKey`) e um `SignatureValidator`
que apenas desserializa o token. Isso é deliberado: **quem valida é o API Gateway**. O serviço só lê as claims.

> Como consequência, a API **não pode ser exposta diretamente**. Sem o gateway à frente, qualquer JWT não
> assinado com o `sub` desejado seria aceito.

### Registro no Program.cs

```csharp
builder.Services.AddJwtAuthentication(builder.Configuration);
```

## Acesso aos dados do usuário

São duas abstrações com propósitos distintos.

### ICurrentUserService — leitura local, sem rede

```csharp
public interface ICurrentUserService
{
    string UserId { get; }
    string UserName { get; }
    string UserEmail { get; }
}
```

Lê as claims do token já presente na requisição. `UserId` vem de `ClaimTypes.NameIdentifier` ou `sub`; o `sub`
no Auth0 tem o formato `auth0|<id>` e é armazenado e comparado como string pura em todos os serviços. Com
`Authentication:Enabled = true`, a ausência do `sub` lança `UnauthorizedAccessException`.

`UserName` e `UserEmail` só existem nas claims se o token tiver sido emitido com os scopes
`openid profile email`. Caso contrário, caem no fallback local.

### IUserProfileService — consulta ao Auth0

```csharp
public interface IUserProfileService
{
    Task<UserProfile> GetCurrentUserAsync(CancellationToken cancellationToken);
}

public sealed record UserProfile(string Id, string? Name, string? Email);
```

Implementado por `Auth0UserProfileService`, que repassa o header `Authorization` da requisição atual para o
`/userinfo` do Auth0 e devolve `sub`, `name` e `email`. É o que responde o `GET /v1/me` e o que alimenta os
dados do usuário nas mensagens SQS, para que os ScaledJobs recebam nome e e-mail no próprio payload sem
precisar falar com o Auth0.

A resposta é verificada: se o `sub` retornado pelo `/userinfo` não for idêntico ao `UserId` da requisição, o
serviço lança `ForbiddenException`. Isso impede que um token de terceiro seja usado para ler o perfil de outro
usuário.

## Criação de usuários

Qualquer pessoa cria uma conta diretamente pelo frontend, que chama `POST /dbconnections/signup` na connection
`Username-Password-Authentication`. Não há seed de usuários nem roles no TC5. O `sub` gerado pelo Auth0 é o
identificador único do usuário em todos os serviços.

A política de senha aplicada pelo frontend antes de chamar o Auth0 exige no mínimo 8 caracteres e pelo menos 3
entre maiúscula, minúscula, número e caractere especial - o mesmo critério do nível *Fair* do Auth0.

## Links úteis

- [ASP.NET Core Quickstart](https://auth0.com/docs/quickstart/backend/aspnet-core-webapi)
- [Authentication API](https://auth0.com/docs/api/authentication) — referência completa dos endpoints
- [Authorization Code com PKCE](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow-with-pkce)
- [Create Applications](https://auth0.com/docs/get-started/auth0-overview/create-applications)
- [Create a new user](https://auth0.com/docs/api/authentication/signup/create-a-new-user)
- [Get User Info](https://auth0.com/docs/api/authentication/user-profile/get-user-info)
- [Refresh Tokens](https://auth0.com/docs/secure/tokens/refresh-tokens)
- [Register APIs](https://auth0.com/docs/get-started/auth0-overview/set-up-apis)
- [Resource Owner Password Flow](https://auth0.com/docs/get-started/authentication-and-authorization-flow/resource-owner-password-flow)
- [Validate JWTs](https://auth0.com/docs/secure/tokens/json-web-tokens/validate-json-web-tokens)
