# Limites do sistema

Limites operacionais do FIAP X, validados pelo `fiapx-processor` antes da execução.

## Resumo

| Limite | Valor | Configuração no Chart |
|---|---|---|
| Duração máxima do vídeo | 10 minutos | `Limits.MaxVideoDurationSeconds` |
| Grau de paralelismo | 10 workers simultâneos | `Limits.MaxParallelJobs` |
| Tamanho máximo do arquivo | 500 MB | `Limits.MaxFileSizeBytes` |

Os três são configuráveis por ambiente: nenhum valor deve ser fixado em código.

## Duração máxima do vídeo

**Valor:** 10 minutos por vídeo.

O `fiapx-processor` extrai um frame por segundo (`ffmpeg -vf fps=1`), então a duração determina diretamente o
número de frames, o tamanho do ZIP e o tempo de vida do worker. Sem teto, um vídeo longo mantém um pod ocupado
indefinidamente e consome uma vaga de paralelismo que outros jobs estão esperando.

- **Onde configurar:** variável `MAX_VIDEO_DURATION_SECONDS`.
- **Comportamento esperado ao exceder:** o worker interrompe o processamento, grava `status=failed` com uma
  mensagem de código próprio, publica uma mensagem de falha em `video-processing-completed` e deleta a
  mensagem da fila.

## Grau de paralelismo

**Valor:** 10 workers simultâneos do `fiapx-processor`.

O KEDA cria um job por mensagem na fila (`queueLength: "1"`). O teto de workers simultâneos é o que protege o
cluster: cada worker baixa o vídeo, roda ffmpeg e monta o ZIP, então o consumo de CPU, memória e disco cresce
linearmente com o número de pods.

- **Onde configurar:** `spec.maxReplicaCount` no `ScaledJob`.
- **Comportamento esperado ao exceder:** nenhum erro. As mensagens excedentes permanecem na fila e são
  processadas conforme os workers terminam - é exatamente a propriedade que garante que nenhuma requisição se
  perca em pico de carga.

## Tamanho máximo do arquivo

**Valor:** 500 MB por vídeo.

O upload vai direto do cliente para o S3 por URL assinada, sem passar pela API. Por isso o limite precisa ser
aplicado ao iniciar o processamento.

- **Onde configurar:** Variável `MAX_FILE_SIZE_BYTES`.
- **Comportamento esperado ao exceder:** o worker interrompe o processamento, grava `status=failed` com uma
  mensagem de código próprio, publica uma mensagem de falha em `video-processing-completed` e deleta a
  mensagem da fila.

### Validações na API

> Ainda não implementado

- No `POST /v1/processing-jobs`, quando o `inputFile.sizeBytes` declarado ultrapassa o teto, a API responde
  `413 Payload Too Large` em `application/problem+json` e não gera a URL assinada.
- Na presigned URL, a própria policy do S3 deve recusar o objeto acima do limite, para que um cliente não
  contorne a validação declarando um tamanho menor.
- No `POST /v1/processing-jobs/{id}/upload-completion`, a API já compara o tamanho real no S3 com o
  declarado; a mesma verificação deve rejeitar o arquivo acima do teto.

## Limites já aplicados

Estes não fazem parte dos três requisitos acima, mas restringem o sistema hoje e valem registro.

| Limite | Valor | Onde |
|---|---|---|
| Formatos de vídeo aceitos | `video/mp4`, `video/mpeg`, `video/quicktime`, `video/x-msvideo`, `video/x-matroska`, `video/webm` | `CreateProcessingJobRequestValidator.cs` |
| `description` | 200 caracteres | `CreateProcessingJobRequestValidator.cs` |
| `author` | 120 caracteres | `CreateProcessingJobRequestValidator.cs` |
| `clientReference` | 64 caracteres | `CreateProcessingJobRequestValidator.cs` |
| `originalFileName` | 255 caracteres | `CreateProcessingJobRequestValidator.cs` |
| `checksum` | 128 caracteres | `CreateProcessingJobRequestValidator.cs` |
| Tentativas antes da DLQ | `maxReceiveCount = 3` | `fiapx-infra/messaging/queues.tf` |
| Página da listagem | `size` entre 1 e 100, default 20 | [`contracts/openapi.yaml`](https://github.com/13soat-fiapx/fiapx-web/blob/main/contracts/openapi.yaml) |

Os parâmetros operacionais das filas (visibilidade, retenção) estão em
[Arquitetura - Parâmetros operacionais](./architecture.md#parâmetros-operacionais).
