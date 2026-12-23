# Arquitetura técnica

> Mapa resumido. O código é a fonte da verdade; aqui só o necessário para achar o lugar certo sem ler tudo.

## Componentes
| Componente | Onde | Hospedagem |
|---|---|---|
| Frontend (HTML/CSS/JS puro, sem framework) | `public/` | Cloudflare Workers Static Assets |
| Worker (API, webhooks, cron a cada minuto) | `worker/cloudflare.js` + módulos em `worker/` | Cloudflare Worker `contact-vendas-online` (`wrangler.jsonc`) |
| Banco, auth, RLS, Realtime, pg_cron | `supabase/migrations/`, `supabase/functions/` | Supabase `contact-vendas` |
| Evolution API 2.3.8 + Baileys com patches | `services/evolution/` | Render (`evolution_exchange`) e VPS Hostinger (`contact_vps`) |
| Conector whatsapp-web.js (BETA) | `services/whatsapp-connector/` | Node separado (local/servidor) |

## Módulos do Worker
- Atendimento: `attendance-ai.js`, `attendance-send.js`, `attendance-preview.*`, `customer-evidence.js`, `missing-fields.js`, `agent-tools.js`
- Meta / número oficial (Datafy): `meta-webhook.js`, `meta-ai.js`, `meta-send.js`, `meta-costs.js`, `opus-ogg.js`
- Evolution: `evolution-connection.js`, `evolution-health.js`, `evolution-servers.js` (descobre se o número está na VPS ou no Render). `render-keepalive.js`: o Render free hiberna após ~15 min; o cron o mantém acordado no horário de cobrança (fixo no arquivo: ajustar se o horário do agente mudar)
- Cobranças: `billing-dispatch.js`, `billing-test.js`, `collection-handoff.js`
- Pós-venda: `post-sale-dispatch.js` (`/api/agents/post-sale/dispatch`); fila no schema `contact_post_sale` (cron `contact-post-sale` a cada minuto, `sends` com uma linha por venda/tipo/agendamento), tela via `contact_post_sale_agent_settings`. Números com agente Pós-venda são ignorados por `contact_attendance.ingest`
- IA geral: `contact-ai-help.js`, `ai-usage.js`, `openai-health.js`
- Rotas que passam pelo Worker antes dos assets: ver `run_worker_first` em `wrangler.jsonc`.

## Telas principais (`public/`)
Vendas/BKO (`index.html`, `bko.*`), Atendimentos (`atendimentos.*`), Agentes IA (`agentes-ia.*`), Cobranças/FPD (`cobrancas*`, `billing-*`), Campanhas, Chips/Números, Cobertura (`coverage-*`, dados em `coverage-data/` — não ler), Comissão, Bônus, Contatos, Configurações.

### Consultas periódicas (egress do Supabase)
Plano Pro com limite de gastos ligado: passar da cota de egress trava o projeto (aconteceu em 2026-12-23). Regras para scripts de tela:
- `setInterval` de consulta: mínimo 30–60 s e sempre `if(!document.hidden)`; preferir Realtime ou guardar no navegador o que muda pouco (configurações, perfil).
- `MutationObserver` que consulta o banco: só buscar IDs ainda não consultados (o próprio badge/cartão dispara o observer; ver `bko-rampin.js`).
- Para investigar consumo: `query_logs` em `edge_logs`, agrupando por `request.path` e `request.search` (o tamanho da resposta não é registrado; use contagem e `content_range`).

### Saúde do sistema (`saude.*`)
`get_system_health` (só admin) devolve números, envios de 24h, rotinas do pg_cron e espaço por área; a tela relê a cada 60 s se visível. Número só conta como conectado com sinal (`contact_guardian.number_presence`) nos últimos 5 min. Evolution e OpenAI são verificadas só ao abrir ou em Atualizar. Rotina nova no pg_cron: incluir o nome amigável em `ROUTINES`. Egress não é acessível pelo banco (link para o painel).

### RPCs de atendimento/anúncios mais usadas (Supabase, `public`)
- `contact_attendance_queue_snapshot` (lista), `contact_attendance_unread_total` (contador do menu: conversas suas com mensagem nova + aguardando), `contact_attendance_context` (card Venda/cobrança: cobrança do ciclo, depois de ciclos anteriores do mesmo contato, depois telefone incl. `remoteJidAlt`).
- `contact_attendance_transfer` / `meta_attendance_transfer` + `contact_attendance_transfer_targets` (botão Transferir).
- `contact_ai_job`: `start` devolve `phoneMissing` (conversa LID sem telefone); `prepare` aceita `customerPhone` e grava `remoteJidAlt` + `contact_details.phone`.
- `ads_performance_report_hostinger` (tela Desempenho dos anúncios; números `clientName = contact_vps`). `ads_performance_report` (Meta) segue no banco, sem uso na tela.
- Nome exibido do número: `contact_attendance.number_display_names` (usar sempre no lugar de `evolution."Instance".name`).

## Integrações externas
OpenAI (IA de atendimento/vendas), Meta WhatsApp Cloud API via Datafy (`docs/integrations/`), Evolution (números por QR), Supabase.

## Configuração e segredos (somente nomes)
- Públicos em `wrangler.jsonc`: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`.
- Secrets do Worker (Cloudflare): `SUPABASE_SECRET_KEY`, `OPENAI_API_KEY`, `CONTACT_AI_MODEL`, `DATAFY_TOKEN`, `DATAFY_WEBHOOK_SECRET`, `EVOLUTION_API_KEY`, `EVOLUTION_VPS_URL`, `EVOLUTION_VPS_API_KEY`, `META_VERIFY_TOKEN`, `META_APP_SECRET`.
- Local: `npx wrangler dev` lê `.dev.vars` (modelo `.dev.vars.example`, não versionar). Serviços: `.env.example` em cada `services/*`. URLs de produção ainda fixas no código (frontend e parte do Worker): ver `docs/LOCAL_SETUP.md`.

## Testes
Sem `npm test` ainda; rodar por área com `node --test`:
- Worker/IA: `tests/*.test.js` (ex.: `node --test tests/attendance-ai.test.js`)
- Frontend/utilitários: `scripts/tests/*.test.mjs`, `scripts/tests/*.test.cjs`
- Evolution: `services/evolution/test/*.test.cjs`
- Conector: `services/whatsapp-connector/test/*.test.js`
- SQL de rollback: `tests/sql/*.sql` (executar só em banco de teste)

CI (`.github/workflows/`): `validate.yml` (build, validate, dry-run em todo PR/push na `main`), `contact-ai-checks.yml` e `evolution-diagnostic-checks.yml` (por caminho alterado).

## Publicação
Merge na `main` → integração Cloudflare publica automaticamente. Build só gera `public/deployment-version.json`. Detalhes, verificação e rollback: `docs/OPERATIONS.md`.
