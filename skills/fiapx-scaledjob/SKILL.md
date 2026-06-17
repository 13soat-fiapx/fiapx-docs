# fiapx-scaledjob

Use this skill when creating a new SQS-triggered background worker in the TC5 project (FIAP X / FIAP POS-Tech Turma 13). A ScaledJob is the right choice when each SQS message represents a discrete unit of work that should run as an isolated Kubernetes Job — not a long-running API. Examples: video processing notifications, export jobs, file transformation pipelines. This skill covers the full lifecycle: .NET 8 Generic Host setup, Helm chart for KEDA ScaledJob, SQS URL resolution at deploy time, local development with LocalStack, and test patterns (unit + integration). It complements `fiapx-microservice` but is fully self-contained.

---

## 1. Program.cs — Generic Host

A ScaledJob is run-once: one SQS message = one Kubernetes Job = one `IHostedService` execution. No ASP.NET Core. No HTTP endpoints.

```csharp
using FiapX.Infra.CrossCutting;

var builder = Host.CreateApplicationBuilder(args);

builder.Services
    .AddAppServices(builder.Configuration)
    .AddMessageConsumer(builder.Configuration)
    .AddLogging();

var host = builder.Build();
await host.RunAsync();
```

The `IHostedService` executes the handler and calls `StopApplication()` so the container exits cleanly:

```csharp
public sealed class WorkerService(
    IMessageConsumer consumer,
    IHostApplicationLifetime lifetime) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await consumer.ConsumeAsync(cancellationToken);
        lifetime.StopApplication();
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
```

---

## 2. Heartbeat — Message Visibility Extension

For jobs that take longer than the SQS visibility timeout, extend visibility every 30 s in a background thread to prevent redelivery:

```csharp
using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);

var heartbeat = Task.Run(async () =>
{
    while (!cts.Token.IsCancellationRequested)
    {
        await Task.Delay(TimeSpan.FromSeconds(30), cts.Token);
        await sqsClient.ChangeMessageVisibilityAsync(new ChangeMessageVisibilityRequest
        {
            QueueUrl = queueUrl,
            ReceiptHandle = receiptHandle,
            VisibilityTimeout = 60
        }, cts.Token);
    }
}, cts.Token);

try
{
    await ProcessMessageAsync(message, cancellationToken);
}
finally
{
    await cts.CancelAsync();
    await heartbeat.ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
}
```

Cancel and await the heartbeat in `finally` regardless of success or failure.

---

## 3. Dockerfile

Use `aspnet:8.0`, not `runtime:8.0` — dependencies may require ASP.NET Core libraries even without a web server:

```dockerfile
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY . .
RUN dotnet publish src/FiapX.Worker -c Release -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=build /app/publish .
ENTRYPOINT ["dotnet", "FiapX.Worker.dll"]
```

The Helm chart uses `tag: latest` with `imagePullPolicy: Always` so each new deploy pulls the freshest image.

---

## 4. Helm Chart

The chart has five resources: `ScaledJob`, `TriggerAuthentication`, `ConfigMap`, `Secret` (via Reflector), and `ExternalSecret` (via ESO, only for secrets the service actually uses).

### values.yaml

```yaml
app:
  project: fiapx
  name: notifier
  version: 1.0.0
  env: dev

image:
  repository: ""
  tag: latest

aws:
  useLocalstack: false
  region: us-east-1

queue:
  event: VideoProcessingCompleted    # key in MessagingOptions__QueueNames
  name: "video-processing-completed" # suffix: fiapx-{env}-{name}
  url: ""                            # injected at deploy time

secrets:
  clusterSecretStore: fiapx-aws-secrets
```

### scaled-job.yaml

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledJob
metadata:
  name: {{ .Values.app.name }}
spec:
  jobTargetRef:
    template:
      spec:
        containers:
          - name: {{ .Values.app.name }}
            image: {{ .Values.image.repository | required "Parameter image.repository is required." }}:{{ .Values.image.tag }}
            imagePullPolicy: Always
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
        restartPolicy: Never
  triggers:
    - type: aws-sqs-queue
      metadata:
        queueURL: {{ .Values.queue.url | required "Parameter queue.url is required." | quote }}
        queueLength: "1"
        awsRegion: {{ .Values.aws.region | quote }}
      authenticationRef:
        name: {{ .Values.app.name }}-keda-auth
```

### keda-auth.yaml

```yaml
apiVersion: keda.sh/v1alpha1
kind: TriggerAuthentication
metadata:
  name: {{ .Values.app.name }}-keda-auth
spec:
  secretTargetRef:
    - parameter: awsAccessKeyID
      name: {{ .Values.app.name }}-aws
      key: access-key-id
    - parameter: awsSecretAccessKey
      name: {{ .Values.app.name }}-aws
      key: secret-access-key
    - parameter: awsSessionToken
      name: {{ .Values.app.name }}-aws
      key: session-token
```

### config-map.yaml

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
  AwsCredentials__UseLocalstack: "false"
  MessagingOptions__QueueNames__{{ $.Values.queue.event }}: "{{ $.Values.app.project }}-{{ $.Values.app.env }}-{{ $.Values.queue.name }}"
  {{- range $key, $value := .Values.queueNames }}
  MessagingOptions__QueueNames__{{ $key }}: "{{ $.Values.app.project }}-{{ $.Values.app.env }}-{{ $value }}"
  {{- end }}
```

Both patterns for queue names can coexist. For a single queue use `queue.event`/`queue.name` in `values.yaml`. For multiple queues add a `queueNames` map. Declare only what the service uses.

### aws-secret.yaml (Reflector)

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

AWS credentials are replicated from the `external-secrets` namespace by Reflector — the chart does not create them.

### ExternalSecret (optional, only for service-specific secrets)

Only add this file if the service uses the secret. Example for a service that sends email:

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

A ScaledJob that does not send email omits this file entirely. See **Anti-patterns**.

---

## 5. SQS Queue URL — Resolution at Deploy Time

KEDA's `aws-sqs-queue` trigger requires a literal `queueURL` — it does not expand environment variables or dynamic expressions. The URL must be resolved before `helm upgrade --install` runs.

The `get-sqs-queue-url` action (from `fiapx-infra`) resolves the URL by name and environment:

```yaml
# .github/actions/get-sqs-queue-url/action.yml
inputs:
  queue-name:
    required: true
  environment:
    required: true
  aws-region:
    default: us-east-1
outputs:
  queue-url:
    value: ${{ steps.get-queue-url.outputs.queue-url }}
runs:
  using: composite
  steps:
    - id: get-queue-url
      shell: bash
      run: |
        URL=$(aws sqs get-queue-url \
          --queue-name "fiapx-${{ inputs.environment }}-${{ inputs.queue-name }}" \
          --region "${{ inputs.aws-region }}" \
          --output text)
        echo "queue-url=$URL" >> $GITHUB_OUTPUT
```

---

## 6. Pipeline CI/CD

Add `resolve-queue-url` between `resolve-environment` and `deploy`. Pass the URL as `--set queue.url=` in `additional-args`:

```yaml
jobs:
  tests:
    uses: 13soat-fiapx/fiapx-infra/.github/workflows/dotnet-tests.yml@main
    with:
      enable_sonar: ${{ (github.event_name == 'pull_request' && github.base_ref == 'main') || (github.event_name == 'workflow_dispatch' && github.ref_name == 'main') }}
      sonar_project_key: "fiapx-${{ vars.SERVICE_NAME }}"
    secrets: inherit

  resolve-environment:
    if: github.event_name == 'push' || github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    outputs:
      environment: ${{ steps.resolve.outputs.environment }}
    steps:
      - uses: actions/checkout@v5
      - id: resolve
        uses: 13soat-fiapx/fiapx-infra/.github/actions/resolve-environment@main

  resolve-queue-url:
    needs: [resolve-environment]
    runs-on: ubuntu-latest
    outputs:
      queue-url: ${{ steps.get-queue-url.outputs.queue-url }}
    steps:
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-session-token: ${{ secrets.AWS_SESSION_TOKEN }}
          aws-region: ${{ vars.AWS_REGION }}
      - id: get-queue-url
        uses: 13soat-fiapx/fiapx-infra/.github/actions/get-sqs-queue-url@main
        with:
          queue-name: video-processing-completed
          environment: ${{ needs.resolve-environment.outputs.environment }}

  deploy:
    needs: [tests, resolve-environment, resolve-queue-url]
    uses: 13soat-fiapx/fiapx-infra/.github/workflows/deploy-helm.yml@main
    with:
      environment: ${{ needs.resolve-environment.outputs.environment }}
      service-name: ${{ vars.SERVICE_NAME }}
      additional-args: "--set queue.url=${{ needs.resolve-queue-url.outputs.queue-url }}"
    secrets: inherit
```

---

## 7. Docker Compose e LocalStack

ScaledJobs are not started by `docker-compose up` — KEDA handles that in Kubernetes. To test locally, run the worker directly (via `dotnet run` or the IDE) with `AwsCredentials__UseLocalstack=true` and `AwsCredentials__LocalstackUrl=http://localhost:4566`.

### Base case (SQS only)

```yaml
# docker-compose.yml
services:
  localstack:
    image: localstack/localstack:3
    environment:
      - SERVICES=sqs
    ports:
      - "4566:4566"
    volumes:
      - ./scripts/localstack:/etc/localstack/init/ready.d:ro
```

```bash
# scripts/localstack/0-queues.sh
#!/bin/bash

QUEUES=(
  'fiapx-dev-my-queue-name'
)

for QUEUE in "${QUEUES[@]}"; do
  awslocal sqs create-queue --queue-name "$QUEUE" > /dev/null
  echo "Queue '$QUEUE' created."
done
```

### DynamoDB case

When the ScaledJob also reads from DynamoDB, extend the Compose file and add an init script:

```yaml
# docker-compose.yml
services:
  localstack:
    image: localstack/localstack:3
    environment:
      - SERVICES=sqs,dynamodb
      - DYNAMODB_IN_MEMORY=1
    ports:
      - "4566:4566"
    volumes:
      - ./scripts/localstack:/etc/localstack/init/ready.d:ro
      - ./seeds:/seeds:ro

  dynamodb-admin:
    image: aaronshaf/dynamodb-admin
    ports:
      - "8001:8001"
    environment:
      DYNAMO_ENDPOINT: http://localstack:4566
    depends_on:
      - localstack
```

```bash
# scripts/localstack/1_my_table.sh
#!/bin/bash
set -e

awslocal dynamodb create-table \
  --table-name "fiapx-dev-my-table-db" \
  --attribute-definitions \
      AttributeName=id,AttributeType=S \
  --key-schema \
      AttributeName=id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST

echo "Table 'fiapx-dev-my-table-db' created."

awslocal dynamodb batch-write-item \
  --request-items file:///seeds/items.json

echo "Seed data loaded."
```

For tables with a GSI, add to `create-table`:

```bash
awslocal dynamodb create-table \
  --table-name "fiapx-dev-my-table-db" \
  --attribute-definitions \
      AttributeName=id,AttributeType=S \
      AttributeName=externalId,AttributeType=S \
  --key-schema \
      AttributeName=id,KeyType=HASH \
  --global-secondary-indexes '[{
    "IndexName": "externalId-index",
    "KeySchema": [{"AttributeName":"externalId","KeyType":"HASH"}],
    "Projection": {"ProjectionType":"ALL"}
  }]' \
  --billing-mode PAY_PER_REQUEST
```

Seeds live in `seeds/` as separate files (e.g., `seeds/items.json` for production data, `seeds/items-test.json` for test data). The init script decides which to load.

### DI — Conditional IAmazonDynamoDB

```csharp
public class AwsCredentialsOptions
{
    public required string Region { get; init; }
    public bool UseLocalstack { get; init; }
    public string? LocalstackUrl { get; init; }
}
```

```csharp
// DataExtension.cs or equivalent
services.AddSingleton<IAmazonDynamoDB>(_ =>
{
    var options = configuration.GetSection("AwsCredentials").Get<AwsCredentialsOptions>()!;
    if (options.UseLocalstack)
        return new AmazonDynamoDBClient(
            new BasicAWSCredentials("local", "empty-key"),
            new AmazonDynamoDBConfig
            {
                RegionEndpoint = RegionEndpoint.GetBySystemName(options.Region),
                ServiceURL = options.LocalstackUrl,
            });
    return new AmazonDynamoDBClient(new AmazonDynamoDBConfig());
});
services.AddSingleton<IDynamoDBContext, DynamoDBContext>();
```

Register `IDynamoDBContext` (high-level ORM) alongside `IAmazonDynamoDB` (low-level raw operations). Use `IDynamoDBContext` for CRUD on mapped models; use `IAmazonDynamoDB` for operations that need more control (e.g., `BatchWriteItem`).

---

## 8. Secrets

Declare only the secrets the service actually uses.

**Services that send email (e.g., Notifier):** include `email-secret.yaml`, mount `EmailSenderOptions__UserName` and `EmailSenderOptions__Password` as `env` entries in the ScaledJob.

**Services without email (e.g., Processor):** omit `email-secret.yaml` entirely. Do not add empty blocks to the ScaledJob or ConfigMap.

The AWS secret (`aws-secret.yaml`) is always required — KEDA and the worker both need credentials to access SQS.

---

## 9. Tests

### Unit

Mock application-level dependencies; no containers. Use `Moq`:

```csharp
[TestInitialize]
public void Initialize()
{
    _handlerMock = new Mock<IMyHandler>();
    _service = new MyAppService(_handlerMock.Object);
}

[TestMethod]
public async Task It_ShouldCallHandler_WhenMessageIsValid()
{
    var message = MessageMocks.BuildValidEvent();
    await _service.ProcessAsync(message, CancellationToken.None);
    _handlerMock.Verify(h => h.HandleAsync(message, CancellationToken.None), Times.Once());
}
```

### Integration — SQS via Testcontainers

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

Start containers in `[AssemblyInitialize]` so they are shared across all tests in the project:

```csharp
[TestClass]
public static class TestProperties
{
    private static TestSqsContainer _sqsContainer = null!;

    public const string QueueName = "test-my-queue";
    public static IAmazonSQS SqsClient => _sqsContainer.SqsClient;
    public static string QueueUrl { get; private set; } = null!;
    public static string SqsEndpoint => _sqsContainer.Endpoint;

    [AssemblyInitialize]
    public static async Task Setup(TestContext context)
    {
        _sqsContainer = new TestSqsContainer();
        await _sqsContainer.StartAsync();
        QueueUrl = await _sqsContainer.CreateQueueAsync(QueueName);
    }

    [AssemblyCleanup]
    public static async Task Cleanup() => await _sqsContainer.DisposeAsync();
}
```

Test pattern — send message, run worker, assert queue is empty:

```csharp
[TestMethod("Processes message and deletes it from the queue")]
public async Task It_ShouldDeleteMessageFromQueue_WhenEventIsProcessed()
{
    await TestProperties.SqsClient.SendMessageAsync(
        TestProperties.QueueUrl, MyMessageMocks.ValidEvent,
        TestContext!.CancellationTokenSource.Token);

    using var host = WorkerHost.Build(TestProperties.SqsEndpoint, TestProperties.QueueName);
    await host.RunAsync(TestContext.CancellationTokenSource.Token);

    var attrs = await TestProperties.SqsClient.GetQueueAttributesAsync(
        new GetQueueAttributesRequest
        {
            QueueUrl = TestProperties.QueueUrl,
            AttributeNames = ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"]
        }, TestContext.CancellationTokenSource.Token);

    Assert.AreEqual(0, attrs.ApproximateNumberOfMessages);
    Assert.AreEqual(0, attrs.ApproximateNumberOfMessagesNotVisible);
}
```

`WorkerHost.Build()` configures the host in-process using in-memory configuration, pointing to the Testcontainers endpoint:

```csharp
public static class WorkerHost
{
    public static IHost Build(string sqsEndpoint, string queueName)
    {
        var config = new Dictionary<string, string?>
        {
            ["AwsCredentials:Region"] = "us-east-1",
            ["AwsCredentials:UseLocalstack"] = "true",
            ["AwsCredentials:LocalstackUrl"] = sqsEndpoint,
            ["AwsCredentials:AccessKey"] = "test",
            ["AwsCredentials:SecretAccessKey"] = "test",
            ["AwsCredentials:SessionToken"] = "test",
            ["MessagingOptions:DisableConsumers"] = "false",
            ["MessagingOptions:QueueNames:MyEvent"] = queueName,
        };

        return Host.CreateDefaultBuilder()
            .ConfigureAppConfiguration(cfg => cfg.AddInMemoryCollection(config))
            .ConfigureLogging(logging => logging.SetMinimumLevel(LogLevel.Warning))
            .ConfigureServices((ctx, services) =>
            {
                services
                    .AddAppServices(ctx.Configuration)
                    .AddMessageConsumer(ctx.Configuration);
            })
            .Build();
    }
}
```

### Integration — DynamoDB via Testcontainers

When the ScaledJob uses DynamoDB, spin up LocalStack with directory mounts and wait for "Ready." in the logs:

```csharp
public sealed class TestLocalStackContainer : IAsyncDisposable
{
    private readonly string _scriptsPath = Path.GetFullPath("../../../../../scripts/localstack");
    private readonly string _seedsPath   = Path.GetFullPath("../../../../../seeds");

    private readonly IContainer _container;

    public string Endpoint { get; private set; } = null!;

    public TestLocalStackContainer()
    {
        _container = new ContainerBuilder()
            .WithImage("localstack/localstack:3")
            .WithPortBinding(4566, true)
            .WithBindMount(_scriptsPath, "/etc/localstack/init/ready.d", AccessMode.ReadOnly)
            .WithBindMount(_seedsPath, "/seeds", AccessMode.ReadOnly)
            .WithEnvironment("SERVICES", "sqs,dynamodb")
            .WithEnvironment("DYNAMODB_IN_MEMORY", "1")
            .WithWaitStrategy(Wait.ForUnixContainer().UntilMessageIsLogged("Ready."))
            .WithName($"testcontainers-localstack-{Guid.NewGuid()}")
            .WithCleanUp(true)
            .Build();
    }

    public async Task StartAsync()
    {
        await _container.StartAsync();
        var port = _container.GetMappedPublicPort(4566);
        Endpoint = $"http://localhost:{port}";
    }

    public async ValueTask DisposeAsync() => await _container.DisposeAsync();
}
```

The "Ready." log signal confirms that all init scripts in `/etc/localstack/init/ready.d` have finished — tables are created and seeds are loaded before any test runs.

---

## Anti-patterns

**Using `runtime:8.0` in the Dockerfile.** The ASP.NET runtime (`aspnet:8.0`) is required even without a web server — transitive dependencies may pull in ASP.NET Core libraries.

**Using `imagePullPolicy: IfNotPresent` or a fixed image tag without `Always`.** KEDA may reuse a node with a cached image. Use `tag: latest` + `imagePullPolicy: Always` so each Job run uses the most recently pushed image.

**Hardcoding the queue URL in `values.yaml` or `ConfigMap`.** The URL changes per environment and AWS account. Always inject via `--set queue.url=` resolved by the `get-sqs-queue-url` action.

**Putting `queueURL` in a ConfigMap env var and expecting KEDA to expand it.** KEDA does not evaluate environment variable references in `metadata.queueURL`. The URL must be a literal string at deploy time.

**Declaring ExternalSecrets for services the worker does not use.** A ScaledJob without email should not have `email-secret.yaml`. Unused secrets increase attack surface and cause deploy failures when the backing secret does not exist in AWS Secrets Manager.

**Running the worker with `docker-compose up`.** ScaledJobs are Kubernetes Jobs triggered by KEDA — there is no Compose equivalent. Run the worker process directly with LocalStack credentials for local development.

**Not cancelling the heartbeat thread in `finally`.** If the heartbeat is not cancelled when processing ends, it will keep calling `ChangeMessageVisibilityAsync` on an already-deleted message, producing silent exceptions or goroutine leaks.
