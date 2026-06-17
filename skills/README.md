# Skills

Padrões de desenvolvimento do projeto TC5 (Hackathon FIAP X) organizados como skills para ferramentas de IA assistiva.

Cada skill é um arquivo `SKILL.md` auto-contido que instrui a ferramenta sobre os padrões do projeto ao criar ou modificar código.

## Como usar

O processo varia por ferramenta, mas o princípio é o mesmo: carregar o `SKILL.md` da skill relevante como contexto antes de pedir à ferramenta que gere ou modifique código.

Crie um arquivo de contexto local na raiz do repositório que deseja trabalhar (não commitado):

```markdown
# Contexto local

Repositórios do projeto em ~\projects\ (ajuste o path para sua máquina).
- ~\projects\ corresponde a `seu path local, ex: C:\Users\seu-usuario\Projetos`

Contexto técnico do projeto: ~\projects\fiapx-docs\docs\skills\context.md
Instruções para usar skills: ~\projects\fiapx-docs\docs\skills\README.md
Instruções para criar skills: ~\projects\fiapx-docs\docs\skills\prompts\README.md
```

O Claude Code lê automaticamente arquivos chamados `CLAUDE.md` e `CLAUDE.local.md` na raiz do projeto.
Consulte a documentação da sua ferramenta sobre como carregar arquivos de contexto ou instruções customizadas.

O conteúdo relevante está nos arquivos `SKILL.md` de cada skill e em `context.md`.

## Criando ou atualizando skills

Veja [Prompts para Skills](prompts/README.md).
