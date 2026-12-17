# STATUS — continuidade entre sessões

> Fonte única de pendências. Ler no início de cada sessão; atualizar ao fim de cada tarefa (regra do `CLAUDE.md`).
> Formato do item: `- [área] descrição — branch/PR — próximo passo concreto (data AAAA-MM-DD)`.
> Mantenha curto: itens concluídos há mais de 30 dias saem daqui (o histórico fica nos PRs).

## Em andamento
- **Cobrança automática Desktop** (branch `claude/cobranca-desktop`): Desktop entra na mesma fila/agente de cobrança da Claro (só faturas do Financeiro Desktop), com mensagens próprias (`billingDesktop*` no agente; padrão Desktop se vazio). Resposta do cliente cai na fila de cobrança como na Claro. Migração `20261217160000_billing_desktop.sql` **ainda não aplicada**. A migração também cria os textos Desktop (cópia da Claro com "Operadora: Desktop") e ajusta o prompt do "Cobrança 1" para usar a operadora da mensagem enviada. Pendente: aplicar após merge. 40 faturas Desktop já estão na janela de envio.
- [financeiro] Financeiro Desktop: conta com as 2 primeiras faturas para vendas Desktop instaladas desde 01/11/2026 (44 hoje) e as próximas; botão "Desktop" (com a logo, na mesma linha de "Envio de Cobranças", ajustado em #248) abre; "Importar FPD" só aparece na visão Claro `financeiro.html?op=desktop`. Cobrança automática segue só Claro — branch `claude/financeiro-desktop`, migração `20261217140000_finance_desktop.sql` **aplicada no Supabase em 2026-12-17** (inclui a trava `validate_finance_account_eligibility`); 44 contas com 2 faturas cada. Próximo: conferir a tela Desktop após o deploy (2026-12-17)
- [vendas] Vencimento dia 9 liberado (vendas, campanhas, filtro do Financeiro, formulário de venda) e vendas Desktop não canceladas (660) passam para o dia 9 — branch `claude/vencimento-dia-9`, migração `20261217120000_due_day_9.sql` **aplicada no Supabase em 2026-12-17**; 660 vendas atualizadas para o dia 9 (cópia dos vencimentos anteriores em `private.sales_due_day_backup_20261217`). Próximo: merge do PR #246 para a opção Dia 09 aparecer nas telas (2026-12-17)
- [vendas] Kanban na Fila BKO em produção (#236–#240). Layout por funil: etapas no topo, alertas (instalações atrasadas/hoje), filtro de vendedor; Em análise junta pendente/em_analise/aguardando_hp (arrastar para ela grava em_analise); Aceite pendente agrupado pelo prazo de 48h do aceite (Prazo vencido / Vence em até 12h / No prazo, contado da última entrada em pendente_aceite no sale_history); Pendente de instalação em Atrasadas/Hoje/Próximos dias (6 por grupo, "+N"); Conectado vira resumo com Ver lista; cartão com iniciais do vendedor e etiqueta da operadora — em produção (#241, #242: minutos abaixo de 1h e tratamento em popup central no Kanban). Tratamento BKO: data prevista e período da instalação deixam de ser obrigatórios em Aceite pendente/Pendente de instalação e popup do Kanban 680px × 88% da altura (branch `claude/bko-data-opcional`). Próximo: merge (2026-12-15)
- [ia] Reengajamento de vendas parado desde 12/12 21h (94 retomadas canceladas como `missed_window`): o lote de 10 conversas mais antigas ficava lotado de conversas que já tinham recebido as 3 retomadas. Correção: lote ignora conversas sem tentativa restante (Evolution e Meta) — branch `claude/reengajamento-fila`, migração `20261214180000_followup_skip_exhausted.sql` **aplicada no Supabase em 2026-12-14** (sem envio nos primeiros minutos: nenhuma conversa no horário). Próximo: merge do PR #235 e conferir `contact_attendance.ai_jobs` com `followup` e `state='sent'`. Domingo não está nos dias de reengajamento dos agentes de Vendas (2026-12-14)
- [financeiro] Importar FPD mostra o CPF do assinante abaixo do nome — branch `claude/fpd-cpf-importacao` — migração `20261214150000_fpd_import_customer_cpf.sql` **aplicada no Supabase em 2026-12-14**. Próximo: merge (deploy) e conferir a tela (2026-12-14)
- [pós-venda] Mensagens automáticas de pós-venda (contrato fechado, aviso 2h antes da instalação, boas-vindas ao Conectado), só para vendas cadastradas a partir de 13/12/2026 — #228 mesclado (merge 1b6ccfc); migrações `20261213120000_post_sale_messages.sql` e `20261213130000_post_sale_since_launch.sql` aplicadas no Supabase em 2026-12-13. Sem número vinculado nada é enviado. Próximo: criar o agente Pós-venda, preencher Telefones de teste, vincular número de teste da Hostinger em Números, habilitar e fazer vendas de teste; conferir o histórico do agente; esvaziar Telefones de teste para liberar a todos (2026-12-13)
- [cobranças] Cobranças automáticas falhando com `pre_send_failed` (100% desde 17h e 9h–11h de 2026-12-11; números conectados e recebendo). Correção mesclada (#226). Falha na conferência de conexão (`fetchInstances` do Evolution/Render). Correção: conferir só o número (`connectionState`, lista como reserva) e devolver o motivo real em `reason` — branch `claude/cobranca-falha-motivo`. Após o merge: ver `net._http_response.content` das próximas tentativas; se ainda falhar, gravar `reason` em `contact_billing.jobs.error_code` (exige migração) (2026-12-11)
- [ia] Verificar em produção a IA pedindo o "WhatsApp com DDD" em conversa por LID sem número e gravando o telefone (#211, migração `20261211160000_ai_ask_lid_phone.sql` aplicada). Em 2026-12-11 15h–16h40 BRT: 21 conversas LID na Hostinger, 3 sem telefone, 0 pedidos da IA ainda — conferir `contact_attendance.ai_jobs.response_text` e `contact_details` nas próximas conversas; se a IA não pedir, checar se o agente de Vendas está vinculado a esses números (2026-12-11)
- [anúncios] Conferir "Venda a confirmar" (6 em 90 dias): cadastrar as vendas ou corrigir o motivo; próximo passo de produto é ligar a venda ao atendimento na criação (venda criada pela conversa grava o ciclo/lead) para não depender do telefone (2026-12-11)


## Pendente
- [render] Rebuild manual do Evolution no Render (Cobranca 2 e 3) para receber o patch do #210; não urgente (lá quase todas as conversas LID já têm telefone). Mensagens desses números chegando normalmente em 2026-12-11 16:35 BRT; conferir se o Guardião voltou a registrar eventos (2026-12-11)
- [atendimento] 3 vendedoras ativas sem atendimento habilitado não aparecem na transferência; habilitar no perfil se devem atender (2026-12-11)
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
- (nenhum)

## Concluído recentemente
- [cobranças] Fila de cobrança rápida: `contact_billing.candidates` 14 s → 0,3 s e snapshot do painel 28 s → 0,5 s, mesmo resultado (88 linhas, 0 diferenças) — #231, migração `20261213140000_billing_candidates_fast.sql` **aplicada no Supabase em 2026-12-13**. Tela Números não depende mais do snapshot para números que não são de cobrança — #230 (2026-12-13)
- [docs] Retenção de dados do banco documentada em `docs/OPERATIONS.md`; sincronização automática do Windows em `docs/WORKFLOW.md` (2026-12-11)
- [atendimento] Miniatura do anúncio no cartão "Cliente veio de anúncio" (Hostinger/QR): `contact_attendance_context` devolve `adThumb` (JPEG base64 de `externalAdReply.thumbnail`) — #224, migração `20261212100000_attendance_ad_thumbnail.sql` **aplicada no Supabase em 2026-12-11** (52 atendimentos da semana com miniatura). Próximos: boas-vindas/`ref` do anúncio para IA e relatório; `ctwaClid` só após confirmar se a Meta aceita conversão de número não oficial (2026-12-11)
- [anúncios] Desempenho dos anúncios só com os números da Hostinger (`ads_performance_report_hostinger`; relatório Meta continua no banco, sem uso na tela), sem atendimentos de cobrança, com nome editado do número, "Venda" só com venda cadastrada (menos cancelada/reprovada) e "Venda a confirmar"; aba de custo escondida; lista de leads 10 por página — #217, #218, #219, #220, #221, #222; migrações `20261211200000`, `20261211210000`, `20261211220000`, `20261211230000` **aplicadas no Supabase em 2026-12-11**; paginação conferida pela usuária (2026-12-11)
- [atendimento] Card "Venda" em novo atendimento do mesmo cliente: usa a venda da cobrança de atendimentos anteriores e o telefone de conversas LID — #216, migração `20261211190000_attendance_context_history.sql` **aplicada em 2026-12-11** (9 de 24 abertas com venda). Venda com telefone diferente do WhatsApp segue sem vínculo (2026-12-11)
- [atendimento] Contador do menu Atendimentos conta conversas (suas com mensagem nova + aguardando atendente), não mensagens de todos — #213, migração `20261211170000_attendance_menu_badge_mine_waiting.sql` **aplicada em 2026-12-11** (114→2 para admin) (2026-12-11)
- [evolution] Telefone de conversas LID: Evolution ouve `lid-mapping.update` e revarre a cada 5 min — #210, **VPS recompilada em 2026-12-11**. Conversas "iniciadas por nós" sem telefone eram histórico importado de 10/12 (antes da conexão), não envio para LID — #212 (2026-12-11)
- [atendimento] Botão Transferir: responsável ou admin (qualquer conversa, inclusive de vendedoras) passa a conversa para admin/pessoa com atendimento habilitado; Evolution e Meta — #214, migração `20261211180000_attendance_transfer.sql` **aplicada no Supabase em 2026-12-11**; transferência real confirmada pela usuária. 3 vendedoras ativas sem atendimento habilitado não aparecem na lista (2026-12-11)
- [atendimento] Imagens "que não abrem" eram mensagens que o cliente apagou para todos (Evolution grava status EDITED e message=null); a tela mostra "🚫 Mensagem apagada para todos" — #209, migração `20261211140000_attendance_deleted_messages.sql` **aplicada no Supabase em 2026-12-11**. Mídias apagadas não são recuperáveis (2026-12-11)
- [banco] Guardião: eventos guardados por 3 dias (antes 7) — #208, migração `20261211130000_guardian_events_retention_3_days.sql` **aplicada no Supabase em 2026-12-11** (2026-12-11)
- [banco] Limpeza diária do histórico do pg_cron (mantém 3 dias, 03:15 BRT) — #206, migração `20261211120000_cron_history_cleanup.sql` **aplicada no Supabase em 2026-12-11**; 1ª execução removeu 328.545 linhas. VACUUM FULL executado em 2026-12-11: tabela 81→22 MB, banco 298→239 MB (2026-12-11)
- [atendimento] Layout novo (#201) e modo escuro (#204) revertidos a pedido (#203, #205); Atendimentos no visual claro anterior. Conversão automática de cores ficou ruim: refazer só com paleta de referência da usuária (2026-12-11)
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
