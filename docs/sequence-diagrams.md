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
16. Client segue o redirect e chama `GET /v1/files/{fileId}/content` para obter o redirect para a presigned URL de download do ZIP.

## Erro no Processamento

![Sequence diagram — erro no processamento](images/seq-error.svg)

Quando o `fiapx-processor` falha, a mensagem permanece na fila e se torna visível novamente após o `VisibilityTimeout` expirar. O SQS repete a entrega até atingir o `maxReceiveCount` configurado, momento em que move a mensagem para a DLQ. O `fiapx-error-processor` é um ScaledJob separado, disparado pelo KEDA ao detectar mensagens na DLQ.

1. `fiapx-processor` consome a mensagem da fila `video-processing-requested`.
2. O processamento falha.
3. O `VisibilityTimeout` expira sem que a mensagem seja deletada; o SQS a recoloca na fila.
4. Após `maxReceiveCount` tentativas falhadas, o SQS move a mensagem para a DLQ.
5. KEDA detecta mensagem na DLQ e cria um pod do `fiapx-error-processor`.
6. `fiapx-error-processor` consome a mensagem da DLQ.
7. `fiapx-error-processor` atualiza o registro no DynamoDB com `status=FAILED` e `errorMessage`.
8. `fiapx-error-processor` publica na fila `video-processing-completed` com o status de erro.
9. `fiapx-error-processor` deleta a mensagem da DLQ.

## Notifier

![Sequence diagram — notifier](images/seq-notifier.svg)

O `fiapx-notifier` processa mensagens tanto de sucesso quanto de erro. O campo `status` da mensagem determina o conteúdo do e-mail enviado ao usuário. A fila consumida é a `video-processing-completed`, publicada tanto pelo `fiapx-processor` (sucesso) quanto pelo `fiapx-error-processor` (erro).

1. KEDA detecta mensagem na fila `video-processing-completed` e cria um pod do `fiapx-notifier`.
2. `fiapx-notifier` consome a mensagem da fila.
3. `fiapx-notifier` envia o e-mail ao usuário via SMTP.
4. `fiapx-notifier` deleta a mensagem da fila.
