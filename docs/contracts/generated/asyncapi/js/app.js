
    const schema = {
  "asyncapi": "3.1.0",
  "id": "urn:fiapx:messaging:v1",
  "info": {
    "title": "FIAP X - Event Contracts",
    "version": "1.0.0",
    "contact": {
      "name": "FIAP X Team"
    },
    "license": {
      "name": "Academic Use"
    },
    "description": "Contratos de mensageria para o fluxo assíncrono de processamento de vídeo do FIAP X.\n\nObjetivos principais:\n- Desacoplar API, workers do processor e notifier.\n- Propagar W3C Trace Context com OpenTelemetry.\n- Suportar consumidores idempotentes para a entrega at-least-once do SQS.\n- Manter credenciais do AWS Student/Lab fora do contrato de mensagem da aplicação.\n"
  },
  "defaultContentType": "application/json",
  "servers": {
    "awsStudent": {
      "host": "sqs.{region}.amazonaws.com",
      "pathname": "/{accountId}",
      "protocol": "sqs",
      "title": "Amazon SQS - AWS Student",
      "summary": "Broker Amazon SQS disponível na conta AWS Student/Lab.",
      "description": "Broker Amazon SQS usado pelo ambiente implantado.\nA autenticação é fornecida pela configuração de execução do AWS Student/Lab e não faz parte deste contrato de eventos.\n",
      "variables": {
        "region": {
          "default": "us-east-1"
        },
        "accountId": {
          "default": "123456789012"
        }
      }
    },
    "local": {
      "host": "localhost:4566",
      "protocol": "sqs",
      "title": "Local SQS-compatible broker",
      "summary": "LocalStack ou outro broker compatível com SQS para desenvolvimento local.",
      "description": "Ambiente local para testes de contrato e desenvolvimento."
    }
  },
  "channels": {
    "videoProcessingRequestedQueue": {
      "address": "video-processing-requested",
      "title": "Video processing requested queue",
      "summary": "Fila para solicitações de processamento de vídeo.",
      "description": "Produtor: fiapx-api.\nConsumidor: workers do fiapx-processor.\n",
      "servers": [
        "$ref:$.servers.awsStudent",
        "$ref:$.servers.local"
      ],
      "messages": {
        "videoProcessingRequested": {
          "name": "VideoProcessingRequested",
          "title": "Solicitação de processamento de vídeo",
          "summary": "Evento emitido pela API depois de confirmar o upload no S3.",
          "contentType": "application/json",
          "headers": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "eventId",
              "eventType",
              "eventVersion",
              "traceparent",
              "occurredAt",
              "source"
            ],
            "properties": {
              "eventId": {
                "type": "string",
                "format": "uuid",
                "description": "Identificador único do evento, usado para idempotência.",
                "x-parser-schema-id": "<anonymous-schema-1>"
              },
              "eventType": {
                "type": "string",
                "description": "Tipo canônico do evento.",
                "x-parser-schema-id": "<anonymous-schema-2>"
              },
              "eventVersion": {
                "type": "string",
                "description": "Versão do payload/evento usada pelo consumidor antes da desserialização.",
                "examples": [
                  "1.0"
                ],
                "x-parser-schema-id": "<anonymous-schema-3>"
              },
              "traceparent": {
                "type": "string",
                "description": "Header W3C Trace Context propagado a partir da requisição HTTP original.",
                "x-parser-schema-id": "<anonymous-schema-4>"
              },
              "tracestate": {
                "type": "string",
                "description": "Estado opcional de vendor do W3C Trace Context.",
                "x-parser-schema-id": "<anonymous-schema-5>"
              },
              "baggage": {
                "type": "string",
                "description": "Contexto opcional do W3C Baggage.",
                "x-parser-schema-id": "<anonymous-schema-6>"
              },
              "occurredAt": {
                "type": "string",
                "format": "date-time",
                "description": "Timestamp em que o evento ocorreu.",
                "x-parser-schema-id": "<anonymous-schema-7>"
              },
              "source": {
                "type": "string",
                "description": "Serviço produtor do evento.",
                "examples": [
                  "fiapx-api",
                  "fiapx-processor"
                ],
                "x-parser-schema-id": "<anonymous-schema-8>"
              }
            },
            "x-parser-schema-id": "EventHeaders"
          },
          "payload": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "processingJobId",
              "userId",
              "inputFile",
              "outputPrefix"
            ],
            "properties": {
              "processingJobId": {
                "type": "string",
                "format": "uuid",
                "x-parser-schema-id": "<anonymous-schema-9>"
              },
              "userId": {
                "type": "string",
                "description": "Subject extraído do JWT.",
                "x-parser-schema-id": "<anonymous-schema-10>"
              },
              "description": {
                "type": "string",
                "x-parser-schema-id": "<anonymous-schema-11>"
              },
              "author": {
                "type": "string",
                "x-parser-schema-id": "<anonymous-schema-12>"
              },
              "clientReference": {
                "type": "string",
                "x-parser-schema-id": "<anonymous-schema-13>"
              },
              "inputFile": {
                "type": "object",
                "additionalProperties": false,
                "required": [
                  "bucket",
                  "key",
                  "originalFileName",
                  "contentType",
                  "sizeBytes"
                ],
                "properties": {
                  "bucket": {
                    "type": "string",
                    "x-parser-schema-id": "<anonymous-schema-14>"
                  },
                  "key": {
                    "type": "string",
                    "x-parser-schema-id": "<anonymous-schema-15>"
                  },
                  "region": {
                    "type": "string",
                    "default": "us-east-1",
                    "x-parser-schema-id": "<anonymous-schema-16>"
                  },
                  "originalFileName": {
                    "type": "string",
                    "x-parser-schema-id": "<anonymous-schema-17>"
                  },
                  "contentType": {
                    "type": "string",
                    "x-parser-schema-id": "<anonymous-schema-18>"
                  },
                  "sizeBytes": {
                    "type": "integer",
                    "minimum": 0,
                    "x-parser-schema-id": "<anonymous-schema-19>"
                  },
                  "checksum": {
                    "type": "string",
                    "x-parser-schema-id": "<anonymous-schema-20>"
                  }
                },
                "x-parser-schema-id": "InputFileRef"
              },
              "outputPrefix": {
                "type": "string",
                "description": "Prefixo S3 onde o worker do processor deve gravar frames e ZIP final.",
                "examples": [
                  "frames/8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e/"
                ],
                "x-parser-schema-id": "<anonymous-schema-21>"
              },
              "requestedAt": {
                "type": "string",
                "format": "date-time",
                "x-parser-schema-id": "<anonymous-schema-22>"
              }
            },
            "x-parser-schema-id": "VideoProcessingRequestedPayload"
          },
          "correlationId": {
            "description": "O header `traceparent` carrega o identificador de rastreamento distribuído.",
            "location": "$message.header#/traceparent"
          },
          "examples": [
            {
              "name": "VideoProcessingRequestedExample",
              "headers": {
                "eventId": "01972ac2-949f-7c22-b40d-23f8fef30e9b",
                "eventType": "video.processing.requested",
                "eventVersion": "1.0",
                "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
                "occurredAt": "2026-05-29T21:00:00Z",
                "source": "fiapx-api"
              },
              "payload": {
                "processingJobId": "8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e",
                "userId": "auth0|abc123",
                "description": "Demo video",
                "author": "Fulano de Tal",
                "clientReference": "ticket-1234",
                "inputFile": {
                  "bucket": "fiapx-media",
                  "key": "videos/8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e/original.mp4",
                  "region": "us-east-1",
                  "originalFileName": "video.mp4",
                  "contentType": "video/mp4",
                  "sizeBytes": 15434877
                },
                "outputPrefix": "frames/8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e/",
                "requestedAt": "2026-05-29T21:00:00Z"
              }
            }
          ],
          "x-parser-unique-object-id": "videoProcessingRequested"
        }
      },
      "x-parser-unique-object-id": "videoProcessingRequestedQueue"
    },
    "videoProcessingCompletedQueue": {
      "address": "video-processing-completed",
      "title": "Video processing completed queue",
      "summary": "Fila para eventos de conclusão do processamento.",
      "description": "Produtor: fiapx-processor.\nConsumidor: fiapx-notifier.\n",
      "servers": [
        "$ref:$.servers.awsStudent",
        "$ref:$.servers.local"
      ],
      "messages": {
        "videoProcessingCompleted": {
          "name": "VideoProcessingCompleted",
          "title": "Processamento de vídeo concluído",
          "summary": "Evento emitido pelo worker do processor quando o processamento termina com sucesso ou falha.",
          "contentType": "application/json",
          "headers": "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested.headers",
          "payload": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "processingJobId",
              "user",
              "status",
              "messages",
              "completedAt"
            ],
            "properties": {
              "processingJobId": {
                "type": "string",
                "format": "uuid",
                "x-parser-schema-id": "<anonymous-schema-23>"
              },
              "user": {
                "type": "object",
                "additionalProperties": false,
                "required": [
                  "id",
                  "name",
                  "email"
                ],
                "properties": {
                  "id": {
                    "type": "string",
                    "description": "Subject do usuário autenticado, propagado do processing job original.",
                    "examples": [
                      "auth0|abc123"
                    ],
                    "x-parser-schema-id": "<anonymous-schema-24>"
                  },
                  "name": {
                    "type": "string",
                    "description": "Nome do usuário para composição da notificação.",
                    "examples": [
                      "Fulano de Tal"
                    ],
                    "x-parser-schema-id": "<anonymous-schema-25>"
                  },
                  "email": {
                    "type": "string",
                    "format": "email",
                    "description": "E-mail do usuário destinatário da notificação.",
                    "examples": [
                      "fulano@example.com"
                    ],
                    "x-parser-schema-id": "<anonymous-schema-26>"
                  }
                },
                "x-parser-schema-id": "UserNotificationTarget"
              },
              "status": {
                "type": "string",
                "enum": [
                  "succeeded",
                  "failed"
                ],
                "x-parser-schema-id": "ProcessingTerminalStatus"
              },
              "estimatedCompletionTime": {
                "type": "string",
                "format": "date-time",
                "description": "Última estimativa de conclusão calculada antes do término do processamento.",
                "x-parser-schema-id": "<anonymous-schema-27>"
              },
              "messages": {
                "type": "array",
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "code",
                    "message",
                    "severity"
                  ],
                  "properties": {
                    "code": {
                      "type": "string",
                      "description": "Identificador sistêmico da mensagem.",
                      "examples": [
                        "PROC-0007"
                      ],
                      "x-parser-schema-id": "<anonymous-schema-29>"
                    },
                    "message": {
                      "type": "string",
                      "examples": [
                        "ZIP gerado com sucesso."
                      ],
                      "x-parser-schema-id": "<anonymous-schema-30>"
                    },
                    "severity": {
                      "type": "string",
                      "enum": [
                        "info",
                        "warning",
                        "error"
                      ],
                      "x-parser-schema-id": "MessageSeverity"
                    }
                  },
                  "x-parser-schema-id": "ProcessingMessage"
                },
                "x-parser-schema-id": "<anonymous-schema-28>"
              },
              "result": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "zipFile": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": [
                      "bucket",
                      "key"
                    ],
                    "properties": {
                      "bucket": {
                        "type": "string",
                        "x-parser-schema-id": "<anonymous-schema-32>"
                      },
                      "key": {
                        "type": "string",
                        "x-parser-schema-id": "<anonymous-schema-33>"
                      },
                      "region": {
                        "type": "string",
                        "default": "us-east-1",
                        "x-parser-schema-id": "<anonymous-schema-34>"
                      }
                    },
                    "x-parser-schema-id": "S3ObjectRef"
                  },
                  "sizeBytes": {
                    "type": "integer",
                    "minimum": 0,
                    "x-parser-schema-id": "<anonymous-schema-35>"
                  },
                  "checksum": {
                    "type": "string",
                    "x-parser-schema-id": "<anonymous-schema-36>"
                  }
                },
                "x-parser-schema-id": "<anonymous-schema-31>"
              },
              "completedAt": {
                "type": "string",
                "format": "date-time",
                "x-parser-schema-id": "<anonymous-schema-37>"
              }
            },
            "x-parser-schema-id": "VideoProcessingCompletedPayload"
          },
          "correlationId": {
            "description": "O header `traceparent` carrega o identificador de rastreamento distribuído.",
            "location": "$message.header#/traceparent"
          },
          "examples": [
            {
              "name": "VideoProcessingCompletedExample",
              "headers": {
                "eventId": "01972ac2-af6d-7fd3-8ec4-71f9102d8901",
                "eventType": "video.processing.completed",
                "eventVersion": "1.0",
                "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-519aa4f8279bde01-01",
                "occurredAt": "2026-05-29T21:03:22Z",
                "source": "fiapx-processor"
              },
              "payload": {
                "processingJobId": "8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e",
                "user": {
                  "id": "auth0|abc123",
                  "name": "Fulano de Tal",
                  "email": "fulano@example.com"
                },
                "status": "succeeded",
                "messages": [
                  {
                    "code": "PROC-1000",
                    "message": "Processamento concluído com sucesso.",
                    "severity": "info"
                  }
                ],
                "result": {
                  "zipFile": {
                    "bucket": "fiapx-media",
                    "key": "frames/8f160f70-b26b-4eb2-8ff9-c69b4f8d2e0e/frames.zip",
                    "region": "us-east-1"
                  },
                  "sizeBytes": 43888312,
                  "checksum": "0f9c2f5e5085f9c1d24a5149f8089a7ab8be4a29173c9e5a87525737f27a4f87"
                },
                "completedAt": "2026-05-29T21:03:20Z"
              }
            }
          ],
          "x-parser-unique-object-id": "videoProcessingCompleted"
        }
      },
      "x-parser-unique-object-id": "videoProcessingCompletedQueue"
    },
    "videoProcessingRequestedDlq": {
      "address": "video-processing-requested-dlq",
      "title": "Video processing requested DLQ",
      "summary": "DLQ para falhas de consumo de solicitações de processamento.",
      "description": "Fila usada após o esgotamento do número máximo de recebimentos.",
      "servers": [
        "$ref:$.servers.awsStudent",
        "$ref:$.servers.local"
      ],
      "messages": {
        "videoProcessingRequested": "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested"
      },
      "x-parser-unique-object-id": "videoProcessingRequestedDlq"
    }
  },
  "operations": {
    "publishVideoProcessingRequested": {
      "action": "send",
      "channel": "$ref:$.channels.videoProcessingRequestedQueue",
      "summary": "API publica uma solicitação de processamento após confirmar o upload no S3.",
      "messages": [
        "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested"
      ],
      "x-parser-unique-object-id": "publishVideoProcessingRequested"
    },
    "consumeVideoProcessingRequested": {
      "action": "receive",
      "channel": "$ref:$.channels.videoProcessingRequestedQueue",
      "summary": "Worker do processor consome uma solicitação de processamento de vídeo.",
      "messages": [
        "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested"
      ],
      "x-parser-unique-object-id": "consumeVideoProcessingRequested"
    },
    "publishVideoProcessingCompleted": {
      "action": "send",
      "channel": "$ref:$.channels.videoProcessingCompletedQueue",
      "summary": "Worker do processor publica um evento de conclusão do processamento.",
      "messages": [
        "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted"
      ],
      "x-parser-unique-object-id": "publishVideoProcessingCompleted"
    },
    "consumeVideoProcessingCompleted": {
      "action": "receive",
      "channel": "$ref:$.channels.videoProcessingCompletedQueue",
      "summary": "Notifier consome um evento de conclusão do processamento.",
      "messages": [
        "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted"
      ],
      "x-parser-unique-object-id": "consumeVideoProcessingCompleted"
    },
    "consumeVideoProcessingRequestedDlq": {
      "action": "receive",
      "channel": "$ref:$.channels.videoProcessingRequestedDlq",
      "summary": "Operação de suporte para triagem ou reprocessamento.",
      "messages": [
        "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested"
      ],
      "x-parser-unique-object-id": "consumeVideoProcessingRequestedDlq"
    }
  },
  "components": {
    "schemas": {
      "ProcessingStatus": {
        "type": "string",
        "enum": [
          "upload_pending",
          "queued",
          "processing",
          "succeeded",
          "failed"
        ],
        "x-parser-schema-id": "ProcessingStatus"
      },
      "ProcessingTerminalStatus": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted.payload.properties.status",
      "MessageSeverity": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted.payload.properties.messages.items.properties.severity",
      "ProcessingMessage": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted.payload.properties.messages.items",
      "EventHeaders": "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested.headers",
      "S3ObjectRef": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted.payload.properties.result.properties.zipFile",
      "InputFileRef": "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested.payload.properties.inputFile",
      "UserNotificationTarget": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted.payload.properties.user",
      "VideoProcessingRequestedPayload": "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested.payload",
      "VideoProcessingCompletedPayload": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted.payload"
    },
    "messages": {
      "VideoProcessingRequested": "$ref:$.channels.videoProcessingRequestedQueue.messages.videoProcessingRequested",
      "VideoProcessingCompleted": "$ref:$.channels.videoProcessingCompletedQueue.messages.videoProcessingCompleted"
    }
  },
  "x-parser-spec-parsed": true,
  "x-parser-api-version": 3,
  "x-parser-spec-stringified": true
};
    const config = {"show":{"sidebar":true},"sidebar":{"showOperations":"byDefault"}};
    const appRoot = document.getElementById('root');
    AsyncApiStandalone.render(
        { schema, config, }, appRoot
    );
  