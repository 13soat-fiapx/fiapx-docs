# Resumo

Este documento resume o contrato técnico (`docs/contracts/contract.md`) em formato de tabela para leitura rápida.

Os contratos formais estão em `fiapx-web`:

- [`contracts/openapi.yaml`](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/openapi.yaml)
- [`contracts/asyncapi.yaml`](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/asyncapi.yaml)

## REST (v1)

| Método | Endpoint | Entrada principal | Resposta inicial | Conclusão | Observações |
|---|---|---|---|---|---|
| `POST` | `/v1/processing-jobs` | JSON com metadados do vídeo (`inputFile`) | `201 Created` + `Location` + `upload.url` | Upload ainda não começou | Cadastra job em `upload_pending` e retorna URL assinada do S3. |
| `PUT` | URL assinada do S3 | Bytes do vídeo | Resposta do S3 | Não se aplica | Não é endpoint da API; é upload direto para `videos/{processingJobId}/`. |
| `POST` | `/v1/processing-jobs/{processingJobId}/upload-completion` | Confirmação do upload | `202 Accepted` + `Location` + `Retry-After` | Processing job entra em `queued` | API valida S3, atualiza DynamoDB e publica evento no SQS. |
| `GET` | `/v1/processing-jobs` | Consulta opcional (`status`, `page`, `size`) | `200 OK` com `{ items, page, size, total, _links }` | Não se aplica | Lista paginada dos processamentos do usuário. `size` entre 1 e 100, default 20. |
| `GET` | `/v1/processing-jobs/{processingJobId}` | Parâmetro de caminho `processingJobId` | `200 OK` com status parcial | `303 See Other` para `/v1/files/{fileId}` | `Retry-After` orienta o polling. |
| `GET` | `/v1/files/{fileId}` | Parâmetro de caminho `fileId` | `200 OK` | Não se aplica | Metadados finais do artefato. |
| `GET` | `/v1/files/{fileId}/content` | Parâmetro de caminho `fileId` | `200 OK` com `{ url, expiresAt }` | Não se aplica | URL assinada do S3. |
| `GET` | `/v1/me` | Nenhuma | `200 OK` com `{ id, name, email }` | Não se aplica | Dados do usuário autenticado. |

## Cabeçalhos e Correlação

| Cabeçalho | Obrigatório | Direção | Finalidade |
|---|---|---|---|
| `Authorization: Bearer <JWT>` | Sim, em rotas protegidas | Request | Autenticação. |
| `traceparent` | Recomendado | Request/Response | Correlação distribuída canônica (`trace-id`). |
| `tracestate` | Opcional | Request/Response | Contexto de fornecedor de tracing. |
| `baggage` | Opcional | Request/Response | Metadados de contexto propagável. |
| `Idempotency-Key` | Opcional | Request | Evitar duplicidade de submissão. |
| `Location` | Em `201`, `202` e `303` | Response | Próximo recurso a consultar ou seguir. |
| `Retry-After` | Em fluxo assíncrono | Response | Tempo mínimo para nova tentativa. |

## Modelo de Status Assíncrono

| Campo | Tipo | Regra |
|---|---|---|
| `id` | `uuid` | Identificador do processamento. |
| `status` | Enum | `upload_pending`, `queued`, `processing`, `succeeded` ou `failed`. |
| `estimatedCompletionTime` | `date-time` | Estimativa de próxima consulta útil, quando aplicável. |
| `progressPercentage` | `number` | Percentual entre `0` e `100`. |
| `inputFile` | Objeto S3 | Referência ao vídeo em `videos/{processingJobId}/`. |
| `outputPrefix` | `string` | Prefixo `frames/{processingJobId}/`. |
| `resultFile` | Objeto S3 | ZIP final em `frames/{processingJobId}/frames.zip`. |
| `messages[]` | Lista | Eventos/detalhes do processamento. |
| `messages[].code` | `string` | Código sistêmico. |
| `messages[].message` | `string` | Descrição humana. |
| `messages[].severity` | Enum | `info`, `warning` ou `error`. |
| `_links` | Objeto | HATEOAS para próximas ações. |

## Status

| Status | Uso |
|---|---|
| `upload_pending` | Job criado, aguardando upload direto no S3. |
| `queued` | Upload confirmado e evento publicado na fila. |
| `processing` | Um worker do processor está extraindo frames. |
| `succeeded` | ZIP final está disponível. |
| `failed` | Processamento terminou com erro. |

## Organização S3

Bucket: `fiapx-{env}-artifacts-{accountId}`, criado em `fiapx-infra/storage/artifacts.tf`.

| Objeto | Chave esperada |
|---|---|
| Vídeo original | `videos/{processingJobId}/original.{ext}` |
| Frames | `frames/{processingJobId}/frame-000001.jpg` |
| ZIP final | `frames/{processingJobId}/frames.zip` |

## Eventos (SQS)

| Fila | Evento | `eventType` | Produtor | Consumidor | Momento |
|---|---|---|---|---|---|
| `video-processing-requested` | `VideoProcessingRequested` | `video.processing.requested` | `fiapx-api` | `fiapx-processor` | Depois da confirmação do upload no S3. |
| `video-processing-completed` | `VideoProcessingCompleted` | `video.processing.completed` | `fiapx-processor` | `fiapx-notifier` | Ao concluir com sucesso ou falha. |
| `video-processing-requested-dlq` | `VideoProcessingRequested` | `video.processing.requested` | SQS | Análise manual | Falha irrecuperável, após as 3 entregas. |
| `video-processing-completed-dlq` | `VideoProcessingCompleted` | `video.processing.completed` | SQS | Análise manual | Falha irrecuperável, após as 3 entregas. |

Falhas de processamento comuns não chegam à DLQ: o worker as trata, marca o job como `failed` e publica o
evento de conclusão. As DLQs não têm consumidor automático.

Nomes lógicos; em cada ambiente vale o prefixo `fiapx-{env}-`. Parâmetros operacionais: `maxReceiveCount = 3`,
`visibilityTimeout` de `30s` (renovada periodicamente pelo worker durante o processamento), retenção de `4 dias` na fila principal e
`14 dias` na DLQ.

## Cabeçalhos de Evento (Mensageria)

| Header | Obrigatório | Finalidade |
|---|---|---|
| `eventId` | Sim | Idempotência do evento. |
| `eventType` | Sim | Tipo canônico do evento. |
| `eventVersion` | Sim | Versão do payload. |
| `traceparent` | Sim | Correlação distribuída entre serviços. |
| `tracestate` | Opcional | Metadados de tracing do fornecedor. |
| `baggage` | Opcional | Contexto adicional propagável. |
| `occurredAt` | Sim | Timestamp de emissão. |
| `source` | Sim | Serviço emissor. |

## Payloads de Evento

| Evento | Campos principais |
|---|---|
| `VideoProcessingRequested` | `processingJobId`, `userId`, `description`, `author`, `clientReference`, `inputFile`, `outputPrefix`, `requestedAt`. |
| `VideoProcessingCompleted` | `processingJobId`, `user.id`, `user.name`, `user.email`, `status`, `estimatedCompletionTime`, `messages`, `result`, `completedAt`. |
