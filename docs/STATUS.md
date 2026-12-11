# STATUS — continuidade entre sessões

> Fonte única de pendências. Ler no início de cada sessão; atualizar ao fim de cada tarefa (regra do `CLAUDE.md`).
> Formato do item: `- [área] descrição — branch/PR — próximo passo concreto (data AAAA-MM-DD)`.
> Mantenha curto: itens concluídos há mais de 30 dias saem daqui (o histórico fica nos PRs).

## Em andamento
- [infra] `npm run build`/`validate` quebravam no Windows (caminho `/D:/...` via `URL.pathname`); corrigido com `fileURLToPath` em `scripts/validate-artifact.mjs` — branch `claude/validate-windows-paths` — abrir PR e mesclar com autorização (2026-12-10)

## Pendente
- [ia/datafy] IA no número oficial: nova tentativa quando a Datafy retorna 502 — PR #176 (`claude/project-thread-xhb5io`) — revisar se ainda é necessário e decidir merge ou fechamento (2026-12-11)
- [guardião] Guardião na Saúde do sistema — PR #110 (`feature/guardian-health-panel`) — verificar se foi substituído pela migração `20261205223505_guardian_health_panel.sql`; fechar ou atualizar (2026-12-11)
- [guardião] Investigar origem das correlações `decrypt_error` pendentes antes de atribuir perda de mensagens — ver `docs/diagnostics/guardian-production-results.md` (2026-12-11)
- [infra] Testes de `tests/billing-*`, `meta-*`, `datafy` não rodam no CI; criar `npm test` e chamá-lo no `validate.yml` (2026-12-11)
- [infra] Incluir `.dev.vars` e `.env` no `.gitignore` da raiz; criar `.dev.vars.example` só com nomes; adicionar `.nvmrc` e `.gitattributes` (2026-12-11)
- [segurança] Remover hostname e caminho de chave da VPS de `services/evolution/vps/README.md` (repositório público) (2026-12-11)
- [infra] Limpar ~200 branches remotas já mescladas (com autorização) (2026-12-11)
- [infra] `/deployment-version.json` responde 404 em produção: o build da Cloudflare (Workers Builds) parece não rodar `npm run build`; conferir o comando de build no painel antes de usar esse arquivo para verificar deploys (2026-12-11)
- [docs] Atualizar `README.md` com Atendimento, IA, Cobranças e Números (2026-12-11)
- [produto] Decisões em aberto: comissão por indicação, métricas e dashboard de Parceiros — ver `docs/CONTEXT.md`

## Bloqueado
- (nenhum)

## Concluído recentemente
- [docs] Estrutura de memória permanente (CLAUDE.md, STATUS, ARCHITECTURE, WORKFLOW) — #192, merge 0d85750, Cloudflare Workers Builds OK, versão bbcacf8e (2026-12-11)
- [evolution] Telefone das conversas por LID sem número — #191 (2026-12-11)
- [atendimento] "Ver anúncio" abre em nova aba — #187
- [evolution] Restaurar mensagens durante sincronização automática — #190
- [evolution] Recuperar leads de anúncio vazios no número QR — #189
- [ia] Revisão de transferência no meio do fluxo — #188

## Migrações aplicadas fora do CI
> Registre aqui migração aplicada em produção que ainda não foi mesclada, ou mesclada sem aplicação.
- (nenhuma conhecida)
