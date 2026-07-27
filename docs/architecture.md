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
12. API libera o download por `GET /v1/files/{fileId}/content`, que retorna `200 OK` com o JSON `{ url, expiresAt }` contendo a URL assinada do S3.

## Mensageria

O desacoplamento entre a API e o processamento é feito via **Amazon SQS**.

| Fila | Produtor | Consumidor | Evento |
|---|---|---|---|
| `video-processing-requested` | `fiapx-api` | `fiapx-processor` | `VideoProcessingRequested` |
| `video-processing-completed` | `fiapx-processor` | `fiapx-notifier` | `VideoProcessingCompleted` |
| `video-processing-requested-dlq` | SQS | Análise manual | Falhas irrecuperáveis de processamento |
| `video-processing-completed-dlq` | SQS | Análise manual | Falhas irrecuperáveis de notificação |

Essa abordagem garante que nenhuma requisição seja perdida em picos de carga: mensagens aguardam na fila até que
um worker do processor esteja disponível para processá-las.

Os nomes acima são os nomes lógicos. Em cada ambiente as filas recebem o prefixo do projeto:
`fiapx-{env}-video-processing-requested`. Toda fila tem uma DLQ criada automaticamente pelo
`for_each` em `fiapx-infra/messaging/queues.tf`.

### Parâmetros operacionais

| Parâmetro | Valor | Onde |
|---|---|---|
| `maxReceiveCount` | `3` | `fiapx-infra/messaging/queues.tf` - tentativas antes de mover para a DLQ |
| `visibilityTimeout` da fila | `30s` | `fiapx-infra/messaging/queues.tf` |
| Extensão de visibilidade pelo worker | `30s`, renovada durante o processamento | `fiapx-processor/src/worker.ts` |
| Retenção da fila principal | `4 dias` (345600s) | `fiapx-infra/messaging/queues.tf` |
| Retenção da DLQ | `14 dias` (1209600s) | `fiapx-infra/messaging/queues.tf` |
| `delaySeconds` | `0` | `fiapx-infra/messaging/queues.tf` |

O `visibilityTimeout` da fila é curto de propósito: o worker o estende periodicamente enquanto processa, então
uma falha abrupta do pod devolve a mensagem à fila em 30 segundos em vez de bloqueá-la por todo o tempo máximo
de processamento.

### Tratamento de erro

A falha de processamento é tratada **dentro do próprio worker**: ele captura o erro, grava `status=failed` e
`errorMessage` no DynamoDB, publica `VideoProcessingCompleted` com o status de falha e deleta a mensagem. O
usuário é notificado pelo mesmo caminho do sucesso. Nesse fluxo a mensagem nunca chega à DLQ.

A DLQ recebe apenas o que escapa desse tratamento - pod encerrado antes do `catch`, corpo de mensagem inválido,
ou falha ao publicar o evento de conclusão de um job que já havia terminado. Após 3 entregas, o SQS move a
mensagem para `video-processing-requested-dlq`, onde ela fica retida por 14 dias.

**Não há consumidor automático da DLQ, por decisão de projeto:** Mensagens ali podem indicar problemas internos, como mensagens mal-formatadas ou problemas de deploy. Não fazem parte de um fluxo tratável automaticamente.

## Contratos de API e eventos

Os contratos canônicos (Contract First) para API REST e mensageria estão descritos em
[Contract First](./contracts/contract.md), com os arquivos formais versionados no `fiapx-web`:

- [OpenAPI](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/openapi.yaml)
- [AsyncAPI](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/asyncapi.yaml)

## Processador de vídeo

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
| DynamoDB | Persistência de processing jobs, progresso e metadados de arquivos. |
| Amazon S3 | Armazenamento dos vídeos enviados, frames extraídos e ZIPs gerados. |

O bucket é criado em `fiapx-infra/storage/artifacts.tf` com o nome
`fiapx-{env}-artifacts-{accountId}`. Os prefixos internos são `videos/{processingJobId}/` para o vídeo original
e `frames/{processingJobId}/` para os frames e o ZIP final.

### DynamoDB

A definição das tabelas está na camada `database` do repositório de infraestrutura -
veja [`database/README.md`](https://github.com/13soat-fiapx/fiapx-infra/blob/main/database/README.md) e
[`database/table-videos.tf`](https://github.com/13soat-fiapx/fiapx-infra/blob/main/database/table-videos.tf).
Não há script SQL nem migrations: a tabela é criada pelo Terraform junto com o restante da infraestrutura.

| Item | Valor | Observações |
| --- | --- | --- |
| Nome da tabela | `fiapx-{env}-videos-db` | Padrão `fiapx-ENV-NOME-db` |
| Chave de partição | `id` (string) | É o `processingJobId` da API |
| GSI `userId-index` | Partição `userId` | Lista os jobs de um usuário em `GET /v1/processing-jobs` |
| GSI `resultFileId-index` | Partição `resultFileId` | Resolve `GET /v1/files/{fileId}` sem varrer a tabela |
| Billing | `PAY_PER_REQUEST` | Precificado on-demand |
| TTL | Atributo `expireAt` | Permite exclusão automática (não utilizado) |
| Point-in-time recovery | Somente em `prod` | |
| Criptografia em repouso | Habilitada | |

#### Por que NoSQL

A escolha por DynamoDB, e não por um banco relacional, segue o formato da carga de trabalho:

- **Paralelismo sem contenção.** Dezenas de workers escrevem progresso simultaneamente, cada um em um item
  distinto identificado pelo próprio `processingJobId`. Não há transação entre jobs, nem lock, nem pool de
  conexões para dimensionar - a escrita é sempre por chave primária. Um banco relacional exigiria cuidado com
  limite de conexões justamente no momento em que o KEDA escala os workers.
- **Estrutura flexível.** O item de um job carrega campos que só existem em parte do ciclo de vida
  (`outputPrefix`, `resultFile`, `errorMessage`, `messages[]` de tamanho variável). Documentos aninhados
  absorvem isso sem tabelas auxiliares nem colunas nulas.
- **Menor complexidade operacional.** Sem DDL, sem migrations, sem versionamento de schema: a tabela nasce do
  Terraform. Um campo novo no payload não exige alterar o banco, o que encurta o ciclo de mudança de contrato.
- **Modelo de acesso conhecido e restrito.** São três consultas: por `id`, por `userId` e por `resultFileId`.
  As duas últimas são exatamente os dois GSIs. Não há consulta analítica nem join, que é onde o modelo
  relacional compensaria.
- **Custo alinhado ao uso.** Em `PAY_PER_REQUEST` não há instância ociosa entre picos de processamento.

## Escalabilidade

O KEDA monitora o tamanho da fila SQS e provisiona novos workers do `fiapx-processor` automaticamente conforme a demanda,
criando um job por mensagem. O teto de workers simultâneos e os demais limites operacionais estão em
[Limites do sistema](./limits.md) - onde também está registrado que esse teto ainda não é aplicado.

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
