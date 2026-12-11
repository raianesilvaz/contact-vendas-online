# CONTACT — instruções para o Claude Code

Sistema interno de vendas, atendimento WhatsApp, IA e cobranças da CONTACT. Repositório público: nunca grave segredos, tokens, hostnames privados ou dados de clientes.

## Início de toda sessão (obrigatório, nesta ordem)
1. `git fetch origin && git status` — confirme branch e se há trabalho não enviado.
2. Leia `docs/STATUS.md` (pendências e trabalho em andamento). Não releia o histórico de conversas.
3. Abra **somente** os documentos da área da tarefa (tabela abaixo). Não leia `public/coverage-data/`, `package-lock.json`, `supabase/migrations/` inteiras nem arquivos grandes sem necessidade; use `grep`/`rg` para localizar.

| Área da tarefa | Leia |
|---|---|
| Regras de produto, perfis, status de venda, notificações | `docs/CONTEXT.md` |
| Mapa de código, integrações, segredos, rotas | `docs/ARCHITECTURE.md` |
| Publicação, verificação, rollback | `docs/OPERATIONS.md` |
| Git entre computadores e sessões | `docs/WORKFLOW.md` |
| Ambiente local, credenciais, ambiente de testes | `docs/LOCAL_SETUP.md` |
| Datafy / Meta / WhatsApp local | `docs/integrations/*.md` |
| Evolution (Render/VPS), Guardião | `services/evolution/vps/README.md`, `docs/diagnostics/` |
| Conector whatsapp-web.js | `services/whatsapp-connector/README.md` |
| Cobranças, campanhas, FPD | `docs/CAMPAIGN_MONITORING.md`, `docs/FPD.md` |
| Tarefas e calendário | `docs/employee-tasks.md`, `docs/tasks-calendar.md` |
| Prompts da IA de vendas | `docs/ia-vendas/` |

## Regras do projeto
- Perfil `admin` acessa todas as telas e funções: inclua-o em menu, acesso direto e permissões do backend.
- Permissões no banco (RLS), não só escondendo elementos no frontend.
- Preserve o trabalho do usuário em atualizações Realtime (sem refresh completo).
- Ao criar status/enum: sincronize constraint do banco, frontend, filtros, labels e notificações.
- Nunca apague ou altere dados de produção para testar. Operações destrutivas, permissões sensíveis e credenciais exigem aprovação explícita.
- Interface em português, compacta e escura. Títulos de PR/commit: `Área: descrição em português`.

## Git e publicação
- Uma branch por tarefa a partir da `main` atualizada: `claude/<tema-curto>`. Nunca commit/push direto na `main`.
- **Merge na `main` = deploy automático em produção (Cloudflare).** Só faça merge com autorização explícita da usuária.
- Migrações do Supabase **não** são aplicadas pelo build/CI. Aplicar só com autorização, e registrar no PR e no STATUS quando foi aplicada.
- Antes do PR: `npm ci && npm run build && npm run validate && npx --no-install wrangler deploy --dry-run --outdir dist`, mais os testes da área (`node --test <arquivos>`, ver `docs/ARCHITECTURE.md`).
- Ao relatar: informe separadamente Git/PR, commit, banco Supabase e Cloudflare. Não anuncie produção sem evidência (`/deployment-version.json`).

## Fim de toda tarefa (obrigatório)
Atualize `docs/STATUS.md` **no mesmo PR/branch** antes de encerrar: mova o item, registre PR/branch, o que falta, bloqueios e o próximo passo concreto. Se a tarefa mudou regra de produto ou arquitetura, atualize `docs/CONTEXT.md` ou `docs/ARCHITECTURE.md` (resumido, sem duplicar). Commit e push da branch — trabalho só local se perde ao trocar de computador ou de sessão cloud.
