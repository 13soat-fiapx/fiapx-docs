# Diagramas de sequência

Cobre os fluxos principais do sistema FIAP X.

## Upload de Vídeo

![Sequence diagram — upload de vídeo](images/seq-upload.svg)

O fluxo de upload é assíncrono: o client recebe a confirmação imediatamente após o envio, enquanto o processamento do vídeo ocorre em background. O resultado fica disponível via polling.

1. Client envia `POST /videos` com o arquivo e o JWT no header.
2. API Gateway valida o JWT via JWKS (Auth0) e encaminha a requisição com o claim `sub` para o `fiapx-api`. Retorna `401` se o token for inválido.
3. `fiapx-api` cria o registro no DynamoDB com `status=PENDING`.
4. `fiapx-api` faz upload do vídeo fonte para o S3.
5. `fiapx-api` publica mensagem na fila `video-processing-requested` com `videoId`, `userId` e `s3Key`.
6. `fiapx-api` retorna `202 Accepted` com o `videoId` ao client.
7. KEDA detecta mensagem na fila e cria um pod do `fiapx-processor`.
8. `fiapx-processor` consome a mensagem da fila e estende o `VisibilityTimeout` periodicamente enquanto processa.
9. `fiapx-processor` atualiza o status para `PROCESSING` no DynamoDB.
10. `fiapx-processor` baixa o vídeo fonte do S3.
11. `fiapx-processor` extrai os frames e comprime em ZIP.
12. `fiapx-processor` faz upload do ZIP para o S3.
13. `fiapx-processor` atualiza o registro com `status=COMPLETED` e `outputKey` e deleta a mensagem da fila.
14. Client faz polling em `GET /videos/{id}` e recebe `200` com o status atual e a presigned URL para download quando o processamento estiver concluído.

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
