# Contract First - APIs REST e Mensageria

Este documento define o contrato canônico do FIAP X para HTTP (OpenAPI) e eventos assíncronos (AsyncAPI), alinhado ao desenho em `docs/architecture.md`.

## Objetivos

- Manter um contrato RESTful e evolutivo (`/v1`).
- Separar cadastro do processamento, upload direto no S3 e execução assíncrona.
- Padronizar processamento assíncrono com `202 Accepted`, polling e `303 See Other` ao final.
- Padronizar rastreabilidade ponta a ponta com W3C Trace Context e OpenTelemetry.
- Formalizar contratos de mensageria SQS com idempotência e entrega at-least-once.
- Garantir segurança, performance e observabilidade por padrão.

## Artefatos

- OpenAPI: [`contracts/openapi.yaml`](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/openapi.yaml) em `fiapx-web`.
- AsyncAPI: [`contracts/asyncapi.yaml`](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/asyncapi.yaml) em `fiapx-web`.
- Resumo: `docs/contracts/contract-summary.md`.
- Documentação HTML: gerada e servida pelo [fiapx-web](https://github.com/13soat-fiapx/fiapx-web).

## Princípios de contrato

1. API orientada a recursos: substantivos, coleções e itens.
2. Semântica HTTP correta: `201`, `202`, `200`, `303`, `401`, `403`, `404`, `409`, `422`, `429` e `5xx`.
3. Erros no padrão `application/problem+json` (RFC 9457).
4. Hypermedia (HATEOAS) em respostas de domínio (`_links`).
5. Compatibilidade backward para mudanças não disruptivas.

## Trace Context e rastreabilidade

### Cabeçalhos padronizados

- `traceparent`: padrão principal de correlação distribuída (W3C Trace Context).
- `tracestate`: opcional para contexto de fornecedor.
- `baggage`: opcional para metadados de observabilidade.

### Regras

- Se o cliente enviar `traceparent`, o serviço propaga o mesmo `trace-id` para todos os hops: API, SQS, workers do processor e notifier.
- Se não enviar, a API gera `traceparent` e devolve no response.
- O `trace-id`, presente no `traceparent`, é o identificador de correlação canônico.
- Toda mensagem SQS deve carregar `traceparent` e, quando existir contexto adicional, `tracestate` e `baggage`.
- A propagação de contexto segue OpenTelemetry, com propagadores W3C Trace Context e W3C Baggage.

## Versionamento

- Versionamento de major na URI: `/v1`.
- `info.version` dos contratos segue versionamento semântico: `MAJOR.MINOR.PATCH` (`1.x.y`).
- Mudança breaking: criar `/v2` e manter `/v1` por janela de depreciação.
- Mudança não breaking: adicionar campos opcionais, novos links, novos códigos sistêmicos ou novos eventos compatíveis.

## Modelagem de recursos

| Recurso | Papel | Persistência |
|---|---|---|
| `processing-jobs` | Job assíncrono de extração de frames. | DynamoDB |
| `files` | Artefato final, metadados do ZIP e redirecionamento de download. | S3 + DynamoDB |

## Organização no S3

| Prefixo | Uso |
|---|---|
| `videos/{processingJobId}/original.mp4` | Vídeo original enviado pelo cliente. |
| `frames/{processingJobId}/frame-000001.jpg` | Frames extraídos por um worker do processor. |
| `frames/{processingJobId}/frames.zip` | ZIP final liberado para download. |

## Estado de processamento

| Status | Significado |
|---|---|
| `upload_pending` | Job cadastrado, aguardando upload direto no S3. |
| `queued` | Upload confirmado; mensagem publicada na fila de processamento. |
| `processing` | Um worker do processor está extraindo frames e atualizando progresso. |
| `succeeded` | Processamento concluído com ZIP disponível. |
| `failed` | Processamento encerrado com falha. |

Campos principais do status assíncrono:

| Campo | Significado |
|---|---|
| `id` | Identificador do processamento. |
| `status` | Estado atual do processamento. |
| `estimatedCompletionTime` | Time to completion estimado para nova consulta, quando aplicável. |
| `progressPercentage` | Percentual de progresso calculado pelo worker do processor. |
| `messages[]` | Mensagens de domínio e operação. |
| `messages[].code` | Código sistêmico da mensagem. |
| `messages[].message` | Descrição humana da mensagem. |
| `messages[].severity` | `info`, `warning` ou `error`. |
| `_links` | Próximas ações disponíveis por HATEOAS. |

## Polling e redirect

- Enquanto o processamento estiver em andamento, `GET /v1/processing-jobs/{processingJobId}` retorna `200 OK` com `status`, `progressPercentage`, `estimatedCompletionTime`, `messages` e `_links`.
- Quando o processamento terminar com sucesso, `GET /v1/processing-jobs/{processingJobId}` retorna `303 See Other` com `Location: /v1/files/{fileId}`.
- Quando o processamento falhar, `GET /v1/processing-jobs/{processingJobId}` retorna `200 OK` com `status=failed` e detalhes em `messages`.
- `Retry-After` deve orientar o intervalo mínimo para nova consulta.

## Catálogo de endpoints (v1)

| Método | Endpoint | Objetivo |
|---|---|---|
| `POST` | `/v1/processing-jobs` | Cadastra um job e retorna URL assinada de upload. |
| `POST` | `/v1/processing-jobs/{processingJobId}/upload-completion` | Confirma o upload no S3 e enfileira o processamento. |
| `GET` | `/v1/processing-jobs` | Lista processamentos do usuário. |
| `GET` | `/v1/processing-jobs/{processingJobId}` | Consulta status, com `303` em sucesso. |
| `GET` | `/v1/files/{fileId}` | Retorna metadados do artefato final. |
| `GET` | `/v1/files/{fileId}/content` | Redireciona para download por URL assinada. |

## Exemplo HTTP

### 1. Criar o processamento

```bash
curl --request POST 'https://api.fiapx.com/v1/processing-jobs' \
  --header 'Authorization: Bearer <token>' \
  --header 'Content-Type: application/json' \
  --header 'Idempotency-Key: 8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e' \
  --header 'traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' \
  --data '{
    "inputFile": {
      "originalFileName": "video.mp4",
      "contentType": "video/mp4",
      "sizeBytes": 15434877
    },
    "description": "Vídeo de demonstração",
    "author": "Flávio Inácio"
  }'
```

### 2. Enviar o vídeo ao S3

```bash
curl --request PUT '<presignedUpload.url>' \
  --header 'Content-Type: video/mp4' \
  --upload-file './video.mp4'
```

### 3. Confirmar upload e enfileirar processamento

```bash
curl --request POST 'https://api.fiapx.com/v1/processing-jobs/8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e/upload-completion' \
  --header 'Authorization: Bearer <token>' \
  --header 'Content-Type: application/json' \
  --data '{
    "sizeBytes": 15434877
  }'
```

### 4. Consultar status

```bash
curl --request GET 'https://api.fiapx.com/v1/processing-jobs/8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e' \
  --header 'Authorization: Bearer <token>'
```

### 5. Baixar resultado

```bash
curl --location --request GET 'https://api.fiapx.com/v1/files/<fileId>/content' \
  --header 'Authorization: Bearer <token>'
```

## Segurança (AWS e local)

| Tema | Decisão |
|---|---|
| Autenticação da API | JWT/Bearer, Auth0. |
| SQS/S3/DynamoDB | Secrets Manager. |
| Local | Usar emissor JWT de desenvolvimento e LocalStack. |

## Performance, cache e compressão

- Upload direto no S3 evita trafegar bytes grandes pela API.
- Download por URL assinada S3 tira carga da API.
- Compressão HTTP (`br`, `gzip`) para `application/json` e `application/problem+json`.
- `Cache-Control: no-store` para status em andamento.
- `Retry-After` e `estimatedCompletionTime` reduzem polling agressivo.
- Rate limit por usuário.
- Idempotência com `Idempotency-Key`, `processingJobId` e `eventId` reduz duplicidade operacional.

## Mensageria

- Contratos detalhados em [`contracts/asyncapi.yaml`](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/asyncapi.yaml) em `fiapx-web`.
- Filas canônicas SQS:

| Fila | Papel |
|---|---|
| `video-processing-requested` | Recebe solicitações de processamento de vídeo. |
| `video-processing-completed` | Recebe eventos de conclusão para envio de e-mail. |
| `video-processing-requested-dlq` | Recebe mensagens após falhas repetidas de consumo da fila `video-processing-requested`. |

Garantias e regras:

- SQS é at-least-once; consumidores devem ser idempotentes.
- Os nomes das filas não carregam sufixo de versão; a versão do payload/evento fica no header `eventVersion`.
- Deduplicação lógica por `processingJobId` e `eventId`.
- O worker do processor atualiza progresso no DynamoDB durante a execução.
- KEDA escala workers do `fiapx-processor` a partir da fila de processamento; esse comportamento é operacional, não um campo do payload.

## Evoluções para v2

- Webhooks/callbacks de conclusão.
- Processamento em lote.
- Cancelamento cooperativo de jobs.
- Cache condicional com `ETag`, `If-None-Match` e `304 Not Modified`.

## Referências

- W3C Trace Context (Recommendation): https://www.w3.org/TR/trace-context/
- W3C Baggage: https://www.w3.org/TR/baggage/
- OpenTelemetry - Context propagation: https://opentelemetry.io/docs/concepts/context-propagation/
- OpenTelemetry Specification - Context: https://opentelemetry.io/docs/specs/otel/context/
- OpenTelemetry Specification - Propagators API: https://opentelemetry.io/docs/specs/otel/context/api-propagators/
- OpenAPI Specification: https://spec.openapis.org/oas/latest.html
- AsyncAPI Specification: https://www.asyncapi.com/docs/reference/specification/latest
- RFC 9110 (HTTP Semantics): https://www.rfc-editor.org/rfc/rfc9110
- RFC 9421 (HTTP Message Signatures): https://www.rfc-editor.org/rfc/rfc9421
- RFC 9457 (Problem Details for HTTP APIs): https://www.rfc-editor.org/rfc/rfc9457
