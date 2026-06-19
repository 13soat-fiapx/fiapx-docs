# Pipelines de CI/CD

Pipelines de integração e entrega contínua do sistema FIAP X.

## Serviços backend

![CI/CD pipeline — backend services](images/cicd-backend.svg)

Todos os serviços backend seguem o mesmo pipeline base: testes automatizados com análise Sonar em pull requests para `main`, resolução do ambiente de destino e deploy via Helm no EKS. Serviços que utilizam KEDA incluem um job adicional de resolução da URL da fila SQS antes do deploy. Serviços sem KEDA (APIs com HPA) seguem direto para o deploy após a resolução do ambiente.

1. `tests` executa os testes automatizados via workflow reutilizável `dotnet-tests.yml`. A análise Sonar é habilitada apenas em pull requests para `main` ou em `workflow_dispatch` a partir de `main`.
2. `resolve-environment` determina o ambiente de destino com base na branch (`develop` => `dev`, `release` => `stg`, `main` => `prod`). Executado apenas em `push` e `workflow_dispatch`.
3. `resolve-queue-url` obtém a URL da fila SQS via action composta `get-sqs-queue-url`. Executado apenas para serviços com ScaledJob KEDA.
4. `deploy` executa o workflow reutilizável `deploy-helm.yml`, que constrói e publica a imagem no ECR, verifica se a tag já existe (`ecr-tag-exists`) e aplica o Helm chart no EKS.

## fiapx-web

![CI/CD pipeline — fiapx-web](images/cicd-web.svg)

O pipeline do `fiapx-web` adota uma abordagem contract-first: os contratos OpenAPI e AsyncAPI são validados antes de qualquer geração ou deploy. Em pull requests, apenas a validação é executada.

A pipeline também gera o arquivo `config.js` a partir das secrets e variáveis do repositório.

O `fiapx-web` é hospedado em uma conta AWS pessoal (fora do AWS Academy) e está disponível em <https://d2nyagk7gn75jo.cloudfront.net>.

1. Valida as especificações de contratos em paralelo.
   1. `validate-openapi` valida o contrato `contracts/openapi.yaml` via `redocly lint`.
   2. `validate-asyncapi` valida o contrato `contracts/asyncapi.yaml` via `asyncapi validate`.
2. Gera as páginas de contratos em paralelo a partir das especificações.
   1. `generate-openapi` gera a documentação HTML do contrato OpenAPI via `redocly build-docs`.
   2. `generate-asyncapi` gera a documentação HTML do contrato AsyncAPI via `asyncapi html-template`.
3. `deploy` aguarda os dois jobs de geração.
    1. Baixa os artefatos
    2. Monta o diretório `dist/`
    3. Gera o `config.js` com as variáveis de Auth0 e API
    4. Sincroniza com o S3
    5. Invalida o cache do CloudFront.
