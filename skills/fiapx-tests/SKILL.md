# Skill: fiapx-tests

Use this skill when creating or expanding test suites for any TC5 service. It covers two service profiles: **REST APIs** (`WebApplicationFactory` + HTTP) and **ScaledJobs** (`WorkerHost` + SQS). The skill describes folder structure, naming, mocking, symmetric JWT token generation, Testcontainers setup, LocalStack scripts, and BDD with Reqnroll. This skill is complemented by `fiapx-api` and `fiapx-scaledjob`, which describe what test infrastructure each service type needs — `fiapx-tests` owns the test-specific patterns only.

---

## 1. Folder structure

### REST API

```
tests/
├── {Project}.Tests.Unit/
│   ├── Helpers/          ← shared test utilities (mappers, builders, null objects)
│   ├── Mocks/            ← test data factories and spy implementations
│   └── Tests/
│       └── {Domain}/     ← mirrors src/ namespace structure
├── {Project}.Tests.Integration/
│   ├── Helpers/
│   │   ├── ApplicationFactory.cs
│   │   ├── TestTokenGenerator.cs
│   │   ├── TestAwsClientContainer.cs  ← if the API uses SQS/S3/DynamoDB
│   │   ├── TestSmtpServerContainer.cs ← if the API sends email
│   │   └── AssemblyInitializer.cs
│   └── Tests/
│       └── {Domain}/
└── {Project}.Tests.Behavior/           ← optional; see section 7
    ├── Drivers/
    ├── Features/
    ├── Hooks/
    └── Steps/
```

### ScaledJob (SQS worker)

```
tests/
├── {Project}.Tests.Unit/
│   ├── Mocks/
│   └── Tests/
│       └── {Domain}/
└── {Project}.Tests.Integration/
    ├── Helpers/
    │   ├── WorkerHost.cs
    │   ├── TestSqsContainer.cs
    │   ├── TestSmtpServerContainer.cs  ← if the worker sends email
    │   └── AssemblyInitializer.cs
    ├── Mocks/
    └── Tests/
        └── {Domain}/
```

**Rule:** the `Tests/` tree mirrors the main project's namespaces. If `src/Application/Videos/` exists, the tests live under `Tests/Videos/`.

---

## 2. Naming conventions

| Type | Pattern | Example |
|---|---|---|
| Unit project | `{Project}.Tests.Unit` | `FiapX.Tests.Unit` |
| Integration project | `{Project}.Tests.Integration` | `FiapX.Tests.Integration` |
| Behavior project | `{Project}.Tests.Behavior` | `FiapX.Tests.Behavior` |
| Unit test class | `{ServiceName}Tests.cs` | `VideoAppServiceTests.cs` |
| Integration test class (API) | `{ControllerName}Tests.cs` | `VideosControllerTests.cs` |
| Integration test class (worker) | `{HandlerName}Tests.cs` | `VideoProcessingCompletedEventConsumerTests.cs` |
| Data builder | `{Domain}Mocks.cs` | `VideoProcessingMessageMocks.cs` |
| Spy | `{ServiceName}Mock.cs` | `EmailServiceMock.cs` |
| Null object | `Null{ServiceName}.cs` | `NullEventPublisher.cs` |
| Docker container | `Test{ServiceName}Container.cs` | `TestSqsContainer.cs` |
| BDD driver | `{Domain}Driver.cs` | `VideoDriver.cs` |
| BDD steps | `{Domain}Steps.cs` | `VideoSteps.cs` |

### Test method naming

```csharp
[TestMethod("Processes the event and removes the message from the queue")]
public async Task It_ShouldDeleteMessageFromQueue_WhenSucceededEventIsProcessed() { }

[TestMethod("Returns 401 when the token is missing")]
public async Task It_ShouldReturn401_WhenTokenIsMissing() { }
```

The `[TestMethod]` description is the human-readable label; the method name encodes the expected outcome and condition. Always pass `TestContext.CancellationTokenSource.Token` to every async call — it integrates with MSTest's timeout mechanism.

---

## 3. Unit tests

Services are instantiated directly — no DI container:

```csharp
[TestClass]
[TestCategory("Notifications")]
[TestCategory("Unit")]
public class NotificationAppServiceTests
{
    public TestContext TestContext { get; set; } = null!;

    private Mock<IEmailSenderService> _emailMock = null!;
    private NotificationAppService _service = null!;

    [TestInitialize]
    public void Initialize()
    {
        _emailMock = new Mock<IEmailSenderService>();
        _emailMock
            .Setup(s => s.SendAsync(It.IsAny<EmailMessage>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);

        var options = Options.Create(new EmailContent { LogoUrl = "...", DownloadBaseUrl = "..." });
        _service = new NotificationAppService(_emailMock.Object, options);
    }

    [TestMethod("Sends a success email to the correct recipient")]
    public async Task It_ShouldSendSuccessEmail_WhenStatusIsSucceeded()
    {
        var message = VideoMessageMocks.BuildSucceededEvent(userEmail: "user@example.com");

        await _service.SendEmailMessage(message, TestContext.CancellationTokenSource.Token);

        _emailMock.Verify(
            s => s.SendAsync(
                It.Is<EmailMessage>(e => e.Recipient == "user@example.com"),
                TestContext.CancellationTokenSource.Token),
            Times.Once());
    }
}
```

### Moq — which form to use

```csharp
// Mock.Of<T>(): when no setup or call verification is needed
private readonly ILogger<MyService> _logger = Mock.Of<ILogger<MyService>>();

// new Mock<T>(): when configuring behavior or verifying calls
var emailMock = new Mock<IEmailSenderService>();
emailMock.Setup(s => s.SendAsync(It.IsAny<EmailMessage>(), token)).Returns(Task.CompletedTask);
emailMock.Verify(s => s.SendAsync(It.IsAny<EmailMessage>(), token), Times.Once());
```

### Custom spy

Use a hand-written spy when the service has multiple methods and you need to inspect state after execution:

```csharp
public class EmailServiceMock : IEmailSenderService
{
    public bool SendSuccessEmailCalled { get; private set; }
    public string? LastRecipient { get; private set; }

    public Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default)
    {
        SendSuccessEmailCalled = true;
        LastRecipient = message.Recipient;
        return Task.CompletedTask;
    }
}
```

---

## 4. Integration tests — REST APIs

### TestTokenGenerator

TC5 configures the JWT middleware with `ValidateIssuerSigningKey = false` and a custom `SignatureValidator` that accepts any token without verifying the signature (the API Gateway owns that responsibility in production). Therefore `TestTokenGenerator` uses a **symmetric key** — simpler and sufficient:

```csharp
public class TestTokenGenerator
{
    private static readonly SymmetricSecurityKey Key =
        new(Encoding.UTF8.GetBytes("fiapx-test-signing-key-must-be-32chars!"));

    private readonly JsonWebTokenHandler _handler = new();

    public string GenerateToken(string userId = "auth0|test-user")
    {
        return _handler.CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity([new Claim("sub", userId)]),
            Expires = DateTime.UtcNow.AddMinutes(10),
            SigningCredentials = new SigningCredentials(Key, SecurityAlgorithms.HmacSha256),
        });
    }
}
```

The `sub` claim is automatically mapped to `ClaimTypes.NameIdentifier` by the JWT middleware — which is what `ICurrentUserService.GetUserId()` reads.

### ApplicationFactory

`ApplicationFactory` does not export an RSA public key. Instead, it uses `PostConfigure<JwtBearerOptions>` to disable Auth0 network calls and replaces external services with test doubles:

```csharp
public class ApplicationFactory : WebApplicationFactory<Program>
{
    private readonly ConcurrentDictionary<string, string?> _tokens = new();
    private readonly TestAwsClientContainer _awsContainer;

    public ApplicationFactory(TestAwsClientContainer awsContainer)
    {
        _awsContainer = awsContainer;
    }

    public HttpClient GetAuthenticatedClient(string userId = "auth0|test-user")
    {
        var client = CreateClient();
        var token = _tokens.GetOrAdd(userId, _ => new TestTokenGenerator().GenerateToken(userId));
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.ConfigureServices(services =>
        {
            // Disable Auth0 network calls — signature is already bypassed by the app
            services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
            {
                options.Authority = null;
                options.TokenValidationParameters.ValidateIssuer = false;
                options.TokenValidationParameters.ValidateAudience = false;
            });

            // Replace AWS clients with test doubles pointing at the LocalStack container
            // e.g.:
            // var sqs = services.SingleOrDefault(d => d.ServiceType == typeof(IAmazonSQS));
            // if (sqs != null) services.Remove(sqs);
            // services.AddSingleton<IAmazonSQS>(/* client from _awsContainer */);
        });
    }
}
```

### AssemblyInitializer (API)

```csharp
[TestClass]
public class AssemblyInitializer
{
    public static ApplicationFactory Factory { get; private set; } = null!;
    private static TestAwsClientContainer _awsContainer = null!;
    private static TestSmtpServerContainer _smtpContainer = null!;

    [AssemblyInitialize]
    public static async Task Setup(TestContext _)
    {
        _awsContainer = new TestAwsClientContainer();
        _smtpContainer = new TestSmtpServerContainer();

        await Task.WhenAll(
            _awsContainer.Container.StartAsync(),
            _smtpContainer.StartAsync()
        );

        Environment.SetEnvironmentVariable("EmailSenderOptions__SmtpServer", _smtpContainer.SmtpHost);
        Environment.SetEnvironmentVariable("EmailSenderOptions__SmtpPort", _smtpContainer.SmtpPort.ToString());

        Factory = new ApplicationFactory(_awsContainer);
    }

    [AssemblyCleanup]
    public static async Task Cleanup()
    {
        await Factory.DisposeAsync();
        await Task.WhenAll(
            _awsContainer.DisposeAsync().AsTask(),
            _smtpContainer.DisposeAsync().AsTask()
        );
    }
}
```

Omit containers the service does not use (e.g., no `_smtpContainer` if the API does not send email).

### Integration test pattern (API)

```csharp
[TestClass]
[TestCategory("Videos")]
[TestCategory("Integration")]
public class VideosControllerTests
{
    public TestContext TestContext { get; set; } = null!;

    [TestMethod("Creates a video and returns the generated ID")]
    public async Task It_ShouldCreateVideo_WhenRequestIsValid()
    {
        var client = AssemblyInitializer.Factory.GetAuthenticatedClient("auth0|test-user");
        var request = new CreateVideoRequest { Title = "Test Video" };

        var response = await client.PostAsJsonAsync("api/videos", request,
            TestContext.CancellationTokenSource.Token);

        AreEqual(HttpStatusCode.Created, response.StatusCode);
        var content = await response.Content.ReadFromJsonAsync<CreateItemResponse>(
            TestContext.CancellationTokenSource.Token);
        IsNotNull(content);
        AreNotEqual(Guid.Empty, content.CreatedId);
    }
}
```

---

## 5. Integration tests — ScaledJobs

### WorkerHost

Static class that builds an `IHost` with in-memory configuration pointing at the test containers. The worker processes one message, calls `StopApplication()`, and the host shuts down — `RunAsync` returns naturally when the job completes:

```csharp
public record SmtpTestConfig(string Host, int Port, string UserName, string Password);

public static class WorkerHost
{
    public static IHost Build(string sqsEndpoint, string queueName, SmtpTestConfig? smtp = null)
    {
        var config = new Dictionary<string, string?>
        {
            ["EmailSenderOptions:Enabled"] = smtp is not null ? "true" : "false",
            ["EmailSenderOptions:SmtpServer"] = smtp?.Host ?? "localhost",
            ["EmailSenderOptions:SmtpPort"] = smtp?.Port.ToString() ?? "1025",
            ["EmailSenderOptions:SslRequired"] = "false",
            ["EmailSenderOptions:UserName"] = smtp?.UserName,
            ["EmailSenderOptions:Password"] = smtp?.Password,
            ["AwsCredentials:Region"] = "us-east-1",
            ["AwsCredentials:UseLocalstack"] = "true",
            ["AwsCredentials:LocalstackUrl"] = sqsEndpoint,
            ["AwsCredentials:AccessKey"] = "test",
            ["AwsCredentials:SecretAccessKey"] = "test",
            ["MessagingOptions:QueueNames:VideoProcessingCompleted"] = queueName,
        };

        return Host.CreateDefaultBuilder()
            .ConfigureAppConfiguration(cfg => cfg.AddInMemoryCollection(config))
            .ConfigureLogging(logging => logging.SetMinimumLevel(LogLevel.Warning))
            .ConfigureServices((ctx, services) =>
            {
                services
                    .AddEmailSender(ctx.Configuration)
                    .AddAppServices(ctx.Configuration)
                    .AddMessageConsumer(ctx.Configuration);
            })
            .Build();
    }
}
```

### AssemblyInitializer (ScaledJob)

```csharp
[TestClass]
public class AssemblyInitializer
{
    private static TestSqsContainer _sqsContainer = null!;
    private static TestSmtpServerContainer _smtpContainer = null!;

    public const string QueueName = "test-video-processing-completed";

    public static IAmazonSQS SqsClient => _sqsContainer.SqsClient;
    public static string QueueUrl { get; private set; } = null!;
    public static string SqsEndpoint => _sqsContainer.Endpoint;
    public static string SmtpHost => _smtpContainer.SmtpHost;
    public static int SmtpPort => _smtpContainer.SmtpPort;
    public static Uri MailpitApiUri => _smtpContainer.ApiUri;

    [AssemblyInitialize]
    public static async Task Setup(TestContext _)
    {
        _sqsContainer = new TestSqsContainer();
        _smtpContainer = new TestSmtpServerContainer();

        await Task.WhenAll(
            _sqsContainer.StartAsync(),
            _smtpContainer.StartAsync()
        );

        QueueUrl = await _sqsContainer.CreateQueueAsync(QueueName);
    }

    [AssemblyCleanup]
    public static async Task Cleanup()
    {
        await Task.WhenAll(
            _sqsContainer.DisposeAsync().AsTask(),
            _smtpContainer.DisposeAsync().AsTask()
        );
    }
}
```

### Integration test pattern (ScaledJob)

```csharp
[TestClass]
[TestCategory("Consumers")]
[TestCategory("Integration")]
public class VideoProcessingCompletedEventConsumerTests
{
    public TestContext? TestContext { get; set; }

    [TestMethod("Processes the succeeded event and removes the message from the queue")]
    public async Task It_ShouldDeleteMessageFromQueue_WhenSucceededEventIsProcessed()
    {
        await AssemblyInitializer.SqsClient.SendMessageAsync(
            AssemblyInitializer.QueueUrl,
            VideoProcessingMessageMocks.SucceededEvent,
            TestContext!.CancellationTokenSource.Token);

        using var host = WorkerHost.Build(AssemblyInitializer.SqsEndpoint, AssemblyInitializer.QueueName);
        await host.RunAsync(TestContext.CancellationTokenSource.Token);

        var attributes = await AssemblyInitializer.SqsClient.GetQueueAttributesAsync(
            new GetQueueAttributesRequest
            {
                QueueUrl = AssemblyInitializer.QueueUrl,
                AttributeNames = ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"]
            },
            TestContext.CancellationTokenSource.Token);

        AreEqual(0, attributes.ApproximateNumberOfMessages);
        AreEqual(0, attributes.ApproximateNumberOfMessagesNotVisible);
    }
}
```

---

## 6. Testcontainers

### TestSqsContainer — LocalStack v3

Always use `localstack/localstack:3`. Starting from v4, LocalStack requires a paid account on the LocalStack Cloud platform. Never use `:latest` — it would silently advance to v4.

```csharp
public sealed class TestSqsContainer : IAsyncDisposable
{
    private readonly LocalStackContainer _container = new LocalStackBuilder("localstack/localstack:3")
        .WithName($"testcontainers-sqs-{Guid.NewGuid()}")
        .WithCleanUp(true)
        .Build();

    public IAmazonSQS SqsClient { get; private set; } = null!;
    public string Endpoint { get; private set; } = null!;

    public async Task StartAsync()
    {
        await _container.StartAsync();

        var port = _container.GetMappedPublicPort(4566);
        Endpoint = $"http://localhost:{port}";

        SqsClient = new AmazonSQSClient(
            new BasicAWSCredentials("test", "test"),
            new AmazonSQSConfig { ServiceURL = Endpoint });
    }

    public async Task<string> CreateQueueAsync(string queueName)
    {
        var response = await SqsClient.CreateQueueAsync(queueName);
        return response.QueueUrl;
    }

    public async ValueTask DisposeAsync()
    {
        SqsClient.Dispose();
        await _container.DisposeAsync();
    }
}
```

When the tests need queues or tables pre-created by LocalStack init scripts, use resource mapping instead of creating them manually:

```csharp
public class TestAwsClientContainer : IAsyncDisposable
{
    public IContainer Container { get; } = new LocalStackBuilder("localstack/localstack:3")
        .WithName($"testcontainers-aws-{Guid.NewGuid()}")
        .WithResourceMapping(
            Path.Combine(AppContext.BaseDirectory, "scripts", "localstack"),
            "/etc/localstack/init/ready.d",
            0, 0,
            UnixFileModes.UserRead | UnixFileModes.UserExecute |
            UnixFileModes.GroupRead | UnixFileModes.GroupExecute)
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

Copy init scripts to the test output. In the integration test `.csproj`:

```xml
<ItemGroup>
  <Content Include="..\..\scripts\localstack\**\*"
           CopyToOutputDirectory="PreserveNewest"
           Link="scripts\localstack\%(RecursiveDir)%(Filename)%(Extension)" />
</ItemGroup>
```

### TestSmtpServerContainer (Mailpit)

Only for services that send email:

```csharp
public sealed class TestSmtpServerContainer : IAsyncDisposable
{
    public const string SmtpUserName = "test@fiapx.com";
    public const string SmtpPassword = "fiapx1234";

    public IContainer Container { get; } = new ContainerBuilder("axllent/mailpit:v1.27.10")
        .WithPortBinding(1025, true)
        .WithPortBinding(8025, true)
        .WithEnvironment("MP_SMTP_AUTH", $"{SmtpUserName}:{SmtpPassword}")
        .WithEnvironment("MP_SMTP_AUTH_ALLOW_INSECURE", "true")
        .WithName($"testcontainers-smtp-{Guid.NewGuid()}")
        .WithCleanUp(true)
        .Build();

    public string SmtpHost => Container.Hostname;
    public int SmtpPort => Container.GetMappedPublicPort(1025);
    public Uri ApiUri => new UriBuilder("http", Container.Hostname, Container.GetMappedPublicPort(8025)).Uri;

    public async Task StartAsync() => await Container.StartAsync();
    public async ValueTask DisposeAsync() => await Container.DisposeAsync();
}
```

Use the Mailpit API (port 8025) to assert email delivery in tests:

```csharp
var messages = await httpClient.GetFromJsonAsync<MailpitMessagesResponse>(
    new Uri(AssemblyInitializer.MailpitApiUri, "api/v1/messages"), cancellationToken);

IsGreaterThan(countBefore, messages.Total);
AreEqual("user@example.com", messages.Messages[0].To[0].Address);
Contains("Your video is ready", messages.Messages[0].Subject);
```

---

## 7. LocalStack init scripts

Scripts under `scripts/localstack/` provision AWS resources for LocalStack. The **same scripts** serve both local development (mounted via `docker-compose.yml` volume) and automated tests (loaded by the Testcontainers container via resource mapping). There are no separate scripts per environment.

```
scripts/
└── localstack/
    ├── 0-queues.sh     ← SQS queues, DynamoDB tables, and other base resources
    ├── 1-{name}.sh     ← resources that depend on those above
    └── 1-{name}.mjs    ← Lambda handler code (when applicable)
```

Files are executed in **alphabetical order** by LocalStack when it reaches the `Ready` state. Use numeric prefixes to control execution order.

```bash
#!/bin/bash

QUEUES=(
  'fiapx-dev-video-processing-completed'
)

for QUEUE in "${QUEUES[@]}"; do
  awslocal sqs create-queue --queue-name "$QUEUE" > /dev/null
  echo "Queue '$QUEUE' created."
done
```

Use `awslocal` (LocalStack's wrapper that points to `http://localhost:4566`), not `aws`.

---

## 8. Data builders (Mocks/)

Each domain has a static `{Domain}Mocks` class:

```csharp
public static class VideoProcessingMessageMocks
{
    // Serialized SQS message body — ready for SendMessageAsync
    public static string SucceededEvent => JsonSerializer.Serialize(new VideoProcessingCompletedEvent
    {
        ProcessingJobId = Guid.NewGuid(),
        User = new UserNotificationTarget
        {
            Id = "auth0|test-user",
            Name = "Test User",
            Email = "user@example.com",
        },
        Status = ProcessingTerminalStatus.Succeeded,
        Messages = [],
        CompletedAt = DateTime.UtcNow,
    });

    public static string FailedEvent => JsonSerializer.Serialize(new VideoProcessingCompletedEvent
    {
        ProcessingJobId = Guid.NewGuid(),
        User = new UserNotificationTarget
        {
            Id = "auth0|test-user",
            Name = "Test User",
            Email = "user@example.com",
        },
        Status = ProcessingTerminalStatus.Failed,
        Messages = [new ProcessingMessage { Code = "PROC-9000", Message = "Processing failed.", Severity = MessageSeverity.Error }],
        CompletedAt = DateTime.UtcNow,
    });

    // Returns the object (not JSON) — for unit tests
    public static VideoProcessingCompletedEvent BuildSucceededEvent(string userEmail = "user@example.com") => new()
    {
        ProcessingJobId = Guid.NewGuid(),
        User = new UserNotificationTarget
        {
            Id = "auth0|test-user",
            Name = "Test User",
            Email = userEmail,
        },
        Status = ProcessingTerminalStatus.Succeeded,
        Messages = [],
        CompletedAt = DateTime.UtcNow,
    };
}
```

**Conventions:**
- `Build{Request}` — valid creation/update request DTO
- `BuildInvalid{Request}` — invalid request (for validation tests)
- `Build{Event}` — domain event object (for unit tests)
- `Create{Entity}` — domain entity (for seeding DynamoDB or in-memory stores)
- Static string properties — serialized JSON ready to pass to `SendMessageAsync`

---

## 9. Assertions

```csharp
using static Microsoft.VisualStudio.TestTools.UnitTesting.Assert;
```

```csharp
// HTTP status
AreEqual(HttpStatusCode.Created, response.StatusCode);
AreEqual(HttpStatusCode.NoContent, response.StatusCode);
AreEqual(HttpStatusCode.Unauthorized, response.StatusCode);
AreEqual(HttpStatusCode.BadRequest, response.StatusCode);

// Response body
var content = await response.Content.ReadFromJsonAsync<CreateItemResponse>(token);
IsNotNull(content);
AreNotEqual(Guid.Empty, content.CreatedId);

// SQS — assert queue is drained after worker run
AreEqual(0, attributes.ApproximateNumberOfMessages, "Visible messages");
AreEqual(0, attributes.ApproximateNumberOfMessagesNotVisible, "In-flight messages");

// Email via Mailpit API
IsGreaterThan(countBefore, messages.Total);
AreEqual("user@example.com", messages.Messages[0].To[0].Address);
Contains("Your video is ready", messages.Messages[0].Subject);

// General
IsNotNull(obj);
IsNull(obj);
IsTrue(condition);
IsFalse(condition);
AreEqual(expected, actual);
AreNotEqual(v1, v2);

// Domain exceptions
await ThrowsExactlyAsync<DomainValidationException>(
    async () => await service.Process(request, CancellationToken.None));
```

---

## 10. BDD (optional)

Add a `{Project}.Tests.Behavior` project when the team wants to document complete flows in natural language. BDD applies to REST APIs only. The `ApplicationFactory` for this project uses Moq for external services — no real containers — to keep BDD tests fast.

### Feature file

```gherkin
Feature: Videos
As an authenticated user
I want to upload a video for processing
So that I can track the result

Scenario: Successful video upload
    Given an authenticated user
    When they upload a valid video
    Then the response should indicate successful creation
    And the video ID should be returned
```

Language: Portuguese is acceptable for feature descriptions if the team prefers — the key is consistency within the project.

### ApiHook

```csharp
[Binding]
public class ApiHook
{
    public static ApplicationFactory Factory { get; private set; } = null!;

    [BeforeTestRun]
    public static void Setup() => Factory = new ApplicationFactory();

    [AfterTestRun]
    public static async Task Cleanup() => await Factory.DisposeAsync();
}
```

### ApplicationFactory (Behavior)

```csharp
public class ApplicationFactory : WebApplicationFactory<Program>
{
    public HttpClient GetAuthenticatedClient(string userId = "auth0|test-user")
    {
        var client = CreateClient();
        var token = new TestTokenGenerator().GenerateToken(userId);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.ConfigureServices(services =>
        {
            services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
            {
                options.Authority = null;
                options.TokenValidationParameters.ValidateIssuer = false;
                options.TokenValidationParameters.ValidateAudience = false;
            });

            var sqs = services.SingleOrDefault(d => d.ServiceType == typeof(IAmazonSQS));
            if (sqs != null) services.Remove(sqs);
            services.AddSingleton(new Mock<IAmazonSQS>().Object);
        });
    }
}
```

### Driver

```csharp
public class VideoDriver
{
    private readonly HttpClient _client = ApiHook.Factory.GetAuthenticatedClient();

    public async Task<HttpResponseMessage> UploadAsync(CreateVideoRequest request)
        => await _client.PostAsJsonAsync("/api/videos", request);
}
```

### Steps

```csharp
[Binding]
public class VideoSteps(ScenarioContext ctx)
{
    private readonly VideoDriver _driver = new();

    [Given("an authenticated user")]
    public static void GivenAnAuthenticatedUser() { }

    [When("they upload a valid video")]
    public async Task WhenTheyUploadAValidVideo()
    {
        ctx["response"] = await _driver.UploadAsync(new CreateVideoRequest { Title = "Test Video" });
    }

    [Then("the response should indicate successful creation")]
    public void ThenTheResponseShouldIndicateSuccessfulCreation()
    {
        AreEqual(HttpStatusCode.Created, ((HttpResponseMessage)ctx["response"]).StatusCode);
    }

    [Then("the video ID should be returned")]
    public async Task ThenTheVideoIdShouldBeReturned()
    {
        var response = (HttpResponseMessage)ctx["response"];
        var content = await response.Content.ReadFromJsonAsync<CreateItemResponse>();
        IsNotNull(content);
        AreNotEqual(Guid.Empty, content.CreatedId);
    }
}
```

`ScenarioContext` is injected via primary constructor and acts as a dictionary for sharing state between steps.

---

## 11. NuGet dependencies

### {Project}.Tests.Unit

| Package | Version |
|---|---|
| `MSTest.TestFramework` | 3.x |
| `MSTest.TestAdapter` | 3.x |
| `Microsoft.NET.Test.Sdk` | 17.x |
| `Moq` | 4.x |
| `Microsoft.Extensions.TimeProvider.Testing` | 8.x |
| `coverlet.collector` | 6.x |

### {Project}.Tests.Integration

| Package | Version | Note |
|---|---|---|
| `MSTest.TestFramework` | 3.x | |
| `MSTest.TestAdapter` | 3.x | |
| `Microsoft.NET.Test.Sdk` | 17.x | |
| `Testcontainers` | 4.x | |
| `Testcontainers.LocalStack` | 4.x | |
| `Microsoft.AspNetCore.Mvc.Testing` | 8.x | APIs only |
| `Microsoft.Extensions.Hosting` | 8.x | ScaledJobs only |
| `coverlet.collector` | 6.x | |

### {Project}.Tests.Behavior *(optional)*

| Package | Version |
|---|---|
| `MSTest.TestFramework` | 3.x |
| `MSTest.TestAdapter` | 3.x |
| `Microsoft.NET.Test.Sdk` | 17.x |
| `Reqnroll.MSTest` | 3.x |
| `Microsoft.AspNetCore.Mvc.Testing` | 8.x |
| `Moq` | 4.x |

---

## 12. Anti-patterns

**Do not use `localstack/localstack:latest`.**
`:latest` silently advances to v4+, which requires a paid LocalStack Cloud account. Always pin to `localstack/localstack:3`.

**Do not generate an RSA key pair in `ApplicationFactory`.**
TC5 skips JWT signature validation at the service level — the API Gateway validates the token. A symmetric key is sufficient and simpler. RSA is unnecessary overhead.

**Do not set `Authority` without also disabling issuer validation.**
When `options.Authority` is set, the JWT middleware fetches the OIDC discovery document from Auth0 on the first request. Tests must null it out via `PostConfigure<JwtBearerOptions>` and also set `ValidateIssuer = false` and `ValidateAudience = false`.

**Do not instantiate `ApplicationFactory` per test class.**
Create it once in `[AssemblyInitialize]` and share it across all tests in the assembly. Recreating it restarts containers on every class, making the suite very slow.

**Do not use `Thread.Sleep` to wait for async processing.**
Pass `TestContext.CancellationTokenSource.Token` to `host.RunAsync(token)`. The ScaledJob calls `StopApplication()` when done — `RunAsync` returns naturally. The token provides a timeout fallback.

**Do not maintain separate LocalStack scripts for dev and tests.**
The single set of scripts in `scripts/localstack/` is the source of truth for both environments.

**Do not add `TestSmtpServerContainer` to services that do not send email.**
It adds unnecessary startup overhead and port binding to every test run.

**Do not write unit tests for controllers.**
Controllers are thin by design. Test them via HTTP integration tests. Unit tests target AppServices and domain logic.

**Do not parse `userId` as a GUID.**
Auth0 `sub` is a string in the format `auth0|<id>`. Store and compare it as a string everywhere.

---

## 13. Checklist — creating a new test suite

- [ ] Folder structure defined (Unit + Integration; Behavior optional for APIs)
- [ ] `{Project}.Tests.Unit` has no containers — Moq and direct instantiation only
- [ ] `{Project}.Tests.Integration` has `AssemblyInitializer` with `[AssemblyInitialize]`/`[AssemblyCleanup]`
- [ ] Containers started in parallel inside `[AssemblyInitialize]`
- [ ] `TestSqsContainer` or `TestAwsClientContainer` using `localstack/localstack:3` (never `:latest`)
- [ ] `TestSmtpServerContainer` added only if the service sends email
- [ ] `ApplicationFactory` uses `PostConfigure<JwtBearerOptions>` to null `Authority` and disable issuer/audience validation (APIs)
- [ ] `TestTokenGenerator` uses symmetric key — no RSA (APIs)
- [ ] `WorkerHost` built with in-memory config pointing at container endpoints (ScaledJobs)
- [ ] LocalStack init scripts copied to test output via `<Content>` in the `.csproj`
- [ ] `{Domain}Mocks` follows `Build*` / `Create*` conventions
- [ ] `using static Microsoft.VisualStudio.TestTools.UnitTesting.Assert` in all test files
- [ ] `TestContext.CancellationTokenSource.Token` passed to every async call
- [ ] Test methods named `It_Should{Result}_{Condition}`
