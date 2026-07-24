# Skill: fiapx-api

Use this skill when creating or extending a REST API microservice for the TC5 project (Hackathon FIAP X / FIAP POS-Tech Turma 13). It covers `Program.cs` structure, controller patterns with XmlDoc for Swagger, Application layer organization by domain, request/response DTOs with FluentValidation, middleware pipeline, JWT auth registration, S3 file upload, Docker Compose for local dev, LocalStack init scripts, Helm chart layout for a Deployment-based service, and integration test infrastructure. This skill complements `fiapx-microservice` (shared conventions, naming, CI/CD, pipeline shape) and does **not** cover ScaledJob consumers, DynamoDB schema design, SQS message contracts, or test assertion patterns — those belong to `fiapx-tests`.

---

## 1. Project structure

```
FiapX.{ServiceName}.sln
global.json
Dockerfile
docker-compose.yml
src/
  FiapX.Api/                        # Entry point — Microsoft.NET.Sdk.Web
  FiapX.Application/                # App services, DTOs, validators, options
  FiapX.Domain/                     # Domain entities, exceptions, value objects
  FiapX.Infra.CrossCutting/         # DI registration (extension methods only)
  FiapX.Infra.Messaging/            # SQS publisher (if API publishes events)
  FiapX.Infra.Storage/              # S3 client (if API receives file uploads)
tests/
  FiapX.Tests.Unit/                 # MSTest + Moq — AppService unit tests
  FiapX.Tests.Integration/          # MSTest + Testcontainers + WebApplicationFactory
k8s/
  Chart.yaml
  values.yaml
  templates/
    deployment.yaml
    service.yaml
    ingress.yaml
    hpa.yaml
    config-map.yaml
    aws-secret.yaml
    {purpose}-secret.yaml           # One ExternalSecret per external secret (conditional)
.github/
  workflows/
    ci-cd.yml
scripts/
  localstack/
    0-{resource}.sh                 # One init script per resource type
```

Assembly prefix follows `FiapX.` — no service name in project/namespace names (same rule as `fiapx-microservice`).

---

## 2. Program.cs

```csharp
using FiapX.Api.Extensions;
using FiapX.Api.Middlewares;
using FiapX.Application.Options;
using FiapX.Infra.CrossCutting;
using Microsoft.AspNetCore.Mvc.ApplicationModels;
using System.Text.Json;
using System.Text.Json.Serialization;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers(options =>
{
    options.Conventions.Add(new RouteTokenTransformerConvention(new KebabCaseParameterTransformer()));
    options.Filters.Add<RequestValidationFilter>();
}).AddJsonOptions(options =>
    options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerDocumentation(builder.Configuration);

builder.Services
    .AddJwtAuthentication(builder.Environment)
    .AddAppServices(builder.Configuration)
    .AddRequestValidators();
    // .AddMessaging(builder.Configuration)   // add if API publishes SQS events
    // .AddStorageService(builder.Configuration) // add if API receives file uploads

builder.Services.AddHealthChecks();
builder.Services.AddGlobalCorsPolicy();

var app = builder.Build();
var appInfo = builder.Configuration.GetSection(nameof(AppInfo)).Get<AppInfo>()!;
app.UsePathBase($"/{appInfo.RoutePrefix}");

app.UseMiddleware<CorrelationIdMiddleware>();
app.UseMiddleware<RequestLoggingMiddleware>();
app.UseMiddleware<ExceptionHandlerMiddleware>();
app.UseMiddleware<DomainValidationMiddleware>();

app.UseRouting();
app.UseCors("AllowAllOrigins");
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers().RequireAuthorization();

if (!app.Environment.IsProduction())
    app.UseSwaggerDocumentation($"/{appInfo.RoutePrefix}");

app.UseHealthChecks("/health");

await app.RunAsync();
```

All service registrations live in `FiapX.Infra.CrossCutting` extension methods. `Program.cs` only wires them.

---

## 3. Controllers

Controllers are thin. They inject the concrete AppService, extract `userId` from claims when needed, delegate to the AppService, and map the result to an HTTP response. No business logic belongs in a controller.

Add XmlDoc to every controller class and action — Swagger uses it to populate operation descriptions.

### Standard authenticated controller

```csharp
/// <summary>
///     Manages video resources for the authenticated user.
/// </summary>
[ApiController]
[ApiExplorerSettings(GroupName = "v1")]
[Route("[controller]")]
[Authorize]
public class VideosController(
    VideoAppService videoService,
    ICurrentUserService currentUserService)
    : ControllerBase
{
    /// <summary>
    ///     Creates a new video.
    /// </summary>
    /// <response code="201">Video created.</response>
    /// <response code="400">Invalid request.</response>
    [HttpPost]
    [ProducesResponseType(typeof(CreateItemResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(void), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Create(CreateVideoRequest request, CancellationToken cancellationToken)
    {
        var userId = currentUserService.GetData().UserId;
        var response = await videoService.CreateAsync(request, userId, cancellationToken);
        return CreatedAtAction(nameof(GetById), new { id = response.CreatedId }, response);
    }

    /// <summary>
    ///     Returns a video by ID.
    /// </summary>
    /// <response code="200">Video found.</response>
    /// <response code="404">Video not found.</response>
    [HttpGet("{id:guid}")]
    [ProducesResponseType(typeof(GetVideoResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(void), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetById(Guid id, CancellationToken cancellationToken)
    {
        var userId = currentUserService.GetData().UserId;
        var response = await videoService.GetByIdAsync(id, userId, cancellationToken);
        return response is null ? NotFound() : Ok(response);
    }
}
```

### Anonymous controller (webhooks, public endpoints)

```csharp
/// <summary>
///     Receives payment status callbacks from the payment gateway.
/// </summary>
[ApiController]
[ApiExplorerSettings(GroupName = "v1")]
[Route("callbacks/payment")]
[AllowAnonymous]
public class PaymentCallbackController(PaymentAppService paymentService) : ControllerBase
{
    /// <summary>
    ///     Processes a payment webhook notification.
    /// </summary>
    /// <response code="202">Notification accepted.</response>
    [HttpPost]
    [ProducesResponseType(StatusCodes.Status202Accepted)]
    public async Task<IActionResult> PaymentWebhook([FromBody] JsonElement payload, CancellationToken cancellationToken)
    {
        await paymentService.ProcessWebhookAsync(payload, cancellationToken);
        return Accepted();
    }
}
```

Route convention:
- Most controllers: `[Route("[controller]")]` → `/videos`, `/users`
- Webhooks/callbacks: explicit route string → `/callbacks/payment`
- Authorization is applied globally via `MapControllers().RequireAuthorization()`; use `[AllowAnonymous]` to opt out per controller

---

## 4. Application layer structure

Organize by domain, not by artifact type:

```
FiapX.Application/
  {Domain}/
    Requests/     # Input DTOs
    Responses/    # Output DTOs
    Services/     # AppService — one class per domain
    Validators/   # FluentValidation validators
  Utils/
    IAppService.cs            # Marker interface
    CommonResponses/          # CreateItemResponse, UpdateItemResponse
    PagedList/                # PaginatedListRequest, PaginatedListResponse<T>
    Options/                  # AppInfo and other config POCOs
```

### AppService pattern

AppServices implement the `IAppService` marker interface. Controllers inject the **concrete** type — no `IVideoAppService` is needed.

```csharp
public class VideoAppService(
    IAmazonDynamoDB dynamoDb,
    IOptions<StorageOptions> storageOptions)
    : IAppService
{
    public async Task<CreateItemResponse> CreateAsync(
        CreateVideoRequest request, string userId, CancellationToken cancellationToken)
    {
        var id = Guid.NewGuid();
        // persist to DynamoDB, publish events, etc.
        return new CreateItemResponse { CreatedId = id };
    }
}
```

### Auto-registration

`AddAppServices` scans the Application assembly and registers every `IAppService` implementor as a scoped service:

```csharp
// In FiapX.Infra.CrossCutting:
public static IServiceCollection AddAppServices(this IServiceCollection services, IConfiguration configuration)
{
    var appServices = typeof(IAppService).Assembly.GetTypes()
        .Where(t => t.GetInterfaces().Contains(typeof(IAppService)));
    foreach (var svc in appServices)
        services.AddScoped(svc);

    services.Configure<AppInfo>(configuration.GetSection(nameof(AppInfo)));
    return services;
}
```

---

## 5. Authentication and userId extraction

Register authentication in `Program.cs`:

```csharp
builder.Services.AddJwtAuthentication(builder.Environment);
```

`AddJwtAuthentication` is implemented in `FiapX.Infra.CrossCutting` (details in `docs/auth.md`). The API Gateway validates the JWT — the service only reads claims from the already-validated token.

### Accessing userId in a controller

Inject `ICurrentUserService` and call `GetData().UserId`:

```csharp
var userId = currentUserService.GetData().UserId;
```

`userId` is a `string` — Auth0 `sub` format is `auth0|<id>`. Do not parse it as a GUID.

---

## 6. Middleware pipeline

Order is mandatory:

```
CorrelationIdMiddleware      → generates/propagates X-Correlation-ID
RequestLoggingMiddleware     → logs method, path, status, elapsed time
ExceptionHandlerMiddleware   → converts unhandled exceptions to ProblemDetails (500)
DomainValidationMiddleware   → converts DomainValidationException to ProblemDetails (400)
UseRouting
UseCors
UseAuthentication
UseAuthorization
MapControllers
```

`CorrelationIdMiddleware` and `RequestLoggingMiddleware` are the baseline for services without OpenTelemetry. Once a service adopts `fiapx-observability`, drop both: OTel's AspNetCore instrumentation covers request logging and the trace's `TraceId` replaces the correlation id — keeping them would duplicate instrumentation.

### CorrelationIdMiddleware

```csharp
public class CorrelationIdMiddleware(RequestDelegate next)
{
    public const string Header = "X-Correlation-ID";

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = context.Request.Headers[Header].FirstOrDefault()
            ?? Guid.NewGuid().ToString("N");

        context.Items["CorrelationId"] = correlationId;

        context.Response.OnStarting(() =>
        {
            if (!context.Response.Headers.ContainsKey(Header))
                context.Response.Headers[Header] = correlationId;
            return Task.CompletedTask;
        });

        await next(context);
    }
}
```

### ExceptionHandlerMiddleware

```csharp
public class ExceptionHandlerMiddleware(RequestDelegate next, ILogger<ExceptionHandlerMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try { await next(context); }
        catch (Exception e)
        {
            if (context.Response.HasStarted) throw;

            var httpRoute = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern?.RawText
                ?? context.Request.Path.ToString();

            switch (e)
            {
                case EntityNotFoundException:
                case BusinessException:
                    logger.LogWarning(e, "Business error | {Method} {Route}", context.Request.Method, httpRoute);
                    await WriteProblemDetails(context, StatusCodes.Status400BadRequest, e);
                    break;
                default:
                    logger.LogError(e, "Unhandled exception | {Method} {Route}", context.Request.Method, httpRoute);
                    await WriteProblemDetails(context, StatusCodes.Status500InternalServerError, e);
                    break;
            }
        }
    }

    private static async Task WriteProblemDetails(HttpContext context, int status, Exception e)
    {
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/problem+json";
        var problem = new ProblemDetails
        {
            Status = status,
            Type = e.GetType().FullName,
            Title = status >= 500 ? "Internal server error." : e.Message,
            Extensions = { ["traceId"] = Activity.Current?.TraceId.ToString() ?? context.TraceIdentifier },
        };
        await context.Response.WriteAsync(JsonSerializer.Serialize(problem, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
    }
}
```

### DomainValidationMiddleware

```csharp
public class DomainValidationMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try { await next(context); }
        catch (DomainValidationException e)
        {
            context.Response.StatusCode = 400;
            context.Response.ContentType = "application/problem+json";
            var errors = e.ValidationResult.Errors.ToDictionary(p => p.Key, p => p.Value);
            var response = new ProblemDetails { Status = 400, Extensions = { { "errors", errors } } };
            await context.Response.WriteAsync(JsonSerializer.Serialize(response, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        }
    }
}
```

---

## 7. Request/response and FluentValidation

### Request DTOs

Add `/// <summary>` per property — Swagger uses it in the schema documentation.

```csharp
public class CreateVideoRequest
{
    /// <summary>Video title.</summary>
    public required string Title { get; init; }

    /// <summary>Short description of the video content.</summary>
    public required string Description { get; init; }
}
```

No `[Required]` data annotations — FluentValidation owns all validation logic.

### Validator

```csharp
public class CreateVideoRequestValidator : AbstractValidator<CreateVideoRequest>
{
    public CreateVideoRequestValidator()
    {
        RuleFor(r => r.Title).NotEmpty().MaximumLength(200);
        RuleFor(r => r.Description).NotEmpty().MaximumLength(1000);
    }
}
```

### RequestValidationFilter

`RequestValidationFilter` is registered as a global action filter via `options.Filters.Add<RequestValidationFilter>()`. It resolves `IValidator<T>` from DI and runs `ValidateAsync` for each action argument before the action executes. On failure it returns a `ProblemDetails` 400 with an `errors` dictionary (camelCase keys).

### Registering validators

```csharp
// In FiapX.Infra.CrossCutting:
public static IServiceCollection AddRequestValidators(this IServiceCollection services)
{
    services.AddValidatorsFromAssembly(typeof(IAppService).Assembly);
    return services;
}
```

### Common response types

```csharp
public class CreateItemResponse
{
    public required Guid CreatedId { get; init; }
}

public class UpdateItemResponse
{
    public required Guid UpdatedId { get; init; }
}

public abstract class PaginatedListResponse<T>(IEnumerable<T> items, int totalCount)
{
    public IEnumerable<T> Items { get; } = items;
    public int TotalCount { get; } = totalCount;
}
```

---

## 8. S3 file upload

### Controller action

```csharp
/// <summary>
///     Uploads a video file to S3 and returns its storage key.
/// </summary>
/// <response code="200">File uploaded successfully.</response>
/// <response code="400">Invalid file.</response>
[HttpPost("upload")]
[ProducesResponseType(typeof(UploadVideoResponse), StatusCodes.Status200OK)]
[ProducesResponseType(typeof(void), StatusCodes.Status400BadRequest)]
[RequestSizeLimit(500 * 1024 * 1024)] // 500 MB
public async Task<IActionResult> Upload(IFormFile file, CancellationToken cancellationToken)
{
    var userId = currentUserService.GetData().UserId;
    var key = await storageService.UploadAsync(file, userId, cancellationToken);
    return Ok(new UploadVideoResponse { Key = key });
}
```

### StorageService

```csharp
public class StorageService(IAmazonS3 s3Client, IOptions<StorageOptions> options) : IStorageService
{
    private readonly StorageOptions _options = options.Value;

    public async Task<string> UploadAsync(IFormFile file, string userId, CancellationToken cancellationToken)
    {
        var key = $"{userId}/{Guid.NewGuid()}{Path.GetExtension(file.FileName)}";

        await s3Client.PutObjectAsync(new PutObjectRequest
        {
            BucketName = _options.BucketName,
            Key = key,
            InputStream = file.OpenReadStream(),
            ContentType = file.ContentType,
        }, cancellationToken);

        return key;
    }
}
```

### StorageOptions

```csharp
public class StorageOptions
{
    public required string BucketName { get; init; }
}
```

Bind in `AddStorageService`:

```csharp
services.Configure<StorageOptions>(configuration.GetSection(nameof(StorageOptions)));
services.AddSingleton<IAmazonS3>(provider =>
{
    var creds = provider.GetRequiredService<IOptions<AwsCredentialsOptions>>().Value;
    var config = new AmazonS3Config { RegionEndpoint = RegionEndpoint.USEast1 };
    if (creds.UseLocalstack)
        config.ServiceURL = creds.LocalstackUrl;
    return new AmazonS3Client(creds.AccessKey, creds.SecretAccessKey, creds.SessionToken, config);
});
services.AddScoped<IStorageService, StorageService>();
```

### LocalStack S3 init script

```bash
#!/bin/bash
BUCKET="fiapx-dev-{service-name}-videos"
awslocal s3 mb "s3://$BUCKET"
echo "Bucket '$BUCKET' created."
```

---

## 9. Docker Compose

```yaml
name: fiapx-{service-name}

services:
  dotnet:
    build: .
    environment:
      - ASPNETCORE_ENVIRONMENT=Development
      - AwsCredentials__UseLocalstack=true
      - AwsCredentials__LocalstackUrl=http://localstack:4566
      - AppInfo__RoutePrefix={route-prefix}
    ports:
      - "5000:8080"
    volumes:
      - dotnet:/home/app
    depends_on:
      localstack:
        condition: service_healthy

  localstack:
    image: localstack/localstack:3
    environment:
      - SERVICES=sqs,dynamodb,s3   # adjust to what the API actually uses
      - DYNAMODB_SHARE_DB=1
      - DYNAMODB_IN_MEMORY=1
    ports:
      - "4566:4566"
    volumes:
      - ./scripts/localstack:/etc/localstack/init/ready.d:ro
    healthcheck:
      test: 'curl -f http://localhost:4566/_localstack/health'
      interval: 2s
      timeout: 5s
      retries: 10

  # mailpit: only add this service if the API sends email
  # mailpit:
  #   image: axllent/mailpit:v1.28
  #   environment:
  #     - MP_DATABASE=/data/mailpit.db
  #     - MP_MAX_AGE=7d
  #     - TZ=America/Sao_Paulo
  #     - MP_SMTP_AUTH=postmaster@fiapx.io:xFCsMj6a4NWbZgr5
  #     - MP_SMTP_AUTH_ALLOW_INSECURE=true
  #   ports:
  #     - "1025:1025"
  #     - "8025:8025"
  #   volumes:
  #     - mailpit:/data
  #   healthcheck:
  #     test: 'wget --spider -q http://localhost:8025/api/v1/info'
  #     interval: 2s
  #     timeout: 5s
  #     retries: 10

  # dynamodb-admin: optional dev-only UI for DynamoDB inspection
  # dynamodb-admin:
  #   image: aaronshaf/dynamodb-admin:latest
  #   environment:
  #     - DYNAMO_ENDPOINT=http://localstack:4566
  #   ports:
  #     - "8001:8001"
  #   depends_on:
  #     - localstack

volumes:
  dotnet:
    name: fiapx-{service-name}-dotnet
```

---

## 10. LocalStack init scripts

Scripts live in `scripts/localstack/`. Naming follows execution order.

**SQS queues** (`scripts/localstack/0-queues.sh`):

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

**DynamoDB tables** (`scripts/localstack/0-tables.sh`) — see `fiapx-microservice` for full GSI pattern.

**S3 buckets** (`scripts/localstack/1-buckets.sh`):

```bash
#!/bin/bash
BUCKETS=(
  'fiapx-dev-{service-name}-videos'
)
for BUCKET in "${BUCKETS[@]}"; do
  awslocal s3 mb "s3://$BUCKET" > /dev/null
  echo "Bucket '$BUCKET' created."
done
```

---

## 11. Helm chart

APIs use `Deployment` + `Service` + `Ingress` + `HPA`. Never use `ScaledJob` for an HTTP API.

### values.yaml (minimum required sections)

```yaml
app:
  project: fiapx
  name: {service-name}
  version: 1.0.0
  env: dev
  port: 5000
  routePrefix: {route-prefix}       # e.g., "videos" — used in Ingress path and UsePathBase

service:
  minReplicas: 2
  maxReplicas: 4

image:
  repository: ""
  tag: latest

aws:
  region: us-east-1

secrets:
  clusterSecretStore: fiapx-aws-secrets
```

### Required templates (all APIs)

**deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Values.app.name }}
spec:
  replicas: 2
  selector:
    matchLabels:
      app: {{ .Values.app.name }}
  template:
    metadata:
      labels:
        app: {{ .Values.app.name }}
    spec:
      containers:
        - name: {{ .Values.app.name }}
          image: {{ .Values.image.repository | required "Parameter image.repository is required." }}:{{ .Values.image.tag }}
          ports:
            - containerPort: 8080
          resources:
            requests:
              cpu: "250m"
              memory: "256Mi"
            limits:
              cpu: "1000m"
              memory: "1Gi"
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
          readinessProbe:
            httpGet:
              path: /health
              port: 8080
            initialDelaySeconds: 10
            periodSeconds: 10
          livenessProbe:
            httpGet:
              path: /health
              port: 8080
            initialDelaySeconds: 20
            periodSeconds: 15
            failureThreshold: 3
```

**service.yaml**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: {{ .Values.app.name }}
spec:
  selector:
    app: {{ .Values.app.name }}
  ports:
    - port: {{ .Values.app.port }}
      targetPort: 8080
```

**ingress.yaml**

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: {{ .Values.app.name }}
spec:
  ingressClassName: nginx
  rules:
    - http:
        paths:
          - path: "/{{ .Values.app.routePrefix }}"
            pathType: Prefix
            backend:
              service:
                name: {{ .Values.app.name }}
                port:
                  number: {{ .Values.app.port }}
```

**hpa.yaml**

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ .Values.app.name }}-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ .Values.app.name }}
  minReplicas: {{ .Values.service.minReplicas }}
  maxReplicas: {{ .Values.service.maxReplicas }}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 75
    - type: Resource
      resource:
        name: memory
        target:
          type: Utilization
          averageUtilization: 65
```

**config-map.yaml**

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
  AppInfo__RoutePrefix: {{ .Values.app.routePrefix | quote }}
  AwsCredentials__UseLocalstack: "false"
  # add other service-specific env vars here
```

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

### Conditional ExternalSecrets

Add one `{purpose}-secret.yaml` per external secret the API actually uses. Skip if not applicable.

**email-secret.yaml** (only for APIs that send email):

```yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: {{ .Values.app.name }}-email
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: {{ .Values.secrets.clusterSecretStore }}
    kind: ClusterSecretStore
  target:
    name: {{ .Values.app.name }}-email
  data:
    - secretKey: userName
      remoteRef:
        key: "{{ .Values.app.project }}-{{ .Values.app.env }}-email"
        property: userName
    - secretKey: password
      remoteRef:
        key: "{{ .Values.app.project }}-{{ .Values.app.env }}-email"
        property: password
```

---

## 12. Integration test infrastructure

Controllers are tested via integration tests that call the API over HTTP. Unit tests target AppServices. See `fiapx-tests` for assertion patterns, test structure, and AppService testing conventions.

The integration test project (`FiapX.Tests.Integration`) needs three infrastructure classes.

### AssemblyInitializer

```csharp
[TestClass]
public class AssemblyInitializer
{
    public static ApplicationFactory Factory { get; private set; } = null!;
    private static TestAwsClientContainer _awsContainer = null!;

    [AssemblyInitialize]
    public static async Task Setup(TestContext _)
    {
        _awsContainer = new TestAwsClientContainer();
        await _awsContainer.Container.StartAsync();
        Factory = new ApplicationFactory(_awsContainer);
    }

    [AssemblyCleanup]
    public static async Task Cleanup()
    {
        await _awsContainer.DisposeAsync();
        await Factory.DisposeAsync();
    }
}
```

### ApplicationFactory

```csharp
public class ApplicationFactory : WebApplicationFactory<Program>
{
    private readonly RSA _rsa = RSA.Create();
    private readonly TestAwsClientContainer _awsContainer;

    public ApplicationFactory(TestAwsClientContainer awsContainer)
    {
        _awsContainer = awsContainer;
    }

    public HttpClient GetAuthenticatedClient(string userId = "auth0|test-user")
    {
        var client = CreateClient();
        var token = new TestTokenGenerator(_rsa).GenerateToken(userId);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        var publicKeyPath = Path.Combine(AppContext.BaseDirectory, "keys", "jwt-public.pem");
        Directory.CreateDirectory(Path.GetDirectoryName(publicKeyPath)!);
        File.WriteAllText(publicKeyPath, _rsa.ExportRSAPublicKeyPem());

        builder.ConfigureServices(services =>
        {
            // Replace AWS clients to point at the LocalStack container
            // e.g. replace IAmazonS3, IAmazonSQS, IAmazonDynamoDB registrations
        });
    }
}
```

`ApplicationFactory` writes the RSA public key to `keys/jwt-public.pem` so the app can load it. In Development mode signature validation is skipped anyway, but writing the file keeps tests working when `ASPNETCORE_ENVIRONMENT` is set to `Staging` or `Production`.

### TestTokenGenerator

```csharp
public class TestTokenGenerator(RSA rsa)
{
    public string GenerateToken(string userId = "auth0|test-user")
    {
        var claims = new List<Claim> { new("sub", userId) };
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(claims),
            Expires = DateTime.UtcNow.AddMinutes(10),
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(rsa), SecurityAlgorithms.RsaSha256),
        };
        return new JsonWebTokenHandler().CreateToken(descriptor);
    }
}
```

### TestAwsClientContainer

```csharp
public class TestAwsClientContainer : IAsyncDisposable
{
    public IContainer Container { get; } = new LocalStackBuilder("localstack/localstack:3")
        .WithName($"testcontainers-aws-{Guid.NewGuid()}")
        .WithResourceMapping(
            Path.Combine(AppContext.BaseDirectory, "scripts", "localstack"),
            "/etc/localstack/init/ready.d",
            0, 0,
            UnixFileModes.UserRead | UnixFileModes.UserExecute | UnixFileModes.GroupRead | UnixFileModes.GroupExecute)
        .WithBindMount("/var/run/docker.sock", "/var/run/docker.sock")
        .WithWaitStrategy(Wait.ForUnixContainer().UntilMessageIsLogged("Ready."))
        .WithCleanUp(true)
        .Build();

    public async ValueTask DisposeAsync()
    {
        GC.SuppressFinalize(this);
        await Container.DisposeAsync();
    }
}
```

Set `Copy to Output Directory = Copy if newer` on all files under `scripts/localstack/` in the test project so the init scripts are available at runtime.

---

## 13. Anti-patterns

**Do not put business logic in controllers.**
Controllers extract `userId`, call the AppService, and return the HTTP result. Validation, orchestration, and domain logic belong in the Application layer.

**Do not write unit tests for controllers.**
Controllers are tested via integration tests that call the HTTP endpoint. Unit tests target AppServices. See `fiapx-tests`.

**Do not use ScaledJob for HTTP APIs.**
APIs use `Deployment` + `Service` + `Ingress` + `HPA`. ScaledJob is for SQS workers only (see `fiapx-scaledjob`).

**Do not validate the JWT signature in the service.**
The API Gateway (Kong or equivalent) validates the token. The service registers `AddJwtAuthentication` which skips signature revalidation. Adding `ValidateIssuerSigningKey = true` in production code would cause 401s for all requests.

**Do not parse `sub` as a GUID.**
Auth0 `sub` is a string (`auth0|<id>`). Do not `Guid.Parse(user.FindFirstValue("sub"))` — it will throw.

**Do not put service-specific logic in middlewares.**
Middlewares handle cross-cutting concerns (logging, correlation, exceptions). Domain and business rules belong in app services.

**Do not apply `[Authorize]` per action when it is needed on the whole controller.**
Apply `[Authorize]` at the controller level (or use `MapControllers().RequireAuthorization()` globally). Use `[AllowAnonymous]` only on the specific actions/controllers that need it.

**Do not skip `UsePathBase`.**
Each API service mounts under its route prefix (`/{routePrefix}`). Omitting `UsePathBase` causes Swagger, health check, and auth redirect paths to resolve incorrectly behind the Ingress.

**Do not hardcode the route prefix.**
Route prefix comes from `AppInfo__RoutePrefix` (ConfigMap in k8s, env var in Docker Compose). Never hardcode it in `Program.cs`.

**Do not implement observability ad hoc.**
Traces, metrics, and logs go through OpenTelemetry OTLP directly to the Datadog intake, encapsulated in the `FiapX.Infra.Observability` project (`builder.AddObservability(ObservabilityProfile.Api)`). See `fiapx-observability` for the full pattern — do not add Serilog, custom enrichers, or a different exporter.

**Do not use RDS, Cognito, SES, or any non-standard AWS service.**
The TC5 AWS stack is EKS + SQS + DynamoDB + S3 + ECR + Secrets Manager. Auth goes through Auth0. Email goes through Mailpit (SMTP) — only if the service sends email.

**Do not create a ClusterSecretStore.**
`fiapx-aws-secrets` is shared infra. Create only `ExternalSecret` objects in the service's own namespace.

**Do not declare secrets in the Helm chart that the service does not use.**
Only declare `ExternalSecret` and `env` entries for secrets the API actually consumes.

**Do not create a named interface per AppService.**
AppServices implement only the `IAppService` marker interface and are injected as concrete types. There is no `IVideoAppService` pattern in this project.

**Do not use an explicit constructor when a primary constructor suffices.**
Use C# primary constructors for any class that has exactly one constructor with parameters. Do not write an explicit `public ClassName(Foo foo) { _foo = foo; }` block — let the primary constructor handle it. Classes with no constructor parameters do not need a primary constructor either.

```csharp
// correct
public class VideoAppService(IAmazonDynamoDB dynamo, IOptions<StorageOptions> opts) : IAppService { ... }

// wrong
public class VideoAppService : IAppService
{
    private readonly IAmazonDynamoDB _dynamo;
    public VideoAppService(IAmazonDynamoDB dynamo) { _dynamo = dynamo; }
}
```
