# Fluxo de trabalho entre computadores e sessões

O GitHub é a única fonte de contexto. Nada que exista só numa conversa, num computador ou num container cloud é considerado salvo.

## Abrir uma sessão (qualquer computador ou Claude Code Cloud)
```bash
git fetch origin --prune
git switch main && git pull --ff-only
```
Depois: ler `docs/STATUS.md` e escolher o item. O `CLAUDE.md` é carregado automaticamente pelo Claude Code.

## Retomar uma tarefa pendente
1. No `STATUS.md`, pegue a branch/PR do item.
2. `git switch <branch>` (ou `git switch -c <branch> origin/<branch>`) e `git pull --ff-only`.
3. Se a `main` avançou: `git rebase origin/main` (ou merge, se a branch já for compartilhada) e rode os testes da área.
4. Leia a descrição do PR e o último commit (`git log -3 --stat`) — não o histórico de conversas.
5. Para pedir ao Claude: "Retome o item <x> do docs/STATUS.md."

## Começar uma tarefa nova
`git switch -c claude/<tema-curto> origin/main` e registre o item em "Em andamento" no `STATUS.md` já no primeiro commit.

## Encerrar (mesmo que a tarefa não tenha terminado)
1. Atualize `docs/STATUS.md` (o que foi feito, o que falta, próximo passo).
2. `git add -A && git commit -m "Área: descrição"` e `git push -u origin <branch>`.
3. Sessões cloud: o container é descartado; o que não foi enviado é perdido.

## Sincronização automática (Windows)

No computador principal, a tarefa agendada "CONTACT - Sincronização automática GitHub" roda às 09:00, 15:00 e 18:00: faz `git fetch origin` e só executa `git pull --ff-only` se a branch atual for `main`, sem alterações, sem commits locais e sem operação Git em andamento. Nunca troca de branch, nem faz reset, stash, commit ou push. Script e logs ficam fora do repositório, em `%USERPROFILE%\ContactSync`. Registro completo na Central de Automações (documento no Claude).

## Riscos e como evitar
- **Merge na `main` publica em produção.** Nunca mesclar sem autorização; não mesclar dois PRs em sequência sem conferir o deploy do primeiro.
- **Dois computadores na mesma branch:** sempre `git pull` antes de editar; evite trabalhar a mesma branch em paralelo. Não use `git push --force` (use `--force-with-lease` só na própria branch).
- **Migrações:** use timestamp completo (`AAAAMMDDHHMMSS_nome.sql`) para não colidir entre sessões; registre aplicação no PR e no `STATUS.md`.
- **Segredos:** ficam só em `.dev.vars`/`.env` locais e nos secrets da Cloudflare/Render/VPS. Nunca em commits, docs ou chats. Configuração por computador: `docs/LOCAL_SETUP.md`.
- **Windows x Linux:** Node 22+; configure `git config core.autocrlf input` no Windows para evitar diffs de fim de linha.
- **Conflitos frequentes** em `public/atendimentos.js` e nas funções de snapshot: faça PRs pequenos e rebase cedo.
