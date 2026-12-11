# STATUS — continuidade entre sessões

> Fonte única de pendências. Ler no início de cada sessão; atualizar ao fim de cada tarefa (regra do `CLAUDE.md`).
> Formato do item: `- [área] descrição — branch/PR — próximo passo concreto (data AAAA-MM-DD)`.
> Mantenha curto: itens concluídos há mais de 30 dias saem daqui (o histórico fica nos PRs).

## Em andamento
- [anúncios] Desempenho dos anúncios passa a mostrar só os números da Hostinger (`contact_vps`), com a nova `ads_performance_report_hostinger`; aba de custo escondida (sem custo por mensagem). O relatório Meta (`ads_performance_report`) continua no banco, sem uso na tela — branch `claude/anuncios-hostinger` — migração `20261211200000_ads_performance_hostinger.sql` **aplicada no Supabase em 2026-12-11**, PR #217 mesclado — atendimentos de cobrança (motivo "Cobrança realizada" ou disparo de cobrança) excluídos pela migração `20261211210000_ads_performance_hostinger_no_billing.sql`, **aplicada em 2026-12-11**; no mês: 60 leads, 32 de anúncio, 10 vendas (2026-12-11) Nome do número: relatório passa a usar o nome editado na tela Números — branch `claude/anuncios-nome-numero`, migração `20261211220000_ads_performance_hostinger_display_name.sql` **aplicada no Supabase em 2026-12-11** (2026-12-11) Venda confirmada: só conta com venda cadastrada (menos cancelada/reprovada); finalizado como Venda sem cadastro vira "Venda a confirmar" — branch `claude/anuncios-venda-confirmada`, migração `20261211230000_ads_performance_hostinger_confirmed_sale.sql` **aplicada no Supabase em 2026-12-11** (90 dias: 4 vendas confirmadas, 6 a confirmar) (2026-12-11) Lista de leads paginada (10 por página, mais recente primeiro) — branch `claude/anuncios-leads-paginacao` (2026-12-11)
- [atendimento] Card "Venda" em novo atendimento do mesmo cliente: busca também a venda da cobrança de atendimentos anteriores (mesmo número) e o telefone de conversas por LID (`remoteJidAlt`) — branch `claude/card-venda-cliente` — migração `20261211190000_attendance_context_history.sql` **aplicada no Supabase em 2026-12-11**, PR #216 mesclado — conferir num cliente que volte a chamar. Simulação: +3 de 18 conversas abertas. Venda com telefone diferente do WhatsApp continua sem vínculo (2026-12-11)
- [atendimento] Contador do menu Atendimentos mostrava 99+ (somava mensagens não lidas de todas as conversas visíveis; para admin, 112 de 114 eram de outros atendentes). Agora conta conversas: suas com mensagem nova + aguardando atendente — branch `claude/contador-atendimentos` — migração `20261211170000_attendance_menu_badge_mine_waiting.sql` **aplicada no Supabase em 2026-12-11**, PR #213 mesclado — conferir o número no menu (2026-12-11)
- [ia] IA pede o WhatsApp com DDD quando a conversa por LID chega sem número; o número respondido é gravado como telefone da conversa (`remoteJidAlt` + `contact_details.phone`) — branch `claude/ia-pedir-telefone` — migração `20261211160000_ai_ask_lid_phone.sql` **aplicada no Supabase em 2026-12-11**, PR #211 mesclado — conferir nas próximas conversas sem número se a IA pede e grava o telefone (2026-12-11)
- [evolution] Conversas por LID sem telefone nos números da VPS (Isabella 26/46 e Paula 8/21 nos últimos 3 dias; Render quase 100% com telefone). Correção: ouvir `lid-mapping.update` do Baileys e procurar a cada 5 min as conversas sem telefone (antes só ao conectar/histórico) — #210 mesclado; **VPS recompilada em 2026-12-11** (Isabella 26→24 sem telefone logo após); falta rebuild do Render (não urgente); conferir se o número de conversas sem telefone cai. Patch não compilado localmente (sem Docker/Python). Se continuar, o WhatsApp não está informando o número desses contatos (comum em lead de anúncio). Investigado o grupo "nós iniciamos" sem telefone (18 conversas): eram mensagens digitadas por pessoas no celular/WhatsApp Web em 10/12, antes da conexão na VPS, importadas pelo histórico (corte de 9h) só com LID; nenhum envio do sistema/IA vai para LID e nenhuma conversa iniciada por nós ficou sem telefone desde o fim de 10/12 — nada a corrigir no envio (2026-12-11)

## Pendente
- [render] Números do Render (Cobranca 2 e 3) sem eventos no Guardião desde ~01:30 BRT de 2026-12-11; verificar se o servidor caiu (2026-12-11)
- [ia/datafy] IA no número oficial: nova tentativa quando a Datafy retorna 502 — PR #176 (`claude/project-thread-xhb5io`) — revisar se ainda é necessário e decidir merge ou fechamento (2026-12-11)
- [guardião] Guardião na Saúde do sistema — PR #110 (`feature/guardian-health-panel`) — verificar se foi substituído pela migração `20261205223505_guardian_health_panel.sql`; fechar ou atualizar (2026-12-11)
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
- [atendimento] Botão Transferir: responsável ou admin (qualquer conversa, inclusive de vendedoras) passa a conversa para admin/pessoa com atendimento habilitado; Evolution e Meta — #214, migração `20261211180000_attendance_transfer.sql` **aplicada no Supabase em 2026-12-11**; transferência real confirmada pela usuária. 3 vendedoras ativas sem atendimento habilitado não aparecem na lista (2026-12-11)
- [atendimento] Imagens "que não abrem" eram mensagens que o cliente apagou para todos (Evolution grava status EDITED e message=null); a tela mostra "🚫 Mensagem apagada para todos" — #209, migração `20261211140000_attendance_deleted_messages.sql` **aplicada no Supabase em 2026-12-11**. Mídias apagadas não são recuperáveis (2026-12-11)
- [banco] Guardião: eventos guardados por 3 dias (antes 7) — #208, migração `20261211130000_guardian_events_retention_3_days.sql` **aplicada no Supabase em 2026-12-11** (2026-12-11)
- [banco] Limpeza diária do histórico do pg_cron (mantém 3 dias, 03:15 BRT) — #206, migração `20261211120000_cron_history_cleanup.sql` **aplicada no Supabase em 2026-12-11**; 1ª execução removeu 328.545 linhas. VACUUM FULL executado em 2026-12-11: tabela 81→22 MB, banco 298→239 MB (2026-12-11)
- [atendimento] Modo escuro (#204) revertido a pedido; tela de Atendimentos de volta ao visual claro (2026-12-11)
- [atendimento] Layout novo (#201) revertido a pedido; próximo passo: modo escuro na tela de Atendimentos mantendo a identidade (2026-12-11)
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
