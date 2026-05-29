# Arquitetura

Visão geral dos componentes do sistema FIAP X e como eles se comunicam.

![Diagrama de arquitetura](./images/architecture.svg)

O sistema é composto por uma API HTTP, um worker de processamento e os recursos de infraestrutura que os suportam.
O fluxo principal começa no envio de um vídeo pelo cliente e termina com o arquivo `.zip` de frames disponível para
download, com notificação por e-mail ao término do processamento.

## Autenticação

A autenticação é gerenciada pelo [Auth0](https://auth0.com). Todas as rotas da API, com exceção do login, exigem um
JWT válido no cabeçalho `Authorization: Bearer <token>`.

Consulte [Autenticação e autorização](./auth.md) para detalhes do fluxo e configuração.

## API

A API é responsável por receber requisições dos clientes, validar o token JWT e publicar mensagens na fila SQS.
Ela também expõe os endpoints de listagem de status e download do resultado.

Nenhum processamento de vídeo ocorre na API. Após publicar a mensagem na fila, a requisição retorna imediatamente
ao cliente.

## Mensageria

O desacoplamento entre a API e o processamento é feito via **Amazon SQS**. A API publica uma mensagem por vídeo
enviado. O worker consome essas mensagens de forma assíncrona.

Essa abordagem garante que nenhuma requisição seja perdida em picos de carga: mensagens aguardam na fila até que
um worker esteja disponível para processá-las.

Consulte [Mensageria](./messaging.md) para a lista de filas e contratos de mensagem.

## Worker de processamento

O worker é um serviço .NET executado como job no Kubernetes, provisionado pelo **KEDA ScaledJob** com base no
número de mensagens na fila SQS. Cada instância processa um único vídeo e encerra.

O worker realiza as seguintes etapas:

1. Consome uma mensagem da fila SQS e estende a visibilidade periodicamente durante o processamento.
2. Extrai os frames do vídeo.
3. Compacta os frames em um arquivo `.zip`.
4. Persiste o resultado no S3.
5. Atualiza o status do processamento no banco de dados.
6. Atualiza o status do processamento e envia uma notificação por e-mail ao usuário.

## Armazenamento

| Recurso | Uso |
|---------|-----|
| DynamoDB | Persistência de usuários, vídeos enviados e status de processamento |
| Amazon S3 | Armazenamento dos vídeos enviados e dos arquivos `.zip` gerados |

## Escalabilidade

O KEDA monitora o tamanho da fila SQS e provisiona novos workers automaticamente conforme a demanda. O número
máximo de workers simultâneos é configurável e está documentado em [Limites do sistema](./limits.md).

## Notificações

O worker envia uma notificação por e-mail ao usuário ao fim de cada processamento, tanto em caso de sucesso quanto
de falha. O envio de e-mail é gerenciado pelo **Mailpit** em ambiente local e por um serviço SMTP configurável em
produção.

Consulte [Notificações](./notifications.md) para detalhes de configuração.

## Infraestrutura

O sistema roda em **Amazon EKS**, provisionado via Terraform. Os principais recursos gerenciados são:

- Cluster EKS
- Filas SQS
- DynamoDB
- Buckets S3
- Secrets Manager (credenciais e configurações sensíveis)

O provisionamento e as instruções de configuração do ambiente estão no
[repositório de infraestrutura](https://github.com/13soat-fiapx/fiapx-infra).
