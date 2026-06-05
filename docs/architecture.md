# Arquitetura

Visão geral dos componentes do sistema FIAP X e como eles se comunicam.

![Diagrama de arquitetura](./images/architecture.svg)

O sistema é composto por uma API HTTP (`fiapx-api`), um serviço de processamento assíncrono (`fiapx-processor`), um notifier (`fiapx-notifier`) e os recursos de infraestrutura que os suportam.
O fluxo principal começa no envio de um vídeo pelo cliente , segue com upload direto no S3 e termina com o arquivo `.zip` de frames disponível para download, com notificação por e-mail ao término do processamento.
## Autenticação

A autenticação é gerenciada pelo [Auth0](https://auth0.com). Todas as rotas da API, com exceção do login, exigem um
JWT válido no cabeçalho `Authorization: Bearer <token>`.

Consulte [Autenticação e autorização](./auth.md) para detalhes do fluxo e configuração.

## API

A API é responsável por receber requisições dos clientes, validar o token JWT, cadastrar processing jobs, gerar URLs assinadas para upload direto no S3, confirmar uploads concluídos, publicar mensagens na fila SQS e expor endpoints de status e download.

Nenhum processamento de vídeo ocorre na API. Depois que o cliente confirma o upload no S3, a API publica a mensagem de processamento e retorna imediatamente ao cliente.

## Fluxo principal

1. Usuário cadastra o vídeo na API com `POST /v1/processing-jobs`.
2. API cria o job em DynamoDB com `status=upload_pending` e retorna uma URL assinada de upload.
3. Usuário envia o vídeo diretamente ao bucket S3, no prefixo `videos/{processingJobId}/`.
4. Usuário confirma o upload em `POST /v1/processing-jobs/{processingJobId}/upload-completion`.
5. API publica `VideoProcessingRequested` na fila `video-processing-requested`, contendo a key S3 do vídeo.
6. KEDA escala um worker do `fiapx-processor` para consumir a mensagem da fila.
7. O worker do processor separa os frames do vídeo e grava em `frames/{processingJobId}/` no S3.
8. O worker do processor atualiza progresso e status no DynamoDB.
9. O worker do processor monta `frames/{processingJobId}/frames.zip` no S3.
10. O worker do processor publica `VideoProcessingCompleted` na fila `video-processing-completed`.
11. Notifier envia e-mail informando que os frames estão prontos ou que houve falha.
12. API libera o download por `GET /v1/files/{fileId}/content`, redirecionando para URL assinada do S3.

## Mensageria

O desacoplamento entre a API e o processamento é feito via **Amazon SQS**.

| Fila | Produtor | Consumidor | Evento |
|---|---|---|---|
| `video-processing-requested` | `fiapx-api` | `fiapx-processor` | `VideoProcessingRequested` |
| `video-processing-completed` | `fiapx-processor` | `fiapx-notifier` | `VideoProcessingCompleted` |
| `video-processing-requested-dlq` | SQS | Operação de suporte | Mensagens com falha repetida |

Essa abordagem garante que nenhuma requisição seja perdida em picos de carga: mensagens aguardam na fila até que
um worker do processor esteja disponível para processá-las.

## Contratos de API e eventos

Os contratos canônicos (Contract First) para API REST e mensageria estão em [Contract First](./contracts/guides/contract.md), com os arquivos formais em:

- [OpenAPI](./contracts/specs/openapi.yaml)
- [AsyncAPI](./contracts/specs/asyncapi.yaml)

## Processor de vídeo

O `fiapx-processor` é o serviço de domínio responsável por processar vídeos. Operacionalmente, ele roda como workers em jobs do Kubernetes, provisionados pelo **KEDA ScaledJob** com base no número de mensagens na fila SQS. Cada worker processa um único vídeo e encerra.

Cada worker do processor realiza as seguintes etapas:

1. Consome uma mensagem da fila SQS e estende a visibilidade periodicamente durante o processamento.
2. Lê o vídeo original no S3 em `videos/{processingJobId}/`.
3. Extrai os frames do vídeo.
4. Grava os frames no S3 em `frames/{processingJobId}/`.
5. Atualiza progresso e status no DynamoDB.
6. Compacta os frames em `frames/{processingJobId}/frames.zip`.
7. Publica o evento de conclusão na fila de notificação.

## Armazenamento

| Recurso | Uso |
|---|---|
| DynamoDB | Persistência de usuários, processing jobs, progresso e metadados de arquivos. |
| Amazon S3 | Armazenamento dos vídeos enviados, frames extraídos e ZIPs gerados. |

## Escalabilidade

O KEDA monitora o tamanho da fila SQS e provisiona novos workers do `fiapx-processor` automaticamente conforme a demanda. O número
máximo de workers simultâneos é configurável e está documentado em [Limites do sistema](./limits.md).

## Notificações

O worker do notifier consome `VideoProcessingCompleted` e envia uma notificação por e-mail ao usuário ao fim de cada processamento, tanto em caso de sucesso quanto de falha. O envio de e-mail é gerenciado pelo **Mailpit** em ambiente local e por um serviço SMTP configurável em
produção.

## Infraestrutura

O sistema roda em **Amazon EKS**, provisionado via Terraform. Os principais recursos gerenciados são:

- Cluster Kubernetes com KEDA.
- Filas SQS.
- DynamoDB.
- Buckets S3.
- Secrets Manager (credenciais e configurações sensíveis)

O provisionamento e as instruções de configuração do ambiente estão no
[repositório de infraestrutura](https://github.com/13soat-fiapx/fiapx-infra).
