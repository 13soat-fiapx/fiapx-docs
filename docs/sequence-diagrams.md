# Diagramas de sequência

Cobre os fluxos principais do sistema FIAP X.

## Upload de Vídeo

![Sequence diagram — upload de vídeo](images/seq-upload.svg)

O fluxo de upload é assíncrono e usa upload direto no S3 via presigned URL: o client faz o upload sem trafegar bytes pela API. O processamento do vídeo ocorre em background e o resultado fica disponível via polling.

1. Client envia `POST /v1/processing-jobs` com JSON de metadados (`inputFile`, `description`, `author`) e o JWT no header.
2. API Gateway valida o JWT via JWKS (Auth0) e encaminha a requisição com o claim `sub` para o `fiapx-api`. Retorna `401` se o token for inválido.
3. `fiapx-api` cria o registro no DynamoDB com `status=upload_pending` e retorna `201 Created` com `Location`, `processingJobId` e `upload.url` (presigned URL do S3) ao client.
4. Client faz `PUT` diretamente na presigned URL do S3 com os bytes do vídeo.
5. Client envia `POST /v1/processing-jobs/{processingJobId}/upload-completion` confirmando o upload.
6. `fiapx-api` valida o arquivo no S3, atualiza o status para `queued` no DynamoDB e publica mensagem na fila `video-processing-requested` com `processingJobId`, `userId` e `inputFile`.
7. `fiapx-api` retorna `202 Accepted` com `Location` e `Retry-After` ao client.
8. KEDA detecta mensagem na fila e cria um pod do `fiapx-processor`.
9. `fiapx-processor` consome a mensagem da fila e estende o `VisibilityTimeout` periodicamente enquanto processa.
10. `fiapx-processor` atualiza o status para `processing` no DynamoDB.
11. `fiapx-processor` baixa o vídeo fonte do S3.
12. `fiapx-processor` extrai os frames e comprime em ZIP.
13. `fiapx-processor` faz upload do ZIP para o S3.
14. `fiapx-processor` atualiza o registro com `status=succeeded` e `outputPrefix`/`resultFile`, publica na fila `video-processing-completed` e deleta a mensagem da fila de processamento.
15. Client faz polling em `GET /v1/processing-jobs/{processingJobId}` e recebe `200` com status atual. Quando o processamento conclui, recebe `303 See Other` com `Location: /v1/files/{fileId}`.
16. Client segue o redirect e chama `GET /v1/files/{fileId}/content`, que retorna `200 OK` com o JSON `{ url, expiresAt }` contendo a presigned URL de download do ZIP.

## Erro no Processamento

![Sequence diagram — erro no processamento](images/seq-error.svg)

O `fiapx-processor` trata a falha dentro do próprio worker. Quando o processamento de um vídeo falha, o worker captura o erro, marca o job como `failed`, dispara a notificação e remove a mensagem da fila. **A mensagem não chega à DLQ.**

1. `fiapx-processor` consome a mensagem da fila `video-processing-requested`.
2. O processamento falha (ffmpeg, S3, DynamoDB, etc.).
3. O worker grava `status=failed` e `errorMessage` no DynamoDB.
4. O worker publica `VideoProcessingCompleted` com `status=failed` na fila `video-processing-completed`.
5. O worker deleta a mensagem da fila de processamento.
6. `fiapx-notifier` consome o evento e envia o e-mail informando a falha.

### Falhas irrecuperáveis

A DLQ existe para o que escapa do fluxo acima: situações em que o worker não chega a executar o tratamento de erro.

- O pod é encerrado antes do `catch` — OOM, eviction do nó, `SIGKILL`.
- O corpo da mensagem é inválido e falha na desserialização.
- O job concluiu com sucesso, mas a publicação do evento de conclusão falhou. Nesse caso o worker relança o erro **sem** deletar a mensagem, de propósito, para não perder o evento.

Nesses casos, a mensagem não é deletada, o `VisibilityTimeout` expira e o SQS a recoloca na fila.
Após 3 entregas (`maxReceiveCount`), o SQS move a mensagem para `video-processing-requested-dlq`.

Não há ScaledJob consumindo a DLQ. Uma mensagem ali representa um defeito que a retentativa não resolve, especialmente em casos de problema na execução do pod ou falha de desserialização.

A decisão sobre o que fazer (corrigir o código, reprocessar manualmente, descartar) depende de análise humana.
A mensagem permanece na DLQ por 14 dias.

## Notifier

![Sequence diagram — notifier](images/seq-notifier.svg)

O `fiapx-notifier` processa mensagens tanto de sucesso quanto de erro. O campo `status` da mensagem determina o conteúdo do e-mail enviado ao usuário. A fila consumida é a `video-processing-completed`, publicada pelo `fiapx-processor` nos dois desfechos.

1. KEDA detecta mensagem na fila `video-processing-completed` e cria um pod do `fiapx-notifier`.
2. `fiapx-notifier` consome a mensagem da fila.
3. `fiapx-notifier` envia o e-mail ao usuário via SMTP.
4. `fiapx-notifier` deleta a mensagem da fila.
