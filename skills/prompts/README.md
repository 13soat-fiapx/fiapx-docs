# Prompts para Skills

Prompts para criação e atualização das skills deste projeto.

Cada arquivo `.md` nesta pasta contém as instruções necessárias para que uma ferramenta de IA gere ou atualize o `SKILL.md` correspondente, examinando os repositórios de referência.

## Pré-requisitos

Antes de rodar qualquer prompt:

1. Tenha os repositórios de referência clonados localmente (veja a tabela em `context.md`)
2. Ajuste os paths no seu arquivo de contexto local para refletir sua máquina
3. Abra a ferramenta de IA no repositório `fiapx-docs`

Os prompts usam `~\projects\` como convenção de path. Substitua pelo caminho real na sua máquina se necessário - ou defina essa equivalência no seu arquivo de contexto local.

## Como usar um prompt

1. Abra sua ferramenta de IA com acesso ao filesystem (ex: Claude Code)
2. Carregue `context.md` como contexto (ou referencie-o no seu arquivo local)
3. Cole o conteúdo do prompt desejado
4. A ferramenta vai examinar os repositórios indicados e gerar o `SKILL.md` correspondente em `docs/skills/{skill-name}/SKILL.md`

## Atualizando uma skill existente

Se os padrões do projeto mudaram, rode o prompt novamente. A ferramenta vai sobrescrever o `SKILL.md` existente com base no estado atual dos repositórios de referência.

Se a mudança for pontual (ex: uma convenção de nomenclatura), edite o `SKILL.md` diretamente - não é necessário regenerar tudo.
