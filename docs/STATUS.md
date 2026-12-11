# STATUS — continuidade entre sessões

> Fonte única de pendências. Ler no início de cada sessão; atualizar ao fim de cada tarefa (regra do `CLAUDE.md`).
> Formato do item: `- [área] descrição — branch/PR — próximo passo concreto (data AAAA-MM-DD)`.
> Mantenha curto: itens concluídos há mais de 30 dias saem daqui (o histórico fica nos PRs).

## Em andamento
- (nenhum)

## Pendente
- [ia/datafy] IA no número oficial: nova tentativa quando a Datafy retorna 502 — PR #176 (`claude/project-thread-xhb5io`) — revisar se ainda é necessário e decidir merge ou fechamento (2026-12-11)
- [guardião] Guardião na Saúde do sistema — PR #110 (`feature/guardian-health-panel`) — verificar se foi substituído pela migração `20261205223505_guardian_health_panel.sql`; fechar ou atualizar (2026-12-11)
- [evolution] Recuperação automática (`CONTACT_GUARDIAN_RECOVERY=1`) ligada só na VPS em 2026-12-11 01:46 BRT (backup `.env.bak-202612110446`); Render (cobranças) segue desligado por escolha da usuária. PR #189 confirmado: leads de anúncio vazios das 23:34 e 01:31 foram recuperados. Próximo: após alguns dias, comparar `placeholder_requested`/`unpersisted_gap` da VPS e decidir se liga no Render (2026-12-11)
- [guardião] Investigar origem das correlações `decrypt_error` pendentes antes de atribuir perda de mensagens — ver `docs/diagnostics/guardian-production-results.md` (2026-12-11)
- [infra] Testes de `tests/billing-*`, `meta-*`, `datafy` não rodam no CI; criar `npm test` e chamá-lo no `validate.yml` (2026-12-11)
- [infra] Adicionar `.nvmrc` e `.gitattributes` (2026-12-11)
- [infra] Ambiente de testes isolado: tirar URLs fixas de produção (`public/supabase-config.js`, `worker/*`, Render/Evolution/Datafy) para configuração por ambiente; depois Supabase local via Docker (`npx supabase init/start`) e `seed.sql` fictício — ver `docs/LOCAL_SETUP.md` (2026-12-10)
- [segurança] Remover hostname e caminho de chave da VPS de `services/evolution/vps/README.md` (repositório público) (2026-12-11)
- [infra] Limpar ~200 branches remotas já mescladas (com autorização) (2026-12-11)
- [infra] `/deployment-version.json` responde 404 em produção: o build da Cloudflare (Workers Builds) parece não rodar `npm run build`; conferir o comando de build no painel antes de usar esse arquivo para verificar deploys (2026-12-11)
- [docs] Atualizar `README.md` com Atendimento, IA, Cobranças e Números (2026-12-11)
- [produto] Decisões em aberto: comissão por indicação, métricas e dashboard de Parceiros — ver `docs/CONTEXT.md`

## Bloqueado
- [infra] Segredos locais e ambiente local: `.gitignore` protege `.dev.vars`/`.env*`, `.dev.vars.example`, `docs/LOCAL_SETUP.md`; varredura sem credenciais versionadas — branch `claude/segredos-ambiente-local` — revisão da usuária, depois commit/PR (2026-12-10)

## Concluído recentemente
- [atendimento] Layout novo: fila por prioridade (esperando atendente primeiro, com tempo), nome coletado pela IA, etapas em barra, "Assumir e responder", painel com checklist (CPF, idade, e-mail, CEP) e ficha recolhida — PR do branch `claude/atendimento-layout-novo`; rollback: reverter o PR (main anterior 643a336) (2026-12-11)
- [números] Seção "Anúncios" renomeada para Datafy — #200 (2026-12-11)
- [números] Seção "Teste no servidor próprio" renomeada para Hostinger — #199 (2026-12-11)
- [números] Ordem das seções: Hostinger, Cobranças, Anúncios — #198, merge cf5114c, em produção (2026-12-11)
- [números] Textos da tela Números reescritos em linguagem simples — #197, merge 74c7a82, em produção (2026-12-11)
- [infra] Segredos locais protegidos no `.gitignore`, `.dev.vars.example` e `docs/LOCAL_SETUP.md`; varredura sem credenciais versionadas — #195 (2026-12-10)
- [infra] Build/validate funcionando no Windows (`fileURLToPath` em `scripts/validate-artifact.mjs`) — #194, merge 42d78b2 (2026-12-10)
- [docs] Estrutura de memória permanente (CLAUDE.md, STATUS, ARCHITECTURE, WORKFLOW) — #192, merge 0d85750, Cloudflare Workers Builds OK, versão bbcacf8e (2026-12-11)
- [evolution] Telefone das conversas por LID sem número — #191 (2026-12-11)
- [atendimento] "Ver anúncio" abre em nova aba — #187
- [evolution] Restaurar mensagens durante sincronização automática — #190
- [evolution] Recuperar leads de anúncio vazios no número QR — #189
- [ia] Revisão de transferência no meio do fluxo — #188

## Migrações aplicadas fora do CI
> Registre aqui migração aplicada em produção que ainda não foi mesclada, ou mesclada sem aplicação.
- (nenhuma conhecida)
