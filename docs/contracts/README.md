# Contratos

Esta pasta separa contratos formais, guias de leitura e documentação HTML gerada.

## Estrutura

| Caminho | Tipo | Uso |
|---|---|---|
| `specs/openapi.yaml` | Fonte editável | Contrato REST da API. |
| `specs/asyncapi.yaml` | Fonte editável | Contrato de eventos/mensageria. |
| `guides/contract.md` | Guia editável | Decisões, princípios e fluxo Contract First. |
| `guides/contract-summary.md` | Guia editável | Resumo legível em tabelas. |
| `guides/v2-roadmap.md` | Guia editável | Features removidas do v1 e planejadas para v2. |
| `generated/openapi/index.html` | Gerado | Documentação HTML do OpenAPI. |
| `generated/asyncapi/index.html` | Gerado | Documentação HTML do AsyncAPI. |

## Regra prática

- Edite manualmente apenas `specs/` e `guides/`.
- Não edite `generated/` manualmente; regenere os HTMLs pelos comandos abaixo.
- Mantenha paths, query parameters, campos e eventos em inglês.
- Mantenha textos explicativos em pt-BR.

## Validação

A partir desta pasta (`fiapx-docs/docs/contracts`):

```powershell
npx -y @redocly/cli lint "specs/openapi.yaml"
npx -y @asyncapi/cli validate "specs/asyncapi.yaml"
```


## Geração dos HTMLs

Ao executar a partir desta pasta (`fiapx-docs/docs/contracts`):

```powershell
npx -y @redocly/cli build-docs "specs/openapi.yaml" -o "generated/openapi/index.html"
npx -y @asyncapi/cli generate fromTemplate "specs/asyncapi.yaml" "@asyncapi/html-template" --output "generated/asyncapi" --force-write
```

## Referências

- Redocly CLI `build-docs`: https://redocly.com/docs/cli/commands/build-docs/
- AsyncAPI CLI: https://www.asyncapi.com/docs/tools/cli/usage
- AsyncAPI Generator: https://www.asyncapi.com/docs/tools/generator/usage
