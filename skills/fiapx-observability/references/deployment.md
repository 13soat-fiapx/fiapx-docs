# FiapX Observability - Deploy, Pipeline, and Validation

---

## 1. Helm chart

The API key is never committed and **never passes through the services' pipeline**. The
source is a secret created outside this skill's scope (infrastructure layer), and each
service's chart only declares a Reflector mirror - the same pattern already used for
`aws-secret.yaml` in the project.

**Contract with infrastructure** (the only thing the chart needs to know): the source secret
is named `datadog-api-key`, lives in the `observability` namespace, and contains the key
`api-key`, with reflection enabled for the other namespaces. If it does not exist, nothing
breaks - see the degradation path below.

Mirror declared in the chart (`templates/datadog-secret.yaml`):

```yaml
apiVersion: v1
kind: Secret

metadata:
  name: {{ .Values.app.name }}-datadog
  annotations:
    "helm.sh/hook": pre-install
    "helm.sh/hook-weight": "-5"
    "reflector.v1.k8s.emberstack.com/reflects": "observability/datadog-api-key"
```

Env var in the Deployment (API) or in the ScaledJob template (Notifier):

```yaml
- name: Datadog__ApiKey
  valueFrom:
    secretKeyRef:
      name: {{ .Values.app.name }}-datadog
      key: api-key
      optional: true
```

`optional: true` is **required**: with the `reflects` pattern, the mirror exists from install
but lacks the `api-key` key until Reflector syncs it from the source. Without `optional`, the
pod hangs in `CreateContainerConfigError` during that window (or forever, if the source is
never created). With it, the degradation chain stays clean:

```text
missing source => mirror without the key => missing env var => guard => observability disabled,
service starts normally
```

No `if` in the chart, no `--set` in the pipeline, no Datadog values - the chart has no
knowledge of the key beyond the source secret's name.

The endpoint (`Datadog:OtlpEndpoint`) is not a secret and stays in `appsettings.json`. If it
needs to be overridden per environment, use the `Datadog__OtlpEndpoint` env var via common
values.

---

## 2. Pipeline (GitHub Actions)

No change to the services' pipeline. The key enters the cluster through the infrastructure
pipeline (out of this skill's scope); the API and Notifier deploys stay untouched and have no
dependency on Datadog.

Document in the `fiapx-docs` page where the team retrieves the key (Datadog => Organization
Settings => API Keys) and how it reaches the cluster.

---

## 3. README section

Include in each repository (API and Notifier), short and pointing to `fiapx-docs`:

```markdown
## Observability

The service exports traces, metrics, and logs via OpenTelemetry directly to the Datadog OTLP
intake, with no Agent or Collector. The integration is encapsulated in the
`FiapX.Infra.Observability` project.

The Datadog API key is not versioned. In local execution, observability is disabled by default
(the application logs `Datadog observability disabled` on startup). In the cluster, the key
arrives via the `observability/datadog-api-key` secret, mirrored to the service's namespace by
Reflector; if the secret does not exist, the service starts normally with observability
disabled.

Architecture, configuration, and troubleshooting details: [Observability](link-fiapx-docs).
```

The link points to the `docs/observability.md` page in the `fiapx-docs` repository (created
after this skill is applied to both services).

---

## 4. Direct intake smoke test

Run **before** instrumenting the rest of the code, to validate the Datadog account against the
direct intake (in particular the possible `403 Forbidden` on traces, which indicates an
organization without access enabled for the endpoint).

Steps:

1. Create the Observability project with the full `AddObservability`.
2. Configure `Datadog:ApiKey` **locally via an env var** (`$env:Datadog__ApiKey = "..."` in
   PowerShell), never in `appsettings`.
3. Run the API locally, execute 2 or 3 requests against a real endpoint, and one
   `Information` log.
4. Shut down gracefully (flush) and check in Datadog:
   - APM => Traces: spans for the `fiapx-api` service with the requests.
   - Logs: entries with `service:fiapx-api` and TraceId populated (log-trace correlation).
   - Metrics => Explorer: `http.server.request.duration` (or a Runtime metric) for the service.
5. Expected results per signal:
   - `403` on traces => organization without access to the traces intake. Proceed with logs +
     metrics only and record the decision in the documentation.
   - `413` => reduce the exporter's batch size.
   - Nothing shows up => check the endpoint by site (us5 => `https://otlp.us5.datadoghq.com`),
     the `/v1/{signal}` paths, and the `dd-api-key` header.

---

## 5. Post-deploy validation checklist

- [ ] Startup log does **not** contain `Datadog observability disabled` in dev/prod pods (if
      it does: check whether the source `observability/datadog-api-key` exists and whether the
      `{app}-datadog` mirror was synced by Reflector - `kubectl get secret`)
- [ ] A trace for an API upload appears in APM with the `video.id` tag
- [ ] After a completed processing run, the Notifier's trace appears; if the Processor
      propagates `traceparent`, API and Notifier share the same TraceId
- [ ] Notifier logs are correlated to the trace (TraceId present)
- [ ] Business metrics (`notifications.sent` etc.) visible in Metrics Explorer
- [ ] A finished ScaledJob run has telemetry in Datadog (validates `ForceFlush`)
- [ ] Local run without a key: the application starts normally and logs the guard warning
