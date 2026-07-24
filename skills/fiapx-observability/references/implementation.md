# FiapX.Infra.Observability - Implementation

Reference code for the project. The files are identical in the API and the Notifier - any
divergence is a copy bug. The only difference between the services is the profile argument in
`Program.cs` and the `AppInfo` content in `appsettings.json`.

---

## 1. Packages

```powershell
dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.Runtime
# API only:
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
```

No Serilog, no enrichers, no sinks. `OpenTelemetry.Exporter.OpenTelemetryProtocol` already
covers traces, metrics, and logs.

Note on the AspNetCore package: it is only referenced in the API. To keep the project
copyable, the AspNetCore instrumentation call stays isolated behind the profile check; in the
Notifier the package is simply not added and the `Api` branch never executes. If you prefer a
100% identical copy including the `.csproj`, reference the package in both (negligible cost in
a worker).

---

## 2. Project structure

```
src/
├── FiapX.Infra.Observability/
│   ├── DatadogOptions.cs
│   ├── AppInfoOptions.cs
│   ├── ObservabilityProfile.cs
│   ├── FiapXTelemetry.cs
│   ├── ObservabilityExtensions.cs
│   └── Messaging/
│       └── MessageTracing.cs
└── FiapX.Application/
    └── Observability/
        └── AppMetrics.cs        <- outside the Observability project, per service
```

---

## 3. Options

```csharp
// DatadogOptions.cs
namespace FiapX.Infra.Observability;

public sealed class DatadogOptions
{
    public const string SectionName = "Datadog";

    public string OtlpEndpoint { get; init; } = string.Empty;
    public string ApiKey { get; init; } = string.Empty;
}
```

```csharp
// AppInfoOptions.cs
namespace FiapX.Infra.Observability;

public sealed class AppInfoOptions
{
    public const string SectionName = "AppInfo";

    public string Name { get; init; } = "service";
    public string Version { get; init; } = "1.0.0";
}
```

```csharp
// ObservabilityProfile.cs
namespace FiapX.Infra.Observability;

public enum ObservabilityProfile
{
    Api,
    Worker
}
```

---

## 4. FiapXTelemetry (ActivitySource and Meter)

Fixed name `"FiapX"` for `ActivitySource` and `Meter`. Service identity comes from the resource
(`service.name` = `AppInfo:Name`), which allows copying the project without editing anything.

```csharp
// FiapXTelemetry.cs
using System.Diagnostics;
using System.Diagnostics.Metrics;

namespace FiapX.Infra.Observability;

public static class FiapXTelemetry
{
    public const string SourceName = "FiapX";

    public static readonly ActivitySource ActivitySource = new(SourceName);
    public static readonly Meter Meter = new(SourceName);
}
```

---

## 5. ObservabilityExtensions (setup and guard)

Key points embedded in the code below:

- **Guard**: no API key => console log and `return`. No exporter is registered; sources and
  meters are left without a listener (cheap no-op).
- **Paths per signal**: with `HttpProtobuf` the .NET exporter does not append the path -
  assemble `{endpoint}/v1/{signal}` manually.
- **Headers**: `dd-api-key` on all signals; `compute_stats=true` only on traces.
- **Delta temporality** required on metrics.

```csharp
// ObservabilityExtensions.cs
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using OpenTelemetry.Exporter;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace FiapX.Infra.Observability;

public static class ObservabilityExtensions
{
    private const string ServicePrefix = "fiapx-";

    public static IHostApplicationBuilder AddObservability(
        this IHostApplicationBuilder builder,
        ObservabilityProfile profile)
    {
        var datadog = builder.Configuration
            .GetSection(DatadogOptions.SectionName)
            .Get<DatadogOptions>() ?? new DatadogOptions();

        var appInfo = builder.Configuration
            .GetSection(AppInfoOptions.SectionName)
            .Get<AppInfoOptions>() ?? new AppInfoOptions();

        if (string.IsNullOrWhiteSpace(datadog.ApiKey))
        {
            Console.WriteLine("Datadog observability disabled: api key not configured");
            return builder;
        }

        var endpoint = datadog.OtlpEndpoint.TrimEnd('/');
        var baseHeaders = $"dd-api-key={datadog.ApiKey}";

        var resource = ResourceBuilder.CreateDefault().AddService(
            serviceName: $"{ServicePrefix}{appInfo.Name}",
            serviceVersion: appInfo.Version);

        var environmentName = builder.Environment.EnvironmentName.ToLowerInvariant();
        resource.AddAttributes(new Dictionary<string, object>
        {
            ["deployment.environment"] = environmentName
        });

        builder.Services.AddOpenTelemetry()
            .WithTracing(tracing =>
            {
                tracing
                    .SetResourceBuilder(resource)
                    .SetSampler(new AlwaysOnSampler())
                    .AddSource(FiapXTelemetry.SourceName)
                    .AddHttpClientInstrumentation();

                if (profile == ObservabilityProfile.Api)
                {
                    tracing.AddAspNetCoreInstrumentation(options =>
                    {
                        options.RecordException = true;
                        options.Filter = ctx =>
                            !ctx.Request.Path.StartsWithSegments("/health");
                    });
                }

                tracing.AddOtlpExporter(options =>
                {
                    options.Protocol = OtlpExportProtocol.HttpProtobuf;
                    options.Endpoint = new Uri($"{endpoint}/v1/traces");
                    options.Headers = $"{baseHeaders},compute_stats=true";
                });
            })
            .WithMetrics(metrics =>
            {
                metrics
                    .SetResourceBuilder(resource)
                    .AddMeter(FiapXTelemetry.SourceName)
                    .AddHttpClientInstrumentation()
                    .AddRuntimeInstrumentation();

                if (profile == ObservabilityProfile.Api)
                    metrics.AddAspNetCoreInstrumentation();

                metrics.AddOtlpExporter((options, readerOptions) =>
                {
                    options.Protocol = OtlpExportProtocol.HttpProtobuf;
                    options.Endpoint = new Uri($"{endpoint}/v1/metrics");
                    options.Headers = baseHeaders;
                    readerOptions.TemporalityPreference =
                        MetricReaderTemporalityPreference.Delta;
                });
            });

        builder.Logging.AddOpenTelemetry(logging =>
        {
            logging.SetResourceBuilder(resource);
            logging.IncludeScopes = true;
            logging.IncludeFormattedMessage = true;
            logging.ParseStateValues = true;

            logging.AddOtlpExporter(options =>
            {
                options.Protocol = OtlpExportProtocol.HttpProtobuf;
                options.Endpoint = new Uri($"{endpoint}/v1/logs");
                options.Headers = baseHeaders;
            });
        });

        return builder;
    }
}
```

Note: if the Observability project does not reference ASP.NET (`FrameworkReference`), the
`Api` branch with `AddAspNetCoreInstrumentation` must live in a partial file compiled only in
the API, or the project uses `<FrameworkReference Include="Microsoft.AspNetCore.App" />` in
both repositories (acceptable, the Notifier ignores it).

---

## 6. Registration in Program.cs

```csharp
// fiapx-api
builder.AddObservability(ObservabilityProfile.Api);
```

```csharp
// fiapx-notifier
builder.AddObservability(ObservabilityProfile.Worker);
```

Call before `builder.Build()`. No additional middleware is needed - AspNetCore instrumentation
covers request logging and the OTel TraceId replaces the correlation id.

---

## 7. Messaging: publisher and consumer

The event envelope already has the `traceparent` header (W3C). A single helper for both sides:

```csharp
// Messaging/MessageTracing.cs
using System.Diagnostics;

namespace FiapX.Infra.Observability.Messaging;

public static class MessageTracing
{
    public static Activity? StartProducerActivity(string queueName)
    {
        var activity = FiapXTelemetry.ActivitySource.StartActivity(
            $"{queueName} publish", ActivityKind.Producer);

        activity?.SetTag("messaging.system", "aws_sqs");
        activity?.SetTag("messaging.destination.name", queueName);
        return activity;
    }

    public static string? CurrentTraceparent() => Activity.Current?.Id;

    public static Activity? StartConsumerActivity(string queueName, string? traceparent)
    {
        var parentContext = default(ActivityContext);

        if (!string.IsNullOrWhiteSpace(traceparent))
            ActivityContext.TryParse(traceparent, null, isRemote: true, out parentContext);

        var activity = FiapXTelemetry.ActivitySource.StartActivity(
            $"{queueName} process", ActivityKind.Consumer, parentContext);

        activity?.SetTag("messaging.system", "aws_sqs");
        activity?.SetTag("messaging.destination.name", queueName);
        return activity;
    }
}
```

Extraction is tolerant by construction: if `TryParse` fails, `parentContext` stays `default`
and the span starts as root. Never throw on an invalid header.

### Publisher (API)

At the point where the envelope is assembled before `PublishAsync`:

```csharp
using var activity = MessageTracing.StartProducerActivity(queueName);
activity?.SetTag("video.id", @event.ProcessingJobId);

var headers = new EventHeaders
{
    // existing fields...
    Traceparent = MessageTracing.CurrentTraceparent()
};
```

If a span is already active (the upload's HTTP request), the producer span starts as its
child and the propagated `traceparent` carries the whole trace.

### Consumer (Notifier)

In the consume loop, wrapping the processing of each message:

```csharp
using var activity = MessageTracing.StartConsumerActivity(queueName, envelope.Headers.Traceparent);
activity?.SetTag("video.id", envelope.Payload.ProcessingJobId);

try
{
    await consumer.ConsumeAsync(envelope.Payload, ct);
}
catch (Exception ex)
{
    activity?.SetStatus(ActivityStatusCode.Error, ex.Message);
    activity?.AddException(ex);
    throw; // preserve SQS retry/DLQ behavior
}
```

### Cross-service contract (Processor in Bun)

The end-to-end trace only connects if the Processor **copies** the `traceparent` from the
`video.processing.requested` event to `video.processing.completed`. Until that is done, the
Notifier opens root spans (still correlatable by `video.id`) - acceptable behavior, but it
must be recorded as pending work when implementing.

---

## 8. Flush in the ScaledJob

The Notifier runs as a KEDA ScaledJob: a short-lived process. OTel's `BatchExportProcessor`
exports at intervals; if the process ends before the flush, the telemetry for the whole job
evaporates silently. Rules:

1. Shutdown is always graceful (host `StopAsync`/dispose). Never `Environment.Exit`.
2. Explicit `ForceFlush` at the end of the work, before the host shuts down:

```csharp
using Microsoft.Extensions.DependencyInjection;
using OpenTelemetry.Metrics;
using OpenTelemetry.Trace;

// at the end of the job, before host shutdown:
host.Services.GetService<TracerProvider>()?.ForceFlush(timeoutMilliseconds: 5000);
host.Services.GetService<MeterProvider>()?.ForceFlush(timeoutMilliseconds: 5000);
```

The logging provider flushes on host dispose; the two `ForceFlush` calls above guarantee
traces and metrics even if dispose is cut short by the Job's `terminationGracePeriodSeconds`.
With the guard active (no API key), `GetService` returns providers without an exporter and the
flush is a no-op - the code is safe in any environment.

---

## 9. AppMetrics (Application layer)

Lives in the `Application` layer of each service (not in the Observability project), using the
shared `Meter`. Static pattern kept from Mechanics (low cost, already validated):

```csharp
// FiapX.Application/Observability/AppMetrics.cs (Notifier example)
using System.Diagnostics.Metrics;
using FiapX.Infra.Observability;

namespace FiapX.Application.Observability;

public static class AppMetrics
{
    public static readonly Counter<long> NotificationsSent =
        FiapXTelemetry.Meter.CreateCounter<long>("notifications.sent");

    public static readonly Counter<long> NotificationsFailed =
        FiapXTelemetry.Meter.CreateCounter<long>("notifications.failed");

    public static readonly Histogram<double> ProcessingDurationSeconds =
        FiapXTelemetry.Meter.CreateHistogram<double>(
            "notifications.processing_duration_seconds");
}
```

Usage in the application service:

```csharp
AppMetrics.NotificationsSent.Add(1, new KeyValuePair<string, object?>("channel", "email"));
```

Cardinality rule: metric tags only take closed-domain values (`status`, `channel`, `queue`).
**Never** use `video.id` or `userId` as a metric tag - ids belong on span tags.

In the API, the equivalent metrics are: `videos.uploaded`, `videos.status_transitions` (tag
`status`).
