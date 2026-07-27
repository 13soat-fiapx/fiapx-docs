# fiapx-docs

![Logo](./images/logo_video.svg)

Repositório central de documentação do projeto **FIAP X**, desenvolvido no Hackathon da Pós-Tech em Software Architecture da FIAP.

O projeto tem como objetivo processar múltiplos vídeos simultaneamente, expondo os resultados via API, com suporte a autenticação, notificações por e-mail e escalabilidade automática sob picos de carga.

Veja a [arquitetura](./docs/architecture.md) e os [contratos](./docs/contracts/README.md) para o detalhamento dos requisitos técnicos da fase atual.

- [x] **Fase 1**: Implementação inicial em arquitetura monolítica
- [x] **Fase 2**: Evolução da arquitetura e CI/CD para infraestrutura e deploy
- [x] **Fase 3**: Implementação de login via AWS Lambda e monitoramento
- [x] **Fase 4**: Migração para microsserviços e SAGA pattern
- [x] **Fase 5 (Hackaton)**: Processamento de vídeos com arquitetura orientada a eventos

As fases 1 a 4 foram desenvolvidas no contexto de uma oficina mecânica e estão documentadas no
[repositório central do projeto anterior](https://github.com/FIAP-POS-TECH-13SOAT-MECHANICS/Mechanics-13soat).

## Repositórios do projeto

<!-- Mantenha a lista em ordem alfabética -->

- [fiapx-api](https://github.com/13soat-fiapx/fiapx-api): API para consulta e cadastro de vídeos
- [fiapx-infra](https://github.com/13soat-fiapx/fiapx-infra): repositório IaC do projeto
- [fiapx-notifier](https://github.com/13soat-fiapx/fiapx-notifier): ScaledJob para disparo de notificações do sistema
- [fiapx-processor](https://github.com/13soat-fiapx/fiapx-processor): ScaledJob para processamento assíncrono de vídeos
- [fiapx-web](https://github.com/13soat-fiapx/fiapx-web): interface web para acesso ao sistema

## Autenticação

A autenticação é gerenciada pelo **[Auth0](https://auth0.com)**. O sistema não gerencia senhas diretamente.

O token JWT retornado deve ser incluído no cabeçalho `Authorization: Bearer <token>` em todas as requisições
protegidas.

Consulte [Autenticação e autorização](./docs/auth.md) para instruções completas de uso, configuração do Auth0 e usuários de teste.

## Interface web

O projeto disponibiliza uma interface web para facilitar testes manuais da API.
Acesse o repositório em [fiapx-web](https://github.com/13soat-fiapx/fiapx-web).

## Análises de Qualidade e Segurança

As pipelines dos projetos estão integradas ao SonarQube, de forma que é gerada uma análise de qualidade em pull requests para `main` (que é o que precede o deploy em produção), com regras para cobertura de testes mínima de 80% e ausência de problemas de código.

Foi utilizado o mesmo ambiente criado na Fase 4. O ambiente utiliza uma conta gratuita da AWS e estará disponível somente até meados de agosto de 2026.

- [Repositório (com scripts Terraform)](https://github.com/FIAP-POS-TECH-13SOAT-MECHANICS/mechanics-sonar-plataform)
- [Ambiente na AWS](http://34.231.107.126)

Utilize a conta abaixo para acessar:

- Usuário: `fiap`
- Senha: `czb8vdy9tuc4fyu@BGV`

![SonarQube](./docs/images/sonarqube.png)

## Desenvolvimento assistido por IA

A pasta `skills/` contém padrões do projeto organizados como skills para ferramentas de IA assistiva (Claude Code, GitHub Copilot, Codex, entre outras).

Para configurar sua ferramenta e entender como usar as skills, consulte [Skills](./skills/README.md).

## Links úteis

<!-- Mantenha a lista em ordem alfabética -->

- [Arquitetura](./docs/architecture.md)
- [Autenticação e autorização](./docs/auth.md)
- [Contract first](./docs/contracts/contract.md)
- [Contratos](./docs/contracts/README.md)
- [Diagramas de sequência](./docs/sequence-diagrams.md)
- [Limites do sistema](./docs/limits.md)
- [Observabilidade](./docs/observability.md)
- [Pipelines de CI/CD](./docs/pipelines.md)
- [Resumo dos contratos](./docs/contracts/contract-summary.md)
