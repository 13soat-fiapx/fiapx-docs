# Observabilidade

Telemetria de aplicação e de cluster do FIAP X integrada ao Datadog.

![Arquitetura de observabilidade](./images/observability.svg)

A observabilidade segue dois caminhos de dados independentes. Os três serviços (`fiapx-api`, `fiapx-processor` e `fiapx-notifier`) exportam traces, métricas e logs via OpenTelemetry direto para o intake OTLP do Datadog, sem Agent ou Collector no meio do caminho. A telemetria de cluster (nodes, pods, workloads) é coletada por um Datadog Agent dedicado, instalado pela camada `observability` do `fiapx-infra`. Os caminhos não compartilham componentes: a indisponibilidade de um não afeta o outro.

## Telemetria de aplicação

Todos os serviços seguem o mesmo contrato de envio: OTLP http/protobuf com endpoint por sinal (`/v1/traces`, `/v1/metrics`, `/v1/logs`), métricas em delta temporality, header `compute_stats=true` em traces e sampling de 100% em todos os ambientes. Os serviços aparecem no Datadog como `fiapx-api`, `fiapx-processor` e `fiapx-notifier`.

### Serviços .NET (API e Notifier)

A integração é encapsulada no projeto `FiapX.Infra.Observability`, criado na `fiapx-api` e copiado para o `fiapx-notifier`. O projeto registra os três sinais com um único ponto de entrada por serviço:

```csharp
builder.AddObservability(ObservabilityProfile.Api);    // fiapx-api
builder.AddObservability(ObservabilityProfile.Worker); // fiapx-notifier
```

- Logs usam o pipeline nativo do .NET (`ILogger` + provider OpenTelemetry), sem Serilog. O TraceId acompanha cada registro e a correlação log-trace acontece automaticamente no Datadog.
- O `service.name` é composto como `fiapx-{AppInfo:Name}` a partir da configuração.
- A implementação segue a skill `fiapx-observability`.

### Processor (Bun)

O `fiapx-processor` implementa o mesmo contrato com o SDK OpenTelemetry para JavaScript, adaptado ao runtime Bun. A skill `fiapx-observability` é a referência de arquitetura; os detalhes de implementação divergem apenas no que é específico do SDK.

### Comportamento comum

- Sem a API key configurada, cada serviço registra um aviso na inicialização (`Datadog observability disabled` nos serviços .NET) e nenhum exporter é criado. O serviço opera normalmente com a observabilidade desligada.
- Processor e Notifier rodam como KEDA ScaledJob, processos de vida curta: ambos executam flush explícito dos providers no encerramento para garantir que a telemetria do job seja exportada antes do processo terminar.

## Correlação e rastreamento

- Todos os spans de negócio carregam a tag `video.id`, que é o mecanismo primário de busca no Datadog.
- O envelope de eventos SQS carrega o header `traceparent` (W3C). A API o preenche ao publicar o evento `video.processing.requested`; o Processor o extrai, emite seus spans no mesmo trace e copia o header para o evento `video.processing.completed`; o Notifier o extrai ao consumir. O resultado é um trace único cobrindo upload, processamento e notificação.
- A extração é tolerante em todos os consumidores: header ausente ou inválido resulta em um root span novo, nunca em erro. Nesse cenário os traces ficam segmentados e correlacionáveis por `video.id`.

## Telemetria de cluster

A camada `observability` do `fiapx-infra` instala o Datadog Agent no namespace `observability` com escopo reduzido:

| Configuração                             | Valor   | Motivo                                                |
| ---------------------------------------- | ------- | ----------------------------------------------------- |
| `datadog.kubeStateMetricsCore.enabled`   | `true`  | Alimenta o Kubernetes Overview (nodes, pods)          |
| `datadog.logs.enabled`                   | `false` | Logs de aplicação já fluem via OTLP; evita duplicação |
| `datadog.apm.portEnabled`                | `false` | Traces de aplicação já fluem via OTLP                 |
| `datadog.processAgent.processCollection` | `false` | Fora do escopo do projeto                             |

O Agent existe exclusivamente para telemetria de infraestrutura. Nenhum dado de aplicação passa por ele.

## API key

A key nunca é versionada e segue um único fluxo de distribuição:

1. A camada `observability` do `fiapx-infra` recebe a key via `terraform.tfvars` (execução local) ou via secret `DD_API_KEY` do repositório (pipeline, que gera o arquivo antes do apply).
2. A camada cria o namespace `observability` e a secret `datadog-api-key` (chave `api-key`), com reflexão liberada para os demais namespaces.
3. O chart de cada um dos três serviços declara um espelho `{app}-datadog` com a annotation `reflects: "observability/datadog-api-key"`, sincronizado pelo Reflector.
4. O container lê a chave `api-key` do espelho via `secretKeyRef` marcado como `optional: true`, mapeada para a env esperada pelo runtime: `Datadog__ApiKey` nos serviços .NET e `DD_API_KEY` no Processor.

Sem a key, a cadeia degrada sem falhas: a camada de infra aplica sem criar recursos, o espelho fica sem a chave, a env não existe e o guard mantém a observabilidade desligada com o serviço no ar.

Para obter a key:

1. Acesse o Datadog com a conta do grupo.
2. Abra Organization Settings, seção API Keys.
3. Copie o valor da key existente do projeto. Não crie uma nova sem alinhar com o grupo.

## Execução local

A observabilidade fica desligada por padrão fora do cluster. Para um teste pontual contra o Datadog, defina a key via variável de ambiente antes de subir o serviço:

```powershell
# Servicos .NET
$env:Datadog__ApiKey = "<valor da key>"

# Processor (Bun)
$env:DD_API_KEY = "<valor da key>"
```

Não preencha a key no `appsettings.json` nem em arquivos `.env` versionados. Utilize um arquivo `appsettings.Development.json`.

## Diagnóstico rápido

| Sintoma                                        | Causa provável                                    | Verificação                                                                 |
| ---------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| Log do guard nos pods de dev/prod              | Secret fonte ausente ou espelho não sincronizado  | `kubectl get secret` no namespace `observability` e no namespace do serviço |
| `403 Forbidden` no envio de traces             | Organização sem acesso ao intake direto de traces | Testar logs e métricas isoladamente; acionar o suporte do Datadog           |
| Job do Processor ou do Notifier sem telemetria | Processo encerrado antes do flush                 | Conferir o flush no encerramento e o `terminationGracePeriodSeconds` do Job |
| Trace segmentado entre os serviços             | `traceparent` não propagado em algum salto        | Inspecionar os headers dos eventos nas filas                                |
| Logs duplicados no Datadog                     | `datadog.logs.enabled` ligado no Agent            | Conferir os values do Agent na camada `observability`                       |

## Links úteis

- [Camada observability](https://github.com/13soat-fiapx/fiapx-infra) no `fiapx-infra`
- [Documentação do intake OTLP do Datadog](https://docs.datadoghq.com/opentelemetry/setup/otlp_ingest/)
- [Skill fiapx-observability](../skills/fiapx-observability/SKILL.md) com o passo a passo de implementação
