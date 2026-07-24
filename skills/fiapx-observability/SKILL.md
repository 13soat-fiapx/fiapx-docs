# Skill: fiapx-observability

Use this skill when adding, configuring, or debugging observability in the .NET microservices of the TC5 project (Hackathon FIAP X / FIAP POS-Tech Turma 13). It implements traces, metrics, and logs using pure **OpenTelemetry**, exporting **OTLP http/protobuf directly to the Datadog intake** — no Datadog Agent, no OTel Collector, no extra containers in EKS, and no Serilog (the logging pipeline is native .NET `ILogger` plus the OTel provider). Use this skill whenever the user mentions OpenTelemetry, OTel, OTLP, span, trace, Datadog, log correlation, traceparent, or instrumentation for `fiapx-api` or `fiapx-notifier`.

Everything is encapsulated in the `FiapX.Infra.Observability` project, created in `fiapx-api` and copied to `fiapx-notifier` (same model as `FiapX.Infra.Messaging`). The project is identical in both repositories — the service identity comes entirely from configuration (`AppInfo`), not from code.

Read [`references/implementation.md`](./references/implementation.md) for the full project code (options, extensions, telemetry, messaging, flush). Read [`references/deployment.md`](./references/deployment.md) for the Helm chart, pipeline, README section, and validation checklist.

---

## 1. Architecture decisions (do not renegotiate during implementation)

| Decision | Rationale |
|---|---|
| OTLP direct to the Datadog intake | GA endpoint for all 3 signals; removes the Agent that Mechanics used to run in EKS |
| No Serilog; `ILogger` + OTel logging provider | Fewer packages; OTLP logs carry TraceId/SpanId natively; automatic log-trace correlation in Datadog |
| No `DatadogTraceEnricher`, `CorrelationIdMiddleware`, or `RequestLoggingMiddleware` | The first becomes obsolete with native OTLP; the other two duplicate AspNetCore instrumentation |
| Guard by API key: no key => OTLP observability disabled | Local execution never leaks telemetry to Datadog by accident; the service never breaks on missing config |
| API key never committed; arrives via Reflector | Source secret `observability/datadog-api-key` (created by infra, out of this skill's scope) => mirrored in the chart (`reflects`) => env var with `optional: true` |
| Sampling 100% (`AlwaysOnSampler`) | Academic volume does not justify partial sampling |
| `ActivitySource`/`Meter` with fixed name `"FiapX"` | Service identity comes from the resource (`service.name`), allowing copy-paste without editing code |
| Context propagation: `traceparent` in the envelope + `video.id` as a tag on every span | `traceparent` gives the end-to-end waterfall; `video.id` is the search mechanism and correlation fallback |

---

## 2. Profiles

A single extension with two profiles:

```csharp
builder.AddObservability(ObservabilityProfile.Api);    // fiapx-api
builder.AddObservability(ObservabilityProfile.Worker); // fiapx-notifier
```

| | `Api` | `Worker` |
|---|---|---|
| AspNetCore instrumentation (filters `/health`) | yes | no |
| HttpClient instrumentation (covers AWSSDK: SQS, S3, DynamoDB) | yes | yes |
| Runtime instrumentation (GC, thread pool) | yes | yes |
| Manual per-message spans (consumer) | no | yes |
| Explicit `ForceFlush` on shutdown (ScaledJob) | no | **required** |

---

## 3. Configuration contract

`appsettings.json` (endpoint is committed; key is always empty in the repository):

```json
"Datadog": {
  "OtlpEndpoint": "https://otlp.us5.datadoghq.com",
  "ApiKey": ""
},
"AppInfo": {
  "Name": "api",
  "Version": "1.0.0"
}
```

- `AppInfo:Name` goes **without a prefix** (`api`, `notifier`), following the chart's and Mechanics' convention. The Observability project composes `service.name` as `fiapx-{Name}` via a fixed constant — this composed name is what Datadog uses to reference the service (`fiapx-api`, `fiapx-notifier`).
- `deployment.environment` comes from `IHostEnvironment.EnvironmentName`, with no extra config.
- In-cluster, the key arrives via env var `Datadog__ApiKey`, read from a Reflector mirror of the secret `observability/datadog-api-key` (key `api-key`), with `optional: true` on the `secretKeyRef`. Creating the source secret is the responsibility of infrastructure, out of this skill's scope.
- **Guard**: if `Datadog:ApiKey` is missing or empty, startup logs `Observability disabled: Datadog API key is empty` to the console and returns before registering any exporter. `ActivitySource`, `Meter`, and `ILogger` keep existing as cheap no-ops — no `if` in business code.

---

## 4. Direct Datadog intake particularities

1. With `Protocol = HttpProtobuf`, the .NET exporter does **not** append the signal path: the endpoint must be assembled per signal (`{OtlpEndpoint}/v1/traces`, `/v1/metrics`, `/v1/logs`).
2. Required headers: `dd-api-key={key}` on every signal; on traces, also add `compute_stats=true` (without it Datadog does not compute trace metrics on direct intake).
3. Metrics must be **delta**: `TemporalityPreference = MetricReaderTemporalityPreference.Delta`. Cumulative (the SDK default) is rejected.
4. gRPC is not supported on the intake; only http/protobuf (or http/json).
5. A `403 Forbidden` on traces may indicate an organization without access enabled for the traces endpoint. Validate with the smoke test in `references/deployment.md` **before** instrumenting the rest; if it happens, proceed with logs + metrics only and record the decision.

---

## 5. Messaging (traceparent + video.id)

The event envelope already has the `traceparent` header (W3C format). Rules:

- **Publisher (API)**: open a `Producer` span and fill `traceparent` with `Activity.Current?.Id`.
- **Consumer (Notifier)**: **tolerant** extraction with `ActivityContext.TryParse`; missing or invalid header => new root span, never an exception.
- **Every** business span receives `video.id` (and `processing.job.id` when applicable) as a tag.
- **Cross-service contract**: the Processor (Bun) must **copy** the `traceparent` from the `requested` event to the `completed` event. Without this, the end-to-end trace does not connect and the Notifier degrades to a root span (acceptable behavior, but record it as pending work).

Full code in `references/implementation.md`.

---

## 6. Business metrics

Static `AppMetrics` class in the `Application` layer of each service (outside the Observability project), using a `Meter` named `"FiapX"`:

- API: `videos.uploaded`, `videos.status_transitions` (tag `status`).
- Notifier: `notifications.sent`, `notifications.failed`, histogram `notifications.processing_duration_seconds`.

Names in snake_case, namespaced by domain. Increments happen in application services with a `TagList` that includes `video.id` only on spans (metric tags must stay low-cardinality — never use ids as a metric tag).

---

## 7. Logging pattern (fixes the Mechanics debt)

- Message templates follow the .NET convention: **PascalCase** placeholders, no dots, natural-language message. Correct: `"Failed to send notification email for {VideoId}"`. Forbidden: Mechanics' pipe format `"Email sent | {video.id} | {status}"`.
- Dimensional context (ids, queue, status) goes in **span tags** (`Activity.SetTag`) or scopes, not in the message text.
- Log messages in English.

---

## 8. Implementation checklist

### Observability project (once per repository)

- [ ] `FiapX.Infra.Observability` project created (copied byte-for-byte between API and Notifier)
- [ ] OTel packages installed per `references/implementation.md` (AspNetCore only in the API)
- [ ] `builder.AddObservability(profile)` called in `Program.cs` before the host build
- [ ] `Datadog` and `AppInfo` sections in `appsettings.json` (key empty)
- [ ] API key guard validated: running locally without a key does not break anything and logs the warning

### Worker (Notifier)

- [ ] Consumer span per message with tolerant `traceparent` extraction
- [ ] `ForceFlush` of TracerProvider and MeterProvider at job shutdown (ScaledJob is a short-lived process; without flush telemetry evaporates)
- [ ] Graceful shutdown preserved (never `Environment.Exit`)

### Publisher (API)

- [ ] Producer span on publish with `traceparent = Activity.Current?.Id` in the envelope
- [ ] `video.id` as a tag on upload, publish, and status-query spans

### Deploy

- [ ] Reflector mirror declared in the chart (`templates/datadog-secret.yaml` with `reflects: "observability/datadog-api-key"` annotation and pre-install hooks)
- [ ] `Datadog__ApiKey` env via `secretKeyRef` with `optional: true` (required — without it the pod hangs if the source does not exist)
- [ ] No change to the service pipeline (the key never passes through deploy)
- [ ] "Observability" section in the README pointing to the page in `fiapx-docs`
- [ ] Smoke test of the 3 signals executed (see `references/deployment.md`)

---

## 9. Anti-patterns

**Do not add a Datadog Agent or OTel Collector.** The architecture exports OTLP directly to the Datadog intake — no extra containers or processes in EKS.

**Do not add Serilog, `DatadogTraceEnricher`, `CorrelationIdMiddleware`, or `RequestLoggingMiddleware`.** `ILogger` plus the OTel logging provider already carries TraceId/SpanId natively; the two middlewares would duplicate AspNetCore instrumentation.

**Do not use gRPC for the OTLP exporter.** The Datadog direct intake only supports http/protobuf (or http/json).

**Do not export cumulative metrics.** Set `TemporalityPreference = MetricReaderTemporalityPreference.Delta` explicitly — the SDK default (cumulative) is rejected by the intake.

**Do not omit the `compute_stats=true` header on traces.** Without it, Datadog does not compute trace metrics on direct intake.

**Do not rely on the exporter to append the signal path.** With `HttpProtobuf`, the .NET exporter does not append `/v1/{signal}` automatically — build the endpoint per signal manually.

**Do not commit the Datadog API key.** It stays empty in `appsettings.json` and arrives in-cluster only via the Reflector-mirrored secret with `optional: true`.

**Do not use high-cardinality values (ids) as metric tags.** `video.id` and similar identifiers belong on span tags only; metric tags stay limited to low-cardinality domain values (`status`, `channel`, `queue`).

**Do not use the Mechanics pipe-delimited log format.** Use PascalCase placeholders in natural-language message templates, e.g. `"Failed to send notification email for {VideoId}"`, never `"Email sent | {video.id} | {status}"`.

**Do not skip `ForceFlush` in the ScaledJob (Notifier) shutdown.** The job is a short-lived process; without an explicit flush before shutdown, the batch exporter may not have sent telemetry yet and it evaporates silently.

**Do not throw on a missing or invalid `traceparent` header.** Extraction with `ActivityContext.TryParse` must be tolerant — fall back to a new root span instead of raising an exception.
